// A closed company's payout still SUBMITTING at Airwallex (money-path re-review, 22 Dec 2026; cloud/src/engine/openable.ts):
// through the company's real Durable Object (cloud/src/engine/object.ts) and its real open (hostWorker.ts openHost), on
// kept storage, with Airwallex's REST API faked behind AWX_GATEWAY (test/fakes/airwallexGateway.ts).
//   1. The CFO signs; Airwallex accepts the transfer and the object dies before it answers: the payout row is SUBMITTING.
//   2. The company is closed (privacy.ts closeTenant). A new object over the same storage: nothing of the old one in memory.
//   3. Its alarm runs as Cloudflare would run it, for hours. Bank knows the request id: exactly that payout is adopted,
//      once, and nothing is created. Bank does not know it: nothing is created either. (Before 22 Dec this second case
//      sent a new transfer for the closed company: the alarm's resume sent it again. The Cloud's guard now refuses to
//      spend for a closed company, cloud/src/engine/awxGuard.ts, while the reconciliation's reads still go through.)
// Test money only; no network.
import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { EngineApi } from "../cloud/src/engine/api.js";
import type { EngineAnswer } from "../cloud/src/engine/object.js";
import { cloudGuard } from "../cloud/src/engine/awxGuard.js";
import { sqliteSql } from "../cloud/src/node.js";
import { RoutedRail, type Rails3 } from "../src/airwallex/routedRail.js";
import { memoryActStore } from "../src/engine/awxActions.js";
import { closeTenant } from "../cloud/src/privacy.js";
import { d1Sql, type D1Like } from "../cloud/src/store.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { FakeAirwallexGateway } from "./fakes/airwallexGateway.js";
import { sqliteDoStorage } from "./support/doStorage.js";
import { seedCleanSanctionsListSync } from "./support/sanctionsCloud.js";

vi.mock("cloudflare:workers", () => ({ DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} } }));
vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: () => undefined }));

const T0 = new Date("2026-12-22T09:00:00Z");
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(T0); });
afterAll(() => { vi.useRealTimers(); });

type V = string | number | null;
function d1(db: Database.Database): D1Like {
  const stmt = (sql: string, params: V[] = []) => ({
    sql, params,
    bind: (...v: V[]) => stmt(sql, v),
    all: async <T>() => ({ results: db.prepare(sql).all(...params) as T[] }),
    first: async <T>() => ((db.prepare(sql).get(...params) as T | undefined) ?? null),
    run: async () => { const s = db.prepare(sql); return { meta: { changes: s.reader ? (s.all(...params), 0) : s.run(...params).changes } }; },
  });
  return {
    prepare: (sql: string) => stmt(sql),
    batch: async (s: unknown[]) => { db.transaction(() => { for (const x of s as { sql: string; params: V[] }[]) db.prepare(x.sql).run(...x.params); })(); return []; },
    exec: async (sql: string) => { db.exec(sql); return {}; },
  } as unknown as D1Like;
}

const RP = "cloud.test", ORIGIN = `https://${RP}`;
const CO = "t_closingco001";
interface TestObject { call(tenantId: string, method: keyof EngineApi, args: unknown[]): Promise<EngineAnswer>; alarm(): Promise<void> }
type Prop = { id: string; terms_sha256: string; challenge: string };

function cloud() {
  const db = new Database(":memory:");
  for (const f of readdirSync("cloud/migrations").sort()) db.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
  db.prepare("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, 'closing-co', 'Closing Co', 'en', '2026-12-01')").run(CO);
  // Airwallex actions on, with room under the caps (cloud/src/engine/awxGuard.ts).
  for (const [k, v] of [["awx_act", "on"], ["awx_act_company_cents_day", "10000000"], ["awx_act_global_cents_day", "10000000"]] as const) db.prepare("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, ?)").run(k, v, T0.toISOString());
  seedCleanSanctionsListSync(db);
  return db;
}
function keptStorage() {
  const raw = new Database(":memory:");
  const alarm = { at: null as number | null };
  return { raw, alarm, storage: { ...sqliteDoStorage(raw), deleteAll: async () => undefined, setAlarm: async (t: number) => { alarm.at = t; }, deleteAlarm: async () => { alarm.at = null; }, getAlarm: async () => alarm.at } };
}
async function object(storage: unknown, env: unknown): Promise<TestObject> {
  const { CompanyEngine } = await import("../cloud/src/engine/object.js");
  return new (CompanyEngine as unknown as new (ctx: unknown, env: unknown) => TestObject)({ storage }, env);
}
const value = <T>(a: EngineAnswer): T => { if (!a.ok) throw new Error(a.error); return a.value as T; };
let counter = 0;

