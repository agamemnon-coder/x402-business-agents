// A practice copy of a pilot company's own invoice (22 Dec 2026; src/lib/practiceCopy.ts, src/engine/host.ts practiceCopy,
// POST /v1/sandbox/copies). Refusals first: a live company, an invoice the checks hold, one that needs no copy; then that
// the original never becomes payable, and the copy says what it is in its number, its signed terms, its note and its PDF.
// No network; published test IBANs, and the documentation example NL02ABNA0123456789 as the "real" one.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pdfText } from "../src/ap/pdfText.js";
import { parseApFallback } from "../src/ap/reading.js";
import { invoicePdf } from "../src/engine/invoicePdf.js";
import { CLEAN } from "../src/engine/tryWorld.js";
import type { DB } from "../src/db/open.js";
import { copyInputs, copyNumbers, copyRangeRefusal, copyVat, heldByChecks, PRACTICE } from "../src/lib/practiceCopy.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const REAL = "NL02ABNA0123456789";
const day = (add: number) => new Date(Date.now() + add * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const bill = (vendor: string, no: string, iban: string, total = "1,190.00", net = "1,000.00", vat = "190.00") => [
  vendor, "Molenweg 4, 1012 AB Amsterdam", `INVOICE ${no}`, `Invoice date: ${day(-3)}`, `Due date: ${day(20)}`,
  `Subtotal EUR ${net}`, `VAT 19% EUR ${vat}`, `Total due EUR ${total}`, `IBAN: ${iban.replace(/(.{4})/g, "$1 ").trim()}`, "BIC: ABNANL2A", `Payment reference: ${no}`,
].join("\n");
interface Inv { id: string; status: string; payable: boolean; findings?: { code: string }[]; invoice_no: string; vendor: string; total: string; currency: string; proposal: unknown; practice_copy?: { of?: string; id?: string }; would?: { route: string; code: string | null } }
const ledgers = new Map<string, DB>();
let c: TestCloud, S: TestTenant, O: TestTenant;
beforeAll(async () => { c = testCloud({ engine: true, onLedger: (t, db) => { ledgers.set(t, db); } }); S = await c.tenant("bakery", { pilot: true }); O = await c.tenant("ordinary"); }, 120_000);
afterAll(() => c.close());

const upload = async (t: TestTenant, text: string, name: string): Promise<Inv> => {
  const r = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: `${name}.pdf`, base64: Buffer.from(await pdfOf(text)).toString("base64") } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.invoice as Inv;
};
const copy = (t: { session: string }, id: string) => c.req("POST", "/v1/sandbox/copies", { key: t.session, body: { invoice_id: id } });
const read = async (t: TestTenant, id: string) => ((await c.req("GET", "/v1/engine/invoices", { key: t.session })).json.items as Inv[]).find((x) => x.id === id)!;
const count = async (t: TestTenant) => ((await c.req("GET", "/v1/engine/invoices", { key: t.session })).json.items as Inv[]).length;

describe("no practice copy", { timeout: 60_000 }, () => {
  it("for a live company, whatever the invoice: refused at the route, and again in its engine", async () => {
    const inv = await upload(O, bill("Molen Bloem B.V.", "MB-2026-11", REAL), "live");
    const n = await count(O);
    const r = await copy(O, inv.id);
    expect([r.status, r.json.code]).toEqual([403, "not_sandbox"]);
    expect(await c.env.engine!(O.id).practiceCopy(inv.id, "u")).toMatchObject({ ok: false, code: "not_sandbox" });
    expect(await count(O)).toBe(n);
  });

  it("of an invoice the checks hold: a known supplier's bill with another account, and a duplicate", async () => {
    // Bergtex is on file with another account: were it live, Purser would hold or block this bill.
    const changed = await upload(S, bill("Bergtex Textil GmbH", "BTX-2026-71", REAL), "changed");
    expect(heldByChecks(changed.would!), JSON.stringify(changed.would)).toBe(true);
    const n = await count(S);
    expect((await copy(S, changed.id)).json).toMatchObject({ code: "copy_held" });
    // The same number and total again, as another document.
    const first = await upload(S, bill("Deegmakers B.V.", "DM-2026-5", REAL, "595.00", "500.00", "95.00"), "first");
    const again = await upload(S, `${bill("Deegmakers B.V.", "DM-2026-5", REAL, "595.00", "500.00", "95.00")}\nSecond print`, "again");
    expect(again.would?.code, JSON.stringify(again.would)).toMatch(/duplicate/);
    expect((await copy(S, again.id)).json).toMatchObject({ code: "copy_held" });
    expect(await count(S)).toBe(n + 2);
    expect(first.status).toBe("blocked");
  });

  it("of an invoice with a test account, of a rejected one, outside the sandbox's amounts, of another company's, or for a key or a viewer", async () => {
    const clean = await upload(S, bill("Zoutmeer B.V.", "ZM-2026-1", "NL91ABNA0417164300"), "testiban");
    expect((await copy(S, clean.id)).json).toMatchObject({ code: "copy_not_needed" });
    const big = await upload(S, bill("Ovenbouw B.V.", "OB-2026-1", REAL, "11,900.00", "10,000.00", "1,900.00"), "big");
    expect((await copy(S, big.id)).json).toMatchObject({ code: "copy_amount" });
    const B = await c.tenant("other-pilot", { pilot: true });
    expect((await copy(B, big.id)).status).toBe(404);
    expect((await c.req("POST", "/v1/sandbox/copies", { key: S.key, body: { invoice_id: big.id } })).status).toBe(403);
    const viewer = await addPerson(c, "bakery", S.session, "viewer");
    expect((await copy(viewer, big.id)).status).toBe(403);
  });
});

