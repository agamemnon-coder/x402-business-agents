// Purser Cloud's engine reconciles its open payouts at Airwallex (docs/security/approval-resilience.md, items D and E in
// the Cloud): the runner's comparison (src/finance/reconcileTransfers.ts) and the runner's adoption by request_id
// (src/payouts/webhookAdopt.ts), run by the company's Durable Object on its alarm, hourly, only while the company has a
// payout at Airwallex that is SUBMITTING or was PAID within the last days:
//
//   - a SUBMITTING row (the answer to the create was lost, or the object died after Airwallex accepted) is looked up by
//     its request_id and adopted exactly once, by the compare-and-set on the row, only if it is exactly this payout under
//     the signed terms; anything else is refused once and flagged, never adopted;
//   - a PAID row that Airwallex has as FAILED or CANCELLED gets the one transfer.recheck_requested row, so the follow-up
//     records the return; nothing is sent again;
//   - reads only (two GETs): the reconciliation holds no create, and the simulated bank (the object's own state, /try's
//     stand-in) is never read;
//   - a company with nothing open at Airwallex gets no alarm and no call for it.
//
// Test money only: "Airwallex" is the in-memory stand-in behind ids of Airwallex's shape (as test/cloud-awx-act.test.ts).
import Database from "better-sqlite3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { AirwallexAmbiguous } from "../src/airwallex/client.js";
import { FakePayeeNames } from "../src/airwallex/payeeName.js";
import { RoutedRail, type ActGuard, type Rails3 } from "../src/airwallex/routedRail.js";
import { openDb, type DB } from "../src/db/open.js";
import { airwallexActions, ActVerifier, memoryActStore, type ActStore } from "../src/engine/awxActions.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { RECONCILE_PAID_DAYS } from "../src/payouts/reconcileOpen.js";
import { SAMPLES } from "../cloud/src/engine/samples.gen.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import type { EngineAnswer } from "../cloud/src/engine/object.js";
import { sqliteDoStorage } from "./support/doStorage.js";

const T0 = new Date("2026-12-02T09:00:00Z");
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); });
beforeEach(() => { vi.setSystemTime(T0); });
afterAll(() => { vi.useRealTimers(); });
const later = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms));
const HOUR = 3_600_000;

const RP = "engine.example.invalid";
const ORIGIN = `https://${RP}`;
const count = (db: DB, sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;
const events = (db: DB, event: string) => count(db, "SELECT COUNT(*) AS n FROM audit_log WHERE event = ?", event);
const statusOf = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;

/** The in-memory stand-in as "Airwallex": its ids in Airwallex's shape, and every call it is asked, by name. */
function asAirwallex(fake: FakeAirwallex, calls: string[]): Rails3 {
  const out = (v: unknown): unknown => typeof v === "string" ? v.replace(/^([a-z]+)_(\d+)$/, "awx-$1-$2")
    : Array.isArray(v) ? v.map(out) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, out(x)])) : v;
  const back = (v: unknown): unknown => typeof v === "string" ? v.replace(/^awx-([a-z]+)-(\d+)$/, "$1_$2")
    : Array.isArray(v) ? v.map(back) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, back(x)])) : v;
  return new Proxy(fake, { get: (t, k) => {
    const f = (t as unknown as Record<string | symbol, unknown>)[k];
    return typeof f === "function" ? async (...a: unknown[]) => { calls.push(String(k)); return out(await (f as (...x: unknown[]) => Promise<unknown>).apply(t, a.map(back))); } : f;
  } }) as unknown as Rails3;
}
const creates = (calls: string[]) => calls.filter((c) => /^create(Payout)?Transfer$/.test(c)).length;

function memoryGuard() {
  const g = { off: null as string | null, blocked: async () => g.off, sendable: async () => undefined, spend: async () => undefined, release: async () => undefined };
  return g satisfies ActGuard;
}
function memoryDocs(): DocStore {
  const kept = new Map<string, Buffer>();
  return { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (p) => kept.get(p)! };
}

interface World { awxFake: FakeAirwallex; sim: FakeAirwallex; calls: string[]; store: ActStore; guard: ReturnType<typeof memoryGuard>; rail: RoutedRail; docs: DocStore; phone: FakeAuthenticator }

