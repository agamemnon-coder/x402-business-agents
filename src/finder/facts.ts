// The Finder, part 1: what one invoice prints that a later comparison needs (docs/finder.md). Read by plain code from the
// document's own text: its lines with quantity and price, the months it bills for, a discount for early payment, a
// renewal or notice day, a credit it promises or takes off, and whether it calls itself the last one. The text is the
// supplier's: it is data here, never an instruction, and what does not read stays out (no guess, no finding). It never
// reads a bank account. Pure: no database, no model, no clock.

import { createHash } from "node:crypto";
import { ACCOUNTS, hideAccounts, type Place } from "../lib/personalData.js";
import { creditNumbers } from "../ap/creditNo.js";
import { TOTALS } from "../ap/period.js";
import { amountsOn, cleanText, decimalAmount, labelled, readDate } from "../ap/reading.js";
import { toCents } from "../lib/money.js";

export interface LineFact {
  /** The line's words as printed, without its amounts, for a person to read. */
  words: string;
  /** What is billed, folded: no amounts, quantity, dates, months or reference numbers. */
  key: string;
  /** The contract or order it names, folded; "": none. A car is part of the key: another one is another thing. */
  ref: string;
  /** The one job or delivery it bills (a work order, a packing slip), folded; "": none. Billed again, it is billed twice. */
  job: string;
  /** In thousandths (12.5 hours is 12500); null: none printed. */
  qty: number | null;
  /** The price of one, in cents; null: not printed, or it does not multiply out to the line's amount. */
  unit: number | null;
  /** The line's amount in cents; negative for money taken off. */
  cents: number;
  /** The months it says it bills for, YYYY-MM. */
  months: string[];
  /** The days it names (a delivery, a job; the first and last of a stretch), YYYY-MM-DD. */
  days: string[];
  /** It says it is a subscription, rent, lease, licence or the like. */
  fixed: boolean;
}
export interface Facts {
  v: number;
  /** What the document calls itself by its own heading or number: a credit note, an invoice, another paper (a quote, a delivery note), or nothing known (""). */
  self: "credit_note" | "invoice" | "other" | "";
  /** Its heading has an invoice's name and no other paper's before it: enough for one the inbox could not name. */
  bill: boolean;
  /** The first name on the paper: its letterhead, for when the reading took the customer for the supplier. */
  head: string;
  /** The total and the amount without VAT, where the printed amounts prove each other; null: they do not. */
  sums: { total: number; subtotal: number } | null;
  /** The first and last day of the one stretch the whole invoice bills, "" when it prints none. */
  span: string;
  /** It prints no other currency, and its VAT is a euro country's: where no currency is printed at all, these are euros. */
  euro: boolean;
  /** The place, car, meter or project the invoice as a whole is for, and its contract, folded; "": not said. */
  place: string;
  /** The participant, employee or policy it is for, as a short hash (it may be a person's name, and is only ever compared): two invoices alike for two of them are no double bill. */
  who: string;
  contract: string;
  /** The jobs and deliveries it names above its lines (a packing slip), folded. */
  jobs: string[];
  lines: LineFact[];
  /** The months the invoice as a whole bills for. */
  months: string[];
  discount: { cents: number; by: string } | null;
  renewal: { on: string | null; notice: string | null; words: string } | null;
  /** A credit the invoice says will follow. */
  promised: { cents: number; words: string } | null;
  /** Credits it takes off: the amount, and the line's words (which may name the credit note). */
  deducted: { cents: number; words: string }[];
  /** It says it is the last invoice, or that the contract ended. */
  last: boolean;
  /** It mentions an indexation or a new price. */
  indexed: boolean;
}

/** Raised when what is read changes, so stored facts of before are read again. */
export const FACTS_VERSION = 2;

const DAY = 86_400_000;
const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** The same day n months on; a month's last day where that day does not exist. */
export function addMonths(d: string, n: number): string {
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  const end = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(day, end))).toISOString().slice(0, 10);
}

// ---- Months and days ----------------------------------------------------------------------------------------------------

const MONTH_NAMES: readonly string[][] = [
  ["january", "januari", "januar", "jan"], ["february", "februari", "februar", "feb"], ["march", "maart", "marz", "maerz", "mrt", "mar"], ["april", "apr"],
  ["may", "mei", "mai"], ["june", "juni", "jun"], ["july", "juli", "jul"], ["august", "augustus", "aug"], ["september", "sept", "sep"],
  ["october", "oktober", "okt", "oct"], ["november", "nov"], ["december", "dezember", "dec", "dez"],
];
const MONTH_OF = new Map(MONTH_NAMES.flatMap((names, i) => names.map((n) => [n, i + 1] as const)));
const MON = `(?:${[...MONTH_OF.keys()].sort((a, b) => b.length - a.length).join("|")})`;
const YEAR = "20\\d\\d";
const DATE = `(?:${YEAR}-\\d{1,2}-\\d{1,2}|\\d{1,2}[./-]\\d{1,2}[./-]${YEAR}|\\d{1,2}\\.?\\s+${MON}\\.?\\s+${YEAR}|${MON}\\s+\\d{1,2},?\\s+${YEAR})`;
const TO = "(?:\\s*(?:-|–|—|t/m|tm|tot en met|tot|bis|until|through|to|and|en|und|&|\\+|/)\\s*)";
const pad = (n: number) => String(n).padStart(2, "0");
const ym = (y: number, m: number) => `${y}-${pad(m)}`;
const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort();
/** The most months and days one line or one invoice is taken to be about: three years, two months. More says nothing. */
export const MONTHS_CAP = 36, DAYS_CAP = 62;
/** The most characters of reference numbers one line keeps, and the most amounts one invoice takes off. */
export const REF_CAP = 160, DEDUCTED_CAP = 40;
const few = (xs: Iterable<string>, cap: number) => { const all = sorted(xs); return all.length > cap ? [] : all; };
/** What is kept of a text: without account numbers, also one that ran over two lines. */
const kept = (s: string, max: number) => cleanText(withoutAccounts(s), max);
const monthsBetween = (a: string, b: string): string[] => {
  const out: string[] = [];
  let [y, m] = a.split("-").map(Number) as [number, number];
  for (let i = 0; i < 24 && ym(y, m) <= b.slice(0, 7); i++) { out.push(ym(y, m)); if (++m > 12) { m = 1; y++; } }
  return out;
};

