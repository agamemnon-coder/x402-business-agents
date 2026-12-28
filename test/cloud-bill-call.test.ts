// A note of a call about a bill held for its bank account (24 Dec 2026, src/policy/billCall.ts), through Purser Cloud's
// routes and a real company's engine. Refusals first, because this stands next to the money path: a "yes" noted here pays
// nothing, ends no hold, adds no payee and is not the call-back a later payment needs; a number the bill brought, a
// person without the right, someone else's key, another statement, a replay and another company are refused; and nothing
// that decides a payment imports the file. Then what it does: a "no" is named on every later bill with that account.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import type { DB } from "../src/db/open.js";
import { BILL_CALL_CODES } from "../cloud/src/engine/routes.js";
import { BILL_CALL_OUTCOMES, BILL_CALL_TAG, recordBillCall, recordWithdrawal } from "../src/policy/billCall.js";
import { CALLBACK_TAG, standingConfirmation } from "../src/policy/callbackVerify.js";
import { applyModelList } from "../src/passkey/pqSecurityKeyLeg.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, listedSession, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const euro = (n: number) => n.toFixed(2).replace(".", ",");
/** Each bill has a total of its own, so none looks like a copy of another. */
const net = (no: string) => 400 + 100 * Number(no.replace(/\D/g, ""));
const invoice = (vendor: string, no: string, iban: string, bic: string, more = "") => `${vendor}
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: ${no}
Factuurdatum: 07-11-2026
Vervaldatum: 08-01-2027
Subtotaal € ${euro(net(no))}
BTW 21% € ${euro(net(no) * 0.21)}
Totaal te betalen € ${euro(net(no) * 1.21)}
IBAN: ${iban}
BIC: ${bic}
Betalingskenmerk: ${no}${more}`;
const MOVED = "\nLet op: onze bankgegevens zijn gewijzigd. Vragen? Bel 0113 555 0199.";
const ZEELAND = "Zeeland Verpakkingen B.V.", KUSTWERK = "Kustwerk Logistiek B.V.";
const NEW_IBAN = "NL91 ABNA 0417 1643 00", OTHER_IBAN = "NL39 RABO 0300 0652 64";
const KNOWN = "+31 113 555 0142";

const onBill = async (session: string, pk: Parameters<typeof stepUpHeaders>[2], bill: string, value: string, ref?: string, vendor = ZEELAND, kind = "phone") =>
  c.req("POST", "/v1/engine/supplier-contacts", { key: session, headers: await stepUpHeaders(c, session, pk), body: { vendor, kind, value, source: "master_data", bill, ...(ref ? { source_ref: ref } : {}) } });

const ledgers = new Map<string, DB>();
let c: TestCloud, A: TestTenant, B: TestTenant, olga: TestPerson, clerk: TestPerson, viewer = "", viewerId = "", s1 = "", s2 = "";
const phone = new FakeAuthenticator(), olgaKey = new FakeAuthenticator(), bKey = new FakeAuthenticator();
let counter = 0;
const sign = (k: FakeAuthenticator, challenge: string) => k.sign({ challenge, origin: ORIGIN, rpId: RP, counter: ++counter });
const db = () => ledgers.get(A.id)!;

async function later(min: number): Promise<void> {
  c.clock.now = new Date(c.clock.now.getTime() + min * 60_000);
  vi.setSystemTime(c.clock.now);
  s1 = await signIn(c, "northwind", A.ownerPasskey);
  s2 = await signIn(c, "northwind", olga.passkey);
  clerk.session = await signIn(c, "northwind", clerk.passkey);
  viewer = await listedSession(c, { tenantId: A.id, userId: viewerId, role: "viewer" });
  B.session = await signIn(c, "bravo", B.ownerPasskey);
}
async function enrol(session: string, k: FakeAuthenticator, by?: FakeAuthenticator): Promise<number> {
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: session });
  const credential = k.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP });
  const first = await c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential } });
  if (first.status !== 409 || !by) return first.status;
  return (await c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential, endorsement: sign(by, (first.json.endorse as { challenge: string }).challenge) } })).status;
}

const addNumber = async (value: string, ref?: string, vendor = ZEELAND) =>
  (await c.req("POST", "/v1/engine/supplier-contacts", { key: s1, headers: await stepUpHeaders(c, s1, A.ownerPasskey), body: { vendor, kind: value.includes("@") ? "email" : "phone", value, source: "contract", ...(ref ? { source_ref: ref } : {}) } })).json.contact as { contact_id: string };
