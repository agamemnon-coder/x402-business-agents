// A lost answer never locks a bill or a supplier for good (24 December): a payment whose bank never answered may be tried
// again in its signed time, under the same request id; past it, one the bank twice says it does not have is closed as never
// sent, and its bill needs a new request id and a new signature. Never two payments for one bill.
import Database from "better-sqlite3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AirwallexAmbiguous } from "../src/airwallex/client.js";
import { FakePayeeNames } from "../src/airwallex/payeeName.js";
import type { Transfer } from "../src/airwallex/port.js";
import { RoutedRail, type ActGuard, type Rails3 } from "../src/airwallex/routedRail.js";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { openDb, type DB } from "../src/db/open.js";
import { ActVerifier, airwallexActions, memoryActStore, type ActStore } from "../src/engine/awxActions.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { batchesFor } from "../src/cloudsync/client.js";
import { NEVER_SENT_APART_MS } from "../src/payouts/neverSent.js";
import { listedWords } from "../src/payouts/openBatches.js";
import { recordBlocked } from "../src/policy/blocked.js";
import { flowEvents } from "../cloud/src/flow.js";
import { testCloud } from "./support/cloud.js";
import { push } from "./support/pushed.js";
import { reconcileOpenPayouts } from "../src/payouts/reconcileOpen.js";
import { recordFoundAfterClose, replacementRequestId } from "../src/payouts/requestId.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { SAMPLES } from "../cloud/src/engine/samples.gen.js";

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); });
beforeEach(() => { vi.setSystemTime(new Date("2026-12-02T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });
const later = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms));
const HOUR = 3_600_000, MINUTE = 60_000;
const RP = "engine.example.invalid", ORIGIN = `https://${RP}`;
const lost = (path: string) => new AirwallexAmbiguous(path, new Error("socket hang up"));

type Calls = Record<"createPayoutTransfer" | "createPayoutBeneficiary" | "findTransferByRequestIdStrict", (a: unknown) => Promise<unknown>>;
interface World { bank: FakeAirwallex; calls: Calls; sent: string[]; guard: { off: string | null } & ActGuard; rail: RoutedRail; store: ActStore; docs: DocStore; phone: FakeAuthenticator }
let counter = 0;

function engineOver(w: World, db: DB) {
  useDocStore(db, w.docs);
  const named = Object.assign(new FakePayeeNames(), { confirmAll: true });
  const host = new EngineHost({
    db, reader: parserOnly, rails: { rail: w.rail, sim: w.rail, get batches() { return w.rail.batches; } } as never,
    payeeVerifier: () => new ActVerifier(named, w.guard, () => undefined),
    rp: { rpId: RP, origin: ORIGIN }, company: { name: "Never Sent Co", lang: "en" }, vault: null, feed: null, samples: SAMPLES,
  });
  const acts = airwallexActions({ host, db, rail: w.rail, guard: w.guard, store: w.store });
  const one = <T>(sql: string, ...a: unknown[]) => db.prepare(sql).get(...a) as T;
  return {
    db, host, acts, one,
    events: (event: string) => one<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE event = ?", event).n,
    status: (id: string) => one<{ status: string }>("SELECT status FROM proposals WHERE proposal_id = ?", id).status,
    row: (rid: string) => one<{ status: string; transfer_id: string | null; failure_type: string | null }>("SELECT status, transfer_id, failure_type FROM transfers WHERE request_id = ?", rid),
    sign: (p: { id: string; terms_sha256: string; challenge: string }) => ({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: w.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) }),
  };
}

const HOW = { by: "Test Owner", how: "Called Zeeland's finance desk on the number in our contract file", address: { street: "Havenweg 1", city: "Vlissingen", postcode: "4381 AA" } };

/** A company with its passkey and a new supplier's invoice, that supplier not added yet. */
async function start() {
  const bank = new FakeAirwallex(), calls = bank as unknown as Calls, sent: string[] = [];
  const guard = { off: null as string | null, blocked: async () => guard.off, sendable: async () => undefined, spend: async () => undefined, release: async () => undefined };
  const store = memoryActStore(), kept = new Map<string, Buffer>();
  // The bank's ids in Airwallex's shape, so the engine knows whose they are.
  const map = (re: RegExp, to: string) => { const go = (v: unknown): unknown => typeof v === "string" ? v.replace(re, to) : Array.isArray(v) ? v.map(go) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, go(x)])) : v; return go; };
  const out = map(/^([a-z]+)_(\d+)$/, "awx-$1-$2"), back = map(/^awx-([a-z]+)-(\d+)$/, "$1_$2");
  const awx = new Proxy(bank, { get: (t, k) => {
    const f = (t as unknown as Record<string | symbol, unknown>)[k];
    return typeof f === "function" ? async (...a: unknown[]) => { if (/^create(Payout)?Transfer$/.test(String(k))) sent.push((a[0] as { requestId: string }).requestId); return out(await (f as (...x: unknown[]) => Promise<unknown>).apply(t, a.map(back))); } : f;
  } }) as unknown as Rails3;
  const rail = new RoutedRail(awx, new FakeAirwallex() as unknown as Rails3, store, guard);
  const docs: DocStore = { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (p) => kept.get(p)! };
  const w: World = { bank, calls, sent, guard, rail, store, docs, phone: new FakeAuthenticator() };
  const e = engineOver(w, openDb(":memory:"));
  await e.host.seed();
  const s = await e.host.passkeyStart();
  await e.host.passkeyFinish({ code: s.code, credential: w.phone.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP }), label: "Test Owner" });
  const invoiceId = (await e.host.uploadSample("unknown"))!.invoice!.id;
  return { ...w, ...e, invoiceId, invoice: async () => (await e.host.invoice(invoiceId))!.status };
}
async function addSupplier(c: Awaited<ReturnType<typeof start>>) {
  const added = await c.acts.addSupplier(c.invoiceId, HOW);
  if (!added.ok) throw new Error(added.reason);
  return added.proposal;
}
/** The payment signed, its request lost on the way (`made`: the bank made it all the same, and its list lags behind). */
async function unanswered(o: { made?: true } = {}) {
  const c = await start();
  expect((await c.acts.approve(c.sign(await addSupplier(c)))).status).toBe("approved");
  const planned = await c.acts.propose(c.invoiceId);
  if (!planned.ok) throw new Error(planned.reason);
  const p = planned.proposal;
  const real = c.calls.createPayoutTransfer.bind(c.bank), look = c.calls.findTransferByRequestIdStrict.bind(c.bank);
  c.calls.createPayoutTransfer = async (t) => { if (o.made) { await real(t); c.calls.findTransferByRequestIdStrict = async () => undefined; } throw lost("/transfers/create"); };
  await c.acts.approve(c.sign(p));
  c.calls.createPayoutTransfer = real;
  c.calls.findTransferByRequestIdStrict = look;
  const { kind, rid } = c.one<{ kind: string; rid: string }>("SELECT kind, json_extract(terms_json, '$.transfer_request_id') AS rid FROM proposals WHERE proposal_id = ?", p.id);
  expect([kind, c.status(p.id), c.row(rid)]).toEqual(["supplier_payment", "FAILED", { status: "SUBMITTING", transfer_id: null, failure_type: null }]);
  expect(c.sent).toEqual([rid]);
  return { ...c, p, rid };
}
type Unanswered = Awaited<ReturnType<typeof unanswered>>;
/** Its time over and closed as never sent, the bill ready again. */
async function closed(c: Unanswered) {
  later(30 * MINUTE); await c.acts.reconcile();
  later(NEVER_SENT_APART_MS); await c.acts.reconcile();
  expect(c.row(c.rid)).toEqual({ status: "CANCELLED", transfer_id: null, failure_type: "closed_unsent" });
}

