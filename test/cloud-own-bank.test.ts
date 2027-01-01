// Paying from the company's own bank in Purser Cloud (22 Dec 2026), through the pages' own routes: an owner sets the
// company's account, a bill is planned as a bank file, the approver signs its exact terms with the passkey, the file is
// made and handed to the approver only, and the bank's statement alone says it was booked. Refusals first: no account
// set, a real account number, not the owner or no fresh assertion, one cent changed, not the approver, a second file for
// the same bill (whichever route came first), another company's proposal, a statement line with another amount, a bill
// agreed by negotiation, a payee without a BIC, and who may not read the company's full account number. Published test
// IBANs only, test money, the Node engine; nothing reaches the network.
import { runInNewContext } from "node:vm";
import { tenantTag } from "../src/audit/ledgerTenant.js";
import { BANK_EVENTS, paymentLogOf, readLog } from "../cloud/src/paymentLog.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { engineRoutes } from "../cloud/src/engine/routes.js";
import { ROUTES } from "../cloud/src/app.js";
import { APPROVE_TERMS_JS } from "../cloud/src/approveView.js";
import { ibanSha } from "../src/agents/invoice.js";
import type { DB } from "../src/db/open.js";
import { bankFileIds } from "../src/payouts/bankFile.js";
import { recheck } from "../src/ap/inbox.js";
import { fileReadRefusal, planFromOwnBank, setOwnAccount as setOwnAccountInLedger } from "../src/payouts/ownBank.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { bankDay, fill, STRANGER_IBAN } from "./support/bankFileLedger.js";
import { OUTSIDE_JS } from "../cloud/src/consolePaidElsewhere.js";
import { TODAY_JS } from "../cloud/src/consoleToday.js";
import { addPerson, boundProof, ORIGIN, RP, setOwnAccount, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

// A published example IBAN that is no supplier's in the samples (NL91ABNA0417164300 is one of theirs).
const OWN_IBAN = "BE68539007547034", OWN = { name: "Northwind Outdoor B.V.", iban: "BE68 5390 0754 7034", bic: "GKCCBEBB" };
const DEBIT = readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8");

interface Proposal { id: string; kind: string; status: string; terms_sha256: string; challenge: string; facts: [string, string][]; warnings: string[] }
interface Invoice { id: string; status: string; reason?: string; status_words: string; own_bank?: { state: string; on: string | null; flag: string | null; lines?: { key: string; flag: string; amount: string; currency: string; on: string | null }[] }; unmatched_lines?: { amount: string; currency: string; on: string | null }[]; total: string; proposal: Proposal | null }
let c: TestCloud, A: TestTenant, B: TestTenant, reader = "", counter = 0;
const ledgers = new Map<string, DB>();
const phones = new Map<string, FakeAuthenticator>();

const get = (path: string, key = A.session) => c.req("GET", path, { key });
const enrol = async (t: TestTenant) => {
  const phone = new FakeAuthenticator("platform");
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: t.session });
  const r = await c.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  phones.set(t.id, phone);
};
const setAccount = (t: TestTenant, a: typeof OWN) => setOwnAccount(c, t, a);
const bill = async (t: TestTenant = A): Promise<Invoice> => (await c.req("POST", "/v1/engine/samples/clean", { key: t.session })).json.invoice as Invoice;
const pay = (id: string, body?: object, t: TestTenant = A) => c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: t.session, ...(body ? { body } : {}) });
const planned = async (t: TestTenant = A): Promise<{ inv: Invoice; p: Proposal }> => {
  const inv = await bill(t), r = await pay(inv.id, { from: "own_bank" }, t);
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return { inv, p: r.json.proposal as Proposal };
};
const sign = (p: Proposal, t: TestTenant = A) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: t.session, body: { terms_sha256: p.terms_sha256, credential: phones.get(t.id)!.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
const invoice = async (id: string, t: TestTenant = A) => ((await get("/v1/engine/invoices", t.session)).json.items as Invoice[]).find((i) => i.id === id)!;
const db = (t: TestTenant = A) => ledgers.get(t.id)!;
const statement = (xml: string, t: TestTenant = A) => c.fetch(`${ORIGIN}/v1/engine/bank-statements`, { method: "POST", headers: { authorization: `Bearer ${t.session}`, "content-type": "application/xml", origin: ORIGIN }, body: xml });
/** One setting of the company's policy, or its default again. */
const policy = (key: string, value: string | null) => { db().prepare("DELETE FROM settings WHERE key = ?").run(key); if (value !== null) db().prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, '')").run(key, value); };
/** The bank's own line for this file, as it would come back: its end-to-end id, amount and the supplier's account. */
const lineOf = (pid: string, over: { AMOUNT?: string; STATUS?: string; MSG_ID?: string; ACCOUNT?: string; REF?: string; DAY?: string } = {}) => {
  const f = db().prepare("SELECT terms_sha256, request_id FROM bank_files WHERE proposal_id = ?").get(pid) as { terms_sha256: string; request_id: string };
  const inv = JSON.parse((db().prepare("SELECT i.extracted_json AS j FROM invoices i JOIN proposals p ON json_extract(p.terms_json, '$.invoice_no') = i.invoice_no WHERE p.proposal_id = ?").get(pid) as { j: string }).j) as { iban: string; amount: string };
  return fill(DEBIT, { E2E: bankFileIds(f.terms_sha256, f.request_id).endToEndId, ACCOUNT: OWN_IBAN, AMOUNT: inv.amount, CREDITOR_IBAN: inv.iban, MSG_ID: `STMT-${pid}`, REF: `REF-${pid}`, DAY: bankDay(), ...over });
};

beforeAll(async () => {
  c = testCloud({ engine: true, tryIt: {}, onLedger: (tenantId, l) => { ledgers.set(tenantId, l); } });
  A = await c.tenant("northwind");
  B = await c.tenant("southwind");
  await enrol(A); await enrol(B);
  reader = ((await c.req("POST", "/v1/keys", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { name: "viewer", scopes: ["read"], expires_in_days: 10 } })).json as { api_key: string }).api_key;
}, 120_000);
afterAll(() => { vi.useRealTimers(); c.close(); });