async function upload(vendor: string, no: string, iban: string, more = "", session = s1): Promise<{ id: string; status: string }> {
  const up = await c.req("POST", "/v1/engine/documents", { key: session, body: { filename: `${no}.pdf`, base64: Buffer.from(await pdfOf(invoice(vendor, no, iban, "ABNANL2A", more))).toString("base64") } });
  return up.json.invoice as { id: string; status: string };
}
async function newSupplier(vendor: string, no: string, iban: string, bic: string, apId: string): Promise<void> {
  const up = await c.req("POST", "/v1/engine/documents", { key: s1, body: { filename: `${no}.pdf`, base64: Buffer.from(await pdfOf(invoice(vendor, no, iban, bic))).toString("base64") } });
  expect(up.json.invoice, JSON.stringify(up.json)).toMatchObject({ id: apId, status: "needs_vendor" });
  const sup = await c.req("POST", `/v1/engine/invoices/${apId}/supplier`, { key: s1, body: { how: "Called the finance desk on the number in our 2025 framework contract", street: "Havenweg 1", city: "Vlissingen", postcode: "4381 AA" } });
  expect(sup.status, JSON.stringify(sup.json)).toBe(201);
  const add = sup.json.proposal as { id: string; terms_sha256: string; challenge: string };
  expect((await c.req("POST", `/v1/engine/proposals/${add.id}/approve`, { key: s1, body: { terms_sha256: add.terms_sha256, credential: sign(phone, add.challenge) } })).json.status).toBe("cosigned");
  // The portal's seal (cloud/src/consolePayment.ts sealStateOf) reads who signed from here: this person's own key, and not the next one's.
  const by = ((await c.req("GET", `/v1/engine/proposals/${add.id}`, { key: s2 })).json.proposal as { cosigned_by?: string[] }).cosigned_by!;
  const keysOf = async (key: string) => ((await c.req("GET", "/v1/engine", { key })).json.my_passkeys as { credential_id: string }[]).map((k) => k.credential_id);
  expect(by).toHaveLength(1);
  expect(await keysOf(s1)).toContain(by[0]);
  expect(await keysOf(s2)).not.toContain(by[0]);
  expect((await c.req("POST", `/v1/engine/proposals/${add.id}/approve`, { key: s2, body: { terms_sha256: add.terms_sha256, credential: sign(olgaKey, add.challenge) } })).json.status).toBe("approved");
}

async function approvedPayment(apId: string): Promise<string> {
  const pay = await c.req("POST", `/v1/engine/invoices/${apId}/pay`, { key: s1 });
  expect(pay.status, JSON.stringify(pay.json)).toBe(200);
  const p = pay.json.proposal as { id: string; kind: string; terms_sha256: string; challenge: string };
  expect(p.kind).toBe("supplier_payment");
  const ok = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s2, body: { terms_sha256: p.terms_sha256, credential: sign(olgaKey, p.challenge) } });
  expect(ok.json).toMatchObject({ status: "approved", cooldown_until: expect.any(String) });
  return p.id;
}

/** An ECDSA P-256 signature (DER) as its high-S twin: (r, n - s), as valid, with other bytes. */
function highS(sigB64u: string): string {
  const N = BigInt("0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551");
  const der = Buffer.from(sigB64u, "base64url");
  const rLen = der[3]!;
  const r = der.subarray(4, 4 + rLen);
  const sLen = der[5 + rLen]!;
  const s = BigInt(`0x${der.subarray(6 + rLen, 6 + rLen + sLen).toString("hex")}`);
  let hex = (N - s).toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  let s2b = Buffer.from(hex, "hex");
  if (s2b[0]! & 0x80) s2b = Buffer.concat([Buffer.from([0]), s2b]);
  const body = Buffer.concat([Buffer.from([0x02, r.length]), r, Buffer.from([0x02, s2b.length]), s2b]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]).toString("base64url");
}