describe("the practice copy", { timeout: 60_000 }, () => {
  it("is an invoice of its own, signed and paid with test money; the original stays blocked and is never paid", async () => {
    const inv = await upload(S, bill("Molen Bloem B.V.", "MB-2026-12", REAL), "own");
    expect([inv.status, inv.would?.route, inv.would?.code]).toEqual(["blocked", "wait", "new_supplier"]);
    const made = await copy(S, inv.id);
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    const k = made.json.invoice as Inv;
    expect(k).toMatchObject({ invoice_no: "Practice-copy-MB-2026-12", total: "1190.00", currency: "EUR", status: "ready", practice_copy: { of: inv.id } });
    expect(k.vendor).not.toBe(inv.vendor);
    // Marked as practice where it came in, and its read still counts as none of the company's own.
    const db = ledgers.get(S.id)!;
    expect(db.prepare("SELECT json_extract(payload_json, '$.practice') AS practice FROM audit_log WHERE event = 'ap.received' AND subject = ?").get(k.id)).toEqual({ practice: 1 });
    expect(db.prepare("SELECT json_extract(meta_json, '$.read_task') AS task FROM ap_documents WHERE sha256 = (SELECT doc_sha256 FROM ap_invoices WHERE id = ?)").get(k.id)).toEqual({ task: "engine.compose" });
    expect(db.prepare("SELECT json_extract(payload_json, '$.practice') AS practice FROM audit_log WHERE event = 'ap.received' AND subject = ?").get(inv.id)).toEqual({ practice: null });
    // Asked again: the same one.
    const twice = await copy(S, inv.id);
    expect([twice.status, (twice.json.invoice as Inv).id]).toEqual([200, k.id]);
    expect((await copy(S, k.id)).json).toMatchObject({ code: "copy_of_copy" });
    // The terms that are signed carry the copy's number and the test account's last four digits, never the real one's.
    const phone = new FakeAuthenticator("platform");
    const s = await c.req("POST", "/v1/engine/passkey/start", { key: S.session });
    await c.req("POST", "/v1/engine/passkey/finish", { key: S.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    const p = (await c.req("POST", `/v1/engine/invoices/${k.id}/pay`, { key: S.session, body: {} })).json.proposal as { id: string; challenge: string; terms_sha256: string; facts: [string, string][] };
    expect(JSON.stringify(p.facts)).toContain("Practice-copy-MB-2026-12");
    expect(JSON.stringify(p.facts)).not.toContain("6789");
    const a = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: S.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } });
    expect(a.json).toMatchObject({ status: "approved" });
    const after = await read(S, inv.id);
    expect(after).toMatchObject({ status: "blocked", payable: false, proposal: null, practice_copy: { id: k.id } });
    expect((await c.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: S.session, body: {} })).status).toBe(409);
    // Counted apart from the company's own invoices, and in the company's own log.
    expect(await c.env.sql.first("SELECT scenario FROM sandbox_generated WHERE tenant_id = ? AND invoice_id = ?", [S.id, k.id])).toEqual({ scenario: "practice_copy" });
    // The page itself says so, and reads back as the same number.
    const page = (await pdfText(await invoicePdf({ fields: { ...CLEAN, invoiceNo: k.invoice_no, note: PRACTICE.note }, supplierKey: "bergtex", billTo: "Bakery", practice: true }))).text;
    expect(page).toMatch(/Practice copy, test money/);
    // Purser's own words on it are words its checks understand (24 Dec 2026): no note, and nothing "cannot be read".
    expect(page).not.toMatch(/Note:/);
    expect(k.findings!.map((f) => f.code)).not.toContain("text_not_read");
    expect(k.findings!.map((f) => f.code)).not.toContain("text_not_checked");
    expect(parseApFallback(page)).toMatchObject({ invoice_no: k.invoice_no });
  });

  it("of a bill with an account number and no IBAN (a US supplier): blocked as it comes in, never payable, no supplier form, and a copy to sign", async () => {
    const us = bill("Checkout Sample Inc", "CS-1", REAL, "129.00", "129.00", "0.00").replace(/EUR/g, "USD").replace(/^IBAN: .*\nBIC: .*$/m, "Account number: 000120033\nABA routing number: 021000021\nBank country: US");
    const inv = await upload(S, us, "us");
    expect(inv.findings!.map((f) => f.code), JSON.stringify(inv)).toEqual(expect.arrayContaining(["sandbox_real_iban", "new_supplier"]));
    expect(inv.findings!.map((f) => f.code)).not.toContain("country_not_paid");
    expect([inv.status, inv.payable]).toEqual(["blocked", false]);
    expect((await c.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: S.session, body: {} })).status).toBe(409);
    const k = (await copy(S, inv.id)).json.invoice as Inv;
    expect(k, JSON.stringify(k.findings)).toMatchObject({ status: "ready", currency: "EUR", total: "129.00", practice_copy: { of: inv.id, was: "USD" } });
    // A live company's own bill of that kind is not touched by this.
    expect((await upload(O, us, "us-live")).findings!.map((f) => f.code)).not.toContain("sandbox_real_iban");
  });

  it("prints the bill's own VAT, never a German 19% the bill did not have", async () => {
    expect(copyVat({ subtotal: "412.80", tax: "37.15", total: "449.95" })).toEqual({ net_cents: 41280, vat_cents: 3715, pct: 9 });
    // Two rates on one bill: the amounts, without a rate. Not read, or not adding up: the total alone.
    expect(copyVat({ subtotal: "200.00", tax: "30.00", total: "230.00" })).toMatchObject({ pct: 15 });
    expect(copyVat({ subtotal: "200.00", tax: "30.50", total: "230.50" })).toMatchObject({ vat_cents: 3050, pct: null });
    for (const x of [{ subtotal: "", tax: "", total: "230.00" }, { subtotal: "200.00", tax: "29.99", total: "230.00" }, { subtotal: "-1.00", tax: "231.00", total: "230.00" }]) expect(copyVat(x)).toBeNull();
    const inv = await upload(S, bill("Meelhuis B.V.", "MH-2026-3", REAL, "449.95", "412.80", "37.15").replace("VAT 19%", "VAT 9%"), "nine");
    const k = (await copy(S, inv.id)).json.invoice as Inv;
    const row = ledgers.get(S.id)!.prepare("SELECT subtotal, tax, total FROM ap_invoices WHERE id = ?").get(k.id);
    expect(row).toEqual({ subtotal: "412.80", tax: "37.15", total: "449.95" });
    const page = async (vat: ReturnType<typeof copyVat>) => (await pdfText(await invoicePdf({ fields: { ...CLEAN, amountCents: 23_050 }, supplierKey: "bergtex", billTo: "Bakery", practice: true, vat }))).text;
    expect(await page({ net_cents: 20_000, vat_cents: 3_050, pct: null })).toMatch(/VAT EUR 30\.50/);
    expect(await page(null)).not.toMatch(/VAT|Subtotal/);
  });

  it("is offered only where one can be made: the invoice says why not, before anyone taps", async () => {
    const small = await upload(S, bill("Gistkoning B.V.", "GK-2026-1", REAL, "77.56", "65.18", "12.38"), "small");
    expect(small.would).toMatchObject({ copy: "amount" });
    const fine = await upload(S, bill("Kaasboer B.V.", "KB-2026-1", REAL, "238.00", "200.00", "38.00"), "fine");
    expect(fine.would).toMatchObject({ copy: null });
  });

  it("the number, the amount and the hold are decided in one place, for the trial and the pilot", () => {
    expect(copyNumbers("MB 2026/12", "AP-0001", PRACTICE)).toEqual(["Practice-copy-MB-2026/12", "Practice-copy-AP00011"]);
    expect(copyNumbers("???", "AP-0001", PRACTICE)).toEqual(["Practice-copy-AP00011"]);
    for (const n of copyNumbers("A".repeat(20) + "123456789012345", "AP-0001", PRACTICE)) expect(n.length).toBeLessThanOrEqual(32);
    const inv = { id: "AP-1", invoice_no: "X-1", currency: "EUR", total: "99.99", due_date: null };
    expect([copyRangeRefusal(inv), copyRangeRefusal({ ...inv, total: "100.00" }), copyRangeRefusal({ ...inv, total: "5000.01" }), copyRangeRefusal({ ...inv, total: "100.00", currency: "GBP" })]).toEqual(["amount", null, "amount", "currency"]);
    expect(copyInputs({ ...inv, total: "100.00", due_date: "2020-01-01" }, { key: "k", iban: "DE89370400440532013000" }, PRACTICE, new Date("2026-12-22T10:00:00Z"))[0]).toMatchObject({ due_date: "2027-01-21", note: "" });
    for (const [route, code, held] of [["pay_alone", null, false], ["ask_cfo", "unusual_amount", false], ["wait", "new_supplier", false], ["wait", "other", true], ["hold", "possible_duplicate", true], ["block", "duplicate", true]] as const) expect(heldByChecks({ route, code })).toBe(held);
  });
});
