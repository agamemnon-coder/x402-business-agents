// The period lock, checked by every export of the books (P13-042). The ledger never posts into a closed month
// (src/ledger/core.ts postingDay moves a late item to the first open month), so an entry whose posting day lies in a
// closed month but which was written after that month closed is a silent edit of a period already reported: a row
// written around the ledger's own functions, or a database put back from elsewhere. The year's closing entry is the
// one entry posted into a closed month on purpose (src/ledger/close.ts closeYear), and is not a breach: exactly the key
// close-year:<Y>, posted on <Y>-12-31, moving only profit-and-loss accounts and retained earnings.
//
// What "written after the close" is read from (review of the merged round): never the entry's own created_at alone,
// which whoever writes the row chooses. Each lock keeps the ledger's last entry when it was made (last_entry_id and
// last_entry_hash, src/ledger/core.ts lockMonth), so
//   after_lock     an entry in a closed month whose entry_id is above the lock's last entry was written after the close,
//                  whatever created_at it carries;
//   rewritten      the lock's last entry no longer has the hash it had: the chain up to the close was written again
//                  (the hash is not keyed, so a recomputed chain verifies on its own; the lock is what pins it);
//   backdated      an entry in a closed month whose created_at is earlier than the entry before it: the ledger writes in
//                  order, so time going backwards by entry_id is a row written with a date of its choosing;
//   written_after  created_at after the close.
// The last two are read only for a month closed by a lock made before the columns existed (last_entry_id null): with
// the last entry kept, they would only add false breaches (a clock stepped back, a lock made beside a posting).
//
// A month is closed from the earliest lock of it or of any later month (closing a month closes every month before it),
// so its close time is the earliest locked_at among the locks of that month and after, and its last entry the lowest
// last_entry_id among them.
//
// Every export reads this check: the DATEV batch (src/ledger/datev.ts) is written as fixed (Festschreibung) only for a
// closed month whose chain verifies, and refused when its month holds a breach; the accountant's month export
// (src/ledger/accountantExport.ts), the month pack and the month report (src/servers/payables.ts, src/vault/build.ts)
// and the whole-ledger CSV (src/ledger/export.ts) are refused; the whole-ledger JSON carries the check beside the chain
// check, so a copy shows it; the GL journal CSV (src/accounting/gl.ts) says per line whether its month is closed.

import type { DB } from "../db/open.js";
import { isProfitAndLoss, RETAINED_EARNINGS } from "./accounts.js";
import { LedgerRefused, ledgerRows, type LedgerEntry } from "./core.js";
import { CLOSING_KEY_PREFIX } from "./reports.js";

export type BreachKind = "after_lock" | "rewritten" | "backdated" | "written_after";
export interface LockBreach { entry_id: number; posting_date: string; created_at: string; month_closed_at: string; why: BreachKind }
export interface PeriodLockCheck {
  /** The last closed month, or null. */
  closed_through: string | null;
  ok: boolean;
  breaches: LockBreach[];
}

const WHY: Record<BreachKind, string> = {
  after_lock: "written after the month's lock (its entry id is above the last entry at the close)",
  rewritten: "the ledger up to the close was rewritten (the last entry at the close has another hash now)",
  backdated: "its created_at goes back before the entry written ahead of it",
  written_after: "written after the month closed",
};

/** Thrown when an export would carry an entry written into a month after that month was closed. */
export class PeriodLockBreach extends LedgerRefused {
  constructor(readonly breaches: LockBreach[]) {
    super(`not exported: ${breaches.length === 1 ? "an entry was" : `${breaches.length} entries were`} written into a closed month after it closed (${breaches.slice(0, 3).map((b) => `entry ${b.entry_id} on ${b.posting_date}, written ${b.created_at}, closed ${b.month_closed_at}: ${WHY[b.why]}`).join("; ")}): the ledger never posts there, so restore the ledger or correct by a reversal in an open month`);
    this.name = "PeriodLockBreach";
  }
}

interface LockRow { month: string; locked_at: string; last_entry_id: number | null; last_entry_hash: string | null }

/** Each locked month with its lock time and the last entry at the lock, oldest month first. */
function locks(db: DB): LockRow[] {
  return db.prepare("SELECT month, locked_at, last_entry_id, last_entry_hash FROM ledger_locks ORDER BY month").all() as LockRow[];
}

/** When `month` became closed: the earliest lock of it or of a later month; null while it is open. */
export function monthClosedAt(rows: { month: string; locked_at: string }[], month: string): string | null {
  let at: string | null = null;
  for (const r of rows) if (r.month >= month && (at === null || r.locked_at < at)) at = r.locked_at;
  return at;
}

/** The last entry when `month` became closed: the lowest last_entry_id among the locks of it and after; null if none kept one. */
function monthLastEntry(rows: LockRow[], month: string): number | null {
  let id: number | null = null;
  for (const r of rows) if (r.month >= month && r.last_entry_id !== null && (id === null || r.last_entry_id < id)) id = r.last_entry_id;
  return id;
}

/**
 * Whether the lock that closed `month` (the earliest of it and after) kept no last entry: made before the columns
 * existed. Only then are the created_at checks read; a lock with its last entry has the stronger check, and created_at
 * would only add false breaches (a clock stepped back, a lock made concurrently with a posting).
 */
