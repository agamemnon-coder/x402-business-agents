// The hands-on demo's clean sample invoice and the suppliers on file, as data only (no import of the engine), so the
// cloud Worker's illustration (cloud/src/scene.ts) shows this invoice without loading the engine. src/engine/tryWorld.ts
// uses and re-exports them. Test data only: the payees' IBANs are published test IBANs.

import { ALLOWLISTED_PAYEES } from "./payees.js";

/** The key a supplier on file is offered under: the first word of its name. */
export const supplierKey = (name: string): string => name.split(/\s+/)[0]!.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The seeded payees, with the street and city the composed invoice's letterhead shows. */
export const SEEDED_SUPPLIERS = ALLOWLISTED_PAYEES.map((p) => ({ key: supplierKey(p.name), name: p.name, iban: p.iban, bic: p.bic, street: p.address.street, city: `${p.address.postcode} ${p.address.city}` }));

export interface InvoiceFields {
  supplier: { name: string; street: string; city: string; bic: string }; invoiceNo: string; amountCents: number; issueDate: string; dueDate: string; iban: string;
  /** "Write your own" (15 Nov): the invoice's currency (EUR when absent) and a free-text note the visitor typed, printed as written. */
  currency?: "EUR" | "USD"; note?: string;
}

const BERGTEX = SEEDED_SUPPLIERS.find((s) => s.key === "bergtex")!;
/** The clean sample, on file and payable; the others are variations of it, so each tells one thing. The pages'
 * illustration shows this invoice (cloud/src/scene.ts). */
export const CLEAN: InvoiceFields = { supplier: BERGTEX, invoiceNo: "BTX-2026-21", amountCents: 185_000, issueDate: "2026-11-09", dueDate: "2027-01-08", iban: BERGTEX.iban };

/**
 * Bergtex's earlier invoice, which every test company starts with as already paid (src/engine/host.ts seedPaid): the
 * sample keyed PAID_SAMPLE (src/engine/tryWorld.ts) is this file, so sending it is the same file again, and its renumbered copy meets a paid
 * original. Its total differs from the clean sample's, so the clean one is never taken for a copy of it.
 */
export const PAID_ORIGINAL: InvoiceFields = { ...CLEAN, invoiceNo: "BTX-2026-17", amountCents: 162_000, issueDate: "2026-11-02", dueDate: "2027-01-04" };

/**
 * 17 Nov: the cash sample's context (src/engine/tryWorld.ts CASH_SAMPLE): filing it adds this much, once, to the test
 * company's EUR committed to other bills (a test value), so its EUR above the floor is spoken for. Data only: the page says it.
 */
export const CASH_COMMITTED = "1050.00";

// How a demo invoice writes its dates, amounts and lines: src/engine/invoicePdf.ts prints them, and /rob's bill
// (src/engine/composeText.ts printedText) reads the same without a PDF writer.
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const longDate = (iso: string) => { const [y, m, d] = iso.split("-").map(Number) as [number, number, number]; return `${d} ${MONTHS[m - 1]} ${y}`; };
export const eur = (cents: number, currency = "EUR") => `${currency} ${Math.floor(cents / 100).toLocaleString("en-US")}.${String(cents % 100).padStart(2, "0")}`;
/** What each seeded supplier sells: the one line of its invoice (test data). */
export const LINE_ITEMS: Record<string, string> = { bergtex: "Linen fabric, natural, as ordered", stockline: "Stock data licence, monthly" };
export const OTHER_LINE_ITEM = "Goods and services as agreed";
/** The last line of every demo invoice: what the document is. */
export const DEMO_FOOTER = "Demo · test money. A test invoice made by Purser's hands-on demo; no real supplier, no real money.";
/** The VAT rate on the demo's invoices (a German supplier's 19%). */
export const VAT_RATE = 0.19;

/** Net and VAT of a gross amount at 19%, the VAT line being what is left: the same split as invoiceText. */
export function vatSplit(grossCents: number): { net: number; vat: number } {
  const net = Math.round(grossCents / (1 + VAT_RATE));
  return { net, vat: grossCents - net };
}