/** One engine over a ledger, as the Durable Object opens it each time its memory is new, on the company's two banks. */
function engineOver(w: World, db: DB) {
  useDocStore(db, w.docs);
  const named = Object.assign(new FakePayeeNames(), { confirmAll: true });
  const host = new EngineHost({
    db, reader: parserOnly, rails: { rail: w.rail, sim: w.rail, get batches() { return w.rail.batches; } } as never,
    payeeVerifier: () => new ActVerifier(named, w.guard, () => undefined),
    rp: { rpId: RP, origin: ORIGIN }, company: { name: "Reconcile Co", lang: "en" }, vault: null, feed: null, samples: SAMPLES,
  });
  return { db, host, acts: airwallexActions({ host, db, rail: w.rail, guard: w.guard, store: w.store }) };
}

let counter = 0;
/** A company with its passkey and the new supplier's invoice, the supplier added at Airwallex and the payment planned there. */
async function company(o: { airwallex?: boolean; cancelWindow?: true } = {}) {
  const awxFake = new FakeAirwallex();
  const sim = new FakeAirwallex();
  const calls: string[] = [];
  const store = memoryActStore();
  const guard = memoryGuard();
  if (o.airwallex === false) guard.off = "Airwallex actions are switched off (awx_act)";
  const rail = new RoutedRail(asAirwallex(awxFake, calls), sim as unknown as Rails3, store, guard);
  const w: World = { awxFake, sim, calls, store, guard, rail, docs: memoryDocs(), phone: new FakeAuthenticator() };
  const e = engineOver(w, openDb(":memory:"));
  await e.host.seed();
  const start = await e.host.passkeyStart();
  await e.host.passkeyFinish({ code: start.code, credential: w.phone.register({ challenge: start.challenge, origin: ORIGIN, rpId: RP }), label: "Test Owner" });
  const sign = (p: { id: string; terms_sha256: string; challenge: string }) => ({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: w.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) });
  const invoiceId = (await e.host.uploadSample("unknown"))!.invoice!.id;
  const added = await e.acts.addSupplier(invoiceId, { by: "Test Owner", how: "Called Zeeland's finance desk on the number in our contract file", address: { street: "Havenweg 1", city: "Vlissingen", postcode: "4381 AA" } });
  if (!added.ok) throw new Error(added.reason);
  expect((await e.acts.approve(sign(added.proposal))).status).toBe("approved");
  if (o.cancelWindow) e.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.cooldown_minutes', '5', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(new Date().toISOString());
  const planned = await e.acts.propose(invoiceId);
  if (!planned.ok) throw new Error(planned.reason);
  return { ...w, ...e, sign, invoiceId, p: planned.proposal };
}
type Company = Awaited<ReturnType<typeof company>>;

/** Paid at Airwallex as usual: one transfer there, PAID in the ledger. */
async function paidAtAirwallex(c: Company) {
  expect(await c.acts.approve(c.sign(c.p))).toMatchObject({ status: "approved", settled: { transfer_status: "PAID" } });
  expect(c.awxFake.transfers).toHaveLength(1);
  return c.awxFake.transfers[0]!;
}

/**
 * Airwallex accepted the transfer and the object died before the ledger heard: its ledger at that instant (taken inside
 * Airwallex's create, after the transfer was made), as a new engine over the same banks.
 */
async function diedAfterCreate(c: Company) {
  let image: Buffer | null = null;
  const fake = c.awxFake as unknown as { createPayoutTransfer: (t: unknown) => Promise<unknown> };
  const make = fake.createPayoutTransfer.bind(c.awxFake);
  fake.createPayoutTransfer = async (t) => { await make(t); image = c.db.serialize(); throw new Error("killed"); };
  await c.acts.approve(c.sign(c.p));
  fake.createPayoutTransfer = make;
  expect(image).not.toBeNull();
  const ledger = new Database(image!) as unknown as DB;
  ledger.pragma("foreign_keys = ON");
  expect(c.awxFake.transfers).toHaveLength(1);
  expect(ledger.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "SUBMITTING", transfer_id: null }]);
  expect(statusOf(ledger, c.p.id)).toBe("EXECUTING");
  return engineOver(c, ledger);
}