/** This payout as the push sends it to the cloud. */
const pushed = (db: DB, id: string) => batchesFor(db, { audit: { seq: 0, hash: null }, ledger: { entry_id: 0, hash: null }, documents: [] }).flatMap((b) => (b.payments ?? []) as { id: string }[]).find((p) => p.id === id);

describe("a payment to an added supplier whose bank never answered", () => {
  it("in its signed time: tried again it is looked up first, then sent once under the same request id, and paid", async () => {
    const c = await unanswered();
    expect((await c.acts.retry(c.p.id, { neverLeft: true })).status).toBe("nothing_to_retry"); // the payment's page never sends
    expect(await c.acts.retry(c.p.id)).toMatchObject({ status: "retried" });
    expect([c.sent, c.bank.transfers.length, c.status(c.p.id), await c.invoice()]).toEqual([[c.rid, c.rid], 1, "EXECUTED", "paid"]);
    expect((await c.acts.retry(c.p.id)).status).toBe("nothing_to_retry");
    expect(c.sent).toHaveLength(2);
  });

  it("the bank made it after all: tried again it is adopted, and nothing is sent", async () => {
    const c = await unanswered({ made: true });
    expect(await c.acts.retry(c.p.id)).toMatchObject({ status: "retried" });
    expect([c.sent.length, c.bank.transfers.length, c.events("transfer.adopted"), await c.invoice()]).toEqual([1, 1, 1, "paid"]);
  });

  it("refused: a look-up that fails, the emergency stop, another payout under its id, terms changed, and its time over send nothing", async () => {
    const c = await unanswered();
    const look = c.calls.findTransferByRequestIdStrict;
    c.calls.findTransferByRequestIdStrict = async () => { throw new Error("503"); };
    await c.acts.retry(c.p.id);
    c.calls.findTransferByRequestIdStrict = look;
    c.db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('freeze', 'on', 'x')").run();
    await c.acts.retry(c.p.id);
    c.db.prepare("DELETE FROM settings WHERE key = 'freeze'").run();
    const terms = c.one<{ t: string }>("SELECT terms_json AS t FROM proposals WHERE proposal_id = ?", c.p.id).t;
    c.db.prepare("UPDATE proposals SET terms_json = json_set(terms_json, '$.amount', '1.00') WHERE proposal_id = ?").run(c.p.id);
    await c.acts.retry(c.p.id);
    c.db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(terms, c.p.id);
    later(21 * MINUTE);
    expect((await c.acts.retry(c.p.id)).status).toBe("nothing_to_retry");
    expect([c.sent.length, c.bank.transfers.length, c.row(c.rid).status]).toEqual([1, 0, "SUBMITTING"]);
  });

  it("refused: the bank holds another payout under its id: flagged, and a later try sends nothing", async () => {
    const c = await unanswered({ made: true });
    c.bank.transfers[0]!.amountCents += 1;
    await c.acts.retry(c.p.id);
    expect((await c.acts.reconcile()).adopted).toEqual([expect.objectContaining({ outcome: "refused" })]);
    expect((await c.acts.retry(c.p.id)).status).toBe("nothing_to_retry");
    later(3 * HOUR); await c.acts.reconcile(); later(HOUR); await c.acts.reconcile();
    expect([c.sent.length, c.row(c.rid).status]).toEqual([1, "SUBMITTING"]);
  });

  it("past its time: two empty look-ups an hour apart close it; the bill is ready, and paid only with a new id and a new signature", async () => {
    const c = await unanswered();
    await c.acts.reconcile(); later(10 * MINUTE); await c.acts.reconcile();
    expect(c.events("transfer.not_at_bank")).toBe(0); // its time still runs: it may be sent again
    later(20 * MINUTE); await c.acts.reconcile();
    later(NEVER_SENT_APART_MS - MINUTE); await c.acts.reconcile();
    expect([c.events("transfer.not_at_bank"), c.row(c.rid).status, c.acts.reconcilable()]).toEqual([1, "SUBMITTING", 1]);
    later(2 * MINUTE);
    expect((await c.acts.reconcile()).closed).toEqual([c.rid]);
    expect([c.row(c.rid).status, c.events("transfer.never_sent"), await c.invoice()]).toEqual(["CANCELLED", 1, "ready"]);
    expect((await c.acts.approve(c.sign(c.p))).status).not.toBe("approved");
    expect((await c.acts.retry(c.p.id)).status).toBe("nothing_to_retry");
    expect(c.sent).toHaveLength(1);
    const again = await c.acts.propose(c.invoiceId);
    if (!again.ok) throw new Error(again.reason);
    expect(c.sent).toHaveLength(1);
    expect((await c.acts.approve(c.sign(again.proposal))).status).toBe("approved");
    expect([c.sent, c.bank.transfers.length, await c.invoice()]).toEqual([[c.rid, replacementRequestId(c.rid)], 1, "paid"]);
  });

  it("a look-up that fails closes nothing; a transfer found is adopted, never closed", async () => {
    const c = await unanswered({ made: true });
    const look = c.calls.findTransferByRequestIdStrict;
    c.calls.findTransferByRequestIdStrict = async () => { throw new Error("503"); };
    for (let i = 0; i < 4; i++) { later(HOUR); await c.acts.reconcile(); }
    expect([c.row(c.rid).status, c.events("transfer.not_at_bank")]).toEqual(["SUBMITTING", 0]);
    c.calls.findTransferByRequestIdStrict = async () => undefined;
    later(HOUR); await c.acts.reconcile();
    c.calls.findTransferByRequestIdStrict = async () => { throw new Error("503"); };
    later(HOUR); await c.acts.reconcile();
    expect(c.row(c.rid).status).toBe("SUBMITTING");
    c.calls.findTransferByRequestIdStrict = look;
    later(HOUR); await c.acts.reconcile(); await c.acts.settleLeft();
    expect([c.events("transfer.adopted"), c.events("transfer.never_sent"), c.row(c.rid).status]).toEqual([1, 0, "PAID"]);
    expect([await c.invoice(), c.sent.length]).toEqual(["paid", 1]);
  });

  it("one still EXECUTING is never closed: its resume may send", async () => {
    const c = await unanswered();
    c.db.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(c.p.id);
    for (let i = 0; i < 4; i++) { later(HOUR); await c.acts.reconcile(); }
    expect([c.row(c.rid).status, c.events("transfer.not_at_bank")]).toEqual(["SUBMITTING", 0]);
  });

  it("a transfer that appears after the close: flagged loudly, the bill to a person, and never paid again", async () => {
    const c = await unanswered({ made: true });
    const look = c.calls.findTransferByRequestIdStrict;
    c.calls.findTransferByRequestIdStrict = async () => undefined;
    await closed(c);
    expect(await c.invoice()).toBe("ready");
    c.calls.findTransferByRequestIdStrict = look;
    later(HOUR);
    expect(pushed(c.db, c.rid)).toMatchObject({ invoice_id: c.invoiceId, status: "cancelled" });
    expect((await c.acts.reconcile()).found_after_close).toEqual([c.rid]);
    // The cloud is not told that this payout ended with nothing out: the bank holds it.
    expect(pushed(c.db, c.rid)).toMatchObject({ invoice_id: c.invoiceId, status: "conflict", body: { status: "CONFLICT" } });
    expect([await c.invoice(), c.events("transfer.found_after_close"), c.events("airwallex.disagrees")]).toEqual(["needs_review", 1, 1]);
    expect(await c.acts.propose(c.invoiceId).catch((e: Error) => ({ ok: false, reason: e.message }))).toMatchObject({ ok: false });
    later(HOUR); await c.acts.reconcile();
    expect([c.events("transfer.found_after_close"), c.sent.length, c.bank.transfers.length]).toEqual([1, 1, 1]);
  });

  it("a transfer that appears after the close and fails at the bank later: read until it ends, and then nobody is told that the bill may have been paid; the engine keeps the bill", async () => {
    const c = await unanswered({ made: true }), look = c.calls.findTransferByRequestIdStrict, cloud = testCloud(), says = async (up: Awaited<ReturnType<typeof push>>) => [up.payouts.get(c.rid), (await up.of(c.invoiceId)).stand];
    try {
      c.calls.findTransferByRequestIdStrict = async () => undefined; await closed(c); c.calls.findTransferByRequestIdStrict = look;
      later(HOUR); await c.acts.reconcile();
      const up = await push(cloud, c.db), held = (cursor: string | null) => flowEvents(up.db, "held", cursor, { lang: "en", origin: "https://x.example" }), told = await held(`0-${"0".repeat(16)}`);
      expect([await says(up), told.items.map((i) => i.state)]).toEqual([["conflict", "unfinished"], ["unsure"]]);
      // It is no payment under way here, so a sandbox may begin anew; it is read each hour all the same. No answer, or the same one, writes nothing.
      expect([c.acts.reconcilable(), c.acts.toRead()]).toEqual([0, 1]);
      const get = c.bank.getTransfer.bind(c.bank); c.bank.getTransfer = async () => { throw new Error("503"); }; later(HOUR); await c.acts.reconcile();
      // An answer about another payment, though under this transfer's id, says nothing of this one.
      c.bank.getTransfer = async (id) => ({ ...await get(id), status: "FAILED", requestId: "another-payment" }); later(HOUR); await c.acts.reconcile(); expect(c.events("transfer.status")).toBe(0);
      c.bank.getTransfer = get; later(HOUR); await c.acts.reconcile();
      expect(await says(await up.again(c.db))).toEqual(["conflict", "unfinished"]);
      const tr = c.bank.transfers[0]!; for (const [status, stands] of [["SENT", ["conflict", "unfinished"]], ["PAID", ["conflict", "unfinished"]], ["FAILED", ["cancelled", null]]] as const) {
        tr.status = status; later(HOUR); await c.acts.reconcile();
        expect(c.one("SELECT json_extract(payload_json, '$.status') AS s FROM audit_log WHERE event = 'transfer.status' AND subject = (SELECT subject FROM audit_log WHERE event = 'transfer.found_after_close') ORDER BY seq DESC LIMIT 1")).toEqual({ s: status });
        expect(await says(await up.again(c.db))).toEqual(stands);
      }
      expect((await held(told.cursor)).items.map((i) => [i.id, i.state])).toEqual([[c.invoiceId, "held"]]);
      expect([c.acts.toRead(), c.row(c.rid).status, await c.invoice(), c.sent.length]).toEqual([0, "CANCELLED", "needs_review", 1]);
      expect(await c.acts.propose(c.invoiceId).catch((e: Error) => ({ ok: false, reason: e.message }))).toMatchObject({ ok: false });
    } finally { cloud.close(); }
  });

  it("the page of a payment that stands stopped over such a batch is told which one", async () => {
    const c = await unanswered(); c.db.prepare("DELETE FROM transfers").run(); c.db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(c.p.id);
    recordBlocked(c.db, c.p.id, listedWords("btr_7"), new Date(), "paid_before_restore");
    expect((await c.host.invoice(c.invoiceId))!.proposal).toMatchObject({ status: "APPROVED", blocked: { check: "paid_before_restore", in_batch: "btr_7" } });
  });

  it("a transfer that appears after the close and had failed at the bank: a person looks, and nobody is told that the bill may have been paid", async () => {
    const c = await unanswered({ made: true }), look = c.calls.findTransferByRequestIdStrict;
    c.calls.findTransferByRequestIdStrict = async () => undefined;
    await closed(c);
    c.calls.findTransferByRequestIdStrict = look; c.bank.transfers[0]!.status = "FAILED";
    later(HOUR);
    expect((await c.acts.reconcile()).found_after_close).toEqual([c.rid]);
    const cloud = testCloud(); try { const up = await push(cloud, c.db); expect([up.payouts.get(c.rid), await up.of(c.invoiceId)]).toEqual(["cancelled", { status: "needs_review", open: [], stand: null }]); } finally { cloud.close(); }
  });

  it("it appears between the new plan and its signature: the new payment is refused before anything is sent; and one is not planned", async () => {
    const c = await unanswered({ made: true });
    const look = c.calls.findTransferByRequestIdStrict;
    c.calls.findTransferByRequestIdStrict = async () => undefined;
    await closed(c);
    const again = await c.acts.propose(c.invoiceId);
    if (!again.ok) throw new Error(again.reason);
    c.calls.findTransferByRequestIdStrict = look;
    await c.acts.approve(c.sign(again.proposal));
    expect([c.sent.length, c.bank.transfers.length, c.status(again.proposal.id), await c.invoice()]).toEqual([1, 1, "NEEDS_REAPPROVAL", "needs_review"]);
    expect(c.events("transfer.found_after_close")).toBe(1);

    const d = await unanswered({ made: true });
    const real = d.calls.findTransferByRequestIdStrict;
    d.calls.findTransferByRequestIdStrict = async () => undefined;
    await closed(d);
    d.calls.findTransferByRequestIdStrict = async () => { throw new Error("503"); };
    expect(await d.acts.propose(d.invoiceId)).toMatchObject({ ok: false });
    d.calls.findTransferByRequestIdStrict = real;
    expect(await d.acts.propose(d.invoiceId)).toMatchObject({ ok: false });
    expect([d.sent.length, d.events("transfer.found_after_close")]).toEqual([1, 1]);
  });

  it("an older ledger put back after the bill was paid under its next id: neither closed nor sent again", async () => {
    const c = await unanswered();
    const old = c.db.serialize();
    await closed(c);
    const again = await c.acts.propose(c.invoiceId);
    if (!again.ok) throw new Error(again.reason);
    await c.acts.approve(c.sign(again.proposal));
    expect(c.bank.transfers).toHaveLength(1);
    const restored = () => { const db = new Database(old) as unknown as DB; db.pragma("foreign_keys = ON"); return engineOver(c, db); };
    const r = restored();
    for (let i = 0; i < 4; i++) { later(HOUR); await r.acts.reconcile(); }
    expect([r.row(c.rid).status, r.events("transfer.ledger_behind"), (await r.host.invoice(c.invoiceId))!.status]).toEqual(["SUBMITTING", 1, "waiting_cfo"]);
    // And the payment the bank holds, which this ledger does not know, goes up with its bill. The bank fails it later, and says so when it is asked
    // again: that goes up too, for the cloud keeps what it was told. This bill's own payment is still not known to have ended.
    const next = replacementRequestId(c.rid), cloud = testCloud();
    try {
      const up = await push(cloud, r.db); expect([up.payouts.get(next), (await up.of(c.invoiceId)).stand]).toEqual(["conflict", "unfinished"]);
      const was = c.bank.transfers[0]!.status; c.bank.transfers[0]!.status = "FAILED"; later(HOUR); await r.acts.reconcile(); later(HOUR); await r.acts.reconcile(); c.bank.transfers[0]!.status = was;
      expect(r.events("transfer.ledger_behind")).toBe(2);
      const then = await up.again(r.db); expect([then.payouts.get(next), then.payouts.get(c.rid)]).toEqual(["failed", "submitting"]);
    } finally { cloud.close(); }
    // The same ledger, its payment cut off while it ran: the resume would send it again.
    const x = restored();
    x.db.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(c.p.id);
    await x.acts.resume();
    expect([c.sent, c.bank.transfers.length]).toEqual([[c.rid, replacementRequestId(c.rid)], 1]);
  });

  it("the same end for a payment to a supplier that was on file (invoice_payment)", async () => {
    const c = await start();
    const id = (await c.host.uploadSample("clean"))!.invoice!.id;
    const planned = await c.acts.propose(id);
    if (!planned.ok) throw new Error(planned.reason);
    await c.acts.approve(c.sign(planned.proposal));
    const { kind, rid } = c.one<{ kind: string; rid: string }>("SELECT kind, json_extract(terms_json, '$.transfer_request_id') AS rid FROM proposals WHERE proposal_id = ?", planned.proposal.id);
    expect(kind).toBe("invoice_payment");
    c.db.prepare("UPDATE transfers SET status = 'SUBMITTING', transfer_id = NULL WHERE request_id = ?").run(rid);
    c.db.prepare("UPDATE proposals SET status = 'FAILED' WHERE proposal_id = ?").run(planned.proposal.id);
    const nothing = { findTransferByRequestIdStrict: async () => undefined, getTransfer: async (): Promise<Transfer> => { throw new Error("not asked"); } };
    const run = () => reconcileOpenPayouts(c.db, nothing, new Date(), (r) => r.request_id === rid);
    later(30 * MINUTE); expect((await run()).closed).toEqual([]);
    later(HOUR); expect((await run()).closed).toEqual([rid]);
  });
});

