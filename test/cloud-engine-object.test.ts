// The thin parts around the engine in a Durable Object, in plain Node: the object's own rules (cloud/src/engine/object.ts:
// whose engine it is, loading the engine on first use, an answer that is always data, the wipe), the Worker's stub
// of it (cloud/src/engine/client.ts) and the documents in 1 MB pieces (cloud/src/engine/docChunks.ts). The object's
// storage is the stand-in of test/support/doStorage.ts and the engine behind it is a stand-in too; the real engine in
// a real object runs in test/cloud-engine-workerd.test.ts (npm run test:d1).
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENGINE_METHODS, SlowDown, type EngineApi } from "../cloud/src/engine/api.js";
import { engineStubs, type EngineNamespace } from "../cloud/src/engine/client.js";
import { docChunks } from "../cloud/src/engine/docChunks.js";
import type { EngineAnswer } from "../cloud/src/engine/object.js";
import { sqliteDoStorage } from "./support/doStorage.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { d1Sql } from "../cloud/src/store.js";

// The Workers runtime's base class: it keeps what it is constructed with.
vi.mock("cloudflare:workers", () => ({ DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} } }));

/** The engine's host as the object loads it: a stand-in that records how it was opened and answers a few actions. */
const host = vi.hoisted(() => ({ loads: 0, opened: [] as string[], failNextOpen: false, openGate: null as Promise<void> | null, gate: null as Promise<void> | null, again: {} as Record<string, string>, windows: {} as Record<string, string>, retried: [] as string[], notBegun: false, more: {} as Record<string, unknown> }));
vi.mock("../cloud/src/engine/hostWorker.js", () => {
  host.loads++;
  return {
    openHost: async (_ctx: unknown, _env: unknown, tenantId: string) => {
      if (host.failNextOpen) { host.failNextOpen = false; throw new Error("the engine did not start"); }
      await host.openGate;
      host.opened.push(tenantId);
      return { api: {
        status: async () => ({ mode: "test_money", for: tenantId }),
        invoice: async (id: string) => (id === "AP-0001" ? { id } : null),
        upload: async (doc: { bytes: Uint8Array; filename: string }) => {
          if (!doc.filename.endsWith(".pdf")) throw new Error(`${doc.filename} is not a PDF, a photo (JPEG or PNG) or an e-mail (.eml); nothing was filed`);
          return { kind: "invoice", sha256: createHash("sha256").update(doc.bytes).digest("hex"), invoice: null };
        },
        sync: async () => { await host.gate; return { fed: true }; },
        // 30 Nov: an approval in the CFO's cancel window answers when it ends; retry pays it once it has.
        approve: async (a: { proposal_id: string }) => ({ status: "approved", message: "ok", settled: null, ...(host.windows[a.proposal_id] ? { cooldown_until: host.windows[a.proposal_id] } : {}) }),
        retry: async (id: string) => { host.retried.push(id); return host.again[id] ? { status: "nothing_to_retry", message: "not yet", settled: null, again_at: host.again[id] } : { status: "retried", message: id, settled: null, ...(host.notBegun ? { not_begun: true } : {}) }; },
        // 30 Nov (security review item 2): a payment held for its confirmation, released by a person.
        releaseHold: async (a: { proposal_id: string }) => ({ ok: true, cooldown_until: host.windows[a.proposal_id] ?? null }),
        events: async (after: number) => ({ items: [], next: after }),
      }, ...host.more };
    },
  };
});

interface TestStorage extends ReturnType<typeof sqliteDoStorage> { deleteAll(): Promise<void>; wiped: number }
interface TestObject { call(tenantId: string, method: keyof EngineApi, args: unknown[]): Promise<EngineAnswer> }

function storage(): { storage: TestStorage; db: Database.Database } {
  const db = new Database(":memory:");
  const s = sqliteDoStorage(db) as TestStorage;
  s.wiped = 0;
  s.deleteAll = async () => {
    for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]) db.exec(`DROP TABLE "${t.name}"`);
    s.wiped++;
  };
  return { storage: s, db };
}

async function object(s: TestStorage, env: unknown = {}): Promise<TestObject> {
  const { CompanyEngine } = await import("../cloud/src/engine/object.js");
  return new (CompanyEngine as unknown as new (ctx: unknown, env: unknown) => TestObject)({ storage: s }, env);
}

/** The cloud's D1, as far as the object uses it, over better-sqlite3. */
function d1(db: Database.Database) {
  const stmt = (sql: string, params: unknown[] = []) => ({
    bind: (...v: unknown[]) => stmt(sql, v),
    run: async () => ({ meta: { changes: db.prepare(sql).run(...params).changes } }),
    // Reads, for the platform freeze the alarm asks (cloud/src/platformFreeze.ts).
    first: async () => (db.prepare(sql).get(...params) as unknown) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...params) as unknown[] }),
  });
  // A batch in one transaction, as D1's (the freeze's set-up runs through one: cloud/src/oncePerDb.ts).
  const batch = async (stmts: { run(): Promise<unknown> }[]) => { db.exec("BEGIN"); try { const out = []; for (const x of stmts) out.push(await x.run()); db.exec("COMMIT"); return out; } catch (e) { db.exec("ROLLBACK"); throw e; } };
  return { prepare: (sql: string) => stmt(sql), batch };
}

