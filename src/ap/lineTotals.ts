// What an invoice's printed lines add up to, against the total it asks to be paid (red team, 19 Nov: one line item of
// EUR 1,850.00 under a total of EUR 8,150.00 was read by its total and sent to the CFO with nothing flagged). Read by
// plain code from the document's text: the lines with an amount between its header and its totals block, then the
// totals block down to the total line (its subtotal, VAT, shipping and discount lines). src/ap/checkerCore.ts holds
// the invoice for a person (totals_mismatch) when they do not add up within a cent. Whatever code cannot read
// reliably, it leaves alone (no answer, no finding): an amount without two decimals, a quantity with one price, a
// deposit, another currency, an invoice that says it continues elsewhere, an unpriced line where the lines come short.
// No Node modules: the Worker bundles it.

import { repeatsTotal } from "./headingRows.js";
import { TOTALS } from "./period.js";
import { amountsOn, bareOn, labelled, LOOSE_MONEY, negative, otherCurrency, readingsOf, whole, type Found } from "./reading.js";

/** Cents: the lines, what the totals block adds to them, and the total; and whether the two agree. */
export interface LineTotals {
  /** The item lines' amounts added up (a discount line subtracted). */
  lines: number;
  /** The lines plus the VAT, shipping and discount lines the totals block prints before the total. */
  withTotals: number;
  total: number;
  /** Whether the lines agree with the total within a cent: alone, with the totals block's lines, or with its subtotal. */
  agree: boolean;
}

/** The most two printed sums may differ by and still agree: a cent, for rounding. */
export const LINE_TOLERANCE_CENTS = 1;

export const foldLine = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** A line under a label ("Bill to: …", "Due date: …"): the header, not a line item. */
const LABEL = /^[^:]{1,40}:\s/;
const TAX_WORD = /^(?:vat|btw|mwst|ust|tva|iva|tax|sales tax|umsatzsteuer|incl\.?\s+(?:vat|btw|mwst|ust|tax))\b/;
/** An invoice that says it prints only part of its lines. */
const PARTIAL = /\b(carried forward|brought forward|ubertrag|uebertrag|continued|continues|page \d+ of \d+|seite \d+ von \d+|pagina \d+ van \d+|see (?:the )?attached|attached specification|specification attached|siehe anlage|zie bijlage|voir annexe|further items|more items|other items|weitere positionen|overige posten|and \d+ more)\b/;
/** Money already paid or set off: what is due is not the lines. */
const SET_OFF = /\b(deposit|down payment|advance payment|prepaid|already paid|paid on account|payment received|anzahlung|abschlag\w*|bereits (?:bezahlt|gezahlt)|aanbetaling|vooruitbetaald|reeds betaald|acompte|anticipo|deja paye|gutschrift|credit note|creditnota|avoir)\b/;
/**
 * The same, and in the words of the countries that group digits by a space, or as "less" something: such a line's amount
 * is taken off what the bill comes to (reading.ts takenOff). Wider than SET_OFF, which leaves a bill's lines unread:
 * this one only takes proof away.
 */
