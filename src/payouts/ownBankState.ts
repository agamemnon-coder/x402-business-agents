// What is known of a filed bank file (src/payouts/bankFile.ts), read from what the bank's statements recorded
// (./statementRecon.ts) and what an owner answered about a flagged line (./ownBank.ts). One function says the state, and
// one, built on it, says whether Purser's books hold the payment; the invoice's status, the stored ledger, the exports and
// the register all ask it (24 Dec 2026). It only reads: the payout row stays FILED and the signed terms stay as they are.
//
//   - FILED is never read as paid: only a statement line that shows exactly what was signed says the bank booked it.
//   - The books follow `booked` and nothing else. A flagged, pending or returned line books nothing, and neither does an
//     owner's own record that the bank paid ("confirmed"): the books rest on the bank's own line.
//   - It is read from the recorded rows each time, so a stopped process books on the next sync what it had not booked yet,
//     and the same statement twice books nothing twice (src/ledger/feed.ts keys the entry by the payout).

import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import type { BankAnswer, FlaggedLine, OwnBankStateName } from "../lib/ownBankWords.js";
import { RECON_FLAGS, type ReconOutcome } from "./reconOutcomes.js";

/**
 * What Purser knows of a filed bank file. `filed`: written and handed out, not paid. `confirmed`: the bank paid it, by an
 * owner's own record of what the bank said. `unpaid`: an owner recorded that it did not, while another line still shows the
 * payment (booked before a flagged return, or pending), so the file stays closed.
 */
export interface OwnBankState {
  state: OwnBankStateName;
  filed_at: string;
  /** The day the bank gave for what the state says (booked, returned), or null. */
  on: string | null;
  /** state check: the last flag a person reads, and what the line said (last four digits at most). */
  flag: ReconOutcome | null;
  detail: string | null;
  /** state check: every line that asks for a check, as an owner signs for them. */
  lines?: FlaggedLine[];
  /** state check: "the bank did not pay it" would hand the same file out again; absent while another line keeps it closed. */
  reopens?: true;
  /** state filed: an owner recorded that the bank did not pay it, so the file is open again; the bank may still hold it. */
  reopened?: true;
  /** Said by who shows an invoice, state booked: the invoice counts as paid in Purser's books (it follows on the next sync). */
  in_books?: true;
}

export interface LineRow { entry_key: string; outcome: ReconOutcome; amount_cents: number; currency: string; booking_date: string | null; detail: string; recorded_at: string; answer: BankAnswer | null; cleared_at: string | null }
/** Every statement line on record for this payment, with what an owner answered about it: "paid" once said counts for good. */
export const linesOf = (db: DB, proposalId: string): LineRow[] =>
  db.prepare(`SELECT e.entry_key, e.outcome, e.amount_cents, e.currency, e.booking_date, e.detail, e.recorded_at, c.answer, c.cleared_at FROM bank_statement_entries e
      LEFT JOIN bank_statement_clears c ON c.entry_key = e.entry_key AND (c.answer = 'paid' OR NOT EXISTS (SELECT 1 FROM bank_statement_clears p WHERE p.entry_key = e.entry_key AND p.answer = 'paid'))
      WHERE e.proposal_id = ? ORDER BY e.rowid`).all(proposalId) as LineRow[];
/** Money in that names this payment: it left the bank once, so its file never opens again, whatever an owner answers. */
const cameBackOnce = (l: LineRow) => l.outcome === "credit_unmarked";
/** Whether this line, answered or not, keeps the payment's file closed: any line but one an owner answered with "the bank did not pay it". */
export const keepsClosed = (l: LineRow) => l.answer !== "not_paid" || cameBackOnce(l);
export const asks = (l: LineRow) => l.answer === null && RECON_FLAGS.has(l.outcome);

/** Read from the statement lines recorded for this payment; null when no file was made. An unanswered flag wins: a person reads it first. */
export function ownBankState(db: DB, proposalId: string): OwnBankState | null {
  const file = !hasBankFiles(db) ? undefined : db.prepare("SELECT filed_at FROM bank_files WHERE proposal_id = ?").get(proposalId) as { filed_at: string } | undefined;
  if (!file) return null;
  const all = linesOf(db, proposalId);
  const last = (o: ReconOutcome) => all.filter((l) => l.answer === null && l.outcome === o).at(-1);
  const said = (answer: BankAnswer) => all.filter((l) => l.answer === answer).sort((x, y) => (x.cleared_at! < y.cleared_at! ? -1 : 1)).at(-1);
  const after = (answer: LineRow | undefined, l: LineRow) => !!answer && answer.cleared_at! >= l.recorded_at;
  const say = (state: OwnBankStateName, l?: { booking_date: string | null }): OwnBankState => ({ state, filed_at: file.filed_at, on: l?.booking_date ?? null, flag: null, detail: null });
  const flag = all.filter(asks).at(-1);
  if (flag) return { ...say("check", flag), flag: flag.outcome, detail: flag.detail, lines: openFlags(db, proposalId, "paid"), ...(reopens(db, proposalId) ? { reopens: true as const } : {}) };
  const returned = last("returned"), booked = last("booked"), pending = last("pending"), paid = said("paid"), denied = paid ? undefined : said("not_paid");
  // Money back stands, unless an owner recorded after it that the bank did pay (a return the bank took back).
  if (returned && !after(paid, returned)) return say("returned", returned);
  // Booked stands, unless an owner recorded after it that the bank did not pay (a return whose line was flagged).
  if (booked && !after(denied, booked)) return say("booked", booked);
  if (paid) return say("confirmed");
  if (pending && !booked && !after(denied, pending)) return say("pending", pending);
  if (booked || pending || all.some(cameBackOnce)) return say("unpaid");
  return all.length ? { ...say("filed"), reopened: true } : say("filed");
}

