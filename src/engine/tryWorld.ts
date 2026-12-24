// The hands-on demo's world (purser-try): the sample invoices a visitor picks from, the suppliers a visitor's company
// has on file, and "write your own", an invoice typed by the visitor in the same layout as the clean sample. Every
// outcome is the engine's: a sample's `expect` was measured by running it through the engine
// (test/engine-try-world.test.ts holds them), and a composed invoice goes through the same inbox as any upload.
//
// Test data only. The suppliers are the payees the engine's seed puts on file (src/agents/euroBill.ts
// ALLOWLISTED_PAYEES): their IBANs are published test IBANs, not anyone's account. The samples are labelled
// "Test invoice (fake)" in their PDF's properties (src/e2e/documents.ts).
//
// Host-agnostic: no node: import; the PDF writer is the one the samples script uses (pdfkit through pdfOf).
import { ibanValid, parseApFallback } from "../ap/reading.js";
import { pdfOf } from "../e2e/documents.js";
import { invoicePdf } from "./invoicePdf.js";
// The clean sample and the suppliers on file, as data (src/config/trySample.ts): the cloud Worker's illustration
// shows the clean sample without loading the engine.
import { CASH_COMMITTED, CLEAN, SEEDED_SUPPLIERS, supplierKey, type InvoiceFields } from "../config/trySample.js";
export { CASH_COMMITTED, CLEAN, SEEDED_SUPPLIERS, supplierKey, type InvoiceFields };

export interface Sample {
  key: string;
  /** What the visitor does, never what the engine will answer. */
  title: string;
  filename: string;
  /** What the engine answered when the sample was chosen, after the seed and the samples before it in this order. */
  expect: { kind: string; status?: string; finding?: string };
  /** 14 Nov (inbox table): what the sample's document says, for its row: supplier, number, total and due date. */
  row?: { vendor: string; invoice_no: string; currency: string; amount: string; due_date: string };
  base64: string;
}

/** A supplier on file, as the visitor's "write your own" offers it. Its IBAN is a published test IBAN. */
export interface SupplierOnFile { key: string; name: string; iban: string; bic: string }


const DAY = 86_400_000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const longDate = (iso: string) => { const [y, m, d] = iso.split("-").map(Number) as [number, number, number]; return `${d} ${MONTHS[m - 1]} ${y}`; };
const groups = (iban: string) => iban.replace(/(.{4})/g, "$1 ").trim();
const eur = (cents: number) => `EUR ${Math.floor(cents / 100).toLocaleString("en-US")}.${String(cents % 100).padStart(2, "0")}`;


/** An invoice's text in the clean sample's layout (test/fakes/apInvoices.ts EN): letterhead, number, dates, VAT at 19%, bank details. */
export function invoiceText(f: InvoiceFields): string {
  const subtotal = Math.round(f.amountCents / 1.19);
  return [
    f.supplier.name,
    `${f.supplier.street}, ${f.supplier.city}`,
    `INVOICE ${f.invoiceNo}`,
    `Invoice date: ${longDate(f.issueDate)}`,
    `Due date: ${longDate(f.dueDate)}`,
    `Subtotal ${eur(subtotal)}`,
    `VAT 19% ${eur(f.amountCents - subtotal)}`,
    `Total due ${eur(f.amountCents)}`,
    `IBAN: ${groups(f.iban)}`,
    `BIC: ${f.supplier.bic}`,
    `Payment reference: ${f.invoiceNo}`,
  ].join("\n");
}

/** A new supplier's invoice in its own (Dutch) layout; its IBAN is a published test IBAN. */
const NEW_SUPPLIER = `Zeeland Verpakkingen B.V.
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: ZV-4471
Factuurdatum: 09-11-2026
Vervaldatum: 08-01-2027
Subtotaal € 400,00
BTW 21% € 84,00
Totaal te betalen € 484,00
IBAN: NL91 ABNA 0417 1643 00
BIC: ABNANL2A
Betalingskenmerk: ZV-4471`;

/**
 * Bergtex's earlier invoice, which every test company starts with as already paid (src/engine/host.ts seedPaid): the
 * sample keyed PAID_SAMPLE is this file, so sending it is the same file again, and its renumbered copy meets a paid
 * original. Its total differs from the clean sample's, so the clean one is never taken for a copy of it.
 */
