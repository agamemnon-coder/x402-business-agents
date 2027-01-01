// A supplier's statement of account, part 2: beside the company's own books (docs/statement.md). Code matches, a person
// decides. The same number is a match; a number that only looks like it, or another number for the same amount on the same
// day, is a question and never a match. Nothing is added up or worked out for the page: each amount stands on the
// statement or in the books. Pure: no database, no model.
import { invoiceKey, invoiceKeyLoose } from "../lib/invoiceKey.js";
import { editDistance } from "../policy/fraudCore.js";
import type { StatementLine, StatementRead } from "./read.js";

/** One invoice or credit note of this supplier in the books. */
export interface Booked {
  id: string; no: string; kind: "invoice" | "credit"; date: string; cents: number | null; currency: string;
  /** refused: a person turned it down, or the checks blocked it. */
  state: "open" | "paid" | "refused"; paidOn: string;
  /** A payment of it may already be out: it may have been paid, also where a person turned it down. */ unsure?: boolean;
}
/** One line of a list. `cents`: the statement's amount where the line stands on it, else the books'. */
export interface StatementItem {
  no: string; date: string; cents: number | null; currency: string; kind: "invoice" | "credit"; id?: string;
  /** In the books with this amount, where that is another one. */
  booked?: { cents: number | null; currency: string };
  paid_on?: string;
  why?: "after" | "not_here" | "not_there" | "other_amount";
}
export interface StatementQuestion { why: "looks_like" | "other_year" | "refused" | "paid_there" | "unsure"; no: string; date: string; cents: number; currency: string; id: string; other: { no: string; date: string; cents: number | null; currency: string } }
export interface Compared { missing: StatementItem[]; paid_here: StatementItem[]; not_there: StatementItem[]; credits: StatementItem[]; questions: StatementQuestion[] }

/** A number as it is compared: worked out once for each, for a statement and the books of one supplier can both be long. */
interface Keyed { key: string; loose: string; plain: string; day: number }
const keyed = (x: { no: string; date: string }): Keyed => { const key = invoiceKey(x.no); return { key, loose: invoiceKeyLoose(x.no), plain: key.replace(/[^\p{L}\p{N}]/gu, ""), day: x.date ? Date.parse(x.date) / 86_400_000 : NaN }; };
/** Invoices of one amount that are held against a number that is in no book: the nearest days first. More say nothing: then the amount is no sign. */
const NEAR = 40;
/** The same number with days so far apart is of another year: a supplier that begins again at 1 each January. Then a person says whether it is this one. */
const SAME_YEAR_DAYS = 183;

/** Whether two numbers of the same amount that are not the same could be one, written differently. */
function looksLike(l: Keyed, b: Keyed): boolean {
  if (l.day === b.day) return true;
  const [short, long] = l.plain.length <= b.plain.length ? [l.plain, b.plain] : [b.plain, l.plain];
  // "2001" for "TL-2001", one digit off or two swapped. A day apart by more than a month is next month's bill, not this one.
  const apart = Math.abs(l.day - b.day);
  return !(apart > 20) && ((short.length >= 3 && long.endsWith(short)) || (short.length >= 4 && long.length - short.length <= 1 && editDistance(short, long) === 1));
}
/** At most NEAR of them around that day; where there are more, they are in order of their days. */
function nearest<T>(all: T[], dayOf: (x: T) => number, day: number): T[] {
  if (all.length <= NEAR) return all;
  let from = 0, to = all.length;
  while (from < to) { const mid = (from + to) >> 1; if ((dayOf(all[mid]!) || 0) < (day || 0)) from = mid + 1; else to = mid; }
  const start = Math.min(Math.max(0, from - NEAR / 2), all.length - NEAR);
  return all.slice(start, start + NEAR);
}
const grouped = <T>(all: readonly T[], by: (x: T) => string): Map<string, T[]> => { const m = new Map<string, T[]>(); for (const x of all) { const k = by(x), had = m.get(k); if (had) had.push(x); else m.set(k, [x]); } return m; };