const A = "t_alphaalpha01", B = "t_bravobravo02";

beforeEach(() => { host.opened = []; host.failNextOpen = false; host.gate = null; });

describe("a company's engine object", () => {
  it("loads the engine on the first engine call, not before, and opens it once", async () => {
    const { storage: s } = storage();
    const o = await object(s);
    expect(host.loads).toBe(0);
    const [one, two] = await Promise.all([o.call(A, "status", []), o.call(A, "invoice", ["AP-0001"])]);
    expect(one).toEqual({ ok: true, value: { mode: "test_money", for: A } });
    expect(two).toEqual({ ok: true, value: { id: "AP-0001" } });
    expect(await o.call(A, "invoice", ["AP-0404"])).toEqual({ ok: true, value: null });
    expect(host.loads).toBe(1);
    expect(host.opened).toEqual([A]);
  });

  it("is the first company's that calls it: the id is kept in the object's own table, and another company is refused", async () => {
    const { storage: s, db } = storage();
    const o = await object(s);
    expect((await o.call(A, "status", [])).ok).toBe(true);
    expect(db.prepare("SELECT key, value FROM do_state").all()).toEqual([{ key: "tenant", value: A }]);
    expect(await o.call(B, "status", [])).toEqual({ ok: false, error: "this engine is another company's" });
    expect(await o.call(B, "wipe", [])).toEqual({ ok: false, error: "this engine is another company's" });
    expect(await o.call("", "status", [])).toEqual({ ok: false, error: "the engine is one company's: its id is needed" });
    expect(s.wiped).toBe(0);
    // After the object's memory was dropped, the same storage still says whose it is.
    const again = await object(s);
    expect(await again.call(B, "status", [])).toEqual({ ok: false, error: "this engine is another company's" });
    expect(await again.call(A, "status", [])).toEqual({ ok: true, value: { mode: "test_money", for: A } });
    expect(host.opened).toEqual([A, A]);
  });

  it("passes on only the engine's own actions", async () => {
    const o = await object(storage().storage);
    for (const name of ["constructor", "open", "pin", "toString", "", "__proto__"]) {
      expect(await o.call(A, name as keyof EngineApi, []), name).toEqual({ ok: false, error: "not an action of the engine" });
    }
    expect(await o.call(A, "status", "x" as unknown as unknown[])).toEqual({ ok: false, error: "not an action of the engine" });
    expect(host.opened).toEqual([]);
  });

  it("answers with data also when the engine refuses: the engine's words arrive unchanged", async () => {
    const o = await object(storage().storage);
    const bytes = new Uint8Array([37, 80, 68, 70]);
    expect(await o.call(A, "upload", [{ bytes, filename: "x.pdf" }])).toEqual({ ok: true, value: { kind: "invoice", sha256: createHash("sha256").update(bytes).digest("hex"), invoice: null } });
    expect(await o.call(A, "upload", [{ bytes, filename: "notes.txt" }])).toEqual({ ok: false, error: "notes.txt is not a PDF, a photo (JPEG or PNG) or an e-mail (.eml); nothing was filed" });
  });

  it("does not keep a start that failed: the next call opens the engine again", async () => {
    const o = await object(storage().storage);
    host.failNextOpen = true;
    expect(await o.call(A, "status", [])).toEqual({ ok: false, error: "the engine did not start" });
    expect(await o.call(A, "status", [])).toEqual({ ok: true, value: { mode: "test_money", for: A } });
    expect(host.opened).toEqual([A]);
  });

  it("refuses every call that arrives once a wipe has started, also while the wipe waits for the calls under way (re-review M3)", async () => {
    const { storage: s } = storage();
    const o = await object(s);
    let release = () => {};
    host.gate = new Promise<void>((r) => { release = r; });
    const syncing = o.call(A, "sync", []);
    const wiping = o.call(A, "wipe", []);
    await new Promise((r) => setTimeout(r, 10));
    // The wipe waits for the sync; an upload that arrives now is refused, never run after the wipe.
    expect(await o.call(A, "upload", [{ bytes: new Uint8Array([1]), filename: "late.pdf" }])).toEqual({ ok: false, error: "this company's engine is being wiped: nothing more is taken in" });
    release();
    await syncing;
    expect(await wiping).toEqual({ ok: true, value: undefined });
    host.gate = null;
  });

  it("an alarm that comes while a wipe is under way opens no engine: nothing is made again of what the wipe takes away", async () => {
    const { storage: s, db } = storage();
    Object.assign(s, { setAlarm: async () => {} });
    const o = await object(s) as TestObject & { alarm(): Promise<void> };
    expect((await o.call(A, "status", [])).ok).toBe(true);
    // The hourly reconciliation is due, and the storage's deletion is slow: the engine is forgotten, its rows still there.
    db.prepare("INSERT INTO do_state (key, value) VALUES ('reconcile_at', '1')").run();
    db.exec("CREATE TABLE IF NOT EXISTS do_resume (key TEXT PRIMARY KEY, due INTEGER NOT NULL) WITHOUT ROWID");
    db.prepare("INSERT INTO do_resume (key, due) VALUES ('start', 1)").run();
    const drop = s.deleteAll;
    let deleting = () => {}, go = () => {};
    const reached = new Promise<void>((r) => { deleting = r; }), slow = new Promise<void>((r) => { go = r; });
    s.deleteAll = async () => { deleting(); await slow; await drop(); };
    host.opened = [];
    const wiping = o.call(A, "wipe", []);
    await reached;
    await o.alarm();
    expect(host.opened).toEqual([]);
    go();
    expect(await wiping).toEqual({ ok: true, value: undefined });
    // The alarm after it finds nothing of the company.
    await o.alarm();
    expect(host.opened).toEqual([]);
  });

  it("keeps a payment that may not run yet (a channel still being told, a pilot past its last day) and asks again then", async () => {
    const { storage: s, db } = storage(); const alarms: number[] = [];
    Object.assign(s, { setAlarm: async (at: number) => { alarms.push(at); } });
    const o = await object(s) as TestObject & { alarm(): Promise<void> }, row = () => db.prepare("SELECT value FROM do_state WHERE key = 'window:P-0009'").get() as { value: string } | undefined;
    host.windows = { "P-0009": new Date(Date.now() - 1000).toISOString() }; host.retried = [];
    const later = new Date(Date.now() + 3_600_000).toISOString(); host.again = { "P-0009": later };
    try {
      expect((await o.call(A, "approve", [{ proposal_id: "P-0009" }])).ok).toBe(true);
      await o.alarm(); expect(host.retried).toEqual(["P-0009"]); expect(row()?.value).toBe(later); expect(alarms.at(-1)).toBe(Date.parse(later));
      db.prepare("UPDATE do_state SET value = ? WHERE key = 'window:P-0009'").run(new Date(0).toISOString()); host.again = {};
      await o.alarm(); expect(host.retried).toEqual(["P-0009", "P-0009"]); expect(row(), "run: not asked for again").toBeUndefined();
    } finally { host.windows = {}; host.again = {}; host.retried = []; }
  });

  it("wipes after the calls that are still running, forgets the engine and whose it was, and starts anew", async () => {
    const { storage: s, db } = storage();
    const o = await object(s);
    let release = () => {};
    host.gate = new Promise<void>((r) => { release = r; });
    const order: string[] = [];
    const syncing = o.call(A, "sync", []).then((x) => { order.push("sync"); return x; });
    const wiping = o.call(A, "wipe", []).then((x) => { order.push("wipe"); return x; });
    await new Promise((r) => setTimeout(r, 20));
    expect(s.wiped).toBe(0);
    release();
    expect(await syncing).toEqual({ ok: true, value: { fed: true } });
    expect(await wiping).toEqual({ ok: true, value: undefined });
    expect(order).toEqual(["sync", "wipe"]);
    expect(s.wiped).toBe(1);
    expect(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").get()).toEqual({ n: 0 });
    // The next call opens a new engine over the emptied storage.
    host.gate = null;
    expect(await o.call(A, "status", [])).toEqual({ ok: true, value: { mode: "test_money", for: A } });
    expect(host.opened).toEqual([A, A]);
    expect(db.prepare("SELECT value FROM do_state WHERE key = 'tenant'").get()).toEqual({ value: A });
  });

  it("a wipe forgets the company's latest audit checkpoint in D1 too, first, so its next ledger starts its checkpoints afresh (30 Nov)", async () => {
    const cloud = new Database(":memory:");
    cloud.exec("CREATE TABLE engine_checkpoint_anchors (tenant_id TEXT PRIMARY KEY, n INTEGER NOT NULL, checkpoint_id TEXT NOT NULL, key_id TEXT NOT NULL, at TEXT NOT NULL)");
    for (const t of [A, B]) cloud.prepare("INSERT INTO engine_checkpoint_anchors VALUES (?, 7, 'id', 'k', '2026-11-30')").run(t);
    const { storage: s } = storage();
    const o = await object(s, { DB: d1(cloud) });
    expect(await o.call(A, "wipe", [])).toEqual({ ok: true, value: undefined });
    expect(cloud.prepare("SELECT tenant_id FROM engine_checkpoint_anchors").all()).toEqual([{ tenant_id: B }]);
    expect(s.wiped).toBe(1);
    // Without the table (checkpoints never switched on) a wipe is as before.
    const { storage: s2 } = storage();
    expect(await (await object(s2, { DB: d1(new Database(":memory:")) })).call(A, "wipe", [])).toEqual({ ok: true, value: undefined });
    expect(s2.wiped).toBe(1);
  });

  it("an approval in the CFO's cancel window sets the object's alarm; the alarm pays what is due, once, and waits for the rest", async () => {
    const { storage: s, db } = storage();
    const alarms: number[] = [];
    Object.assign(s, { setAlarm: async (t: number) => { alarms.push(t); } });
    const o = await object(s) as TestObject & { alarm(): Promise<void> };
    const later = new Date(Date.now() + 3_600_000).toISOString(), past = new Date(Date.now() - 1_000).toISOString();
    host.windows = { "P-0001": later, "P-0002": past };
    host.retried = [];
    expect((await o.call(A, "approve", [{ proposal_id: "P-0001" }])).ok).toBe(true);
    expect(alarms).toEqual([Date.parse(later)]);
    expect((await o.call(A, "approve", [{ proposal_id: "P-0003" }])).ok).toBe(true); // no window: nothing kept
    expect((await o.call(A, "approve", [{ proposal_id: "P-0002" }])).ok).toBe(true);
    expect(alarms.at(-1)).toBe(Date.parse(past));
    expect(db.prepare("SELECT key, value FROM do_state WHERE key LIKE 'window:%' ORDER BY key").all()).toEqual([{ key: "window:P-0001", value: later }, { key: "window:P-0002", value: past }]);
    await o.alarm();
    expect(host.retried).toEqual(["P-0002"]);
    expect(db.prepare("SELECT key FROM do_state WHERE key LIKE 'window:%'").all()).toEqual([{ key: "window:P-0001" }]);
    expect(alarms.at(-1)).toBe(Date.parse(later));
    await o.alarm();
    expect(host.retried).toEqual(["P-0002"]);
    // A payment held for its confirmation was dropped from the alarm by retry's refusal; released, it is kept again.
    host.windows["P-0004"] = past;
    expect((await o.call(A, "releaseHold", [{ proposal_id: "P-0004", by: "CFO" }])).ok).toBe(true);
    expect(db.prepare("SELECT key FROM do_state WHERE key = 'window:P-0004'").all()).toEqual([{ key: "window:P-0004" }]);
    await o.alarm();
    expect(host.retried).toEqual(["P-0002", "P-0004"]);
  });
});

describe("a closed company's alarm opens its engine to look up what was sent", () => {
  it("that open counts as running: a wipe that arrives meanwhile waits for it", async () => {
    const { storage: s } = storage();
    Object.assign(s, { setAlarm: async () => undefined, deleteAlarm: async () => undefined });
    const cloud = new Database(":memory:");
    cloud.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, closed_at TEXT)");
    cloud.prepare("INSERT INTO tenants (id, name) VALUES (?, 'Alpha')").run(A);
    const DB = d1(cloud);
    expect((await (await object(s, { DB })).call(A, "status", [])).ok).toBe(true);
    cloud.prepare("UPDATE tenants SET closed_at = '2026-12-22T00:00:00Z' WHERE id = ?").run(A);
    // A new object (the engine not loaded): its alarm opens the engine, and that open is slow.
    const o = await object(s, { DB }) as TestObject & { alarm(): Promise<void> };
    let release = () => {};
    host.openGate = new Promise<void>((r) => { release = r; });
    try {
      const alarm = o.alarm();
      await new Promise((r) => setTimeout(r, 10));
      const wiping = o.call(A, "wipe", []);
      await new Promise((r) => setTimeout(r, 20));
      expect(s.wiped, "the wipe waits for the open").toBe(0);
      release();
      expect(await wiping).toEqual({ ok: true, value: undefined });
      await alarm;
      expect(s.wiped).toBe(1);
    } finally { release(); host.openGate = null; }
  });
});