interface Bill { invoice_id: string; vendor: string; account_last4: string; contacts: { contact_id: string }[]; notes: { note_id: string; outcome: string; person: string; stands: boolean; invoice_id: string }[]; denied: { vendor: string; invoice_id: string } | null }
const bills = async (key = s1) => (await c.req("GET", "/v1/engine/bill-calls", { key })).json.bills as Bill[];
const bill = async (id: string) => (await bills()).find((b) => b.invoice_id === id);
const statement = (key: string, id: string, contact: string, outcome = "THEIRS") => c.req("GET", `/v1/engine/bill-calls/${id}/statement?contact=${contact}&outcome=${outcome}`, { key });
const note = (key: string, id: string, body: Record<string, unknown>) => c.req("POST", `/v1/engine/bill-calls/${id}/note`, { key, body });
const said = async (key: string, k: FakeAuthenticator, id: string, contact: string, outcome: string) => {
  const st = await statement(key, id, contact, outcome);
  expect(st.status, JSON.stringify(st.json)).toBe(200);
  return note(key, id, { contact_id: contact, outcome, recorded_at: st.json.recorded_at, credential: sign(k, st.json.challenge as string) });
};
const view = async (id: string) => ((await c.req("GET", "/v1/engine/invoices", { key: s1 })).json.items as Record<string, unknown>[]).find((i) => i.id === id)!;
const count = (table: string) => { try { return (db().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n; } catch { return 0; } };

let held = "", before: { contact_id: string }, other = "";
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  c = testCloud({ engine: true, secureDefaults: true, onLedger: (t, d) => { ledgers.set(t, d); } });
  vi.setSystemTime(c.clock.now);
  A = await c.tenant("northwind");
  B = await c.tenant("bravo");
  for (const t of [A, B]) expect((await c.req("POST", "/v1/company", { key: t.session, body: { language: "en" } })).status).toBe(200);
  olga = await addPerson(c, "northwind", A.session, "owner", "Olga Second");
  clerk = await addPerson(c, "northwind", A.session, "clerk", "Carl Clerk");
  viewerId = (await c.req("POST", "/v1/users", { key: A.session, body: { display_name: "Vera Viewer", role: "viewer" } })).json.id as string;
  expect(await enrol(A.session, phone)).toBe(200);
  expect(await enrol(olga.session, olgaKey, phone)).toBe(200);
  expect(await enrol(B.session, bKey)).toBe(200);
  await later(73 * 60);
  before = await addNumber(KNOWN);
  await later(1);
  const up = await upload(ZEELAND, "ZV-1", NEW_IBAN, MOVED);
  held = up.id;
  expect(up.status).toBe("needs_review");
  await later(1);
});
afterAll(() => { c.close(); vi.useRealTimers(); });

