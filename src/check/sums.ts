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
  lines?: { lines: number; /** Every line down to the subtotal was read. Else we could not add them up. */ sure?: boolean };
  /** A VAT line that does not fit its own rate. */
  rate?: { line: number; rate: string; base: number; expected: number; tax: number };
  /** A VAT line was held against what it is of. */
  rated?: boolean;
}
const OFF = /\b(paid before|consigne[s]? rendue|korting|discount|rebate|rabatt?|skonto|nachlass|remise|escompte|descuento|sconto|desconto|zni[żz]ka|aanbetaling|aanbetaald|vooruitbetaald|voorschot|reeds (?:betaald|voldaan)|al betaald|betaald|voldaan|deposit|down payment|prepaid|(?:already |amount )?paid|payment received|anzahlung|abschlag\w*|bereits (?:bezahlt|gezahlt)|geleistete|acompte|d[ée]j[àa] pay[ée]|anticipo|acconto|adiantamento|zaliczka|a conto|credit|tegoed)\b/i;
const cents = (a: string): number | null => { try { return a ? toCents(a) : null; } catch { return null; } };
const near = (a: number, b: number, by = 1) => Math.abs(a - b) <= by;
function minus(l: string, a: Found): boolean {
  const before = l.slice(0, a.start), after = l.slice(a.end);
  return /[-\u2212\u2013]\s*(?:[€$£]|[A-Z]{3}|kr\.?)?\s*$/u.test(before) || /^\s*-(?!\s*\d)/.test(after) || (/\(\s*(?:[€$£]|[A-Z]{3})?\s*$/u.test(before) && /^\s*\)/.test(after));
}
/** The figures on a row, in thousandths. */
const figures = (l: string): number[] => [...l.matchAll(/(?<![\p{L}\d.,/])\d[\d.,']*(?!\s?%|[\p{L}/\d])/gu)].map((m) => { const t = m[0].replace(/[.,']+$/, ""), d = amountsOn(t)[0]?.amount; return d ? Number(d) : /^\d+(?:[.,]\d{1,3})?$/.test(t) ? Number(t.replace(",", ".")) : NaN; }).filter((x) => x > 0);
/** A row whose last amount is one of its figures times another. */
const itself = (r: { l: string; amounts: Found[]; amount: string }): boolean => { const end = r.amounts.at(-1); if (!end) return false; const f = figures(r.l.slice(0, end.start)), a = Number(end.amount); return f.some((x, i) => f.some((y, j) => i < j && Math.abs(x * y - a) < 0.011)); };

/** "Folders  450,00": words, one amount, and no other figure of money. */
const plainItem = (r: { w: string; l: string; amounts: Found[]; kind: string | null }): boolean => r.kind === null && r.amounts.length === 1 && figures(r.l).length === 1 && /\p{L}{3}.* {2,}\S*\s?[\d.,]+\s*\S{0,3}$/u.test(r.w);
/** "PVM 21 %  259,64": a rate, and that rate of what stands before it. */
const isRateOf = (l: string, tax: number, base: number): boolean => { const r = /(\d{1,2}(?:[.,]\d{1,2})?)\s?%/.exec(l); return !!r && tax > 0 && near(Math.round((base * Number(r[1]!.replace(",", "."))) / 100), tax, 2); };
/** A row of a table of rates: a rate, what it is of, and the tax, with hardly a word. */
const isRateRow = (r: { l: string; w: string; amounts: Found[] }): boolean => r.amounts.length > 1 && !/\p{L}{3}/u.test(r.w) && r.amounts.some((b, i) => r.amounts.slice(i + 1).some((t) => isRateOf(r.l, cents(t.amount)!, cents(b.amount)!)));
/** The running sum at the foot of a page and at the head of the next: no line of its own. */
const CARRIED = /(?<!\p{L})(?:transporteren|over te brengen|overbrengen|carried (?:forward|over)|brought forward|c\/f|b\/f|[üu]bertrag|[àa] reporter|suma y sigue|suma anterior|a riportare|riporto|a transportar|do przeniesienia|z przeniesienia|(?:at )?overf[øo]r\p{L}*)(?!\p{L})/iu;
/** A subtotal and a total no label names, found because the amounts themselves add up: the lines make the first, with the tax they make the second. */
export function byArithmetic(written: readonly string[]): { subtotal: string; total: string } {
  const rows = amountRows(written).filter((r) => !CARRIED.test(r.text)).map(({ text }) => { const l = plainLabel(text.replace(/[\u2010-\u2015\u2212]/g, "-")), amounts = amountsOn(l), k = labelled(l.trim()); return { w: text, l, amounts, kind: k?.kind ?? null, amount: k?.amount ?? amounts.at(-1)?.amount ?? "" }; }).filter((r) => r.amounts.length);
  const v = rows.map((r) => (cents(r.amount) ?? 0) * (OFF.test(r.w) || minus(r.l, r.amounts.at(-1)!) ? -1 : 1));
  for (let from = 0; from < Math.min(rows.length, 6); from++) {
    let sum = 0;
    for (let i = from; i < rows.length - 1; i++) {
      if (i > from && sum > 0 && near(v[i]!, sum) && rows[i]!.kind !== "tax") {
        let run = v[i]!, taxed = false;
        for (let j = i + 1; j < Math.min(rows.length, i + 9); j++) { if (taxed && near(v[j]!, run, 2)) return { subtotal: rows[i]!.amount, total: rows[j]!.amount }; if (rows[j]!.kind === "tax" || isRateOf(rows[j]!.l, v[j]!, run)) taxed = true; run += v[j]!; }
      }
      if (rows[i]!.kind !== null) break;
      sum += v[i]!;
    }
  }
  return { subtotal: "", total: "" };
}
const RATE = /(\d{1,2}(?:[.,]\d{1,2})?)\s?%/g;