/** The months some words cover: a range of dates, "november en december 2026", "Q1 2026", "3e kwartaal 2026", "2026-03", "maart 2026". */
export function monthsCovered(words: string): string[] {
  let l = spelled(` ${fold(words)} `);
  const out: string[] = [];
  const take = (re: RegExp, f: (m: RegExpMatchArray) => string[]) => { for (const m of [...l.matchAll(re)]) out.push(...f(m)); l = l.replace(re, " ; "); };
  take(new RegExp(`(${DATE})${TO}(${DATE})`, "g"), (m) => { const a = readDate(m[1]!), b = readDate(m[2]!); return a && b && a <= b ? monthsBetween(a, b) : []; });
  take(new RegExp(DATE, "g"), () => []);
  take(new RegExp(`\\b(${MON})\\.?\\s*(${YEAR})?${TO}(${MON})\\.?\\s+(${YEAR})\\b`, "g"), (m) => monthsBetween(ym(Number(m[2] ?? m[4]), MONTH_OF.get(m[1]!)!), ym(Number(m[4]), MONTH_OF.get(m[3]!)!)));
  take(new RegExp(`\\b(?:q|kw)\\s?([1-4])[\\s/-]*(${YEAR})\\b`, "g"), (m) => { const q = Number(m[1]) * 3; return [ym(Number(m[2]), q - 2), ym(Number(m[2]), q - 1), ym(Number(m[2]), q)]; });
  take(new RegExp(`\\b([1-4])\\s?(?:e|de|ste|st|nd|rd|th|\\.)?\\s*(?:kwartaal|quarter|quartal)\\s+(${YEAR})\\b`, "g"), (m) => { const q = Number(m[1]) * 3; return [ym(Number(m[2]), q - 2), ym(Number(m[2]), q - 1), ym(Number(m[2]), q)]; });
  take(new RegExp(`\\b(${MON})\\.?\\s+(${YEAR})\\b`, "g"), (m) => [ym(Number(m[2]), MONTH_OF.get(m[1]!)!)]);
  take(new RegExp(`\\b(${MON})\\.?(?:-|\\s*['\u2019])(\\d\\d)\\b(?![-.,]?\\d)`, "g"), (m) => [ym(2000 + Number(m[2]), MONTH_OF.get(m[1]!)!)]);
  take(new RegExp(`\\b(${YEAR})[-/](0[1-9]|1[0-2])\\b(?![-/]\\d)`, "g"), (m) => [`${m[1]}-${m[2]}`]);
  take(new RegExp(`\\b(0[1-9]|1[0-2])[-/](${YEAR})\\b`, "g"), (m) => [`${m[2]}-${m[1]}`]);
  return sorted(out);
}
/** "14 t/m 18 september 2026" and "14-09 t/m 18-09-2026" with the first day written out. */
const spelled = (l: string) => l.replace(new RegExp(`\\b(\\d{1,2})(${TO})(\\d{1,2}\\.?\\s+(${MON})\\.?\\s+(${YEAR}))`, "g"), "$1 $4 $5$2$3").replace(new RegExp(`\\b(\\d{1,2})[./-](\\d{1,2})\\.?(${TO})(\\d{1,2}[./-]\\d{1,2}[./-](${YEAR}))`, "g"), "$1-$2-$5$3$4")
  .replace(new RegExp(`\\b(\\d{1,2}\\s+${MON})(${TO})(\\d{1,2}\\s+${MON}\\s+(${YEAR}))`, "g"), "$1 $4$2$3");
const daysOn = (words: string): string[] => sorted([...spelled(fold(words)).matchAll(new RegExp(DATE, "g"))].map((m) => readDate(m[0])).filter(Boolean));

// ---- Lines --------------------------------------------------------------------------------------------------------------

const FIXED = /\b(abonnement\w*|subscription|abo|licenti?e\w*|licen[cs]e\w*|lizenz\w*|huur\w*|rent|miete|lease\w*|leasing|hosting|onderhoudscontract|service ?contract|contract|per maand|maandelijks\w*|monthly|monatlich\w*|per month|premie|vaste? \w+|seats?|gebruikers?|users?)\b/;
const NUMBER = "\\b\\.?\\s*(?:no\\.?|nr\\.?|nummer|number|#)?\\s*[:#]?\\s*([a-z]{0,6}[-./]?\\d[\\w./-]*)";
const REF = new RegExp(`\\b(contract(?:nummer|nr)?|order(?:nummer|nr)?|opdracht(?:nummer)?|klantnr|auftrag|reference|referentie|ref|po)${NUMBER}`, "g");
const JOB = new RegExp(`\\b(orderbon|urenbrief|urenstaat|time ?sheet|werkbon(?:nummer)?|werkorder|bon(?:nummer|nr)?|pakbon(?:nummer)?|zending(?:nummer)?|vracht(?:brief)?|ticket|job|shipment|lieferschein|lieferung|delivery note|packing slip|work order)${NUMBER}`, "g");
const PLATE = /\b(?=[a-z0-9-]*\d)(?=[a-z0-9-]*[a-z])[a-z0-9]{1,3}-[a-z0-9]{2,3}-[a-z0-9]{1,2}\b/g;
const STOP = new Set(("de het een van voor per en of in op te aan met bij der die das und fur fuer the a an for of and to x a st stk stuk stuks pcs pc piece pieces maand maanden maandelijks maandelijkse month months monthly monat jaar jaarlijks year yearly annual kwartaal quarter quartal periode period zeitraum week weken kw q uur uren hour hours hrs std stunden dag dagen days mnd kwh ltr eur euro usd gbp excl incl exclusief inclusief btw vat mwst nr no nummer number "
  + "indexering indexatie geindexeerd geindexeerde index indexation indexed nieuw nieuwe tarief tarieven prijs prijsaanpassing prijswijziging prijsverhoging verhoogd aangepast new price rate increase neuer preis ab vanaf per m t/m tm tot bis until aantal prijs bedrag qty amount").split(" "));
const HEADER = /^(?:pos|nr|omschrijving|beschrijving|artikel|aantal|description|qty|quantity|menge|bezeichnung|prijs|bedrag|datum|eenheid|item)\b(?!.*\d[.,]\d{2}(?!\d))/;
const SET_OFF = /\b(credit\w*|verrekening|verrekend|verrekenen|gutschrift|in mindering|mindering|teruggave|restitutie|refund|terugbetaling|gutgeschrieben)\b/;

/** An amount's sign on its line: a minus or "CR" beside it, or brackets round it. */
function negative(line: string, start: number, end: number): boolean {
  const before = line.slice(0, start), after = line.slice(end);
  return /(?:^|\s|€|EUR)[-−–]\s*(?:[€$£]|EUR)?\s*$/u.test(before) || /^\s?-(?:\s|$)/.test(after) || /^\s*CR\b/.test(after) || (/\(\s*(?:[€$£]|EUR)?\s*$/u.test(before) && /^\s*\)/.test(after));
}

/** What a line bills, folded to what stays the same from one invoice to the next, and the reference it names. */
export function keyOf(words: string): { key: string; ref: string; job: string } {
  let l = spelled(` ${fold(words.slice(0, LINE_CAP)).replace(/[€$£]/g, " ")} `);
  const refs: string[] = [], jobs: string[] = [];
  l = l.replace(JOB, (_m, _w: string, no: string) => { jobs.push(no); return " "; });
  l = l.replace(REF, (_m, _w: string, no: string) => { refs.push(no); return " "; });
  const plates: string[] = [];
  l = l.replace(PLATE, (m) => { plates.push(m); return " "; });
  l = l.replace(new RegExp(DATE, "g"), " ").replace(/\b\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?\b/g, " ").replace(new RegExp(`\\b${MON}\\b\\.?`, "g"), " ").replace(new RegExp(`\\b${YEAR}(?:[-/]\\d{1,2})?\\b`, "g"), " ").replace(/\b\d+(?:[.,]\d+)?\s?%/g, " ");
  l = l.replace(/\b(?:week|wk|kw|q)\s?\d{1,2}\b/g, " ").replace(/\b[1-4]\s?(?:e|de|ste)?\s*kwartaal\b/g, " ").replace(/\b(?:kwartaal|quarter|quartal)\s*[1-4]\b/g, " ");
  const tokens = l.split(/[^\p{L}\p{N}/.+-]+/u).map((t) => t.replace(/^[-./+]+|[-./+]+$/g, "")).filter((t) => t && !STOP.has(t));
  const key: string[] = [];
  // A long number first on the line is an article's; one further on may be anything and changes: it is left out, and is no evidence.
  for (const [i, t] of tokens.entries()) if (i === 0 || (!/^\d{5,}$/.test(t) && !/^[a-z]{1,4}[-./]?\d{4,}[\w/-]*$/.test(t))) key.push(t);
  return { key: [...key, ...plates].join(" ").slice(0, 160), ref: sorted(refs).join(" ").slice(0, 80), job: sorted(jobs).join(" ").slice(0, 80) };
}