describe("the engine's reconciliation of its open payouts at Airwallex (EngineHost.reconcile through the Cloud's actions)", () => {
  it("E: a payout PAID in the ledger that Airwallex has as CANCELLED (its webhook lost) is asked for once, and the follow-up records the return; nothing is sent again", async () => {
    const c = await company();
    const tr = await paidAtAirwallex(c);
    expect(c.acts.reconcilable()).toBe(1);
    // The supplier's bank returned it (Airwallex: FAILED, then CANCELLED); no webhook reaches the Cloud.
    tr.status = "CANCELLED";
    tr.failureType = "BENEFICIARY_BANK_RETURNED";
    const before = creates(c.calls);

    const out = await c.acts.reconcile();
    expect(out.asked).toHaveLength(1);
    expect(events(c.db, "transfer.recheck_requested")).toBe(1);
    expect(JSON.parse((c.db.prepare("SELECT payload_json FROM audit_log WHERE event = 'transfer.recheck_requested'").get() as { payload_json: string }).payload_json)).toMatchObject({ by: "reconciliation", airwallex_status: "CANCELLED" });
    expect(events(c.db, "transfer.returned_after_paid")).toBe(1);
    expect(c.db.prepare("SELECT status FROM transfers").all()).toEqual([{ status: "CANCELLED" }]);
    expect((await c.host.invoice(c.invoiceId))!.status).toBe("needs_review");

    // Asked once: the next reconciliation has nothing open at Airwallex and calls nothing.
    expect(c.acts.reconcilable()).toBe(0);
    const reads = c.calls.length;
    expect(await c.acts.reconcile()).toMatchObject({ asked: [], adopted: [] });
    expect(c.calls.length).toBe(reads);
    expect(events(c.db, "transfer.recheck_requested")).toBe(1);
    expect(events(c.db, "transfer.returned_after_paid")).toBe(1);
    // Never sent again under that approval.
    expect((await c.acts.retry(c.p.id)).status).toBe("nothing_to_retry");
    expect((await c.acts.approve(c.sign(c.p))).status).toBe("already");
    expect(creates(c.calls)).toBe(before);
    expect(c.awxFake.transfers).toHaveLength(1);
  });

  it("a payout Airwallex agrees with: one GET, nothing written", async () => {
    const c = await company();
    await paidAtAirwallex(c);
    const rows = count(c.db, "SELECT COUNT(*) AS n FROM audit_log");
    const reads = c.calls.length;
    expect(await c.acts.reconcile()).toMatchObject({ adopted: [], asked: [], differences: [] });
    expect(c.calls.slice(reads)).toEqual(["getTransfer"]);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM audit_log")).toBe(rows);
  });

  it("D: SUBMITTING after Airwallex accepted (the object died): looked up by request_id, adopted once, never created; the resume then finishes it with no second create", async () => {
    const c = await company();
    const after = await diedAfterCreate(c);
    expect(after.acts.reconcilable()).toBe(1);
    const made = creates(c.calls);
    const out = await after.acts.reconcile();
    expect(out.adopted).toEqual([expect.objectContaining({ outcome: "adopted" })]);
    expect(creates(c.calls)).toBe(made);
    expect(events(after.db, "transfer.adopted")).toBe(1);
    expect(JSON.parse((after.db.prepare("SELECT payload_json FROM audit_log WHERE event = 'transfer.adopted'").get() as { payload_json: string }).payload_json)).toMatchObject({ via: "reconciliation" });
    expect(after.db.prepare("SELECT transfer_id FROM transfers").get()).toEqual({ transfer_id: c.awxFake.transfers[0]!.id.replace(/^tr_/, "awx-tr-") });

    expect((await after.acts.resume()).resumed).toEqual([{ id: c.p.id, outcome: "EXECUTED" }]);
    expect(creates(c.calls)).toBe(made);
    expect(c.awxFake.transfers).toHaveLength(1);
    expect(events(after.db, "transfer.adopted")).toBe(1);
    expect(await after.acts.reconcile()).toMatchObject({ adopted: [] });
    expect(events(after.db, "transfer.adopted")).toBe(1);
  });

  it("D, raced: the reconciliation, the resume, a retry and a new Face ID at once adopt once and send nothing", async () => {
    const c = await company();
    const after = await diedAfterCreate(c);
    const made = creates(c.calls);
    const [r1, resumed, retried, again, r2] = await Promise.all([after.acts.reconcile(), after.acts.resume(), after.acts.retry(c.p.id), after.acts.approve(c.sign(c.p)), after.acts.reconcile()]);
    // Whoever reads first adopts (the resume's executor or the reconciliation); the other finds the row taken.
    expect([...r1.adopted, ...r2.adopted].filter((a) => a.outcome === "adopted").length).toBeLessThanOrEqual(1);
    expect([...r1.adopted, ...r2.adopted].filter((a) => a.outcome === "refused")).toEqual([]);
    expect(resumed.resumed).toEqual([{ id: c.p.id, outcome: "EXECUTED" }]);
    expect(retried.status).toBe("nothing_to_retry");
    expect(again.status).toBe("already");
    expect(events(after.db, "transfer.adopted")).toBe(1);
    expect(events(after.db, "transfer.adopt_refused")).toBe(0);
    expect(creates(c.calls)).toBe(made);
    expect(c.awxFake.transfers).toHaveLength(1);
  });

  it("D, raced the other way round: the reconciliation is queued before the resume; still one adoption, no create", async () => {
    const c = await company();
    const after = await diedAfterCreate(c);
    const made = creates(c.calls);
    const r = after.acts.reconcile();
    await Promise.resolve();
    await new Promise((x) => setTimeout(x, 0)); // the reconciliation is in the engine's queue first
    const [out, resumed] = await Promise.all([r, after.acts.resume()]);
    expect(out.adopted.map((a) => a.outcome)).toEqual(["adopted"]);
    expect(resumed.resumed).toEqual([{ id: c.p.id, outcome: "EXECUTED" }]);
    expect(events(after.db, "transfer.adopted")).toBe(1);
    expect(creates(c.calls)).toBe(made);
    expect(c.awxFake.transfers).toHaveLength(1);
  });

  it("D for a payment the lost answer left FAILED (Airwallex's list lagged): nothing in the Cloud re-runs it; the reconciliation adopts it once, and nothing is sent", async () => {
    const c = await company();
    const fake = c.awxFake as unknown as { createPayoutTransfer: (t: unknown) => Promise<unknown>; findTransferByRequestIdStrict: (r: string) => Promise<unknown>; findTransferByRequestId: (r: string) => Promise<unknown> };
    const make = fake.createPayoutTransfer.bind(c.awxFake), strict = fake.findTransferByRequestIdStrict.bind(c.awxFake), loose = fake.findTransferByRequestId.bind(c.awxFake);
    let lag = true;
    fake.createPayoutTransfer = async (t) => { await make(t); throw new AirwallexAmbiguous("/api/v1/transfers/create", new Error("socket hang up")); };
    fake.findTransferByRequestIdStrict = async (r) => (lag ? undefined : strict(r));
    fake.findTransferByRequestId = async (r) => (lag ? undefined : loose(r));
    await c.acts.approve(c.sign(c.p));
    fake.createPayoutTransfer = make;
    lag = false;
    expect(c.db.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "SUBMITTING", transfer_id: null }]);
    expect(statusOf(c.db, c.p.id)).toBe("FAILED");
    expect(c.host.resumable()).toEqual({ stuck: [], waiting: [] });
    const made = creates(c.calls);

    const out = await c.acts.reconcile();
    expect(out.adopted).toEqual([expect.objectContaining({ outcome: "adopted" })]);
    expect(events(c.db, "transfer.adopted")).toBe(1);
    expect(c.db.prepare("SELECT transfer_id FROM transfers").get()).toEqual({ transfer_id: c.awxFake.transfers[0]!.id.replace(/^tr_/, "awx-tr-") });
    expect(await c.acts.reconcile()).toMatchObject({ adopted: [] });
    expect((await c.acts.retry(c.p.id)).status).toBe("nothing_to_retry");
    expect(await c.acts.resume()).toMatchObject({ resumed: [] });
    expect(events(c.db, "transfer.adopted")).toBe(1);
    expect(creates(c.calls)).toBe(made);
    expect(c.awxFake.transfers).toHaveLength(1);
  });

  it("D, a mismatch: Airwallex holds another payout under the request_id: refused once and flagged, never adopted, not asked again", async () => {
    const c = await company();
    const after = await diedAfterCreate(c);
    c.awxFake.transfers[0]!.amountCents += 1; // one cent more than the CFO signed
    const out = await after.acts.reconcile();
    expect(out.adopted).toEqual([expect.objectContaining({ outcome: "refused", reason: expect.stringContaining("not this payout") })]);
    expect(events(after.db, "transfer.adopt_refused")).toBe(1);
    expect(events(after.db, "airwallex.disagrees")).toBe(1);
    expect(events(after.db, "transfer.adopted")).toBe(0);
    expect(after.db.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "SUBMITTING", transfer_id: null }]);
    // Not asked again: no read for it, no second refusal row.
    const reads = c.calls.length;
    await after.acts.reconcile();
    expect(c.calls.length).toBe(reads);
    expect(events(after.db, "transfer.adopt_refused")).toBe(1);
    expect(creates(c.calls)).toBe(1);
  });

  it("D, not at Airwallex yet: nothing written, nothing created (the resume resends, the reconciliation never does)", async () => {
    const c = await company();
    const after = await diedAfterCreate(c);
    c.awxFake.transfers.length = 0; // Airwallex lists nothing under the request_id
    const rows = count(after.db, "SELECT COUNT(*) AS n FROM audit_log");
    const calls = c.calls.length;
    expect((await after.acts.reconcile()).adopted).toEqual([expect.objectContaining({ outcome: "not_found" })]);
    expect(count(after.db, "SELECT COUNT(*) AS n FROM audit_log")).toBe(rows);
    expect(c.calls.slice(calls)).toEqual(["findTransferByRequestIdStrict"]);
    expect(after.db.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "SUBMITTING", transfer_id: null }]);
    // Still open: read again at the next reconciliation.
    expect(after.acts.reconcilable()).toBe(1);
  });

  it("D, not at Airwallex yet and the key that signed it stopped since: the resume sends nothing again on that signature (should-fix 3)", async () => {
    const c = await company();
    const after = await diedAfterCreate(c);
    c.awxFake.transfers.length = 0; // Airwallex lists nothing under the request_id
    after.db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = ?").run(c.phone.credentialId);
    const made = creates(c.calls);
    expect((await after.acts.resume()).resumed).toEqual([{ id: c.p.id, outcome: expect.stringMatching(/approval key that signed .* stopped since .*revoked.*nothing is sent again/) as string }]);
    expect(creates(c.calls)).toBe(made);
    expect(c.awxFake.transfers).toHaveLength(0);
    expect(statusOf(after.db, c.p.id)).toBe("FAILED");
    // Still open: looked up at the next reconciliation, never closed blind.
    expect(after.db.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "SUBMITTING", transfer_id: null }]);
  });

  it("nothing open: a company paid on the simulated bank (/try's stand-in) is never read; a payout PAID more than the window ago is not read again", async () => {
    const sim = await company({ airwallex: false });
    expect(await sim.acts.approve(sim.sign(sim.p))).toMatchObject({ status: "approved", settled: { transfer_status: "PAID" } });
    expect(sim.awxFake.transfers).toHaveLength(0);
    expect(sim.acts.reconcilable()).toBe(0);
    const reads = sim.calls.length;
    expect(await sim.acts.reconcile()).toMatchObject({ adopted: [], asked: [], differences: [] });
    expect(sim.calls.length).toBe(reads);

    const c = await company();
    await paidAtAirwallex(c);
    later((RECONCILE_PAID_DAYS + 1) * 24 * HOUR);
    expect(c.acts.reconcilable()).toBe(0);
    const calls = c.calls.length;
    await c.acts.reconcile();
    expect(c.calls.length).toBe(calls);
  });

  it("Airwallex switched off for the company: open payouts stay open, nothing is read", async () => {
    const c = await company();
    await paidAtAirwallex(c);
    c.guard.off = "Airwallex actions are off for /try test companies (awx_act_try)";
    const calls = c.calls.length;
    expect(await c.acts.reconcile()).toMatchObject({ adopted: [], asked: [], skipped: expect.stringContaining("awx_act_try") });
    expect(c.calls.length).toBe(calls);
    expect(c.acts.reconcilable()).toBe(1);
  });

  it("holds no create: the reconciliation's rail has only the two GETs", async () => {
    const c = await company();
    const after = await diedAfterCreate(c);
    const seen: string[] = [];
    // Every method of the routed rail that could send money throws if the reconciliation reaches for it.
    for (const m of ["createTransfer", "createPayoutTransfer", "createConversion", "createConversionAny", "transitionTransfer"] as const) {
      (c.rail as unknown as Record<string, unknown>)[m] = async () => { seen.push(m); throw new Error(`${m} in the reconciliation`); };
    }
    expect((await after.acts.reconcile()).adopted.map((a) => a.outcome)).toEqual(["adopted"]);
    expect(seen).toEqual([]);
  });
});

