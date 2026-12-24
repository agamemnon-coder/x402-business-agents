// The free invoice check: does the invoice add up. Every line with an amount between the subtotal and the total counts,
// whatever its word is (shipping, a surcharge, a second VAT rate), and a discount or a payment already made comes off.
// Words elsewhere on the invoice ("2% korting binnen 8 dagen") change nothing. What can't be judged is said, never passed
// over in silence. Pure.
import { amountsOn, labelled, type Found } from "../ap/reading.js";
import { lineTotals } from "../ap/lineTotals.js";
import { toCents } from "../lib/money.js";
import type { Facts } from "./facts.js";
import { INCLUDED, amountRows, plainLabel } from "./labels.js";

export interface Sums {
  /** "wrong": what stands between subtotal and total makes `sum`, not the total. "unread": there was nothing to add up, or not reliably. */
  verdict: "ok" | "wrong" | "unread"; sum: number;
  /** The item lines' own sum, when it is another than the total. */
  lines?: { lines: number; withTotals: number };
  /** A VAT line that does not fit its own rate. */
  rate?: { line: number; rate: string; base: number; expected: number; tax: number };
}
const OFF = /\b(paid before|consigne[s]? rendue|korting|discount|rebate|rabatt?|skonto|nachlass|remise|escompte|descuento|sconto|desconto|zni[żz]ka|aanbetaling|aanbetaald|vooruitbetaald|voorschot|reeds (?:betaald|voldaan)|al betaald|betaald|voldaan|deposit|down payment|prepaid|(?:already |amount )?paid|payment received|anzahlung|abschlag\w*|bereits (?:bezahlt|gezahlt)|geleistete|acompte|d[ée]j[àa] pay[ée]|anticipo|acconto|adiantamento|zaliczka|a conto|credit|tegoed)\b/i;
const cents = (a: string): number | null => { try { return a ? toCents(a) : null; } catch { return null; } };
const near = (a: number, b: number, by = 1) => Math.abs(a - b) <= by;
function minus(l: string, a: Found): boolean {
  const before = l.slice(0, a.start), after = l.slice(a.end);
  return /[-\u2212\u2013]\s*(?:[€$£]|[A-Z]{3}|kr\.?)?\s*$/u.test(before) || /^\s*-(?!\s*\d)/.test(after) || (/\(\s*(?:[€$£]|[A-Z]{3})?\s*$/u.test(before) && /^\s*\)/.test(after));
}
const RATE = /(\d{1,2}(?:[.,]\d{1,2})?)\s?%/g;