/** A line's words for a sentence: without the month or the days it was for, or an article number before them. */
export function thingOf(words: string): string {
  const when = new RegExp(`(?:\\b(?:periode|period|maand|month)\\s*:?\\s*)?(?:${DATE}(?:${TO}${DATE})?|\\b${MON}\\b\\.?(?:\\s+${YEAR}|\\s*['\u2019]\\d\\d)|\\bq[1-4]\\s+${YEAR}\\b)`, "gi");
  const plain = words.replace(when, " ").replace(/^\d{4,}\s+(?=\p{L})/u, "").replace(/\(\s*\)/g, " ").replace(/\s+/g, " ").replace(/\s+([,;:.])/g, "$1").replace(/[\s,;:.(|=–—-]+$/u, "").trim();
  return /\p{L}{2}/u.test(plain) ? plain : words;
}

/** The most a reader takes from one document, one line and one line's numbers: a sender decides none of the work. */
export const TEXT_CAP = 200_000, LINES_CAP = 1000, LINE_CAP = 400, NUMBERS_CAP = 16;

const LABELLED_ACCOUNT = /\b(?:iban|bic|swift|rek(?:ening)?\.?(?:\s?(?:nummer|nr|no))?|bank\p{L}*|account(?:\s?(?:number|no|nr))?|konto\p{L}*|acct|sort\s?code|routing(?:\s?number)?)\b[^\d\n]{0,24}(\d(?:[ .-]?\d){6,})/giu;
const WRITTEN = /\b[A-Z]{2}\d{2}(?:[A-Z0-9]{11,30}|(?:[ .-][A-Z0-9]{4}){2,7}(?:[ .-][A-Z0-9]{1,4})?)\b/gi;
const at = (t: string, re: RegExp): Place[] => [...t.matchAll(re)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
/** The text without what reaches or pays someone: bank accounts, mail addresses, links and phone numbers. Nothing the Finder keeps may carry them. */
export function withoutAccounts(printed: string): string {
  // First as a reader sees it: a number broken by letters nobody sees, or in other digits, is that number.
  const line = printed.replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\p{Zs}/gu, " ").replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  return hideAccounts(line, () => "\u2026", [ACCOUNTS, (t) => at(t, WRITTEN).filter((x) => (t.slice(x.start, x.end).match(/\d/g) ?? []).length >= 10),
    (t) => [...t.matchAll(LABELLED_ACCOUNT)].filter((m) => !/^(?:\d{1,2}[ .-]\d{1,2}[ .-]\d{4}|\d{4}-\d{2}-\d{2})/.test(m[1]!)).map((m) => ({ start: m.index + m[0].length - m[1]!.length, end: m.index + m[0].length })),
    /\b\d{2}\.\d{2}\.\d{2}\.\d{3}\b|(?<![\d.,])\d{9,}(?!\d|[.,]\d)/g, /[^\s@]{1,80}@[^\s@]{1,80}/g, /\b(?:https?:\/\/|www\.)\S+/gi,
    /(?<![\d.,])(?:\+\d|00\d)\d?(?:[ ()-]{0,3}\d){7,12}(?!\d|[.,]\d)/g, /\b(?:tel|telefoon|phone|mobiel|telefon)\b[^\d\n]{0,6}\d(?:[ ()-]{0,3}\d){7,12}/gi]);
}

interface Num { start: number; end: number; thousandths: number; cents: number | null }
/** The plain numbers on a line that may be a quantity or a price: never a percentage, a date or part of a word. */
function numbersOn(line: string): Num[] {
  const out: Num[] = [];
  const dates = [...fold(line).matchAll(new RegExp(DATE, "g"))].map((m) => [m.index, m.index + m[0].length] as const);
  for (const m of line.matchAll(/(?<![\p{L}\p{N}.,/-])\d+(?:[.,]\d+)*(?![\p{N}%])(?!\s?%)/gu)) {
    const start = m.index, end = start + m[0].length;
    if (dates.some(([a, b]) => start >= a && end <= b) || /^[-/]\d/.test(line.slice(end))) continue;
    const two = decimalAmount(m[0]);
    if (two) { const c = toCents(two); out.push({ start, end, thousandths: c * 10, cents: c }); continue; }
    const x = /^(\d+)(?:[.,](\d{1,4}))?$/.exec(m[0]);
    // "1.200" is twelve hundred bags or one and a fifth: what it multiplies to tells.
    if (/^\d{1,3}\.\d{3}$/.test(m[0])) out.push({ start, end, thousandths: Number(m[0].replace(".", "")) * 1000, cents: null });
    if (x) out.push({ start, end, thousandths: Math.round(Number(`${x[1]}.${x[2] ?? "0"}`) * 1000), cents: null });
  }
  return out;
}

/** One priced line, or null when it has no amount code can read. */
export function readLine(line: string): Omit<LineFact, "months" | "days"> | null {
  // Every number is tried with every other: a line with more than a bill ever prints is not read.
  if (line.length > LINE_CAP || (line.match(/\d[\d.,]*/g) ?? []).length > NUMBERS_CAP * 2) return null;
  const amounts = amountsOn(line);
  let last = amounts.at(-1);
  if (!last || last.split || amounts.length > NUMBERS_CAP) return null;
  // Columns in another order (the amount first, the price or the sum behind it): the amount is the one the others multiply to.
  const product = (t: { amount: string; start: number; end: number }, ns: Num[]) => { const c = toCents(t.amount); return ns.some((p) => p.cents && p.start !== t.start && ns.some((q) => q !== p && q.start !== t.start && q.thousandths > 0 && q.thousandths !== 1000 && !/^0\d/.test(line.slice(q.start, q.end)) && Math.abs(Math.round((q.thousandths * p.cents!) / 1000) - c) <= 1)); };
  const nums = numbersOn(line), first = amounts.length > 1 && !product(last, nums.filter((x) => x.start < last!.start)) ? amounts.find((a) => a !== last && !a.split && product(a, nums)) : undefined;
  if (first) last = first;
  const abs = toCents(last.amount), minus = negative(line, last.start, last.end);
  const before = first ? nums.filter((x) => x.start !== last!.start) : numbersOn(line.slice(0, last.start));
  let qty: number | null = null, unit: number | null = null, used: Num[] = [];
  // Quantity times price is the amount, within a cent: only then are the two known for what they are.
  outer: for (let i = before.length - 1; i >= 0; i--) {
    const p = before[i]!;
    if (p.cents === null || p.cents === 0) continue;
    // The quantity stands nearest the price, and is never written as "08".
    for (const q of [...before].sort((x, y) => Math.abs(x.start - p.start) - Math.abs(y.start - p.start))) {
      if (/^0\d/.test(line.slice(q.start, q.end)) || q === p || q.thousandths <= 0) continue;
      if (Math.abs(Math.round((q.thousandths * p.cents) / 1000) - abs) <= 1) { qty = q.thousandths; unit = p.cents; used = [p, q]; break outer; }
    }
  }
  if (unit === null && before.length) {
    const p = before.findLast((x) => x.cents === abs && abs > 0);
    if (p) { qty = 1000; unit = abs; used = [p]; }
  }
  let words = first ? line.slice(0, last.start) + " ".repeat(last.end - last.start) + line.slice(last.end) : line.slice(0, last.start);
  for (const u of [...used].sort((a, b) => b.start - a.start)) words = `${words.slice(0, u.start)} ${words.slice(u.end)}`;
  // Other two-decimal amounts on the line (a price per unit with a discount column) are no part of what is billed.
  for (const a of amountsOn(words).reverse()) words = `${words.slice(0, a.start)} ${words.slice(a.end)}`;
  words = words.replace(/\b\d{1,2}\s?%/g, " ").replace(/(?:EUR|€)/g, " ").replace(/\s[x×*@]\s/g, " ").replace(/[\s|:;.–—-]+$/u, "");
  words = words.replace(/\s(?:à|per)$/iu, "").replace(/^(?:st|stk|stuks?|pcs|mnd|maanden|dagen|uur|uren|hours?|x)\.?\s+(?=\p{L})/iu, "");
  words = words.replace(/\s(?:st|stk|stuks?|pcs|mnd|maanden|dagen|uur|uren|hours?|days|months|kwh|plt|ltr)\.?$/i, "");
  const shown = kept(words, 120), of = keyOf(shown), { ref, job } = of;
  // "Indexering 2026 (3,4%)" on a line of its own: money on top of another line.
  const key = !/\p{L}{2}/u.test(of.key) && INDEXED.test(fold(shown)) ? "indexering" : of.key;
  if (!/\p{L}{2}/u.test(key)) return null;
  return { words: shown, key, ref, job, qty, unit, cents: minus ? -abs : abs, fixed: FIXED.test(fold(line)) };
}

const OWN = /\b(factuurdatum|vervaldatum|vervaldag|invoice date|due date|date of invoice|rechnungsdatum|faellig|fallig|zahlbar|te betalen voor|datum|betaaltermijn|leverdatum)\b/;
const PERIOD_LABEL = /\b(\w*periode|period|tijdvak|zeitraum|leistungszeitraum|factuurperiode|billing period|service period|over de maand|maand|month|monat|kwartaal|quarter)\b/;
const HEADED = /^[^:]{1,40}:\s/;

const STACKED = /^(?:aantal|qty|quantity|menge|hoeveelheid)\s*:\s*(.+)$/i, PRICE = /^(?:prijs|stukprijs|tarief|unit price|price|rate|preis|einzelpreis)\s*:\s*(.+)$/i, AMOUNT = /^(?:bedrag|amount|betrag|regeltotaal|line total)\s*:\s*(.+)$/i;
/** Two lines that are one: never longer than a line may be, whatever a sender goes on printing. */
const joined = (a: string, b: string) => (a.length + b.length < LINE_CAP ? `${a} ${b}` : a);
/** A line printed as a block ("Koffie", "Aantal: 2", "Prijs: 4,00", "Bedrag: 8,00") as one line. */
function flat(all: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < all.length; i++) {
    const q = STACKED.exec(all[i]!), p = PRICE.exec(all[i + 1] ?? ""), a = AMOUNT.exec(all[i + 2] ?? "");
    if (q && p && a && out.length) { out.push(`${out.pop()!.replace(/:\s*$/, "")} ${q[1]} ${p[1]} ${a[1]}`); i += 2; }
    // A line cut off before its last amounts: they stand alone on the next.
    else if (!/\p{L}/u.test(all[i]!.replace(/EUR/g, "")) && amountsOn(all[i]!).length && out.length && /\p{L}/u.test(out.at(-1)!) && !TOTALS.test(fold(out.at(-1)!)) && !HEADED.test(out.at(-1)!)) out.push(joined(out.pop()!, all[i]!));
    else out.push(all[i]!);
  }
  return out;
}

