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
import { pdfOf } from "../e2e/documents.js";
import { checkCompose, invoiceText, type ComposeInput, type ComposeRefusal, type SupplierOnFile } from "./composeText.js";
import { invoicePdf } from "./invoicePdf.js";
// The clean sample and the suppliers on file, as data (src/config/trySample.ts): the cloud Worker's illustration
// shows the clean sample without loading the engine.
import { CASH_COMMITTED, CLEAN, PAID_ORIGINAL, SEEDED_SUPPLIERS, supplierKey, type InvoiceFields } from "../config/trySample.js";
export { CASH_COMMITTED, CLEAN, PAID_ORIGINAL, SEEDED_SUPPLIERS, supplierKey, type InvoiceFields };
// An invoice's text and the check of what a visitor types: free of the PDF writer, so /rob runs them in the browser too.
export { checkCompose, invoiceText, type ComposeInput, type ComposeRefusal, type SupplierOnFile };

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

const DAY = 86_400_000;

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
 * The days the samples are dated later by, on this day: none while they are recent. Their dates are of November 2026 and
 * they are due 60 days on, so after SAMPLE_DAYS each is the same invoice with its dates moved, the last of them to today:
 * no sample is ever late, and its due date leaves two weeks or more to agree on paying early. (Until 27 Dec 2026 this was
 * 120 days, for the check on very old bills alone: from 9 January to the middle of March every sample would have been late.)
 */
export const SAMPLE_DAYS = 42;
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
