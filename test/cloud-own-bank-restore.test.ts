// Never pay twice when a company's ledger comes back from an earlier copy, with the company's own bank as the route
// (22 Dec 2026, money-path review). A payment under a bill's request id is stopped by the ledger that remembers it; a
// restored ledger forgot it, and the file route calls no bank that would refuse the repeat. Both ways round:
//   (a) paid through Airwallex, the ledger restored, then planned from the own bank: Airwallex is asked by the bill's
//       request ids before the plan and again before the file (src/payouts/outside.ts); a hit or no answer: no plan, no file.
//   (b) a file made, the ledger restored: its request id is kept outside the ledger, in D1 (cloud/src/engine/filedPayouts.ts),
//       written before the file is made and asked by both routes; a hit or no answer: no plan, no file, no payment.
// "Airwallex" is the in-memory stand-in behind ids of Airwallex's shape: nothing reaches the network, test money only.
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { FILED_TABLE, filedRegister } from "../cloud/src/engine/filedPayouts.js";
import { nodeEngines } from "../cloud/src/engine/node.js";
import { sqliteSql } from "../cloud/src/node.js";
import type { Sql } from "../cloud/src/store.js";
import { FakePayeeNames } from "../src/airwallex/payeeName.js";
import type { Rails3 } from "../src/airwallex/routedRail.js";
import type { DocStore } from "../src/ap/docStore.js";
import type { DB } from "../src/db/open.js";
import { recordBlocked } from "../src/policy/blocked.js";
import { AirwallexAmbiguous } from "../src/airwallex/client.js";
import { syncPayments } from "../src/ap/pay.js";
import { reconcileOpenPayouts } from "../src/payouts/reconcileOpen.js";
import { laterAttemptIds } from "../src/payouts/requestId.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, setOwnAccount, TEST_CLOUD_DEFAULTS, testCloud, boundProof, type TestCloud, type TestTenant } from "./support/cloud.js";
import { bankDay, fill } from "./support/bankFileLedger.js";
import { bankFileIds } from "../src/payouts/bankFile.js";
import { SENT_WORDS } from "../src/payouts/outside.js";

const OWN = { name: "Northwind Outdoor B.V.", iban: "BE68539007547034", bic: "GKCCBEBB" };

/** The stand-in with ids of Airwallex's shape; `down`: it answers nothing. */
function asAirwallex(fake: FakeAirwallex, state: { down: boolean; asked: string[] }): Rails3 {
  const map = (re: RegExp, to: string) => { const f = (v: unknown): unknown => typeof v === "string" ? v.replace(re, to) : Array.isArray(v) ? v.map(f) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, f(x)])) : v; return f; };
  const out = map(/^([a-z]+)_(\d+)$/, "awx-$1-$2"), back = map(/^awx-([a-z]+)-(\d+)$/, "$1_$2");
  return new Proxy(fake, { get: (t, k) => {
    const f = (t as unknown as Record<string | symbol, unknown>)[k];
    if (typeof f !== "function") return f;
    return async (...a: unknown[]) => {
      if (k === "findTransferByRequestIdStrict") state.asked.push(String(a[0]));
      if (state.down) throw new Error("no answer");
      return out(await (f as (...x: unknown[]) => Promise<unknown>).apply(t, a.map(back)));
    };
  } }) as unknown as Rails3;
}

interface Proposal { id: string; kind: string; status: string; terms_sha256: string; challenge: string }
interface World { c: TestCloud; t: TestTenant; db: () => DB; awx: FakeAirwallex; awxState: { down: boolean; asked: string[] }; d1: { silent: boolean }; phone: FakeAuthenticator; restore(copy: Buffer): void }
let open: TestCloud | null = null, counter = 0;
afterEach(() => { open?.close(); open = null; });