/** A line that sums up: "Bedrag excl. btw 1.670,00", "605,00 totaal exclusief", "Goederenbedrag EUR 892,30". */
const SUMS = /^(?:€|euro?\b)?[\s\d.,€%-]*(?:euro? )?(?:waarvan |factuur|eind|goederen|netto|sub)?(?:assurantiebelasting|insurance (?:premium )?tax|versicherungs?steuer|som\b|samen\b|inclusief\b|exclusief\b|tota\w*|netto\w*|btw|vat|mwst|umsatzsteuer|excl\.? btw|incl\.? btw|bedrag (?:excl|incl)\w*|(?:goederen|eind|netto)bedrag|rechnungsbetrag|te betalen|due)\b/;
/** The largest total that an amount without VAT and its VAT (one or two rates) add up to, all three printed on lines that sum up. */
function provenSums(all: readonly string[]): Facts["sums"] {
  // An amount, its VAT at a rate that exists and the two together, all three printed: that is the invoice, whatever the words beside them.
  const any = [...new Set(all.flatMap((l) => amountsOn(l).map((a) => toCents(a.amount))))].slice(0, 300), printed = new Set(any), vat = (l: string) => /\b(?:assurantiebelasting|btw|vat|mwst|omzetbelasting|umsatzsteuer)\b/.test(fold(l));
  const taxed = new Set(all.flatMap((l, i) => (vat(l) || vat(all[i - 1] ?? "") ? amountsOn(l).map((a) => toCents(a.amount)) : [])));
  if (taxed.size) for (const c of any.sort((a, b) => b - a)) for (const r of [21, 9, 19]) {
    const near = Math.round((c * 100) / (100 + r)), a = [near, near - 1, near + 1].find((x) => x > 0 && printed.has(x) && taxed.has(c - x) && c > x && Math.abs(Math.round((x * r) / 100) - (c - x)) <= 1);
    if (a) return { total: c, subtotal: a };
  }
  const seen = all.filter((l) => vat(l) || SUMS.test(fold(l)) || TOTALS.test(fold(l))).flatMap((l) => amountsOn(l).map((a) => toCents(a.amount))).slice(0, 40), xs = [...new Set(seen)].sort((a, b) => b - a);
  for (const c of xs) for (const a of xs) {
    if (a >= c || a <= 0) continue;
    const vat = c - a;
    if (vat > a * 0.22 + 1) continue;
    if (xs.some((b) => Math.abs(b - vat) <= 1) || xs.some((b, i) => xs.slice(i + 1).some((d) => d > 0 && Math.abs(b + d - vat) <= 1))) return { total: c, subtotal: a };
  }
  // No amount without VAT printed, or only on a line: the VAT itself proves the total, to the cent, at a rate that exists.
  for (const c of xs) for (const v of xs) if (v > 0 && v < c && [21, 9, 19, 20, 7, 23].some((r) => Math.abs(Math.round(((c - v) * r) / 100) - v) <= 1)) return { total: c, subtotal: c - v };
  return null;
}

