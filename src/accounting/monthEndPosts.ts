// What the month's end puts in the ledger, and for how long (1 January 2027; docs/month-end.md). A person's row says that something is to be
// booked; what, how much and on which day is worked out here from the bills as they are now, at every sync (src/ledger/feed.ts). So a bill
// that is credited, corrected, paid or accepted later takes its booking along, whatever came first:
//
//   vat_back   the VAT of a bill unpaid a year after its last day: back on that day, per rate, less the credit notes up to then. What is
//              credited or paid after that day comes back on the day of that credit note or payment. Paid in time: nothing.
//   supplier   a bill of a supplier nobody accepted yet: owed on the year's last day, without its VAT, for as long as it waits.
//   no_bill    a month's usual bill that did not come: owed on the last day, taken back on the first of the next; neither once it came.
//
// An entry that no longer fits is taken back on its own day and posted again on the right one: the month or the quarter it stood in is
// right again, and only a real payment or credit note counts on a later day. A closed month takes nothing any more (src/ledger/core.ts).
// Nothing here is read from a request, and nothing posts without a person's row.
import { z } from "zod";
import { AP_ACCOUNTS, bookable, elsewhereEntries, purchaseEntries, waitsForSupplier } from "../ap/books.js";
import { ledgerInvoiceNo } from "../ap/ledgerKey.js";
import type { ApInvoiceRow } from "../ap/store.js";
import type { DB } from "../db/open.js";
import { sameInvoiceNo } from "../lib/invoiceKey.js";
import { toCents } from "../lib/money.js";
import { sameName } from "../policy/fraudCore.js";
import { BILLS_TO_COME, INPUT_VAT, VAT_LATER } from "../ledger/accounts.js";
import type { LineInput } from "../ledger/core.js";
import { VAT_CODES } from "../ledger/vat.js";

const Line = z.object({ account: z.string(), debit: z.number().int().positive().optional(), credit: z.number().int().positive().optional(), currency: z.string(), party: z.string().optional(), doc_ref: z.string().optional(), memo: z.string().optional() }).strict();
/** A usual bill that did not come: what the person saw and booked. `besides`: that supplier's bills of the month that were there already. */
const Missing = z.object({ date: z.string(), back_on: z.string(), description: z.string(), vendor: z.string(), doc_ref: z.string(), lines: z.array(Line).min(2), besides: z.array(z.string()) }).strict();
export type MissingBill = z.infer<typeof Missing>;

/** An entry as it should stand. */
export interface Posting { date: string; description: string; doc_ref: string; pair: LineInput[] }

export interface AnswerRow { id: string; month: string; kind: string; invoice_id: string | null; answer: "book" | "leave" | "open"; about: string; booking_json: string | null; by_person: string; at: string }
// A ledger opened read-only by an older build has no such table.
const has = (db: DB): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'month_end_answers'").get();
export const answerRows = (db: DB): AnswerRow[] => (has(db) ? db.prepare("SELECT * FROM month_end_answers ORDER BY at, id").all() as AnswerRow[] : []);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const nextDay = (day: string, n = 1): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const lastDay = (month: string): string => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
/** The same day a year later; 29 February: the last day of that month. */
export const yearLater = (day: string): string => `${Number(day.slice(0, 4)) + 1}${day.slice(5) === "02-29" ? "-02-28" : day.slice(4)}`;
const dayOf = (i: Pick<ApInvoiceRow, "issue_date" | "received_at">): string => (DAY.test(i.issue_date) ? i.issue_date : i.received_at.slice(0, 10));

/** Dutch VAT by its code, in cents. */
export type ByRate = ReadonlyMap<string, number>;
/** The Dutch VAT each booked bill claims, and each booked credit note takes off (negative), by invoice id. */
export type Claims = ReadonlyMap<string, ByRate>;
/** What an accrual's lines claim in box 5b: its own rates, never VAT reverse-charged (that is owed and claimed at once). */
export function claimOf(lines: readonly { vat_code?: string | null; vat_cents?: number | null }[]): ByRate {
  const out = new Map<string, number>();
  for (const l of lines) { const c = l.vat_code ? VAT_CODES[l.vat_code] : undefined; if (c?.deductible && !c.reverse && l.vat_cents) out.set(l.vat_code!, (out.get(l.vat_code!) ?? 0) + l.vat_cents); }
  return out;
}
const sum = (by: ByRate): number => [...by.values()].reduce((n, x) => n + x, 0);