describe("the company's own account", () => {
  it("no account set: the bill is not planned, nothing is filed, and the bill stays payable", async () => {
    expect((await get("/v1/engine/own-account")).json.account).toEqual({ set: false, name: null, iban_last4: null, bic: null, set_at: null, waiting: 0 });
    const inv = await bill(), r = await pay(inv.id, { from: "own_bank" });
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/^your company's own bank account is not set yet: an owner sets it under Settings/);
    expect(await invoice(inv.id)).toMatchObject({ status: "ready", proposal: null });
    expect(db().prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind = 'bank_file_payment'").get()).toEqual({ n: 0 });
  }, 60_000);

  it("only a signed-in owner sets it, with the passkey over it: a key, a clerk and a plain session are refused", async () => {
    const clerk = await addPerson(c, "northwind", A.session, "clerk");
    expect((await c.req("POST", "/v1/engine/own-account", { key: A.key, body: OWN })).status).toBe(403);
    expect((await c.req("POST", "/v1/engine/own-account", { key: reader, body: OWN })).status).toBe(403);
    expect((await c.req("POST", "/v1/engine/own-account", { key: clerk.session, body: OWN })).status).toBe(403);
    // A plain session, and one with a five-minute step-up: neither is the passkey over these values.
    for (const headers of [{}, await stepUpHeaders(c, A.session, A.ownerPasskey)]) expect((await c.req("POST", "/v1/engine/own-account", { key: A.session, headers, body: OWN })).status).toBe(400);
    expect((await get("/v1/engine/own-account")).json.account).toMatchObject({ set: false });
  });

  it("the passkey is over exactly the name, IBAN and BIC sent: another of any of them, or the same proof twice, is refused", async () => {
    const text = `${OWN.name}\n${OWN.iban}\n${OWN.bic}`, ask = () => boundProof(c, A.session, A.ownerPasskey, { action: "own_account", target: "own-account", text });
    const send = (body: object) => c.req("POST", "/v1/engine/own-account", { key: A.session, body });
    for (const swap of [{ iban: "NL91ABNA0417164300" }, { name: "Southwind Outdoor B.V." }, { bic: "ABNANL2A" }]) {
      const r = await send({ ...OWN, ...swap, ...(await ask()) });
      expect(r.status, JSON.stringify(swap)).toBe(403);
      expect(r.json.error).toMatch(/^the passkey confirmation was made for another/);
    }
    // The signed lines moved into the name, with another account after them: no name has a line break.
    expect((await send({ name: text, iban: "NL91ABNA0417164300", bic: "ABNANL2A", ...(await ask()) })).status).toBe(400);
    // Another person's session, and a confirmation of another act.
    const other = await addPerson(c, "northwind", A.session, "owner", "Second Owner"), mine = await ask();
    expect((await c.req("POST", "/v1/engine/own-account", { key: other.session, body: { ...OWN, ...mine } })).status).toBe(403);
    expect((await send({ ...OWN, ...(await boundProof(c, A.session, A.ownerPasskey, { action: "ask_bank", target: "own-account", text })) })).status).toBe(403);
    expect((await c.req("POST", "/v1/engine/hold-actions/challenge", { key: A.session, body: { action: "own_account", target: "own-account", text: OWN.iban } })).status).toBe(400);
    expect((await get("/v1/engine/own-account")).json.account).toMatchObject({ set: false });
    // The server keeps the statement's hash only, never the number.
    expect(JSON.stringify(await c.env.sql!.all("SELECT * FROM challenges"))).not.toMatch(/539007547034|5390 0754/);
  });

  it("a real account number, a wrong check digit and a bad BIC are refused before the passkey is asked, and nothing is saved", async () => {
    const asked = (over: Partial<typeof OWN>) => { const a = { ...OWN, ...over }; return c.req("POST", "/v1/engine/hold-actions/challenge", { key: A.session, body: { action: "own_account", target: "own-account", text: `${a.name}\n${a.iban}\n${a.bic}` } }); };
    const before = (await c.env.sql!.all("SELECT id FROM challenges WHERE id LIKE 'h%'")).length;
    // NL02ABNA0123456789 is well formed, made up and on no published list.
    const real = await asked({ iban: "NL02ABNA0123456789" });
    expect(real.status).toBe(409);
    expect(real.json.error).toMatch(/^Purser takes test IBANs only for now/);
    expect(JSON.stringify(real.json)).not.toContain("0123456789");
    expect((await asked({ iban: "BE68539007547035" })).json.error).toMatch(/^this is not a valid IBAN/);
    expect((await asked({ bic: "GKCCBE99B" })).json.error).toMatch(/^this is not a BIC/);
    // Refused when the confirmation is asked for: no challenge was made, so nobody was asked for their passkey.
    expect((await c.env.sql!.all("SELECT id FROM challenges WHERE id LIKE 'h%'")).length).toBe(before);
    // And again when it is set, whatever a caller signed.
    expect(setOwnAccountInLedger(db(), { ...OWN, iban: "NL02ABNA0123456789", by: "u" })).toMatchObject({ ok: false, reason: expect.stringMatching(/^Purser takes test IBANs only/) as string });
    expect(db().prepare("SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'bank_file.%'").get()).toEqual({ n: 0 });
  });

  it("is set by the owner, answers the last four digits only, and its audit row carries no more", async () => {
    const r = await setAccount(A, OWN);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.account).toMatchObject({ set: true, name: "Northwind Outdoor B.V.", iban_last4: "7034", bic: "GKCCBEBB", waiting: 0 });
    const row = db().prepare("SELECT actor, payload_json FROM audit_log WHERE event = 'bank_file.account_set'").get() as { actor: string; payload_json: string };
    expect(row.actor).toBe("human");
    expect(JSON.parse(row.payload_json)).toMatchObject({ iban_last4: "7034", bic: "GKCCBEBB", before_last4: null });
    expect(row.payload_json).not.toContain("539007547034");
    const told = await c.env.sql!.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'own_account.set'", [A.id]);
    expect(told).toHaveLength(1);
    expect(told[0]!.detail_json).not.toContain("539007547034");
  });
});