/** Up to the signed payment at Airwallex, whose create is accepted and never answered (the object died there); then closed. */
async function submittingThenDied(bank: FakeAirwallexGateway, o: { closedBeforeSend?: boolean; closeAtSend?: "first" | "resend" } = {}) {
  const db = cloud();
  const kept = keptStorage();
  // `closeAtSend`: the company closes at the moment the rail's guard asks whether it is still open, right before a send
  // the alarm had already let through (the guard's own query; the alarm's names the company too).
  const real = d1(db);
  let armed = false, closedThere = false;
  const closing = { ...real, prepare: (sql: string) => {
    if (armed && /^SELECT closed_at FROM tenants/.test(sql)) { armed = false; closedThere = true; db.prepare("UPDATE tenants SET closed_at = ? WHERE id = ?").run(new Date().toISOString(), CO); }
    return real.prepare(sql);
  } } as D1Like;
  const env = { RP_ID: RP, ORIGIN, DB: closing, AWX_GATEWAY: bank, PURSER_CLOUD_CHECKPOINT_KEY: "test-only-cloud-checkpoint-secret-0123456789ABCDEFabcdef" };
  const a = await object(kept.storage, env);
  const phone = new FakeAuthenticator();
  const st = value<{ code: string; challenge: string }>(await a.call(CO, "passkeyStart", [{ rpId: RP, origin: ORIGIN }]));
  const fin = value<{ ok: boolean; reason?: string }>(await a.call(CO, "passkeyFinish", [{ code: st.code, credential: phone.register({ challenge: st.challenge, origin: ORIGIN, rpId: RP }), label: "Test Owner", person: "u_owner" }]));
  expect(fin, JSON.stringify(fin)).toMatchObject({ ok: true });
  const sign = (p: Prop) => ({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) });
  // A second person (the supplier's addition takes two): enrolled on the cloud's word that a second owner co-signed.
  const second = new FakeAuthenticator();
  const st2 = value<{ code: string; challenge: string }>(await a.call(CO, "passkeyStart", [{ rpId: RP, origin: ORIGIN }]));
  const fin2 = value<{ ok: boolean; reason?: string }>(await a.call(CO, "passkeyFinish", [{ code: st2.code, credential: second.register({ challenge: st2.challenge, origin: ORIGIN, rpId: RP }), label: "Second Owner", person: "u_second", cosigned: { by: "u_owner" }, coolingOffMs: 0 }]));
  expect(fin2, JSON.stringify(fin2)).toMatchObject({ ok: true });
  const sign2 = (p: Prop) => ({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: second.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) });
  // A known contact on file before the new account (the out-of-band call-back is made on it, below).
  const contact = value<{ ok: boolean; reason?: string }>(await a.call(CO, "callbackContactAdd", [{ by: "u_owner", vendor: "Zeeland Verpakkingen B.V.", kind: "phone", value: "+31 113 555 0142", source: "contract", source_ref: "Framework contract 2025" }]));
  expect(contact, JSON.stringify(contact)).toMatchObject({ ok: true });
  vi.setSystemTime(new Date(Date.now() + 60_000));
  // A new supplier, added at Airwallex by two people: the payment is then planned there.
  const invoiceId = value<{ invoice: { id: string } }>(await a.call(CO, "uploadSample", ["unknown"])).invoice.id;
  const added = value<{ ok: boolean; proposal: Prop; reason?: string }>(await a.call(CO, "addSupplier", [invoiceId, { by: "Test Owner", how: "Called the supplier's finance desk on the number in our contract file", address: { street: "Havenweg 1", city: "Vlissingen", postcode: "4381 AA" } }]));
  if (!added.ok) throw new Error(`addSupplier: ${added.reason} | ${bank.calls.join(", ")}`);
  expect(value<{ status: string }>(await a.call(CO, "approve", [sign(added.proposal)])).status).toBe("cosigned");
  const ok2 = value<{ status: string; message: string }>(await a.call(CO, "approve", [sign2(added.proposal)]));
  expect(ok2.status, ok2.message).toBe("approved");
  // The call-back on the known contact, recorded CONFIRMED with the second person's passkey.
  const waiting = value<{ waiting: { vendor: string; account_id: string }[] }>(await a.call(CO, "callbacks", [])).waiting.find((x) => x.vendor === "Zeeland Verpakkingen B.V.")!;
  const task = value<{ ok: boolean; task: { task_id: string }; reason?: string }>(await a.call(CO, "callbackOpen", [{ by: "u_owner", account: waiting.account_id }]));
  expect(task, JSON.stringify(task)).toMatchObject({ ok: true });
  const stmt = value<{ ok: boolean; recorded_at: string; challenge: string; reason?: string }>(await a.call(CO, "callbackStatement", [{ person: "u_second", task_id: task.task.task_id, outcome: "CONFIRMED_ON_KNOWN_CONTACT" }]));
  expect(stmt, JSON.stringify(stmt)).toMatchObject({ ok: true });
  const rec = value<{ ok: boolean; lifted?: boolean }>(await a.call(CO, "callbackRecord", [{ person: "u_second", task_id: task.task.task_id, outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: stmt.recorded_at, credential: second.sign({ challenge: stmt.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) }]));
  expect(rec, JSON.stringify(rec)).toMatchObject({ ok: true, lifted: true });
  const planned = value<{ ok: boolean; proposal: Prop; reason?: string }>(await a.call(CO, "propose", [invoiceId]));
  if (!planned.ok) throw new Error(planned.reason);
  // Signed; it waits in the CFO's cancel window, its confirmation delivered (cloud/src/engine/object.ts pays it on the alarm).
  const signed = value<{ status: string; cooldown_until?: string }>(await a.call(CO, "approve", [sign(planned.proposal)]));
  expect(signed.status).toBe("approved");
  expect(value<{ state: string }>(await a.call(CO, "confirmation", [{ proposal_id: planned.proposal.id, delivered: true }])).state).toBe("delivered");
  vi.setSystemTime(new Date(Date.parse(signed.cooldown_until!) + 1_000));
  if (o.closedBeforeSend) {
    // Closed while the signed payment waited in its window: the alarm's first send of it is refused before the bank.
    await closeTenant(d1Sql(env.DB), CO, new Date());
    await a.alarm();
    return { db, kept, env, closedAtSend: () => closedThere };
  }
  if (o.closeAtSend === "first") {
    armed = true;
    await a.alarm();
    return { db, kept, env, closedAtSend: () => closedThere };
  }
  bank.dieOnNextCreate();
  // The alarm pays it: Airwallex's create accepts the transfer and the object dies there (its alarm never settles).
  void a.alarm();
  await vi.waitFor(() => expect(bank.transfers, bank.calls.join("\n")).toHaveLength(1), { timeout: 10_000 });
  expect(kept.raw.prepare("SELECT status, transfer_id, request_id FROM transfers").all()).toEqual([{ status: "SUBMITTING", transfer_id: null, request_id: bank.transfers[0]!.request_id }]);
  if (o.closeAtSend === "resend") { armed = true; return { db, kept, env, closedAtSend: () => closedThere }; }
  await closeTenant(d1Sql(env.DB), CO, new Date());
  return { db, kept, env, closedAtSend: () => closedThere };
}

