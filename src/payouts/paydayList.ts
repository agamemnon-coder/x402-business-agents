// What a company can pay on its payment day (31 Dec 2026; docs/payday.md): its invoices in three groups, worked out from
// their status and their days. Pure: no database, no clock, no model. It decides nothing and files nothing: whoever presses
// the button files these invoices through the batch that exists, where each is planned and checked again.
//
//   now     ready, and late or with its last day before the next payment day. What a check noted something about, and what
//           has no due date, is here too, without a tick: a person sets it.
//   later   ready, and the payment day it can wait for.
//   maybe   ready, and a payment of it may be out already: no tick can be set, and it is in no count and no total. A person looks at
//           the bank first, and decides on the invoice's own page.
//   first   stopped by a check: a person looks first.
//   asked   stopped too, and its supplier was asked for a better one: nobody here has to look until that comes.
//
// The last day of an invoice is its due date, or the bank day before it when no payment runs that day (../lib/bankDays.ts).
// Never here: a credit note, a company's own bill with a real account, a practice copy, one that is paid at the own bank, and
// anything that waits for a signature.
import { bankDayOnOrBefore } from "../lib/bankDays.js";
import { CLEARED_FINDING } from "../lib/holdClear.js";
import { fromCents, toCents } from "../lib/money.js";

/** What the list reads of an invoice: the engine's own view of it (../engine/host.ts InvoiceView). `uncertain`: a payment of it may be out. */
export interface PaydayInvoice {
  id: string; status: string; vendor: string; invoice_no: string; currency: string; total: string; due_date: string;
  findings: readonly { level: string; code: string; /** An owner carried on over it, with the passkey. */ cleared?: unknown }[];
  credit_note?: unknown; own_bank?: unknown; practice_copy?: unknown; practice?: boolean; uncertain?: boolean; /** Since when its supplier has to answer (cloud/src/questions.ts). */ with_supplier?: string;
  /** Another invoice of this supplier that may be the same bill, after a corrected one was asked for (cloud/src/sameBill.ts). */
  double?: { answered: string | null; says: { en: string; nl: string } };
  same_invoice?: { held: boolean }; debit_hold?: unknown; unmatched_lines?: readonly unknown[];
  printed_discount?: { until: string; purser_pays_all: boolean };
}
export interface PaydayRow {
  id: string; vendor: string; invoice_no: string; amount: string; currency: string;
  /** The due date and the last day a payment can leave; null: no due date was read. */
  due: string | null; last: string | null;
  /** Whether the page ticks it before a person did anything. */
  tick: boolean;
  why: "late" | "due" | "discount" | "no_date" | "later";
  /** A discount the supplier prints that ends before the next payment day; pays_all: Purser pays the full amount all the same. */
  discount?: { until: string; pays_all: boolean };
  /** In `later`: the last payment day it can wait for, or without one its last day. */
  waits_until?: string;
}
export interface PaydayList<T extends PaydayInvoice> { next: string | null; now: PaydayRow[]; later: PaydayRow[]; /** A payment of it may be out: a person looks at the bank first. */ maybe: PaydayRow[]; first: T[]; first_all: number; asked: T[]; totals: { currency: string; total: string }[];
  /** Nothing is stopped, and nothing that is still open is due before the next payment day, or without one in the days looked ahead, the last included. Only then may a page say so. */
  quiet: boolean }

/** How many stopped invoices the page names. */
export const PAYDAY_FIRST = 10;
/** Without a fixed payment day the page looks this many days ahead. */
const AHEAD = 7;
/** Nobody pays these any more. In any other state, one that waits for a signature too, an invoice is still open. */
const OVER: ReadonlySet<string> = new Set(["paid", "paid_elsewhere", "rejected"]);
const STOPPED: ReadonlySet<string> = new Set(["needs_review", "needs_vendor", "blocked"]);

const plus = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();
/** The chosen weekday on or after a day. */
const chosen = (day: string, weekday: number): string => plus(day, (weekday - weekdayOf(day) + 7) % 7);

/** The first payment day after this day: the chosen weekday, or the bank day before it when that one is closed. */
export function nextPaydayAfter(day: string, weekday: number): string {
  for (let d = chosen(plus(day, 1), weekday); ; d = plus(d, 7)) { const p = bankDayOnOrBefore(d); if (p > day) return p; }
}
/** The last payment day on or before this day. */
export function paydayOnOrBefore(day: string, weekday: number): string {
  for (let d = chosen(day, weekday); ; d = plus(d, -7)) { const p = bankDayOnOrBefore(d); if (p <= day) return p; }
}
export const paydayOf = (day: string, weekday: number | null): boolean => weekday !== null && paydayOnOrBefore(day, weekday) === day;

