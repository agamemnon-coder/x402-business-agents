// Closing (bookkeeping core, decision 5). A month close locks the month for posting, and with it every month before
// it: the books are closed through the latest locked month (src/ledger/core.ts closedThrough), so a late item never
// changes a period already reported. A year close posts the closing entry, each profit-and-loss account to retained
// earnings (3100) per currency, on the year's last day, then locks every month of the year (and so every earlier
// year). Locks are rows that are only ever added (src/db/ledger.sql). Reports leave the closing entry out of the
// year's profit and loss (src/ledger/reports.ts).

import type { DB } from "../db/open.js";
import { businessDay } from "../lib/businessDay.js";
import { isProfitAndLoss, RETAINED_EARNINGS } from "./accounts.js";
import { closedThrough, LedgerRefused, lockMonth, postClosingEntry, type LineInput } from "./core.js";
import { CLOSING_KEY_PREFIX } from "./reports.js";
import { keepWaiting, type MonthEndPaper } from "../accounting/waitingBills.js";
import { closeCheckText, type CloseCheck } from "../accounting/closeGate.js";

/** A close can never be undone, so a period that is not over in the business day's zone is refused: a mistyped year too. */
function mustBeOver(period: string, now: Date): void {
  const today = businessDay(now);
  if (today.slice(0, period.length) <= period) throw new LedgerRefused(`${period} is not over yet (today is ${today}); a close can never be undone, so it is closed after its last day`);
}

/** The open months with entries before a month: closing it closes them too. */
export function openMonthsBefore(db: DB, month: string): string[] {
  return (db.prepare("SELECT DISTINCT substr(posting_date, 1, 7) AS m FROM ledger_entries WHERE posting_date < ? AND substr(posting_date, 1, 7) > ? ORDER BY m").all(`${month}-01`, closedThrough(db) ?? "") as { m: string }[]).map((r) => r.m);
}

/** What the command closes: one month or one year. Earlier months that are still open are closed only when `withEarlier` says so. */
export function closeAsked(db: DB, a: { month: string } | { year: number }, withEarlier: boolean, by: string, now = new Date()): ReturnType<typeof closeMonth> | ReturnType<typeof closeYear> {
  return db.transaction(() => {
    const open = openMonthsBefore(db, "month" in a ? a.month : `${a.year}-01`);
    if (open.length && !withEarlier) throw new LedgerRefused(`${open.join(", ")} ${open.length === 1 ? "is" : "are"} still open and would close too, for good; add --with-earlier if that is meant`);
    return "month" in a ? closeMonth(db, a.month, by, now) : closeYear(db, a.year, by, now);
  }).immediate();
}

const lastDay = (month: string): string => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

export function closeMonth(db: DB, month: string, by: string, now = new Date()): { month: string; locked: boolean; waiting: MonthEndPaper[] } {
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) mustBeOver(month, now);
  // The bills that wait for their supplier are not in the month that closes: kept with its lock, and said.
  return db.transaction(() => { const locked = lockMonth(db, month, by, now, "month"); return { month, locked, waiting: locked ? keepWaiting(db, month, lastDay(month)) : [] }; }).immediate();
}

/** Thrown when a close is refused because T:0 does not agree (src/accounting/closeGate.ts). */
export class CloseRefused extends LedgerRefused {
  constructor(readonly check: CloseCheck) { super(`${check.month} not closed: ${closeCheckText(check)}`); this.name = "CloseRefused"; }
}

/**
 * The month close with the independent ledger check (partner review, 14 Nov): the month is locked only when T:0's
 * read-back agrees with Purser's books (closeCheck). Any difference refuses the close (CloseRefused); nothing is locked.
 */
export function closeMonthWhenT0Agrees(db: DB, check: CloseCheck, by: string, now = new Date()): { month: string; locked: boolean; check: CloseCheck } {
  if (!/^\d{4}-\d{2}$/.test(check.month)) throw new LedgerRefused(`not a month: ${check.month}`);
  if (!check.agrees) throw new CloseRefused(check);
  return { ...closeMonth(db, check.month, by, now), check };
}

export function closeYear(db: DB, year: number, by: string, now = new Date()): { entry_id: number | null; locked_months: string[]; waiting: MonthEndPaper[] } {
  if (!Number.isInteger(year) || year < 2000 || year > 9999) throw new LedgerRefused(`not a year: ${year}`);
  mustBeOver(String(year), now);
  const key = `${CLOSING_KEY_PREFIX}${year}`;
  let entryId: number | null = null;
  // Everything read and written in one IMMEDIATE transaction (review of PR #108, finding 8): an entry another process
  // posts meanwhile is either closed with the year or waits until the year is locked.
  return db.transaction(() => {
    if (db.prepare("SELECT 1 FROM ledger_entries WHERE source_key = ?").get(key)) throw new LedgerRefused(`${year} is already closed`);
    const rows = (db.prepare(`SELECT l.account, l.currency, SUM(l.debit_cents) - SUM(l.credit_cents) AS net
      FROM ledger_lines l JOIN ledger_entries e ON e.entry_id = l.entry_id WHERE e.posting_date >= ? AND e.posting_date <= ?
      GROUP BY l.account, l.currency`).all(`${year}-01-01`, `${year}-12-31`) as { account: string; currency: string; net: number }[])
      .filter((r) => isProfitAndLoss(r.account) && r.net !== 0);
    if (rows.length) {
      const lines: LineInput[] = [];
      const toEquity = new Map<string, number>();
      for (const r of rows) {
        // Bring each account to zero; what it held goes to retained earnings.
        lines.push(r.net > 0 ? { account: r.account, credit: r.net, currency: r.currency } : { account: r.account, debit: -r.net, currency: r.currency });
        toEquity.set(r.currency, (toEquity.get(r.currency) ?? 0) + r.net);
      }
      for (const [currency, net] of toEquity) if (net !== 0) lines.push(net > 0 ? { account: RETAINED_EARNINGS, debit: net, currency } : { account: RETAINED_EARNINGS, credit: -net, currency });
      entryId = postClosingEntry(db, { date: `${year}-12-31`, description: `Year close ${year}: result to retained earnings`, created_by: by, source_key: key, lines }, `${year}-12-31`, now).entry_id;
    }
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
    let waiting: MonthEndPaper[] = [];
    for (const m of months) if (lockMonth(db, m, by, now, "year")) waiting = keepWaiting(db, m, lastDay(m));
    return { entry_id: entryId, locked_months: months, waiting };
  }).immediate();
}
