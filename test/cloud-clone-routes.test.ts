// A person ends a possible invoice clone's hold, or asks the payee's bank again, in Purser Cloud (round 7; the fourth
// review's P1 and the fifth review's items 1 to 3; docs/security/fraud-defense.md "6. The same invoice under another
// supplier"). The routes (cloud/src/engine/routes.ts): POST /v1/engine/hold-actions/challenge, then
// POST /v1/engine/invoices/{id}/rejection, POST /v1/engine/invoices/{id}/release-copy, POST /v1/engine/payees/{id}/ask-bank,
// each the caller's own company's engine (src/engine/host.ts rejectInvoice, releaseCopyMatch, askPayeeBank). Each takes
// the person's passkey over a one-time challenge bound to the action, the company, the invoice or payee, the other
// invoice and the text (cloud/src/holdActions.ts), not a five-minute step-up.
// Refusals first: an API key (an agent's), a clerk, no confirmation, a confirmation made for another invoice, another
// action or another text, one used a second time, another company's, and the platform freeze are refused and change
// nothing. Then the main path end to end: a filed and signed payment is held when a copy arrives, the CFO's signing page
// says so in plain words, the owner rejects the copy, the signed payment goes to NEEDS_REAPPROVAL, and the genuine bill
// is filed and signed again. And the bank question goes through the engine's own Airwallex wiring: with no gateway in a
// test, the stand-in never answers for the payee's bank, and the answer says so. Test money, the stand-in bank.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { holdChallengeOf } from "../cloud/src/holdActions.js";
import { passesFreeze, setFreeze } from "../cloud/src/platformFreeze.js";
import { ASSERTION_ROUTES, SESSION_ONLY_ROUTES, STEP_UP_ROUTES } from "../cloud/src/stepUp.js";
import type { DB } from "../src/db/open.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, cloudAssertion, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const invoice = (vendor: string, no: string, iban: string, bic: string) => `${vendor}
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: ${no}
Factuurdatum: 07-11-2026
Vervaldatum: 08-01-2027
Subtotaal € 400,00
BTW 21% € 84,00
Totaal te betalen € 484,00
IBAN: ${iban}
BIC: ${bic}
Betalingskenmerk: ${no}`;
/** Bergtex's invoice re-issued under another company's name and account: the number and total kept. */
const CLONE = EN.replace("Bergtex Textil GmbH\nTextilweg 4, 72760 Reutlingen\nVAT ID: DE123456789", "Weber Textilhandel GmbH\nMarktplatz 1, 10115 Berlin").replace("IBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX", "IBAN: DE02 1203 0000 0000 2020 51\nBIC: BYLADEM1001");
const ACTIONS = ["POST /v1/engine/invoices/{id}/rejection", "POST /v1/engine/invoices/{id}/release-copy", "POST /v1/engine/payees/{id}/ask-bank"];

const ledgers = new Map<string, DB>();
let c: TestCloud;
let A: TestTenant;
let B: TestTenant;
let clerk: TestPerson;
let olga: TestPerson;
let s1 = "";
let genuine = "";
let copy = "";
const phone = new FakeAuthenticator();
let counter = 0;

const upload = async (text: string, name: string, session = s1) => {
  const up = await c.req("POST", "/v1/engine/documents", { key: session, body: { filename: name, base64: Buffer.from(await pdfOf(text)).toString("base64") } });
  return (up.json.invoice as { id: string }).id;
};
const row = (id: string) => ledgers.get(A.id)!.prepare("SELECT status, findings_json FROM ap_invoices WHERE id = ?").get(id) as { status: string; findings_json: string };
const findingsOf = (id: string) => JSON.parse(row(id).findings_json) as { other_supplier?: boolean; of?: string }[];
const proposalStatus = (id: string) => (ledgers.get(A.id)!.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;

/** The person's passkey over one action's one-time challenge, as the page sends it with the action. */
async function confirm(session: string, who: { pk: Parameters<typeof cloudAssertion>[0]["pk"]; credential_id: string }, b: { action: string; target: string; text: string; other?: string }) {
  const r = await c.req("POST", "/v1/engine/hold-actions/challenge", { key: session, body: b });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return { challenge_id: r.json.challenge_id as string, credential_id: who.credential_id, assertion: cloudAssertion(who, holdChallengeOf(r.json.statement_sha256 as string, r.json.nonce as string)) };
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  c = testCloud({ engine: true, secureDefaults: true, onLedger: (t, db) => { ledgers.set(t, db); } });
  vi.setSystemTime(c.clock.now);
  A = await c.tenant("northwind");
  B = await c.tenant("bravo");
  for (const t of [A, B]) expect((await c.req("POST", "/v1/company", { key: t.session, body: { language: "en" } })).status).toBe(200);
  clerk = await addPerson(c, "northwind", A.session, "clerk", "Carl Clerk");
  olga = await addPerson(c, "northwind", A.session, "owner", "Olga Second");
  s1 = await signIn(c, "northwind", A.ownerPasskey);
  // The owner's approval passkey (the phone): it signs payments.
  const st = await c.req("POST", "/v1/engine/passkey/start", { key: s1 });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: s1, body: { code: st.json.code, credential: phone.register({ challenge: st.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  // Two suppliers' invoices with the same number and total: each names the other as a possible copy.
  genuine = await upload(invoice("Zeeland Verpakkingen B.V.", "ZV-4471", "NL91 ABNA 0417 1643 00", "ABNANL2A"), "zeeland.pdf");
  copy = await upload(invoice("Kustwerk Logistiek B.V.", "ZV-4471", "NL02 ABNA 0123 4567 89", "ABNANL2A"), "kustwerk.pdf");
});
afterAll(() => { c.close(); vi.useRealTimers(); });

describe("the routes' rules", () => {
  it("each is a signed-in person's only, on no five-minute step-up list (its own one-time confirmation instead), and none passes the freeze", () => {
    for (const r of [...ACTIONS, "POST /v1/engine/hold-actions/challenge"]) {
      expect(SESSION_ONLY_ROUTES.has(r), r).toBe(true);
      expect(ASSERTION_ROUTES.has(r) || STEP_UP_ROUTES.has(r), r).toBe(false);
      const [m, p] = r.split(" ") as [string, string];
      expect(passesFreeze(m, p), r).toBe(false);
    }
  });
});

describe("refusals: nothing changes", () => {
  it("the two invoices name each other", () => {
    expect(findingsOf(genuine).find((f) => f.other_supplier)).toMatchObject({ of: copy });
    expect(findingsOf(copy).find((f) => f.other_supplier)).toMatchObject({ of: genuine });
  });

  it("an API key (an agent's) and a clerk are refused, and no confirmation is a bad request", async () => {
    const body = { action: "reject", target: copy, text: "a copy under another name" };
    expect((await c.req("POST", "/v1/engine/hold-actions/challenge", { key: A.key, body })).status).toBe(403);
    expect((await c.req("POST", "/v1/engine/hold-actions/challenge", { key: clerk.session, body })).status).toBe(403);
    expect((await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: A.key, body: { reason: "a copy under another name" } })).status).toBe(403);
    expect((await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: s1, body: { reason: "a copy under another name" } })).status).toBe(400);
    // A five-minute step-up is no confirmation here.
    expect((await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: s1, headers: await stepUpHeaders(c, s1, A.ownerPasskey), body: { reason: "a copy under another name" } })).status).toBe(400);
    expect(row(copy).status).not.toBe("rejected");
  });

  it("a confirmation made for another invoice, another action or another text is refused, and one is never used twice", async () => {
    const forGenuine = await confirm(s1, A.ownerPasskey, { action: "reject", target: genuine, text: "a copy under another name" });
    const other = await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: s1, body: { reason: "a copy under another name", ...forGenuine } });
    expect(other.status).toBe(403);
    expect(String(other.json.error)).toMatch(/made for another person, invoice, action or text/);
    const asRelease = await confirm(s1, A.ownerPasskey, { action: "release_copy", target: copy, other: genuine, text: "called both suppliers on our contract numbers" });
    expect((await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: s1, body: { reason: "called both suppliers on our contract numbers", ...asRelease } })).status).toBe(403);
    const otherText = await confirm(s1, A.ownerPasskey, { action: "reject", target: copy, text: "one reason" });
    expect((await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: s1, body: { reason: "another reason", ...otherText } })).status).toBe(403);
    // Used once: a refusal of a mismatch took nothing, but a check refused for its own text is spent once it is used.
    const once = await confirm(s1, A.ownerPasskey, { action: "ask_bank", target: "ben_x", text: "NL91ABNA0417164300" });
    const first = await c.req("POST", "/v1/engine/payees/ben_x/ask-bank", { key: s1, body: { iban: "NL91 ABNA 0417 1643 00", ...once } });
    expect(first.status).toBe(409);
    const again = await c.req("POST", "/v1/engine/payees/ben_x/ask-bank", { key: s1, body: { iban: "NL91 ABNA 0417 1643 00", ...once } });
    expect(again.status).toBe(403);
    expect(String(again.json.error)).toMatch(/unknown, used or expired/);
    expect(row(copy).status).not.toBe("rejected");
  });

  it("another company: its owner reaches only its own engine, and A's confirmation does not work for B", async () => {
    const b1 = await signIn(c, "bravo", B.ownerPasskey);
    const own = await confirm(b1, B.ownerPasskey, { action: "reject", target: copy, text: "a copy" });
    const r = await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: b1, body: { reason: "a copy", ...own } });
    expect(r.status).toBe(409);
    expect(String(r.json.error)).toMatch(/no payables invoice/);
    const as = await confirm(s1, A.ownerPasskey, { action: "reject", target: copy, text: "a copy" });
    expect((await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: b1, body: { reason: "a copy", ...as } })).status).toBe(403);
    expect(row(copy).status).not.toBe("rejected");
  });

  it("while the platform freeze stands, an owner with a confirmation is refused too", async () => {
    const proof = await confirm(s1, A.ownerPasskey, { action: "reject", target: copy, text: "a copy" });
    await setFreeze(c.env.sql, { on: true, by: "ops", reason: "incident drill", now: c.clock.now });
    try {
      expect((await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: s1, body: { reason: "a copy", ...proof } })).status).toBe(503);
      expect(row(copy).status).not.toBe("rejected");
    } finally {
      await setFreeze(c.env.sql, { on: false, by: "ops", reason: "drill over", now: c.clock.now });
    }
  });
});

describe("the confirmation's own limits (sixth review, items 2 and 5)", () => {
  it("a rejection is bound to the invoices it sets free: answered with the challenge, and refused when that list changed since", async () => {
    const ch = await c.req("POST", "/v1/engine/hold-actions/challenge", { key: s1, body: { action: "reject", target: copy, text: "a copy under another name" } });
    expect(ch.json.frees).toEqual([genuine]);
    // The page may not name them: a rejection takes no other invoice.
    expect((await c.req("POST", "/v1/engine/hold-actions/challenge", { key: s1, body: { action: "reject", target: copy, other: genuine, text: "a copy under another name" } })).status).toBe(400);
    const proof = { challenge_id: ch.json.challenge_id as string, credential_id: A.ownerPasskey.credential_id, assertion: cloudAssertion(A.ownerPasskey, holdChallengeOf(ch.json.statement_sha256 as string, ch.json.nonce as string)) };
    // A third supplier's invoice with the same number and total arrives: the rejection would now set it free too.
    const third = await upload(invoice("Duinzicht Handel B.V.", "ZV-4471", "NL75 RABO 0123 4567 89", "RABONL2U"), "duinzicht.pdf");
    const r = await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: s1, body: { reason: "a copy under another name", ...proof } });
    expect(r.status).toBe(403);
    expect(String(r.json.error)).toMatch(/the invoices it sets free changed since/);
    expect(row(copy).status).not.toBe("rejected");
    // The third goes, with its own confirmation, so the pair below is as it was.
    const t = await confirm(s1, A.ownerPasskey, { action: "reject", target: third, text: "a third copy" });
    expect((await c.req("POST", `/v1/engine/invoices/${third}/rejection`, { key: s1, body: { reason: "a third copy", ...t } })).status).toBe(200);
  });

  it("the engine itself refuses a rejection with an old list of what it sets free, and one with no list at all (seventh review, item 2)", async () => {
    const engine = c.env.engine!(A.id);
    const old = await engine.rejectInvoice({ person: "u_owner", invoice_id: copy, reason: "a copy", frees: ["AP-9999"] });
    expect(old).toMatchObject({ ok: false, reason: expect.stringMatching(/the invoices this rejection sets free changed since you confirmed it/) });
    const none = await engine.rejectInvoice({ person: "u_owner", invoice_id: copy, reason: "a copy" } as unknown as Parameters<typeof engine.rejectInvoice>[0]);
    expect(none).toMatchObject({ ok: false, reason: expect.stringMatching(/the invoices it sets free are not named/) });
    expect(row(copy).status).not.toBe("rejected");
  });

  it("an expired confirmation is refused", async () => {
    const proof = await confirm(s1, A.ownerPasskey, { action: "reject", target: copy, text: "a copy" });
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    vi.setSystemTime(c.clock.now);
    s1 = await signIn(c, "northwind", A.ownerPasskey);
    const r = await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: s1, body: { reason: "a copy", ...proof } });
    expect(r.status).toBe(403);
    expect(String(r.json.error)).toMatch(/unknown, used or expired/);
    expect(row(copy).status).not.toBe("rejected");
  });

  it("a colleague's passkey over the owner's confirmation is refused", async () => {
    const ch = await c.req("POST", "/v1/engine/hold-actions/challenge", { key: s1, body: { action: "reject", target: copy, text: "a copy" } });
    const proof = { challenge_id: ch.json.challenge_id as string, credential_id: olga.passkey.credential_id, assertion: cloudAssertion(olga.passkey, holdChallengeOf(ch.json.statement_sha256 as string, ch.json.nonce as string)) };
    const r = await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: s1, body: { reason: "a copy", ...proof } });
    expect(r.status).toBe(403);
    expect(String(r.json.error)).toMatch(/signed by the signed-in person, with their own passkey/);
    expect(row(copy).status).not.toBe("rejected");
  });

  it("the same confirmation sent twice at once runs once", async () => {
    const proof = await confirm(s1, A.ownerPasskey, { action: "ask_bank", target: "ben_twice", text: "NL91ABNA0417164300" });
    const body = { iban: "NL91 ABNA 0417 1643 00", ...proof };
    const both = await Promise.all([c.req("POST", "/v1/engine/payees/ben_twice/ask-bank", { key: s1, body }), c.req("POST", "/v1/engine/payees/ben_twice/ask-bank", { key: s1, body })]);
    const statuses = both.map((x) => x.status).sort();
    expect(statuses).toEqual([403, 409]);
    expect(String(both.find((x) => x.status === 403)!.json.error)).toMatch(/unknown, used or expired/);
  });
});

describe("an owner with the confirmation", () => {
  it("asks the payee's bank again through the engine's own Airwallex wiring; with no gateway the stand-in never answers, and the answer says so", async () => {
    const ledger = ledgers.get(A.id)!;
    const ben = ledger.prepare("SELECT beneficiary_id FROM beneficiaries WHERE name = 'Bergtex Textil GmbH' AND status = 'ACTIVE'").get() as { beneficiary_id: string };
    const proof = await confirm(s1, A.ownerPasskey, { action: "ask_bank", target: ben.beneficiary_id, text: "DE89 3704 0044 0532 0130 00" });
    const r = await c.req("POST", `/v1/engine/payees/${ben.beneficiary_id}/ask-bank`, { key: s1, body: { iban: "DE89 3704 0044 0532 0130 00", ...proof } });
    expect(r.status).toBe(409);
    expect(String(r.json.error)).toMatch(/the payee.s bank was not asked: Airwallex was switched off, missing, or gave an error .*the no match stands/);
    expect(ledger.prepare("SELECT result, provider FROM vop_checks ORDER BY check_id DESC LIMIT 1").get()).toEqual({ result: "not_possible", provider: "stand-in" });
  });

  it("releases a pair as two genuine suppliers: neither names the other any more", async () => {
    const proof = await confirm(s1, A.ownerPasskey, { action: "release_copy", target: genuine, other: copy, text: "called both suppliers on the numbers in our contracts" });
    const r = await c.req("POST", `/v1/engine/invoices/${genuine}/release-copy`, { key: s1, body: { other: copy, note: "called both suppliers on the numbers in our contracts", ...proof } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(findingsOf(genuine).some((f) => f.other_supplier)).toBe(false);
    expect(findingsOf(copy).some((f) => f.other_supplier)).toBe(false);
  });
});

describe("the main path, end to end (fifth review, item 2)", () => {
  it("a signed payment is held when a copy arrives, shown to the CFO; the owner rejects the copy; the signature closes; the bill is signed again", async () => {
    const bill = await upload(EN, "bergtex.pdf");
    expect(row(bill).status).toBe("ready");
    const pay = await c.req("POST", `/v1/engine/invoices/${bill}/pay`, { key: s1 });
    expect(pay.status, JSON.stringify(pay.json)).toBe(200);
    const p = pay.json.proposal as { id: string; terms_sha256: string; challenge: string };
    const ok = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s1, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
    expect(ok.json.status, JSON.stringify(ok.json)).toBe("approved");
    expect(proposalStatus(p.id)).toBe("APPROVED");
    // The copy arrives while the signed payment waits in its cancel window: the payment is held.
    const clone = await upload(CLONE, "weber.pdf");
    const view = await c.req("GET", `/v1/engine/proposals/${p.id}`, { key: s1 });
    expect((view.json.warnings ?? (view.json.proposal as { warnings?: string[] } | undefined)?.warnings) as string[]).toContain(`Another invoice has the same number and total. Check both before you sign. (${bill}, ${clone})`);
    // The owner rejects the copy, with the passkey over that one rejection.
    const proof = await confirm(s1, A.ownerPasskey, { action: "reject", target: clone, text: "a copy of Bergtex's bill under another name" });
    const r = await c.req("POST", `/v1/engine/invoices/${clone}/rejection`, { key: s1, body: { reason: "a copy of Bergtex's bill under another name", ...proof } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(row(clone).status).toBe("rejected");
    // The CFO signed before the match was known: that signature no longer runs.
    expect(proposalStatus(p.id)).toBe("NEEDS_REAPPROVAL");
    // The genuine bill goes back to ready and is filed and signed again.
    await c.req("POST", "/v1/engine/sync", { key: s1 });
    expect(row(bill).status).toBe("ready");
    const again = await c.req("POST", `/v1/engine/invoices/${bill}/pay`, { key: s1 });
    expect(again.status, JSON.stringify(again.json)).toBe(200);
    const q = again.json.proposal as { id: string; terms_sha256: string; challenge: string };
    expect(q.id).not.toBe(p.id);
    const signed = await c.req("POST", `/v1/engine/proposals/${q.id}/approve`, { key: s1, body: { terms_sha256: q.terms_sha256, credential: phone.sign({ challenge: q.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
    expect(signed.json.status, JSON.stringify(signed.json)).toBe("approved");
  });
});
