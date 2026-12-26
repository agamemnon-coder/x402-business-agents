// The columns of a converted ledger that hold a full account number or the text read from an invoice, encrypted at rest
// under the company's key (24 Dec 2026; AES-256-GCM, ./ledgerSeal.ts). Every read and write of one goes through here.
//
// A value is bound to its company, column and row, so one moved to another place does not open. In a converted ledger
// (./accountMark.ts account_form) a value that stands plain is refused; in any other they are kept plain, as before. A
// value that does not open throws DocUnopenable: no reader takes an empty text or another account in its place. Open
// outside a catch that answers "nothing found".
import { isMarked } from "./accountMark.js";
import { DocUnopenable, LEDGER_SEALED, openLedgerText, sealLedgerText } from "./ledgerSeal.js";
import type { DB } from "./open.js";

/** Table, column and what names the row. */
export const SEALED_COLUMNS = {
  "ap_invoices.reading_json": ["id"],
  "invoices.extracted_json": ["invoice_no"],
  "payee_changes.new_iban": ["change_id"],
  "payee_adds.iban": ["add_id"],
  "payee_adds.details_json": ["add_id"],
  "ap_corrections.before_json": ["invoice_id", "n"],
  "ap_corrections.after_json": ["invoice_id", "n"],
  "bank_files.xml": ["proposal_id"],
  "agent_messages.text": ["id"],
} as const satisfies Record<string, readonly string[]>;
export type SealedColumn = keyof typeof SEALED_COLUMNS;

const aadOf = (column: SealedColumn, row: readonly (string | number)[]): string => [column, ...row.map((x) => String(x))].join("|");

/** What is stored for a new value of this row: encrypted in a converted ledger, else as it is. */
export function sealColumn(db: DB, column: SealedColumn, row: string | number | readonly (string | number)[], plain: string): string {
  if (!isMarked(db)) return plain;
  const sealed = sealLedgerText(db, plain, aadOf(column, Array.isArray(row) ? row : [row as string | number]));
  if (!sealed.startsWith(LEDGER_SEALED)) throw new DocUnopenable("this ledger keeps account numbers encrypted, and there is no key for it here: nothing is stored");
  return sealed;
}

/** What is stored for words that no payment is checked against: encrypted wherever this ledger has a key, converted or not. */
export function sealWords(db: DB, column: "agent_messages.text", row: number, plain: string): string {
  return isMarked(db) ? sealColumn(db, column, row, plain) : sealLedgerText(db, plain, aadOf(column, [row]));
}

/** A value as it stood before its ledger was converted (./accountConvert.ts): plain, or its words encrypted already. */
export function beforeConversion(db: DB, column: SealedColumn, row: readonly (string | number)[], stored: string): string {
  return openLedgerText(db, stored, aadOf(column, row));
}

/** A stored value as text. */
export function openColumn(db: DB, column: SealedColumn, row: string | number | readonly (string | number)[], stored: string): string {
  if (!stored.startsWith(LEDGER_SEALED) && isMarked(db)) throw new DocUnopenable(`a value of ${column} stands unencrypted where only an encrypted one may: it is refused and not used`);
  return openLedgerText(db, stored, aadOf(column, Array.isArray(row) ? row : [row as string | number]));
}
