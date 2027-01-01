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
import { companyKeyKept, KEY_PRINTS_TABLE, keyPrint } from "../cloud/src/engine/companyKeyKept.js";
import { FILED_TABLE, filedRegister } from "../cloud/src/engine/filedPayouts.js";
import { nodeEngines } from "../cloud/src/engine/node.js";
import { guardCron } from "../cloud/src/guard.js";
import { sqliteSql } from "../cloud/src/node.js";
import { DEMO_TENANT } from "../cloud/src/guest/guest.js";
import type { Sql } from "../cloud/src/store.js";
import { FakePayeeNames } from "../src/airwallex/payeeName.js";
import type { Rails3 } from "../src/airwallex/routedRail.js";
import type { DocStore } from "../src/ap/docStore.js";
import { ownAnswer } from "../cloud/src/ask/own.js";
import { withStands } from "../cloud/src/claude/insight.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { beginExecution } from "../src/policy/approvals.js";
import { recordBlocked } from "../src/policy/blocked.js";
import { AirwallexAmbiguous } from "../src/airwallex/client.js";
import { syncPayments } from "../src/ap/pay.js";
import { reconcileOpenPayouts } from "../src/payouts/reconcileOpen.js";
import { frozenPayees, setPayeeFreeze } from "../src/policy/guardHold.js";
import { setPersonStop, standingPersonStop } from "../src/policy/personStop.js";
import { laterAttemptIds } from "../src/payouts/requestId.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { addPerson, cloudAssertion, ORIGIN, RP, setOwnAccount, TEST_CLOUD_DEFAULTS, signIn, testCloud, boundProof, type TestCloud, type TestTenant } from "./support/cloud.js";
import { bankDay, fill } from "./support/bankFileLedger.js";
import { lookAt } from "./support/pushed.js";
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
interface World { c: TestCloud; t: TestTenant; db: () => DB; awx: FakeAirwallex; awxState: { down: boolean; asked: string[] }; d1: { silent: boolean; writesFail: boolean; stopsFail: boolean }; phone: FakeAuthenticator; restore(copy: Buffer): void }
let open: TestCloud | null = null, counter = 0;
afterEach(() => { open?.close(); open = null; });
const KEY_LOG = { keyLog: { secret: "dGVzdC1vbmx5LWtleWxvZy1zZWNyZXQtbm90LWEtc2VjcmV0" } };