function closedByLegacyLock(rows: LockRow[], month: string): boolean {
  let first: LockRow | null = null;
  for (const r of rows) if (r.month >= month && (first === null || r.locked_at < first.locked_at)) first = r;
  return first !== null && first.last_entry_id === null;
}

/** The year's own closing entry, and nothing that only borrows its key: close-year:<Y>, on <Y>-12-31, P&L to retained earnings. */
export function isYearClosingEntry(e: LedgerEntry): boolean {
  const year = e.posting_date.slice(0, 4);
  return e.source_key === `${CLOSING_KEY_PREFIX}${year}` && e.posting_date === `${year}-12-31` && e.reverses === null
    && e.lines.length > 0 && e.lines.every((l) => isProfitAndLoss(l.account) || l.account === RETAINED_EARNINGS);
}

/** The lock check over `entries` (all of the ledger, or one period of it). */
export function periodLockCheck(db: DB, entries: LedgerEntry[]): PeriodLockCheck {
  const rows = locks(db);
  const closedThrough = rows.length ? rows[rows.length - 1]!.month : null;
  const breaches: LockBreach[] = [];
  if (closedThrough !== null) {
    const closedAt = new Map<string, string | null>();
    const lastAt = new Map<string, number | null>();
    const legacy = new Map<string, boolean>();
    // created_at of the entry written just before each one, from the whole ledger (the scope may be one month).
    const order = db.prepare("SELECT entry_id, created_at FROM ledger_entries ORDER BY entry_id").all() as { entry_id: number; created_at: string }[];
    const before = new Map<number, string>();
    for (let i = 1; i < order.length; i++) before.set(order[i]!.entry_id, order[i - 1]!.created_at);
    const push = (e: { entry_id: number; posting_date: string; created_at: string }, at: string, why: BreachKind) => {
      if (!breaches.some((b) => b.entry_id === e.entry_id)) breaches.push({ entry_id: e.entry_id, posting_date: e.posting_date, created_at: e.created_at, month_closed_at: at, why });
    };
    let earliestScoped: string | null = null;
    for (const e of entries) {
      const month = e.posting_date.slice(0, 7);
      if (month > closedThrough) continue;
      if (earliestScoped === null || month < earliestScoped) earliestScoped = month;
      if (isYearClosingEntry(e)) continue;
      if (!closedAt.has(month)) { closedAt.set(month, monthClosedAt(rows, month)); lastAt.set(month, monthLastEntry(rows, month)); legacy.set(month, closedByLegacyLock(rows, month)); }
      const at = closedAt.get(month);
      if (!at) continue;
      const last = lastAt.get(month);
      const prev = before.get(e.entry_id);
      if (last !== null && last !== undefined && e.entry_id > last) push(e, at, "after_lock");
      else if (!legacy.get(month)) continue;
      else if (e.created_at > at) push(e, at, "written_after");
      else if (prev !== undefined && e.created_at < prev) push(e, at, "backdated");
    }
    // Each lock that closes a month in scope pins the chain up to its last entry: that entry must still hash as it did.
    if (earliestScoped !== null) {
      const hashOf = db.prepare("SELECT entry_id, posting_date, created_at, entry_hash FROM ledger_entries WHERE entry_id = ?");
      for (const r of rows) {
        if (r.month < earliestScoped || r.last_entry_id === null || r.last_entry_id === 0) continue;
        const now = hashOf.get(r.last_entry_id) as { entry_id: number; posting_date: string; created_at: string; entry_hash: string } | undefined;
        if (!now || now.entry_hash !== r.last_entry_hash) push(now ?? { entry_id: r.last_entry_id, posting_date: "", created_at: "" }, r.locked_at, "rewritten");
      }
    }
  }
  return { closed_through: closedThrough, ok: breaches.length === 0, breaches };
}

/** Throws PeriodLockBreach when `entries` hold an entry written into a closed month after it closed. */
export function assertPeriodLocks(db: DB, entries: LedgerEntry[]): void {
  const c = periodLockCheck(db, entries);
  if (!c.ok) throw new PeriodLockBreach(c.breaches);
}

/**
 * Throws PeriodLockBreach when any entry posted up to the end of `month` (YYYY-MM) is such an entry: for what is built
 * from balances run up to the month's end (the month pack, the month report), so a breach in an earlier closed month
 * stops every later month's pack and report too.
 */
export function assertMonthLocks(db: DB, month: string): void {
  assertPeriodLocks(db, ledgerRows(db).filter((e) => e.posting_date.slice(0, 7) <= month));
}

/**
 * For an export built outside the ledger (the GL journal, src/accounting/gl.ts): refuses while the ledger holds a
 * breach, and gives the column that says per dated line whether its month is closed ("closed") or still open ("open").
 */
export function periodColumn(db: DB): { closed_through: string | null; column: { name: string; value: (l: { date: string }) => string } } {
  const c = periodLockCheck(db, ledgerRows(db));
  if (!c.ok) throw new PeriodLockBreach(c.breaches);
  const through = c.closed_through;
  return { closed_through: through, column: { name: "period", value: (l) => (through !== null && l.date.slice(0, 7) <= through ? "closed" : "open") } };
}
