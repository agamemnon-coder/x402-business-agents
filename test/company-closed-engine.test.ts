// A company that closes, with its real engine (review of 21 Dec 2026): the close first, then the approval keys in the
// engine, whichever way the company closed and whether or not its engine was loaded. test/company-closing.test.ts asks a
// stand-in engine and would stay green if a closed company's engine no longer opened or no longer dropped a key; here the
// engine is cloud/src/engine/node.ts over a ledger that outlives it, as a Durable Object's storage does. The object's own
// alarm on a closed company: test/cloud-engine-reconcile.test.ts. Test money only; nothing reaches the network.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { dropClosedKeys, pendingClosingKeys } from "../cloud/src/closing.js";
import { nodeEngines } from "../cloud/src/engine/node.js";
import { CLOSE_DAYS, runPilotEnds } from "../cloud/src/pilotEnd.js";
import { pilotWindow } from "../cloud/src/pilotWindow.js";
import type { Sql } from "../cloud/src/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { audit } from "../src/audit/log.js";
import { TEST_PLANNED } from "../src/policy/practiceNow.js";
import { closedPayoutWords } from "../src/policy/emergencyStop.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { setSetting } from "../src/world/settings.js";
import { ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

// The sample invoice is due 16 Nov 2026 and the engine runs on the real clock: the date is held a week before it.
const T0 = new Date("2026-11-09T09:00:00Z"), DAY = 86_400_000;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); });
afterAll(() => { vi.useRealTimers(); });

let c: TestCloud, t: TestTenant, phone: FakeAuthenticator, ledgers: Map<string, DB>, opened: string[], n: number;
const at = (ms: number) => { vi.setSystemTime(new Date(ms)); c.clock.now = new Date(ms); return c.clock.now; };
/** An engine per company over its kept ledger; a new one each time it is called, as after a deploy: nothing is loaded. */
const engines = (sql: Sql = c.env.sql) => {
  const make = nodeEngines({ sql, blobs: c.env.blobs, rpId: RP, origin: ORIGIN, now: () => c.clock.now, ledgerFor: (id) => { opened.push(id); if (!ledgers.has(id)) ledgers.set(id, openDb(":memory:")); return ledgers.get(id)!; } });
  const kept = new Map<string, ReturnType<typeof make>>();
  return (id: string) => { if (!kept.has(id)) kept.set(id, make(id)); return kept.get(id)!; };
};
const ledger = () => ledgers.get(t.id)!;
const one = (sql: string) => ledger().prepare(sql).get() as Record<string, unknown>;
const sign = (challenge: string) => phone.sign({ challenge, origin: ORIGIN, rpId: RP, counter: ++n });
const close = () => c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [new Date().toISOString(), t.id]);
const hold = () => c.env.sql.run("INSERT INTO legal_holds (tenant_id, set_at, set_by, reason) VALUES (?, 'x', 'x', 'x')", [t.id]);

/** The owner's approval key enrolled, and the sample invoice's payment signed: it waits in the cancel window a company starts with (10 minutes), nothing paid yet. */
async function signedInWindow() {
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: t.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: t.session });
  const pay = await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: t.session });
  expect(pay.json.proposal, JSON.stringify(pay.json)).toBeDefined();
  const p = pay.json.proposal as { id: string; terms_sha256: string; challenge: string };
  // By itself a sandbox payment goes out at once (src/policy/practiceNow.ts). A second record of that and neither counts, so this one waits.
  audit(ledger(), "system", TEST_PLANNED, p.id, {}, new Date());
  const a = await c.env.engine!(t.id).approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: sign(p.challenge), person: t.owner });
  expect(a).toMatchObject({ status: "approved", cooldown_until: expect.any(String) as string });
  await c.env.engine!(t.id).confirmation({ proposal_id: p.id, delivered: true });
  expect(one("SELECT status FROM proposals WHERE proposal_id = 'P-0001'")).toEqual({ status: "APPROVED" });
  return p;
}
const sent = () => one("SELECT COUNT(*) AS n FROM transfers WHERE transfer_id IS NOT NULL").n;
/** What closing must leave in the engine, however it closed: the key stopped, the signed payment back, the marker gone. */
async function keysGone(p: { id: string }) {
  expect(ledger().prepare("SELECT status FROM passkeys").all()).toEqual([{ status: "REVOKED" }]);
  expect(one(`SELECT status FROM proposals WHERE proposal_id = '${p.id}'`).status).not.toMatch(/APPROVED|EXECUT/);
  expect(await pendingClosingKeys(c.env.sql)).toEqual([]);
  expect(sent()).toBe(0);
}

