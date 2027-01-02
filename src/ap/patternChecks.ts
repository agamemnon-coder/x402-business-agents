// What a supplier's earlier invoices say of this one (1 January 2027, after the fraud lab's rehearsal: infra/azure/services/fraudLab.md): an amount or a line far above all it ever asked; the same lines again under another number, weeks later; and a fixed amount that comes as
// regularly as rent, which is no copy of the one before. Pure: no model, no database, no network. A finding holds the bill for a person and decides nothing else.
import { COPY_DAYS, FAR_ABOVE_EARLIER, FAR_ABOVE_LARGEST, FAR_ABOVE_USUAL, LINE_ABOVE_LARGEST, LINE_ABOVE_LARGEST_MANY, LINE_MANY_EARLIER, NEAR_COPY_CENTS, NEAR_TWIN_CENTS, NEAR_TWIN_DAYS, NEAR_TWIN_PERCENT } from "../config/checkNumbers.js";
import { fromCents, toCents } from "../lib/money.js";
import type { Finding, HistoryInvoice, InvoiceCase } from "./checkerCore.js";
import { itemLines } from "./period.js";
import { cleanText } from "./reading.js";

const MONEY = /^\d+\.\d{2}$/, DAY_MS = 86_400_000;
const dayOf = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
const median = (xs: readonly number[]): number => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2); };
/** An earlier invoice that says something of its supplier: neither refused nor stopped, and no credit note. One that still waits for a person says nothing yet. */
export const counts = (x: HistoryInvoice): boolean => !x.creditNote && !["rejected", "blocked", "needs_review"].includes(x.state) && !x.blockedAsDuplicate;
/** One that was paid: a person, or the limit they set, took its amount and its VAT. One that is only ready may itself be the forged one. */
export const settled = (x: HistoryInvoice): boolean => x.state === "paid" || x.state === "paid_elsewhere";

// ── The lines ──

