// One booked invoice or credit note as a UBL 2.1 file, for a bookkeeping package that takes one by upload or by e-mail
// (30 Dec 2026; docs/integrations/ubl-for-bookkeeping.md). In the fields of Peppol BIS Billing 3.0, which the Dutch NLCIUS
// builds on, as far as Purser knows them: what it does not know is left out, never filled in with a guess.
//
// Purser is not the supplier. The file says so in its own note, carries no bank account and no payment instruction, and is
// marked as a copy; src/ap/peppol.ts and src/workplace/ubl.ts know that mark, so a file that comes back in is never paid.
// The amounts are the booked lines', in whole cents. No library: a few elements, each value escaped.

/** What marks a file as Purser's own copy: before the invoice's id in Purser, in the file's reference and in its note. */
export const COPY_MARK = "purser-copy:";
const MARKED = /purser-copy:([\w.-]{1,60})/i;
/** The invoice a UBL file is Purser's own copy of, from its references and notes; null for any other file. */
export const copyOf = (words: readonly string[]): string | null => { for (const w of words) { const m = MARKED.exec(w); if (m) return m[1]!; } return null; };

export interface UblLine { /** What it is for: the account's name, or the supplier's own words where they are known. */ name: string; /** The company's own ledger account (BT-133). */ account: string; net_cents: number; vat_cents: number; /** Purser's own VAT code (src/ledger/vat.ts). */ vat: { code: string; rate: number; reverse: boolean; anyRate: boolean } }
export interface UblSource {
  kind: "invoice" | "credit_note"; id: string; number: string; issue_date: string; due_date: string; currency: string;
  supplier: { name: string; vat_id: string }; buyer: string; credits: string;
  /** Positive, also for a credit note: the kind of document says which way the money goes. */
  lines: UblLine[];
  /** The supplier's own document, when it is a PDF. */
  pdf: Uint8Array | null;
}

/** VAT rates in the EU, the United Kingdom, Norway and Switzerland: what VAT of another country can be. A rate is named only when the bill's own amounts are exactly one of these. */
const RATES = [2.1, 2.6, 3, 3.8, 4, 4.8, 5, 5.5, 6, 7, 7.7, 8, 8.1, 9, 9.5, 10, 11, 12, 13, 13.5, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 25.5, 27];
/** The rate of a line's VAT; null when it is another country's and the amounts fit no rate, or more than one. */
export function rateOf(l: Pick<UblLine, "net_cents" | "vat_cents" | "vat">): number | null {
  if (l.vat.reverse) return 0;
  if (!l.vat.anyRate) return l.vat.rate;
  const fits = RATES.filter((r) => Math.abs(Math.round((l.net_cents * r) / 100) - l.vat_cents) <= 1);
  return fits.length === 1 ? fits[0]! : null;
}

/** Why a document cannot be written as UBL without making something up, or null. */
export function noUbl(s: Pick<UblSource, "issue_date" | "number" | "lines">): "date" | "number" | "rate" | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.issue_date)) return "date";
  if (!s.number.trim()) return "number";
  return s.lines.length === 0 || s.lines.some((l) => rateOf(l) === null) ? "rate" : null;
}

// Whatever XML 1.0 cannot hold is a space; then the five characters it gives a meaning.
const text = (s: string, max = 300): string => s.replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const money = (c: number): string => `${c < 0 ? "-" : ""}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, "0")}`;
const cbc = (name: string, value: string, attrs = ""): string => `<cbc:${name}${attrs}>${value}</cbc:${name}>`;
const cac = (name: string, ...kids: (string | null)[]): string => `<cac:${name}>${kids.filter(Boolean).join("")}</cac:${name}>`;

function base64(b: Uint8Array): string {
  return Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("base64");
}

/** The note in the file itself, in both languages: a person may meet it far from Purser. */
export const copyNote = (id: string): string => `Gemaakt door Purser uit de factuur van de leverancier, voor de boekhouding. Purser is niet de leverancier. Dit is geen betaalverzoek. / Made by Purser from the supplier's invoice, for the bookkeeping. Purser is not the supplier. This is no request for payment. (${COPY_MARK}${id})`;

