// What a bank statement line can say of a bank file's payment (src/payouts/statementRecon.ts), on its own so the books
// (./ownBankState.ts) read it without the importer.

export type ReconOutcome = "booked" | "pending" | "returned" | "amount_mismatch" | "currency_mismatch" | "unknown_end_to_end_id" | "duplicate_booking" | "iban_mismatch"
  | "return_reversed" | "conflicting_restatement" | "booked_before_file" | "credit_unmarked" | "dated_ahead";
export const RECON_OUTCOMES: readonly ReconOutcome[] = ["booked", "pending", "returned", "amount_mismatch", "currency_mismatch", "unknown_end_to_end_id", "duplicate_booking", "iban_mismatch",
  "return_reversed", "conflicting_restatement", "booked_before_file", "credit_unmarked", "dated_ahead"];
/** The outcomes a person must read: the statement does not show what was signed, or not plainly. */
export const RECON_FLAGS: ReadonlySet<ReconOutcome> = new Set(["amount_mismatch", "currency_mismatch", "unknown_end_to_end_id", "duplicate_booking", "iban_mismatch", "return_reversed", "conflicting_restatement", "booked_before_file", "credit_unmarked", "dated_ahead"]);