describe("a note of a call about a held bill: what is refused", () => {
  it("only a bill held for its account, with a number the company already had; the codes and the tag are its own", async () => {
    expect([...BILL_CALL_CODES]).toEqual([...BILL_CALL_OUTCOMES]);
    expect(BILL_CALL_TAG).not.toBe(CALLBACK_TAG);
    expect((await view(held)).hold).toMatchObject({ next: "callback" });
    expect(await bills()).toEqual([expect.objectContaining({ invoice_id: held, vendor: ZEELAND, account_last4: "4300", contacts: [expect.objectContaining({ contact_id: before.contact_id })], notes: [], denied: null })]);
    // A bill that only waits for its supplier is not held for its account.
    const plain = await upload(KUSTWERK, "KW-1", OTHER_IBAN);
    other = plain.id;
    const k = await addNumber("+31 113 555 0177", "Raamovereenkomst 2025", KUSTWERK);
    const st = await statement(s1, plain.id, k.contact_id);
    expect(st.status).toBe(403);
    expect(st.json.error).toMatch(/is not held for its bank account/);
    // Another supplier's number, and one nobody has.
    expect((await statement(s1, held, k.contact_id)).status).toBe(403);
    expect((await statement(s1, held, "K-9999")).status).toBe(403);
    expect((await statement(s1, "AP-9999", before.contact_id)).status).toBe(404);
  });

  it("a number put on file after the bill: refused when the bill prints it, without a place, or with a bill or a mail as the place; an e-mail never", async () => {
    for (const [value, ref, why] of [
      ["0113 555 0199", "Raamovereenkomst 2025", /printed on/], ["+31 113 555 0151", undefined, /without a place it was found/],
      ["+31 113 555 0152", "de factuur", /without a place it was found/], ["+31 113 555 0153", "in an e-mail", /without a place it was found/], ["info@zeeland.example", "contract 2025", /an e-mail is no call/],
    ] as const) {
      const k = await addNumber(value, ref), st = await statement(s1, held, k.contact_id);
      expect(st.status, value).toBe(403);
      expect(st.json.error, value).toMatch(why);
    }
    expect((await bill(held))!.contacts.map((x) => x.contact_id)).toEqual([before.contact_id]);
    const good = await addNumber("+31 113 555 0154", "Raamovereenkomst 2025");
    expect((await bill(held))!.contacts.map((x) => x.contact_id)).toEqual([before.contact_id, good.contact_id]);
  });

  it("a number typed on the card that may not be used is not stored; one from before this bill but after the first bill with that account is no number from before", async () => {
    const n = count("supplier_contacts");
    for (const [value, ref, why, vendor, kind] of [
      ["0113 555 0199", "Raamovereenkomst 2025", /printed on/], ["+31 113 555 0161", undefined, /without a place it was found/], ["+31 113 555 0162", "in an e-mail", /without a place it was found/],
      ["+31 113 555 0163", "de factuur", /without a place it was found/], ["+31 113 555 0164", "contract 2025", /is Kustwerk/, KUSTWERK], ["info@zeeland.example", "contract 2025", /an e-mail is no call/, ZEELAND, "email"],
    ] as [string, string | undefined, RegExp, string?, string?][]) {
      const r = await onBill(s1, A.ownerPasskey, held, value, ref, vendor, kind);
      expect([r.status, r.json.code], value).toEqual([409, "not_usable"]);
      expect(r.json.error, value).toMatch(why);
    }
    expect((await onBill(s1, A.ownerPasskey, "AP-9999", "+31 113 555 0165", "contract 2025")).status).toBe(404);
    expect((await onBill(s1, A.ownerPasskey, other, "+31 113 555 0165", "contract 2025", KUSTWERK)).json.error).toMatch(/is not held for its bank account/);
    expect(count("supplier_contacts")).toBe(n);
    // K-… "without a place" was put on file above, after the first bill: a later bill with the account does not make it older.
    await later(1);
    const next = await upload(ZEELAND, "ZV-8", NEW_IBAN, MOVED);
    const numbers = db().prepare("SELECT contact_id FROM supplier_contacts WHERE vendor = ? AND kind = 'phone' AND (source_ref IS NULL OR source_ref LIKE '%mail%') AND contact_id <> ?").all(ZEELAND, before.contact_id) as { contact_id: string }[];
    expect(numbers.length).toBeGreaterThan(0);
    for (const k of numbers) expect((await statement(s1, next.id, k.contact_id)).json.error, k.contact_id).toMatch(new RegExp(`put on file after ${held} came`));
    const own = await c.req("GET", `/v1/engine/bill-calls/${next.id}`, { key: s1 });
    expect((own.json.bill as Bill).contacts.map((x) => x.contact_id)).toEqual((await bill(held))!.contacts.map((x) => x.contact_id));
    expect((await c.req("GET", `/v1/engine/bill-calls/${other}`, { key: s1 })).json).toEqual({ bill: null });
    expect((await c.req("GET", `/v1/engine/bill-calls/${next.id}`, { key: A.key })).status).toBe(403);
  });

  it("whoever has no right to do call-backs: a key, a viewer, a clerk without a passkey here, another person's key, an agent", async () => {
    const st = await statement(s2, held, before.contact_id);
    const body = { contact_id: before.contact_id, outcome: "THEIRS", recorded_at: st.json.recorded_at, credential: sign(olgaKey, st.json.challenge as string) };
    for (const key of [A.key, viewer]) {
      expect((await c.req("GET", "/v1/engine/bill-calls", { key })).status).toBe(403);
      expect((await statement(key, held, before.contact_id)).status).toBe(403);
      expect((await note(key, held, body)).status).toBe(403);
    }
    expect((await statement(clerk.session, held, before.contact_id)).json.error).toMatch(/you hold no approval passkey/);
    // Olga's own signed note, sent by the clerk and by the other owner.
    for (const key of [clerk.session, s1]) expect((await note(key, held, body)).json).toMatchObject({ code: "refused", error: expect.stringMatching(/not signed with an approval passkey of yours/) });
    expect(() => recordBillCall(db(), {}, "x", "treasury" as never)).toThrow(/only a person notes a call/);
    expect(count("bill_calls")).toBe(0);
  });

  it("another outcome, another bill, another number, the call-back's own signature, an old statement and free text", async () => {
    const st = await statement(s2, held, before.contact_id, "NO_ANSWER"), at = st.json.recorded_at as string;
    const cred = () => sign(olgaKey, st.json.challenge as string);
    expect((await note(s2, held, { contact_id: before.contact_id, outcome: "THEIRS", recorded_at: at, credential: cred() })).status).toBe(403);
    const second = (await bill(held))!.contacts[1]!.contact_id;
    expect((await note(s2, held, { contact_id: second, outcome: "NO_ANSWER", recorded_at: at, credential: cred() })).status).toBe(403);
    const twin = await upload(ZEELAND, "ZV-2", NEW_IBAN, MOVED);
    expect((await note(s2, twin.id, { contact_id: before.contact_id, outcome: "NO_ANSWER", recorded_at: at, credential: cred() })).status).toBe(403);
    expect((await note(s2, held, { contact_id: before.contact_id, outcome: "NO_ANSWER", recorded_at: at, credential: cred(), note: "they said it is fine" })).status).toBe(400);
    expect((await note(s2, held, { contact_id: before.contact_id, outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: at, credential: cred() })).status).toBe(400);
    await later(16);
    expect((await note(s2, held, { contact_id: before.contact_id, outcome: "NO_ANSWER", recorded_at: at, credential: cred() })).json.error).toMatch(/sign a fresh one/);
    expect(count("bill_calls")).toBe(0);
  });

  it("another company sees none of it and notes nothing, also with a signed note of this one", async () => {
    expect(await bills(B.session)).toEqual([]);
    expect((await statement(B.session, held, before.contact_id)).status).toBe(404);
    const st = await statement(s2, held, before.contact_id);
    expect((await note(B.session, held, { contact_id: before.contact_id, outcome: "THEIRS", recorded_at: st.json.recorded_at, credential: sign(olgaKey, st.json.challenge as string) })).status).toBe(404);
    expect((await c.req("POST", "/v1/engine/bill-calls/" + held + "/note", { key: B.session, body: { contact_id: before.contact_id, outcome: "THEIRS", recorded_at: st.json.recorded_at, credential: sign(bKey, st.json.challenge as string) } })).status).toBe(404);
  });
});