// ---- The Durable Object (cloud/src/engine/object.ts): when the reconciliation runs ----------------------------------------

vi.mock("cloudflare:workers", () => ({ DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} } }));
type Handle = { api: Partial<EngineApi>; resume?: () => Promise<unknown>; pending?: () => { stuck: string[]; waiting: { proposal_id: string; not_before: string }[] }; reconcile?: () => Promise<{ adopted: number }>; reconcilable?: () => number };
const world = vi.hoisted(() => ({ make: null as null | (() => Handle), reconciles: 0 }));
vi.mock("../cloud/src/engine/hostWorker.js", () => ({ openHost: async () => world.make!() }));
beforeEach(() => { world.reconciles = 0; world.make = null; });

interface TestObject { call(tenantId: string, method: keyof EngineApi, args: unknown[]): Promise<EngineAnswer>; alarm(): Promise<void> }
const A = "t_reconcile001";

function objectStorage() {
  const sdb = new Database(":memory:");
  const alarms: number[] = [];
  const s = Object.assign(sqliteDoStorage(sdb), { setAlarm: async (t: number) => { alarms.push(t); }, getAlarm: async () => alarms.at(-1) ?? null, deleteAlarm: async () => {}, deleteAll: async () => {} });
  return { s, sdb, alarms };
}
async function object(s: unknown, env: unknown = {}): Promise<TestObject> {
  const { CompanyEngine } = await import("../cloud/src/engine/object.js");
  return new (CompanyEngine as unknown as new (ctx: unknown, env: unknown) => TestObject)({ storage: s }, env);
}
/** The engine as hostWorker.ts opens it (cloud/src/engine/hostWorker.ts): its actions through the Cloud's, its resume and reconciliation. */
const real = (e: ReturnType<typeof engineOver>): Handle => ({
  api: { status: () => e.host.status() as never, approve: (a) => e.acts.approve(a), retry: (id) => e.acts.retry(id), forgetPasskey: (p) => e.host.forgetPasskey(p) },
  resume: () => e.acts.resume(),
  pending: () => e.host.resumable(),
  reconcile: async () => { world.reconciles++; const r = await e.acts.reconcile(); return { adopted: r.adopted.filter((a) => a.outcome === "adopted").length }; },
  reconcilable: () => e.acts.reconcilable(),
});
const reconcileAt = (sdb: Database.Database) => (sdb.prepare("SELECT value FROM do_state WHERE key = 'reconcile_at'").get() as { value: string } | undefined)?.value ?? null;