describe("the platform freeze at the object's alarm (review 1.1)", () => {
  it("while the freeze stands, or cannot be read, the alarm retries nothing due and keeps its windows; lifted, it pays what is due", async () => {
    const { storage: s, db } = storage();
    const alarms: number[] = [];
    Object.assign(s, { setAlarm: async (t: number) => { alarms.push(t); } });
    const cloud = new Database(":memory:");
    // The company's row, which the object asks before every action: open (cloud/src/engine/closedCompany.ts).
    cloud.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, closed_at TEXT)");
    cloud.prepare("INSERT INTO tenants (id, name) VALUES (?, 'Alpha')").run(A);
    const DB = d1(cloud);
    const o = await object(s, { DB }) as TestObject & { alarm(): Promise<void> };
    const past = new Date(Date.now() - 1_000).toISOString();
    host.windows = { "P-0002": past };
    host.retried = [];
    expect((await o.call(A, "approve", [{ proposal_id: "P-0002" }])).ok).toBe(true);
    await setFreeze(d1Sql(DB as never), { on: true, by: "test", reason: "drill", now: new Date() });
    await o.alarm();
    expect(host.retried).toEqual([]);
    expect(db.prepare("SELECT key FROM do_state WHERE key LIKE 'window:%'").all()).toEqual([{ key: "window:P-0002" }]);
    expect(alarms.at(-1)! - Date.now()).toBeGreaterThan(4 * 60_000); // asked again in five minutes
    // A freeze table that cannot be read: the same.
    cloud.exec("ALTER TABLE platform_freeze RENAME TO platform_freeze_gone");
    await o.alarm();
    expect(host.retried).toEqual([]);
    cloud.exec("ALTER TABLE platform_freeze_gone RENAME TO platform_freeze");
    await setFreeze(d1Sql(DB as never), { on: false, by: "test", reason: "over", now: new Date() });
    await o.alarm();
    expect(host.retried).toEqual(["P-0002"]);
  });
});

