// A payment on the company's bank statement that carries no reference of Purser's (22 Dec 2026): someone may have paid a
// bill at the bank by hand. The import records such a line as unknown_end_to_end_id (./statementRecon.ts) and no bill
// knows of it. Here a bill finds the lines that could be its own, so a person sees them beside it before it is paid again.
//
//   - only when both agree: the account the line paid is the supplier's (the one on the invoice, or on file), by its
//     SHA-256, and the amount and currency are the invoice's; and the bank booked it on or after the invoice's own day;
//   - it only tells. Nothing is matched, booked, cleared or refused from it: a payment without a reference may as well be
//     another bill of the same supplier for the same amount. The one thing it stops is code paying such a bill alone
//     (src/ap/pay.ts payAlone): a person signs it;
//   - a bill the bank already booked under Purser's own reference shows a line only when that line names the invoice's
//     number: then it is a second payment of it, not next month's.
//
// A line may also carry an old file's hash in its text only, where anybody who saw it can write it. The import then says it
// of that file (another amount or currency, a second payment, or the payment itself until the file's own line comes); it is
// shown at the bill it may pay all the same.
//
// Once the bill's payment file was made (`filed`), the same lines say "this may be this payment, ask your bank", and two
// kinds are added, since the bank may have dropped Purser's reference: a debit of that amount and currency with no
// EndToEndId and no creditor account, and one that is still pending. For a bill without a file, a line the bank gave no
// creditor account for is not shown here: the import's own answer lists it.

import { accountMark, AccountsHeld } from "../db/accountMark.js";
import type { DB } from "../db/open.js";
import { ibanSha } from "../agents/invoice.js";
import { fromCents, toCents } from "../lib/money.js";
import { plainIban } from "../config/testIbans.js";
import { UNMATCHED_WORDS } from "../lib/ownBankWords.js";
import { moneyForPeople } from "../ap/lineFacts.js";

/** What a page shows of such a line: never the account. `on` is the day the bank gave, or null; `file`: the bill's file was made. */
export interface UnmatchedLine { amount: string; currency: string; on: string | null; file?: true }

/** At most this many beside one bill. */
const SHOWN = 5;
const bare = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
/** The line carries the payout's own reference where the bank keeps it, not only its hash in a text anybody can write. */
const BY_ITS_REFERENCE = (l: string) => `EXISTS (SELECT 1 FROM bank_files b WHERE b.request_id = ${l}.request_id AND substr(b.terms_sha256, 1, 35) = ${l}.end_to_end_id)`;
interface Row { amount_cents: number; currency: string; booking_date: string | null; iban_sha256: string | null; end_to_end_id: string | null; remittance: string }

/** An account as the ledger writes it, or null where that cannot be told now: then every line of the amount is shown, never none. */
function marked(db: DB, sha: string): string | null {
  try { return accountMark(db, sha); } catch (e) { if (e instanceof AccountsHeld) return null; throw e; }
}

function rows(db: DB, q: { total: string; currency: string; issue_date: string | null; accounts: ReadonlySet<string> | null; filed: boolean }): Row[] {
  let cents: number;
  try { cents = toCents(q.total); } catch { return []; }
  if (!(cents > 0)) return [];
  return (db.prepare(`SELECT amount_cents, currency, booking_date, iban_sha256, end_to_end_id, remittance FROM bank_statement_entries e
      WHERE (outcome = 'unknown_end_to_end_id' OR (NOT ${BY_ITS_REFERENCE("e")} AND (outcome IN ('amount_mismatch', 'currency_mismatch', 'duplicate_booking')
        OR (outcome = 'booked' AND EXISTS (SELECT 1 FROM bank_statement_entries o WHERE o.request_id = e.request_id AND o.entry_key <> e.entry_key AND o.credit_debit = 'DBIT' AND o.reversal = 0
          AND o.entry_status = 'BOOK' AND ${BY_ITS_REFERENCE("o")}))))) AND credit_debit = 'DBIT' AND reversal = 0 AND (entry_status = 'BOOK' OR ?) AND amount_cents = ? AND currency = ? ORDER BY rowid`)
    .all(q.filed ? 1 : 0, cents, q.currency) as Row[])
    .filter((l) => (l.iban_sha256 === null ? q.filed && l.end_to_end_id === null : q.accounts === null || q.accounts.has(l.iban_sha256)))
    .filter((l) => !l.booking_date || !q.issue_date || l.booking_date >= q.issue_date);
}

export function unmatchedLines(db: DB, inv: { vendor: string; invoice_no: string; currency: string; total: string; issue_date: string | null; /** Undefined: not known now, so every line of the amount may be its own. */ iban: string | null | undefined }, o: { settled: boolean; filed?: boolean }): UnmatchedLine[] {
  const accounts = new Set((db.prepare("SELECT iban_sha256 FROM beneficiaries WHERE status = 'ACTIVE' AND lower(name) = lower(?)").all(inv.vendor) as { iban_sha256: string }[]).map((b) => b.iban_sha256));
  const own = inv.iban === undefined ? null : inv.iban?.trim() ? marked(db, ibanSha(plainIban(inv.iban))) : undefined;
  if (own) accounts.add(own);
  const no = bare(inv.invoice_no);
  return rows(db, { ...inv, accounts: own === null ? null : accounts, filed: !!o.filed && !o.settled })
    .filter((l) => !o.settled || (no.length >= 4 && bare(l.remittance).includes(no)))
    .slice(0, SHOWN)
    .map((l) => ({ amount: fromCents(l.amount_cents), currency: l.currency, on: l.booking_date, ...(o.filed && !o.settled ? { file: true as const } : {}) }));
}

/** Whether such a line may be the payment of a file that was made, by its signed terms: said when it is handed out (./ownBank.ts fileWarning). */
export const maybeThisFile = (db: DB, t: { total: string; currency: string; iban_sha256: string; issue_date: string | null }): boolean =>
  rows(db, { ...t, accounts: ((m) => (m === null ? null : new Set([m])))(marked(db, t.iban_sha256)), filed: true }).length > 0;

/** The same, as one sentence where a payment is signed. */
export const unmatchedWarning = (l: UnmatchedLine, lang: "en" | "nl"): string => {
  const w = UNMATCHED_WORDS[lang], amount = moneyForPeople(l.currency, l.amount);
  return `${l.on ? w.line_on.replace("{day}", l.on).replace("{amount}", amount) : w.line.replace("{amount}", amount)}. ${l.file ? w.why_file : w.why}`;
};
