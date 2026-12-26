// Differences with the bank in Purser Cloud (P25-027; src/finance/exceptions.ts, cloud/src/engine/routes.ts): the engine's
// hourly comparison records each once with a day of its own; one person takes it and another closes it, told apart by their
// accounts; another company sees nothing; a day that passed raises one alarm; and closing one moves no money.
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { checkOverdue } from "../cloud/src/edge/autopilot.js";
import { RECON_JS, RECON_WORDS } from "../cloud/src/consoleRecon.js";
import type { DB } from "../src/db/open.js";
import { openDb } from "../src/db/open.js";
import { differenceSha256, dueAt, openExceptions, recordExceptions, SAME_STANDING_MS, severityOf } from "../src/finance/exceptions.js";
import { reconcileOpenPayouts } from "../src/payouts/reconcileOpen.js";
import { addPerson, boundProof, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

vi.setConfig({ testTimeout: 90_000, hookTimeout: 120_000 });
const HOUR = 3_600_000, T0 = new Date("2026-12-26T09:00:00.000Z"), at = (h: number) => new Date(T0.getTime() + h * HOUR);
const D = { area: "airwallex transfer" as const, ref: "tr-1", ledger: "EUR 100.00, PAID", outside: "EUR 100.01, PAID" };

describe("the day each must be dealt with", () => {
  it("one day where money may be wrong at the bank, three where the bank could not be asked", () => {
    expect(severityOf(D)).toBe("high");
    expect(dueAt({ ...D, first_seen: T0.toISOString() })).toBe(at(24).toISOString());
    const asked = { ...D, outside: "could not be read: timeout" };
    expect([severityOf(asked), dueAt({ ...asked, first_seen: T0.toISOString() })]).toEqual(["medium", at(72).toISOString()]);
  });
});

describe("the engine's comparison", () => {
  const paid = (db: DB) => db.prepare("INSERT INTO transfers (request_id, transfer_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES ('r1', 'tr-1', 'INV-1', '100.00', 'EUR', 'SEPA', '0.00', 'PAID', 'x', ?)").run(T0.toISOString());
  const rail = (cents: number) => ({ getTransfer: async (id: string) => ({ id, status: "PAID", amountCents: cents, currency: "EUR", beneficiaryId: null }), findTransferByRequestIdStrict: async () => undefined }) as never;
  it("a difference waits for a person, once; signed off it stays closed while it stands as it was; changed or gone and back it is a new one", async () => {
    const db = openDb(":memory:");
    db.pragma("foreign_keys = OFF");
    paid(db);
    const run = (cents: number, h: number) => reconcileOpenPayouts(db, rail(cents), at(h), () => true);
    await run(10_001, 0); await run(10_001, 1);
    expect(openExceptions(db)).toMatchObject([{ ref: "tr-1", times_seen: 2, ledger: expect.stringContaining("100.00"), outside: expect.stringContaining("100.01") }]);
    db.prepare("UPDATE recon_exceptions SET status = 'RESOLVED', resolved_at = ?").run(at(1).toISOString());
    await run(10_001, 2); await run(10_001, 4);
    expect(openExceptions(db)).toEqual([]);
    // Another amount: at once.
    await run(10_002, 5);
    expect(openExceptions(db)).toHaveLength(1);
    db.prepare("UPDATE recon_exceptions SET status = 'RESOLVED', resolved_at = ? WHERE status = 'OPEN'").run(at(5).toISOString());
    // Right for a while, and the same difference again: a new one.
    for (const h of [6, 7, 8, 9]) await run(10_000, h);
    expect(openExceptions(db)).toEqual([]);
    expect(4 * HOUR).toBeGreaterThan(SAME_STANDING_MS);
    await run(10_002, 9.5);
    expect(openExceptions(db)).toHaveLength(1);
    db.close();
  });
  it("a bank that could not be asked is no difference once it answers and says the same; one that differs stays for people", async () => {
    const db = openDb(":memory:");
    db.pragma("foreign_keys = OFF");
    paid(db);
    const down = { getTransfer: async () => { throw new Error("timeout"); }, findTransferByRequestIdStrict: async () => undefined } as never;
    await reconcileOpenPayouts(db, down, at(0), () => true);
    expect(openExceptions(db)).toMatchObject([{ ref: "tr-1", outside: "could not be read: timeout" }]);
    await reconcileOpenPayouts(db, rail(10_000), at(1), () => true);
    expect(openExceptions(db)).toEqual([]);
    expect(db.prepare("SELECT actor, json_extract(payload_json, '$.by') AS by FROM audit_log WHERE event = 'recon.exception_resolved'").all()).toEqual([{ actor: "system", by: "purser" }]);
    // The same outage, and then the bank says something else: a person's, also when the amounts are the same again later.
    await reconcileOpenPayouts(db, down, at(5), () => true);
    await reconcileOpenPayouts(db, rail(10_001), at(6), () => true);
    await reconcileOpenPayouts(db, rail(10_000), at(7), () => true);
    expect(openExceptions(db)).toMatchObject([{ outside: expect.stringContaining("100.01") }]);
    db.close();
  });
});

describe("in Purser Cloud", () => {
  let c: TestCloud, T: TestTenant, U: TestTenant; const ledgers = new Map<string, DB>();
  const LIST = "/v1/engine/reconciliation";
  const items = async (key: string) => (await c.req("GET", LIST, { key })).json.items as { id: string; ref: string; owner: string | null; mine: boolean; late: boolean; severity: string; due_at: string }[];
  const post = (key: string, id: string, what: string, body: unknown = {}) => c.req("POST", `${LIST}/${id}/${what}`, { key, body });
  beforeAll(async () => {
    c = testCloud({ engine: true, onLedger: (t: string, d: DB) => { ledgers.set(t, d); } });
    T = await c.tenant("recon-a"); U = await c.tenant("recon-b");
    for (const t of [T, U]) expect(await items(t.session)).toEqual([]);
    recordExceptions(ledgers.get(T.id)!, [D], new Date());
  });
  afterAll(() => c.close());

  it("one person takes it and cannot close it, also under another name; another person closes it; no money and no booking changes", async () => {
    const db = ledgers.get(T.id)!, cfo = await addPerson(c, "recon-a", T.session, "cfo"), viewer = await addPerson(c, "recon-a", T.session, "viewer");
    const [x] = await items(T.session);
    expect(x).toMatchObject({ ref: "tr-1", severity: "high", owner: null, mine: false, late: false });
    expect(await items(U.session)).toEqual([]);
    expect((await post(U.session, x!.id, "take")).status).toBe(409);
    // Neither a key nor a person who only looks.
    expect((await post(T.key, x!.id, "take")).status).toBe(403);
    expect((await post(viewer.session, x!.id, "take")).status).toBe(403);
    const money = () => JSON.stringify(["transfers", "proposals", "approvals", "journal_entries", "postings"].map((t) => (db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t) ? db.prepare(`SELECT * FROM ${t}`).all() : [])));
    const was = money();
    // Closed only after somebody took it.
    expect((await post(cfo.session, x!.id, "sign-off", { note: "A fee of one cent" })).json.error).toMatch(/takes it first/);
    expect((await post(T.session, x!.id, "take")).status).toBe(200);
    await c.env.sql.run("UPDATE users SET display_name = 'Somebody Else' WHERE tenant_id = ? AND role = 'owner'", [T.id]);
    const alone = await post(T.session, x!.id, "sign-off", { note: "A fee of one cent" });
    expect(alone.status).toBe(409);
    expect(alone.json.error).toMatch(/another person/);
    expect((await items(T.session))[0]!.mine).toBe(true);
    expect((await items(cfo.session))[0]!.mine).toBe(false);
    expect((await post(cfo.session, x!.id, "sign-off", { note: " " })).status).toBe(400);
    expect((await post(cfo.session, x!.id, "sign-off", { note: "A fee of one cent, booked" })).status).toBe(200);
    expect(await items(T.session)).toEqual([]);
    expect(money()).toBe(was);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'recon.exception_resolved'").get()).toEqual({ n: 1 });
    // The same difference found again opens anew.
    recordExceptions(db, [D], new Date());
    expect(await items(T.session)).toHaveLength(1);
  });

  it("a day that passed raises one alarm, not one each night; one not told stays to be told", async () => {
    const e = c.env.engine!(T.id), raised = async () => (await c.env.sql.all("SELECT 1 FROM security_log WHERE tenant_id = ? AND detail_json LIKE '%bank_difference_late%'", [T.id])).length;
    expect(await checkOverdue(c.env.sql, T.id, e, c.clock.now)).toBe(0);
    ledgers.get(T.id)!.prepare("UPDATE recon_exceptions SET first_seen = ? WHERE status = 'OPEN'").run(new Date(Date.now() - 25 * HOUR).toISOString());
    expect((await items(T.session))[0]!.late).toBe(true);
    // The night the alarm could not be raised: it is still to be told.
    expect(await e.exceptionsOverdue()).toHaveLength(1);
    expect(await e.exceptionsOverdue()).toHaveLength(1);
    expect(await checkOverdue(c.env.sql, T.id, e, c.clock.now)).toBe(1);
    expect(await raised()).toBe(1);
    for (const d of [1, 2, 8]) expect(await checkOverdue(c.env.sql, T.id, e, new Date(c.clock.now.getTime() + d * 24 * HOUR))).toBe(0);
    expect(await raised()).toBe(1);
  });
});