function linesOf(printed: readonly string[], totals: readonly number[], proven: Facts["sums"]): { lines: LineFact[]; months: string[]; span: string } {
  const all = flat(printed);
  // The proven total or VAT, or two of the three on one line: a sum, by whatever name.
  const provenOn = (l: string) => { if (!proven) return false; const on = new Set(amountsOn(l).map((a) => toCents(a.amount))), three = [proven.total, proven.total - proven.subtotal, proven.subtotal]; return on.has(three[0]!) || on.has(three[1]!) && !on.has(three[2]!) && on.size === 1 || three.filter((c) => on.has(c)).length >= 2; };
  const isTotal = (l: string) => { const k = labelled(l); return provenOn(l) || TOTALS.test(fold(l)) || SUMS.test(fold(l)) || (k !== null && k.kind !== null); };
  const sums = (l: string) => isTotal(l) && amountsOn(l).length > 0, parts: string[][] = [[]];
  // Most print the lines and then the totals; some the totals first, or the amount to pay above everything.
  for (const l of all) if (sums(l)) parts.push([]); else parts.at(-1)!.push(l);
  const adds = (lines: readonly LineFact[]) => { const sum = lines.reduce((n, l) => n + l.cents, 0); return lines.length > 0 && totals.some((t) => t > 0 && Math.abs(Math.abs(sum) - t) <= 2); };
  // What follows the lines that add up (a sum under a name of its own) is none of them.
  const upTo = (lines: LineFact[]) => { if (adds(lines)) return lines; for (let n = lines.length - 1; n > 0; n--) if (adds(lines.slice(0, n))) return lines.slice(0, n); return null; };
  const about = all.map((l) => SUBJECT.exec(l)?.[1] ?? "").find(Boolean) ?? "", read = parts.map((p) => bodyOf(p, about)), whole = read.map(upTo).find((x) => x !== null), some = parts.length > 1 ? (read[0]!.length ? read[0]! : read.at(-1)!) : [];
  const doc: string[] = [], spans: string[] = [];
  // The period in the header or anywhere under a label of its own, never the invoice's own dates.
  for (const l of all) { const f = fold(l); if (PERIOD_LABEL.test(f) && !(OWN.test(f) && !/periode|period|zeitraum/.test(f)) && !amountsOn(l).length && !/\b(opzeg|verleng|notice|renew|kundig)/.test(f)) { doc.push(...monthsCovered(l)); const d = daysOn(l); if (d.length === 2) spans.push(d.join("/")); } }
  // "Betreft: inzameling juli 2026" says the month where nothing else does.
  if (!doc.length) doc.push(...monthsCovered(about));
  // The lines add up to the invoice: read right. Otherwise only those whose quantity and price prove their amount.
  const slips = all.some((l) => SLIPS.test(fold(l)) && !amountsOn(l).length);
  const lines = named(whole ?? some.filter((l) => l.unit !== null && l.qty !== 1000), slips);
  return { lines, months: few([...doc, ...lines.flatMap((x) => x.months)], MONTHS_CAP), span: new Set(spans).size === 1 ? spans[0]! : "" };
}

/** What the invoice as a whole is about, and a column of delivery or job numbers. */
const SUBJECT = /^(?:betreft|onderwerp|inzake|subject|regarding|betreff)\b[\s:|]+(.*\p{L}{3}.*)$/iu, SLIPS = /\b(?:bon ?(?:nr|no)|bonnummer|pakbon ?(?:nr|no)|werkbon ?(?:nr|no)|rit ?(?:nr|no)|ticket ?(?:nr|no))\b/;

/** The priced lines of one stretch of the document, each with what the words around it say. */
function bodyOf(body: readonly string[], about: string): LineFact[] {
  const lines: LineFact[] = [], firstPriced = body.findIndex((l) => amountsOn(l).length > 0 && !HEADER.test(fold(l)) && (!HEADED.test(l) || (/\sx\s/.test(l) && (readLine(l)?.unit ?? null) !== null)));
  if (firstPriced < 0) return lines;
  let pending = "", section = "";
  // Deliveries or time sheets as headings: what is under one belongs to it.
  const down = firstPriced > 0 && !!keyOf(body[firstPriced - 1]!).job && !amountsOn(body[firstPriced - 1]!).length;
  // The words may stand two lines up, over a line with only its period.
  const from = firstPriced > 1 && !/\p{L}{2}/u.test(keyOf(body[firstPriced - 1]!).key) && !HEADED.test(body[firstPriced - 2]!) ? firstPriced - 2 : Math.max(0, firstPriced - 1);
  let over = "", heads = false;
  for (const l of body.slice(from)) {
    const f = fold(l);
    if (HEADER.test(f)) continue;
    // "3 maanden x € 39,00 € 117,00" says how much, the line above it what.
    const got = readLine(l) ?? (amountsOn(l).length ? (pending ? readLine(`${pending} ${l}`) : null) ?? (about && !lines.length ? readLine(`${about} ${l}`) : null) : null);
    if (!got) {
      if (!/\p{L}/u.test(l) || amountsOn(l).length) continue;
      const above = lines.at(-1), more = { months: few(monthsCovered(l), MONTHS_CAP), days: few(daysOn(l), DAYS_CAP), ...keyOf(l) };
      // Where the words stand over their amounts, these are the next one's.
      if (heads && more.job + more.ref && /\p{L}{2}/u.test(more.key)) { pending = l; continue; }
      if (down && more.job) { section = more.job; pending = l; continue; }
      // Words without an amount: more about the line above (a period, a job), or the start of the one below.
      if (above && (more.months.length || more.days.length || more.ref || more.job)) {
        above.months = few([...above.months, ...more.months], MONTHS_CAP); above.days = few([...above.days, ...more.days], DAYS_CAP);
        above.job ||= more.job;
        if (more.ref && above.ref.length + more.ref.length < REF_CAP) above.ref = sorted([...above.ref.split(" ").filter(Boolean), ...more.ref.split(" ")]).join(" ");
      } else if (!HEADED.test(l)) { if (pending && /\p{L}{2}/u.test(keyOf(pending).key) && !/\p{L}{2}/u.test(keyOf(l).key)) pending = over = joined(pending, l); else pending = l; }
      continue;
    }
    if (!lines.length && pending && !readLine(l)) heads = true;
    const near = pending && (!lines.length || pending === over) ? `${pending} ${l}` : l, week = got.job ? "" : weeksOn(l);
    pending = "";
    lines.push({ ...got, job: got.job || section || week, months: few(monthsCovered(near), MONTHS_CAP), days: few(daysOn(near), DAYS_CAP) });
  }
  return lines;
}

/** The weeks a line bills, as the name of its stretch: "week 21". */
const weeksOn = (l: string) => { const m = /(?<!\bper |\/)\b(?:[Ww]eek|WEEK|KW)\s?(\d{1,2}(?:\s?(?:-|t\/m|en|\+|&|\/)\s?\d{1,2})?)\b(?![.,]\d)/.exec(l); return m ? `week ${m[1]!.replace(/\D+/g, "-")}` : ""; };

/** A number before the words: a place in the list (10, 20, 30) is dropped, one of its own for each of the same things is a job's. */
function named(lines: LineFact[], slips: boolean): LineFact[] {
  if (slips && /^\d{4,8} .*\p{L}{2}/u.test(lines[0]?.key ?? "")) {
    // Under a column of delivery numbers: each line's own, or the one above it.
    let job = "";
    return lines.map((l) => { const m = /^(\d{4,8}) (.*\p{L}{2}.*)$/u.exec(l.key); if (m) job = m[1]!; return { ...l, key: m ? m[2]! : l.key, job: l.job && !l.job.startsWith("week") ? l.job : job }; });
  }
  const split = lines.map((l) => /^(\d{1,6}) (.*\p{L}{2}.*)$/u.exec(l.key));
  const at = split.filter((m) => m !== null), rest = new Map<string, Set<string>>();
  for (const m of at) rest.set(m[2]!, (rest.get(m[2]!) ?? new Set()).add(m[1]!));
  const list = [1, 10].some((n) => split.length > 0 && split.every((m, i) => m !== null && Number(m[1]) === (i + 1) * n)), jobs = at.length >= 3 && [...rest.values()].some((x) => x.size >= 2);
  if (!list && !jobs) return lines;
  return lines.map((l, i) => { const m = split[i]; return m ? { ...l, key: m[2]!, job: l.job || (list ? "" : m[1]!) } : l; });
}

// ---- Discount, renewal, credit --------------------------------------------------------------------------------------------

const PAYING = /\b(betaling\w*|betaalt|betaald|betalen|voldaan|zahlung\w*|zahlen|bezahl\w*|paid|payment|pay|paying|settle\w*)\b/;
const OFF = /\b(korting|betalingskorting|betaalkorting|skonto|discount|aftrekken|aftrek|abziehen|deduct)\b/;
const PCT = /(\d{1,2})(?:[.,](\d{1,2}))?\s?(?:%|procent|percent|prozent)/;

