// The period lock, checked by every export of the books (P13-042). The ledger never posts into a closed month
// (src/ledger/core.ts postingDay moves a late item to the first open month), so an entry whose posting day lies in a
// closed month but which was written after that month closed is a silent edit of a period already reported: a row
// written around the ledger's own functions, or a database put back from elsewhere. The year's closing entry is the
// one entry posted into a closed month on purpose (src/ledger/close.ts closeYear), and is not a breach.
//
// A month is closed from the earliest lock of it or of any later month (closing a month closes every month before it),
// so its close time is the earliest locked_at among the locks of that month and after.
//
// Every export reads this check: the DATEV batch (src/ledger/datev.ts) is written as fixed (Festschreibung) only for a
// closed month and refused when its month holds a breach; the accountant's month export (src/ledger/accountantExport.ts)
// and the whole-ledger CSV (src/ledger/export.ts) are refused; the whole-ledger JSON carries the check beside the chain
// check, so a copy shows it; the GL journal CSV (src/accounting/gl.ts) says per line whether its month is closed.

import type { DB } from "../db/open.js";
import { LedgerRefused, ledgerRows, type LedgerEntry } from "./core.js";
import { CLOSING_KEY_PREFIX } from "./reports.js";

export interface LockBreach { entry_id: number; posting_date: string; created_at: string; month_closed_at: string }
export interface PeriodLockCheck {
  /** The last closed month, or null. */
  closed_through: string | null;
  ok: boolean;
  breaches: LockBreach[];
}

/** Thrown when an export would carry an entry written into a month after that month was closed. */
export class PeriodLockBreach extends LedgerRefused {
  constructor(readonly breaches: LockBreach[]) {
    super(`not exported: ${breaches.length === 1 ? "an entry was" : `${breaches.length} entries were`} written into a closed month after it closed (${breaches.slice(0, 3).map((b) => `entry ${b.entry_id} on ${b.posting_date}, written ${b.created_at}, closed ${b.month_closed_at}`).join("; ")}): the ledger never posts there, so restore the ledger or correct by a reversal in an open month`);
    this.name = "PeriodLockBreach";
  }
}

/** Each locked month with its lock time, oldest month first. */
function locks(db: DB): { month: string; locked_at: string }[] {
  return db.prepare("SELECT month, locked_at FROM ledger_locks ORDER BY month").all() as { month: string; locked_at: string }[];
}

/** When `month` became closed: the earliest lock of it or of a later month; null while it is open. */
export function monthClosedAt(rows: { month: string; locked_at: string }[], month: string): string | null {
  let at: string | null = null;
  for (const r of rows) if (r.month >= month && (at === null || r.locked_at < at)) at = r.locked_at;
  return at;
}

/** The lock check over `entries` (all of the ledger, or one period of it). */
export function periodLockCheck(db: DB, entries: LedgerEntry[]): PeriodLockCheck {
  const rows = locks(db);
  const closedThrough = rows.length ? rows[rows.length - 1]!.month : null;
  const breaches: LockBreach[] = [];
  if (closedThrough !== null) {
    const closedAt = new Map<string, string | null>();
    for (const e of entries) {
      if (e.source_key?.startsWith(CLOSING_KEY_PREFIX)) continue;
      const month = e.posting_date.slice(0, 7);
      if (month > closedThrough) continue;
      if (!closedAt.has(month)) closedAt.set(month, monthClosedAt(rows, month));
      const at = closedAt.get(month);
      if (at && e.created_at > at) breaches.push({ entry_id: e.entry_id, posting_date: e.posting_date, created_at: e.created_at, month_closed_at: at });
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
 * For an export built outside the ledger (the GL journal, src/accounting/gl.ts): refuses while the ledger holds a
 * breach, and gives the column that says per dated line whether its month is closed ("closed") or still open ("open").
 */
export function periodColumn(db: DB): { closed_through: string | null; column: { name: string; value: (l: { date: string }) => string } } {
  const c = periodLockCheck(db, ledgerRows(db));
  if (!c.ok) throw new PeriodLockBreach(c.breaches);
  const through = c.closed_through;
  return { closed_through: through, column: { name: "period", value: (l) => (through !== null && l.date.slice(0, 7) <= through ? "closed" : "open") } };
}
