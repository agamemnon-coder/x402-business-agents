// What the month's end puts in the ledger, and for how long (1 January 2027; docs/month-end.md). A person's row says that something is to be
// booked; what, how much and on which day is worked out here from the bills as they are now, at every sync (src/ledger/feed.ts). So a bill
// that is credited, corrected, paid or accepted later takes its booking along, whatever came first:
//
//   vat_back   the VAT of a bill unpaid a year after its last day: back on that day, per rate, less the credit notes up to then. What is
//              credited or paid after that day comes back on the day of that credit note or payment. Paid in time: nothing.
//   supplier   a bill of a supplier nobody accepted yet: owed on the year's last day, without its VAT, for as long as it waits.
//   no_bill    a month's usual bill that did not come: owed on the last day, taken back on the first of the next; neither once it came.
//   moved      a bill an earlier Purser counted twice in a month: taken back on its own day, and given back where it was taken back.
//
// A bill turned down is to all this what a credit note over the rest of it is: its VAT comes back on the day it was turned down. A row that
// cannot be read posts nothing and stops nothing: what it booked is left as it stands, and the page names it (`unreadable`).
//
// An entry that no longer fits is taken back on its own day and posted again on the right one: the month or the quarter it stood in is
// right again, and only a real payment or credit note counts on a later day. A closed month takes nothing any more (src/ledger/core.ts).
// Nothing here is read from a request, and nothing posts without a person's row.
import { z } from "zod";
import { AP_ACCOUNTS, bookable, elsewhereEntries, purchaseEntries, waitsForSupplier } from "../ap/books.js";
import { ledgerInvoiceNo } from "../ap/ledgerKey.js";
import type { ApInvoiceRow } from "../ap/store.js";
import type { DB } from "../db/open.js";
import { invoiceKeyLoose } from "../lib/invoiceKey.js";
import { toCents } from "../lib/money.js";
import { type ReadyName, readyName, sameName, sameReady } from "../policy/fraudCore.js";
import { BILLS_TO_COME, INPUT_VAT, LEDGER_ACCOUNTS, VAT_LATER } from "../ledger/accounts.js";
import { carriedVat, type Correction, fits, type Misplaced, misplaced, movePair, type TakenOut, type Version } from "../ledger/billHistory.js";
import { closedThrough, type LineInput } from "../ledger/core.js";
import { VAT_CODES } from "../ledger/vat.js";

const DAY = /^\d{4}-\d{2}-\d{2}$/, MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const Line = z.object({ account: z.string(), debit: z.number().int().positive().optional(), credit: z.number().int().positive().optional(), currency: z.string(), party: z.string().optional(), doc_ref: z.string().optional(), memo: z.string().optional() }).strict();
/** A usual bill that did not come: what the person saw and booked. `besides`: that supplier's bills of the month that were there already. */
const Day = z.string().refine((d) => DAY.test(d) && new Date(`${d}T00:00:00Z`).toJSON()?.slice(0, 10) === d, "is a day");
const Missing = z.object({ date: Day, back_on: Day, description: z.string(), vendor: z.string(), doc_ref: z.string(), lines: z.array(Line).min(2), besides: z.array(z.string()) }).strict()
  .refine((b) => b.lines.every((l) => l.account in LEDGER_ACCOUNTS && /^[A-Z]{3}$/.test(l.currency) && (l.debit === undefined) !== (l.credit === undefined)), "names accounts of the ledger")
  .refine((b) => b.lines.every((l) => b.lines.reduce((n, x) => n + (x.currency === l.currency ? (x.debit ?? 0) - (x.credit ?? 0) : 0), 0) === 0), "has two sides that are the same");
export type MissingBill = z.infer<typeof Missing>;

/** An entry as it should stand. */
export interface Posting { date: string; description: string; doc_ref: string; pair: LineInput[] }

export interface AnswerRow { id: string; month: string; kind: string; invoice_id: string | null; answer: "book" | "leave" | "open"; about: string; booking_json: string | null; by_person: string; at: string }
// A ledger opened read-only by an older build has no such table.
const has = (db: DB): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'month_end_answers'").get();
export const answerRows = (db: DB): AnswerRow[] => (has(db) ? db.prepare("SELECT * FROM month_end_answers ORDER BY at, id").all() as AnswerRow[] : []);

const nextDay = (day: string, n = 1): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const lastDay = (month: string): string => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
/** The same day a year later; 29 February: the last day of that month. */
export const yearLater = (day: string): string => `${Number(day.slice(0, 4)) + 1}${day.slice(5) === "02-29" ? "-02-28" : day.slice(4)}`;
const dayOf = (i: Pick<ApInvoiceRow, "issue_date" | "received_at">): string => (DAY.test(i.issue_date) ? i.issue_date : i.received_at.slice(0, 10));