/** For hours, Cloudflare runs the alarm of a new object over the kept storage, every ten minutes. */
async function alarmsOver(kept: { storage: unknown }, env: unknown, hours: number) {
  const b = await object(kept.storage, env);
  for (let i = 0; i < hours * 6; i++) {
    vi.setSystemTime(new Date(Date.now() + 10 * 60_000));
    await b.alarm();
  }
}

describe("a closed company's payout SUBMITTING at Airwallex, its engine not loaded", () => {
  it("the bank has it: the alarm adopts exactly that payout, once, and creates nothing", { timeout: 60_000 }, async () => {
    vi.setSystemTime(T0);
    const bank = new FakeAirwallexGateway();
    const w = await submittingThenDied(bank);
    const created = bank.creates;
    await alarmsOver(w.kept, w.env, 3);
    expect(bank.creates, bank.calls.join("\n")).toBe(created);
    expect(bank.transfers).toHaveLength(1);
    expect(w.kept.raw.prepare("SELECT transfer_id FROM transfers").all()).toEqual([{ transfer_id: bank.transfers[0]!.id }]);
    expect((w.kept.raw.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.adopted'").get() as { n: number }).n).toBe(1);
  });

  it("the bank does not know the request id: nothing is created", { timeout: 60_000 }, async () => {
    vi.setSystemTime(T0);
    const bank = new FakeAirwallexGateway();
    const w = await submittingThenDied(bank);
    const created = bank.creates;
    bank.forget();
    const asked = bank.calls.length;
    await alarmsOver(w.kept, w.env, 3);
    expect(bank.creates, bank.calls.join("\n")).toBe(created);
    expect(bank.transfers).toEqual([]);
    // Nothing paid in the books either: its row stays SUBMITTING (the first send may be at the bank).
    expect(w.kept.raw.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "SUBMITTING", transfer_id: null }]);
    // Since the closed company's alarm resumes nothing (cloud/src/engine/closedCompany.ts), a create is not even tried.
    expect(bank.calls.slice(asked).filter((x) => !x.startsWith("GET "))).toEqual([]);
  });

  it("a company closed while its resume was under way: the resend is refused, the ledger says why, and the row closes as never sent only once its time is over", { timeout: 60_000 }, async () => {
    vi.setSystemTime(T0);
    const bank = new FakeAirwallexGateway();
    const w = await submittingThenDied(bank, { closeAtSend: "resend" });
    const created = bank.creates;
    bank.forget();
    await alarmsOver(w.kept, w.env, 0.5);
    expect(w.closedAtSend(), "the send was tried").toBe(true);
    expect(bank.creates, bank.calls.join("\n")).toBe(created);
    expect(bank.transfers).toEqual([]);
    expect(w.kept.raw.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "SUBMITTING", transfer_id: null }]);
    expect(JSON.stringify(w.kept.raw.prepare("SELECT payload_json FROM audit_log ORDER BY seq DESC LIMIT 40").all())).toContain("this company is closed: nothing more is sent to Airwallex");
    // Past its signed time, and Airwallex asked twice an hour apart: closed. Still nothing is sent.
    await alarmsOver(w.kept, w.env, 4);
    expect([bank.creates, bank.transfers]).toEqual([created, []]);
    expect(w.kept.raw.prepare("SELECT status, transfer_id, failure_type FROM transfers").all()).toEqual([{ status: "CANCELLED", transfer_id: null, failure_type: "closed_unsent" }]);
  });
});