beforeEach(async () => {
  c = testCloud();
  at(T0.getTime());
  ledgers = new Map(); opened = []; n = 0; phone = new FakeAuthenticator();
  c.env.engine = engines();
  t = await c.tenant("acme", { pilot: true });
});
afterEach(() => c.close());

describe("a closed company's engine that is loaded already", () => {
  it("pays nothing that was signed before the close, also when its cancel window is over; open, the same payment is paid", async () => {
    const p = await signedInWindow();
    at(T0.getTime() + 11 * 60_000);
    await close();
    await expect(c.env.engine!(t.id).retry(p.id)).rejects.toThrow("this company is closed");
    await expect(c.env.engine!(t.id).status()).rejects.toThrow("this company is closed");
    expect(sent()).toBe(0);
    await c.env.sql.run("UPDATE tenants SET closed_at = NULL WHERE id = ?", [t.id]);
    await c.env.engine!(t.id).retry(p.id);
    expect(sent()).toBe(1);
  });

  it("a payment under way while the company closes stops at the rail: nothing is sent, and the ledger says why", async () => {
    // The company closes right after the action was let through: the rail asks again before the create.
    let asked = 0;
    const sql = new Proxy(c.env.sql, { get: (s, k) => k !== "first" ? Reflect.get(s, k).bind(s) as unknown : async (q: string, a?: never) => {
      const row = await s.first(q, a);
      if (/^SELECT name, closed_at FROM tenants/.test(q) && armed && asked++ === 0) await close();
      return row;
    } }) as Sql;
    let armed = false;
    c.env.engine = engines(sql);
    const p = await signedInWindow();
    at(T0.getTime() + 11 * 60_000);
    armed = true;
    const out = await c.env.engine(t.id).retry(p.id);
    expect(asked).toBeGreaterThan(1);
    expect(out.settled?.transfer_status ?? null).not.toBe("PAID");
    expect(sent()).toBe(0);
    expect(one("SELECT payload_json FROM audit_log WHERE event = 'transfer.held_before_create'").payload_json).toContain("this company is closed");
  });
});

describe("a signed payment whose window ended, and the bank's balance cannot be read (joined review, next to finding 14)", () => {
  it("nothing is sent, and the answer says it did not begin, so the alarm asks again; then it is paid, once", async () => {
    const p = await signedInWindow();
    at(T0.getTime() + 11 * 60_000);
    const { FakeAirwallex } = await import("../src/redteam/airwallex.js");
    const away = vi.spyOn(FakeAirwallex.prototype, "balances").mockRejectedValue(new Error("the bank did not answer"));
    try {
      expect(await c.env.engine!(t.id).retry(p.id)).toMatchObject({ status: "retried", not_begun: true, settled: { error: expect.stringContaining("the bank did not answer") as string } });
      expect(away).toHaveBeenCalled();
    } finally { away.mockRestore(); }
    expect(sent()).toBe(0);
    const out = await c.env.engine!(t.id).retry(p.id);
    expect(out).not.toHaveProperty("not_begun");
    expect(sent()).toBe(1);
  });

  it("refused by a check (its invoice is held as a possible copy): on record for a person, not asked again by itself", async () => {
    const p = await signedInWindow();
    at(T0.getTime() + 11 * 60_000);
    const { placeCloneHold } = await import("../src/policy/cloneHold.js");
    placeCloneHold(ledger(), { invoiceId: one(`SELECT id FROM ap_invoices WHERE proposal_id = '${p.id}'`).id as string, otherInvoiceId: "AP-9999", proposalId: p.id }, c.clock.now);
    expect(await c.env.engine!(t.id).retry(p.id)).not.toHaveProperty("not_begun");
    expect(sent()).toBe(0);
  });
});