describe("the company's Durable Object runs the reconciliation on its alarm", () => {
  it("after a payout at Airwallex: due in an hour, the alarm armed for it; hourly while it is recent; a late return recorded once; then no alarm", async () => {
    const { RECONCILE_MS } = await import("../cloud/src/engine/object.js");
    expect(RECONCILE_MS).toBe(HOUR);
    const c = await company();
    const { s, sdb, alarms } = objectStorage();
    world.make = () => real(c);
    const o = await object(s);
    expect((await o.call(A, "approve", [c.sign(c.p)])).ok).toBe(true);
    expect(c.awxFake.transfers).toHaveLength(1);
    const due = Number(reconcileAt(sdb));
    expect(due).toBe(Date.now() + HOUR);
    expect(alarms.at(-1)).toBe(due);

    // Not before it is due.
    await o.alarm();
    expect(world.reconciles).toBe(0);
    vi.setSystemTime(new Date(due));
    await o.alarm();
    expect(world.reconciles).toBe(1);
    expect(Number(reconcileAt(sdb))).toBe(due + HOUR);
    expect(alarms.at(-1)).toBe(due + HOUR);

    const tr = c.awxFake.transfers[0]!;
    tr.status = "CANCELLED";
    tr.failureType = "BENEFICIARY_BANK_RETURNED";
    vi.setSystemTime(new Date(due + HOUR));
    const set = alarms.length;
    await o.alarm();
    expect(world.reconciles).toBe(2);
    expect(events(c.db, "transfer.returned_after_paid")).toBe(1);
    expect(reconcileAt(sdb)).toBeNull();
    expect(alarms.length).toBe(set);
    later(10 * HOUR);
    await o.alarm();
    expect(world.reconciles).toBe(2);
  });

  it("stops once the payout is no longer recent: one reconciliation an hour, for the window, then none", async () => {
    const c = await company();
    const { s, sdb } = objectStorage();
    world.make = () => real(c);
    const o = await object(s);
    expect((await o.call(A, "approve", [c.sign(c.p)])).ok).toBe(true);
    for (let i = 0; i < RECONCILE_PAID_DAYS * 24 + 2; i++) {
      const at = reconcileAt(sdb);
      if (!at) break;
      vi.setSystemTime(new Date(Number(at)));
      await o.alarm();
    }
    expect(world.reconciles).toBeGreaterThanOrEqual(RECONCILE_PAID_DAYS * 24 - 1);
    expect(world.reconciles).toBeLessThanOrEqual(RECONCILE_PAID_DAYS * 24 + 1);
    expect(reconcileAt(sdb)).toBeNull();
  });

  it("a company paid on the simulated bank: no reconciliation row, no alarm for it, no call", async () => {
    const c = await company({ airwallex: false });
    const { s, sdb, alarms } = objectStorage();
    world.make = () => real(c);
    const o = await object(s);
    expect((await o.call(A, "approve", [c.sign(c.p)])).ok).toBe(true);
    expect(c.sim.transfers).toHaveLength(1);
    expect(reconcileAt(sdb)).toBeNull();
    // The one alarm is the approve's own watch (open item A), set before it ran; nothing after it.
    expect(alarms).toHaveLength(1);
    later(2 * HOUR);
    const reads = c.calls.length;
    await o.alarm();
    expect(world.reconciles).toBe(0);
    expect(c.calls.length).toBe(reads);
    expect(alarms).toHaveLength(1);
  });

  it("restarted after Airwallex accepted and the object died: the alarm's reconciliation, its resume, a retry and an approve at once pay once", async () => {
    const c = await company();
    const after = await diedAfterCreate(c);
    const { s, sdb } = objectStorage();
    world.make = () => real(after);
    const o = await object(s);
    expect((await o.call(A, "status", [])).ok).toBe(true);
    // Started with a payout open at Airwallex: its reconciliation is due within the hour, the resume within seconds.
    expect(Number(reconcileAt(sdb))).toBe(Date.now() + HOUR);
    // Both due at once (the resume could not reach Airwallex until now, say).
    vi.setSystemTime(new Date(Number(reconcileAt(sdb))));
    const made = creates(c.calls);
    const [, retried, approved] = await Promise.all([o.alarm(), o.call(A, "retry", [c.p.id]), o.call(A, "approve", [c.sign(c.p)])]);
    expect(world.reconciles).toBe(1);
    expect(retried).toMatchObject({ ok: true, value: { status: "nothing_to_retry" } });
    expect(approved).toMatchObject({ ok: true, value: { status: "already" } });
    expect(statusOf(after.db, c.p.id)).toBe("EXECUTED");
    expect(events(after.db, "transfer.adopted")).toBe(1);
    expect(creates(c.calls)).toBe(made);
    expect(c.awxFake.transfers).toHaveLength(1);
  });
});