export const TAKEN_OFF = new RegExp(`${SET_OFF.source}|(?<!\\bbe )\\bpaid\\b|\\b(?:less\\b|minus\\b|credit applied|betaald\\b|bezahlt\\b|gezahlt\\b|payee?s?\\b|reglee?s?\\b|betald\\b|betalt\\b|op[\u0142l]acon|uhrazen|zaplacen|voorschot|vorauszahlung|akonto|a[ -]?conto|acconto|arrhes|deja verse|previously received|payments received|zaliczk|przedp[\u0142l]at|zap[\u0142l]acono|wp[\u0142l]acono|zaloh|forskott|handpenning|forudbetal|forskudd|[ai]n[nd]?betalt|ennakko)`);
/** Money paid before, said by a noun: it takes something off also where the line names no amount ("Your deposit has been taken off"). */
export const DEPOSIT = /\b(?:deposit|down payment|advance payment|prepaid|prepayment|paid on account|payments? received|anzahlung|abschlag|vorauszahlung|aanbetaling|vooruitbeta|voorschot|acompte|arrhes|anticipo|acconto|akonto|a conto|zaliczk|przedp[\u0142l]at|zaloh|forskott|handpenning|forudbetal|forskudd|ennakko)/;
const DISCOUNT = /\b(discount|rebate|korting|rabatt|nachlass|skonto|remise|descuento|sconto|reduction)\b/;
/** A price per unit: the line's one amount may be the price of one, not of all. */
const PER_UNIT = /\d\s*[x×*]\s+(?:[a-z]{3}\s*|[€$£]\s*)?\d|\d\s+[x×*]\s*(?:[a-z]{3}\s*|[€$£]\s*)?\d|@|\b(?:per|je|pro|par|a|à)\s+(?:pc|pcs|piece|unit|stk|stuck|stuk|st|m|kg|h|hr|hour|uur|stunde|month|monat|maand)\b|\/\s*(?:pc|pcs|unit|stk|stuk|st|m|kg|h|hr|month)\b/i;
/** A column heading: words only ("Description  Amount", "Pos Article Qty Unit price Net"). */
const HEADING = /^(?:pos\.?|no\.?|nr\.?|#|item|items|article|artikel|description|beschreibung|omschrijving|leistung|bezeichnung|designation|descripcion|descrizione|qty|quantity|menge|anzahl|aantal|unit|units|price|preis|einzelpreis|prijs|amount|betrag|bedrag|montant|importe|importo|net|netto|total|gesamt|totaal|vat|btw|mwst|tax|eur|usd|gbp|[\s/()])+$/;

const cents = (amount: string) => {
  const [whole, rest] = amount.split(".");
  return Number(whole) * 100 + Number(rest);
};

/** One printed line: each amount it can be (reading.ts Found.others), a discount or a credit below zero; the likely one first. */
type Row = number[];
/** What code could read of an invoice's lines: the items, then the totals block down to the line asked for. */
interface Rows { items: Row[]; extras: Row[]; tax: Row[]; subtotals: Row[]; unpriced: boolean }

/**
 * The lines above the one `at` accepts, or null when code cannot read them reliably, or no line is it. `proof`: the lines
 * are to prove an amount (linesSay): money without two decimals leaves them unread wherever it stands, and a line after
 * them that is no VAT and no subtotal counts both ways, added or taken off.
 */
function rowsAbove(ls: string[], at: (l: string) => boolean, currency: string, own: readonly string[], proof = false): Rows | null {
  const blockAt = ls.findIndex((l) => labelled(l) !== null || TOTALS.test(foldLine(l)));
  if (blockAt < 0) return null;
  // The lines: after the header (its last labelled line before the first amount: "Bill to: …", "Due date: …"), up to
  // the totals block.
  const before = ls.slice(0, blockAt);
  const firstAmount = before.findIndex((l) => amountsOn(l).length > 0);
  if (firstAmount < 0) return null;
  let start = 0;
  for (let i = 0; i < firstAmount; i++) if (LABEL.test(before[i]!)) start = i + 1;
  const row = (a: Found, minus: boolean): Row => [a.amount, ...whole(a, own).others].map((x) => (minus ? -cents(x) : cents(x)));

  const either = (r: Row): Row => (proof ? [...r, ...r.map((x) => -x)] : r);
  const unread = (l: string, amounts: readonly Found[]) => proof && bareOn(l).some((b) => b.cents.some(Boolean) && (b.marked || !amounts.length));
  const out: Rows = { items: [], extras: [], tax: [], subtotals: [], unpriced: false };
  for (const l of before.slice(start)) {
    const f = foldLine(l);
    const amounts = amountsOn(l);
    if (unread(l, amounts)) return null;
    if (!amounts.length) {
      if (!/\p{L}/u.test(l) || HEADING.test(f)) continue; // a rule ("-----") or a column heading
      if (LOOSE_MONEY.test(l)) return null; // an amount code cannot read
      // A description run on from or onto a priced line ("(annual prepayment)", "Data licence, November 2026:"), or a
      // line that may be an item printed without its price.
      if (!/^\(|[:,]$/.test(l) && !LABEL.test(l)) out.unpriced = true;
      continue;
    }
    if (amounts.some((a) => a.split) || SET_OFF.test(f) || (currency && otherCurrency(l, currency))) return null;
    const last = amounts.at(-1)!;
    // Several amounts (a quantity's price and the line's): the line's is the last and the largest, the others at the least
    // they can be ("2 725,00 1 450,00" is two at 725.00); else not known.
    const values = amounts.map((a) => Math.min(...whole(a, own).others.map(cents), cents(a.amount)));
    if (values.length > 1 && cents(last.amount) < Math.max(...values)) return null;
    if (values.length === 1 && PER_UNIT.test(l)) return null;
    out.items.push(row(last, negative(l, last) || DISCOUNT.test(f)));
  }
  for (const l of ls.slice(blockAt)) {
    if (at(l)) return out;
    const f = foldLine(l);
    const amounts = amountsOn(l);
    if (unread(l, amounts)) return null;
    if (!amounts.length) {
      if (/\p{L}/u.test(l) && !LABEL.test(l) && LOOSE_MONEY.test(l)) return null;
      continue;
    }
    if (amounts.some((a) => a.split) || SET_OFF.test(f) || (currency && otherCurrency(l, currency))) return null;
    const last = amounts.at(-1)!;
    const kind = labelled(l)?.kind ?? null;
    if (kind === "tax" || TAX_WORD.test(f)) out.tax.push(row(last, negative(l, last)));
    else if (kind !== null || TOTALS.test(f)) out.subtotals.push(row(last, false));
    else out.extras.push(either(row(last, negative(l, last) || DISCOUNT.test(f))));
  }
  return null;
}

/** The most sums tried where many lines can be read more than one way: past it, code cannot read the lines reliably. */
const MOST_SUMS = 4096;
/** Every sum the rows can come to, each read every way it can be; null when there are too many. */
function sumsOf(rows: readonly Row[], from: ReadonlySet<number> = new Set([0])): Set<number> | null {
  let out = new Set(from);
  for (const r of rows) {
    out = new Set([...out].flatMap((s) => r.map((x) => s + x)));
    if (out.size > MOST_SUMS) return null;
  }
  return out;
}
const near = (a: number, b: number) => Math.abs(a - b) <= LINE_TOLERANCE_CENTS;
/** Every amount the lines can come to: alone, with shipping and discounts, with the VAT, with both (`every`: no shipping or discount line left out); null when unread. */
function reach(r: Rows): { items: Set<number>; all: number[]; every: number[] } | null {
  const items = sumsOf(r.items), extra = items && sumsOf(r.extras, items), tax = items && sumsOf(r.tax, items), both = extra && sumsOf(r.tax, extra);
  return items && extra && tax && both ? { items, all: [...items, ...extra, ...tax, ...both], every: [...extra, ...both] } : null;
}

/**
 * Which of an amount's possible readings (reading.ts settled) the lines above it come to, each line read every way it
 * can be: none when code cannot read the lines, or when they come to it only with one of them left out, so nothing is
 * proven by them. `own`: what marks an amount as the invoice's (reading.ts ownMarks).
 */
export function linesSay(ls: string[], line: string, readings: readonly string[], own: readonly string[]): string[] {
  if (ls.some((l) => PARTIAL.test(foldLine(l)))) return [];
  const rows = rowsAbove(ls, (l) => l === line, "", own, true);
  const sums = rows && !rows.unpriced ? reach(rows) : null;
  if (!rows || !sums) return [];
  // Items that are sums taken off, in words code does not know ("Rain shell 1,450.00", "Set-off 1,000.00"): the lines
  // prove no reading where taking one of them, or the last ones, off and not adding them gives another.
  const n = rows.items.length, flip = (off: (j: number) => boolean) => {
    const from = sumsOf([...rows.items.map((r, j) => (off(j) ? r.map((x) => -x) : r)), ...rows.extras]);
    return from ? [...from, ...(sumsOf(rows.tax, from) ?? [])] : [];
  };
  const less = n < 2 ? [] : rows.items.flatMap((_, i) => [...flip((j) => j === i), ...(i > 0 && i < n - 1 ? flip((j) => j >= i) : [])]);
  const says = (of: number[]) => readings.filter((x) => of.some((s) => near(s, cents(x))));
  return says(sums.every).length ? says([...sums.all, ...less]) : [];
}

/**
 * The invoice's lines against its total, or null when there is nothing to compare or code cannot read the lines
 * reliably. `total` is the amount the reading says is due (two decimals), `currency` its currency ("" for any). A line
 * whose digits can be read more than one way agrees when one of its readings does: the total is not read from it.
 */
export function lineTotals(text: string, total: string, currency = ""): LineTotals | null {
  if (typeof text !== "string" || !/^\d+\.\d{2}$/.test(total ?? "") || PARTIAL.test(foldLine(text))) return null;
  const ls = text.split(/\r?\n/).map((l) => l.replace(/[\u00a0\u202f]/g, " ").trim()).filter(Boolean);
  // The sum to pay once more, under its heading beside the dates, is no line of the bill: left out only where the lines then add up. Else every line counts.
  const rest = ls.filter((l, i) => !(i && /\d[.,]\d{2}(?!\d)/.test(l) && repeatsTotal(ls[i - 1]!, l, cents(total)))), without = rest.length < ls.length ? against(rest, total, currency) : null;
  if (without?.agree || rest.length === ls.length) return without ?? against(ls, total, currency);
  // With the row counted as a line the sum may come out by that row alone: then it is no proof.
  const all = against(ls, total, currency);
  return all?.agree ? without : all;
}
function against(ls: string[], total: string, currency: string): LineTotals | null {
  const want = cents(total);
  const rows = rowsAbove(ls, (l) => { const x = labelled(l); return x?.kind === "total" && readingsOf(x.amounts.at(-1)!).includes(total); }, currency, [currency]);
  if (!rows) return null;
  const sums = reach(rows);
  if (!sums) return null;
  const add = (xs: Row[]) => xs.reduce((n, x) => n + x[0]!, 0);
  const lines = add(rows.items);
  const agree = sums.all.some((s) => near(s, want)) || rows.subtotals.some((r) => r.some((x) => [...sums.items].some((s) => near(s, x))));
  // An unpriced line where the lines come short: perhaps an item printed without its price; code says nothing.
  if (!agree && rows.unpriced && lines < want) return null;
  return { lines, withTotals: lines + add(rows.extras) + add(rows.tax), total: want, agree };
}