/** The day a bill was paid, by Purser or as a person said; null: it is not paid. */
function paidOn(db: DB, inv: ApInvoiceRow): string | null {
  if (inv.status === "paid_elsewhere") return elsewhereEntries(db, inv)[0]?.date ?? null;
  return inv.status === "paid" ? (inv.paid_at ?? inv.updated_at).slice(0, 10) : null;
}
/** Whether a credit note's words name this bill: the same number, also where one of the two leaves out a dash or writes a space for it. */
const names = (credits: string, no: string): boolean => sameInvoiceNo(credits, no) || squeezed(credits) === squeezed(no);
const squeezed = (no: string): string => no.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
/** The accepted credit notes that name a bill, the oldest first. */
const creditsOf = (inv: ApInvoiceRow, bills: readonly ApInvoiceRow[]): ApInvoiceRow[] => bills.filter((c) => c.doc_kind === "credit_note" && bookable(c) && !!c.credits_no && c.currency === inv.currency && names(c.credits_no, inv.invoice_no) && sameName(c.vendor, inv.vendor))
  .sort((a, b) => dayOf(a).localeCompare(dayOf(b)) || a.id.localeCompare(b.id));

export interface VatBack {
  due: string;
  /** The day the year was over: the VAT is owed back on it. */
  since: string;
  back: ByRate;
  cents: number;
  /** What came back since, each on its own day. */
  again: { why: "credit" | "paid"; id: string; no: string; date: string; by: ByRate; cents: number }[];
  /** Still to claim again. */
  left: number;
}
/** The VAT to pay back on one bill, from the bill, its credit notes and its payment as they are now; null: none. */
export function vatBackOf(db: DB, inv: ApInvoiceRow, bills: readonly ApInvoiceRow[], claims: Claims): VatBack | null {
  const claim = claims.get(inv.id);
  if (!claim || inv.doc_kind !== "invoice" || inv.currency !== "EUR") return null;
  // No day on the bill: the legal term of 30 days after it came in.
  const due = DAY.test(inv.due_date) ? inv.due_date : nextDay(inv.received_at.slice(0, 10), 30), since = yearLater(due), paid = paidOn(db, inv);
  if (paid !== null && paid <= since) return null;
  const left = new Map([...claim].filter(([, n]) => n > 0)), credits = creditsOf(inv, bills);
  /** Takes a credit note's own VAT off what is left, per rate and never below nothing. */
  const take = (c: ApInvoiceRow): ByRate => {
    const out = new Map<string, number>();
    for (const [code, n] of claims.get(c.id) ?? []) { const x = Math.min(left.get(code) ?? 0, -n); if (x > 0) { out.set(code, x); left.set(code, left.get(code)! - x); } }
    return out;
  };
  for (const c of credits) if (dayOf(c) <= since) take(c);
  const back = new Map([...left].filter(([, n]) => n > 0)), again: VatBack["again"] = [];
  if (!back.size) return null;
  const say = (why: "credit" | "paid", i: ApInvoiceRow, date: string, by: ByRate): void => { if (sum(by) > 0) again.push({ why, id: i.id, no: i.invoice_no, date, by, cents: sum(by) }); };
  for (const c of credits) { const d = dayOf(c); if (d > since && (paid === null || d <= paid)) say("credit", c, d, take(c)); }
  if (paid !== null) { say("paid", inv, paid, new Map([...left].filter(([, n]) => n > 0))); left.clear(); }
  return { due, since, back, cents: sum(back), again, left: sum(left) };
}

/** The entry that moves VAT out of box 5b (`back`) or into it again. */
function vatEntry(inv: ApInvoiceRow, date: string, by: ByRate, back: boolean, description: string): Posting {
  const cents = sum(by), party = inv.vendor, doc_ref = ledgerInvoiceNo(inv.invoice_no, inv.vendor), later: LineInput = { account: VAT_LATER, ...(back ? { debit: cents } : { credit: cents }), currency: "EUR", party, doc_ref, memo: back ? "VAT to claim again once the bill is paid" : "VAT claimed again" };
  return { date, description, doc_ref, pair: [later, ...[...by].map(([code, n]): LineInput => ({ account: INPUT_VAT, ...(back ? { credit: n } : { debit: n }), currency: "EUR", party, vat_code: code, vat_cents: back ? -n : n, memo: back ? "VAT claimed before" : "VAT claimed again" }))] };
}
/** Everything one bill's VAT to pay back puts in the ledger: on the day itself, and what came back since. */
export function vatBackPostings(inv: ApInvoiceRow, v: VatBack): { key: string; posting: Posting }[] {
  const of = `${inv.vendor} invoice ${inv.invoice_no}`;
  return [{ key: "", posting: vatEntry(inv, v.since, v.back, true, `${of}: VAT paid back, unpaid for a year`) },
    ...v.again.map((a) => ({ key: a.why === "paid" ? "|paid" : `|credit|${a.id}`, posting: vatEntry(inv, a.date, a.by, false, a.why === "paid" ? `${of}: VAT claimed again, the bill was paid` : `${of}: credit note ${a.no}, whose VAT was paid back already`) }))];
}