/** `until`: the last day the statement can know of: its own, or the day it came in where it prints none. */
export function compareStatement(read: Pick<StatementRead, "running" | "from">, lines: readonly StatementLine[], books: readonly Booked[], currency: string, until: string): Compared {
  const out: Compared = { missing: [], paid_here: [], not_there: [], credits: [], questions: [] }, used = new Set<string>(), open: StatementLine[] = [];
  const base = (l: StatementLine) => ({ no: l.no, date: l.date, cents: l.cents, currency, kind: l.kind });
  const ask = (why: StatementQuestion["why"], l: StatementLine, b: Booked) => { used.add(b.id); out.questions.push({ why, no: l.no, date: l.date, cents: l.cents, currency, id: b.id, other: { no: b.no, date: b.date, cents: b.cents, currency: b.currency } }); };
  const keys = new Map(books.map((b) => [b, keyed(b)])), of = (b: Booked) => keys.get(b)!;
  const byNo = grouped(books, (b) => `${b.kind} ${of(b).key}`);
  for (const l of lines) {
    const all = byNo.get(`${l.kind} ${invoiceKey(l.no)}`) ?? [], mine = keyed(l).day, near = all.filter((b) => !(Math.abs(of(b).day - mine) > SAME_YEAR_DAYS)), live = near.filter((b) => b.state !== "refused");
    const b = live.find((x) => x.cents === l.cents) ?? live[0], turned = near[0], before = all.find((x) => x.state !== "refused");
    if (!b) { if (turned) ask(turned.unsure ? "unsure" : "refused", l, turned); else if (before) ask("other_year", l, before); else open.push(l); continue; }
    for (const x of near) used.add(x.id);
    const item: StatementItem = { ...base(l), id: b.id }, other = b.cents !== l.cents || (b.currency !== "" && b.currency !== currency);
    if (other) out.not_there.push({ ...item, why: "other_amount", booked: { cents: b.cents, currency: b.currency } });
    if (l.kind === "credit") { if (l.state === "open") out.credits.push(item); continue; }
    if (b.state === "paid" && l.state === "open") out.paid_here.push({ ...item, ...(b.paidOn ? { paid_on: b.paidOn } : {}), ...(b.paidOn > until ? { why: "after" as const } : {}) });
    // Whatever the supplier calls it: neither "the same as here" nor "not paid here" would be true.
    if (b.state === "open" && b.unsure) ask("unsure", l, b);
    else if (b.state === "open" && l.state === "paid") ask("paid_there", l, b);
  }
  // Numbers nothing here has: first whether one of the books could be it, but only one that no line of its own claims.
  const left = books.filter((b) => !used.has(b.id) && b.state !== "refused"), byLoose = grouped(left, (b) => `${b.kind} ${of(b).loose}`), bySum = grouped(left, (b) => `${b.kind} ${b.cents}`);
  for (const same of bySum.values()) if (same.length > NEAR) same.sort((a, b) => (of(a).day || 0) - (of(b).day || 0));
  for (const l of open) {
    const mine = keyed(l), free = (b: Booked) => !used.has(b.id), sums = bySum.get(`${l.kind} ${l.cents}`) ?? [];
    const near = byLoose.get(`${l.kind} ${mine.loose}`)?.find(free) ?? nearest(sums, (b) => of(b).day, mine.day).find((b) => free(b) && looksLike(mine, of(b)));
    if (near) ask("looks_like", l, near);
    else if (l.kind === "invoice") out.missing.push(base(l));
    else if (l.state !== "paid") out.credits.push({ ...base(l), why: "not_here" });
  }
  for (const b of books) {
    if (used.has(b.id) || b.state === "refused" || !b.date || b.date > until || (b.currency && b.currency !== currency)) continue;
    // A list of what is open leaves out what is settled; one that runs leaves out what is older than itself.
    if (read.running ? b.date < read.from : b.state === "paid") continue;
    const item: StatementItem = { no: b.no, date: b.date, cents: b.cents, currency: b.currency || currency, kind: b.kind, id: b.id, why: "not_there" };
    (b.kind === "credit" ? out.credits : out.not_there).push(item);
  }
  return out;
}