/** A line together with the ones it may run on into: a sentence broken over two or three lines. */
const windows = (all: readonly string[]): string[] => all.map((l, i) => [l, all[i + 1] ?? "", all[i + 2] ?? ""].join(" "));

function discountOf(all: readonly string[], issue: string, total: number, subtotal: number): Facts["discount"] {
  for (const [i, w] of windows(all).entries()) {
    const own = fold(all[i]!);
    if (!OFF.test(own) && !(PAYING.test(own) && OFF.test(fold(w)))) continue;
    const f = fold(w);
    if (!PAYING.test(f) || /\b(toeslag|surcharge|kredietbeperking)\b/.test(f)) continue;
    const within = [...f.matchAll(/\b(?:binnen|innerhalb(?: von)?|within|in)\s+(\d{1,2})\s*(?:werk)?(?:dagen|tagen?n?|days|dgn)\b/g)].sort((a, b) => Number(a[1]) - Number(b[1]))[0] ?? /\b2\/(\d{1,2})\s+net\b/.exec(f);
    const till = new RegExp(`\\b(voor|before|vor|uiterlijk(?: op)?|tot en met|t/m|bis(?: zum)?|by|until|on or before)\\s+(${DATE})`).exec(f);
    const strict = !!till && /^(voor|before|vor)$/.test(till[1]!);
    const day = till ? readDate(till[2]!) : "";
    const by = day ? (strict ? addDays(day, -1) : day) : within && issue ? addDays(issue, Number(within[1])) : "";
    if (!by || total <= 0) continue;
    const p = PCT.exec(f), base = /\b(excl\w*|zonder|ohne|netto|before)\.?\s+(?:btw|vat|mwst)|over het subtotaal\b/.test(f) && subtotal > 0 ? subtotal : total;
    const worked = p ? Math.round((base * (Number(p[1]) * 100 + Number((p[2] ?? "").padEnd(2, "0")))) / 10_000) : 0;
    // An amount printed beside it: the discount itself, or what is left to pay after it.
    const printed = amountsOn(w).map((a) => toCents(a.amount)).filter((c) => c < total);
    const said = printed.find((c) => c <= total * 0.1) ?? printed.map((c) => total - c).find((c) => c > 0 && c <= total * 0.1);
    if (p && Number(p[1]) > 10) continue;
    const cents = said !== undefined && (!worked || Math.abs(said - worked) <= Math.max(2, worked * 0.25)) ? said : worked;
    if (cents > 0) return { cents, by };
  }
  return null;
}

const NOTICE = /\b(horen wij|opzeg\w*|opgezegd|op te zeggen|zegt u|cancel\w*|notice|terminat\w*|kundig\w*|kuendig\w*|gekundigt)\b/;
const RENEW = /\b(\w*licentie|licen[cs]e|huur|verleng\w*|renew\w*|verlanger\w*|verlaenger\w*|looptijd|laufzeit|einddatum|\w*contract\w*|\w*overeenkomst|\w*abonnement\w*|\w*vertrag\w*|polis|agreement|subscription|term)\b/;
const RENEW_DAY = /\b(\w*contractvervaldatum|contractperiode|contractduur|(?:licen[cs]e|contract|subscription) term|current term|extends?|verleng\w*|renew\w*|verlanger\w*|verlaenger\w*|loopt|einddatum|eindigt|expires?|ends?|lauft|laeuft|endet|geldig|valid|looptijd|laufzeit)\b/;

function renewalOf(all: readonly string[]): Facts["renewal"] {
  let on: string | null = null, notice: string | null = null, months: number | null = null, lead: number | null = null;
  const told = new Set<string>();
  for (const [i, l] of all.entries()) {
    const f = fold(l);
    if (!NOTICE.test(f) && !(RENEW.test(f) && RENEW_DAY.test(f))) continue;
    if (amountsOn(l).length && !RENEW_DAY.test(f)) continue;
    // The sentence runs on when this line has no day of its own.
    const next = all[i + 1] ?? "", w = daysOn(l).length || !/\p{L}/u.test(next) || HEADED.test(next) ? l : `${l} ${next}`;
    for (const part of w.split(/(?<=[.;!?])\s+|,\s+(?=opzeg|cancel|k[uü]ndig|notice)/i)) {
      const p = fold(part), days = daysOn(part);
      const term = /(\d{1,2}|een|one|twee|two|drie|three|ein\w*|zwei|drei)\s*(?:kalender)?(maand\w*|months?|monat\w*)/.exec(p);
      if (NOTICE.test(p) && term) months ??= ({ een: 1, one: 1, twee: 2, two: 2, zwei: 2, drie: 3, three: 3, drei: 3 } as Record<string, number>)[term[1]!] ?? (/^ein/.test(term[1]!) ? 1 : Number(term[1]));
      const short = NOTICE.test(p) ? /\b(\d{1,3})\s*(?:dagen|days|tage)\b/.exec(p) : null;
      if (short) lead ??= Number(short[1]);
      if (NOTICE.test(p) && (term || short)) told.add(part);
      if (!days.length) continue;
      if (NOTICE.test(p) && /\b(voor|before|uiterlijk|vor|bis|by|tot|until|t\/m)\b/.test(p) && !/\b(opgezegd|cancelled|gekundigt)\b/.test(p)) { const d = days.at(-1)!; notice = /\b(voor|before|vor)\s+\d/.test(p) && !/uiterlijk/.test(p) ? addDays(d, -1) : d; if (days.length > 1) on ??= days[0]!; told.add(part); }
      else if (RENEW_DAY.test(p)) { on = days.at(-1)!; told.add(part); }
    }
  }
  if (!on && !notice) return null;
  if (on && !notice && (months || lead)) notice = months ? addMonths(on, -months) : addDays(on, -lead!);
  return { on, notice, words: kept([...told].slice(0, 2).join(" "), 240) };
}

const PROMISE = /\b(volgt|ontvangt|ontvang|sturen|stuurt|zullen|zal|wordt|worden|nog|will|shall|follows?|issue|receive|erhalten|folgt|senden|crediteren wij|gecrediteerd|gutgeschrieben)\b/;
function promisedOf(all: readonly string[]): Facts["promised"] {
  for (const [i, l] of all.entries()) {
    const f = fold(l);
    if (!/\b(credit\w*|gecrediteerd|gutschrift|gutgeschrieben|crediteren)\b/.test(f) || /\b(creditcard|credit card|creditlimiet|verrekend|kredit\w*)\b/.test(f)) continue;
    const near = [l, `${l} ${all[i + 1] ?? ""}`, `${all[i - 1] ?? ""} ${l}`];
    if (!near.some((w) => PROMISE.test(fold(w)))) continue;
    const w = near.find((x) => PROMISE.test(fold(x)) && amountsOn(x).length > 0 && !TOTALS.test(fold(x)));
    const a = w ? amountsOn(w).map((x) => toCents(x.amount)).filter((c) => c > 0) : [];
    // "3 x 15,00": a price per piece, and whether VAT comes on top is not said. Nothing, rather than another amount.
    if (w && /\d\s*[x×*]\s*(?:€|eur)?\s*\d/i.test(w)) return null;
    if (w && a.length && !negative(l, amountsOn(l)[0]?.start ?? 0, amountsOn(l)[0]?.end ?? 0)) return { cents: a.at(-1)!, words: kept(w, 200) };
  }
  return null;
}