/** One thing on a bill: its words, how many, and what they come to, in cents. */
interface Item { words: string; n: number | null; cents: number; /** The price of one, of each printed line of it. */ each: number[] }
/** The words, then figures to the end: each figure takes the blanks before it and no others, and a sign between two figures is the second's, so a line of figures splits in one way only. */
const LINE = /^(?:(\d{1,6})\s?(?:x|st\.?|stuks?|pcs?)?\s+)?(.*?\p{L}.*?)((?:\s+(?:[€$£]\s?)?-?\d[\d.,']*(?:\s?(?:eur|usd|gbp|%|[€$£](?!\s?-?\d)))?)+)$/u, FIGURE = /\d[\d.,']*/g, TWO = /^\d[\d.,']*[.,]\d{2}$/;
/** What a printed line bills (./period.ts itemLines, folded), or null where it is no line of words and figures. */
export function itemOf(line: string): Item | null {
  const m = line.length <= 200 ? LINE.exec(line.replace(/\s+/g, " ").trim()) : null, figures = m?.[3]!.match(FIGURE) ?? [], last = figures.at(-1) ?? "";
  if (!m || !TWO.test(last)) return null;
  const n = m[1] ?? figures.slice(0, -1).find((x) => /^\d{1,6}$/.test(x)), digits = last.replace(/\D/g, "");
  const many = n ? Number(n) : null, cents = Number(digits);
  return { words: m[2]!.replace(/\s+/g, " ").trim(), n: many, cents, each: [Math.round(cents / (many || 1))] };
}
/** A day in words at its beginning: the value of a field above the lines, and nothing that was bought. */
const DATED = /^\d{1,2}(?:\.|er)? \p{L}{3,10}\.? 20\d\d(?!\d)/u;
/** The things on a bill, each once: two lines with the same words are one. */
function itemsOf(lines: readonly string[]): Map<string, Item> {
  const out = new Map<string, Item>();
  for (const l of lines) { const i = DATED.test(l) ? null : itemOf(l); if (i) { const was = out.get(i.words); out.set(i.words, was ? { words: i.words, n: was.n === null || i.n === null ? null : was.n + i.n, cents: was.cents + i.cents, each: [...was.each, ...i.each] } : i); } }
  return out;
}

// ── An amount far above ──

/**
 * What earlier sums this one is measured against: the paid ones alone, where there are enough of them. One that only came in may be forged, and a few of those would raise
 * what is usual. Before that all that were taken, without one that is itself `times` the middle and not paid.
 */
function measure<T extends { paid: boolean; cents: number }>(xs: readonly T[], times: number): { usual: number; known: readonly T[] } {
  const paid = xs.filter((x) => x.paid), usual = median((paid.length >= FAR_ABOVE_EARLIER ? paid : xs).map((x) => x.cents));
  return { usual, known: paid.length >= FAR_ABOVE_EARLIER ? paid : xs.filter((x) => x.paid || x.cents <= usual * times) };
}

/**
 * A total, or one line of it, far above all this supplier asked before. With enough of a history only (FAR_ABOVE_EARLIER), so a young supplier that grows is not
 * asked about; above the largest and not only above the usual one, so a December that is every year three times a November is not either.
 */
export function farAboveUsual(c: InvoiceCase, same: readonly HistoryInvoice[]): Finding | null {
  const r = c.invoice.reading, taken = same.filter((x) => counts(x) && x.currency === r.currency && MONEY.test(x.total) && toCents(x.total) > 0);
  if (!MONEY.test(r.total) || taken.length < FAR_ABOVE_EARLIER) return null;
  const { usual, known } = measure(taken.map((x) => ({ paid: settled(x), cents: toCents(x.total) })), FAR_ABOVE_USUAL), most = Math.max(...known.map((x) => x.cents)), asked = toCents(r.total), who = cleanText(r.vendor, 80) || "this supplier";
  if (asked > usual * FAR_ABOVE_USUAL && asked > most * FAR_ABOVE_LARGEST) return { code: "far_above_usual", level: "review", detail: `${r.currency} ${r.total} is far above what ${who} asked before: its ${known.length} earlier bills were mostly about ${r.currency} ${fromCents(usual)}, and never more than ${r.currency} ${fromCents(most)}. Check the amount with whoever ordered it.` };
  if (c.invoice.scan || c.invoice.notInFull) return null;
  const earlier = taken.map((x) => ({ paid: settled(x), items: itemsOf(x.lines ?? []) }));
  for (const i of itemsOf(itemLines(c.invoice.text)).values()) {
    const found = earlier.flatMap(({ paid, items }) => { const x = items.get(i.words); return x ? [{ ...x, paid }] : []; });
    if (found.length < FAR_ABOVE_EARLIER) continue;
    const were = measure(found, LINE_ABOVE_LARGEST).known;
    const top = Math.max(...were.map((x) => x.cents)), often = i.n !== null && were.every((x) => x.n !== null) ? Math.max(...were.map((x) => x.n!)) : null;
    const times = were.length >= LINE_MANY_EARLIER ? LINE_ABOVE_LARGEST_MANY : LINE_ABOVE_LARGEST;
    if (i.cents > top * times && (often === null || i.n! > often * times)) return { code: "far_above_usual", level: "review", detail: often === null
      ? `The line "${cleanText(i.words, 60)}" comes to ${r.currency} ${fromCents(i.cents)}. On ${were.length} earlier bills of ${who} it was never more than ${r.currency} ${fromCents(top)}. Check how many were ordered.`
      : `The line "${cleanText(i.words, 60)}" comes to ${r.currency} ${fromCents(i.cents)} for ${i.n}. On ${were.length} earlier bills of ${who} it was never more than ${r.currency} ${fromCents(top)} for ${often}. Check how many were ordered.` };
  }
  return null;
}

// ── The same again ──

/** How far apart two invoices of a series are, in days: a week, two, four, a month, two, a quarter, half a year, a year; each a
 *  few days wide, as an office sends its bills on the next working day. */
const STEPS: readonly (readonly [least: number, most: number])[] = [[5, 9], [12, 16], [25, 34], [56, 65], [86, 96], [176, 190], [355, 375]];
/** The last run of figures of a number: what goes on from one invoice to the next. */
const counter = (no: string): { form: string; n: bigint } | null => { const m = /^(.*?)(\d{1,18})(\D*)$/u.exec(no.normalize("NFKC").trim()); return m ? { form: m[1]!.replace(/\d+/g, "9") + m[3]!, n: BigInt(m[2]!) } : null; };
/** The year or month a number begins with goes on too ("2026-12-004" before "2027-01-003"): every run of figures, from the left. */
function goesOn(a: string, b: string): boolean {
  const figures = (x: string): bigint[] => (x.normalize("NFKC").match(/\d{1,18}/g) ?? []).map(BigInt), p = figures(a), q = figures(b), one = counter(a), two = counter(b);
  if (!one || !two || p.length !== q.length) return false;
  for (const [i, x] of p.entries()) if (x !== q[i]) return x < q[i]!;
  return false;
}
/**
 * Whether this bill is the next of a series of one fixed amount (rent, a telephone, a subscription), so the one before it is not its original: at least two
 * earlier ones were taken, all came at one distance, this one comes at that distance after the last, by its own date and by the day it came in, its number goes
 * on, and it does not print a month that one of them printed. A second one within the same step is no next one, whatever it says.
 */
export function nextInSeries(c: InvoiceCase, alike: readonly HistoryInvoice[], months: readonly string[]): boolean {
  const r = c.invoice.reading, came = dayOf(c.invoice.receivedAt ?? c.today), mine = dayOf(r.issue_date);
  const all = alike.filter((x) => !x.creditNote && x.state !== "rejected").map((x) => ({ x, at: dayOf(x.issueDate), came: dayOf(x.receivedAt) })).sort((a, b) => a.at - b.at || a.came - b.came);
  if (all.length < 2 || Number.isNaN(mine) || Number.isNaN(came) || all.some((y) => !counts(y.x) || Number.isNaN(y.at))) return false;
  const last = all.slice(-6), days = [...last.map((y) => y.at), mine], gaps = days.slice(1).map((d, i) => (d - days[i]!) / DAY_MS);
  const step = STEPS.find(([least, most]) => gaps.every((g) => g >= least && g <= most));
  if (!step || (came - last.at(-1)!.came) / DAY_MS < step[0] / 2) return false;
  const numbers = [...last.map((y) => y.x.invoiceNo), r.invoice_no];
  return numbers.slice(1).every((n, i) => goesOn(numbers[i]!, n)) && !all.some((y) => y.x.period?.some((m) => months.includes(m)));
}

/**
 * The earlier bill of which this one is a copy by its lines: the same things, as many of each and at least one of each at the same price, for almost the same sum, under another number, within COPY_DAYS. A
 * copy that is made a little dearer, or dated some weeks later, is found by what it bills. Two orders of the same goods differ in how many or in their price.
 */
export function sameLinesAs(c: InvoiceCase, among: readonly HistoryInvoice[], months: readonly string[]): HistoryInvoice | null {
  const r = c.invoice.reading;
  if (c.invoice.scan || c.invoice.notInFull || !MONEY.test(r.total)) return null;
  const mine = itemsOf(itemLines(c.invoice.text)), asked = toCents(r.total), at = dayOf(r.issue_date);
  if (!mine.size || Number.isNaN(at) || [...mine.values()].some((i) => i.n === null)) return null;
  const copies = among.filter((x) => {
    if (x.currency !== r.currency || !MONEY.test(x.total) || !x.lines?.length) return false;
    const off = Math.abs(toCents(x.total) - asked);
    if (off > Math.max(NEAR_COPY_CENTS, (Math.max(asked, toCents(x.total)) * NEAR_TWIN_PERCENT) / 100) || !(Math.abs(dayOf(x.issueDate) - at) <= COPY_DAYS * DAY_MS)) return false;
    const theirs = itemsOf(x.lines);
    if (theirs.size !== mine.size || ![...mine].every(([w, i]) => theirs.get(w)?.n === i.n)) return false;
    // The price of one thing may be what was changed, where there are others that still cost the same.
    const other = [...mine].filter(([w, i]) => !theirs.get(w)!.each.some((p) => i.each.includes(p))).length;
    // One thing alone, a few days later for a little more, whatever share of a small sum that is.
    return other === 0 || (other === 1 && (mine.size > 1 || (off <= NEAR_TWIN_CENTS && Math.abs(dayOf(x.issueDate) - at) <= NEAR_TWIN_DAYS * DAY_MS)));
  });
  return copies.length && !nextInSeries(c, copies, months) ? copies.at(-1)! : null;
}