/** Dutch VAT by its code, in cents. */
export type ByRate = ReadonlyMap<string, number>;
/** The Dutch VAT each booked bill claims, and each booked credit note takes off (negative), by invoice id. */
export type Claims = ReadonlyMap<string, ByRate>;
/** The bills that were turned down while they stood in the books, each with the day and the entry it had (src/ledger/billHistory.ts). */
export type Down = ReadonlyMap<string, { day: string; lines: readonly LineInput[] }>;
/** What an accrual's lines claim in box 5b: its own rates, never VAT reverse-charged (that is owed and claimed at once). */
export function claimOf(lines: readonly { vat_code?: string | null; vat_cents?: number | null }[]): ByRate {
  const out = new Map<string, number>();
  for (const l of lines) { const c = l.vat_code ? VAT_CODES[l.vat_code] : undefined; if (c?.deductible && !c.reverse && l.vat_cents) out.set(l.vat_code!, (out.get(l.vat_code!) ?? 0) + l.vat_cents); }
  return out;
}
/** What each bill claims: its entry as it stands, or had when it was turned down, and the VAT correction a person approved on it. */
export function claimsOf(standing: readonly (readonly [string, readonly LineInput[]])[], down: Down, fixes: readonly Correction[]): Claims {
  return new Map([...standing.filter(([id]) => !down.has(id)), ...[...down].map(([id, d]) => [id, d.lines] as const)].map(([id, lines]) => {
    const by = new Map(claimOf(lines)), c = fits(fixes, id, lines), code = c?.fix.vat_code ?? "", kind = VAT_CODES[code];
    if (c?.coded && kind?.deductible && !kind.reverse) by.set(code, (by.get(code) ?? 0) + c.fix.expected_vat_cents - carriedVat(c.on.lines, code));
    return [id, by] as const;
  }));
}
const sum = (by: ByRate): number => [...by.values()].reduce((n, x) => n + x, 0);

/** The day a bill was paid, by Purser or as a person said; null: it is not paid. */
function paidOn(db: DB, inv: ApInvoiceRow): string | null {
  if (inv.status === "paid_elsewhere") return elsewhereEntries(db, inv)[0]?.date ?? null;
  return inv.status === "paid" ? (inv.paid_at ?? inv.updated_at).slice(0, 10) : null;
}
/** The credit notes of each bill, the oldest first; and those whose number could be two bills, which count for none until a person says which. */
export interface Credits { of: ReadonlyMap<string, readonly ApInvoiceRow[]>; unclear: readonly { credit: ApInvoiceRow; bills: readonly ApInvoiceRow[] }[] }
const squeezed = (no: string): string => no.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
/**
 * Which bill each accepted credit note is for. The number as it is written comes first. Another way of writing it (a dash or a space less, a
 * nought more) counts only where it can be one bill and no other: 2025-1-11 and 2025-11-1 are the same without their dashes.
 */
export function creditsByBill(bills: readonly ApInvoiceRow[]): Credits {
  const of = new Map<string, ApInvoiceRow[]>(), unclear: { credit: ApInvoiceRow; bills: ApInvoiceRow[] }[] = [], notes = bills.filter((c) => c.doc_kind === "credit_note" && !!c.credits_no?.trim() && bookable(c));
  if (!notes.length) return { of, unclear };
  // The number first, and the supplier's name only of the few that have it: a name costs far more to compare, and this is asked at every sync.
  const invoices = bills.filter((i) => i.doc_kind === "invoice"), by = (key: (no: string) => string): Map<string, ApInvoiceRow[]> => { const m = new Map<string, ApInvoiceRow[]>(); for (const i of invoices) { const k = key(i.invoice_no), l = m.get(k); if (l) l.push(i); else m.set(k, [i]); } return m; };
  const exact = by((no) => no.trim()); let otherwise: [Map<string, ApInvoiceRow[]>, Map<string, ApInvoiceRow[]>] | null = null;
  const names = new Map<string, ReadyName>(), ready = (name: string): ReadyName => { let r = names.get(name); if (!r) names.set(name, r = readyName(name)); return r; };
  for (const c of notes) {
    const no = c.credits_no!.trim(), theirs = (l: readonly ApInvoiceRow[] | undefined): ApInvoiceRow[] => (l ?? []).filter((i) => i.currency === c.currency && sameReady(ready(i.vendor), ready(c.vendor)));
    let named = theirs(exact.get(no));
    // The same number on two papers: the one that is in the books, if that is one.
    if (named.length > 1) { const booked = named.filter(bookable); if (booked.length === 1) named = booked; }
    else if (!named.length) { otherwise ??= [by(invoiceKeyLoose), by(squeezed)]; named = theirs([...new Set([...(otherwise[0].get(invoiceKeyLoose(no)) ?? []), ...(otherwise[1].get(squeezed(no)) ?? [])])]); }
    if (named.length === 1) of.set(named[0]!.id, [...(of.get(named[0]!.id) ?? []), c]); else if (named.length) unclear.push({ credit: c, bills: named });
  }
  for (const cs of of.values()) cs.sort((a, b) => dayOf(a).localeCompare(dayOf(b)) || a.id.localeCompare(b.id));
  return { of, unclear };
}