/** A company with its engine on both banks, its own bank account set and its approval key made. */
async function world(): Promise<World> {
  const c = testCloud({ tryIt: {} });
  open = c;
  const awx = new FakeAirwallex(), awxState = { down: false, asked: [] as string[] }, d1 = { silent: false };
  // The register's D1, which can go silent; everything else of the cloud keeps its database.
  const real = c.env.sql;
  const say = <T>(q: string, f: () => Promise<T>): Promise<T> => (d1.silent && /filed_payouts/.test(q) ? Promise.reject(new Error("D1 timed out")) : f());
  const sql: Sql = { ...real, run: (q, p) => say(q, () => real.run(q, p)), first: (q, p) => say(q, () => real.first(q, p)), all: (q, p) => say(q, () => real.all(q, p)), exec: (q) => say(q, () => real.exec(q)), batch: (s) => say(s.map((x) => x.sql).join(), () => real.batch(s)) };
  const ledgers = new Map<string, DB>();
  let copy: DB | null = null;
  // The documents outlive a restore here, as the ledger's copy names them.
  const kept = new Map<string, Buffer>();
  const docs: DocStore = { put: (sha, b) => { kept.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => kept.get(p)! };
  const engines = () => nodeEngines({ sql, blobs: c.env.blobs, rpId: RP, origin: ORIGIN, now: () => c.clock.now, companyDefaults: TEST_CLOUD_DEFAULTS,
    awxStandIn: { rail: asAirwallex(awx, awxState), payees: Object.assign(new FakePayeeNames(), { confirmAll: true }) },
    onLedger: (id, l) => { ledgers.set(id, l); }, ledgerFor: () => copy, docsFor: () => docs });
  c.env.engine = engines();
  await real.exec("CREATE TABLE IF NOT EXISTS try_switches (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT)");
  for (const [k, v] of [["awx_act", "on"], ["awx_act_company_cents_day", "2000000"], ["awx_act_global_cents_day", "20000000"]] as const) await real.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, '')", [k, v]);
  const t = await c.tenant("northwind");
  const phone = new FakeAuthenticator("platform");
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: t.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  const w: World = { c, t, db: () => ledgers.get(t.id)!, awx, awxState, d1, phone,
    restore: (b) => { copy = new Database(b) as unknown as DB; c.env.engine = engines(); } };
  await setAccount(w);
  return w;
}
const setAccount = async (w: World) => { const r = await setOwnAccount(w.c, w.t, OWN); expect(r.status, JSON.stringify(r.json)).toBe(200); };
const snapshot = (w: World) => (w.db() as unknown as { serialize(): Buffer }).serialize();
const pay = (w: World, id: string, own = true) => w.c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: w.t.session, ...(own ? { body: { from: "own_bank" } } : {}) });
const sign = (w: World, p: Proposal) => w.c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: w.t.session, body: { terms_sha256: p.terms_sha256, credential: w.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
const files = (w: World) => (w.db().prepare("SELECT COUNT(*) AS n FROM bank_files").get() as { n: number }).n;
const ridOf = (w: World, p: Proposal) => (w.db().prepare("SELECT json_extract(terms_json, '$.transfer_request_id') AS r FROM proposals WHERE proposal_id = ?").get(p.id) as { r: string }).r;

/** A bill of a supplier on file at the stand-in bank. */
const plainBill = async (w: World) => ((await w.c.req("POST", "/v1/engine/samples/clean", { key: w.t.session })).json.invoice as { id: string }).id;
/** A bill of a supplier added at Airwallex, with the owner's passkey. */
async function airwallexBill(w: World): Promise<string> {
  const id = ((await w.c.req("POST", "/v1/engine/samples/unknown", { key: w.t.session })).json.invoice as { id: string }).id;
  const added = await w.c.req("POST", `/v1/engine/invoices/${id}/supplier`, { key: w.t.session, body: { how: "Called their finance desk on the number in our contract file", street: "Havenweg 1", city: "Vlissingen", postcode: "4381 AA" } });
  expect(added.status, JSON.stringify(added.json)).toBeLessThan(300);
  expect((await sign(w, added.json.proposal as Proposal)).status).toBe(200);
  expect(w.awx.payoutBeneficiaries).toHaveLength(1);
  return id;
}

const FILED = /^a file for this bill was already made for your own bank, and this company's records don't hold it/;
const UNREAD = /^Purser could not check whether this bill was already paid, or put in a file/;
const refused = async (w: World, id: string, own: boolean, why: RegExp) => {
  const r = await pay(w, id, own);
  expect(r.status, JSON.stringify(r.json)).toBe(409);
  expect(r.json.error).toMatch(why);
  expect(w.db().prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind IN ('bank_file_payment', 'invoice_payment', 'supplier_payment') AND status NOT IN ('EXPIRED', 'REJECTED', 'EXECUTED')").get()).toEqual({ n: 0 });
};
const planned = async (w: World, id: string, own = true): Promise<Proposal> => {
  const r = await pay(w, id, own);
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.proposal as Proposal;
};
const register = (w: World) => w.c.env.sql.all<{ tenant_id: string; request_id: string; bill_id: string; terms_sha256: string; filed_at: string; made_at: string | null }>("SELECT * FROM filed_payouts");
const statusOf = (w: World, p: Proposal) => (w.db().prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.id) as { status: string }).status;

describe("paid through Airwallex, then the ledger restored", () => {
  it("the own bank does not plan it again: Airwallex holds the bill's request id, and this ledger does not", async () => {
    const w = await world(), id = await airwallexBill(w);
    const before = snapshot(w);
    await sign(w, await planned(w, id, false));
    expect(w.awx.transfers).toHaveLength(1);
    w.restore(before);
    // Purser's own record of what went to Airwallex says so first; without it, Airwallex itself does.
    await refused(w, id, true, /^this bill was already sent to Airwallex, and this company's records don't hold it/);
    await w.c.env.sql.run("DELETE FROM awx_act_spend", []);
    await refused(w, id, true, /^Airwallex already holds a payment of this bill \(PAID\), and this company's records don't hold it/);
    expect(files(w)).toBe(0);
    expect(w.awx.transfers).toHaveLength(1);
  }, 60_000);

  it("a later attempt of the bill at Airwallex stops it as well, before the plan and before the file", async () => {
    const w = await world(), id = await airwallexBill(w);
    const p = await planned(w, id), rid = ridOf(w, p), later = laterAttemptIds(rid);
    expect(w.awxState.asked).toEqual(expect.arrayContaining([rid, ...later]));
    // Planned while Airwallex held nothing; by the time it is signed it holds the bill's next attempt.
    const t = JSON.parse((w.db().prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(p.id) as { terms_json: string }).terms_json) as { amount: string };
    await w.awx.createPayoutTransfer({ requestId: later[0]!, beneficiaryId: w.awx.payoutBeneficiaries[0]!.id, amountCents: Math.round(Number(t.amount) * 100), currency: "EUR", sourceCurrency: "EUR", method: "LOCAL", clearing: "SEPA", reference: "R", reason: "goods_purchased", approvalSha256: "a".repeat(64) } as never);
    const r = await sign(w, p);
    expect(JSON.stringify(r.json)).toMatch(/Airwallex already holds a payment of this bill/);
    expect(files(w)).toBe(0);
    expect(await register(w)).toEqual([]);
    expect(statusOf(w, p)).toBe("APPROVED"); // the approval stays, blocked; nothing was made
    // And its page says another payment exists: no second try, and never "pay the invoice again" (src/policy/blocked.ts).
    expect((await w.c.req("GET", `/v1/engine/proposals/${p.id}`, { key: w.t.session })).json.proposal).toMatchObject({ again: { state: "dead", by: "person", check: "paid_before_restore" } });
  }, 60_000);

  it("Airwallex silent or switched off: no plan, and no file for one already signed; a supplier it does not hold is not affected", async () => {
    const w = await world(), id = await airwallexBill(w);
    const p = await planned(w, id);
    w.awxState.down = true;
    expect(JSON.stringify((await sign(w, p)).json)).toMatch(/Airwallex could not be asked whether it already holds a payment of this bill/);
    expect(files(w)).toBe(0);
    // Answered again, the same approval makes its one file.
    w.awxState.down = false;
    expect((await w.c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: w.t.session })).status).toBe(200);
    expect(files(w)).toBe(1);
    w.awxState.down = true;
    const asked = w.awxState.asked.length;
    await planned(w, await plainBill(w));
    expect(w.awxState.asked.length).toBe(asked);
  }, 60_000);

  it("Airwallex silent when it is planned: refused in plain words, nothing proposed", async () => {
    const w = await world(), id = await airwallexBill(w);
    w.awxState.down = true;
    await refused(w, id, true, /^Airwallex could not be asked whether it already holds a payment of this bill/);
    w.awxState.down = false;
    await w.c.env.sql.run("UPDATE try_switches SET value = 'off' WHERE key = 'awx_act'", []);
    await refused(w, id, true, /^Airwallex could not be asked whether it already holds a payment of this bill/);
  }, 60_000);

  it("a payout this ledger closed that Airwallex holds after all stops the own bank too", async () => {
    const w = await world(), id = await airwallexBill(w);
    const usual = await planned(w, id, false), rid = ridOf(w, usual);
    await sign(w, usual);
    // The ledger closed the payout as never sent, and forgot the id of the transfer Airwallex made.
    w.db().prepare("UPDATE transfers SET status = 'CANCELLED', transfer_id = NULL WHERE request_id = ?").run(rid);
    w.db().prepare("UPDATE proposals SET status = 'FAILED' WHERE proposal_id = ?").run(usual.id);
    w.db().prepare("UPDATE ap_invoices SET status = 'ready', proposal_id = NULL WHERE id = ?").run(id);
    const r = await pay(w, id);
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/Airwallex holds transfer .* under the payout .* that the ledger closed/);
    expect(files(w)).toBe(0);
  }, 60_000);
});