describe("where exactly one person can sign", () => {
  let c: TestCloud, T: TestTenant; const ledgers = new Map<string, DB>();
  const LIST = "/v1/engine/reconciliation", NOTE = "A fee of one cent, booked", B1 = { ...D, ref: "tr-2" };
  type Item = { id: string; ref: string; alone_from: string | null; difference_sha256: string };
  const db = () => ledgers.get(T.id)!;
  const item = async (ref: string) => ((await c.req("GET", LIST, { key: T.session })).json.items as Item[]).find((x) => x.ref === ref)!;
  const post = (id: string, what: string, body: unknown = {}, key = T.session) => c.req("POST", `${LIST}/${id}/${what}`, { key, body });
  const prove = (x: Item, over: { target?: string; other?: string; text?: string } = {}) => boundProof(c, T.session, T.ownerPasskey, { action: "close_difference", target: x.id, other: x.difference_sha256, text: NOTE, ...over });
  const takenAgo = (id: string, h: number) => db().prepare("UPDATE recon_exceptions SET assigned_at = ? WHERE id = ?").run(new Date(Date.now() - h * HOUR).toISOString(), id);
  const closed = () => (db().prepare("SELECT payload_json AS j FROM audit_log WHERE event = 'recon.exception_resolved'").all() as { j: string }[]).map((x) => JSON.parse(x.j) as Record<string, unknown>);
  beforeAll(async () => {
    c = testCloud({ engine: true, onLedger: (t: string, d: DB) => { ledgers.set(t, d); } });
    T = await c.tenant("recon-one");
    await c.req("GET", LIST, { key: T.session });
    recordExceptions(db(), [D, B1], new Date());
  });
  afterAll(() => c.close());

  it("that person closes it with their passkey over exactly this difference, a day after taking it; the record says one person closed it", async () => {
    let x = await item("tr-1");
    expect(x.alone_from).toBeNull();
    expect((await post(x.id, "take")).status).toBe(200);
    x = await item("tr-1");
    expect(Date.parse(x.alone_from!)).toBeGreaterThan(Date.now() + 23.9 * HOUR);
    // Before the day is over: no confirmation is even asked for.
    const early = await c.req("POST", "/v1/engine/hold-actions/challenge", { key: T.session, body: { action: "close_difference", target: x.id, other: x.difference_sha256, text: NOTE } });
    expect([early.status, /24 hours/.test(String(early.json.error))]).toEqual([409, true]);
    takenAgo(x.id, 23);
    expect((await c.req("POST", "/v1/engine/hold-actions/challenge", { key: T.session, body: { action: "close_difference", target: x.id, other: x.difference_sha256, text: NOTE } })).status).toBe(409);
    takenAgo(x.id, 25);
    // Without the passkey, over another difference, another note, or used twice: refused.
    expect((await post(x.id, "sign-off", { note: NOTE })).status).toBe(409);
    expect((await c.req("POST", "/v1/engine/hold-actions/challenge", { key: T.session, body: { action: "close_difference", target: x.id, other: "0".repeat(64), text: NOTE } })).status).toBe(409);
    expect((await post(x.id, "sign-off", { note: "Another note", ...(await prove(x)) })).status).toBe(403);
    // The bank says something else after the confirmation: what was signed is not what stands, and the day starts again.
    const proof = await prove(x);
    recordExceptions(db(), [{ ...D, outside: "EUR 900.00, PAID" }], new Date());
    expect((await post(x.id, "sign-off", { note: NOTE, ...proof })).status).toBe(409);
    expect(Date.parse((await item("tr-1")).alone_from!)).toBeGreaterThan(Date.now() + 23.9 * HOUR);
    expect(closed()).toEqual([]);
    db().prepare("UPDATE recon_exceptions SET changed_at = NULL WHERE id = ?").run(x.id);
    x = await item("tr-1");
    const good = await prove(x), r = await post(x.id, "sign-off", { note: NOTE, ...good });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(closed()).toMatchObject([{ people: 1, difference_sha256: x.difference_sha256, note: NOTE }]);
    expect(db().prepare("SELECT status, closed_alone FROM recon_exceptions WHERE id = ?").get(x.id)).toEqual({ status: "RESOLVED", closed_alone: "1" });
    expect((await post(x.id, "sign-off", { note: NOTE, ...good })).status).toBeGreaterThanOrEqual(400);
  });

  it("as soon as somebody else can sign it takes two again, also for one that is open and also with a confirmation made before", async () => {
    let x = await item("tr-2");
    await post(x.id, "take"); takenAgo(x.id, 25);
    x = await item("tr-2");
    const proof = await prove(x), clerk = await addPerson(c, "recon-one", T.session, "clerk");
    const no = await post(x.id, "sign-off", { note: NOTE, ...proof });
    expect([no.status, /another person/.test(String(no.json.error))]).toEqual([409, true]);
    expect((await item("tr-2")).alone_from).toBeNull();
    expect((await c.req("POST", "/v1/engine/hold-actions/challenge", { key: T.session, body: { action: "close_difference", target: x.id, other: x.difference_sha256, text: NOTE } })).status).toBe(409);
    // Taking that person's access away does not make the company a one-person company the same day.
    await c.env.sql.run("UPDATE users SET erased_at = ? WHERE tenant_id = ? AND role = 'clerk'", [c.clock.now.toISOString(), T.id]);
    expect((await item("tr-2")).alone_from).toBeNull();
    await c.env.sql.run("UPDATE users SET erased_at = NULL WHERE tenant_id = ? AND role = 'clerk'", [T.id]);
    expect((await post(x.id, "sign-off", { note: NOTE }, clerk.session)).status).toBe(200);
    expect(closed().at(-1)).not.toHaveProperty("people");
  });

  it("the hash the page makes of the row it shows is the engine's own", async () => {
    const page = runInNewContext(`const NL=false;const hoSha=async(...p)=>{const h=mk();for(const x of p)h.update(x);return h.digest()},hoHex=(b)=>b.toString('hex');${RECON_JS};rxSha`, { mk: () => createHash("sha256") }) as (x: unknown) => Promise<string>;
    const x = { id: "rx_1", ...D };
    expect(await page(x)).toBe(differenceSha256(x));
    expect(differenceSha256({ ...x, outside: "EUR 100.02, PAID" })).not.toBe(differenceSha256(x));
  });
});

describe("the Payments page's card", () => {
  it("has every word in both languages, and only an owner, the CFO or the clerk with their own passkey may act", () => {
    expect(Object.keys(RECON_WORDS.nl).sort()).toEqual(Object.keys(RECON_WORDS.en).sort());
    const may = runInNewContext(`const NL=false;${RECON_JS};rxMay`) as (m: unknown) => boolean;
    expect(may({ kind: "session", role: "clerk" })).toBe(true);
    expect([{ kind: "key", role: "owner" }, { kind: "session", role: "viewer" }, { kind: "session", role: "owner", via: "google" }, { kind: "session", role: "owner", demo: {} }, null].map(may)).toEqual([false, false, false, false, false]);
  });
});