describe("the object's limit on reading the events", () => {
  it("answers at most 2 event reads a second per company; past that a refusal that says when to come back", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-13T10:00:00Z") });
    try {
      const o = await object(storage().storage);
      expect(await o.call(A, "events", [0])).toEqual({ ok: true, value: { items: [], next: 0 } });
      vi.advanceTimersByTime(300);
      expect((await o.call(A, "events", [0])).ok).toBe(true);
      vi.advanceTimersByTime(100);
      // The third within a second: refused, with the time until the first one leaves the window.
      expect(await o.call(A, "events", [0])).toEqual({ ok: false, error: "slow down: at most 2 reads of the events a second", retry_ms: 600 });
      // Other actions are not counted, and are not held back.
      expect((await o.call(A, "status", [])).ok).toBe(true);
      vi.advanceTimersByTime(600);
      expect((await o.call(A, "events", [0])).ok).toBe(true);
      expect((await o.call(A, "events", [0])).ok).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it("counts each company's own object: another company's reads are not held back by these", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-13T10:00:00Z") });
    try {
      const a = await object(storage().storage), b = await object(storage().storage);
      for (let i = 0; i < 2; i++) expect((await a.call(A, "events", [0])).ok).toBe(true);
      expect((await a.call(A, "events", [0])).ok).toBe(false);
      expect((await b.call(B, "events", [0])).ok).toBe(true);
    } finally { vi.useRealTimers(); }
  });
});

describe("the Worker's stub of a company's engine", () => {
  const calls: { name: string; tenantId: string; method: string; args: unknown[] }[] = [];
  let answer: EngineAnswer = { ok: true, value: 1 };
  const ns: EngineNamespace = {
    idFromName: (name) => ({ name }),
    get: (id) => ({ call: async (tenantId, method, args) => { calls.push({ name: (id as { name: string }).name, tenantId, method, args }); return answer; } }),
  };

  it("has every action of the interface, each one call across the stub with the company's id", async () => {
    const engine = engineStubs(ns)(A);
    expect(Object.keys(engine).sort()).toEqual([...ENGINE_METHODS].sort());
    expect(ENGINE_METHODS).toHaveLength(163); // 1 Jan 2027: scanName, the name cut out of a held scan beside the one on file, a reading; selfPay, started only by the filing of a mail (cloud/src/selfPayRun.ts), and selfPayState, a reading; monthEnd, monthEndPress, monthEndLook and monthEndPackage, the month-end clerk (docs/month-end.md): the list, a person's press on a line, the Controller's look, and the file for the accountant; peers, the short row of every invoice, a reading; 31 Dec 2026: statementText, the same for a sheet that is open in Excel, of which nothing is kept; 30 Dec 2026: statement, a supplier's statement of account beside its invoices, which only reads; acceptCredit, a credit note a person accepts; 29 Dec 2026: practiceSupplier, a test supplier on file by a person's press; sandboxPaper, a practice invoice's PDF before it is filed, which only draws; 28 Dec 2026: newestEvent, where a page starts to follow, and syncBeside, one sync for practice invoices filed beside each other; 26 Dec: notaryTakenBack, what an owner took back for the notaries' list, which only reads; reconExceptions, reconException and exceptionsOverdue, the differences with the bank that people deal with; 24 Dec 2026: outside, a bill a person closes as paid another way or opens again; 24 Dec 2026: sealedCount, how much of its ledger is encrypted; 24 Dec 2026: removeLine, one payment out of a batch before it is signed; 24 Dec 2026: guardPause, an agent Sentinel Guard paused, and guardPaused, which agents those are; 25 Dec 2026: accountTokens, the tokens of accounts for the supplier list, which moves nothing. 25 Dec 2026: approvalLog, which only reads. 25 Dec 2026: notaryReenrolments, notaryReenrolTold and notaryReenrolProve (P07-020), notaryEvidence (P05-009), notaryWithdraw (P05-033). 25 Dec 2026: purchase orders, and one recorded; 25 Dec 2026: the stopped files, one let in, one deleted. governance, 24 Dec 2026; 24 Dec 2026: booksPlan and booksRepair, the platform's way back for a company's books, and phoneOnFile, which only reads; 24 Dec 2026: fileToThrow and throwAwayFile, a file for the own bank that was never uploaded; 22 Dec 2026: booking and changeBooking, how a bill is booked and the change of it (docs/book-codes.md); 24 Dec 2026: knownMailSender, whether an address's earlier e-mail brought an invoice the company has paid; admitPasskey, a person taken back may add an approval key again; 24 Dec 2026: billCalls, billCall, billCallStatement, billCallRecord, billCallWithdrawStatement and billCallWithdraw, a note of a call about a held bill; 24 Dec 2026: payeeOnFile, the whole account number on file beside the terms, for who may sign; 24 Dec 2026: finder, what the invoices say together (a read, no action); 23 Dec 2026: practiceLimit, the approver's own switch for small practice invoices; 22 Dec 2026: releaseDebit, a bill its supplier collects, released by an owner; callbackPhoneFound, a phone number a person found themselves for a changed account; 22 Dec 2026: guardFreeze, a payee Sentinel Guard froze, and guardFrozen, which payees those are; correctInvoice and readInvoiceAgain, a person corrects what was read or has it read again; doNotPay and clearInvoiceHold, the two ways out of a held invoice; practiceCopy, a practice copy of a sandbox company's own invoice; paymentStop and paymentStart, a person's stop of all payments. 22 Dec 2026: callbackContactExport and callbackContactErase, a supplier's contact person's own data (governance); ownBankFlags and clearOwnBankCheck, a flagged bank statement line an owner checked; ownAccount and setOwnAccount, the company's own account for bank files; payees, the payees on file with what their bank last said; rejectionFrees, the invoices a rejection sets free (bound to its confirmation); readFiled, a filed document read by its SHA-256 (cloud/src/a2aCounterparty.ts). 21 Dec 2026: rejectInvoice, releaseCopyMatch, askPayeeBank (round 7: a person ends a possible invoice clone's hold, or asks the payee's bank again). 21 Dec 2026: sandboxDocument, an A2A task's document as the engine holds it (cloud/src/a2aCounterparty.ts). 12 Dec (X-591-053): notaryDeviceView, the remote attestation view.// 12 Dec (X-PLAN-103): moneySlo, the company's money SLIs from its own ledger. 12 Dec (P07-020): notaryReenrolRequest, notaryReenrolConfirm, notaryReenrolCancel, a lost laptop's TPM re-enrolled by two people (src/notary/deviceFeed.ts). 10 Dec: evidence and evidenceReveal, a payment's dispute evidence pack (src/evidence/disputePack.ts). 10 Dec (X-PLAN-098, X-PLAN-099): securitySettings and changeSecurity, the Security settings area (src/policy/securitySettings.ts). 10 Dec: fileSandbox and sandboxReset, the pilot sandbox (src/engine/sandboxDocs.ts). 10 Dec: alarmPause, the alarm pause a critical alarm arms for at most an hour (src/policy/alarmPause.ts). 10 Dec (X-PLAN-062): callbacks, callbackContactAdd, callbackOpen, callbackStatement, callbackRecord, the call-back of a new or changed payee account. 4 Dec: notaryDevice, notaryAttestNonce, notaryAttest, the attestation feed (src/notary/deviceFeed.ts). 4 Dec: notaryRevoke, the notary keys a lost-laptop report revoked (cloud/src/deviceLost.ts). 4 Dec: pqLegRecoveryRequest, pqLegRecoveryConfirm, pqLegRecoveryCancel, a lost leg's recovery (src/passkey/pqLegRecovery.ts). 4 Dec: guardHold, Sentinel Guard's hold on a payment inside the engine (cloud/src/guard.ts). 4 Dec: keyLog, the approver-key log (key transparency). 4 Dec: pqLegWraps, the hybrid default worker leg's wrapped seeds; pqLegStart, pqLegFinish, pqLegRevoke, the post-quantum leg beside the passkey (src/passkey/pqLeg.ts). camt.053: importBankStatement, a bank statement reconciled against the bank files (records and flags only). v1.7.0: bankFile, the bank file rail's read (src/payouts/bankFile.ts); dossier and dossierPdf, a payment's authorisation dossier, and shadow, the back-test (all read only). 2 Dec: revokeKey, an approval key stopped (approver continuity). 30 Nov (security review item 2): confirmation and releaseHold, the confirmation's hold. 30 Nov: proposeCooldown and cancel, the CFO's cancel window (layer 4). 26 Nov: agreed, a negotiation filed and recorded in one action (review); emergencyStop, the CFO's emergency stop. 15 Nov: negotiated, a negotiation's agreed invoice replacing the original. 14 Nov: exportPdf, the records as a PDF; clearHold and rejectHold, /try's sandbox override; payoutSimulate, Sandbox: move to PAID; then the Airwallex actions (addSupplier, proposeBatch, depositIn, airwallex)
    expect(ENGINE_METHODS).toContain("retry");
    answer = { ok: true, value: { items: [], next: 7 } };
    expect(await engine.events(7, 50)).toEqual({ items: [], next: 7 });
    const bytes = new Uint8Array([1, 2, 3]);
    answer = { ok: true, value: { kind: "invoice", sha256: "x", invoice: null } };
    await engine.upload({ bytes, filename: "a.pdf" });
    answer = { ok: true, value: { status: "nothing_to_retry", message: "P-0001 is EXECUTED: there is nothing to try again; nothing was paid", settled: null } };
    expect(await engine.retry("P-0001")).toEqual(answer.value);
    expect(calls).toEqual([
      { name: A, tenantId: A, method: "events", args: [7, 50] },
      { name: A, tenantId: A, method: "upload", args: [{ bytes, filename: "a.pdf" }] },
      { name: A, tenantId: A, method: "retry", args: ["P-0001"] },
    ]);
  });

  it("throws what the object refused, in the object's words", async () => {
    answer = { ok: false, error: "notes.txt is not a PDF; nothing was filed" };
    await expect(engineStubs(ns)(B).upload({ bytes: new Uint8Array(), filename: "notes.txt" })).rejects.toThrow(/^notes\.txt is not a PDF; nothing was filed$/);
  });

  it("throws the object's limit as SlowDown, with when to come back", async () => {
    answer = { ok: false, error: "slow down: at most 2 reads of the events a second", retry_ms: 600 };
    const e = await engineStubs(ns)(B).events(0).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(SlowDown);
    expect(e).toMatchObject({ message: "slow down: at most 2 reads of the events a second", retryMs: 600 });
  });
});

describe("a company's documents in its object's SQLite", () => {
  const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  const filled = (n: number) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i += 97) b[i] = (i * 31) & 255; return b; };

  it("keeps a document in pieces of 1 MB and gives the same bytes back", () => {
    const db = new Database(":memory:");
    const docs = docChunks(sqliteDoStorage(db));
    const big = filled(2 * 1024 * 1024 + 4321);
    const path = docs.put(sha(big), big);
    expect(path).toBe(`do:${sha(big)}`);
    expect(db.prepare("SELECT n, length(bytes) AS bytes FROM do_doc_chunks WHERE sha256 = ? ORDER BY n").all(sha(big))).toEqual([{ n: 0, bytes: 1048576 }, { n: 1, bytes: 1048576 }, { n: 2, bytes: 4321 }]);
    expect(docs.get(path).equals(big)).toBe(true);
    // Exactly one piece's worth is one piece; a small file is one piece.
    const exact = filled(1024 * 1024), small = filled(10);
    expect(docs.get(docs.put(sha(exact), exact)).equals(exact)).toBe(true);
    expect(docs.get(docs.put(sha(small), small)).equals(small)).toBe(true);
    expect(db.prepare("SELECT COUNT(*) AS n FROM do_doc_chunks WHERE sha256 IN (?, ?)").get(sha(exact), sha(small))).toEqual({ n: 2 });
  });

  it("takes any view of the bytes, keeps a document once, and has no document it was not given", () => {
    const db = new Database(":memory:");
    const docs = docChunks(sqliteDoStorage(db), 4);
    // A view in the middle of a larger buffer, as a pooled Buffer or a decoded upload is.
    const whole = Uint8Array.from([9, 9, 9, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 9, 9]);
    const view = whole.subarray(3, 13);
    const path = docs.put(sha(view), view);
    expect([...docs.get(path)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM do_doc_chunks").get()).toEqual({ n: 3 });
    expect(docs.put(sha(view), view)).toBe(path);
    expect(db.prepare("SELECT COUNT(*) AS n FROM do_doc_chunks").get()).toEqual({ n: 3 });
    expect(() => docs.get(`do:${"0".repeat(64)}`)).toThrow(/^no document at do:0{64}$/);
    expect(() => docs.get(`/payables/docs/${sha(view)}.pdf`)).toThrow(/no document at/);
  });
});

describe("a payment whose cancel window ended, and an alarm that could not hand it over (joined review, finding 14)", () => {
  type WithAlarm = TestObject & { alarm(): Promise<void> };
  /** An object with one signed payment whose window is over, its alarms, and a cloud database whose company row can fail. */
  async function dueWindow() {
    const { storage: s, db } = storage();
    const alarms: (number | null)[] = [];
    Object.assign(s, { setAlarm: async (t: number) => { alarms.push(t); }, deleteAlarm: async () => { alarms.push(null); } });
    const cloud = new Database(":memory:");
    cloud.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, closed_at TEXT)");
    cloud.prepare("INSERT INTO tenants (id, name) VALUES (?, 'Alpha')").run(A);
    const real = d1(cloud);
    const row = { good: Infinity };
    // The company's row answers `good` more times, then every read of it fails until told otherwise.
    const DB = { ...real, prepare: (sql: string) => { if (/FROM tenants/.test(sql) && row.good-- <= 0) throw new Error("D1_ERROR: network connection lost"); return real.prepare(sql); } };
    const o = await object(s, { DB }) as WithAlarm;
    host.windows = { "P-0002": new Date(Date.now() - 1_000).toISOString() };
    host.retried = [];
    expect((await o.call(A, "approve", [{ proposal_id: "P-0002" }])).ok).toBe(true);
    const windows = () => (db.prepare("SELECT value FROM do_state WHERE key LIKE 'window:%'").all() as { value: string }[]).map((r) => Date.parse(r.value));
    return { s, db, DB, o, alarms, row, windows };
  }
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("the company's row cannot be read for that payment: its window stays, a minute on; the next alarm pays it, once", async () => {
    const w = await dueWindow();
    w.row.good = 1; // the alarm's own first question is answered, the payment's is not
    await w.o.alarm();
    expect(host.retried).toEqual([]);
    expect(w.windows()).toEqual([Date.now() + 60_000]);
    expect(w.alarms.at(-1)).toBe(Date.now() + 60_000);
    // Not before that minute, and later each time it fails again.
    w.row.good = Infinity;
    await w.o.alarm();
    expect(host.retried).toEqual([]);
    vi.setSystemTime(Date.now() + 60_000);
    w.row.good = 1;
    await w.o.alarm();
    expect(w.windows()).toEqual([Date.now() + 120_000]);
    w.row.good = Infinity;
    vi.setSystemTime(Date.now() + 120_000);
    await w.o.alarm();
    await w.o.alarm();
    expect(host.retried).toEqual(["P-0002"]);
    expect(w.windows()).toEqual([]);
    expect(w.db.prepare("SELECT key FROM do_state WHERE key <> 'tenant'").all()).toEqual([]);
    expect(w.alarms.at(-1)).toBeNull();
  });

  it("the engine does not open for it: the same", async () => {
    const w = await dueWindow();
    const o = await object(w.s, { DB: w.DB }) as WithAlarm; // a new object: the engine is not loaded
    host.failNextOpen = true;
    await o.alarm();
    expect(host.retried).toEqual([]);
    expect(w.windows()).toEqual([Date.now() + 60_000]);
    vi.setSystemTime(Date.now() + 60_000);
    await o.alarm();
    expect(host.retried).toEqual(["P-0002"]);
    expect(w.windows()).toEqual([]);
  });

  it("the engine could not begin it (the bank's balance could not be read): the same, until it begins or is over", async () => {
    const w = await dueWindow();
    host.notBegun = true;
    try {
      await w.o.alarm();
      expect(host.retried).toEqual(["P-0002"]);
      expect(w.windows()).toEqual([Date.now() + 60_000]);
      await w.o.alarm();
      expect(host.retried, "not before that minute").toEqual(["P-0002"]);
    } finally { host.notBegun = false; }
    vi.setSystemTime(Date.now() + 60_000);
    await w.o.alarm();
    await w.o.alarm();
    expect(host.retried).toEqual(["P-0002", "P-0002"]);
    expect(w.windows()).toEqual([]);
  });

  it("refused: a company that closed in between is paid nothing, and its window stays for the purge", async () => {
    const w = await dueWindow();
    const first = w.DB.prepare;
    let asked = 0;
    // It closes right after the alarm found it open.
    w.DB.prepare = (sql: string) => { if (/FROM tenants/.test(sql) && ++asked === 2) first("UPDATE tenants SET closed_at = '2026-12-22T00:00:00Z'").run().catch(() => undefined); return first(sql); };
    await w.o.alarm();
    await w.o.alarm();
    expect(host.retried).toEqual([]);
    expect(w.windows()).toHaveLength(1);
  });
});