describe("one read of the company's row that fails, right before a payment is sent (joined review, finding 43)", () => {
  /** The company's row fails `fails` times after `answered` reads: 1 the engine's own, 2 the conversion's at the rail too. */
  async function payWith(fails: number, answered = 1) {
    let armed = false, asked = 0;
    const sql = new Proxy(c.env.sql, { get: (s, k) => k !== "first" ? Reflect.get(s, k).bind(s) as unknown : async (q: string, a?: never) => {
      if (/^SELECT name, closed_at FROM tenants/.test(q) && armed && asked++ >= answered && asked - answered <= fails) throw new Error("D1_ERROR: network connection lost");
      return s.first(q, a);
    } }) as Sql;
    c.env.engine = engines(sql);
    // Most of the test euros are spoken for, so this payment takes a currency exchange first: the first of the two steps at the bank.
    await c.env.engine(t.id).status(); setSetting(ledger(), "treasury", "eur_obligations", "148500.00");
    const p = await signedInWindow();
    at(T0.getTime() + 11 * 60_000);
    armed = true;
    await c.env.engine(t.id).retry(p.id);
    armed = false;
    return p;
  }

  it("read again at once: the signed payment is paid, once", async () => {
    const p = await payWith(1);
    expect(sent()).toBe(1);
    expect(one(`SELECT status FROM proposals WHERE proposal_id = '${p.id}'`)).toEqual({ status: "EXECUTED" });
  });

  it("refused: still not readable before the conversion, nothing is converted, written or sent, and the ledger says why", async () => {
    const p = await payWith(1000);
    expect(sent()).toBe(0);
    expect(one("SELECT COUNT(*) AS n FROM transfers").n).toBe(0);
    expect(JSON.parse(one("SELECT payload_json FROM audit_log WHERE event = 'transfer.held_before_create'").payload_json as string)).toMatchObject({ before: "conversion", reason: expect.stringContaining("could not be read") });
    // Nothing was sent, so it is closed: trying it again pays nothing, and says what to do instead.
    expect(one(`SELECT status FROM proposals WHERE proposal_id = '${p.id}'`)).toEqual({ status: "NEEDS_REAPPROVAL" });
    expect(await c.env.engine!(t.id).retry(p.id)).toMatchObject({ status: "nothing_to_retry", message: expect.stringContaining("file it again and sign again") as string });
    expect(sent()).toBe(0);
  });

  it("refused: not readable any more right before the payout: nothing is sent, and what is said later is true: Purser held it, no bank refused it", async () => {
    await payWith(1000, 2);
    expect(sent()).toBe(0);
    expect(one("SELECT status, failure_type FROM transfers")).toEqual({ status: "CANCELLED", failure_type: "held_by_purser" });
    expect(closedPayoutWords("R-1", "held_by_purser")).toBe("the payout R-1 was held by Purser before it was sent, and closed; nothing is sent again under it, a new proposal is needed");
    expect(closedPayoutWords("R-1", "validation_failed")).toBe("the payout R-1 was refused by Airwallex and closed; nothing is sent again under it, a new proposal is needed");
  });
});

describe("the approval keys in a real engine that is not loaded", () => {
  it("offboarding: the key is revoked, the signed unpaid payment goes back, the marker is gone", async () => {
    const p = await signedInWindow();
    c.env.engine = engines();
    const x = await c.req("POST", "/v1/export/staged", { key: t.key });
    await c.fetch(x.json.manifest_url as string);
    const r = await c.req("POST", "/v1/offboarding", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { confirm: "acme", export_id: x.json.id } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ approval_keys: "removed" });
    await keysGone(p);
  });

  it("an ended pilot: the same", async () => {
    await pilotWindow(c.env.sql, t.id, c.clock.now);
    await c.env.sql.run("UPDATE users SET email = 'owner@acme.example' WHERE tenant_id = ?", [t.id]);
    const p = await signedInWindow();
    const run = (days: number) => runPilotEnds({ sql: c.env.sql, origin: ORIGIN, retryDelayMs: 0, engine: engines(), alerts: { email: { name: "fake", send: async () => ({ ok: true, status: 200, retryable: false }) } } }, at(T0.getTime() + days * DAY));
    await run(31);
    expect(await run(31 + CLOSE_DAYS)).toMatchObject({ closed: 1 });
    await keysGone(p);
  });

  it("POST /v1/close: the same, now and not only when the data is purged", async () => {
    const p = await signedInWindow();
    c.env.engine = engines();
    const r = await c.req("POST", "/v1/close", { key: await signIn(c, "acme", t.ownerPasskey), body: {} });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ approval_keys: "removed" });
    await keysGone(p);
  });

  it("under a legal hold the engine is never asked, not even opened; released, the keys go", async () => {
    const p = await signedInWindow();
    await close();
    await c.env.sql.run("INSERT INTO closing_keys (tenant_id, since) VALUES (?, 'x')", [t.id]);
    await hold();
    opened = [];
    const engine = engines();
    expect(await dropClosedKeys({ sql: c.env.sql, engine }, c.clock.now)).toEqual({ tried: 0, done: 0 });
    expect(opened).toEqual([]);
    expect(ledger().prepare("SELECT status FROM passkeys").all()).toEqual([{ status: "ACTIVE" }]);
    await c.env.sql.run("DELETE FROM legal_holds");
    expect(await dropClosedKeys({ sql: c.env.sql, engine }, c.clock.now)).toEqual({ tried: 1, done: 1 });
    await keysGone(p);
  });
});