/** A bill of a supplier nobody accepted, as owed on the year's last day: its cost, and its VAT apart. */
export function yearEndPosting(inv: ApInvoiceRow, month: string): Posting {
  const to = lastDay(month), party = inv.vendor, doc_ref = ledgerInvoiceNo(inv.invoice_no, inv.vendor);
  return { date: to, description: `${inv.vendor} invoice ${inv.invoice_no}: owed on ${to}, supplier not accepted yet`, doc_ref,
    pair: purchaseEntries(inv).map((e): LineInput => ({ account: e.account === AP_ACCOUNTS.payable ? BILLS_TO_COME : e.account === AP_ACCOUNTS.inputVat || e.account === AP_ACCOUNTS.foreignVat ? VAT_LATER : e.account, ...(e.debit ? { debit: toCents(e.debit) } : { credit: toCents(e.credit) }), currency: e.currency, party, doc_ref, memo: "Supplier not accepted yet" })) };
}
/** The bills a person booked as owed at a year's end and that still wait for their supplier: each with the day it is owed on. */
export function owedAtYearEnd(db: DB, bills: readonly ApInvoiceRow[]): Map<string, string> {
  const wait = new Set(bills.filter(waitsForSupplier).map((i) => i.id));
  return new Map(answerRows(db).filter((r) => r.kind === "supplier" && r.answer === "book" && r.invoice_id !== null && wait.has(r.invoice_id)).map((r) => [r.invoice_id!, lastDay(r.month)]));
}

/** A bill of this supplier in this month that the books hold: then the month is not without one. */
export const billsOfMonth = (bills: readonly ApInvoiceRow[], vendor: string, month: string): string[] => bills.filter((i) => i.doc_kind === "invoice" && dayOf(i).slice(0, 7) === month && sameName(i.vendor, vendor) && bookable(i)).map((i) => i.id);
export const missingBill = (r: Pick<AnswerRow, "booking_json">): MissingBill => Missing.parse(JSON.parse(r.booking_json ?? "null"));
function missingPostings(r: AnswerRow, bills: readonly ApInvoiceRow[]): { key: string; posting: Posting }[] {
  const b = missingBill(r), there = new Set(b.besides);
  if (billsOfMonth(bills, b.vendor, r.month).some((id) => !there.has(id))) return [];
  const pair = b.lines as LineInput[];
  return [{ key: "", posting: { date: b.date, description: b.description, doc_ref: b.doc_ref, pair } },
    { key: "|back", posting: { date: b.back_on, description: `${b.description}, taken back`, doc_ref: b.doc_ref, pair: pair.map(({ debit, credit, ...l }) => ({ ...l, ...(debit ? { credit: debit } : { debit: credit! }) })) } }];
}

const MONTH_END_KEY = "month-end|";
/** Whether an entry came from here: then it goes back on its own day (src/ledger/feed.ts). */
export const isMonthEnd = (key: string): boolean => key.startsWith(MONTH_END_KEY);
const keyOf = (r: Pick<AnswerRow, "kind" | "id">): string => `${MONTH_END_KEY}${r.kind}|${r.id}`;

/**
 * What should stand in the ledger for what people answered, by its key. `held`: bills whose own entry is left as it stands now (their signed
 * terms or their reading do not open), so what rests on them is left too: the keys start with one of `left`.
 */
export function monthEndPosts(db: DB, bills: readonly ApInvoiceRow[], claims: Claims, held: (invoiceId: string) => boolean): { want: Map<string, Posting>; left: string[] } {
  const want = new Map<string, Posting>(), left: string[] = [], byId = new Map(bills.map((i) => [i.id, i]));
  for (const r of answerRows(db)) {
    if (r.answer !== "book") continue;
    const inv = r.invoice_id === null ? undefined : byId.get(r.invoice_id), key = keyOf(r);
    if (inv && (held(inv.id) || inv.unopened || creditsOf(inv, bills).some((c) => held(c.id)))) { left.push(key); continue; }
    const vat = r.kind === "vat_back" && inv ? vatBackOf(db, inv, bills, claims) : null;
    const posts = vat ? vatBackPostings(inv!, vat) : r.kind === "supplier" && inv && waitsForSupplier(inv) ? [{ key: "", posting: yearEndPosting(inv, r.month) }] : r.kind === "no_bill" ? missingPostings(r, bills) : [];
    for (const p of posts) want.set(key + p.key, p.posting);
  }
  return { want, left };
}

/** Whether the ledger holds what a row asks for: a press that the books did not take is no press (src/engine/monthEnd.ts). */
export function inTheBooks(db: DB, r: Pick<AnswerRow, "kind" | "id">): boolean {
  const key = keyOf(r);
  return !!db.prepare("SELECT 1 FROM ledger_entries e WHERE (e.source_key = ? OR e.source_key LIKE ? ESCAPE '\\') AND NOT EXISTS (SELECT 1 FROM ledger_entries x WHERE x.reverses = e.entry_id)").get(key, `${key.replace(/[\\%_]/g, "\\$&")}@v%`);
}