describe("what is said, and what a wrong clock does", () => {
  it("found only after the bill was paid under its next id: said as it is, that it may have been paid twice", async () => {
    const c = await unanswered({ made: true }), look = c.calls.findTransferByRequestIdStrict;
    c.calls.findTransferByRequestIdStrict = async () => undefined;
    await closed(c);
    const again = await c.acts.propose(c.invoiceId);
    if (!again.ok) throw new Error(again.reason);
    await c.acts.approve(c.sign(again.proposal));
    expect(await c.invoice()).toBe("paid");
    expect(c.events("transfer.maybe_paid_twice")).toBe(0);
    c.calls.findTransferByRequestIdStrict = look;
    later(HOUR); await c.acts.reconcile(); later(HOUR); await c.acts.reconcile();
    expect([c.events("transfer.found_after_close"), c.events("transfer.maybe_paid_twice"), c.events("airwallex.disagrees")]).toEqual([1, 1, 1]);
  });

  it("two closed payments of one bill that both turn up: said that it may have been paid twice, once", () => {
    const db = openDb(":memory:"), at = new Date();
    db.pragma("foreign_keys = OFF"); // two rows of payouts are all this needs, not the bill's own
    for (const id of ["one", "two"]) db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, failure_type, approval_sha256, updated_at) VALUES (?, 'INV-1', '10.00', 'EUR', 'LOCAL', '0.00', 'CANCELLED', 'closed_unsent', 'h', ?)").run(id, at.toISOString());
    const twice = () => (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.maybe_paid_twice'").get() as { n: number }).n;
    const found = (id: string) => recordFoundAfterClose(db, { request_id: id, invoice_no: "INV-1" }, { id: `tr_${id}`, status: "PAID", currency: "EUR", amountCents: 1_000 }, at);
    found("one"); expect(twice()).toBe(0);
    found("two"); found("two"); expect(twice()).toBe(1);
  });

  it("a clock that ran days ahead and was put right does not keep the payment open for days", async () => {
    const c = await unanswered();
    later(48 * HOUR); await c.acts.reconcile();
    later(-47 * HOUR); await c.acts.reconcile();
    expect(c.row(c.rid).status).toBe("SUBMITTING");
    later(HOUR); await c.acts.reconcile();
    expect(c.row(c.rid).status).toBe("CANCELLED");
  });
});

