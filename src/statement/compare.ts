// A supplier's statement of account, part 2: beside the company's own books (docs/statement.md). Code matches, a person
// decides. The same number is a match; a number that only looks like it, or another number for the same amount on the same
// day, is a question and never a match. Nothing is added up or worked out for the page: each amount stands on the
// statement or in the books. Pure: no database, no model.
import { invoiceKey, sameInvoiceNo } from "../lib/invoiceKey.js";
import { editDistance } from "../policy/fraudCore.js";
import type { StatementLine, StatementRead } from "./read.js";

/** One invoice or credit note of this supplier in the books. */
export interface Booked {
  id: string; no: string; kind: "invoice" | "credit"; date: string; cents: number | null; currency: string;
  /** refused: a person turned it down, or the checks blocked it. */
  state: "open" | "paid" | "refused"; paidOn: string;
}
/** One line of a list. `cents`: the statement's amount where the line stands on it, else the books'. */
export interface StatementItem {
  no: string; date: string; cents: number | null; currency: string; kind: "invoice" | "credit"; id?: string;
  /** In the books with this amount, where that is another one. */
  booked?: { cents: number | null; currency: string };
  paid_on?: string;
  why?: "after" | "not_here" | "not_there" | "other_amount";
}
export interface StatementQuestion { why: "looks_like" | "refused" | "paid_there"; no: string; date: string; cents: number; currency: string; id: string; other: { no: string; date: string; cents: number | null; currency: string } }
export interface Compared { missing: StatementItem[]; paid_here: StatementItem[]; not_there: StatementItem[]; credits: StatementItem[]; questions: StatementQuestion[] }

/** Whether two numbers that are not the same could be one, written differently: only with the same amount, and never on that alone. */
function looksLike(l: StatementLine, b: Booked): boolean {
  if (sameInvoiceNo(l.no, b.no)) return true;
  if (b.cents !== l.cents) return false;
  if (l.date && l.date === b.date) return true;
  const [x, y] = [l.no, b.no].map((n) => invoiceKey(n).replace(/[^\p{L}\p{N}]/gu, "")) as [string, string], [short, long] = x.length <= y.length ? [x, y] : [y, x];
  // "2001" for "TL-2001", one digit off or two swapped. A day apart by more than a month is next month's bill, not this one.
  const apart = l.date && b.date ? Math.abs(Date.parse(l.date) - Date.parse(b.date)) / 86_400_000 : 0;
  return apart <= 20 && ((short.length >= 3 && long.endsWith(short)) || (short.length >= 4 && editDistance(x, y) === 1));
}

/** `until`: the last day the statement can know of: its own, or the day it came in where it prints none. */
export function compareStatement(read: Pick<StatementRead, "running" | "from">, lines: readonly StatementLine[], books: readonly Booked[], currency: string, until: string): Compared {
  const out: Compared = { missing: [], paid_here: [], not_there: [], credits: [], questions: [] }, used = new Set<string>(), open: StatementLine[] = [];
  const base = (l: StatementLine) => ({ no: l.no, date: l.date, cents: l.cents, currency, kind: l.kind });
  const ask = (why: StatementQuestion["why"], l: StatementLine, b: Booked) => { used.add(b.id); out.questions.push({ why, no: l.no, date: l.date, cents: l.cents, currency, id: b.id, other: { no: b.no, date: b.date, cents: b.cents, currency: b.currency } }); };
  for (const l of lines) {
    const all = books.filter((b) => b.kind === l.kind && invoiceKey(b.no) === invoiceKey(l.no)), live = all.filter((b) => b.state !== "refused");
    const b = live.find((x) => x.cents === l.cents) ?? live[0];
    if (!b) { if (all[0]) ask("refused", l, all[0]); else open.push(l); continue; }
    for (const x of all) used.add(x.id);
    const item: StatementItem = { ...base(l), id: b.id }, other = b.cents !== l.cents || (b.currency !== "" && b.currency !== currency);
    if (other) out.not_there.push({ ...item, why: "other_amount", booked: { cents: b.cents, currency: b.currency } });
    if (l.kind === "credit") { if (l.state === "open") out.credits.push(item); continue; }
    if (b.state === "paid" && l.state === "open") out.paid_here.push({ ...item, ...(b.paidOn ? { paid_on: b.paidOn } : {}), ...(b.paidOn > until ? { why: "after" as const } : {}) });
    if (b.state === "open" && l.state === "paid") ask("paid_there", l, b);
  }
  // Numbers nothing here has: first whether one of the books could be it, but only one that no line of its own claims.
  for (const l of open) {
    const near = books.filter((b) => b.kind === l.kind && !used.has(b.id) && b.state !== "refused" && looksLike(l, b));
    if (near.length) ask("looks_like", l, near.find((b) => sameInvoiceNo(b.no, l.no)) ?? near[0]!);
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