/**
 * The lines an owner's passkey is asked over for this answer, so a new line is never cleared unseen: the flagged ones
 * nobody answered yet. When there are none, "the bank paid it" may still put a wrong "did not pay" right: then the lines
 * that carry that answer. Never the reverse.
 */
export function openFlags(db: DB, proposalId: string, answer: BankAnswer): FlaggedLine[] {
  const all = linesOf(db, proposalId), open = all.filter(asks);
  return (open.length || answer === "not_paid" ? open : all.filter((l) => l.answer === "not_paid"))
    .map((l) => ({ key: l.entry_key, flag: l.outcome, amount: fromCents(l.amount_cents), currency: l.currency, on: l.booking_date }))
    .sort((x, y) => (x.key < y.key ? -1 : 1));
}

/** Whether "the bank did not pay it" about the lines that ask now would hand the file out again: no other line keeps it closed. */
export const reopens = (db: DB, proposalId: string): boolean => linesOf(db, proposalId).every((l) => !cameBackOnce(l) && (asks(l) || l.answer === "not_paid"));

/** The payment as the books hold it: the bank's own day and line, and the file it was made with. */
export interface BankFileBooked { request_id: string; invoice_no: string; amount: string; currency: string; on: string; msg_id: string }

const hasBankFiles = (db: DB): boolean => (db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('bank_files', 'bank_statement_entries', 'bank_statement_clears')").get() as { n: number }).n === 3;

/**
 * Whether Purser's books hold this bank file's payment, and on which day; null when they do not. Only while the state is
 * `booked`, on a line of exactly the payout's amount and currency, with the bank's own day on it (a day is never guessed),
 * and with no return on record: money that came back once is never booked again by itself, whatever is answered later.
 */
export function bankFileBooked(db: DB, proposalId: string): BankFileBooked | null {
  const s = ownBankState(db, proposalId);
  if (s?.state !== "booked" || !s.on) return null;
  const lines = linesOf(db, proposalId);
  if (lines.some((l) => l.outcome === "returned")) return null;
  const line = lines.filter((l) => l.answer === null && l.outcome === "booked").at(-1);
  const t = db.prepare("SELECT t.request_id, t.invoice_no, t.amount, t.currency, f.msg_id FROM bank_files f JOIN transfers t ON t.request_id = f.request_id WHERE f.proposal_id = ? AND t.status = 'FILED'").get(proposalId) as Omit<BankFileBooked, "on"> | undefined;
  return t && line && t.currency === line.currency && toCents(t.amount) === line.amount_cents ? { ...t, on: s.on } : null;
}

/** Every bank file payment the books hold, with its proposal. */
export function bankFilesBooked(db: DB): (BankFileBooked & { proposal_id: string })[] {
  if (!hasBankFiles(db)) return [];
  return (db.prepare("SELECT proposal_id FROM bank_files ORDER BY filed_at, proposal_id").all() as { proposal_id: string }[])
    .flatMap(({ proposal_id }) => { const b = bankFileBooked(db, proposal_id); return b ? [{ ...b, proposal_id }] : []; });
}

/** The day the bank gave the money back, for the entry that takes the payment out of the books again; null when no return is on record. */
export const bankFileBackOn = (db: DB, requestId: string): string | null => !hasBankFiles(db) ? null
  : (db.prepare("SELECT booking_date FROM bank_statement_entries WHERE request_id = ? AND outcome = 'returned' ORDER BY rowid LIMIT 1").get(requestId) as { booking_date: string | null } | undefined)?.booking_date ?? null;

/**
 * When the register dates this file's row: the latest day the bank's lines on record give it, at noon so it reads as that
 * day everywhere, never before the file was made and never after the day the line came in. It only moves forward: the cloud's copy takes no row that is older
 * than the one it holds (cloud/src/sync.ts), and a booking, a return and a flag must each reach it.
 */
export function bankFileStamp(db: DB, requestId: string, filedAt: string): string {
  const day = !hasBankFiles(db) ? null : (db.prepare("SELECT MAX(MIN(booking_date, substr(recorded_at, 1, 10))) AS d FROM bank_statement_entries WHERE request_id = ?").get(requestId) as { d: string | null }).d;
  const at = day ? `${day.slice(0, 10)}T12:00:00.000Z` : filedAt;
  return at > filedAt ? at : filedAt;
}
