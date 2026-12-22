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
// A line the bank gave no creditor account for is never shown here: the import's own answer lists it.

import type { DB } from "../db/open.js";
import { ibanSha } from "../agents/invoice.js";
import { fromCents, toCents } from "../lib/money.js";
import { plainIban } from "../config/testIbans.js";
import { UNMATCHED_WORDS } from "../lib/ownBankWords.js";
import { moneyForPeople } from "../ap/lineFacts.js";

/** What a page shows of such a line: never the account. `on` is the day the bank gave, or null. */
export interface UnmatchedLine { amount: string; currency: string; on: string | null }

/** At most this many beside one bill. */
const SHOWN = 5;
const bare = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

export function unmatchedLines(db: DB, inv: { vendor: string; invoice_no: string; currency: string; total: string; issue_date: string | null; iban: string | null }, o: { settled: boolean }): UnmatchedLine[] {
  let cents: number;
  try { cents = toCents(inv.total); } catch { return []; }
  if (!(cents > 0)) return [];
  const accounts = new Set((db.prepare("SELECT iban_sha256 FROM beneficiaries WHERE status = 'ACTIVE' AND lower(name) = lower(?)").all(inv.vendor) as { iban_sha256: string }[]).map((b) => b.iban_sha256));
  if (inv.iban?.trim()) accounts.add(ibanSha(plainIban(inv.iban)));
  const no = bare(inv.invoice_no);
  return (db.prepare(`SELECT amount_cents, currency, booking_date, iban_sha256, remittance FROM bank_statement_entries
      WHERE outcome = 'unknown_end_to_end_id' AND credit_debit = 'DBIT' AND reversal = 0 AND entry_status = 'BOOK' AND amount_cents = ? AND currency = ? ORDER BY rowid`)
    .all(cents, inv.currency) as { amount_cents: number; currency: string; booking_date: string | null; iban_sha256: string | null; remittance: string }[])
    .filter((l) => l.iban_sha256 !== null && accounts.has(l.iban_sha256))
    .filter((l) => !l.booking_date || !inv.issue_date || l.booking_date >= inv.issue_date)
    .filter((l) => !o.settled || (no.length >= 4 && bare(l.remittance).includes(no)))
    .slice(0, SHOWN)
    .map((l) => ({ amount: fromCents(l.amount_cents), currency: l.currency, on: l.booking_date }));
}

/** The same, as one sentence where a payment is signed. */
export const unmatchedWarning = (l: UnmatchedLine, lang: "en" | "nl"): string => {
  const w = UNMATCHED_WORDS[lang], amount = moneyForPeople(l.currency, l.amount);
  return `${l.on ? w.line_on.replace("{day}", l.on).replace("{amount}", amount) : w.line.replace("{amount}", amount)}. ${w.why}`;
};