describe("a closed company whose engine fails to open once", () => {
  it("its look-up is kept for later: the next alarm opens it and adopts the payout exactly once, and nothing is created", { timeout: 60_000 }, async () => {
    vi.setSystemTime(T0);
    const bank = new FakeAirwallexGateway();
    const w = await submittingThenDied(bank);
    const created = bank.creates;
    // The engine's open fails once (the company's row unreadable for that one read); every other read answers.
    const base = (w.env as { DB: D1Like }).DB as unknown as { prepare(q: string): { bind(...v: unknown[]): Record<string, unknown> } };
    let fail = 1;
    const DB = { ...base, prepare: (q: string) => {
      const st = base.prepare(q);
      if (fail > 0 && q.startsWith("SELECT name, language FROM tenants")) { fail--; return { ...st, bind: (...v: unknown[]) => ({ ...st.bind(...v), first: async () => { throw new Error("D1_ERROR: no answer"); } }) }; }
      return st;
    } } as unknown as D1Like;
    const env = { ...(w.env as object), DB };
    const b = await object(w.kept.storage, env);
    // Cloudflare runs the alarm that was set, and then each one the object sets, when it comes due.
    await b.alarm();
    expect(fail, "the first open failed").toBe(0);
    for (let i = 0; i < 12 && w.kept.alarm.at !== null; i++) {
      vi.setSystemTime(new Date(Math.max(Date.now(), w.kept.alarm.at) + 1_000));
      await b.alarm();
    }
    expect((w.kept.raw.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.adopted'").get() as { n: number }).n).toBe(1);
    expect(w.kept.raw.prepare("SELECT transfer_id FROM transfers").all()).toEqual([{ transfer_id: bank.transfers[0]!.id }]);
    expect(bank.creates, bank.calls.join("\n")).toBe(created);
  });
});

describe("the approval keys dropped after the close, from an engine that is not loaded", () => {
  it("the key goes and is not usable, the payout already at the bank is still adopted exactly once, and nothing is created", { timeout: 60_000 }, async () => {
    vi.setSystemTime(T0);
    const bank = new FakeAirwallexGateway();
    const w = await submittingThenDied(bank);
    const created = bank.creates;
    const b = await object(w.kept.storage, w.env);
    for (const person of ["u_owner", "u_second"]) expect(await b.call(CO, "forgetPasskey", [person])).toMatchObject({ ok: true });
    expect(w.kept.raw.prepare("SELECT DISTINCT status FROM passkeys").all()).toEqual([{ status: "REVOKED" }]);
    // Everything else is refused, the same act of a moment ago among it.
    expect(await b.call(CO, "approve", [{ proposal_id: "P-0001", terms_sha256: "0".repeat(64), credential: {} }])).toMatchObject({ ok: false, error: expect.stringMatching(/this company is closed/) });
    await alarmsOver(w.kept, w.env, 3);
    expect(bank.creates, bank.calls.join("\n")).toBe(created);
    expect(w.kept.raw.prepare("SELECT transfer_id FROM transfers").all()).toEqual([{ transfer_id: bank.transfers[0]!.id }]);
    expect((w.kept.raw.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.adopted'").get() as { n: number }).n).toBe(1);
  });
});

describe("a closed company's first send", () => {
  it("is not even tried once it is closed: no payout row, and the bank is asked for no money", { timeout: 60_000 }, async () => {
    vi.setSystemTime(T0);
    const bank = new FakeAirwallexGateway();
    const w = await submittingThenDied(bank, { closedBeforeSend: true });
    await alarmsOver(w.kept, w.env, 1);
    expect(bank.creates, bank.calls.join("\n")).toBe(0);
    expect(w.kept.raw.prepare("SELECT status FROM transfers").all()).toEqual([]);
  });

  it("under way when it closed, is refused before the bank: its payout row CANCELLED, not sent; the bank is asked nothing", { timeout: 60_000 }, async () => {
    vi.setSystemTime(T0);
    const bank = new FakeAirwallexGateway();
    const w = await submittingThenDied(bank, { closeAtSend: "first" });
    expect(w.closedAtSend(), "the send was tried").toBe(true);
    await alarmsOver(w.kept, w.env, 1);
    expect(bank.creates, bank.calls.join("\n")).toBe(0);
    expect(w.kept.raw.prepare("SELECT status, failure_type, failure_reason FROM transfers").all()).toEqual([{ status: "CANCELLED", failure_type: "held_by_purser", failure_reason: "not sent: this company is closed: nothing more is sent to Airwallex" }]);
  });
});

describe("the Cloud's guard for a closed company", () => {
  it("lets the reconciliation's reads through, refuses to spend; a closed mark that cannot be read refuses too", async () => {
    const db = cloud();
    const sql = d1Sql(d1(db));
    const g = cloudGuard({ sql, tenantId: CO, gateway: true, cacheMs: 0 });
    expect(await g.spend({ key: "open-1", kind: "transfer", currency: "EUR", cents: 100 })).toBe(true);
    await closeTenant(sql, CO, new Date());
    expect(await g.blocked()).toBeNull();
    await expect(g.spend({ key: "closed-1", kind: "transfer", currency: "EUR", cents: 100 })).rejects.toThrow("this company is closed: nothing more is sent to Airwallex");
    const broken = { ...sql, first: async (q: string, p?: unknown[]) => { if (/SELECT closed_at FROM tenants/.test(q)) throw new Error("D1_ERROR: no answer"); return sql.first(q, p as never); } } as typeof sql;
    await expect(cloudGuard({ sql: broken, tenantId: CO, gateway: true, cacheMs: 0 }).spend({ key: "closed-2", kind: "transfer", currency: "EUR", cents: 100 })).rejects.toThrow("could not be read; nothing is sent");
    // No row for the company, or no tenants table at all: nothing is sent either.
    await expect(cloudGuard({ sql, tenantId: "t_notthere01", gateway: true, cacheMs: 0 }).spend({ key: "x-1", kind: "transfer", currency: "EUR", cents: 100 })).rejects.toThrow("no such company; nothing is sent");
    const bare = sqliteSql(":memory:");
    await bare.exec("CREATE TABLE try_switches (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT)");
    for (const [k, v] of [["awx_act", "on"], ["awx_act_company_cents_day", "100000"], ["awx_act_global_cents_day", "100000"]] as const) await bare.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, '')", [k, v]);
    await expect(cloudGuard({ sql: bare, tenantId: CO, gateway: true, cacheMs: 0 }).spend({ key: "x-2", kind: "transfer", currency: "EUR", cents: 100 })).rejects.toThrow("could not be read; nothing is sent");
  });

  it("a batch: closed after its lines were added, no submit; a DRAFTING batch taken up again after closing, no submit; reads and deleting stay open", async () => {
    const db = cloud();
    const sql = d1Sql(d1(db));
    const asked: string[] = [];
    const batches = {
      createBatch: async () => { asked.push("create"); return { id: "b-1", status: "DRAFTING" }; },
      findBatchByRequestId: async () => { asked.push("find"); return { id: "b-1", status: "DRAFTING" }; },
      getBatch: async () => { asked.push("get"); return { id: "b-1", status: "DRAFTING" }; },
      addItems: async () => { asked.push("add"); return { id: "b-1", status: "DRAFTING" }; },
      quoteBatch: async () => ({}), listItems: async () => { asked.push("list"); return []; },
      submitBatch: async () => { asked.push("submit"); return { id: "b-1", status: "SUBMITTED" }; },
      deleteBatch: async () => { asked.push("delete"); },
    };
    const store = memoryActStore();
    store.set("ben:awx-ben-1", { bank: "airwallex", twin: null });
    const rail = () => new RoutedRail({} as Rails3, {} as Rails3, store, cloudGuard({ sql, tenantId: CO, gateway: true, cacheMs: 0 }), batches as never);
    const line = { requestId: "q-1", beneficiaryId: "awx-ben-1", amountCents: 1000, currency: "EUR", sourceCurrency: "EUR", method: "LOCAL" as const, reference: "r", reason: "x", metadata: {} };
    const first = rail();
    await first.within("airwallex", async () => {
      await first.batches!.createBatch({ requestId: "batch-1" } as never);
      await first.batches!.addItems("b-1", [line]);
    });
    await closeTenant(sql, CO, new Date());
    await first.within("airwallex", async () => {
      await expect(first.batches!.submitBatch("b-1")).rejects.toThrow("this company is closed: nothing more is sent to Airwallex");
      await expect(first.batches!.createBatch({ requestId: "batch-2" } as never)).rejects.toThrow("this company is closed");
    });
    // Taken up again by a new engine (its rail anew): found, read, still not submitted; deleting it stays open.
    const again = rail();
    await again.within("airwallex", async () => {
      expect(await again.batches!.findBatchByRequestId("batch-1")).toMatchObject({ status: "DRAFTING" });
      expect(await again.batches!.getBatch("b-1")).toMatchObject({ status: "DRAFTING" });
      await expect(again.batches!.submitBatch("b-1")).rejects.toThrow("this company is closed");
      await again.batches!.deleteBatch("b-1");
    });
    expect(asked).toEqual(["create", "add", "find", "get", "list", "delete"]);
  });
});