describe("a yes is a note and nothing else", () => {
  it("the bill stays held and cannot be paid, no payee, no task, no confirmation; the same signature is never taken twice", async () => {
    const was = await view(held), had = ["proposals", "beneficiaries", "payee_adds", "payee_changes", "payee_cooling", "callback_tasks", "callback_restarts"].map((t) => [t, count(t)]);
    const st = await statement(s2, held, before.contact_id), credential = sign(olgaKey, st.json.challenge as string);
    const body = { contact_id: before.contact_id, outcome: "THEIRS", recorded_at: st.json.recorded_at, credential };
    const r = await note(s2, held, body);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json).toMatchObject({ approves: false, bill: { invoice_id: held, notes: [{ outcome: "THEIRS", stands: true, invoice_id: held }], denied: null } });
    expect((await note(s2, held, body)).json.error).toMatch(/already used/);
    const twin = { ...credential, response: { ...credential.response, signature: highS(credential.response.signature) } };
    expect((await note(s2, held, { ...body, credential: twin })).json.error).toMatch(/already used/);
    expect(count("bill_calls")).toBe(1);

    expect(await view(held)).toEqual(was);
    expect(["proposals", "beneficiaries", "payee_adds", "payee_changes", "payee_cooling", "callback_tasks", "callback_restarts"].map((t) => [t, count(t)])).toEqual(had);
    expect((await c.req("POST", `/v1/engine/invoices/${held}/pay`, { key: s1 })).status).toBe(409);
    expect(standingConfirmation(db(), ZEELAND, ibanSha(NEW_IBAN))).toEqual({ problem: null });
    // No number and no name in what the note keeps (three digits alone stand in a hash now and then).
    const row = JSON.stringify(db().prepare("SELECT * FROM bill_calls").get());
    expect(row).not.toMatch(/113[^0-9a-z]{0,2}555|Olga|0417164300/);
  });

  it("a payment later to that very account is still refused until its own call-back", async () => {
    const n = (db().prepare("SELECT MAX(CAST(substr(id, 4) AS INTEGER)) AS n FROM ap_invoices").get() as { n: number }).n + 1, id = `AP-${String(n).padStart(4, "0")}`;
    await newSupplier(ZEELAND, "ZV-3", NEW_IBAN, "ABNANL2A", id);
    const paid = await approvedPayment(id);
    await later(11);
    const rel = await c.req("POST", `/v1/engine/proposals/${paid}/release`, { key: s1, headers: await stepUpHeaders(c, s1, A.ownerPasskey) });
    expect(rel.json.settled).toMatchObject({ transfer_status: null, error: expect.stringMatching(/call-back: .*has no call-back confirmed on a known contact/) });
    const q = (await c.req("GET", "/v1/engine/callbacks", { key: s1 })).json as { tasks: unknown[]; done: unknown[]; waiting: { vendor: string }[] };
    expect(q).toMatchObject({ tasks: [], done: [], waiting: [expect.objectContaining({ vendor: ZEELAND })] });
  });

  it("nothing that decides a payment imports the note: only the engine's own view and its methods do, and the route that names the notes in an erasure", () => {
    const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? (f === "node_modules" ? [] : files(p)) : /\.ts$/.test(f) ? [p] : []; });
    const using = [...files("src"), ...files("cloud/src")].filter((f) => /policy\/billCall\.js|\.\/billCall\.js|\bbill_calls\b/.test(readFileSync(f, "utf8").replace(/^\s*(\/\/|\/?\*).*$/gm, "")));
    // The two in src/db make the table and keep the note's account as its mark (src/db/accountConvert.ts); they read no note.
    expect(using.sort()).toEqual(["cloud/src/engine/api.ts", "cloud/src/engine/routes.ts", "src/compliance/gdpr.ts", "src/db/accountConvert.ts", "src/db/billCallTables.ts", "src/engine/callbacks.ts", "src/engine/host.ts", "src/policy/billCall.ts"]);
  });
});