describe("a bill paid from the company's own bank", () => {
  let inv: Invoice, p: Proposal, flagged: { inv: Invoice; p: Proposal };
  it("is filed for a person's Face ID with the payee check said as not done, and the facts carry last four digits only", async () => {
    ({ inv, p } = await planned());
    expect(p).toMatchObject({ kind: "bank_file_payment", status: "PENDING_APPROVAL" });
    const facts = Object.fromEntries(p.facts);
    // The company's language here is Dutch.
    expect(facts.Van).toBe("Northwind Outdoor B.V., je eigen rekening eindigend op 7034");
    expect(facts["Naam van de ontvanger"]).toBe("Niet gecontroleerd bij hun bank");
    expect(facts.Hoe).toMatch(/^Een testbestand voor je eigen bank/);
    expect(JSON.stringify(p)).not.toContain(OWN_IBAN);
    const terms = JSON.parse((db().prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(p.id) as { terms_json: string }).terms_json) as { payee_check: { result: string; provider_ref: string } };
    expect(terms.payee_check).toMatchObject({ result: "not_checked", provider_ref: "none" });
    expect(await invoice(inv.id)).toMatchObject({ status: "waiting_cfo" });
    expect((await invoice(inv.id)).own_bank).toBeUndefined();
  });

  it("a second plan of the same bill is refused, from the own bank and on the usual route", async () => {
    for (const body of [{ from: "own_bank" }, undefined]) expect((await pay(inv.id, body)).status).toBe(409);
    // The ledger's own guard, below the inbox's status: the same bill is refused while a bank file payment of it is open.
    const { invoiceAlreadyHandled } = await import("../src/agents/euroBill.js");
    const no = (db().prepare("SELECT json_extract(terms_json, '$.invoice_no') AS n FROM proposals WHERE proposal_id = ?").get(p.id) as { n: string }).n;
    expect(invoiceAlreadyHandled(db(), no, new Date())).toMatch(new RegExp(p.id));
  });

  it("not the approver: a read-only key and the clerk can't sign, download the file or read the exact terms", async () => {
    const clerk = await addPerson(c, "northwind", A.session, "clerk", "Clara");
    for (const key of [reader, clerk.session]) {
      expect((await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key, body: { terms_sha256: p.terms_sha256, credential: phones.get(A.id)!.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } })).status).toBe(403);
      for (const path of ["bank-file", "terms", "dossier", "dossier?format=pdf"]) expect((await get(`/v1/engine/proposals/${p.id}/${path}`, key)).status, path).toBe(403);
    }
    // Nor any key, an admin's included: the company's full account number is for a signed-in person.
    for (const path of ["bank-file", "terms", "dossier", "dossier?format=pdf"]) {
      const r = await get(`/v1/engine/proposals/${p.id}/${path}`, A.key);
      expect(r.status, path).toBe(403);
      if (path !== "bank-file") { expect(r.json.error, path).toMatch(/a key does not$/); expect((await get(`/v1/engine/proposals/${p.id}/${path}`)).status, path).toBe(200); }
    }
    expect((await get(`/v1/engine/proposals/${p.id}`)).json.proposal).toMatchObject({ status: "PENDING_APPROVAL" });
  });

  it("another company neither reads, signs nor downloads it, and its statement settles nothing here", async () => {
    for (const path of ["", "/terms", "/bank-file", "/dossier"]) expect((await get(`/v1/engine/proposals/${p.id}${path}`, B.session)).status, path || "proposal").toBe(404);
    expect((await sign(p, B)).status).toBeGreaterThanOrEqual(400);
    expect((await pay(inv.id, { from: "own_bank" }, B)).status).toBe(404);
    expect((await get(`/v1/engine/proposals/${p.id}`)).json.proposal).toMatchObject({ status: "PENDING_APPROVAL" });
  });

  it("one cent changed after it was planned: the signature over the terms the person read is refused, and no file is made", async () => {
    const { inv: other, p: q } = await planned();
    const before = (db().prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(q.id) as { terms_json: string }).terms_json;
    const t = JSON.parse(before) as { amount: string };
    const cents = Math.round(Number(t.amount) * 100) + 1;
    db().prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify({ ...t, amount: `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}` }), q.id);
    const r = await sign(q);
    expect(r.json.settled ?? null).toBeNull();
    expect(db().prepare("SELECT COUNT(*) AS n FROM bank_files WHERE proposal_id = ?").get(q.id)).toEqual({ n: 0 });
    expect((await get(`/v1/engine/proposals/${q.id}/bank-file`)).status).toBe(404);
    expect((await invoice(other.id)).own_bank).toBeUndefined();
    db().prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(before, q.id);
  });

  it("signed: the file is made, the approver downloads it, and nothing says paid", async () => {
    const r = await sign(p);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const f = await get(`/v1/engine/proposals/${p.id}/bank-file`);
    expect(f.status).toBe(200);
    const file = f.json.bank_file as { xml: string; format: string };
    expect(file.format).toBe("pain.001.001.09");
    expect(file.xml).toContain(`<IBAN>${OWN_IBAN}</IBAN>`);
    const i = await invoice(inv.id);
    expect(i.own_bank).toMatchObject({ state: "filed", on: null, flag: null });
    expect(i.status).not.toBe("paid");
    expect(db().prepare("SELECT status FROM transfers WHERE request_id = (SELECT request_id FROM bank_files WHERE proposal_id = ?)").get(p.id)).toEqual({ status: "FILED" });
    expect((await get("/v1/engine/own-account")).json.account).toMatchObject({ waiting: 1 });
    // The bytes are the same on every read, and signing again makes no second file.
    expect((await get(`/v1/engine/proposals/${p.id}/bank-file`)).json).toEqual(f.json);
    // Each time it was handed out is on record: who, and which payment; never an account.
    const taken = db().prepare("SELECT actor, payload_json FROM audit_log WHERE event = 'bank_file.downloaded'").all() as { actor: string; payload_json: string }[];
    expect(taken).toHaveLength(2);
    expect(taken[0]!.actor).toBe("human");
    expect(JSON.parse(taken[0]!.payload_json)).toEqual({ proposal_id: p.id, msg_id: (f.json.bank_file as { msg_id: string }).msg_id, by: `session:${A.owner}`, ledger_tenant: tenantTag(A.id) });
    expect((await get(`/v1/engine/proposals/${p.id}/bank-file`, A.key)).status).toBe(403);
    await sign(p);
    expect(db().prepare("SELECT COUNT(*) AS n FROM bank_files WHERE proposal_id = ?").get(p.id)).toEqual({ n: 1 });
    const again = await pay(inv.id, { from: "own_bank" });
    expect(again.status).toBe(409);
  });

  it("not during the emergency stop, and not once the payee is blocked: the file stays, and is handed out again after", async () => {
    const file = () => get(`/v1/engine/proposals/${p.id}/bank-file`), taken = () => (db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'bank_file.downloaded'").get() as { n: number }).n, before = taken();
    policy("freeze", "on");
    let r = await file();
    expect(r.status).toBe(409); expect(r.json.error).toMatch(/^the emergency stop is on/); expect(JSON.stringify(r.json)).not.toContain("Document");
    policy("freeze", null);
    const vendor = (JSON.parse((db().prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(p.id) as { terms_json: string }).terms_json) as { creditor: { name: string } }).creditor.name;
    policy(`counterparty:${vendor}`, "blocked");
    r = await file();
    expect(r.status).toBe(409); expect(r.json.error).toMatch(/is blocked by the CFO policy: the file is not handed out$/);
    policy(`counterparty:${vendor}`, null);
    expect(taken()).toBe(before);
    expect((await file()).status).toBe(200);
  });

  it("not while the payment is held, and not to a closed company: nothing is handed out or noted", async () => {
    const file = () => get(`/v1/engine/proposals/${p.id}/bank-file`), taken = () => (db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'bank_file.downloaded'").get() as { n: number }).n, before = taken();
    const refused = async (why: RegExp) => { const r = await file(); expect(r.status, JSON.stringify(r.json)).toBe(409); expect(r.json.error).toMatch(why); expect(JSON.stringify(r.json)).not.toContain("Document"); };
    // Held until it is confirmed once more: a file exists only after the payment ran, so a hold beside one is a doubt.
    db().prepare("INSERT OR REPLACE INTO engine_confirmations (proposal_id, state, at, reason) VALUES (?, 'held', ?, 'x')").run(p.id, new Date().toISOString());
    await refused(/^this payment is held until it is confirmed once more/);
    db().prepare("DELETE FROM engine_confirmations WHERE proposal_id = ?").run(p.id);
    // A pilot past its last day: test/own-bank-last-day.test.ts.
    // Closed: the engine's own door refuses, whoever asks.
    await c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [new Date().toISOString(), A.id]);
    expect((await file()).status).toBeGreaterThanOrEqual(400);
    await c.env.sql.run("UPDATE tenants SET closed_at = NULL WHERE id = ?", [A.id]);
    expect(taken()).toBe(before);
    expect((await file()).status).toBe(200);
  });

  it("the cloud's own copy says the same: signed, a file, not paid, and nothing moved; the terms name the payee signed for", async () => {
    await c.env.engine!(A.id).sync();
    const i = (await get(`/v1/invoices/${inv.id}`)).json as { invoice?: { status: string; status_words: string; review_note: string }; status?: string };
    const row = (i.invoice ?? i) as { status: string; status_words: string; review_note: string };
    expect(row, JSON.stringify(i)).toMatchObject({ status: "bank_file", status_words: "File ready, not confirmed yet" });
    const tx = ((await get("/v1/transactions")).json.items as { rail: string; moved: boolean }[]).filter((x) => x.rail === "bank_file");
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ moved: false });
    const evs: { event: string; subject: string; fields: Record<string, unknown> }[] = [];
    for (let after = 0; ;) { const e = (await get(`/v1/engine/events?after=${after}&limit=200`)).json as { items: typeof evs; next: number }; evs.push(...e.items); if (!e.items.length) break; after = e.next; }
    expect(evs.find((e) => e.event === "bank_file.filed")!.fields).toEqual({ proposal_id: p.id });
    expect(JSON.stringify(evs)).not.toContain(OWN_IBAN);
    const terms = (await get(`/v1/engine/proposals/${p.id}/terms`)).json as { canonical: string };
    const creditor = (JSON.parse(terms.canonical) as { creditor: { name: string; iban_last4: string } }).creditor;
    const av = new Function(`${APPROVE_TERMS_JS}\nreturn avModel;`)() as (t: object, lang: string) => { shown: { role: string; text: string; path: string }[]; blocked: string[] };
    const m = av(JSON.parse(terms.canonical) as object, "en"), top = Object.fromEntries(m.shown.map((x) => [x.role, x]));
    expect(m.blocked).toEqual([]);
    expect(top.payee).toMatchObject({ text: creditor.name, path: "creditor.name" });
    expect(top.account).toMatchObject({ text: `•••• ${creditor.iban_last4}`, path: "creditor.iban_last4" });
  });

  it("no read-only answer carries the company's full account number", async () => {
    const paths = [...ROUTES, ...engineRoutes({} as never)].filter((r) => r.method === "GET").map((r) => r.path)
      .map((x) => x.replace("{id}", /invoices/.test(x) ? inv.id : p.id)).filter((x) => !x.includes("{"));
    expect(paths.length).toBeGreaterThan(40);
    let read = 0;
    for (const path of new Set(paths)) {
      const res = await c.fetch(`${ORIGIN}${path}`, { headers: { authorization: `Bearer ${reader}`, origin: ORIGIN } });
      const text = await res.text();
      if (res.ok) read++;
      expect(text.replace(/\s/g, "").includes(OWN_IBAN), path).toBe(false);
    }
    expect(read).toBeGreaterThan(20);
  }, 120_000);

  it("a statement line with another amount books nothing: a person is told to look", async () => {
    const { inv: other, p: q } = await planned();
    expect((await sign(q)).status).toBe(200);
    expect((await statement(lineOf(q.id, { AMOUNT: "1.00" }))).status).toBe(200);
    const i = await invoice(other.id);
    expect(i.own_bank).toMatchObject({ state: "check", flag: "amount_mismatch" });
    expect(i.status).not.toBe("paid");
    expect((await get(`/v1/engine/proposals/${q.id}/bank-file`)).status).toBe(409);
    flagged = { inv: other, p: q };
  });

  type Said = "paid" | "not_paid";
  const REASON = "I called the bank and asked about this line";
  const prove = (pid: string, said: Said, over: object = {}) => boundProof(c, A.session, A.ownerPasskey, { action: "clear_check", target: pid, other: said, text: REASON, ...over });
  const record = (pid: string, body: object, key = A.session) => c.req("POST", `/v1/engine/proposals/${pid}/own-bank-check`, { key, body });
  const says = async (pid: string, said: Said) => record(pid, { answer: said, reason: REASON, ...(await prove(pid, said)) });
  const fileOf = async (pid: string) => { const r = await get(`/v1/engine/proposals/${pid}/bank-file`); return [r.status, String(r.json.error ?? "")] as const; };
  /** The unused confirmations of the tests above count towards the few a company may have open at once. */
  const fresh = () => c.env.sql!.run("DELETE FROM challenges WHERE id LIKE 'h%'");
  const signedFile = async () => { const x = await planned(); expect((await sign(x.p)).status).toBe(200); return x; };
  /** The bank's line for this payment without the supplier's account, as some banks write it. */
  const nameless = (pid: string, over: Parameters<typeof lineOf>[1] = {}) => {
    const x = lineOf(pid, over), y = x.replace(/<CdtrAcct>[\s\S]*?<\/CdtrAcct>/, "");
    expect(y).not.toBe(x);
    return y;
  };

  it("only an owner answers that check, with the passkey over what the bank said and exactly these lines; no answer frees a second payment", async () => {
    const { inv: i, p: q } = flagged;
    const clerk = await addPerson(c, "northwind", A.session, "clerk", "Cleo");
    await fresh();
    const one = await prove(q.id, "paid"), body = { answer: "paid", reason: REASON };
    for (const key of [A.key, reader, clerk.session]) expect((await record(q.id, { ...body, ...one }, key)).status).toBe(403);
    // Without the passkey, without an answer, with one that is none, and with a reason that says nothing.
    expect((await record(q.id, body)).status).toBe(400);
    expect((await record(q.id, { reason: REASON, ...one })).status).toBe(400);
    expect((await record(q.id, { ...body, answer: "maybe", ...one })).status).toBe(400);
    expect((await record(q.id, { ...body, reason: "too short", ...one })).status).toBe(400);
    // The answer is in what was signed: "paid" signed never records "not paid", and the other way round.
    expect((await record(q.id, { ...body, answer: "not_paid", ...one })).status).toBe(403);
    expect((await record(q.id, { ...body, ...(await prove(q.id, "not_paid")) })).status).toBe(403);
    expect((await record(q.id, { ...body, reason: "Another reason than was confirmed", ...one })).status).toBe(403);
    // A challenge without an answer, for a payment with nothing to clear, and for another company's.
    const ask = (key: string, target: string, other?: string) => c.req("POST", "/v1/engine/hold-actions/challenge", { key, body: { action: "clear_check", target, text: REASON, ...(other ? { other } : {}) } });
    for (const other of [undefined, "maybe"]) expect((await ask(A.session, q.id, other)).status).toBe(400);
    expect((await ask(A.session, p.id, "paid")).status).toBe(409);
    expect((await ask(B.session, q.id, "paid")).status).toBe(409);
    // A line that came in after the confirmation is not cleared unseen.
    await fresh();
    const early = await prove(q.id, "paid");
    expect((await statement(lineOf(q.id, { AMOUNT: "2.00", MSG_ID: "STMT-LATE", REF: "REF-LATE" }))).status).toBe(200);
    expect((await record(q.id, { ...body, ...early })).status).toBe(403);
    // Each line the owner signs for is shown, on the bill and before the passkey.
    const lines = (await invoice(i.id)).own_bank!.lines!;
    expect(lines.map((l) => [l.flag, l.amount, l.currency, l.on]).sort()).toEqual([["amount_mismatch", "1.00", "EUR", bankDay()], ["duplicate_booking", "2.00", "EUR", bankDay()]]);
    const shown = await ask(A.session, q.id, "paid");
    expect(shown.json.lines).toEqual(lines);
    expect((shown.json.says as { en: string }).en).toMatch(/your bank paid P-.*these 2 bank statement lines \(EUR [12]\.00 on [\d-]+; EUR [12]\.00 on [\d-]+\).*never handed out again/);

    const rows = () => db().prepare("SELECT * FROM bank_statement_entries WHERE proposal_id = ? ORDER BY rowid").all(q.id), before = rows();
    const done = await says(q.id, "paid");
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(done.json.own_bank).toMatchObject({ state: "confirmed", on: null, flag: null });
    expect(rows()).toEqual(before);
    const row = db().prepare("SELECT actor, payload_json FROM audit_log WHERE event = 'bank_statement.check_cleared'").get() as { actor: string; payload_json: string };
    expect(row.actor).toBe("human");
    expect(JSON.parse(row.payload_json)).toEqual({ proposal_id: q.id, lines: expect.arrayContaining(["amount_mismatch", "duplicate_booking"]) as string[], answer: "paid", reason: REASON, by: A.owner, moves_money: false, ledger_tenant: tenantTag(A.id) });
    expect(await c.env.sql!.all("SELECT kind FROM security_events WHERE tenant_id = ? AND kind = 'own_bank.check_cleared'", [A.id])).toHaveLength(1);
    // The bill still has its one file: no second one, and no payment on the usual route.
    for (const from of [{ from: "own_bank" }, undefined]) expect((await pay(i.id, from)).status).toBe(409);
    await sign(q);
    expect(db().prepare("SELECT COUNT(*) AS n FROM bank_files WHERE proposal_id = ?").get(q.id)).toEqual({ n: 1 });
    expect(db().prepare("SELECT status FROM transfers WHERE request_id = (SELECT request_id FROM bank_files WHERE proposal_id = ?)").get(q.id)).toEqual({ status: "FILED" });
    // A new flagged line asks again, and "not paid" about that one does not take the first answer back.
    expect((await statement(lineOf(q.id, { AMOUNT: "3.00", MSG_ID: "STMT-NEW", REF: "REF-NEW" }))).status).toBe(200);
    expect((await invoice(i.id)).own_bank).toMatchObject({ state: "check" });
    expect((await says(q.id, "not_paid")).json.own_bank).toMatchObject({ state: "confirmed" });
    expect(await fileOf(q.id)).toEqual([409, expect.stringMatching(/recorded that your bank paid this/)]);
  });

  it("a file whose supplier's account was replaced: not handed out; an owner's passkey over \"the bank has nothing of it\" gives the bill back for a new signature", async () => {
    const { inv: i, p: q } = await signedFile();
    await fresh();
    const ask = () => c.req("POST", "/v1/engine/hold-actions/challenge", { key: A.session, body: { action: "clear_check", target: q.id, other: "not_paid", text: REASON } });
    expect((await ask()).status).toBe(409); // still good: nothing to give back
    const bic = (db().prepare("SELECT b.bic AS b, b.beneficiary_id AS id FROM beneficiaries b JOIN proposals p ON json_extract(p.terms_json, '$.creditor.beneficiary_id') = b.beneficiary_id WHERE p.proposal_id = ?").get(q.id) as { b: string; id: string });
    db().prepare("UPDATE beneficiaries SET bic = 'PBNKDEFFXXX' WHERE beneficiary_id = ?").run(bic.id);
    expect((await fileOf(q.id))).toEqual([409, expect.stringMatching(/no longer the one on file: the file is not handed out again/)]);
    expect((await invoice(i.id)).own_bank).toMatchObject({ state: "filed", stopped: true });
    expect((await ask()).json).toMatchObject({ says: { en: expect.stringMatching(/bank has nothing of the file/) as string }, lines: [] });
    expect((await says(q.id, "paid").catch(() => ({ status: 409 }))).status).not.toBe(200);
    expect((await record(q.id, { answer: "not_paid", reason: REASON })).status).toBe(400); // no passkey
    expect(await says(q.id, "not_paid")).toMatchObject({ status: 200, json: { own_bank: { state: "given_back" } } });
    db().prepare("UPDATE beneficiaries SET bic = ? WHERE beneficiary_id = ?").run(bic.b, bic.id);
    expect((await fileOf(q.id))[0]).toBe(409);
    await c.env.engine!(A.id).sync();
    const held = await invoice(i.id) as Invoice & { findings: { code: string; level: string }[] };
    expect(held).toMatchObject({ status: "needs_review", proposal: null });
    expect(held.findings).toContainEqual(expect.objectContaining({ code: "bank_file_given_back", level: "review" }));
    // It waits for a person: no payment, also after a second look by code; then their passkey, and a new signature over a new file.
    expect((await pay(i.id, { from: "own_bank" })).status).toBe(409);
    await recheck(db(), { now: () => new Date() }, [i.id]);
    expect(await invoice(i.id)).toMatchObject({ status: "needs_review" });
    const note = "I looked at the bill and called the bank";
    expect((await c.req("POST", `/v1/engine/invoices/${i.id}/hold-cleared`, { key: A.session, body: { note } })).status).toBe(400);
    const cleared = await c.req("POST", `/v1/engine/invoices/${i.id}/hold-cleared`, { key: A.session, body: { note, ...(await boundProof(c, A.session, A.ownerPasskey, { action: "clear_hold", target: i.id, text: note })) } });
    expect(cleared.status, JSON.stringify(cleared.json)).toBe(200);
    expect(await invoice(i.id)).toMatchObject({ status: "ready" });
    const again = await pay(i.id, { from: "own_bank" });
    expect(again.status, JSON.stringify(again.json)).toBe(200);
    const n = again.json.proposal as Proposal;
    expect((await fileOf(n.id))[0]).toBe(404); // nothing before the signature
    expect((await sign(n)).status).toBe(200);
    expect((await fileOf(n.id))[0]).toBe(200);
    expect(db().prepare("SELECT COUNT(DISTINCT request_id) AS n FROM bank_files WHERE proposal_id IN (?, ?)").get(q.id, n.id)).toEqual({ n: 2 });
    // A ledger restored from before the give-back holds the old file as good: the register outside it knows the later one.
    const own = db().prepare("SELECT request_id FROM bank_files WHERE proposal_id = ?").get(q.id) as { request_id: string };
    const later = db().prepare("SELECT request_id FROM bank_files WHERE proposal_id = ?").get(n.id) as { request_id: string };
    db().prepare("UPDATE transfers SET status = 'CANCELLED' WHERE request_id = ?").run(later.request_id);
    db().prepare("UPDATE transfers SET status = 'FILED', failure_type = NULL WHERE request_id = ?").run(own.request_id);
    const filedAs = (pid: string) => db().prepare("UPDATE ap_invoices SET proposal_id = ? WHERE id = ?").run(pid, i.id);
    filedAs(q.id);
    expect(fileReadRefusal(db(), q.id, new Date())).toBeNull();
    expect(await fileOf(q.id)).toEqual([409, expect.stringMatching(/another payment of this bill was made after this file/)]);
    db().prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = 'bank_file_given_back' WHERE request_id = ?").run(own.request_id);
    db().prepare("UPDATE transfers SET status = 'FILED' WHERE request_id = ?").run(later.request_id);
    filedAs(n.id);
    expect((await fileOf(n.id))[0]).toBe(200);
  });

  it("a line without the supplier's account, answered with \"the bank paid it\": never \"not paid yet\", and the file stays closed", async () => {
    await fresh();
    const { inv: i, p: q } = await signedFile();
    expect((await fileOf(q.id))[0]).toBe(200);
    expect((await statement(nameless(q.id))).status).toBe(200);
    expect((await invoice(i.id)).own_bank).toMatchObject({ state: "check", flag: "iban_mismatch" });
    expect(await fileOf(q.id)).toEqual([409, expect.stringMatching(/until an owner has checked it/)]);
    expect((await says(q.id, "paid")).status).toBe(200);
    const after = await invoice(i.id);
    expect(after.own_bank).toMatchObject({ state: "confirmed" });
    expect(after.status_words).not.toMatch(/not paid yet|nog niet betaald/);
    expect(await fileOf(q.id)).toEqual([409, expect.stringMatching(/recorded that your bank paid this/)]);
  });

  it("only \"the bank did not pay it\" hands the same file out again, with a warning; the next line closes it", async () => {
    await fresh();
    const { inv: i, p: q } = await signedFile(), read = () => get(`/v1/engine/proposals/${q.id}/bank-file`);
    const first = (await read()).json.bank_file as { xml_sha256: string; warning?: string };
    expect(first.warning).toBeUndefined();
    expect((await statement(nameless(q.id))).status).toBe(200);
    expect((await says(q.id, "not_paid")).json.own_bank).toMatchObject({ state: "filed", reopened: true });
    const again = (await read()).json.bank_file as { xml_sha256: string; warning?: string };
    expect(again.xml_sha256).toBe(first.xml_sha256);
    expect(again.warning).toMatch(/may still hold this payment.*pay it twice/);
    // The bank had it after all.
    expect((await statement(lineOf(q.id, { STATUS: "PDNG", MSG_ID: "STMT-HELD", REF: "REF-HELD" }))).status).toBe(200);
    expect((await invoice(i.id)).own_bank).toMatchObject({ state: "pending" });
    expect(await fileOf(q.id)).toEqual([409, expect.stringMatching(/already shows this payment/)]);
  });

  it("a line from before the file was made, then the real booking: both answered, and the file never opens after \"paid\"", async () => {
    await fresh();
    const { inv: early, p: e } = await signedFile();
    expect((await statement(lineOf(e.id, { DAY: bankDay(-19), MSG_ID: "STMT-OLD", REF: "REF-OLD" }))).status).toBe(200);
    const i = await invoice(early.id);
    expect(i.own_bank).toMatchObject({ state: "check", flag: "booked_before_file", on: bankDay(-19) });
    expect(i.status).not.toBe("paid");
    // The bill may be paid already: its file is not handed out until an owner has looked.
    expect(await fileOf(e.id)).toEqual([409, expect.stringMatching(/until an owner has checked it/)]);
    expect((await says(e.id, "paid")).status).toBe(200);
    expect((await fileOf(e.id))[0]).toBe(409);
    expect((await statement(lineOf(e.id, { MSG_ID: "STMT-REAL", REF: "REF-REAL" }))).status).toBe(200);
    expect((await invoice(early.id)).own_bank).toMatchObject({ state: "check", flag: "duplicate_booking" });
    expect((await says(e.id, "paid")).json.own_bank).toMatchObject({ state: "confirmed" });
    expect((await fileOf(e.id))[0]).toBe(409);
  });

  it("a wrong \"did not pay\" is put right by another owner: closed for good, both answers on record, never the other way round", async () => {
    await fresh();
    const { inv: i, p: q } = await signedFile(), second = await addPerson(c, "northwind", A.session, "owner", "Olga");
    const by = async (said: Said) => record(q.id, { answer: said, reason: REASON, ...(await boundProof(c, second.session, second.passkey, { action: "clear_check", target: q.id, other: said, text: REASON })) }, second.session);
    expect((await statement(nameless(q.id))).status).toBe(200);
    expect((await says(q.id, "not_paid")).json.own_bank).toMatchObject({ state: "filed", reopened: true });
    // Open again for the same file only: no second file, no second payment on any route.
    expect((await fileOf(q.id))[0]).toBe(200);
    for (const from of [{ from: "own_bank" }, undefined]) expect((await pay(i.id, from)).status).toBe(409);
    await sign(q);
    expect(db().prepare("SELECT COUNT(*) AS n FROM bank_files WHERE proposal_id = ?").get(q.id)).toEqual({ n: 1 });
    expect(db().prepare("SELECT COUNT(*) AS n, MIN(status) AS s FROM transfers WHERE invoice_no = (SELECT invoice_no FROM transfers WHERE request_id = (SELECT request_id FROM bank_files WHERE proposal_id = ?))").get(q.id)).toEqual({ n: 1, s: "FILED" });

    expect((await by("paid")).json.own_bank).toMatchObject({ state: "confirmed" });
    expect(await fileOf(q.id)).toEqual([409, expect.stringMatching(/recorded that your bank paid this/)]);
    expect(db().prepare("SELECT answer, cleared_by FROM bank_statement_clears WHERE proposal_id = ? ORDER BY rowid").all(q.id)).toEqual([{ answer: "not_paid", cleared_by: A.owner }, { answer: "paid", cleared_by: second.id }]);
    expect(JSON.parse((db().prepare("SELECT payload_json AS j FROM audit_log WHERE event = 'bank_statement.check_cleared' ORDER BY seq DESC LIMIT 1").get() as { j: string }).j)).toMatchObject({ answer: "paid", corrects: "not_paid", by: second.id });
    // The log's own word on when it was last said to be unpaid, and when it was put right.
    expect((await c.req("POST", "/v1/engine/sync", { key: A.session })).status).toBe(200);
    const log = paymentLogOf(await readLog(new TenantDb(c.env.sql, A.id), BANK_EVENTS));
    expect(log.bankTold(q.id, false)).toBeTruthy(); expect(log.bankTold(q.id, true)! >= log.bankTold(q.id, false)!).toBe(true);
    for (const said of ["paid", "not_paid"] as const) expect((await c.req("POST", "/v1/engine/hold-actions/challenge", { key: A.session, body: { action: "clear_check", target: q.id, other: said, text: REASON } })).status).toBe(409);
    expect((await fileOf(q.id))[0]).toBe(409);
  });

  it("the words an owner signs promise the file again only when no other line keeps it closed", async () => {
    await fresh();
    const { inv: i, p: q } = await signedFile();
    const words = async () => ((await c.req("POST", "/v1/engine/hold-actions/challenge", { key: A.session, body: { action: "clear_check", target: q.id, other: "not_paid", text: REASON } })).json.says as { en: string; nl: string });
    expect((await statement(nameless(q.id))).status).toBe(200);
    expect((await invoice(i.id)).own_bank).toMatchObject({ state: "check", reopens: true });
    expect((await words()).en).toMatch(/can then be downloaded again/);
    expect((await statement(lineOf(q.id, { STATUS: "PDNG", MSG_ID: "STMT-P", REF: "REF-P" }))).status).toBe(200);
    expect((await invoice(i.id)).own_bank).not.toHaveProperty("reopens");
    const shut = await words();
    expect(shut.en).toMatch(/still shows this payment, or part of it, so its file is not handed out again/);
    expect(shut.nl).toMatch(/wordt niet opnieuw gegeven/);
    expect(`${shut.en} ${shut.nl}`).not.toMatch(/downloaded again|opnieuw gedownload/);
    expect((await says(q.id, "not_paid")).json.own_bank).toMatchObject({ state: "unpaid" });
    expect((await fileOf(q.id))[0]).toBe(409);
  });

  it("a part the bank paid keeps the file closed, and the words name a part, not another line", async () => {
    await fresh();
    const { p: q } = await signedFile();
    expect((await statement(lineOf(q.id, { AMOUNT: "0.01" }))).status).toBe(200);
    const says_ = (await c.req("POST", "/v1/engine/hold-actions/challenge", { key: A.session, body: { action: "clear_check", target: q.id, other: "not_paid", text: REASON } })).json.says as { en: string; nl: string };
    expect(says_.en).toMatch(/or part of it, so its file is not handed out again/); expect(says_.nl).toMatch(/of een deel ervan/);
    expect(`${says_.en} ${says_.nl}`).not.toMatch(/[Aa]nother line|[Aa]ndere regel/);
    expect((await says(q.id, "not_paid")).json.own_bank).toMatchObject({ state: "unpaid" });
    expect((await fileOf(q.id))[0]).toBe(409);
  });

  it("a line without Purser's reference and without an account, of the same amount: the bill and the download say it may be this payment", async () => {
    await fresh();
    const { inv: i, p: q } = await signedFile(), read = async () => (await get(`/v1/engine/proposals/${q.id}/bank-file`)).json.bank_file as { warning?: string };
    expect((await read()).warning).toBeUndefined();
    expect((await statement(nameless(q.id, { MSG_ID: "STMT-U", REF: "REF-U" }).replace(/<EndToEndId>[0-9a-f]{35}</, "<EndToEndId>NOTPROVIDED<"))).status).toBe(200);
    expect(await invoice(i.id)).toMatchObject({ own_bank: { state: "filed" }, unmatched_lines: [{ currency: "EUR", on: bankDay(), file: true }] });
    expect((await read()).warning).toMatch(/This may be this payment: ask your bank/);
  });

  it("a statement of another account is refused, and a pending line is not booked", async () => {
    expect((await statement(lineOf(p.id, { ACCOUNT: STRANGER_IBAN, MSG_ID: "STMT-OTHER" }))).status).toBe(400);
    expect((await invoice(inv.id)).own_bank).toMatchObject({ state: "filed" });
    expect((await statement(lineOf(p.id, { STATUS: "PDNG", MSG_ID: "STMT-PDNG" }))).status).toBe(200);
    expect((await invoice(inv.id)).own_bank).toMatchObject({ state: "pending" });
    // The bank has the file: it is not handed out for a second upload.
    expect(await fileOf(p.id)).toEqual([409, expect.stringMatching(/already shows this payment/)]);
  });

  it("the bank's own line, exactly as signed, says booked and on which day; the invoice and the payout row stay as they were", async () => {
    const status = (await invoice(inv.id)).status;
    expect((await statement(lineOf(p.id, { MSG_ID: "STMT-BOOK" }))).status).toBe(200);
    const i = await invoice(inv.id);
    expect(i.own_bank).toMatchObject({ state: "booked", on: bankDay() });
    expect(i.status).toBe(status);
    // The monthly report (cloud/src/monthlyDigest.ts) reads from this very row when Purser learned of it.
    const said = db().prepare("SELECT ts, payload_json FROM audit_log WHERE event = 'bank_statement.booked' ORDER BY seq DESC LIMIT 1").get() as { ts: string; payload_json: string };
    expect(JSON.parse(said.payload_json)).toMatchObject({ proposal_id: p.id });
    expect((await c.req("POST", "/v1/engine/sync", { key: A.session })).status).toBe(200);
    const log = paymentLogOf(await readLog(new TenantDb(c.env.sql, A.id), BANK_EVENTS));
    expect([log.bankTold(p.id, true), log.bankTold(p.id, false)]).toEqual([said.ts, null]);
    // Booked: the file is history, and a second upload is not invited.
    expect((await get(`/v1/engine/proposals/${p.id}/bank-file`)).json.error).toMatch(/^your bank's statement already shows this payment/);
    expect(db().prepare("SELECT status FROM transfers WHERE request_id = (SELECT request_id FROM bank_files WHERE proposal_id = ?)").get(p.id)).toEqual({ status: "FILED" });
  });
});