describe("a resume or a reconciliation that checked a held invoice again without its PDF (joined review, next to finding 28)", () => {
  type WithAlarm = TestObject & { alarm(): Promise<void> };
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
  afterEach(() => { host.more = {}; vi.useRealTimers(); });

  it("the alarm is set for when it is due, and reads it then: it does not wait for the next filing or a restart", async () => {
    for (const by of ["resume", "reconcile"] as const) {
      const { storage: s, db } = storage();
      const alarms: (number | null)[] = [];
      Object.assign(s, { setAlarm: async (t: number) => { alarms.push(t); }, deleteAlarm: async () => { alarms.push(null); } });
      const due: { at: number | null; read: number } = { at: null, read: 0 };
      const found = () => { due.at = Date.now() + 120_000; };
      host.more = {
        pending: () => ({ stuck: [], waiting: [] }), reconcilable: () => false,
        resume: async () => { if (by === "resume") found(); return { stuck: [], waiting: [] }; },
        reconcile: async () => { if (by === "reconcile") found(); return { adopted: 0 }; },
        readAgainAt: () => due.at, readAgain: async () => { due.read++; due.at = null; },
      };
      const o = await object(s) as WithAlarm;
      expect((await o.call(A, "status", [])).ok).toBe(true);
      if (by === "resume") db.exec(`CREATE TABLE IF NOT EXISTS do_resume (key TEXT PRIMARY KEY, due INTEGER NOT NULL); INSERT INTO do_resume (key, due) VALUES ('call:x', ${Date.now() - 1})`);
      else db.prepare("INSERT INTO do_state (key, value) VALUES ('reconcile_at', ?)").run(String(Date.now() - 1));
      await o.alarm();
      expect(due.at, by).not.toBeNull();
      expect(alarms.at(-1), by).toBe(due.at);
      vi.setSystemTime(Date.now() + 120_000);
      await o.alarm();
      expect(due.read, by).toBe(1);
    }
  });
});