/** "225,00 plus btw": what comes back is with the VAT of the invoice itself. */
const withVat = (p: Facts["promised"], of: { total: number; subtotal: number }): Facts["promised"] => (p && of.subtotal > 0 && /\b(?:plus|excl\w*\.?|ex\.?|zonder|zzgl\.?)\s*(?:btw|vat|mwst)\b/.test(fold(p.words)) ? { ...p, cents: Math.round((p.cents * of.total) / of.subtotal) } : p);

const LAST = /\b(eindafrekening|eindfactuur|eindnota|slotfactuur|slottermijn|laatste (?:factuur|termijn|maand)|final (?:invoice|bill)|schlussrechnung|letzte rechnung|last invoice|(?:is|zijn|contract|abonnement|overeenkomst)\s+(?:per\s+\S+\s+)?(?:beeindigd|gestopt|opgezegd|stopgezet)|beeindigd per|opgezegd per|contract (?:has )?ended|terminated)\b/;
const INDEXED = /\b(index\w*|geindexeerd\w*|nieuwe? (?:tarie\w*|prij\w*)|prijs(?:aanpassing|wijziging|verhoging)|tarief(?:aanpassing|wijziging|verhoging)|price (?:change|increase|adjustment)|new (?:price|rate)s?|preis(?:anpassung|erhohung)|neuer preis)\b/;