describe("a no is withdrawn by another owner only", () => {
  const ask = (key: string, id: string, n: string) => c.req("GET", `/v1/engine/bill-calls/${id}/withdrawal?note=${n}`, { key });
  const post = (key: string, id: string, body: Record<string, unknown>) => c.req("POST", `/v1/engine/bill-calls/${id}/withdraw`, { key, body });
  let no = "";
  it("not by who noted it, a clerk, a key, a viewer, another company; not another kind of note, and not with another signature", async () => {
    const r = await said(s2, olgaKey, held, before.contact_id, "NOT_THEIRS");
    no = r.json.note_id as string;
    expect((await view(held)).account_denied).toMatchObject({ note_id: no, vendor: ZEELAND, person: expect.stringContaining("Olga") });
    expect((await ask(s2, held, no)).json.error).toMatch(/whoever noted this does not withdraw it/);
    for (const key of [clerk.session, A.key, viewer]) expect((await ask(key, held, no)).status).toBe(403);
    // The same person as CFO: signs payments, and still withdraws no note.
    const as = (role: string) => c.env.sql.run("UPDATE users SET role = ? WHERE id = ?", [role, viewerId]);
    await as("cfo");
    const cfo = await ask(await listedSession(c, { tenantId: A.id, userId: viewerId, role: "cfo" }), held, no);
    await as("viewer");
    expect([cfo.status, cfo.json.error]).toEqual([403, expect.stringMatching(/only an owner withdraws/)]);
    expect((await ask(B.session, held, no)).status).toBe(404);
    expect((await ask(s1, held, "BC-0001")).json.error).toMatch(/only a "this is not our account"/);
    expect((await ask(s1, other, no)).json.error).toMatch(/no note .* about the account on/);
    const st = await ask(s1, held, no), at = st.json.recorded_at as string, body = { note_id: no, recorded_at: at };
    expect(st.json.statement).toMatchObject({ scheme: "purser/bill-call-withdraw/v1", tenant_id: A.id, note_id: no });
    // Olga signs the owner's statement herself, and sends the owner's.
    expect((await post(s2, held, { ...body, credential: sign(olgaKey, st.json.challenge as string) })).json.error).toMatch(/whoever noted this/);
    expect((await post(s2, held, { ...body, credential: sign(phone, st.json.challenge as string) })).json.error).toMatch(/passkey of yours/);
    const wrong = await statement(s1, held, before.contact_id, "NOT_THEIRS");
    expect((await post(s1, held, { ...body, credential: sign(phone, wrong.json.challenge as string) })).status).toBe(403);
    expect((await post(clerk.session, held, { ...body, credential: sign(phone, st.json.challenge as string) })).status).toBe(403);
    // Olga erased and invited again would have another key and no name to compare: refused while who noted it is not known.
    const label = (db().prepare("SELECT k.label FROM passkeys k JOIN bill_calls b ON b.credential_id = k.credential_id WHERE b.note_id = ?").get(no) as { label: string }).label, name = (x: string) => db().prepare("UPDATE passkeys SET label = ? WHERE credential_id = (SELECT credential_id FROM bill_calls WHERE note_id = ?)").run(x, no);
    name("[erased]");
    expect((await ask(s1, held, no)).json.error).toMatch(/was erased since/);
    expect((await post(s1, held, { ...body, credential: sign(phone, st.json.challenge as string) })).json.error).toMatch(/was erased since/);
    name(label);
    expect(() => recordWithdrawal(db(), {}, "x", "treasury" as never)).toThrow(/only a person withdraws/);
    expect(count("bill_call_withdrawals")).toBe(0);
    expect((await view(held)).account_denied).not.toHaveProperty("withdrawn");
  });

  it("not with a key of a kind reported unsafe (src/passkey/modelStatus.ts): it takes no no back and notes no yes", async () => {
    const MODEL = "6a5f1c3e-1111-4222-8333-444455556666", list = (n: number, off: boolean) => applyModelList(db(), { no: n, nextUpdate: "2027-02-01", models: off ? [{ aaguid: MODEL, status: "REVOKED", description: "Bad Key 5" }] : [] }, new Date());
    const had = (db().prepare("SELECT aaguid FROM passkeys WHERE credential_id = ?").get(phone.credentialId) as { aaguid: string | null }).aaguid, notes = count("bill_calls");
    db().prepare("UPDATE passkeys SET aaguid = ? WHERE credential_id = ?").run(MODEL, phone.credentialId);
    list(1, true);
    const st = await ask(s1, held, no), r = await post(s1, held, { note_id: no, recorded_at: st.json.recorded_at, credential: sign(phone, st.json.challenge as string) });
    expect(r.status).not.toBe(200);
    expect(r.json.error).toMatch(/kind of key as unsafe/);
    const yes = await said(s1, phone, held, before.contact_id, "THEIRS");
    expect(yes.status).not.toBe(201);
    expect(yes.json.error).toMatch(/kind of key as unsafe/);
    expect([count("bill_calls"), count("bill_call_withdrawals")]).toEqual([notes, 0]);
    // Beside a key that works, the stopped one is not offered.
    expect(st.json.allow).toEqual([phone.credentialId]);
    const cols = (db().pragma("table_info(passkeys)") as { name: string }[]).map((x) => x.name).join(", ");
    db().prepare(`INSERT INTO passkeys (${cols}) SELECT ${cols.replace("credential_id", "'k-spare'").replace(/\blabel\b/, "'Spare'").replace("aaguid", "NULL")} FROM passkeys WHERE credential_id = ?`).run(phone.credentialId);
    db().prepare("INSERT INTO engine_passkey_people (credential_id, person) SELECT 'k-spare', person FROM engine_passkey_people WHERE credential_id = ?").run(phone.credentialId);
    expect((await ask(s1, held, no)).json.allow).toEqual(["k-spare"]);
    db().prepare("DELETE FROM engine_passkey_people WHERE credential_id = 'k-spare'").run();
    db().prepare("DELETE FROM passkeys WHERE credential_id = 'k-spare'").run();
    list(2, false);
    db().prepare("UPDATE passkeys SET aaguid = ? WHERE credential_id = ?").run(had, phone.credentialId);
  });

  it("another owner does: the note is kept, both are shown and audited, the bill stays held; without that key the no is back", async () => {
    const was = await view(held), st = await ask(s1, held, no), body = { note_id: no, recorded_at: st.json.recorded_at, credential: sign(phone, st.json.challenge as string) };
    const r = await post(s1, held, body);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ approves: false, denied: { note_id: no, withdrawn: { person: expect.any(String) } } });
    expect((await post(s1, held, body)).status).toBe(403);
    const now = await view(held);
    expect({ ...now, account_denied: 0 }).toEqual({ ...was, account_denied: 0 });
    expect((await c.req("POST", `/v1/engine/invoices/${held}/pay`, { key: s1 })).status).toBe(409);
    expect((await bill(held))!.notes.find((n) => n.note_id === no)).toMatchObject({ outcome: "NOT_THEIRS", stands: true, withdrawn: { stands: true } });
    const row = JSON.parse((db().prepare("SELECT payload_json FROM audit_log WHERE event = 'bill_call.withdrawn'").get() as { payload_json: string }).payload_json) as Record<string, unknown>;
    expect(row).toMatchObject({ noted_by: expect.stringContaining("Olga"), person: expect.any(String), assertion_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(row.person).not.toBe(row.noted_by);
    const noted = JSON.parse((db().prepare("SELECT payload_json FROM audit_log WHERE event = 'bill_call.noted' AND subject = ?").get(no) as { payload_json: string }).payload_json) as Record<string, unknown>;
    expect(noted).toMatchObject({ person: expect.stringContaining("Olga"), assertion_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const key = (db().prepare("SELECT credential_id FROM bill_call_withdrawals").get() as { credential_id: string }).credential_id, set = (x: string) => db().prepare("UPDATE passkeys SET status = ? WHERE credential_id = ?").run(x, key);
    set("REVOKED");
    expect((await view(held)).account_denied).not.toHaveProperty("withdrawn");
    set("ACTIVE");
    expect((await view(held)).account_denied).toHaveProperty("withdrawn");
  });
});

describe("a no is named first on every later bill with that account", () => {
  it("whoever sends it; it never loosens anything, and the note is not shown for another account of the same supplier", async () => {
    const r = await said(s2, olgaKey, held, before.contact_id, "NOT_THEIRS");
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const thief = await upload("Bakkerij Noord B.V.", "BN-7", NEW_IBAN);
    expect((await view(thief.id))).toMatchObject({ status: thief.status, account_denied: { vendor: ZEELAND, invoice_id: held } });
    expect((await view(held)).account_denied).toMatchObject({ vendor: ZEELAND });
    expect((await view(other)).account_denied).toBeUndefined();
    await upload(ZEELAND, "ZV-5", OTHER_IBAN, MOVED);
    const twin = (await bills()).find((b) => b.vendor === ZEELAND && b.account_last4 === "5264")!;
    expect(twin).toMatchObject({ notes: [], denied: null });
    // It still warns when its key is gone; a yes then no longer stands.
    db().prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = (SELECT credential_id FROM bill_calls LIMIT 1)").run();
    expect((await bill(held))!.notes.map((n) => n.stands)).toEqual([false, false, false]);
    expect((await view(thief.id)).account_denied).toMatchObject({ vendor: ZEELAND });
  });

  it("an erased contact: the notes are named in what stays, and the page is told that, not that a signature fails", async () => {
    const k = await addNumber("+31 113 555 0171", "Raamovereenkomst 2025"), twin = (await bills()).find((b) => b.vendor === ZEELAND && b.account_last4 === "5264")!;
    // Olga's key was revoked above; the other owner notes it.
    const r = await said(s1, phone, twin.invoice_id, k.contact_id, "NO_ANSWER");
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const x = await c.req("GET", `/v1/engine/supplier-contacts/${k.contact_id}/export`, { key: s1 });
    expect(JSON.stringify((x.json.contact_person as { stays: string[] }).stays)).toMatch(/notes of calls about a held bill/);
    const gone = await c.req("POST", `/v1/engine/supplier-contacts/${k.contact_id}/erase`, { key: s1, headers: await stepUpHeaders(c, s1, A.ownerPasskey), body: {} });
    expect(gone.status, JSON.stringify(gone.json)).toBe(200);
    expect(gone.json).toMatchObject({ bill_calls: [{ note_id: r.json.note_id }] });
    expect(JSON.stringify(gone.json.stays)).toMatch(/notes of calls about a held bill/);
    expect((await bill(twin.invoice_id))!.notes[0]).toMatchObject({ stands: false, contact_erased: true });
  });

  it("the contact person's own export names the notes", async () => {
    const x = await c.req("GET", `/v1/engine/supplier-contacts/${before.contact_id}/export`, { key: s1 });
    expect(JSON.stringify(x.json)).toMatch(/"bill_calls":\[\{"note_id":"BC-0001"/);
  });
});