export function sumsOf(written: readonly string[], f: Pick<Facts, "subtotal" | "tax" | "total" | "currency">): Sums {
  const total = cents(f.total), sub = cents(f.subtotal), tax = cents(f.tax);
  if (total === null) return { verdict: "unread", sum: 0 };
  const rows = amountRows(written).filter((r) => !CARRIED.test(r.text)).map(({ text: w, line }) => { const l = plainLabel(w.replace(/[\u2010-\u2015\u2212]/g, "-")), amounts = amountsOn(l); return { w, l, line, amounts, kind: labelled(l.trim())?.kind ?? null, amount: labelled(l.trim())?.amount ?? amounts.at(-1)?.amount ?? "" }; });
  const priced = rows.filter((r) => r.amounts.length);
  const end = priced.findLastIndex((r) => r.kind === "total" && r.amount === f.total), head = priced.slice(0, Math.max(0, end)), net = head.findIndex((r) => r.kind === "subtotal" && (!f.subtotal || r.amount === f.subtotal));
  // Prices with the tax in them have no subtotal: from the first total on, what is taken off it.
  const begin = net >= 0 || sub !== null ? net : head.findIndex((r) => r.kind === "total" && r.amount !== f.total);
  const perRate = byRate(rows, sub), rate = perRate?.wrong ?? rateOf(rows, sub, total, !!perRate), rated = perRate ? !perRate.open : rows.filter((r) => r.kind === "tax" && [...r.l.matchAll(RATE)].length === 1).length === 1 && sub !== null;
  let verdict: Sums["verdict"] = "unread", sum = total;
  if (begin >= 0) {
    // Every sum the block can stand for: a line whose part in it is not plain may count or not.
    let runs = new Set([cents(priced[begin]!.amount)!]);
    const nextRuns = (values: Iterable<number>) => { runs = new Set([...values].slice(0, 128)); };
    verdict = "ok";
    // A table of rates ("21%  500,00  105,00") says the tax again, or it is the tax: never one row of it and not another.
    const block = priced.slice(begin + 1, end), taxed = block.some((r) => r.kind === "tax" && !isRateRow(r)), known = new Set(priced.slice(begin, end).filter((r) => r.kind !== null && !isRateRow(r)).map((r) => r.amount));
    let only = false;
    for (const r of block) {
      if (isRateRow(r)) { if (!taxed) nextRuns([...runs].map((x) => x + cents(r.amounts.at(-1)!.amount)!)); continue; }
      if (r.kind === null && !/\p{L}{2}/u.test(r.w) && r.amounts.every((a) => known.has(a.amount))) continue;
      const v = cents(r.amount)!, off = OFF.test(r.w) || minus(r.l, r.amounts.at(-1)!), taken = only;
      only = off && r.amounts.length === 1 && (only || r === block[0]);
      if (r.kind === "total") { if (![...runs].some((x) => near(x, v, 2))) { return { verdict: "wrong", sum: [...runs][0]!, ...(rate ? { rate } : {}) }; } nextRuns([v]); continue; }
      // A second subtotal after nothing but a discount is what is left, or it is wrong.
      if (r.kind === "subtotal" && taken && ![...runs].some((x) => near(x, v, 2))) return { verdict: "wrong", sum: [...runs][0]!, ...(rate ? { rate } : {}) };
      if (r.kind === "subtotal") { nextRuns([...runs].some((x) => near(x, v, 2)) ? [v] : [...runs, v]); continue; }
      const step = [...runs].map((x) => x + (off ? -v : v));
      // VAT that is in the price already, a table of rates beside the block ("21%  99,00  20,79"), a sentence with an amount in it.
      const loose = !/\p{L}{2}/u.test(r.w) || INCLUDED.test(r.w) || (r.amounts.length > 1 && r.kind !== "tax") || r.w.trim().split(/\s+/).length > 9;
      if (!loose && r.kind === null && [...runs].some((x) => near(x, v, 2))) { nextRuns([v, ...step]); continue; }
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
  // The rows right above the subtotal, each its own sum, with nothing unread between them.
  const top = rows.indexOf(priced[Math.max(0, begin)]!); let first = top;
  while (begin >= 0 && first > 0 && (itself(rows[first - 1]!) || plainItem(rows[first - 1]!) || !rows[first - 1]!.w.trim())) first--;
  const block = rows.slice(first, top).filter((r) => r.amounts.length), whole = block.reduce((a, r) => a + cents(r.amounts.at(-1)!.amount)!, 0);
  // A row that is the sum of those above it is a subtotal under a name we do not know.
  const summed = block.some((r, i) => i > 1 && near(cents(r.amounts.at(-1)!.amount)!, block.slice(0, i).reduce((n, x) => n + cents(x.amounts.at(-1)!.amount)!, 0), 2));
  if (verdict !== "wrong" && !summed && block.length > 1 && !rows.slice(0, first).some((r) => r.amounts.length) && !near(whole, sub ?? cents(priced[begin]!.amount)!, 2)) return { verdict, sum, lines: { lines: whole, sure: true }, rated, ...(rate ? { rate } : {}) };
  return { verdict, sum, rated, ...(parts && !parts.agree && verdict !== "wrong" && sure ? { lines: { lines: parts.lines } } : {}), ...(rate ? { rate } : {}) };
}

/** VAT per rate against its own base, where the paper gives the bases: a table of rates, or a rate on every line. Trusted only when the bases together are the subtotal. */
function byRate(rows: readonly { w: string; l: string; line: number; amounts: Found[]; kind: string | null; amount: string }[], sub: number | null): { wrong: Sums["rate"] | null; /** The table was right, a tax line beside it could not be judged. */ open?: boolean } | null {
  if (sub === null) return null;
  const rateIn = (l: string) => { const m = [...l.matchAll(RATE)]; return m.length === 1 ? Number(m[0]![1]!.replace(",", ".")) : null; };
  const said = rows.filter((r) => r.kind === "tax" && r.amounts.length === 1).map((r) => ({ line: r.line, rate: rateIn(r.l), tax: cents(r.amount)! })).filter((x): x is { line: number; rate: number; tax: number } => x.rate !== null);
  const wrongOf = (rate: number, base: number, tax: number, line: number, by: number) => { const expected = Math.round((base * rate) / 100); return near(expected, tax, by) ? null : { line, rate: String(rate).replace(".", ","), base, expected, tax }; };
  const top = rows.findIndex((r) => r.kind !== null && r.amounts.length);
  const table = rows.slice(top + 1).filter((r) => !/\p{L}{4}/u.test(r.w) && (r.amounts.length === 2 || r.amounts.length === 3)).map((r) => ({ line: r.line, rate: rateIn(r.l), base: cents(r.amounts[0]!.amount)!, tax: cents(r.amounts[1]!.amount)!, rest: r.amounts.slice(1).map((a) => cents(a.amount)!) })).filter((x): x is { line: number; rate: number; base: number; tax: number; rest: number[] } => x.rate !== null && x.rate < 30);
  // Shipping or a discount under the subtotal carries VAT of its own: then the lines are not the whole base.
  const after = rows.slice(top + 1, Math.max(0, rows.findLastIndex((r) => r.kind === "total"))).some((r) => r.amounts.length && r.kind === null && !table.some((t) => t.line === r.line && t.base === cents(r.amounts[0]!.amount)));
  // The rows whose bases make the subtotal, from the last one up. Only under the item lines, which can look the same.
  for (let from = table.length - 1; from >= 0; from--) {
    const part = table.slice(from);
    if (!near(part.reduce((a, x) => a + x.base, 0), sub, 2) || new Set(part.map((x) => x.rate)).size !== part.length) continue;
    // Beside the base stands the tax, or the amount with the tax in it.
    const wrong = part.filter((x) => { const e = Math.round((x.base * x.rate) / 100); return !x.rest.some((v) => near(v, e, 5) || near(v, x.base + e, 5)); }).map((x) => wrongOf(x.rate, x.base, x.tax, x.line, 5)).find(Boolean) ?? said.map((t) => { const x = part.find((y) => y.rate === t.rate); return x ? wrongOf(x.rate, x.base, t.tax, t.line, 5) : null; }).find(Boolean) ?? null;
    if (wrong) return { wrong };
    // A tax line that names no rate: the tax of the whole table, or of one row of it. With costs under the subtotal it holds their tax too: not judged.
    const taxes = part.map((x) => Math.round((x.base * x.rate) / 100)), whole = taxes.reduce((a, b) => a + b, 0), bare = rows.filter((r) => r.kind === "tax" && r.amounts.length === 1 && rateIn(r.l) === null);
    const off = bare.find((r) => ![whole, ...(bare.length > 1 ? taxes : [])].some((t) => near(t, cents(r.amount)!, 5)));
    if (off && after) return { wrong: null, open: true };
    return { wrong: off ? { line: off.line, rate: part.length === 1 ? String(part[0]!.rate).replace(".", ",") : "", base: sub, expected: whole, tax: cents(off.amount)! } : null };
  }
  const items = rows.slice(0, Math.max(0, top)).filter((r) => r.amounts.length).map((r) => ({ rate: rateIn(r.l), v: cents(r.amounts.at(-1)!.amount)! }));
  if (!after && said.length && new Set(said.map((t) => t.rate)).size === said.length && items.length && items.every((x) => x.rate !== null) && near(items.reduce((a, x) => a + x.v, 0), sub, 2)) {
    // Rounded line by line, the tax can be a cent off for each.
    return { wrong: said.filter((t) => items.some((x) => x.rate === t.rate)).map((t) => wrongOf(t.rate, items.reduce((a, x) => a + (x.rate === t.rate ? x.v : 0), 0), t.tax, t.line, 5 + items.length)).find(Boolean) ?? null };
  }
  return null;
}

/** Part of the invoice carries no VAT, and the paper says so: then one rate is not of the whole subtotal. */
const FREE = /(?<![\d.,])0\s?%|(?:geen|zonder|without|no|ohne|sans|sin|senza|bez)\s+(?:btw|vat|mwst|ust|tva|iva)(?!\p{L})|(?<!\p{L})(?:vrijgesteld|btw-?vrij|(?:vat )?exempt|zero.rated|steuerfrei|exon[ée]r|exent[oa]|esente|zwolnion)/iu;
/** The first VAT line that is not its rate of anything it could be of: its own base, the subtotal, what stands before it, or the total it is in. */
function rateOf(rows: readonly { w: string; l: string; line: number; amounts: Found[]; kind: string | null; amount: string }[], sub: number | null, total: number, /** The bases were found: only a line that names its own is still asked. */ based: boolean): Sums["rate"] | null {
  const taxes = rows.filter((r) => r.kind === "tax");
  for (const r of taxes) {
    const rates = [...r.l.matchAll(RATE)].map((m) => Number(m[1]!.replace(",", "."))), tax = cents(r.amount);
    if (rates.length !== 1 || tax === null) continue;
    const rate = rates[0]!, own = r.amounts.slice(0, -1).map((a) => cents(a.amount)!);
    if (!own.length && (based || taxes.length > 1 || sub === null)) continue;
    let run = sub ?? 0;
    const bases = own.length ? own : [sub!, ...rows.filter((x) => x.line < r.line && x.kind === null && x.amounts.length && rows.some((s) => s.kind === "subtotal" && s.line < x.line)).map((x) => (run += (OFF.test(x.w) || minus(x.l, x.amounts.at(-1)!) ? -1 : 1) * cents(x.amount)!)), ...rows.filter((x) => x.kind === "subtotal").map((x) => cents(x.amount)!)];
    const of = (b: number) => Math.round((b * rate) / 100);
    if (bases.some((b) => near(of(b), tax, 5)) || near(Math.round((total * rate) / (100 + rate)), tax, 5) || near(Math.round((total * rate) / 100), tax, 5) || (!own.length && tax < of(bases[0]!) && rows.some((x) => FREE.test(x.w)))) continue;
    return { line: r.line, rate: String(rate).replace(".", ","), base: bases[0]!, expected: of(bases[0]!), tax };
  }
  return null;
}