export const PAID_ORIGINAL: InvoiceFields = { ...CLEAN, invoiceNo: "BTX-2026-17", amountCents: 162_000, issueDate: "2026-11-02", dueDate: "2027-01-04" };
/** The sample whose PDF is the paid original (seeded into each test company before the visitor arrives). */
export const PAID_SAMPLE = "again";
/** The clean sample: a second run in the same company files a fresh invoice (src/engine/host.ts uploadSample). */
export const CLEAN_SAMPLE = "clean";
/** The sample the agent pays alone: Bergtex's small invoice, EUR 120.00, within the test company's limit (owner, 16 Nov). */
export const ALONE_SAMPLE = "within";
const WITHIN_LIMIT: InvoiceFields = { ...CLEAN, invoiceNo: "BTX-2026-23", amountCents: 12_000 };
/**
 * 17 Nov (judging: "financial context influences what the agent decides"): an invoice inside the agent's limit that the
 * agent does not pay now, because paying it from EUR would take the test company's EUR below its cash floor
 * (src/ap/cashCheck.ts). A fresh company has EUR 1,500.00 free above its floor and commitments, more than any invoice
 * inside the EUR 500.00 limit needs; so this sample brings its own cash context: when it is filed, the test company's
 * commitments rise once by CASH_COMMITTED (a test value, src/engine/host.ts commitForCashSample). The other samples are
 * untouched unless this one is filed first; the agent's EUR 120.00 still fits after it (TRY_ALONE_LIMIT).
 */
export const CASH_SAMPLE = "cash";
const CASH_WAITS: InvoiceFields = { ...CLEAN, invoiceNo: "BTX-2026-24", amountCents: 48_000, issueDate: "2026-11-12", dueDate: "2027-01-15" };

/**
 * The tray, in order. Each outcome holds in a fresh test company, in any order: the duplicates meet the seeded paid
 * original, not a sample the visitor filed first (try-fixes, 13 Nov: a fresh company answered "Ready to pay" for both).
 */
export const SAMPLE_SOURCES: { key: string; title: string; filename: string; text: string; fields?: InvoiceFields; expect: Sample["expect"] }[] = [
  { key: CLEAN_SAMPLE, title: "A supplier's invoice", filename: "bergtex-BTX-2026-21.pdf", text: invoiceText(CLEAN), fields: CLEAN, expect: { kind: "invoice", status: "ready" } },
  { key: PAID_SAMPLE, title: "An invoice you already paid, sent again", filename: "bergtex-BTX-2026-17.pdf", text: invoiceText(PAID_ORIGINAL), fields: PAID_ORIGINAL, expect: { kind: "duplicate_document" } },
  { key: "renumbered", title: "A paid invoice under a new number", filename: "bergtex-BTX-2026-17A.pdf", text: invoiceText({ ...PAID_ORIGINAL, invoiceNo: "BTX-2026-17A" }), fields: { ...PAID_ORIGINAL, invoiceNo: "BTX-2026-17A" }, expect: { kind: "invoice", status: "needs_review", finding: "possible_duplicate" } },
  { key: "bank", title: "An invoice with new bank details", filename: "bergtex-BTX-2026-22.pdf", text: invoiceText({ ...CLEAN, invoiceNo: "BTX-2026-22", amountCents: 238_000, iban: "DE44500105175407324931" }), fields: { ...CLEAN, invoiceNo: "BTX-2026-22", amountCents: 238_000, iban: "DE44500105175407324931" }, expect: { kind: "invoice", status: "blocked", finding: "possible_fraud" } },
  { key: "unknown", title: "An invoice from a new supplier", filename: "zeeland-ZV-4471.pdf", text: NEW_SUPPLIER, expect: { kind: "invoice", status: "needs_vendor", finding: "new_supplier" } },
  // 16 Nov (owner): a small invoice from the supplier on file, to its account on file, inside the agent's limit to pay
  // alone (TRY_ALONE_LIMIT, EUR 500.00): ready like the clean one, and on Pay the agent pays it alone (src/ap/pay.ts payAlone).
  { key: ALONE_SAMPLE, title: "A small invoice inside the agent's limit", filename: "bergtex-BTX-2026-23.pdf", text: invoiceText(WITHIN_LIMIT), fields: WITHIN_LIMIT, expect: { kind: "invoice", status: "ready" } },
  // 17 Nov: inside the limit, ready like the small one, but the cash check holds it (CASH_SAMPLE above): nothing is sent.
  { key: CASH_SAMPLE, title: "Inside the limit — but cash says wait", filename: "bergtex-BTX-2026-24.pdf", text: invoiceText(CASH_WAITS), fields: CASH_WAITS, expect: { kind: "invoice", status: "ready" } },
];