describe("a payment made by hand, without Purser's reference", () => {
  /** A debit as a person types it at the bank: no end-to-end id of Purser's. */
  const byHand = (i: Invoice, over: Record<string, string> = {}, text = "") => {
    const read = JSON.parse((db().prepare("SELECT reading_json AS j FROM ap_invoices WHERE id = ?").get(i.id) as { j: string }).j) as { iban: string };
    return fill(DEBIT, { E2E: "NOTPROVIDED", ACCOUNT: OWN_IBAN, AMOUNT: i.total, CREDITOR_IBAN: read.iban, MSG_ID: `HAND-${i.id}-${Object.values(over).join("")}${text}`, REF: `HAND-${i.id}-${Object.values(over).join("")}${text}`, DAY: bankDay(), ...over }).replace(/<Ustrd>RF18[^<]*/, `<Ustrd>${text}`);
  };
  it("shows beside the bill when account and amount agree, and books, clears and changes nothing", async () => {
    const i = await bill();
    // Refusals first: a cent more, another account, a day before the invoice, and one that is only pending.
    for (const over of [{ AMOUNT: "1.00" }, { CREDITOR_IBAN: STRANGER_IBAN }, { DAY: "2020-01-02" }, { STATUS: "PDNG" }] as Record<string, string>[]) {
      expect((await statement(byHand(i, over))).status, JSON.stringify(over)).toBe(200);
      expect((await invoice(i.id)).unmatched_lines, JSON.stringify(over)).toBeUndefined();
    }
    const was = await invoice(i.id), r = await statement(byHand(i));
    expect(((await r.json()) as { statement: { lines: { outcome: string }[] } }).statement.lines[0]!.outcome).toBe("unknown_end_to_end_id");
    const now = await invoice(i.id);
    expect(now).toEqual({ ...was, may_be_out: true, unmatched_lines: [{ amount: i.total, currency: "EUR", on: bankDay() }] });
    expect(now.status).toBe("ready");
    expect(db().prepare("SELECT COUNT(*) AS n FROM bank_statement_entries WHERE iban_sha256 IS NOT NULL AND length(iban_sha256) <> 64").get()).toEqual({ n: 0 });
    // The payment day gives it no box, and the route that makes a batch refuses it by the same rule (31 Dec 2026): alone 409, beside another one it is left out.
    const day = (await get("/v1/payday")).json as unknown as Record<"now" | "later" | "maybe", { id: string }[]>, batch = (ids: string[]) => c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: ids } });
    expect([day.maybe.some((r) => r.id === i.id), [...day.now, ...day.later].some((r) => r.id === i.id)]).toEqual([true, false]);
    expect(await batch([i.id])).toMatchObject({ status: 409, json: { code: "maybe_paid", not_planned: [{ id: i.id }] } }); expect((await invoice(i.id)).status).toBe("ready");
    // Home counts it under no "ready to pay": the company's own copy of the list knows the line, and no engine is asked for it (1 Jan 2027).
    expect((await c.req("POST", "/v1/engine/sync", { key: A.session })).status).toBe(200);
    const real = c.env.engine; c.env.engine = () => { throw new Error("a list asks no engine"); }; const list = (await get("/v1/invoices?limit=200")).json.items as unknown as (Invoice & { may_be_out?: true })[]; c.env.engine = real;
    const home = (runInNewContext(`const NL=false,isCn=()=>false,el=()=>null,S=null;${OUTSIDE_JS};${TODAY_JS};({homeCount})`) as { homeCount(m: object, items: object[]): { ready: Invoice[]; unsure: Invoice[] } }).homeCount({ scopes: ["admin", "ap"] }, list);
    expect(list.find((v) => v.id === i.id)).toMatchObject({ status: "ready", may_be_out: true, unmatched_lines: [{ amount: i.total }] }); expect([home.ready.some((v) => v.id === i.id), home.unsure.some((v) => v.id === i.id)]).toEqual([false, true]);
    // Another company of the same cloud sees nothing of it.
    const theirs = await bill(B);
    expect((await invoice(theirs.id, B)).unmatched_lines).toBeUndefined();
    // Whoever signs reads it too, on every page that shows the terms; it is not in what is signed.
    const p = (await pay(i.id, { from: "own_bank" })).json.proposal as Proposal;
    expect(p.warnings.join(" ")).toMatch(/A line we could not match: EUR [\d.,]+ on \d{4}-\d{2}-\d{2}\. Your bank statement shows a payment of this amount|Een regel die we niet konden koppelen: EUR [\d.,]+ op \d{4}-\d{2}-\d{2}\. Je bankafschrift toont een betaling van dit bedrag/);
    expect((db().prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(p.id) as { terms_json: string }).terms_json).not.toMatch(/could not match|niet konden koppelen/);
    // Paid under Purser's own reference after that: only a line that names the invoice's number still counts as a second payment.
    expect((await sign(p)).status).toBe(200);
    // Its file made, the pending one counts too: any of them may be this payment.
    expect((await invoice(i.id)).unmatched_lines).toEqual([1, 2].map(() => ({ amount: i.total, currency: "EUR", on: bankDay(), file: true })));
    expect((await statement(lineOf(p.id))).status).toBe(200);
    expect(await invoice(i.id)).toMatchObject({ own_bank: { state: "booked" } });
    expect((await invoice(i.id)).unmatched_lines).toBeUndefined();
    expect((await statement(byHand(i, {}, `invoice ${(now as unknown as { invoice_no: string }).invoice_no}`))).status).toBe(200);
    expect((await invoice(i.id)).unmatched_lines).toHaveLength(1);
  }, 60_000);
});