describe("a file made for the own bank, then the ledger restored", () => {
  it("no second file and no payment on the usual route: the request id is kept outside the ledger, with no account number", async () => {
    const w = await world(), id = await plainBill(w);
    const before = snapshot(w);
    const p = await planned(w, id), rid = ridOf(w, p);
    await sign(w, p);
    expect(files(w)).toBe(1);
    const kept = await register(w);
    expect(kept).toEqual([{ tenant_id: w.t.id, request_id: rid, bill_id: id, terms_sha256: p.terms_sha256, filed_at: expect.any(String) as string, made_at: expect.any(String) as string }]);
    expect(JSON.stringify(kept)).not.toMatch(/BE68|539007547034|[A-Z]{2}\d{2}[A-Z]{4}\d{6,}/);
    w.restore(before);
    await refused(w, id, true, FILED);
    await refused(w, id, false, FILED);
    expect(files(w)).toBe(0);
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM transfers WHERE request_id = ?").get(rid)).toEqual({ n: 0 });
  }, 60_000);

  it("restored to where the same payment was signed and waited: its approval makes no second file", async () => {
    const w = await world(), id = await plainBill(w);
    const p = await planned(w, id);
    const before = snapshot(w);
    await sign(w, p);
    expect(files(w)).toBe(1);
    w.restore(before);
    expect(JSON.stringify((await sign(w, p)).json)).toMatch(/a file for this bill was already made for your own bank/);
    expect(files(w)).toBe(0);
  }, 60_000);

  it("restored to where a payment on the usual route was signed for: it is not paid, at either bank", async () => {
    for (const which of ["plain", "airwallex"] as const) {
      const w = await world(), id = await (which === "plain" ? plainBill(w) : airwallexBill(w));
      const start = snapshot(w);
      const usual = await planned(w, id, false);
      const before = snapshot(w);
      w.restore(start);
      await sign(w, await planned(w, id));
      expect(files(w)).toBe(1);
      w.restore(before);
      const r = await sign(w, usual);
      expect(JSON.stringify(r.json)).toMatch(/a file for this bill was already made for your own bank/);
      expect(w.db().prepare("SELECT COUNT(*) AS n FROM transfers WHERE request_id = ?").get(ridOf(w, usual))).toEqual({ n: 0 });
      expect(w.awx.transfers).toHaveLength(0);
      open?.close(); open = null;
    }
  }, 60_000);

  it("a batch that holds such a bill pays the others and refuses that one", async () => {
    const w = await world(), id = await plainBill(w);
    const other = await plainBill(w);
    const b = await w.c.req("POST", "/v1/engine/batch", { key: w.t.session, body: { invoice_ids: [id, other] } });
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    const [first, second] = (b.json.planned as { proposal_id: string }[]).map((l) => ({ id: l.proposal_id }) as Proposal);
    // A file made under the first bill's id before this ledger's copy, as the register keeps it.
    const at = w.c.clock.now, reg = filedRegister(w.c.env.sql, w.t.id);
    await reg.keep({ requestId: ridOf(w, first!), termsSha256: "a".repeat(64), billId: id, at });
    const r = await sign(w, b.json.proposal as Proposal);
    expect(JSON.stringify(r.json)).toMatch(/1 of 2 lines not paid: .*a file for this bill was already made for your own bank/);
    const rows = (p: Proposal) => w.db().prepare("SELECT status FROM transfers WHERE request_id = ?").all(ridOf(w, p));
    expect(rows(first!)).toEqual([]);
    expect(rows(second!)).toEqual([{ status: "PAID" }]);
  }, 60_000);

  it("D1 silent: nothing is planned on either route, and nothing signed is filed or paid until it answers", async () => {
    const w = await world(), own = await plainBill(w), usual = await plainBill(w), idle = await plainBill(w);
    const p = await planned(w, own), q = await planned(w, usual, false);
    w.d1.silent = true;
    for (const x of [p, q]) {
      expect(JSON.stringify((await sign(w, x)).json)).toMatch(/Purser could not check whether this bill was already paid/);
      expect(statusOf(w, x)).toBe("APPROVED");
    }
    for (const route of [true, false]) { const r = await pay(w, idle, route); expect(r.status).toBe(409); expect(r.json.error).toMatch(UNREAD); }
    expect(files(w)).toBe(0);
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM transfers WHERE request_id IN (?, ?)").get(ridOf(w, p), ridOf(w, q))).toEqual({ n: 0 });
    w.d1.silent = false;
    expect((await w.c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: w.t.session })).status).toBe(200);
    expect(files(w)).toBe(1);
  }, 60_000);

  describe("a look-up that gives no answer is not another payment (payment_unchecked)", () => {
    const shownOf = async (w: World, p: Proposal) => (await w.c.req("GET", `/v1/engine/proposals/${p.id}`, { key: w.t.session })).json.proposal as { status: string; again?: { state: string; check?: string }; blocked?: { check: string } };
    const retry = (w: World, p: Proposal) => w.c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: w.t.session });
    const rows = (w: World, p: Proposal) => w.db().prepare("SELECT status FROM transfers WHERE request_id = ?").all(ridOf(w, p));
    /** One of each: the usual route at the stand-in bank and at Airwallex, and the own bank with D1 or Airwallex silent. */
    const CASES = [["usual", "plain", "d1"], ["usual", "airwallex", "d1"], ["own", "plain", "d1"], ["own", "airwallex", "awx"]] as const;
    const signedUnread = async ([route, bill, silent]: readonly [string, string, string]) => {
      const w = await world(), id = await (bill === "plain" ? plainBill(w) : airwallexBill(w)), p = await planned(w, id, route === "own");
      const quiet = (on: boolean) => { if (silent === "d1") w.d1.silent = on; else w.awxState.down = on; };
      quiet(true);
      await sign(w, p);
      const nothing = () => { expect(files(w)).toBe(0); expect(rows(w, p)).toEqual([]); expect(w.awx.transfers).toHaveLength(0); };
      return { w, id, p, quiet, nothing, own: route === "own" };
    };
    const stopped = async (s: Awaited<ReturnType<typeof signedUnread>>) => {
      const x = await shownOf(s.w, s.p);
      expect(x).toMatchObject({ status: "APPROVED", blocked: { check: "payment_unchecked" } });
      // The own bank's file has its own card, with the same Try again (cloud/src/consoleHeld.ts); it is never called dead.
      if (s.own) expect(x.again).toBeUndefined(); else expect(x.again).toMatchObject({ state: "stopped", check: "payment_unchecked" });
    };

    it.each(CASES)("%s route, %s bill, %s silent: stopped, and a retry while it is still silent sends nothing", async (...k) => {
      const s = await signedUnread(k);
      s.nothing(); await stopped(s);
      await retry(s.w, s.p);
      s.nothing(); await stopped(s);
    }, 60_000);

    it.each(CASES)("%s route, %s bill, %s silent: a retry that then finds another payment is dead, nothing sent, also when the look-up goes silent again", async (...k) => {
      const s = await signedUnread(k);
      s.quiet(false);
      await filedRegister(s.w.c.env.sql, s.w.t.id).keep({ requestId: ridOf(s.w, s.p), termsSha256: "a".repeat(64), billId: s.id, at: s.w.c.clock.now });
      await retry(s.w, s.p);
      s.nothing();
      expect((await shownOf(s.w, s.p)).again).toMatchObject({ state: "dead", check: "filed_at_own_bank" });
      s.w.d1.silent = true;
      await retry(s.w, s.p);
      s.nothing();
      expect((await shownOf(s.w, s.p)).again).toMatchObject({ state: "dead", check: "filed_at_own_bank" });
    }, 60_000);

    const stop = (w: World, on: boolean) => w.db().prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('freeze', ?, ?)").run(on ? "on" : "", new Date().toISOString());
    it.each(CASES)("%s route, %s bill, %s silent: a file that was never made after all is over once a look-up says so; no answer later does not bring it back, and it is paid once", async (...k) => {
      const s = await signedUnread(k);
      s.quiet(false);
      await filedRegister(s.w.c.env.sql, s.w.t.id).keep({ requestId: ridOf(s.w, s.p), termsSha256: "a".repeat(64), billId: s.id, at: s.w.c.clock.now });
      await retry(s.w, s.p);
      expect((await shownOf(s.w, s.p)).blocked).toMatchObject({ check: "filed_at_own_bank" });
      // Its note is dropped; the next run looks, finds nothing, and stops on something that passes (the emergency stop).
      await s.w.c.env.sql.run("DELETE FROM filed_payouts");
      stop(s.w, true);
      await retry(s.w, s.p);
      expect((await shownOf(s.w, s.p)).blocked).toMatchObject({ check: "policy_hold" });
      s.quiet(true);
      await retry(s.w, s.p);
      s.nothing(); await stopped(s);
      s.quiet(false); stop(s.w, false);
      expect((await retry(s.w, s.p)).status).toBe(200);
      expect(statusOf(s.w, s.p)).toBe("EXECUTED");
      expect(rows(s.w, s.p)).toHaveLength(1);
    }, 60_000);

    it.each([["plain", "d1", false, "Airwallex already holds a payment of this bill"], ["airwallex", "awx", true, "Airwallex already holds a payment of this bill"], ["plain", "d1", true, SENT_WORDS]] as const)("own bank, %s bill, %s silent: over %s: a payment found at Airwallex only when Airwallex was asked again, one in Purser's own record when that is empty (%s)", async (bill, silent, over, words) => {
      const s = await signedUnread(["own", bill, silent]);
      s.quiet(false);
      recordBlocked(s.w.db(), s.p.id, words, new Date(), "paid_before_restore");
      stop(s.w, true);
      await retry(s.w, s.p);
      expect((await shownOf(s.w, s.p)).blocked).toMatchObject({ check: "policy_hold" });
      s.quiet(true);
      await retry(s.w, s.p);
      s.nothing();
      expect((await shownOf(s.w, s.p)).blocked).toMatchObject({ check: over ? "payment_unchecked" : "paid_before_restore" });
    }, 60_000);

    it.each(CASES)("%s route, %s bill, %s silent: a retry that finds nothing pays once", async (...k) => {
      const s = await signedUnread(k);
      s.quiet(false);
      expect((await retry(s.w, s.p)).status).toBe(200);
      const once = () => {
        expect(statusOf(s.w, s.p)).toBe("EXECUTED");
        expect(files(s.w)).toBe(s.own ? 1 : 0);
        expect(rows(s.w, s.p)).toHaveLength(1);
        expect(s.w.awx.transfers).toHaveLength(k[0] === "usual" && k[1] === "airwallex" ? 1 : 0);
      };
      once();
      await retry(s.w, s.p);
      once();
    }, 60_000);
  });

  it("D1 silent when the file is fetched: no byte leaves Purser until the register says it was made", async () => {
    const w = await world(), p = await planned(w, await plainBill(w));
    expect((await sign(w, p)).status).toBe(200);
    // As after a crash between the file and its mark: the row is there, not yet marked as made.
    await w.c.env.sql.run("UPDATE filed_payouts SET made_at = NULL");
    const fetchIt = () => w.c.req("GET", `/v1/engine/proposals/${p.id}/bank-file`, { key: w.t.session });
    const taken = () => (w.db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'bank_file.downloaded'").get() as { n: number }).n;
    w.d1.silent = true;
    const no = await fetchIt();
    expect(no.status).toBe(409);
    expect(no.json).toMatchObject({ error: "Purser could not note that this file was made, so it is not handed out yet: try again in a few minutes" });
    expect(JSON.stringify(no.json)).not.toContain("IBAN");
    expect(taken()).toBe(0);
    w.d1.silent = false;
    expect((await fetchIt()).status).toBe(200);
    expect((await register(w))[0]!.made_at).not.toBeNull();
    expect(taken()).toBe(1);
  }, 60_000);
});

