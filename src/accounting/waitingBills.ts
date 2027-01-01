// The bills that wait for their supplier (1 January 2027; docs/month-end.md): right as they are, but nobody accepted the supplier yet, so they
// are not in the books (src/ap/books.ts bookable). Wherever it is said what is owed they are said too, as their own line: the payables,
// the month's pack and the close of a month. What waited when a month closed is kept with its lock, so its pack never changes.
import { owedAtYearEnd } from "./monthEndPosts.js";
import { waitsForSupplier } from "../ap/books.js";
import { apInvoices, type ApInvoiceRow } from "../ap/store.js";
import type { DB } from "../db/open.js";
import { toCents } from "../lib/money.js";

/** A paper a line rests on. */
export interface MonthEndPaper { id: string; vendor: string; no: string; date: string; currency: string; cents: number | null }

const MONEY = /^\d+\.\d{2}$/, DAY = /^\d{4}-\d{2}-\d{2}$/;
export const centsOf = (i: Pick<ApInvoiceRow, "total">): number | null => (MONEY.test(i.total) ? toCents(i.total) : null);
export const billDay = (i: Pick<ApInvoiceRow, "issue_date" | "received_at">): string => (DAY.test(i.issue_date) ? i.issue_date : i.received_at.slice(0, 10));
export const paperOf = (i: ApInvoiceRow): MonthEndPaper => ({ id: i.id, vendor: i.vendor, no: i.invoice_no, date: billDay(i), currency: i.currency, cents: centsOf(i) });
export const sumsOf = (ps: readonly MonthEndPaper[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const p of ps) if (p.cents !== null && p.currency) out[p.currency] = (out[p.currency] ?? 0) + p.cents;
  return out;
};

/** The bills that wait for their supplier and are not in the books, up to a day: said beside what is owed (the payables, the month's pack, the close). */
export function waitingBills(db: DB, bills: readonly ApInvoiceRow[], to: string): MonthEndPaper[] {
  // One a person booked as owed on the year's last day is in the books from that day on (2110), so it is not said to be missing from them.
  const owed = owedAtYearEnd(db, bills);
  return bills.filter((i) => waitsForSupplier(i) && billDay(i) <= to && (owed.get(i.id) ?? "9999") > to).map(paperOf);
}

const table = (db: DB, name: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

/** With a month's lock: which bills waited then. Written once. */
export function keepWaiting(db: DB, month: string, to: string): MonthEndPaper[] {
  if (!table(db, "ap_invoices")) return [];
  const wait = waitingBills(db, apInvoices(db), to), put = db.prepare("INSERT OR IGNORE INTO month_end_waiting (month, invoice_id, vendor, invoice_no, currency, total_cents) VALUES (?, ?, ?, ?, ?, ?)");
  for (const w of wait) put.run(month, w.id, w.vendor, w.no, w.currency, w.cents ?? 0);
  return wait;
}

/** What waited at a month's end, for its pack: for a closed month as it was kept with the lock, for an open one as it is now. */
export function waitingAt(db: DB, month: string, to: string, closed: boolean): { n: number; sums: Record<string, number>; papers: MonthEndPaper[] } {
  const papers = closed
    ? (table(db, "month_end_waiting") ? db.prepare("SELECT invoice_id AS id, vendor, invoice_no AS no, '' AS date, currency, total_cents AS cents FROM month_end_waiting WHERE month = ? ORDER BY invoice_id").all(month) as MonthEndPaper[] : [])
    : table(db, "ap_invoices") ? waitingBills(db, apInvoices(db), to) : [];
  return { n: papers.length, sums: sumsOf(papers), papers };
}