/** The file. Throws where noUbl has a reason: the caller names such a document instead. */
export function ublCopy(s: UblSource): string {
  const no = noUbl(s);
  if (no) throw new Error(`${s.id} cannot be written as UBL: ${no}`);
  const credit = s.kind === "credit_note", root = credit ? "CreditNote" : "Invoice", cur = ` currencyID="${text(s.currency, 3)}"`, amt = (name: string, c: number) => cbc(name, money(c), cur);
  // Dutch or foreign VAT that was charged is "S"; reverse-charged is "AE"; without VAT the reason is not known, so "E" with only that said.
  const category = (l: UblLine): { id: "S" | "AE" | "E"; rate: number } => { const rate = rateOf(l)!; return l.vat.reverse ? { id: "AE", rate: 0 } : rate === 0 ? { id: "E", rate: 0 } : { id: "S", rate }; };
  const tax = (name: string, c: { id: string; rate: number }, why = "") => cac(name, cbc("ID", c.id), cbc("Percent", String(c.rate)), why ? cbc("TaxExemptionReason", why) : null, cac("TaxScheme", cbc("ID", "VAT")));
  const WHY = { S: "", AE: "Btw verlegd / Reverse charge", E: "Geen btw op de factuur van de leverancier / No VAT on the supplier's invoice" };
  const groups = new Map<string, { c: ReturnType<typeof category>; net: number; vat: number }>();
  for (const l of s.lines) { const c = category(l), k = `${c.id}|${c.rate}`, g = groups.get(k) ?? { c, net: 0, vat: 0 }; g.net += l.net_cents; g.vat += l.vat_cents; groups.set(k, g); }
  const net = s.lines.reduce((n, l) => n + l.net_cents, 0), vat = s.lines.reduce((n, l) => n + l.vat_cents, 0);
  const vatId = s.supplier.vat_id.replace(/[\s.-]/g, "").toUpperCase(), known = /^[A-Z]{2}[0-9A-Z+*]{2,13}$/.test(vatId), country = known ? (vatId.startsWith("EL") ? "GR" : vatId.slice(0, 2)) : "";
  const reference = (id: string, about: string, pdf: Uint8Array | null) => cac("AdditionalDocumentReference", cbc("ID", text(id, 80)), cbc("DocumentDescription", about),
    pdf ? cac("Attachment", cbc("EmbeddedDocumentBinaryObject", base64(pdf), ` mimeCode="application/pdf" filename="${s.id.replace(/[^\w-]/g, "_")}.pdf"`)) : null);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">${[
    cbc("CustomizationID", "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0"), cbc("ProfileID", "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0"),
    cbc("ID", text(s.number, 200)), cbc("IssueDate", s.issue_date), !credit && /^\d{4}-\d{2}-\d{2}$/.test(s.due_date) ? cbc("DueDate", s.due_date) : null, cbc(`${root}TypeCode`, credit ? "381" : "380"),
    cbc("Note", text(copyNote(s.id), 600)), cbc("DocumentCurrencyCode", text(s.currency, 3)),
    // Purser's own number for the document: the buyer's reference, which Peppol asks for (BT-10).
    cbc("BuyerReference", text(s.id, 80)),
    credit && s.credits.trim() ? cac("BillingReference", cac("InvoiceDocumentReference", cbc("ID", text(s.credits, 200)))) : null,
    reference(`${COPY_MARK}${s.id}`, s.pdf ? "De factuur van de leverancier / The supplier's own invoice" : "Zonder de factuur van de leverancier / Without the supplier's own invoice", s.pdf),
    cac("AccountingSupplierParty", cac("Party", cac("PartyName", cbc("Name", text(s.supplier.name))), country ? cac("PostalAddress", cac("Country", cbc("IdentificationCode", country))) : null,
      known ? cac("PartyTaxScheme", cbc("CompanyID", vatId), cac("TaxScheme", cbc("ID", "VAT"))) : null, cac("PartyLegalEntity", cbc("RegistrationName", text(s.supplier.name))))),
    cac("AccountingCustomerParty", cac("Party", cac("PartyName", cbc("Name", text(s.buyer))), cac("PartyLegalEntity", cbc("RegistrationName", text(s.buyer))))),
    // An amount that is due needs a day or terms (BR-CO-25); without a day, where it can be read.
    credit || !/^\d{4}-\d{2}-\d{2}$/.test(s.due_date) ? cac("PaymentTerms", cbc("Note", credit ? "Zie de creditnota van de leverancier / See the supplier's own credit note" : "Zie de factuur van de leverancier / See the supplier's own invoice")) : null,
    cac("TaxTotal", amt("TaxAmount", vat), ...[...groups.values()].map((g) => cac("TaxSubtotal", amt("TaxableAmount", g.net), amt("TaxAmount", g.vat), tax("TaxCategory", g.c, WHY[g.c.id])))),
    cac("LegalMonetaryTotal", amt("LineExtensionAmount", net), amt("TaxExclusiveAmount", net), amt("TaxInclusiveAmount", net + vat), amt("PayableAmount", net + vat)),
    ...s.lines.map((l, i) => cac(`${root}Line`, cbc("ID", String(i + 1)), cbc(credit ? "CreditedQuantity" : "InvoicedQuantity", "1", ' unitCode="C62"'), amt("LineExtensionAmount", l.net_cents), l.account ? cbc("AccountingCost", text(l.account, 40)) : null,
      cac("Item", cbc("Name", text(l.name, 100) || "-"), tax("ClassifiedTaxCategory", category(l))), cac("Price", amt("PriceAmount", l.net_cents)))),
  ].filter(Boolean).join("")}</${root}>\n`;
}