describe("a file this ledger holds", () => {
  it("makes the Airwallex executor refuse a signed payment of the same bill, with the ledger alone to say so", async () => {
    for (const which of ["plain", "airwallex"] as const) {
      const w = await world(), id = await (which === "plain" ? plainBill(w) : airwallexBill(w));
      const set = (p: Proposal, status: string) => w.db().prepare("UPDATE proposals SET status = ? WHERE proposal_id = ?").run(status, p.id);
      // Two payments of one bill side by side, which no route plans: the usual one set aside while the file is made.
      const usual = await planned(w, id, false);
      set(usual, "EXPIRED");
      w.db().prepare("UPDATE ap_invoices SET status = 'ready', proposal_id = NULL WHERE id = ?").run(id);
      await sign(w, await planned(w, id));
      expect(files(w)).toBe(1);
      set(usual, "PENDING_APPROVAL");
      // Nothing kept outside the ledger: the guard under test is the executor's own.
      await w.c.env.sql.run("DELETE FROM filed_payouts", []);
      const sent = w.awx.transfers.length, r = await sign(w, usual);
      expect(statusOf(w, usual), JSON.stringify(r.json)).not.toBe("EXECUTED");
      expect(JSON.stringify(r.json)).toMatch(/already has a payout|FILED/);
      expect(w.awx.transfers).toHaveLength(sent);
      expect(w.db().prepare("SELECT status, method, transfer_id FROM transfers WHERE request_id = ?").get(ridOf(w, usual))).toEqual({ status: "FILED", method: "BANK_FILE", transfer_id: null });
      open?.close(); open = null;
    }
  }, 60_000);
});