const PLACE = /^(vestiging|locatie|filiaal|pand|object|aansluiting|ean|meter(?:nummer)?|kenteken|afleveradres|leveradres|werkadres|uitvoeringsadres|project(?:nummer)?|site|branch|location|standort|kennzeichen|lieferadresse|delivery address)\b\s*(?:nr\.?|no\.?|nummer)?\s*[:#]?\s*(.{2,80})$/;
const hashed = (x: string) => (x ? createHash("sha256").update(x).digest("hex").slice(0, 16) : "");
/** Whom or what one invoice of several alike is for. */
const WHO = /^(deelnemer|cursist|medewerker|werknemer|kandidaat|passagier|reiziger|patient|participant|attendee|employee|passenger|teilnehmer|mitarbeiter|polis|police|policy)\b\s*(?:nr\.?|no\.?|nummer|number)?\s*[:#]?\s*(.{2,80})$/;
const CONTRACT = /\b(?:contract|abonnement|overeenkomst|polis|vertrag|agreement|subscription)(?:s)?\s?-?(?:nummer|nr\.?|no\.?|number|id)?\s*[:#]?\s*([a-z]{0,6}[-./]?\d[\w./-]*)/;

const OTHER_MONEY = /[$£¥]|\b(?:USD|GBP|CHF|SEK|NOK|DKK|PLN|CZK|JPY|CNY|CAD|AUD)\b/, EURO_VAT = /\bbtw\b|\bmwst\b|\bust\b|\b(?:NL|BE|DE|FR|LU|IE|AT|ES|IT|PT|FI)[\s.]?\d{7,}/i;
const INVOICE_SELF = /\b(?:btw-?|tax |verzamel|verkoop|termijn)?(?:factuur|invoice|rechnung)s?(?:[\s-]*(?:nummer|number|nr|no|datum|date))?\b|^\s*(?:nota|rekening)\b.*\d/;
const CREDIT_SELF = /^\s*(?:credit ?(?:nota|factuur|note|invoice)|gutschrift)\b/;
/** Papers that speak of an invoice and are none. */
const PAPERS = "bevestiging|prijsopgave|kostenvoranschlag|kassabon|polisoverzicht|(?:enrolment|booking|registration) confirmation|pro ?-?forma\\w*|(?:prijs)?offerte|quot(?:e|ation)|angebot|(?:order|opdracht|contract)s? ?bevestiging|order (?:confirmation|acknowledgement)|auftragsbestatigung|(?:betalings)?herinnering|aanmaning|(?:payment )?reminder|mahnung|(?:rekening|saldo|debiteuren|contract|abonnements?|jaar|kosten)-?overzicht|(?:overzicht )?openstaande posten|statement(?: of account)?|kontoauszug|pakbon|paklijst|afleverbon|leverbon|vrachtbrief|delivery (?:note|slip)|packing (?:slip|list)|lieferschein|prijslijst|price list|preisliste|prijs(?:wijziging|aanpassing|voorstel)|tarie(?:ven|f)(?:lijst|blad|wijziging|aanpassing)|contractblad|betaal ?bewijs|betalingsbewijs|kwitantie|(?:payment )?receipt|quittung|bestelbon|inkooporder|purchase order";
const OTHER_PAPER = new RegExp(`^\\s*(?:${PAPERS})\\b`), SPEAKS_OF_ONE = new RegExp(`\\b(?:${PAPERS})\\b`);
/** "De Firma B.V. Offerte 2671": the columns of a heading run together, the paper's name and its number last; not "volgens offerte 2671". */
const PAPER_LAST = new RegExp(`^(?!.*(?:fa[ck]tuur|invoice|rechnung|nota|betreft|ref|:)).*(?<!\\b(?:volgens|conform|uw|onze|van|bij|per|op|your|our|per|laut|gemass) )\\b(?:${PAPERS})(?: ?(?:nr|no|nummer|number))?[.:#]*(?: [a-z]{0,6}[-./]?\\d[\\w./-]*)?$`);
/** How an invoice names itself in its heading, for one the inbox's own words do not know. */
const NAMED = /(?<!credit ?)fa[ck]tuur(?:[\s-]*(?:nummer|nr|no|datum))?\b(?! (?:aan|adres|naar|volgt|to)\b)|\bf a c t u u r\b|\b(?:invoice|rechnung)(?:s?(?:nummer|nr))?\b|\b(?:huur|energie|kwartaal|(?:twee)?maands?|jaar|voorschot|termijn|premie|lease|verzamel|service|eind|week|werkplaats|vracht|werk|reparatie|onderhouds|kwartaals?)nota\b|\b(?:maand|kwartaal|jaar|eind|verzamel|termijn)rekening\b.*\d|\brekeningdatum\b|\b(?:je|uw|de) rekening voor\b|\bnota ?(?:nummer|nr|datum)\b|^(?:nota|rekening)(?:\b.*\d| (?:voor|aan)\b)|^declaratie\b.*\d/;
const CUSTOMER = /^\s*(?:klant|t\.?\s?n\.?\s?v\.?|aan|t\.?a\.?v\.?|inlener|afnemer|relatie|debiteur|opdrachtgever|praktijk|gast\S*|bill to|customer|sold to|kunde|an)\b/i;
/** A supplier's name without the invoice number or the slogan some print behind it. */
const nameOnly = (name: string) => name.replace(/^(\s*)[~*=_#|]+\s*/, "$1").replace(/^(\s*)(?:from|van|von|supplier|leverancier)\s*:\s*/i, "$1").replace(/\s+[~*=_]+(?:\s.*)?$/u, "").replace(/(\b(?:b\.?v|n\.?v|gmbh|ltd|v\.?o\.?f)\b\.?),\s.*$/i, "$1").replace(/(?:\s\p{L}){5,}\s*$/u, "").replace(/(\b(?:b\.?v|n\.?v|gmbh|ltd|v\.?o\.?f)\b\.?)\s+[-–—|]\s.*$/i, "$1").replace(/\s(?:[-–—|]\s\p{Ll}|[|·•]\s).*$/u, "").replace(/\s(?:\d{5}|\d{4} ?[A-Z]{2})\s\p{Lu}.*$/u, "").replace(/\s+(?:verzamel|verkoop|credit)?(?:factuur|nota|invoice|rechnung)(?:nummer|nr\.?|datum)?(?=[\s:]|$).*$/i, "").trim();
/** "Factuur van De Firma". */
const BY = /^(?:[Ff]actuur|FACTUUR|[Nn]ota|NOTA|[Ii]nvoice|INVOICE|[Rr]echnung|RECHNUNG)\s+(?:van|VAN|from|FROM|von|VON)\s+(\p{Lu}.*)$/u;
/** "Factuur 26-1519 De Firma": the number first, the name behind it. */
const NUMBER_FIRST = /^(?:[Ff]actuur|FACTUUR|[Cc]reditnota|CREDITNOTA|[Nn]ota|NOTA|[Ii]nvoice|INVOICE|[Rr]echnung|RECHNUNG)\s+[\w./-]*\d[\w./-]*\s+(\p{Lu}\p{L}{2}.*)$/u;
/** A date, a label or a number that a reading may take for the name. */
const NO_NAME = new RegExp(`^(?:pagina|page|iban|datum|issued|order|ordernr|nummer|date|no|nr|bij|aan|(?:invoice|factuur|notice) ?(?:number|nummer|nr|no)?|factuurdatum)\\b|^${DATE}|\\||^[a-z]{0,5}[-/ ]?\\d[\\d/-]*$`);
/** The heads of a table's columns, and nothing else. */
const TABLE_HEAD = /^(?:(?:artikel|omschrijving|product|dienst|aantal|stuks?|stk|prijs|per|tarief|eenheid|bedrag|totaal|som|btw|datum|description|item|qty|quantity|unit|price|amount|total|menge|preis|betrag|summe)\b[\s./|:%-]*){2,}$/;
const folded = (x: string) => fold(x).replace(/[^a-z0-9]/g, "");
/** Whose invoice it is: the name as read, or the letterhead where the reading took the customer (`own`) for it. "": not known. */
export function supplierName(read: string, head: string, own: string): string {
  [read, head] = [read, head].map((x) => withoutAccounts(x.slice(0, 200))) as [string, string];
  const ours = (n: string) => CUSTOMER.test(n) || (folded(own).length >= 4 && folded(n).includes(folded(own)));
  const [name, top] = [read, head].map(nameOnly) as [string, string], good = (n: string) => /\p{L}{2}/u.test(n) && !ours(n) && !NO_NAME.test(fold(n)) && !TABLE_HEAD.test(fold(n));
  // The letterhead alone, where the reading ran on into the column beside it.
  if (good(top) && folded(top).length >= 5 && folded(name).startsWith(folded(top))) return top;
  return [name, top].find(good) ?? "";
}

/** The total and the amount without VAT: as read, or what the paper's own amounts prove where the reading lacks or mixes them. */
export function amountsOf(total: number, subtotal: number, sums: Facts["sums"]): { total: number; subtotal: number } {
  if (sums && !(subtotal > 0 && total > subtotal && total <= subtotal * 1.23)) return sums;
  return { total, subtotal: subtotal || total };
}

/**
 * Whether a document is compared at all. One that names itself another paper is not, whatever it was filed as: a quote
 * bills nothing. One the inbox filed as "other" is only when it names itself an invoice and its amounts prove each other.
 */
export const billed = (kind: string, f: Facts): boolean => f.self !== "other" && (kind !== "other" || (f.bill && f.sums !== null));

/** Everything the comparison needs from one document's text; amounts in cents as the ledger holds them for it. */
export function readFacts(whole: string, doc: { kind: string; issue: string; total: number; subtotal: number }): Facts {
  // A line longer than a page is wide is left out, never cut: half an amount is another amount.
  const text = (whole ?? "").slice(0, TEXT_CAP).split(/\r?\n/).slice(0, LINES_CAP).map((l) => l.replace(/[\u00a0\u202f]/g, " ").replace(/\t/g, "    ").replace(/ {5,}/g, "    ")).filter((l) => l.length <= LINE_CAP).map(withoutAccounts).join("\n");
  const all = text.split("\n").map((l) => l.replace(/\s+/g, " ").replace(/([.,]\d\d) (?=\d{1,2}(?:[.,]\d)?\s?%|\d{1,3}(?:[.,]\d{3})*[.,]\d\d(?!\d))/g, "$1 | ").trim()).filter(Boolean);
  const sums = provenSums(all), { lines, months, span } = linesOf(all, [doc.subtotal, doc.total, sums?.subtotal ?? 0, sums?.total ?? 0], sums), top = all.slice(0, 10).map(fold);
  // The heading, cell by cell: an invoice may name its delivery note further on, so what is named first is what it is.
  const cells = text.split("\n").filter((l) => l.trim()).slice(0, 12).flatMap((l) => l.split(/ {3,}/)).map((c) => fold(c).replace(/\s+/g, " ").trim()), first = (re: RegExp, bare = false) => { const at = cells.findIndex((c) => re.test(c) && !(bare && amountsOn(c).length)); return at < 0 ? Infinity : at * (LINE_CAP + 1) + cells[at]!.search(re); };
  const named = first(NAMED), paper = Math.min(first(OTHER_PAPER, true), first(PAPER_LAST, true)), self = creditNumbers(text) || top.some((l) => CREDIT_SELF.test(l) && !amountsOn(l).length) ? "credit_note" as const : paper <= named && paper < Infinity ? "other" as const : all.some((l) => INVOICE_SELF.test(fold(l))) ? "invoice" as const : "" as const;
  const bill = (self === "invoice" || self === "") && named < first(SPEAKS_OF_ONE);
  // Columns side by side: the name is one of them ("Factuur 26-1519      De Firma").
  const columns = text.split("\n").filter((l) => l.trim()).slice(0, 6).flatMap((l) => l.split(/ {3,}/)).map((l) => (BY.exec(l)?.[1] ?? NUMBER_FIRST.exec(l)?.[1] ?? l).replace(/\s+/g, " ").trim());
  const head = cleanText(columns.find((l) => /\p{L}{3}/u.test(l) && !HEADED.test(l) && !amountsOn(l).length && /\p{L}{3}/u.test(nameOnly(` ${l}`)) && !NO_NAME.test(fold(l))) ?? "", 80);
  // An invoice that only speaks of a credit note is an invoice, whatever it was filed as.
  const of = amountsOf(doc.total, doc.subtotal, sums), invoice = doc.kind === "invoice" || self === "invoice" || bill;
  const deducted = !invoice ? [] : all.flatMap((l) => {
    const a = amountsOn(l).at(-1);
    return a && SET_OFF.test(fold(l)) && negative(l, a.start, a.end) ? [{ cents: toCents(a.amount), words: kept(l, 160) }] : [];
  }).slice(0, DEDUCTED_CAP);
  const said = (re: RegExp) => { for (const l of all) { if (amountsOn(l).length) continue; const m = re.exec(fold(l)); if (m) return (m[2] ?? m[1]!).replace(/\s+/g, " ").trim().slice(0, 80); } return ""; };
  return {
    v: FACTS_VERSION, self, bill, head, sums, span, euro: !OTHER_MONEY.test(text) && EURO_VAT.test(text), place: said(PLACE), who: hashed(said(WHO)), contract: said(CONTRACT), jobs: sorted(all.flatMap((l) => (amountsOn(l).length ? [] : [...fold(l).matchAll(JOB)].map((m) => m[2]!)))).slice(0, 40), lines: lines.slice(0, 200), months, deducted,
    discount: invoice ? discountOf(all, doc.issue, of.total, of.subtotal) : null,
    renewal: invoice ? renewalOf(all) : null,
    promised: invoice && !deducted.length && self !== "credit_note" ? withVat(promisedOf(all), of) : null,
    last: all.some((l) => LAST.test(fold(l))), indexed: all.some((l) => INDEXED.test(fold(l))),
  };
}
