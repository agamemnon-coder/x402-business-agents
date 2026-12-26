// What counts as a supplier's bill, in one place (24 Dec 2026): what the books' exports name, what the picture of the
// payables counts as owed, and what a payment is joined to. A receipt is money already spent, a reminder repeats a bill
// that is on file, a credit note is money back, and a document nobody could read is not a bill yet. No imports: Purser
// Cloud's Worker asks it too (cloud/src/read.ts), and the engine must not come with it.

/** The findings that say a document asks for no payment of its own, whatever the reader called it. */
const NOT_A_BILL = new Set(["receipt", "not_an_invoice", "reminder", "credit_note"]);
type Seen = { doc_kind?: string | null; findings?: readonly { code: string; level: string; cleared?: string }[] | null };

/** Whether this document is a bill: an invoice, and by no finding a receipt, a reminder or a credit note (one a person cleared no longer says so). */
export const isBill = (inv: Seen): boolean =>
  (inv.doc_kind ?? "invoice") === "invoice" && !(inv.findings ?? []).some((f) => NOT_A_BILL.has(f.code) && !f.cleared);