describe("a payment closed as never sent, that Airwallex lists after all", () => {
  it.each(["lists it", "does not answer"])("before the owner signs a file for the same bill, Airwallex %s: no file is made", async (then) => {
    const w = await world(), id = await airwallexBill(w), first = await planned(w, id, false), rid = ridOf(w, first);
    // Made at Airwallex, its answer lost, and its list lags behind.
    const bank = w.awx as unknown as Record<string, (a: unknown) => Promise<unknown>>;
    const create = bank.createPayoutTransfer!.bind(w.awx), look = bank.findTransferByRequestIdStrict!.bind(w.awx);
    bank.createPayoutTransfer = async (a) => { await create(a); throw new AirwallexAmbiguous("/transfers/create", new Error("socket hang up")); };
    bank.findTransferByRequestIdStrict = async () => undefined;
    await sign(w, first);
    expect(w.awx.transfers).toHaveLength(1);
    const nothing = { findTransferByRequestIdStrict: async () => undefined, getTransfer: async () => { throw new Error("not asked"); } };
    for (const hours of [2, 4]) await reconcileOpenPayouts(w.db(), nothing as never, new Date(Date.now() + hours * 3_600_000), () => true);
    expect(w.db().prepare("SELECT status, failure_type FROM transfers WHERE request_id = ?").get(rid)).toEqual({ status: "CANCELLED", failure_type: "closed_unsent" });
    await syncPayments(w.db(), { now: () => new Date(Date.now() + 4 * 3_600_000) });
    const p = await planned(w, id);
    if (then === "lists it") bank.findTransferByRequestIdStrict = look;
    else bank.findTransferByRequestIdStrict = async (rq) => { if (rq === rid) throw new Error("503"); return undefined; };
    const r = await sign(w, p);
    expect(JSON.stringify(r.json)).toMatch(then === "lists it" ? /Airwallex holds an earlier payment of this bill after all/ : /Airwallex could not be asked/);
    expect([files(w), w.awx.transfers.length, (await register(w)).length]).toEqual([0, 1, 0]);
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.found_after_close'").get()).toEqual({ n: then === "lists it" ? 1 : 0 });
  }, 60_000);
});