export interface VatBack {
  due: string;
  /** The day the year was over: the VAT is owed back on it. */
  since: string;
  back: ByRate;
  cents: number;
  /** What came back since, each on its own day. */
  again: { why: "credit" | "paid" | "down"; id: string; no: string; date: string; by: ByRate; cents: number }[];
  /** Still to claim again. */
  left: number;
}
/** The VAT to pay back on one bill, from the bill, its credit notes and how it ended (paid or turned down), as they are now; null: none. */
export function vatBackOf(db: DB, inv: ApInvoiceRow, credits: Credits, claims: Claims, down: Down): VatBack | null {
  const claim = claims.get(inv.id);
  if (!claim || inv.doc_kind !== "invoice" || inv.currency !== "EUR") return null;
  // No day on the bill: the legal term of 30 days after it came in.
  const due = DAY.test(inv.due_date) ? inv.due_date : nextDay(inv.received_at.slice(0, 10), 30), since = yearLater(due), no = down.get(inv.id)?.day, end = no ?? paidOn(db, inv);
  if (end !== null && end <= since) return null;
  const left = new Map([...claim].filter(([, n]) => n > 0)), mine = credits.of.get(inv.id) ?? [];
  /** Takes a credit note's own VAT off what is left, per rate and never below nothing. */
  const take = (c: ApInvoiceRow): ByRate => {
    const out = new Map<string, number>();
    for (const [code, n] of claims.get(c.id) ?? []) { const x = Math.min(left.get(code) ?? 0, -n); if (x > 0) { out.set(code, x); left.set(code, left.get(code)! - x); } }
    return out;
  };
  for (const c of mine) if (dayOf(c) <= since) take(c);
  const back = new Map([...left].filter(([, n]) => n > 0)), again: VatBack["again"] = [];
  if (!back.size) return null;
  const say = (why: "credit" | "paid" | "down", i: ApInvoiceRow, date: string, by: ByRate): void => { if (sum(by) > 0) again.push({ why, id: i.id, no: i.invoice_no, date, by, cents: sum(by) }); };
  for (const c of mine) { const d = dayOf(c); if (d > since && (end === null || d <= end)) say("credit", c, d, take(c)); }
  if (end !== null) { say(no === undefined ? "paid" : "down", inv, end, new Map([...left].filter(([, n]) => n > 0))); left.clear(); }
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
    ...v.again.map((a) => ({ key: a.why === "credit" ? `|credit|${a.id}` : `|${a.why}`, posting: vatEntry(inv, a.date, a.by, false, a.why === "paid" ? `${of}: VAT claimed again, the bill was paid` : a.why === "down" ? `${of}: turned down, and its VAT was paid back already` : `${of}: credit note ${a.no}, whose VAT was paid back already`) }))];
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
  return new Map(answerRows(db).filter((r) => r.kind === "supplier" && r.answer === "book" && MONTH.test(r.month) && r.invoice_id !== null && wait.has(r.invoice_id)).map((r) => [r.invoice_id!, lastDay(r.month)]));
}

/** A bill of this supplier in this month that the books hold, or held until it was turned down: then the month is not without one. */
export const billsOfMonth = (bills: readonly ApInvoiceRow[], vendor: string, month: string, down: Down): string[] => bills.filter((i) => i.doc_kind === "invoice" && dayOf(i).slice(0, 7) === month && sameName(i.vendor, vendor) && (bookable(i) || down.has(i.id))).map((i) => i.id);
export const missingBill = (r: Pick<AnswerRow, "booking_json">): MissingBill => Missing.parse(JSON.parse(r.booking_json ?? "null"));
/** A row that says that something is booked and does not say what: its booking is no JSON, or no entry the ledger could hold. */
export function unreadable(r: AnswerRow): boolean {
  if (r.answer !== "book") return false;
  if (!MONTH.test(r.month)) return true;
  if (r.kind !== "no_bill") return false;
  try { missingBill(r); return false; } catch { return true; }
}
function missingPostings(r: AnswerRow, bills: readonly ApInvoiceRow[], down: Down): { key: string; posting: Posting }[] {
  const b = missingBill(r), there = new Set(b.besides);
  if (billsOfMonth(bills, b.vendor, r.month, down).some((id) => !there.has(id))) return [];
  const pair = b.lines as LineInput[];
  return [{ key: "", posting: { date: b.date, description: b.description, doc_ref: b.doc_ref, pair } },
    { key: "|back", posting: { date: b.back_on, description: `${b.description}, taken back`, doc_ref: b.doc_ref, pair: pair.map(({ debit, credit, ...l }) => ({ ...l, ...(debit ? { credit: debit } : { debit: credit! }) })) } }];
}