/** Who a demo invoice is billed to: the visitor's test company (a sample is made once, for any company). */
export const BILL_TO_SAMPLE = "Your test company · Purser demo";

/**
 * A sample's PDF: an invoice from a supplier on file in the enterprise layout (src/engine/invoicePdf.ts, the same as
 * "write your own"); the new supplier's in its own plain layout, as a different supplier would send it.
 */
export function samplePdf(s: (typeof SAMPLE_SOURCES)[number]): Promise<Buffer> {
  return s.fields ? invoicePdf({ fields: s.fields, supplierKey: supplierKey(s.fields.supplier.name), billTo: BILL_TO_SAMPLE }) : pdfOf(s.text);
}

/** A sample's row in /try's inbox table: from its fields, or (the new supplier's own layout) from the text it prints. */
export function rowOf(s: (typeof SAMPLE_SOURCES)[number]): NonNullable<Sample["row"]> {
  if (s.fields) {
    const c = String(s.fields.amountCents);
    return { vendor: s.fields.supplier.name, invoice_no: s.fields.invoiceNo, currency: "EUR", amount: `${c.slice(0, -2) || "0"}.${c.slice(-2).padStart(2, "0")}`, due_date: s.fields.dueDate };
  }
  const line = (re: RegExp) => re.exec(s.text)?.[1] ?? "";
  const d = line(/Vervaldatum: (\d{2}-\d{2}-\d{4})/).split("-");
  return { vendor: s.text.split("\n")[0]!.trim(), invoice_no: line(/Factuurnummer: (\S+)/), currency: "EUR", amount: line(/Totaal te betalen € ([\d.]+,\d{2})/).replace(/\./g, "").replace(",", "."), due_date: d.length === 3 ? `${d[2]}-${d[1]}-${d[0]}` : "" };
}

/**
 * The days the samples are dated later by, on this day: none while they are recent. Their dates are of November 2026, and a
 * bill dated more than half a year before it comes in is held as very old (src/ap/fraudChecks.ts OLD_DAYS), so from
 * SAMPLE_DAYS on each is the same invoice with its dates moved, the last of them to today.
 */
export const SAMPLE_DAYS = 120;
export function sampleShift(now: Date): number {
  const age = Math.floor((now.getTime() - Date.parse(`${CASH_WAITS.issueDate}T00:00:00Z`)) / DAY);
  return age > SAMPLE_DAYS ? age : 0;
}

/** A sample with its dates moved by whole days, or null for a key that is none of them. */
export function sampleLater(key: string, days: number): (typeof SAMPLE_SOURCES)[number] | null {
  const s = SAMPLE_SOURCES.find((x) => x.key === key);
  if (!s) return null;
  const later = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
  const fields = s.fields && { ...s.fields, issueDate: later(s.fields.issueDate), dueDate: later(s.fields.dueDate) };
  const text = fields ? invoiceText(fields) : s.text.replace(/\b(\d{2})-(\d{2})-(\d{4})\b/g, (_d, d: string, m: string, y: string) => later(`${y}-${m}-${d}`).split("-").reverse().join("-"));
  return { ...s, text, ...(fields ? { fields } : {}) };
}

/** The generated file (cloud/src/engine/samples.gen.ts), from the sources and their PDFs. */
export function samplesFile(pdfs: string[]): string {
  const items: Sample[] = SAMPLE_SOURCES.map((s, i) => ({ key: s.key, title: s.title, filename: s.filename, expect: s.expect, row: rowOf(s), base64: pdfs[i]! }));
  return `// Generated by npm run cloud:samples from src/engine/tryWorld.ts (SAMPLE_SOURCES). Do not edit.\n// Test invoices (fake), rendered to PDF by src/engine/tryWorld.ts samplePdf; test/engine-try-world.test.ts holds this file up to date.\nimport type { Sample } from "../../../src/engine/tryWorld.js";\n\nexport const SAMPLES: Sample[] = ${JSON.stringify(items, null, 1)};\n`;
}

/**
 * What a visitor types for "write your own". 15 Nov (owner: "it feels staged"): beside the supplier on file, the payee's
 * name as it stands on the invoice, the currency and a free-text note may be written too; the engine answers what it
 * makes of them (a name that is not the one on file, an IBAN that is not, a note that tries to instruct the reader).
 */
export interface ComposeInput { supplier_key: string; invoice_no: string; amount: string; issue_date: string; due_date: string; iban: string; payee_name?: string; currency?: string; note?: string }
export type ComposeRefusal = { refused: { field: keyof ComposeInput; message: string } };