const realDay = (s: string): string | null => {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00Z`) : NaN;
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s ? s : null;
};
/** Whether a check noted something about a ready invoice: a person decides on it, so it is not ticked. What an owner carried on over was decided. */
export const isNoted = (i: PaydayInvoice): boolean => i.findings.some((f) => f.level !== "info" && !f.cleared && f.code !== CLEARED_FINDING) || !!i.same_invoice?.held || !!i.debit_hold;
/** Whether another invoice of its supplier may be the same bill, and nobody said that it is not (cloud/src/sameBill.ts): a person reads that and ticks it, or not. */
const mayBeTwo = (i: PaydayInvoice): boolean => !!i.double && !i.double.answered;
/** Whether a payment of it may be out already: one began and nobody knows how it ended, or a line of a bank statement looks like it. The route that makes a batch asks the same (cloud/src/billState.ts mayBeOut). */
const outOrNot = (i: PaydayInvoice): boolean => !!i.uncertain || !!i.unmatched_lines?.length;
/** A company's own bill, for its real account: Purser does not pay it, and it waits for nobody here (../ap/ownBills.ts). */
const isOwn = (i: PaydayInvoice): boolean => i.status === "blocked" && i.findings.some((f) => f.code === "sandbox_real_iban");
const isCopy = (i: PaydayInvoice): boolean => !!i.practice_copy && typeof i.practice_copy === "object" && "of" in i.practice_copy;
/** Whether an invoice waits for a person because of a check. */
export const isStopped = (i: PaydayInvoice): boolean => STOPPED.has(i.status) && !i.credit_note && !i.own_bank && !isCopy(i) && !isOwn(i);

const byLastDay = (a: PaydayRow, b: PaydayRow): number => (a.last ?? "9999") < (b.last ?? "9999") ? -1 : (a.last ?? "9999") > (b.last ?? "9999") ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export function paydayList<T extends PaydayInvoice>(invoices: readonly T[], today: string, weekday: number | null): PaydayList<T> {
  const next = weekday === null ? null : nextPaydayAfter(today, weekday), until = next ?? plus(today, AHEAD);
  const now: PaydayRow[] = [], later: PaydayRow[] = [], maybe: PaydayRow[] = [], sums = new Map<string, number>();
  for (const i of invoices) {
    if (i.status !== "ready" || i.credit_note || i.own_bank || isCopy(i)) continue;
    const due = realDay(i.due_date), last = due && bankDayOnOrBefore(due), d = i.printed_discount, by = d && realDay(d.until);
    const early = d && by && bankDayOnOrBefore(by) < until ? { until: by, pays_all: d.purser_pays_all } : null;
    const why: PaydayRow["why"] = !last ? "no_date" : last < today ? "late" : last < until ? "due" : early ? "discount" : "later";
    const row: PaydayRow = { id: i.id, vendor: i.vendor, invoice_no: i.invoice_no, amount: i.total, currency: i.currency, due, last, tick: why !== "no_date" && why !== "later" && !isNoted(i) && !mayBeTwo(i) && !outOrNot(i), why, ...(early ? { discount: early } : {}) };
    if (outOrNot(i)) { maybe.push(row); continue; }
    if (why === "later") { later.push({ ...row, waits_until: weekday === null ? last! : paydayOnOrBefore(last!, weekday) }); continue; }
    now.push(row);
    if (/^\d{1,12}\.\d{2}$/.test(i.total)) sums.set(i.currency, (sums.get(i.currency) ?? 0) + toCents(i.total));
  }
  const stopped = invoices.filter(isStopped).sort((a, b) => (a.id < b.id ? -1 : 1)), first = stopped.filter((i) => !i.with_supplier), asked = stopped.filter((i) => i.with_supplier);
  // One without a day that could be read may be due.
  // By the last day a payment can leave, as the groups go by: what is due on a closed day after these has to leave within them.
  const due = (i: T): boolean => { const d = realDay(i.due_date), last = d && bankDayOnOrBefore(d); return !last || (next ? last < next : last <= until); };
  const quiet = !stopped.length && !maybe.length && !invoices.some((i) => !OVER.has(i.status) && !i.credit_note && !isCopy(i) && due(i));
  return { next, quiet, now: now.sort(byLastDay), later: later.sort(byLastDay), maybe: maybe.sort(byLastDay), first: first.slice(0, PAYDAY_FIRST), first_all: first.length, asked: asked.slice(0, PAYDAY_FIRST), totals: [...sums].sort(([a], [b]) => (a < b ? -1 : 1)).map(([currency, c]) => ({ currency, total: fromCents(c) })) };
}