/** One side of what puts a bill right that an earlier Purser counted twice in a month. */
export const movePosting = (inv: ApInvoiceRow, m: Misplaced, x: { key: string; date: string; lines: LineInput[] }): Posting => ({ date: x.date, doc_ref: ledgerInvoiceNo(inv.invoice_no, inv.vendor), pair: x.lines,
  description: `${inv.vendor} invoice ${inv.invoice_no}: entry ${m.entry.entry_id} counted twice, taken back on its own day${x.key === "|day" ? " and not here" : ""}` });

const MONTH_END_KEY = "month-end|";
/** Whether an entry came from here: then it goes back on its own day (src/ledger/feed.ts). */
export const isMonthEnd = (key: string): boolean => key.startsWith(MONTH_END_KEY);
const keyOf = (r: Pick<AnswerRow, "kind" | "id">): string => `${MONTH_END_KEY}${r.kind}|${r.id}`;

/**
 * What should stand in the ledger for what people answered, by its key. `held`: bills whose own entry is left as it stands now (their signed
 * terms or their reading do not open), so what rests on them is left too: the keys start with one of `left`.
 */
export function monthEndPosts(db: DB, bills: readonly ApInvoiceRow[], now: { claims: Claims; down: Down; history: ReadonlyMap<string, readonly Version[]>; twice: readonly TakenOut[] }, held: (invoiceId: string) => boolean): { want: Map<string, Posting>; left: string[] } {
  const want = new Map<string, Posting>(), left: string[] = [], rows = answerRows(db).filter((r) => r.answer === "book"); if (!rows.length) return { want, left };
  // Which credit note is for which bill is asked only where somebody booked VAT back.
  const byId = new Map(bills.map((i) => [i.id, i])), credits = rows.some((r) => r.kind === "vat_back") ? creditsByBill(bills) : { of: new Map<string, ApInvoiceRow[]>(), unclear: [] };
  for (const r of rows) {
    if (unreadable(r)) { left.push(keyOf(r)); continue; }
    const inv = r.invoice_id === null ? undefined : byId.get(r.invoice_id), key = keyOf(r);
    if (inv && (held(inv.id) || inv.unopened || (credits.of.get(inv.id) ?? []).some((c) => held(c.id)))) { left.push(key); continue; }
    const vat = r.kind === "vat_back" && inv ? vatBackOf(db, inv, credits, now.claims, now.down) : null;
    const posts = vat ? vatBackPostings(inv!, vat) : r.kind === "supplier" && inv && waitsForSupplier(inv) ? [{ key: "", posting: yearEndPosting(inv, r.month) }] : r.kind === "no_bill" ? missingPostings(r, bills, now.down)
      : r.kind === "moved" && inv ? misplaced(db, now.history.get(inv.id) ?? [], now.twice, now.down.has(inv.id)).flatMap((m) => movePair(m).map((x) => ({ key: `|${m.back.entry_id}${x.key}`, posting: movePosting(inv, m, x) }))) : [];
    for (const p of posts) want.set(key + p.key, p.posting);
  }
  return { want, left };
}

/** What a row booked and still stands, each with the day it is posted on. */
function standingOf(db: DB, r: Pick<AnswerRow, "kind" | "id">): { posting_date: string }[] {
  const key = keyOf(r), like = key.replace(/[\\%_]/g, "\\$&");
  return db.prepare("SELECT e.posting_date FROM ledger_entries e WHERE (e.source_key = ? OR e.source_key LIKE ? ESCAPE '\\' OR e.source_key LIKE ? ESCAPE '\\') AND NOT EXISTS (SELECT 1 FROM ledger_entries x WHERE x.reverses = e.entry_id)").all(key, `${like}@v%`, r.kind === "moved" ? `${like}|%` : key) as { posting_date: string }[];
}
/** Whether the ledger holds what a row asks for: a press that the books did not take is no press (src/engine/monthEnd.ts). */
export const inTheBooks = (db: DB, r: Pick<AnswerRow, "kind" | "id">): boolean => standingOf(db, r).length > 0;
/** Whether a month that is closed holds something of it. */
export const inClosedMonth = (db: DB, r: Pick<AnswerRow, "kind" | "id">): boolean => { const through = closedThrough(db) ?? ""; return standingOf(db, r).some((e) => e.posting_date.slice(0, 7) <= through); };