export function sumsOf(written: readonly string[], f: Pick<Facts, "subtotal" | "tax" | "total" | "currency">): Sums {
  const total = cents(f.total), sub = cents(f.subtotal), tax = cents(f.tax);
  if (total === null) return { verdict: "unread", sum: 0 };
  const rows = amountRows(written).map(({ text: w, line }) => { const l = plainLabel(w.replace(/[\u2010-\u2015\u2212]/g, "-")), amounts = amountsOn(l); return { w, l, line, amounts, kind: labelled(l.trim())?.kind ?? null, amount: labelled(l.trim())?.amount ?? amounts.at(-1)?.amount ?? "" }; });
  const priced = rows.filter((r) => r.amounts.length);
  const end = priced.findLastIndex((r) => r.kind === "total" && r.amount === f.total), begin = priced.slice(0, Math.max(0, end)).findIndex((r) => r.kind === "subtotal" && (!f.subtotal || r.amount === f.subtotal));
  const rate = rateOf(rows, sub, total);
  let verdict: Sums["verdict"] = "unread", sum = total;
  if (begin >= 0) {
    // Every sum the block can stand for: a line whose part in it is not plain may count or not.
    let runs = new Set([cents(priced[begin]!.amount)!]);
    const nextRuns = (values: Iterable<number>) => { runs = new Set([...values].slice(0, 128)); };
    verdict = "ok";
    for (const r of priced.slice(begin + 1, end)) {
      const v = cents(r.amount)!, off = OFF.test(r.w) || minus(r.l, r.amounts.at(-1)!);
      if (r.kind === "total") { if (![...runs].some((x) => near(x, v, 2))) { return { verdict: "wrong", sum: [...runs][0]!, ...(rate ? { rate } : {}) }; } nextRuns([v]); continue; }
      if (r.kind === "subtotal") { nextRuns([...runs].some((x) => near(x, v, 2)) ? [v] : [...runs, v]); continue; }
      const step = [...runs].map((x) => x + (off ? -v : v));
      // VAT that is in the price already, a table of rates beside the block ("21%  99,00  20,79"), a sentence with an amount in it.
      const loose = INCLUDED.test(r.w) || (r.amounts.length > 1 && r.kind !== "tax") || r.w.trim().split(/\s+/).length > 9;
      nextRuns(loose ? [...step, ...runs, ...(r.amounts.length > 1 ? [...runs].flatMap((x) => r.amounts.map((a) => x + cents(a.amount)!)) : [])] : step);
    }
    if (![...runs].some((x) => near(x, total, 2))) { verdict = "wrong"; sum = [...runs][0]!; }
  } else if (sub !== null && tax !== null) {
    // The total stands first, or the amounts stand apart: the three of them must fit. VAT inside the price fits as well.
    const included = near(sub, total) && priced.some((r) => INCLUDED.test(r.w));
    if (near(sub + tax, total) || included) verdict = "ok";
    else if (!priced.some((r) => r.kind === null && OFF.test(r.w))) { verdict = "wrong"; sum = sub + tax; }
  }
  const from = rows.findIndex((r) => r.amounts.length), parts = lineTotals(rows.slice(Math.max(0, from)).map((r) => r.l).join("\n"), f.total, f.currency);
  if (verdict === "unread" && parts?.agree) verdict = "ok";
  // The item lines beside the subtotal: only when our plain count of them differs too.
  const items = priced.slice(0, Math.max(0, begin)).filter((r) => r.kind === null && r.amount !== f.total).map((r) => cents(r.amount)!), plainSum = items.reduce((a, b) => a + b, 0), sure = begin < 0 || (items.length > 0 && !near(plainSum, sub ?? 0, 2));
  return { verdict, sum, ...(parts && !parts.agree && verdict !== "wrong" && sure ? { lines: { lines: parts.lines, withTotals: parts.withTotals } } : {}), ...(rate ? { rate } : {}) };
}

/** The first VAT line that is not its rate of anything it could be of: its own base, the subtotal, what stands before it, or the total it is in. */
function rateOf(rows: readonly { w: string; l: string; line: number; amounts: Found[]; kind: string | null; amount: string }[], sub: number | null, total: number): Sums["rate"] | null {
  const taxes = rows.filter((r) => r.kind === "tax");
  for (const r of taxes) {
    const rates = [...r.l.matchAll(RATE)].map((m) => Number(m[1]!.replace(",", "."))), tax = cents(r.amount);
    if (rates.length !== 1 || tax === null) continue;
    const rate = rates[0]!, own = r.amounts.slice(0, -1).map((a) => cents(a.amount)!);
    if (!own.length && (taxes.length > 1 || sub === null)) continue;
    let run = sub ?? 0;
    const bases = own.length ? own : [sub!, ...rows.filter((x) => x.line < r.line && x.kind === null && x.amounts.length && rows.some((s) => s.kind === "subtotal" && s.line < x.line)).map((x) => (run += (OFF.test(x.w) || minus(x.l, x.amounts.at(-1)!) ? -1 : 1) * cents(x.amount)!)), ...rows.filter((x) => x.kind === "subtotal").map((x) => cents(x.amount)!)];
    const of = (b: number) => Math.round((b * rate) / 100);
    if (bases.some((b) => near(of(b), tax, 5)) || near(Math.round((total * rate) / (100 + rate)), tax, 5) || near(Math.round((total * rate) / 100), tax, 5)) continue;
    return { line: r.line, rate: String(rate).replace(".", ","), base: bases[0]!, expected: of(bases[0]!), tax };
  }
  return null;
}