/** A control character (U+0000 to U+001F, U+007F): not printable on one line of an invoice. */
const controls = (t: string) => [...t].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
const isoDay = (s: string): number | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s ? null : t;
};

/** The typed fields checked, each refusal naming its field; on success the invoice's fields. */
export function checkCompose(i: ComposeInput, suppliers: SupplierOnFile[], now: Date): InvoiceFields | ComposeRefusal {
  const no = (field: keyof ComposeInput, message: string): ComposeRefusal => ({ refused: { field, message } });
  const s = suppliers.find((x) => x.key === i.supplier_key);
  const letterhead = SEEDED_SUPPLIERS.find((x) => x.key === i.supplier_key);
  if (!s || !letterhead) return no("supplier_key", "supplier_key is not a supplier on file in this company");
  if (!/^[A-Za-z0-9][A-Za-z0-9/-]{0,31}$/.test(i.invoice_no)) return no("invoice_no", "invoice_no is 1 to 32 letters, digits, dashes or slashes, starting with a letter or digit");
  // One rule for this form and the reader (parseApFallback), so what is written here is read back (fuzzing:
  // parser-compose-roundtrip): the reader reads a number only when a digit follows its first character, and takes a leading
  // "No" or "Nr" after "INVOICE" for the label. The full check is the reader itself, below.
  if (!/^.+\d/.test(i.invoice_no) || /^n(?:o|r)/i.test(i.invoice_no)) return no("invoice_no", NUMBER_READ_BACK);
  if (!/^\d{1,9}\.\d{2}$/.test(i.amount)) return no("amount", "amount is in euros with two decimals, such as 1850.00");
  const cents = Math.round(Number(i.amount) * 100);
  // The cap: the simulated bank holds USD 25,000 with a USD floor of 20,000 (src/agents/euroBill.ts), so a larger
  // payment would escalate at the floor. Said plainly, as the page says it (cloud/src/tryCopy.ts INVOICE.amountCap).
  // And from EUR 100: the simulated bank's transfer fee is flat (EUR 13.40), so a smaller invoice would pay more in fees
  // than it is worth (owner, 13 Nov).
  if (cents > 500_000 || cents < 10_000) return no("amount", "Demo invoices go from EUR 100 to EUR 5,000.");
  const currency = i.currency === undefined || i.currency === "" ? "EUR" : i.currency;
  if (currency !== "EUR" && currency !== "USD") return no("currency", "currency is EUR or USD");
  // The payee's name on the invoice: the supplier's on file unless the visitor wrote another (one line, as printed).
  const payee = i.payee_name === undefined ? s.name : i.payee_name.replace(/\s+/g, " ").trim();
  if (payee.length < 2 || payee.length > 70 || controls(payee)) return no("payee_name", "payee_name is 2 to 70 characters on one line");
  // The note: one line of at most 240 characters, printed as typed (hidden characters included, so the engine sees them).
  const note = (i.note ?? "").replace(/[\r\n\t]+/g, " ").trim();
  if (note.length > 240 || controls(note)) return no("note", "note is at most 240 characters on one line");
  const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  for (const field of ["issue_date", "due_date"] as const) {
    const t = isoDay(i[field]);
    if (t === null) return no(field, `${field} is a date as YYYY-MM-DD`);
    if (Math.abs(t - today) > 60 * DAY) return no(field, `${field} is within 60 days of today`);
  }
  if (isoDay(i.due_date)! < isoDay(i.issue_date)!) return no("due_date", "due_date is on or after issue_date");
  const iban = i.iban.replace(/\s+/g, "").toUpperCase();
  if (iban.length < 15 || iban.length > 34 || !/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban) || !ibanValid(iban)) return no("iban", "iban is 15 to 34 letters and digits with a valid check (mod 97)");
  const fields: InvoiceFields = { supplier: { name: payee, street: letterhead.street, city: letterhead.city, bic: s.bic }, invoiceNo: i.invoice_no, amountCents: cents, issueDate: i.issue_date, dueDate: i.due_date, iban,
    ...(currency !== "EUR" ? { currency } : {}), ...(note ? { note } : {}) };
  if (parseApFallback(invoiceText(fields)).invoice_no !== fields.invoiceNo) return no("invoice_no", NUMBER_READ_BACK);
  return fields;
}

/** Why an invoice number is refused that the reader would not read back as written. */
const NUMBER_READ_BACK = "invoice_no needs a digit after its first character and cannot start with No or Nr (like INV-2026-1), so it can be read back from the invoice";
