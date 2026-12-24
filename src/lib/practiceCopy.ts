// A copy of one's own invoice to try the signing with (22 Dec 2026): the free trial's "test copy"
// (cloud/src/try/pilotFive.ts) and a pilot company's "practice copy" (src/engine/host.ts practiceCopy) are made here, from
// one code. The original names a real bank account, so it is never paid in a sandbox and stays exactly as it is; the copy
// has its own number, a supplier on file with a published test IBAN, and says what it is.
// Pure: no imports, so the Worker's route table reads it without the engine.

/** What the simulated bank pays in one invoice (src/engine/tryWorld.ts checkCompose). */
export const COPY_RANGE = { min_cents: 10_000, max_cents: 500_000 } as const;

export interface CopyOf { id: string; invoice_no: string; currency: string; total: string; due_date: string | null }
/** The net and VAT a copy prints: the original's own. No rate where the original has none, or more than one. */
export interface CopyVat { net_cents: number; vat_cents: number; pct: number | null }
export interface CopySupplier { key: string; iban: string }
export interface CopyLabel {
  /** Before the original's own number. The number is never copied bare: the same number and total from another supplier is what a copied invoice looks like, and the checks rightly hold it. */
  prefix: string;
  /** Before a number of its own, where the original's cannot be read back from the page. */
  own: string;
  note: string;
}
export type CopyInput = { supplier_key: string; invoice_no: string; amount: string; issue_date: string; due_date: string; iban: string; currency: string; note: string };

/**
 * A pilot company's copy: it says so in its number, so in the signed terms and in every list, and above and under its page
 * (src/engine/invoicePdf.ts). No note: a sentence about the copy is none of an invoice's own lines, so the checks held it
 * back from "pays alone" for words Purser wrote itself (24 Dec 2026, the pilot walk).
 */
export const PRACTICE: CopyLabel = { prefix: "Practice-copy-", own: "Practice-copy-", note: "" };

const LONGEST = 32;
const cents = (s: string): number | null => { const m = /^(\d{1,9})\.(\d{2})$/.exec(s); return m ? Number(m[1]) * 100 + Number(m[2]) : null; };
const addDays = (now: Date, d: number) => new Date(Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);

/** The numbers to try, in order: the original's behind the prefix, then one of its own. */
export function copyNumbers(no: string, id: string, l: CopyLabel): string[] {
  const clean = no.replace(/[^A-Za-z0-9/-]/g, "-").replace(/-+/g, "-").replace(/^[-/]+/, "").slice(0, Math.min(28, LONGEST - l.prefix.length));
  return [...(/^.+\d/.test(clean) ? [`${l.prefix}${clean}`] : []), `${l.own}${id.replace(/[^A-Za-z0-9]/g, "").slice(-6) || "1"}1`];
}

/** Why no copy is made of this invoice for its amount or currency, or null. */
export function copyRangeRefusal(inv: CopyOf): "amount" | "currency" | null {
  const c = cents(inv.total);
  if (c === null || c < COPY_RANGE.min_cents || c > COPY_RANGE.max_cents) return "amount";
  return inv.currency === "EUR" || inv.currency === "USD" ? null : "currency";
}

/** The original's own net and VAT, when they are read and add up to its total to the cent; null: the copy prints its total alone. */
export function copyVat(inv: { subtotal: string; tax: string; total: string }): CopyVat | null {
  const net = cents(inv.subtotal), vat = cents(inv.tax), total = cents(inv.total);
  if (net === null || vat === null || total === null || net <= 0 || net + vat !== total) return null;
  const pct = Math.round((vat * 100) / net);
  return { net_cents: net, vat_cents: vat, pct: Math.abs(Math.round((net * pct) / 100) - vat) <= 1 ? pct : null };
}

/** What is filed, once per number to try: the same amount, in the currency given (the pilot sandbox gives euros, the only currency its practice accounts receive), and the same due date where it is still ahead. */
export function copyInputs(inv: CopyOf, sup: CopySupplier, l: CopyLabel, now: Date): CopyInput[] {
  const today = addDays(now, 0), due = inv.due_date && inv.due_date >= today && inv.due_date <= addDays(now, 60) ? inv.due_date : addDays(now, 30);
  return copyNumbers(inv.invoice_no, inv.id, l).map((invoice_no) => ({ supplier_key: sup.key, invoice_no, amount: inv.total, issue_date: today, due_date: due, iban: sup.iban, currency: inv.currency, note: l.note }));
}

/**
 * Whether the checks that would hold the original, were it live, still say so (src/engine/host.ts wouldOf): then no copy
 * of it is made. A duplicate, a changed account or an unverified sender counts for a practice run too. A supplier Purser
 * has not seen is the one wait every first invoice meets, and does not hold the copy.
 */
export const heldByChecks = (would: { route: string; code: string | null }): boolean =>
  !(would.route === "pay_alone" || would.route === "ask_cfo" || (would.route === "wait" && would.code === "new_supplier"));
