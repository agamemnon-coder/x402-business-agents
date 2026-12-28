// What a visitor types for "write your own" (the hands-on demo) and on /rob's bill: the typed fields checked, and the
// invoice's text they make. Taken out of ./tryWorld.ts on 24 Dec 2026, word for word, so that the same rules run in the
// browser on /rob (src/rob/judge.ts) without the PDF writer; tryWorld.ts passes them on.
import { ibanValid, parseApFallback } from "../ap/reading.js";
import { DEMO_FOOTER, eur, LINE_ITEMS, longDate, OTHER_LINE_ITEM, SEEDED_SUPPLIERS, vatSplit, type InvoiceFields } from "../config/trySample.js";

/** A supplier on file, as the visitor's "write your own" offers it. Its IBAN is a published test IBAN. */
export interface SupplierOnFile { key: string; name: string; iban: string; bic: string }

const groups = (iban: string) => iban.replace(/(.{4})/g, "$1 ").trim();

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

/**
 * The same invoice as its PDF prints it (src/engine/invoicePdf.ts) and as Purser reads that PDF back: with the bill-to
 * block, the line it bills and the footer. /rob checks this text, so the engine and the page read the same document;
 * test/rob-judge.test.ts holds it to a real PDF, line by line.
 */
export function printedText(f: InvoiceFields, supplierKey: string, billTo: string): string {
  const { net, vat } = vatSplit(f.amountCents), cur = f.currency ?? "EUR";
  return [
    f.supplier.name,
    `${f.supplier.street}, ${f.supplier.city}`,
    `INVOICE ${f.invoiceNo}`,
    `Invoice date: ${longDate(f.issueDate)}`,
    `Due date: ${longDate(f.dueDate)}`,
    "BILL TO", billTo,
    "DESCRIPTION QTY UNIT PRICE AMOUNT",
    `${LINE_ITEMS[supplierKey] ?? OTHER_LINE_ITEM} 1 ${eur(net, cur)} ${eur(net, cur)}`,
    `Subtotal ${eur(net, cur)}`,
    `VAT 19% ${eur(vat, cur)}`,
    `Total due ${eur(f.amountCents, cur)}`,
    "PAYMENT DETAILS",
    `IBAN: ${groups(f.iban)}`,
    `BIC: ${f.supplier.bic}`,
    `Payment reference: ${f.invoiceNo}`,
    ...(f.note ? ["NOTE", `Note: ${f.note}`] : []),
    DEMO_FOOTER,
  ].join("\n");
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

/**
 * The typed fields checked, each refusal naming its field; on success the invoice's fields. `anyAmount` (/rob, 24 Dec
 * 2026): any amount above zero, not only what the demo's simulated bank can plan; the checks then decide on it.
 */
export function checkCompose(i: ComposeInput, suppliers: readonly SupplierOnFile[], now: Date, o: { anyAmount?: true } = {}): InvoiceFields | ComposeRefusal {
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
  if (o.anyAmount) { if (cents <= 0) return no("amount", "amount is above zero"); }
  else if (cents > 500_000 || cents < 10_000) return no("amount", "Demo invoices go from EUR 100 to EUR 5,000.");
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