describe("a new supplier whose create got no answer", () => {
  async function lostAdd(o: { made: boolean }) {
    const c = await start();
    const p = await addSupplier(c), real = c.calls.createPayoutBeneficiary.bind(c.bank);
    c.calls.createPayoutBeneficiary = async (b) => { if (o.made) await real(b); throw lost("/beneficiaries/create"); };
    await c.acts.approve(c.sign(p));
    c.calls.createPayoutBeneficiary = real;
    expect([c.status(p.id), await c.invoice()]).toEqual(["FAILED", "needs_vendor"]);
    return { ...c, p, atBank: () => c.bank.payoutBeneficiaries.length };
  }

  it.each([true, false])("in its signed time it may be tried again: one beneficiary, and the bill is ready (made at the bank: %s)", async (made) => {
    const c = await lostAdd({ made });
    expect(await c.acts.retry(c.p.id)).toMatchObject({ status: "retried" });
    expect([c.status(c.p.id), c.atBank(), await c.invoice()]).toEqual(["EXECUTED", 1, "ready"]);
    expect((await c.acts.retry(c.p.id)).status).toBe("nothing_to_retry");
  });

  it("past its signed time it is closed, the supplier may be asked for anew, and the beneficiary the bank has is taken", async () => {
    const c = await lostAdd({ made: true });
    expect(await c.acts.addSupplier(c.invoiceId, HOW)).toMatchObject({ ok: false });
    later(61 * MINUTE);
    expect((await c.acts.retry(c.p.id)).status).toBe("nothing_to_retry");
    expect((await c.acts.approve(c.sign(await addSupplier(c)))).status).toBe("approved");
    expect([c.atBank(), c.events("payee.adopted"), await c.invoice()]).toEqual([1, 1, "ready"]);
  });

  it("a second tap while Airwallex is off does not send its retry to the other bank", async () => {
    const c = await lostAdd({ made: true });
    c.guard.off = "switched off";
    await c.acts.approve(c.sign(c.p));
    c.guard.off = null;
    expect(await c.acts.retry(c.p.id)).toMatchObject({ status: "retried" });
    expect([c.atBank(), c.one<{ b: string }>("SELECT beneficiary_id AS b FROM beneficiaries ORDER BY rowid DESC LIMIT 1").b]).toEqual([1, expect.stringMatching(/^awx-ben-/)]);
  });

  it("two taps at the same time, Airwallex switched off between them: its retry stays at Airwallex", async () => {
    const c = await start(), p = await addSupplier(c), real = c.calls.createPayoutBeneficiary.bind(c.bank);
    c.calls.createPayoutBeneficiary = async (b) => { await real(b); throw lost("/beneficiaries/create"); };
    const first = c.acts.approve(c.sign(p));
    c.guard.off = "switched off";
    const second = c.acts.approve(c.sign(p));
    c.guard.off = null;
    await Promise.all([first, second]);
    c.calls.createPayoutBeneficiary = real;
    expect(c.store.get(`plan:${p.id}`)?.bank).toBe("airwallex");
    await c.acts.retry(p.id);
    expect([c.bank.payoutBeneficiaries.length, c.one<{ b: string }>("SELECT beneficiary_id AS b FROM beneficiaries ORDER BY rowid DESC LIMIT 1").b]).toEqual([1, expect.stringMatching(/^awx-ben-/)]);
  });

  it("refused: Airwallex may not be used now, so it is not added at another bank instead; nor with changed terms", async () => {
    const c = await lostAdd({ made: false });
    c.guard.off = "switched off";
    expect((await c.acts.retry(c.p.id)).status).toBe("nothing_to_retry");
    c.guard.off = null;
    c.db.prepare("UPDATE proposals SET terms_json = json_set(terms_json, '$.bic', 'CHANGED0XXX') WHERE proposal_id = ?").run(c.p.id);
    await c.acts.retry(c.p.id);
    expect([c.atBank(), await c.invoice()]).toEqual([0, "needs_vendor"]);
  });
});
