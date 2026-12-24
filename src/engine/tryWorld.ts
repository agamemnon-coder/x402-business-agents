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
import { CASH_COMMITTED, CLEAN, SAMPLE_DUE_DAYS, SEEDED_SUPPLIERS, supplierKey, type InvoiceFields } from "../config/trySample.js";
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

/** The days the samples' invoices carry (YYYY-MM-DD). */
interface SampleDates { issue: string; due: string; paidIssue: string; paidDue: string; cashIssue: string; cashDue: string }
export interface SampleSource { key: string; title: string; filename: string; text: string; fields?: InvoiceFields; expect: Sample["expect"] }
const dutchDate = (iso: string) => iso.split("-").reverse().join("-");

/** A new supplier's invoice in its own (Dutch) layout; its IBAN is a published test IBAN. */
const newSupplier = (d: SampleDates) => `Zeeland Verpakkingen B.V.
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: ZV-4471
Factuurdatum: ${dutchDate(d.issue)}
Vervaldatum: ${dutchDate(d.due)}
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
const paidOriginal = (d: SampleDates): InvoiceFields => ({ ...CLEAN, invoiceNo: "BTX-2026-17", amountCents: 162_000, issueDate: d.paidIssue, dueDate: d.paidDue });
/** The sample whose PDF is the paid original (seeded into each test company before the visitor arrives). */
export const PAID_SAMPLE = "again";
/** The clean sample: a second run in the same company files a fresh invoice (src/engine/host.ts uploadSample). */
export const CLEAN_SAMPLE = "clean";
/** The sample the agent pays alone: Bergtex's small invoice, EUR 120.00, within the test company's limit (owner, 16 Nov). */
export const ALONE_SAMPLE = "within";
const withinLimit = (clean: InvoiceFields): InvoiceFields => ({ ...clean, invoiceNo: "BTX-2026-23", amountCents: 12_000 });
/**
 * 17 Nov (judging: "financial context influences what the agent decides"): an invoice inside the agent's limit that the
 * agent does not pay now, because paying it from EUR would take the test company's EUR below its cash floor
 * (src/ap/cashCheck.ts). A fresh company has EUR 1,500.00 free above its floor and commitments, more than any invoice
 * inside the EUR 500.00 limit needs; so this sample brings its own cash context: when it is filed, the test company's
 * commitments rise once by CASH_COMMITTED (a test value, src/engine/host.ts commitForCashSample). The other samples are
 * untouched unless this one is filed first; the agent's EUR 120.00 still fits after it (TRY_ALONE_LIMIT).
 */
export const CASH_SAMPLE = "cash";
const cashWaits = (d: SampleDates): InvoiceFields => ({ ...CLEAN, invoiceNo: "BTX-2026-24", amountCents: 48_000, issueDate: d.cashIssue, dueDate: d.cashDue });

/**
 * The tray, in order. Each outcome holds in a fresh test company, in any order: the duplicates meet the seeded paid
 * original, not a sample the visitor filed first (try-fixes, 13 Nov: a fresh company answered "Ready to pay" for both).
 */
function traySources(d: SampleDates): SampleSource[] {
  const clean: InvoiceFields = { ...CLEAN, issueDate: d.issue, dueDate: d.due }, paid = paidOriginal(d), within = withinLimit(clean), cash = cashWaits(d);
  return [
    { key: CLEAN_SAMPLE, title: "A supplier's invoice", filename: "bergtex-BTX-2026-21.pdf", text: invoiceText(clean), fields: clean, expect: { kind: "invoice", status: "ready" } },
    { key: PAID_SAMPLE, title: "An invoice you already paid, sent again", filename: "bergtex-BTX-2026-17.pdf", text: invoiceText(paid), fields: paid, expect: { kind: "duplicate_document" } },
    { key: "renumbered", title: "A paid invoice under a new number", filename: "bergtex-BTX-2026-17A.pdf", text: invoiceText({ ...paid, invoiceNo: "BTX-2026-17A" }), fields: { ...paid, invoiceNo: "BTX-2026-17A" }, expect: { kind: "invoice", status: "needs_review", finding: "possible_duplicate" } },
    { key: "bank", title: "An invoice with new bank details", filename: "bergtex-BTX-2026-22.pdf", text: invoiceText({ ...clean, invoiceNo: "BTX-2026-22", amountCents: 238_000, iban: "DE44500105175407324931" }), fields: { ...clean, invoiceNo: "BTX-2026-22", amountCents: 238_000, iban: "DE44500105175407324931" }, expect: { kind: "invoice", status: "blocked", finding: "possible_fraud" } },
    { key: "unknown", title: "An invoice from a new supplier", filename: "zeeland-ZV-4471.pdf", text: newSupplier(d), expect: { kind: "invoice", status: "needs_vendor", finding: "new_supplier" } },
    // 16 Nov (owner): a small invoice from the supplier on file, to its account on file, inside the agent's limit to pay
    // alone (TRY_ALONE_LIMIT, EUR 500.00): ready like the clean one, and on Pay the agent pays it alone (src/ap/pay.ts payAlone).
    { key: ALONE_SAMPLE, title: "A small invoice inside the agent's limit", filename: "bergtex-BTX-2026-23.pdf", text: invoiceText(within), fields: within, expect: { kind: "invoice", status: "ready" } },
    // 17 Nov: inside the limit, ready like the small one, but the cash check holds it (CASH_SAMPLE above): nothing is sent.
    { key: CASH_SAMPLE, title: "Inside the limit — but cash says wait", filename: "bergtex-BTX-2026-24.pdf", text: invoiceText(cash), fields: cash, expect: { kind: "invoice", status: "ready" } },
  ];
}

/** The committed files (cloud/src/engine/samples.gen.ts): the tray as it was first dated, November 2026. */
const FIRST: SampleDates = { issue: CLEAN.issueDate, due: CLEAN.dueDate, paidIssue: "2026-11-02", paidDue: "2027-01-04", cashIssue: "2026-11-12", cashDue: "2027-01-15" };
export const SAMPLE_SOURCES: SampleSource[] = traySources(FIRST);

/**
 * The tray as a test company made on `day` (YYYY-MM-DD, UTC) has it: the same invoices, dated that day and due
 * SAMPLE_DUE_DAYS later (the cash sample a week after that, the invoice already paid a week before it). A fixed due date
 * runs out: past it an invoice is no longer "ready" for a discount and says it is late. The same day gives the same
 * dates, and so the same bytes (src/engine/invoicePdf.ts is deterministic).
 */
export function sampleSourcesOn(day: string): SampleSource[] {
  const on = (plus: number) => new Date(Date.parse(`${day}T00:00:00Z`) + plus * 86_400_000).toISOString().slice(0, 10);
  return traySources({ issue: on(0), due: on(SAMPLE_DUE_DAYS), paidIssue: on(-7), paidDue: on(SAMPLE_DUE_DAYS - 4), cashIssue: on(0), cashDue: on(SAMPLE_DUE_DAYS + 7) });
}

/** Who a demo invoice is billed to: the visitor's test company (a sample is made once, for any company). */
export const BILL_TO_SAMPLE = "Your test company · Purser demo";

/**
 * A sample's PDF: an invoice from a supplier on file in the enterprise layout (src/engine/invoicePdf.ts, the same as
 * "write your own"); the new supplier's in its own plain layout, as a different supplier would send it.
 */
export function samplePdf(s: SampleSource): Promise<Buffer> {
  return s.fields ? invoicePdf({ fields: s.fields, supplierKey: supplierKey(s.fields.supplier.name), billTo: BILL_TO_SAMPLE }) : pdfOf(s.text);
}

/** A sample's row in /try's inbox table: from its fields, or (the new supplier's own layout) from the text it prints. */
export function rowOf(s: SampleSource): NonNullable<Sample["row"]> {
  if (s.fields) {
    const c = String(s.fields.amountCents);
    return { vendor: s.fields.supplier.name, invoice_no: s.fields.invoiceNo, currency: "EUR", amount: `${c.slice(0, -2) || "0"}.${c.slice(-2).padStart(2, "0")}`, due_date: s.fields.dueDate };
  }
  const line = (re: RegExp) => re.exec(s.text)?.[1] ?? "";
  const d = line(/Vervaldatum: (\d{2}-\d{2}-\d{4})/).split("-");
  return { vendor: s.text.split("\n")[0]!.trim(), invoice_no: line(/Factuurnummer: (\S+)/), currency: "EUR", amount: line(/Totaal te betalen € ([\d.]+,\d{2})/).replace(/\./g, "").replace(",", "."), due_date: d.length === 3 ? `${d[2]}-${d[1]}-${d[0]}` : "" };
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

const DAY = 86_400_000;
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