/** The documents outlive a restore here, and come along with another company's copy, as the ledger's copy names them. */
const kept = new Map<string, Buffer>();
/** A company with its engine on both banks, its own bank account set and its approval key made. */
async function world(o: { keyLog?: { secret: string } } = {}): Promise<World> {
  const c = testCloud({ tryIt: {} });
  open = c;
  const awx = new FakeAirwallex(), awxState = { down: false, asked: [] as string[] }, d1 = { silent: false, writesFail: false, stopsFail: false };
  // The register's D1, which can go silent, or answer reads and refuse writes; everything else of the cloud keeps its database.
  const real = c.env.sql;
  const say = <T>(q: string, f: () => Promise<T>): Promise<T> => ((d1.silent && /filed_payouts/.test(q)) || (d1.writesFail && /INSERT INTO filed_payouts/.test(q)) || (d1.stopsFail && /INTO payment_stops/.test(q)) ? Promise.reject(new Error("D1 timed out")) : f());
  const sql: Sql = { ...real, run: (q, p) => say(q, () => real.run(q, p)), first: (q, p) => say(q, () => real.first(q, p)), all: (q, p) => say(q, () => real.all(q, p)), exec: (q) => say(q, () => real.exec(q)), batch: (s) => say(s.map((x) => x.sql).join(), () => real.batch(s)) };
  const ledgers = new Map<string, DB>();
  let copy: DB | null = null;
  const docs: DocStore = { put: (sha, b) => { kept.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => kept.get(p)! };
  const engines = () => nodeEngines({ sql, blobs: c.env.blobs, rpId: RP, origin: ORIGIN, now: () => c.clock.now, companyDefaults: TEST_CLOUD_DEFAULTS,
    awxStandIn: { rail: asAirwallex(awx, awxState), payees: Object.assign(new FakePayeeNames(), { confirmAll: true }) },
    onLedger: (id, l) => { ledgers.set(id, l); }, ledgerFor: () => copy, docsFor: () => docs, ...(o.keyLog ? { keyLog: { ...o.keyLog, notice: { outbound: () => Promise.resolve(new Response("{}")), retryDelayMs: 0 } } } : {}) });
  c.env.engine = engines();
  await real.exec("CREATE TABLE IF NOT EXISTS try_switches (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT)");
  for (const [k, v] of [["awx_act", "on"], ["awx_act_company_cents_day", "2000000"], ["awx_act_global_cents_day", "20000000"]] as const) await real.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, '')", [k, v]);
  const t = await c.tenant("northwind");
  const phone = new FakeAuthenticator("platform");
  await enrol(c, t, phone);
  const w: World = { c, t, db: () => ledgers.get(t.id)!, awx, awxState, d1, phone,
    restore: (b) => { copy = new Database(b) as unknown as DB; c.env.engine = engines(); } };
  await setAccount(w);
  return w;
}
async function enrol(c: TestCloud, t: TestTenant, phone: FakeAuthenticator): Promise<void> {
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: t.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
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
    // Every list asks the same: a payment of it may be out, so it is neither "not paid" nor waiting for a signature.
    const said = (await w.c.req("GET", `/v1/invoices/${id}`, { key: w.t.session })).json, list = (await w.c.req("GET", "/v1/invoices?limit=200", { key: w.t.session })).json.items as { id: string; unsettled: object[] }[];
    expect(said.unsettled).toEqual([{ proposal_id: p.id, why: "another" }]); expect(list.find((i) => i.id === id)!.unsettled).toEqual(said.unsettled);
    expect(((await w.c.req("GET", "/v1/home", { key: w.t.session })).json.stands as Record<string, string>)[id]).toBe("unfinished");
    // Cancelled, the invoice is ready again: Purser still never says it is ready to pay.
    expect((await w.c.req("POST", `/v1/engine/proposals/${p.id}/cancel`, { key: w.t.session })).status).toBe(200);
    expect((await w.c.req("POST", "/v1/engine/sync", { key: w.t.session })).status).toBe(200);
    const db = new TenantDb(w.c.env.sql, w.t.id), now = (await w.c.req("GET", `/v1/invoices/${id}`, { key: w.t.session })).json as { id: string; status: string; proposal_id: string | null };
    expect(now).toMatchObject({ status: "ready", unsettled: [{ proposal_id: p.id, why: "another" }] });
    expect((await withStands(db, [now]))[0]).toMatchObject({ payment: "unfinished" });
    const ask = async (q: string) => (await ownAnswer({ sql: w.c.env.sql, tenantId: w.t.id, owner: true, now: w.c.clock.now, origin: "https://app.example" }, q, "en", null))!.text;
    for (const q of [`Is ${id} paid?`, "What waits for me?"]) expect(await ask(q)).toMatch(/may have been paid already/);
  }, 60_000);

  it("the answer was lost and then its time was over: no list asks for a signature over a payment the bank may hold", async () => {
    const w = await world(), id = await airwallexBill(w), p = await planned(w, id, false);
    w.awx.loseNextTransferAnswer = true; const find = w.awx.findTransferByRequestIdStrict.bind(w.awx); // once made, Airwallex says nothing of it
    w.awx.findTransferByRequestIdStrict = (rid) => (w.awx.transfers.length ? Promise.reject(new Error("no answer")) : find(rid));
    await sign(w, p); expect(w.awx.transfers).toHaveLength(1);
    w.c.clock.now = new Date(w.c.clock.now.getTime() + 20 * 86_400_000);
    const again = await signIn(w.c, "northwind", w.t.ownerPasskey); // its session is over by then too
    // A second try after its time: the engine marks it expired (src/policy/approvals.ts), and the copy is fed.
    const ends = (w.db().prepare("SELECT expires_at AS e FROM proposals WHERE proposal_id = ?").get(p.id) as { e: string }).e;
    expect(() => beginExecution(w.db(), p.id, () => {}, new Date(Date.parse(ends) + 1000))).toThrow(/expired/);
    expect((await w.c.req("POST", "/v1/engine/sync", { key: again })).status).toBe(200);
    const row = (await w.c.req("GET", `/v1/invoices/${id}`, { key: again })).json, h = (await w.c.req("GET", "/v1/home", { key: again })).json as { stands: Record<string, string>; terms: Record<string, string> };
    expect([row.status, statusOf(w, p)]).toEqual(["waiting_cfo", "EXPIRED"]);
    expect(row.unsettled).toEqual([{ proposal_id: p.id, why: "sent" }]);
    expect([h.stands[id], h.terms[id]]).toEqual(["unfinished", undefined]);
  }, 60_000);

  it("its answer never came and its time is over: an owner closes its bill as paid another way, and nobody else; nothing is sent, and it is told that Purser may have paid it too", async () => {
    const w = await world(), id = await airwallexBill(w), p = await planned(w, id, false), other = await w.c.tenant("other-co"), viewer = await addPerson(w.c, "northwind", w.t.session, "viewer", "V"), CLOSE = { how: "own_bank" };
    const close = (key: string, path = "") => w.c.req("POST", `/v1/engine/invoices/${id}/paid-elsewhere${path}`, { key, body: path ? { note: "it was another bill" } : CLOSE }), view = async (key: string) => ((await w.c.req("GET", "/v1/engine/invoices", { key })).json.items as { id: string; status: string; outside?: { can_close: boolean } }[]).find((i) => i.id === id)!;
    w.awx.loseNextTransferAnswer = true; const find = w.awx.findTransferByRequestIdStrict.bind(w.awx); const silent = true;
    w.awx.findTransferByRequestIdStrict = (rid) => (silent && w.awx.transfers.length ? Promise.reject(new Error("no answer")) : find(rid));
    await sign(w, p); expect(w.awx.transfers).toHaveLength(1);
    const early = await close(w.t.session); expect([early.status, early.json.error]).toEqual([409, expect.stringMatching(/was signed and its time runs until/)]); expect((await view(w.t.session)).outside?.can_close ?? false).toBe(false);
    w.c.clock.now = new Date(Date.parse((w.db().prepare("SELECT expires_at AS e FROM proposals WHERE proposal_id = ?").get(p.id) as { e: string }).e) + 60_000);
    expect(() => beginExecution(w.db(), p.id, () => {}, w.c.clock.now)).toThrow(/expired/);
    const mine = await signIn(w.c, "northwind", w.t.ownerPasskey), theirs = await signIn(w.c, "other-co", other.ownerPasskey), looks = await signIn(w.c, "northwind", viewer.passkey);
    expect((await view(mine)).outside).toMatchObject({ can_close: true });
    expect([(await close(w.t.key)).status, (await close(looks)).status, (await close(theirs)).status]).toEqual([403, 403, 404]); expect((await view(mine)).status).toBe("waiting_cfo");
    expect((await close(mine)).json).toMatchObject({ already: false, invoice: { status: "paid_elsewhere" } });
    const sent = () => w.awx.calls.filter((x) => /^create(Payout)?Transfer/.test(x)).length, were = sent();
    for (const path of [`proposals/${p.id}/retry`, "sync", "resume"]) await w.c.req("POST", `/v1/engine/${path}`, { key: mine });
    w.restore(snapshot(w)); expect((await w.c.req("POST", "/v1/engine/sync", { key: mine })).status).toBe(200);
    for (let n = 0; n < 2; n++) await reconcileOpenPayouts(w.db(), { findTransferByRequestIdStrict: () => Promise.reject(new Error("no answer")), getTransfer: () => Promise.reject(new Error("no answer")) } as never, w.c.clock.now, () => true);
    expect([sent(), w.awx.transfers.length, w.db().prepare("SELECT status FROM transfers").all()]).toEqual([were, 1, [{ status: "SUBMITTING" }]]);
    const db = new TenantDb(w.c.env.sql, w.t.id), now = (await w.c.req("GET", `/v1/invoices/${id}`, { key: mine })).json as { id: string; status: string; proposal_id: string | null };
    expect(now).toMatchObject({ status: "paid_elsewhere", unsettled: [{ proposal_id: p.id, why: "sent" }] }); expect((await withStands(db, [now]))[0]!.status_words).toMatch(/may be out as well/);
    expect((await close(mine, "/reopen")).json.invoice).toMatchObject({ status: "waiting_cfo" }); expect((await w.c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: mine })).status).toBe(409); expect(sent()).toBe(were);
  }, 60_000);

  it("never signed, and its bill left before the restore: closed at once, and a signature after that makes no file", async () => {
    const w = await world(), id = await plainBill(w), p = await planned(w, id), before = snapshot(w); await sign(w, p); w.restore(before);
    expect((await w.c.req("GET", `/v1/engine/proposals/${p.id}`, { key: w.t.session })).status).toBe(200);
    expect((await w.c.req("POST", `/v1/engine/invoices/${id}/paid-elsewhere`, { key: w.t.session, body: { how: "own_bank" } })).json).toMatchObject({ invoice: { status: "paid_elsewhere" } });
    await sign(w, p); await w.c.req("POST", "/v1/engine/sync", { key: w.t.session }); expect(files(w)).toBe(0);
  }, 60_000);

  it("the payment a person is asked to sign says what an older request of the same invoice is", async () => {
    const w = await world(), id = await airwallexBill(w), p = await planned(w, id, false), read = async () => (await w.c.req("GET", `/v1/engine/proposals/${p.id}`, { key: w.t.session })).json.proposal as { earlier?: object[] };
    expect(await read()).not.toHaveProperty("earlier");
    audit(w.db(), "system", "ap.status", id, { from: "ready", to: "waiting_cfo", proposal_id: "P-0900" }, w.c.clock.now); audit(w.db(), "system", "proposal.executing", "P-0900", {}, w.c.clock.now);
    expect((await w.c.req("POST", "/v1/engine/sync", { key: w.t.session })).status).toBe(200);
    expect((await read()).earlier).toEqual([{ proposal_id: p.id, state: "unknown" }]);
    const other = await w.c.tenant("other-co"); expect((await w.c.req("GET", `/v1/engine/proposals/${p.id}`, { key: other.session })).status).toBe(404);
  }, 60_000);

  it("a request that waits again after a restore, while its bill went out in a file for the own bank: its ledger, pushed as it is, says that it may have been paid", async () => {
    // The engine and the company's copy in the cloud, both put back to where the request waited: nothing there knows that file, only the host's register.
    const w = await world(), id = await plainBill(w), p = await planned(w, id), sql = w.c.env.sql, TABLES = ["audit_rows", "payments", "transactions", "invoices", "object_history", "ledger_entries", "ledger_lines"];
    expect((await w.c.req("POST", "/v1/engine/sync", { key: w.t.session })).status).toBe(200);
    const before = snapshot(w), rows = await Promise.all(TABLES.map((t) => sql.all<Record<string, never>>(`SELECT * FROM ${t} WHERE tenant_id = ?`, [w.t.id])));
    await sign(w, p); expect(files(w)).toBe(1);
    w.restore(before);
    for (const [k, t] of TABLES.entries()) { await sql.run(`DELETE FROM ${t} WHERE tenant_id = ?`, [w.t.id]); for (const r of rows[k]!) await sql.run(`INSERT INTO ${t} (${Object.keys(r).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`, Object.values(r)); }
    const db = new TenantDb(sql, w.t.id); expect(await lookAt(db, id)).toEqual({ status: "waiting_cfo", open: [], stand: null });
    expect((await w.c.req("POST", "/v1/engine/sync", { key: w.t.session })).status).toBe(200);
    expect(w.db().prepare("SELECT subject FROM audit_log WHERE event = 'payment.sent_before_restore'").all()).toEqual([{ subject: p.id }]);
    expect(await lookAt(db, id)).toEqual({ status: "waiting_cfo", open: ["sent"], stand: "unfinished" });
    // Only a word: the engine refuses it for its own reasons, as before, and makes no second file.
    expect(JSON.stringify((await sign(w, p)).json)).toMatch(/a file for this bill was already made for your own bank/); expect(files(w)).toBe(0);
    expect(await lookAt(db, id)).toMatchObject({ stand: "unfinished" });
  }, 60_000);

  it("a request that waits again after a restore, while the company's copy knows its payment, says so beside the button", async () => {
    for (const own of [false, true]) {
      open?.close(); const w = await world(), id = await airwallexBill(w), p = await planned(w, id, own), before = snapshot(w);
      const read = async () => (await w.c.req("GET", `/v1/engine/proposals/${p.id}`, { key: w.t.session })).json.proposal as { status: string; earlier?: object[] };
      expect(await read()).not.toHaveProperty("earlier");
      await sign(w, p); expect(own ? files(w) : w.awx.transfers.length).toBe(1);
      w.restore(before);
      expect(await read()).toMatchObject({ status: "PENDING_APPROVAL", earlier: [{ proposal_id: p.id, state: "unknown" }] });
    }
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

/** The restore of the cloud's database (D1), as far as the register goes: to before the file, or gone. */
const d1Before = (w: World) => w.c.env.sql.run("DELETE FROM filed_payouts", []);
const freshLedger = () => { const db = openDb(":memory:"); try { return (db as unknown as { serialize(): Buffer }).serialize(); } finally { (db as unknown as { close(): void }).close(); } };
/** Pays the bill again and signs it, as a person would who sees it unpaid: how many files this ledger then made. */
async function paidAgain(w: World, id: string): Promise<number> {
  const r = await pay(w, id);
  if (r.status === 200) await sign(w, r.json.proposal as Proposal);
  return files(w);
}
const KEY_WORDS = /came back with another company key/;

describe("after any restore: the two ways round the register (24 Dec 2026)", () => {
  it("D1 restored to before a file, then the engine too: the engine wrote its files back when it opened, so the bill is planned on neither route", async () => {
    const w = await world(), id = await plainBill(w);
    const before = snapshot(w);
    const p = await planned(w, id);
    await sign(w, p);
    expect(files(w)).toBe(1);
    await d1Before(w);
    // The engine opens again (a deploy, the hourly run) on its own ledger, which holds the file: the register is whole again.
    w.restore(snapshot(w));
    await w.c.req("GET", "/v1/engine/invoices", { key: w.t.session });
    const rid = ridOf(w, p);
    // And then the engine itself goes back to before the file.
    w.restore(before);
    await w.c.req("GET", "/v1/engine/invoices", { key: w.t.session });
    expect(await paidAgain(w, id), "a second file of a bill that was paid").toBe(0);
    expect(await register(w)).toMatchObject([{ tenant_id: w.t.id, request_id: rid, terms_sha256: p.terms_sha256, bill_id: id }]);
    expect((await register(w))[0]!.made_at).not.toBeNull();
    await refused(w, id, true, FILED);
    await refused(w, id, false, FILED);
    expect(files(w)).toBe(0);
  }, 60_000);

  it("D1 takes no write while the engine opens: it opens, but no bill is planned on either route until its files are written back; then the other bill is paid", async () => {
    const w = await world(), id = await plainBill(w), p = await planned(w, id);
    await sign(w, p);
    const other = await plainBill(w), waiting = await planned(w, await plainBill(w));
    await d1Before(w);
    // Reads of the register work, and it is empty: only the write back that failed says that something is missing.
    w.d1.writesFail = true;
    w.restore(snapshot(w));
    expect((await w.c.req("GET", "/v1/engine/invoices", { key: w.t.session })).status).toBe(200);
    for (const own of [true, false]) { const r = await pay(w, other, own); expect(r.status, JSON.stringify(r.json)).toBe(409); expect(r.json.error).toMatch(UNREAD); }
    expect(JSON.stringify((await sign(w, waiting)).json)).toMatch(/Purser could not check whether this bill was already paid/);
    expect(files(w)).toBe(1);
    expect(w.db().prepare("SELECT request_id FROM transfers WHERE method = 'BANK_FILE'").all()).toEqual([{ request_id: ridOf(w, p) }]);
    expect(await register(w)).toEqual([]);
    w.d1.writesFail = false;
    expect((await sign(w, await planned(w, other))).status).toBe(200);
    expect(files(w)).toBe(2);
    expect((await register(w)).map((r) => r.bill_id).sort()).toEqual([id, other].sort());
  }, 60_000);

  /** A company that filed a bill, and another company's ledger with a file of its own, whose fingerprint and records D1 does not know. */
  async function withAnothersCopy(o: Parameters<typeof world>[0] = {}): Promise<{ w: World; copy: Buffer; theirs: Proposal; keptRows: Awaited<ReturnType<typeof register>> }> {
    const b = await world();
    b.c.clock.now = new Date(b.c.clock.now.getTime() + 60_000);
    const theirs = await planned(b, await plainBill(b));
    await sign(b, theirs);
    expect(files(b)).toBe(1);
    const copy = snapshot(b);
    b.c.close();
    const w = await world(o);
    await sign(w, await planned(w, await plainBill(w)));
    const keptRows = await register(w);
    expect(keptRows).toHaveLength(1);
    return { w, copy, theirs, keptRows };
  }
  const prints = (w: World) => w.c.env.sql.all<{ print: string }>("SELECT print FROM engine_key_prints", []);
  /** Opened twice on that copy, used, and asked to pay on both routes: refused each time, and nothing of it is in the register. */
  async function refusedTwice(w: World, copy: Buffer, theirs: Proposal, keptRows: unknown): Promise<void> {
    for (let i = 0; i < 2; i += 1) {
      w.restore(copy);
      expect((await w.c.req("GET", "/v1/engine/invoices", { key: w.t.session })).status).toBe(200);
      const bill = await plainBill(w);
      for (const own of [true, false, true]) await refused(w, bill, own, KEY_WORDS);
      // Told to bring everything up to date: neither the read model nor the archive takes a thing from it.
      const synced = await w.c.req("POST", "/v1/engine/sync", { key: w.t.session });
      expect(synced.json).toMatchObject({ fed: false, vault_added: [] });
      expect(synced.json.error).toMatch(KEY_WORDS);
      // Its own file, asked for again: not handed out, and not noted as this company's.
      const got = await w.c.req("GET", `/v1/engine/proposals/${theirs.id}/bank-file`, { key: w.t.session });
      expect(got.status, JSON.stringify(got.json)).toBe(409);
      expect(got.json.error).toMatch(KEY_WORDS);
      expect(files(w)).toBe(1);
      expect(await register(w)).toEqual(keptRows);
    }
  }

  it("no fingerprint, and the engine comes back as a ledger with another key and a file of its own: what it holds is no proof that it paid, at the first open or the second", async () => {
    const { w, copy, theirs, keptRows } = await withAnothersCopy();
    await w.c.env.sql.run("DELETE FROM engine_key_prints", []);
    await refusedTwice(w, copy, theirs, keptRows);
    expect(await prints(w)).toEqual([]);
  }, 60_000);

  it("the same with D1's audit rows gone too: a refused engine sends none of its own, so they never vouch for it", async () => {
    const { w, copy, theirs, keptRows } = await withAnothersCopy();
    for (const t of ["engine_key_prints", "audit_rows", "ledger_lines", "ledger_entries"]) await w.c.env.sql.run(`DELETE FROM ${t}`, []);
    await refusedTwice(w, copy, theirs, keptRows);
    expect(await w.c.env.sql.all("SELECT * FROM audit_rows WHERE tenant_id = ?", [w.t.id])).toEqual([]);
    expect(await prints(w)).toEqual([]);
  }, 60_000);

  it("a fingerprint that does not match: nothing of the other company's files is stored under this one, and the right engine put back ends it", async () => {
    const { w, copy, theirs, keptRows } = await withAnothersCopy();
    const own = snapshot(w), print = await prints(w);
    await refusedTwice(w, copy, theirs, keptRows);
    expect(await prints(w)).toEqual(print);
    w.restore(own);
    expect((await pay(w, await plainBill(w))).status).toBe(200);
    expect(await register(w)).toEqual(keptRows);
    expect((await w.c.req("POST", "/v1/engine/sync", { key: w.t.session })).json).toMatchObject({ fed: true, error: null });
  }, 60_000);

  /** Every row this cloud's database holds, as text. */
  async function everything(w: World): Promise<string> {
    const tables = await w.c.env.sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'", []);
    return JSON.stringify(await Promise.all(tables.map((t) => w.c.env.sql.all(`SELECT * FROM "${t.name}"`, []))));
  }
  const stopsOf = (w: World) => w.c.env.sql.all<{ stop_id: string; stopped_by_id: string | null; lifted_at: string | null }>("SELECT stop_id, stopped_by_id, lifted_at FROM payment_stops", []);

  it("a refused copy that holds a frozen payee, a standing stop, a revoked key and a switched off one: none of it is written under this company, at an open, after an action or in the guard's pass, and the right engine pays on", async () => {
    const { w, copy: plain } = await withAnothersCopy();
    const own = snapshot(w), stopId = `ps-${"b".repeat(32)}`;
    const theirs = new Database(plain) as unknown as DB;
    setPayeeFreeze(theirs, { payee: "their-supplier", on: true, by: "purser-guard" }, w.c.clock.now);
    setPersonStop(theirs, { id: stopId, by: "Someone else", by_id: "u_of_the_other_company" }, w.c.clock.now);
    theirs.prepare("UPDATE passkeys SET status = 'REVOKED'").run();
    theirs.prepare("INSERT INTO engine_stopped_untold (id, what) VALUES ('their-usb-key', 'key')").run();
    const key = (theirs.prepare("SELECT credential_id FROM passkeys").get() as { credential_id: string }).credential_id;
    const copy = (theirs as unknown as { serialize(): Buffer }).serialize();
    const marks = ["their-supplier", stopId, "u_of_the_other_company", key, "their-usb-ke"];
    for (let i = 0; i < 2; i += 1) {
      w.restore(copy);
      expect((await w.c.req("GET", "/v1/engine/invoices", { key: w.t.session })).status).toBe(200);
      expect((await w.c.req("GET", "/v1/engine", { key: w.t.session })).status).toBe(200);
      await guardCron({ sql: w.c.env.sql, engine: w.c.env.engine! }, w.c.clock.now);
      // It tightens itself all the same: what the copy held still stands in it.
      expect([frozenPayees(w.db()), standingPersonStop(w.db())?.id]).toEqual([["their-supplier"], stopId]);
      const all = await everything(w);
      expect(marks.filter((m) => all.includes(m)), "of the other company, in this cloud's database").toEqual([]);
    }
    // The right engine put back: nothing of the other ledger stands on it.
    w.restore(own);
    expect((await pay(w, await plainBill(w))).status).toBe(200);
    expect([frozenPayees(w.db()), standingPersonStop(w.db())]).toEqual([[], null]);
  }, 60_000);

  it("a person of this company who stops all payments on a refused engine that stood stopped already: their stop is kept, in their name, and stands on the right engine", async () => {
    const { w, copy: plain } = await withAnothersCopy();
    const own = snapshot(w), theirs = new Database(plain) as unknown as DB;
    setPersonStop(theirs, { id: `ps-${"b".repeat(32)}`, by: "Someone else", by_id: "u_of_the_other_company" }, w.c.clock.now);
    w.restore((theirs as unknown as { serialize(): Buffer }).serialize());
    const press = async () => { const r = await w.c.req("POST", "/v1/engine/payment-stop", { key: w.t.session, body: { on: true } }); expect(r.status, JSON.stringify(r.json)).toBe(200); return r.json; };
    const told = () => w.c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'payments.stopped'", [w.t.id]);
    const answer = await press();
    // Answered and told to the owners as their own stop: nobody of the other company is named.
    expect(answer).toMatchObject({ already: false, stop: { by_id: w.t.owner } });
    expect(await told()).toHaveLength(1);
    const twice = await press();
    expect(twice).toMatchObject({ already: true, stop: answer.stop as object });
    expect(JSON.stringify([answer, twice, await told()])).not.toMatch(/Someone else|u_of_the_other_company/);
    expect(await told()).toHaveLength(1);
    const kept = await stopsOf(w);
    expect(kept).toEqual([{ stop_id: expect.stringMatching(/^ps-/) as string, stopped_by_id: w.t.owner, lifted_at: null }]);
    expect(await everything(w)).not.toContain("u_of_the_other_company");
    w.restore(own);
    const r = await pay(w, await plainBill(w));
    expect(standingPersonStop(w.db())?.id).toBe(kept[0]!.stop_id);
    if (r.status === 200) expect(JSON.stringify((await sign(w, r.json.proposal as Proposal)).json)).toMatch(/stopped_by_person/);
    expect(files(w)).toBe(1);
  }, 60_000);

  it("a person stops all payments on a refused engine and D1 refuses the write; it opens again with D1 back: the stop stands on the right engine too", async () => {
    const { w, copy } = await withAnothersCopy();
    const own = snapshot(w);
    w.restore(copy);
    w.d1.stopsFail = true;
    const r = await w.c.req("POST", "/v1/engine/payment-stop", { key: w.t.session, body: { on: true } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(await stopsOf(w)).toEqual([]);
    const evicted = snapshot(w);
    w.d1.stopsFail = false;
    w.restore(evicted);
    expect((await w.c.req("GET", "/v1/engine/invoices", { key: w.t.session })).status).toBe(200);
    expect(await stopsOf(w)).toEqual([{ stop_id: (r.json.stop as { id: string }).id, stopped_by_id: w.t.owner, lifted_at: null }]);
    w.restore(own);
    const p = await pay(w, await plainBill(w));
    expect(standingPersonStop(w.db())?.id).toBe((r.json.stop as { id: string }).id);
    if (p.status === 200) expect(JSON.stringify((await sign(w, p.json.proposal as Proposal)).json)).toMatch(/stopped_by_person/);
    expect(files(w)).toBe(1);
  }, 60_000);

  it("a refused copy with the key log on and no anchor in D1: its approval keys are logged in that engine alone, no owner is told of one, no anchor is written, and the right engine pays on", async () => {
    const { w, copy } = await withAnothersCopy(KEY_LOG);
    const own = snapshot(w), credential = (new Database(copy).prepare("SELECT credential_id FROM passkeys WHERE status = 'ACTIVE'").get() as { credential_id: string }).credential_id;
    expect(await w.c.env.sql.all("SELECT 1 FROM keylog_anchors", [])).toHaveLength(1);
    await w.c.env.sql.run("DELETE FROM keylog_anchors", []);
    const events = () => w.c.env.sql.all("SELECT kind, detail_json FROM security_events WHERE kind LIKE '%key%'", []);
    const before = await events();
    for (let i = 0; i < 2; i += 1) {
      w.restore(copy);
      for (let n = 0; n < 2; n += 1) expect((await w.c.req("GET", "/v1/engine/invoices", { key: w.t.session })).status).toBe(200);
      expect(await w.c.env.sql.all("SELECT * FROM keylog_anchors", [])).toEqual([]);
      expect(await events()).toEqual(before);
      expect(w.db().prepare("SELECT 1 FROM keylog_entries WHERE tenant_id = ?").all(w.t.id)).toHaveLength(1);
      expect(await everything(w)).not.toContain(credential.slice(0, 12));
    }
    w.restore(own);
    const paid = await sign(w, await planned(w, await plainBill(w)));
    expect(paid.status, JSON.stringify(paid.json)).toBe(200);
    expect(files(w)).toBe(2);
    // Accepted instead, by a person who compared: its keys are logged and told then, once, and the anchor written.
    await w.c.env.sql.run("DELETE FROM keylog_anchors", []);
    w.restore(copy);
    const look = () => w.c.req("GET", "/v1/engine/invoices", { key: w.t.session });
    await look();
    const told = async () => (await events()).filter((e) => JSON.stringify(e).includes(credential.slice(0, 12))).length;
    expect(await told()).toBe(0);
    await w.c.env.sql.run("UPDATE engine_key_prints SET print = 'compared'", []);
    await look();
    await look();
    expect(await told()).toBe(1);
    expect(await w.c.env.sql.all("SELECT size FROM keylog_anchors", [])).toEqual([{ size: 1 }]);
  }, 90_000);

  it.each([["still open", false], ["opened again in between", true]])("a refused engine with an empty key log, an approval key added in it, then the key accepted, the engine %s: the company's earlier key still pays, the new one waits", async (_, again) => {
    const w = await world(KEY_LOG), bea = await addPerson(w.c, "northwind", w.t.session, "owner", "Bea Owner");
    // As a company whose log starts here: no entries in the engine, no anchor in D1.
    const before = new Database(snapshot(w));
    before.exec("DELETE FROM keylog_entries; DELETE FROM keylog_heads");
    await w.c.env.sql.run("DELETE FROM keylog_anchors", []);
    await w.c.env.sql.run("UPDATE engine_key_prints SET print = ?", ["f".repeat(64)]);
    w.restore(before.serialize());
    const logged = () => (w.db().prepare("SELECT entry_json AS j FROM keylog_entries WHERE tenant_id = ? ORDER BY seq").all(w.t.id) as { j: string }[])
      .map((e) => JSON.parse(e.j) as { credential_id: string; authorised_by: { kind: string; how?: string } }).map((e) => [e.credential_id, e.authorised_by.how ?? e.authorised_by.kind]);
    const told = async (id: string) => (await w.c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'approval_key.logged'", [w.t.id])).filter((e) => e.detail_json.includes(id.slice(0, 12))).length;
    const start = await told(w.phone.credentialId);
    // A second owner's key, on the first owner's word.
    const added = new FakeAuthenticator("platform"), s = await w.c.req("POST", "/v1/engine/passkey/start", { key: bea.session });
    const credential = added.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP });
    const finish = (extra: object) => w.c.req("POST", "/v1/engine/passkey/finish", { key: bea.session, body: { code: s.json.code, credential, ...extra } });
    const asks = await finish({});
    expect(asks.json, JSON.stringify(asks.json)).toMatchObject({ code: "endorsement_required" });
    const done = await finish({ cosign: { credential_id: w.t.ownerPasskey.credential_id, assertion: cloudAssertion(w.t.ownerPasskey, (asks.json.endorse as { challenge: string }).challenge) } });
    expect(done.json, JSON.stringify(done.json)).toMatchObject({ how: "cosigned" });
    // Both in that engine's own log, in their order; nothing of it has left the engine.
    expect(logged()).toEqual([[w.phone.credentialId, "first_key"], [added.credentialId, "cosigned"]]);
    expect(await w.c.env.sql.all("SELECT * FROM keylog_anchors", [])).toEqual([]);
    expect(await told(added.credentialId)).toBe(0);
    if (again) w.restore(snapshot(w));
    const id = await plainBill(w);
    await refused(w, id, true, /came back with another company key/);
    await w.c.env.sql.run("UPDATE engine_key_prints SET print = 'compared'", []);
    // The new key is still cooling off: it pays nothing.
    const p = await planned(w, id), own = w.phone;
    w.phone = added;
    await sign(w, p);
    expect(files(w)).toBe(0);
    w.phone = own;
    const paid = await sign(w, statusOf(w, p) === "PENDING_APPROVAL" ? p : await planned(w, id));
    expect(paid.status, JSON.stringify(paid.json)).toBe(200);
    expect(files(w), JSON.stringify(paid.json)).toBe(1);
    expect(await w.c.env.sql.all("SELECT size FROM keylog_anchors", [])).toEqual([{ size: 2 }]);
    expect([await told(w.phone.credentialId) - start, await told(added.credentialId)]).toEqual([1, 1]);
    // Opened again, it held a log that D1 had no anchor for: the owners hear that too, once.
    expect(await w.c.env.sql.all("SELECT 1 FROM security_events WHERE tenant_id = ? AND kind = 'keylog.alarm'", [w.t.id])).toHaveLength(again ? 1 : 0);
  }, 90_000);

  it("the key accepted while D1 still has the anchor of a longer key log: no approval key counts, until a person removed that row and the engine opened again (docs/runbook.md, step 4)", async () => {
    const w = await world(KEY_LOG), before = new Database(snapshot(w));
    before.exec("DELETE FROM keylog_entries; DELETE FROM keylog_heads");
    expect(await w.c.env.sql.all("SELECT size FROM keylog_anchors", [])).toEqual([{ size: 1 }]);
    await w.c.env.sql.run("UPDATE engine_key_prints SET print = ?", ["f".repeat(64)]);
    w.restore(before.serialize());
    const id = await plainBill(w);
    await refused(w, id, true, KEY_WORDS);
    await w.c.env.sql.run("UPDATE engine_key_prints SET print = 'compared'", []);
    const p = await planned(w, id);
    await sign(w, p);
    expect(files(w)).toBe(0);
    expect(await w.c.env.sql.all("SELECT size FROM keylog_anchors", [])).toEqual([{ size: 1 }]);
    expect(JSON.stringify(await w.c.env.sql.all("SELECT detail_json FROM security_events WHERE kind = 'keylog.alarm'", []))).toMatch(/cut back to 0 entries/);
    // Opening it again changes nothing while the row is there.
    w.restore(snapshot(w));
    await w.c.req("GET", "/v1/engine/invoices", { key: w.t.session });
    expect(files(w)).toBe(0);
    await w.c.env.sql.run("DELETE FROM keylog_anchors WHERE tenant_id = ?", [w.t.id]);
    w.restore(snapshot(w));
    const other = await plainBill(w), paid = await sign(w, await planned(w, other));
    expect(paid.status, JSON.stringify(paid.json)).toBe(200);
    expect(files(w), JSON.stringify(paid.json)).toBe(1);
    expect(await w.c.env.sql.all("SELECT size FROM keylog_anchors", [])).toEqual([{ size: 1 }]);
  }, 90_000);

  it("the key accepted: what the engine held at its open is written then, and an owner can undo the freeze", async () => {
    const { w, copy: plain } = await withAnothersCopy();
    const theirs = new Database(plain) as unknown as DB, stopId = `ps-${"c".repeat(32)}`;
    setPayeeFreeze(theirs, { payee: "a-supplier", on: true, by: "purser-guard" }, w.c.clock.now);
    setPersonStop(theirs, { id: stopId, by: "Olga", by_id: null }, w.c.clock.now);
    theirs.prepare("UPDATE passkeys SET status = 'REVOKED'").run();
    w.restore((theirs as unknown as { serialize(): Buffer }).serialize());
    const look = () => w.c.req("GET", "/v1/engine/invoices", { key: w.t.session });
    const kept = async () => [(await stopsOf(w)).map((r) => r.stop_id), (await w.c.env.sql.all("SELECT 1 FROM approval_key_revocations", [])).length];
    await look();
    expect(await kept()).toEqual([[], 0]);
    await w.c.env.sql.run("UPDATE engine_key_prints SET print = 'compared'", []);
    await look();
    expect(await kept()).toEqual([[stopId], 1]);
    await guardCron({ sql: w.c.env.sql, engine: w.c.env.engine! }, w.c.clock.now);
    expect(await w.c.env.sql.all("SELECT target FROM guard_actions WHERE action = 'freeze_payee' AND status = 'active'", [])).toEqual([{ target: "a-supplier" }]);
  }, 60_000);

  it("both hosts of an engine, the Durable Object and its Node twin, ask before the register, the archive and the read model are written", () => {
    for (const f of ["node.ts", "hostWorker.ts"]) {
      const code = readFileSync(new URL(`../cloud/src/engine/${f}`, import.meta.url), "utf8");
      expect(code, f).toContain("const accepted = acceptedOnly(otherLedger);");
      expect(code, f).toMatch(/filedRegister\([^)]*, \{ db, accepted \}\)/);
      expect(code, f).toMatch(/vault: blobVault\([^)]*, accepted\), feed: books\.feed/);
      // The read model asks it before each feed (cloud/src/engine/readModel.ts).
      expect(code, f).toMatch(/readModel\(\{[^\n]*accepted: \(\) => accepted\(\)/);
    }
  });

  it("both hosts hand that same question to everything that writes for the company, and ask it before the first of them", () => {
    for (const f of ["node.ts", "hostWorker.ts"]) {
      const code = readFileSync(new URL(`../cloud/src/engine/${f}`, import.meta.url), "utf8");
      const made = code.indexOf("const otherLedger = companyKeyKept(");
      expect(made, f).toBeGreaterThan(0);
      for (const call of ["companyKeyLog", "companyApprovalLog", "reapplyKeptRevocations", "reapplyKeptStops", "reapplyKeptFreezes", ...(f === "hostWorker.ts" ? ["companyCheckpoints"] : [])]) {
        const at = code.search(new RegExp(`await ${call}\\(\\{ db, [^\\n]*\\botherLedger\\b[^\\n]*\\}\\)`));
        expect(at, `${f} ${call}`).toBeGreaterThan(made);
        // Nor is it called anywhere without it.
        expect(code.split(`${call}(`), `${f} ${call}`).toHaveLength(2);
      }
      expect(code, f).toMatch(/guardFrozen: async \(\) => (?:\{ [^\n]*return )?frozenForRows\([^\n]*\botherLedger\)/);
      expect(code, f).toMatch(/filed: \{ \.\.\.register, over, otherLedger \}/);
      expect(code, f).toMatch(/revocationMirroring\([^\n]*held: \(\) => (?:keptRevocations\.held|ready\.get\(tenantId\)\?\.held \?\? null) \}/);
    }
    // Left out, it does not compile: none of them has it as an optional parameter.
    for (const f of ["engine/stopsKept.ts", "engine/freezesKept.ts", "engine/heldAtOpen.ts", "engine/checkpoints.ts", "keylog/revocations.ts", "keylog/setup.ts"]) {
      expect(readFileSync(new URL(`../cloud/src/${f}`, import.meta.url), "utf8"), f).not.toMatch(/\b(?:otherLedger|held)\?:/);
    }
  });

  it("the engine comes back with another company key: the bill's request id is another one, so nothing is planned, signed or sent until a person has compared", async () => {
    const w = await world(), id = await plainBill(w);
    await sign(w, await planned(w, id));
    const first = (await register(w))[0]!.request_id;
    w.restore(freshLedger());
    await enrol(w.c, w.t, w.phone = new FakeAuthenticator("platform"));
    await setAccount(w);
    const again = await plainBill(w);
    expect(await paidAgain(w, again), "a second file of a bill that was paid").toBe(0);
    await refused(w, again, true, KEY_WORDS);
    await refused(w, again, false, KEY_WORDS);
    expect(files(w)).toBe(0);
    expect((await register(w)).map((r) => r.request_id)).toEqual([first]);
    // Its fingerprint gone as well (D1 restored): what was paid is still on record, and this is not the ledger that paid it.
    await w.c.env.sql.run("DELETE FROM engine_key_prints", []);
    await refused(w, again, true, KEY_WORDS);
    expect(await w.c.env.sql.all("SELECT * FROM engine_key_prints", [])).toEqual([]);
    // A person compared the records with the bank and says so, once: the key it has now is kept, and it pays again.
    await w.c.env.sql.run("INSERT INTO engine_key_prints (tenant_id, print, kept_at) VALUES (?, 'compared', '2026-12-24')", [w.t.id]);
    expect((await pay(w, again)).status).toBe(200);
    expect(await w.c.env.sql.all("SELECT print FROM engine_key_prints", [])).toEqual([{ print: keyPrint(w.db()) }]);
  }, 60_000);

  it("signed under its own key, then the engine comes back with another: the payment waiting is not sent, on either route", async () => {
    for (const own of [true, false]) {
      const w = await world(), p = await planned(w, await plainBill(w), own);
      await w.c.env.sql.run("UPDATE engine_key_prints SET print = ?", ["f".repeat(64)]);
      const sent = w.awx.transfers.length;
      await sign(w, p);
      expect(statusOf(w, p)).not.toBe("EXECUTED");
      expect(files(w)).toBe(0);
      expect(w.awx.transfers).toHaveLength(sent);
      open?.close(); open = null;
    }
  }, 60_000);

  it("a company from before the fingerprint that has paid bills keeps its own ledger's: it goes on paying", async () => {
    const w = await world();
    await sign(w, await planned(w, await plainBill(w)));
    await w.c.env.sql.run("DELETE FROM engine_key_prints", []);
    w.restore(snapshot(w));
    const other = ((await w.c.req("POST", "/v1/engine/samples/clean", { key: w.t.session })).json.invoice as { id: string }).id;
    expect((await pay(w, other)).status).toBe(200);
    expect(await w.c.env.sql.all("SELECT tenant_id, print FROM engine_key_prints", [])).toEqual([{ tenant_id: w.t.id, print: keyPrint(w.db()) }]);
    expect(JSON.stringify(await w.c.env.sql.all("SELECT * FROM engine_key_prints", []))).not.toContain((w.db().prepare("SELECT key FROM company_key").get() as { key: string }).key);
  }, 60_000);

  it("D1 cannot say which key the engine should have: nothing is planned, and it may be tried again", async () => {
    const w = await world(), id = await plainBill(w);
    await w.c.env.sql.run("DROP TABLE engine_key_prints", []);
    await w.c.env.sql.exec("CREATE TABLE engine_key_prints (other TEXT)");
    await refused(w, id, true, /could not check that this company's engine still has its own key/);
    await w.c.env.sql.exec("DROP TABLE engine_key_prints");
    expect((await pay(w, id)).status).toBe(200);
  }, 60_000);

  it("asked again, it reads one row: the table is looked for once per open, and again only after a read that failed", async () => {
    const w = await world(), real = w.c.env.sql;
    let asked: string[] = [], fails = false;
    const note = <T>(q: string, f: () => Promise<T>): Promise<T> => { asked.push(q.split(" ")[0]!); return fails ? Promise.reject(new Error("D1 timed out")) : f(); };
    const sql: Sql = { ...real, exec: (q) => note(q, () => real.exec(q)), run: (q, p) => note(q, () => real.run(q, p)), first: (q, p) => note(q, () => real.first(q, p)), all: (q, p) => note(q, () => real.all(q, p)) };
    const otherLedger = companyKeyKept({ db: w.db(), sql, tenantId: w.t.id });
    const statements = async () => { asked = []; const why = await otherLedger(); return { why, asked }; };
    expect(await statements()).toEqual({ why: null, asked: ["CREATE", "SELECT"] });
    expect(await statements()).toEqual({ why: null, asked: ["SELECT"] });
    fails = true;
    expect((await statements()).why).toMatch(/could not check/);
    fails = false;
    expect(await statements()).toEqual({ why: null, asked: ["CREATE", "SELECT"] });
    await real.run("UPDATE engine_key_prints SET print = ?", ["f".repeat(64)]);
    expect((await statements()).why).toMatch(/another company key/);
    // Opened again and again it refuses each time, and rings once a day (28 Dec 2026); the made-up demo company never.
    const rang = async (id: string): Promise<number> => (await real.first<{ n: number }>("SELECT COUNT(*) AS n FROM security_log WHERE kind = 'integrity.alarm' AND tenant_id = ?", [id]))!.n, before = await rang(w.t.id);
    for (let i = 0; i < 3; i++) expect(await companyKeyKept({ db: w.db(), sql: real, tenantId: w.t.id })()).toMatch(/another company key/);
    expect(await rang(w.t.id)).toBe(Math.max(1, before));
    await real.run("INSERT INTO engine_key_prints (tenant_id, print, kept_at) VALUES (?, ?, ?)", [DEMO_TENANT, "f".repeat(64), "2026-11-10"]);
    expect(await companyKeyKept({ db: w.db(), sql: real, tenantId: DEMO_TENANT })()).toMatch(/another company key/);
    expect(await rang(DEMO_TENANT)).toBe(0);
  }, 60_000);

  it("the migration makes the table the code makes", () => {
    expect(readFileSync(new URL("../cloud/migrations/0058_engine_key_prints.sql", import.meta.url), "utf8")).toContain(KEY_PRINTS_TABLE);
  });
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

  it("an engine not accepted writes nothing to it: no file kept, marked, dropped or written back", async () => {
    const sql = sqliteSql(":memory:"), db = openDb(":memory:"), ok = filedRegister(sql, "t_a");
    await ok.keep(f("a"));
    const before = await ok.filed(["r-1"]);
    const r = filedRegister(sql, "t_a", { db, accepted: () => Promise.reject(new Error("another key")) });
    for (const x of [() => r.refill(), () => r.filed(["r-1"]), () => r.keep({ ...f("b"), requestId: "r-2" }), () => r.made(f("a")), () => r.drop(f("a"))]) await expect(x()).rejects.toThrow("another key");
    expect(await ok.filed(["r-1", "r-2"])).toEqual(before);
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
