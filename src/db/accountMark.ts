// An account's fingerprint as one ledger keeps it (24 Dec 2026). It was the plain SHA-256 of the account
// (src/lib/ibanSha.ts); beside the last four digits that gives an IBAN back in seconds. In a ledger that was converted
// (./accountConvert.ts) it is a mark: HMAC-SHA-256 of that SHA-256 under a key of the company, which is not in the ledger
// (cloud/src/engine/fileKey.ts). A runner's ledger has no such key and stays plain: its disk is the company's own.
//
//   - A ledger is wholly in one form, and account_form says which: "plain", or the id of the key. The triggers the
//     conversion makes refuse a value in any other form, so a write that forgot this file fails and says so.
//   - A question about an account is asked in the ledger's own form. Where that cannot be made (the key is away, or is not
//     the one the ledger was marked with) AccountsHeld is thrown: never an answer "no such row", which a check of a denied
//     account, a frozen payee or a duplicate would read as "nothing against it".
//   - What people sign keeps the plain SHA-256 (creditor.iban_sha256 of a bank file, a call-back's statement): those
//     bytes never change. account_marks holds the plain hash of each mark, encrypted, for the statement made again.
import { ACCOUNT_MARK, markedWith } from "../lib/accountForm.js";
import { DocUnopenable, LEDGER_SEALED, ledgerSealOf, openLedgerText, sealLedgerText } from "./ledgerSeal.js";
import type { DB } from "./open.js";

/** An account question that cannot be answered now: whoever asks holds the payment, the invoice or the change. */
export class AccountsHeld extends DocUnopenable {
  constructor(message: string) { super(message); this.name = "AccountsHeld"; }
}

/**
 * A hold's own question, asked where a value it needs may not open: that is a hold too, said in words. Only for a caller
 * that refuses on any words: an executor right before a create at the bank.
 */
export function heldUnopened(ask: () => string | null): string | null {
  try { return ask(); } catch (e) {
    if (!(e instanceof DocUnopenable)) throw e;
    return `what this payment has to be checked against could not be read (${e.message}); nothing is paid until it can be`;
  }
}

/** What a mark is of, so that a mark of one kind never equals one of another. */
export type MarkOf = "account" | "statement-line" | "payee-name" | "own-bill";

/** "plain", or the id of the key this whole ledger is marked with. A ledger from before the table is plain. */
export function ledgerForm(db: DB): string {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'account_form'").get()) return "plain";
  const form = (db.prepare("SELECT form FROM account_form WHERE id = 'main'").get() as { form: string } | undefined)?.form;
  // Marks without the row that says so: never read as a plain ledger, whose questions would then find nothing.
  if (!form && db.prepare("SELECT 1 FROM account_marks LIMIT 1").get()) throw new AccountsHeld("this ledger holds marks of accounts and does not say under which key: nothing about an account is answered");
  return form ?? "plain";
}
export const isMarked = (db: DB): boolean => ledgerForm(db) !== "plain";

/** The mark of a plain hash under the key `kid` (null: the company's current one). */
export function markUnder(db: DB, kid: string | null, plain: string, of: MarkOf = "account"): string {
  const seal = ledgerSealOf(db);
  if (!seal?.mark) throw new AccountsHeld("this ledger's accounts are marked with a key that is not here: nothing about an account is answered");
  let m: { kid: string; hex: string };
  try { m = seal.mark(kid, `${of}|${plain}`); } catch (e) { throw new AccountsHeld((e as Error).message); }
  const mark = `k1.${m.kid}.${m.hex}`;
  if (!ACCOUNT_MARK.test(mark) || (kid !== null && m.kid !== kid)) throw new AccountsHeld("the key at hand is not the one this ledger's accounts are marked with: nothing about an account is answered");
  return mark;
}

/** A fingerprint in this ledger's own form: the plain hash of a plain ledger, else its mark. One already in that form is given back. */
export function accountMark(db: DB, v: string, of: MarkOf = "account"): string {
  const form = ledgerForm(db), kid = markedWith(v);
  if (kid !== null) {
    if (kid === form) return v;
    throw new AccountsHeld("this account's mark was made with another key than this ledger's: whose account it is cannot be told");
  }
  return form === "plain" ? v : markUnder(db, form, v, of);
}

/** The same, for a value about to be written: a mark's plain hash is kept beside it, encrypted, in the caller's own transaction. */
export function storeAccount(db: DB, v: string): string {
  const mark = accountMark(db, v);
  if (mark !== v) db.prepare("INSERT INTO account_marks (mark, sealed_sha) VALUES (?, ?) ON CONFLICT(mark) DO NOTHING").run(mark, sealLedgerText(db, v, marksAad(mark)));
  return mark;
}

/** Whether two fingerprints are one account, each plain or marked. Throws AccountsHeld where that cannot be told. */
export function sameAccount(db: DB, a: string, b: string): boolean {
  const x = markedWith(a), y = markedWith(b);
  if (x === y) return a === b;
  if (x !== null && y !== null) throw new AccountsHeld("two accounts are marked with different keys: whether they are one cannot be told");
  return x === null ? markUnder(db, y, a) === b : a === markUnder(db, x, b);
}

const marksAad = (mark: string): string => `account_marks|${mark}`;

/**
 * The plain hash of a stored fingerprint, for a statement a person signed over it. It is marked again and compared, so a
 * changed row gives nothing.
 */
export function plainAccountSha(db: DB, v: string): string {
  const kid = markedWith(v);
  if (kid === null) return v;
  const r = db.prepare("SELECT sealed_sha FROM account_marks WHERE mark = ?").get(v) as { sealed_sha: string } | undefined;
  if (!r || !r.sealed_sha.startsWith(LEDGER_SEALED)) throw new AccountsHeld("the account behind a mark is not kept in this ledger: what was signed over it cannot be checked");
  const plain = openLedgerText(db, r.sealed_sha, marksAad(v));
  if (markUnder(db, kid, plain) !== v) throw new AccountsHeld("the account behind a mark is not the one it was made of: what was signed over it cannot be checked");
  return plain;
}