describe("the register itself (cloud/src/engine/filedPayouts.ts)", () => {
  const f = (terms: string) => ({ requestId: "r-1", termsSha256: terms.repeat(64), billId: "AP-0001", at: new Date("2026-12-22T10:00:00Z") });
  it("one payment may finish its own unfinished file; other terms, and any file already made, are refused", async () => {
    const sql = sqliteSql(":memory:"), r = filedRegister(sql, "t_a");
    expect(await r.keep(f("a"))).toBe(true);
    expect(await r.keep(f("a"))).toBe(false); // the same payment after a crash
    await expect(r.keep(f("b"))).rejects.toThrow(/already made for your own bank under other terms/);
    await expect(r.made(f("b"))).rejects.toThrow(/under other terms/);
    await r.made(f("a"));
    await expect(r.keep(f("a"))).rejects.toThrow(/nothing is filed again/);
    await r.drop(f("a")); // a file that was made is never forgotten
    expect(await r.filed(["r-1"])).toHaveLength(1);
  });

  it("names the company in every statement: another company's same id is not theirs", async () => {
    const sql = sqliteSql(":memory:"), a = filedRegister(sql, "t_a"), b = filedRegister(sql, "t_b");
    await a.keep(f("a"));
    expect(await b.filed(["r-1"])).toEqual([]);
    await b.drop(f("a"));
    expect(await a.filed(["r-1"])).toHaveLength(1);
    await b.keep(f("b"));
    expect((await a.filed(["r-1"]))[0]!.terms_sha256).toBe("a".repeat(64));
    expect(await a.sentToAirwallex(["r-1"])).toEqual([]);
    await sql.run("INSERT INTO awx_act_spend (key, tenant, day, kind, currency, cents, at) VALUES ('t_b:r-1', 't_b', '2026-12-22', 'transfer', 'EUR', 1, '')", []);
    expect(await a.sentToAirwallex(["r-1"])).toEqual([]);
    expect(await b.sentToAirwallex(["r-1"])).toEqual(["r-1"]);
  });

  it("the migration is the table the code makes, and holds no account number or amount", () => {
    const made = readFileSync(new URL("../cloud/migrations/0047_filed_payouts.sql", import.meta.url), "utf8");
    expect(made).toContain(FILED_TABLE);
    expect(FILED_TABLE).not.toMatch(/iban|amount|vendor|name/i);
  });
});