// ---- A closed company (review of 21 Dec 2026): its object only drops the approval keys, wipes, and looks up what was sent ----

describe("a closed company's Durable Object", () => {
  /** The cloud's database as the object reads it: the company's row (and the platform freeze's table, which its reader makes). */
  function cloudDb() {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, closed_at TEXT)");
    db.prepare("INSERT INTO tenants (id, name) VALUES (?, 'Reconcile Co')").run(A);
    const stmt = (sql: string, params: unknown[] = []) => ({
      bind: (...v: unknown[]) => stmt(sql, v),
      run: async () => ({ meta: { changes: db.prepare(sql).run(...params).changes } }),
      first: async () => (db.prepare(sql).get(...params) as unknown) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...params) as unknown[] }),
    });
    const DB = { prepare: (sql: string) => stmt(sql), batch: async (x: { run(): Promise<unknown> }[]) => { const out = []; for (const y of x) out.push(await y.run()); return out; } };
    return { db, DB, close: () => db.prepare("UPDATE tenants SET closed_at = ? WHERE id = ?").run(new Date().toISOString(), A) };
  }
  const window = (sdb: Database.Database) => sdb.prepare("SELECT key FROM do_state WHERE key LIKE 'window:%'").all();
  /** The payment signed, waiting in a cancel window of 5 minutes; nothing sent yet. */
  async function signedInWindow(c: Company, o: TestObject) {
    const out = await o.call(A, "approve", [c.sign(c.p)]);
    expect(out).toMatchObject({ ok: true, value: { status: "approved", cooldown_until: expect.any(String) as string } });
    await c.host.confirmation({ proposal_id: c.p.id, delivered: true });
    expect(creates(c.calls)).toBe(0);
  }

  it("a signed payment whose cancel window ends after the close is never paid, by the loaded engine or by one started anew; the same payment is paid while the company is open", async () => {
    for (const closed of [false, true]) for (const anew of [false, true]) {
      const c = await company({ cancelWindow: true });
      const { s, sdb, alarms } = objectStorage();
      const cloud = cloudDb();
      world.make = () => real(c);
      let o = await object(s, { DB: cloud.DB });
      await signedInWindow(c, o);
      expect(window(sdb)).toHaveLength(1);
      if (closed) cloud.close();
      if (anew) o = await object(s, { DB: cloud.DB });
      later(6 * 60_000);
      await o.alarm();
      later(3 * 60_000);
      await o.alarm(); // the resume's turn, when it has one
      expect(c.awxFake.transfers.length + c.sim.transfers.length, `closed ${closed}, anew ${anew}`).toBe(closed ? 0 : 1);
      if (!closed) continue;
      expect(creates(c.calls)).toBe(0);
      expect(statusOf(c.db, c.p.id)).toBe("APPROVED");
      // No alarm left that would only find the same again.
      const set = alarms.length;
      later(HOUR);
      await o.alarm();
      expect(alarms.length).toBe(set);
    }
  });

  it("what was sent before the close is still looked up every hour: a late return is recorded, and nothing is sent", async () => {
    const c = await company();
    const { s, sdb } = objectStorage();
    const cloud = cloudDb();
    world.make = () => real(c);
    const o = await object(s, { DB: cloud.DB });
    expect((await o.call(A, "approve", [c.sign(c.p)])).ok).toBe(true);
    const made = creates(c.calls);
    expect(c.awxFake.transfers).toHaveLength(1);
    cloud.close();
    const due = Number(reconcileAt(sdb));
    vi.setSystemTime(new Date(due));
    await o.alarm();
    expect(world.reconciles).toBe(1);
    expect(Number(reconcileAt(sdb))).toBe(due + HOUR);
    Object.assign(c.awxFake.transfers[0]!, { status: "CANCELLED", failureType: "BENEFICIARY_BANK_RETURNED" });
    vi.setSystemTime(new Date(due + HOUR));
    await o.alarm();
    expect(events(c.db, "transfer.returned_after_paid")).toBe(1);
    expect(creates(c.calls)).toBe(made);
  });

  it("a payout whose answer was lost before the close is adopted by its request id; it is not sent again and nothing is resumed", async () => {
    const c = await company();
    const after = await diedAfterCreate(c);
    const { s, sdb } = objectStorage();
    const cloud = cloudDb();
    const resumes: number[] = [];
    world.make = () => { const h = real(after); return { ...h, resume: async () => { resumes.push(1); return h.resume!(); } }; };
    const o = await object(s, { DB: cloud.DB });
    expect((await o.call(A, "status", [])).ok).toBe(true);
    cloud.close();
    const made = creates(c.calls);
    vi.setSystemTime(new Date(Number(reconcileAt(sdb))));
    await o.alarm();
    later(2 * HOUR);
    await o.alarm();
    expect(events(after.db, "transfer.adopted")).toBe(1);
    expect(resumes).toEqual([]);
    expect(creates(c.calls)).toBe(made);
    expect(c.awxFake.transfers).toHaveLength(1);
  });

  it("every other action is refused, on an engine loaded before the close too; the approval keys are dropped and the wipe runs", async () => {
    const { ENGINE_METHODS } = await import("../cloud/src/engine/api.js");
    const c = await company();
    const { s } = objectStorage();
    const cloud = cloudDb();
    world.make = () => real(c);
    const o = await object(s, { DB: cloud.DB });
    expect((await o.call(A, "status", [])).ok).toBe(true);
    cloud.close();
    for (const m of ENGINE_METHODS.filter((x) => x !== "forgetPasskey" && x !== "wipe")) {
      expect(await o.call(A, m, [c.p.id]), m).toEqual({ ok: false, error: "this company is closed: its engine only drops the approval keys, looks up the payouts already sent and wipes" });
    }
    expect(await o.call(A, "forgetPasskey", ["u_1"])).toMatchObject({ ok: true });
    expect(await o.call(A, "wipe", [])).toEqual({ ok: true, value: undefined });
    expect(creates(c.calls)).toBe(0);
  });

  it("a company whose row cannot be read, or is gone, is not open: nothing is paid; the alarm asks again", async () => {
    const c = await company({ cancelWindow: true });
    const { s, sdb, alarms } = objectStorage();
    const cloud = cloudDb();
    world.make = () => real(c);
    const o = await object(s, { DB: cloud.DB });
    await signedInWindow(c, o);
    cloud.db.exec("ALTER TABLE tenants RENAME TO tenants_away");
    later(6 * 60_000);
    expect(await o.call(A, "retry", [c.p.id])).toMatchObject({ ok: false, error: expect.stringMatching(/could not be read/) as string });
    await o.alarm();
    expect(c.awxFake.transfers.length + c.sim.transfers.length).toBe(0);
    expect(window(sdb)).toHaveLength(1);
    expect(alarms.at(-1)! - Date.now()).toBeGreaterThan(4 * 60_000);
    cloud.db.exec("ALTER TABLE tenants_away RENAME TO tenants");
    cloud.db.exec("DELETE FROM tenants");
    expect((await o.call(A, "retry", [c.p.id])).ok).toBe(false);
    expect(c.awxFake.transfers.length + c.sim.transfers.length).toBe(0);
  });
});