describe("what this route refuses before anything is filed", () => {
  const inv = { invoice_no: "X-1", vendor: "Bergtex Textil GmbH", amount: "10.00", currency: "EUR", due_date: "2026-12-30", iban: "DE89370400440532013000", bic: "COBADEFFXXX", reference: "X-1" };
  const rail = { findTransferByRequestIdStrict: () => { throw new Error("not asked"); } } as never;
  it("a bill agreed by negotiation, another currency, and the company's own account as payee", async () => {
    const plan = async (over: Partial<typeof inv>, negotiated?: object) => planFromOwnBank(db(), rail, { ...inv, ...over }, "text", negotiated as never);
    expect(await plan({}, { version: 1 })).toMatchObject({ kind: "escalated", reason: expect.stringMatching(/agreed by negotiation/) as string });
    expect(await plan({ currency: "USD" })).toMatchObject({ kind: "escalated", reason: expect.stringMatching(/is in EUR/) as string });
    expect(await plan({ iban: OWN_IBAN })).toMatchObject({ kind: "escalated", reason: expect.stringMatching(/your company's own account/) as string });
    expect(db().prepare("SELECT COUNT(*) AS n FROM invoices WHERE invoice_no = 'X-1'").get()).toEqual({ n: 0 });
  });

  it("a payee with no BIC on file: said in plain words, and nothing filed", async () => {
    db().prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method, details_json) VALUES ('ben-nobic', 'Nobic Supply B.V.', '3000', ?, '', 'EUR', 'LOCAL', '{}')").run(ibanSha(inv.iban));
    expect(await planFromOwnBank(db(), rail, { ...inv, vendor: "Nobic Supply B.V.", bic: "" }, "text", undefined)).toMatchObject({ kind: "escalated", reason: expect.stringMatching(/^Nobic Supply B\.V\. has no BIC on file, and a bank file needs one/) as string });
    expect(db().prepare("SELECT COUNT(*) AS n FROM invoices WHERE invoice_no = 'X-1'").get()).toEqual({ n: 0 });
  });

  it("an unknown way to pay is refused, not paid on the usual route", async () => {
    const i = await bill();
    expect((await pay(i.id, { from: "somewhere" })).status).toBe(400);
    expect((await pay(i.id, { form: "own_bank" })).status).toBe(400);
    // What was sent is read whatever its Content-Type says: never dropped for the usual route.
    const raw = (body: string, type?: string) => c.fetch(`${ORIGIN}/v1/engine/invoices/${i.id}/pay`, { method: "POST", headers: { authorization: `Bearer ${A.session}`, origin: ORIGIN, ...(type ? { "content-type": type } : {}) }, body: new TextEncoder().encode(body) });
    for (const [body, type] of [['{"from":"own_bank"}', undefined], ['{"from":"own_bank"}', "text/plain"], ["from=own_bank", "application/x-www-form-urlencoded"], ["{from", "application/json"], ["null", "application/json"], ['"own_bank"', "application/json"]] as const) {
      const r = await raw(body, type);
      expect(r.status, `${body} ${type}`).toBe(400);
    }
    expect(await invoice(i.id)).toMatchObject({ status: "ready", proposal: null });
  });
});

describe("with the cancel window of a real company", () => {
  it("the file is made when the window is over, not before and not never", async () => {
    const d = testCloud({ engine: true, tryIt: {}, secureDefaults: true, onLedger: (tenantId, l) => { ledgers.set(tenantId, l); } });
    d.env.retryDelayMs = 0; d.env.outbound = async () => new Response("{}", { status: 200 });
    d.env.alerts = { email: { name: "stand-in", send: async () => ({ ok: true, status: 200, retryable: false, providerRef: "em" }) }, testMoney: true };
    try {
      vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
      vi.setSystemTime(d.clock.now);
      const was = c; c = d;
      try {
        const T = await d.tenant("eastwind");
        await enrol(T);
        expect((await setAccount(T, OWN)).status).toBe(200);
        expect((await d.req("POST", "/v1/alerts/targets", { key: T.session, headers: await stepUpHeaders(d, T.session, T.ownerPasskey), body: { channel: "email", target: "cfo@example.com" } })).status).toBe(201);
        // A new approval key and a new payee wait too, by the same defaults: past both here.
        d.clock.now = new Date(d.clock.now.getTime() + 25 * 3_600_000); vi.setSystemTime(d.clock.now);
        T.session = await signIn(d, "eastwind", T.ownerPasskey);
        const { inv, p } = await planned(T);
        const a = await sign(p, T);
        expect(a.status, JSON.stringify(a.json)).toBe(200);
        expect(a.json.cooldown_until, JSON.stringify(a.json)).toBeTruthy();
        expect(a.json.message).toMatch(/then its file is made/);
        expect((await get(`/v1/engine/proposals/${p.id}/bank-file`, T.session)).status).toBe(404);
        d.clock.now = new Date(Date.parse(a.json.cooldown_until as string) + 1_000); vi.setSystemTime(d.clock.now);
        T.session = await signIn(d, "eastwind", T.ownerPasskey);
        await d.env.engine!(T.id).sync();
        const r = await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: T.session });
        expect([200, 409], JSON.stringify(r.json)).toContain(r.status);
        expect((await get(`/v1/engine/proposals/${p.id}/bank-file`, T.session)).status, JSON.stringify(r.json)).toBe(200);
        expect((await invoice(inv.id, T)).own_bank).toMatchObject({ state: "filed" });
      } finally { c = was; }
    } finally { vi.useRealTimers(); d.close(); }
  }, 120_000);
});