// 24 Dec 2026 (src/payouts/thrownAway.ts): the first file was thrown away, the bill goes through Airwallex, and the bank's
// statement names the first file after the CFO signed, while Airwallex is asked for the last time before the create.
/** The bill's first file thrown away by the owner; `named` puts the statement's line of it in. */
async function thrownFirst(w: World, id: string): Promise<{ named(): Promise<void> }> {
  const REASON = "It was never uploaded to our bank";
  const p = (await pay(w, id)).json.proposal as Proposal;
  expect((await sign(w, p)).status).toBe(200);
  const f = w.db().prepare("SELECT terms_sha256, request_id, xml_sha256 FROM bank_files WHERE proposal_id = ?").get(p.id) as { terms_sha256: string; request_id: string; xml_sha256: string };
  const t = JSON.parse((w.db().prepare("SELECT terms_json AS j FROM proposals WHERE proposal_id = ?").get(p.id) as { j: string }).j) as { invoice_no: string; amount: string };
  const { iban } = JSON.parse((w.db().prepare("SELECT extracted_json AS j FROM invoices WHERE invoice_no = ?").get(t.invoice_no) as { j: string }).j) as { iban: string };
  const line = fill(readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8"), { E2E: bankFileIds(f.terms_sha256, f.request_id).endToEndId, ACCOUNT: OWN.iban, AMOUNT: t.amount, CREDITOR_IBAN: iban, DAY: bankDay() });
  const proof = await boundProof(w.c, w.t.session, w.t.ownerPasskey, { action: "throw_file", target: p.id, other: f.xml_sha256, text: REASON });
  expect((await w.c.req("POST", `/v1/engine/proposals/${p.id}/file-thrown-away`, { key: w.t.session, body: { xml_sha256: f.xml_sha256, reason: REASON, ...proof } })).status).toBe(200);
  return { named: async () => { expect((await w.c.fetch(`${ORIGIN}/v1/engine/bank-statements`, { method: "POST", headers: { authorization: `Bearer ${w.t.session}`, "content-type": "application/xml", origin: ORIGIN }, body: line })).status).toBe(200); } };
}

it("a thrown-away file that the statement names during Airwallex's last look-up: nothing is sent", async () => {
  const w = await world(), id = await airwallexBill(w);
  const first = await thrownFirst(w, id);
  const q = (await pay(w, id, false)).json.proposal as Proposal;
  let named = false;
  const real = w.awx.findTransferByRequestIdStrict.bind(w.awx);
  w.awx.findTransferByRequestIdStrict = async (r: string) => {
    if (!named && (w.db().prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(q.id) as { status: string }).status === "EXECUTING") {
      named = true;
      await first.named();
    }
    return real(r);
  };
  await sign(w, q);
  expect(named).toBe(true);
  expect(w.awx.transfers).toEqual([]);
}, 60_000);

it("an answer that was lost, then a line that names the first file: try again finds this payment's own transfer and sends no second", async () => {
  const w = await world(), id = await airwallexBill(w), first = await thrownFirst(w, id);
  const q = (await pay(w, id, false)).json.proposal as Proposal, make = w.awx.createPayoutTransfer.bind(w.awx), find = w.awx.findTransferByRequestIdStrict.bind(w.awx);
  // Made at the bank; neither the answer nor the look-up after it arrives.
  w.awx.createPayoutTransfer = async (t) => { await make(t); w.awx.findTransferByRequestIdStrict = async () => undefined; throw new AirwallexAmbiguous("transfer", "no answer"); };
  await sign(w, q);
  expect(w.awx.transfers).toHaveLength(1);
  expect(w.db().prepare("SELECT status FROM transfers WHERE request_id = ?").get(ridOf(w, q))).toEqual({ status: "SUBMITTING" });
  w.awx.findTransferByRequestIdStrict = find;
  await first.named();
  const r = await w.c.req("POST", `/v1/engine/proposals/${q.id}/retry`, { key: w.t.session });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  expect(w.awx.transfers).toHaveLength(1);
  expect(w.db().prepare("SELECT transfer_id IS NOT NULL AS adopted FROM transfers WHERE request_id = ?").get(ridOf(w, q))).toEqual({ adopted: 1 });
}, 60_000);

it("refused: the same, but nothing reached the bank: try again sends nothing once the first file turned up", async () => {
  const w = await world(), id = await airwallexBill(w), first = await thrownFirst(w, id);
  const q = (await pay(w, id, false)).json.proposal as Proposal;
  let asked = 0;
  w.awx.createPayoutTransfer = async () => { asked++; throw new AirwallexAmbiguous("transfer", "no answer"); };
  await sign(w, q);
  expect(asked).toBe(1);
  await first.named();
  await w.c.req("POST", `/v1/engine/proposals/${q.id}/retry`, { key: w.t.session });
  expect(asked).toBe(1);
  expect(w.awx.transfers).toEqual([]);
}, 60_000);
