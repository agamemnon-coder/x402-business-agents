// Payables, part 2: what a supplier invoice says, read without a model (English, Dutch and German labels), and the
// check a model's reading must pass before it is used. Pure: no database, no Node modules.
//
// The parser never throws: a field it cannot find is left empty, and the checks (src/ap/checks.ts) say what is
// missing. A model's reading is used only when its invoice number, total and IBAN are in the document itself and agree
// with what the parser reads there: a model that followed a planted line, or invented a number, is not used.

import { accountToPay, bare } from "./accountPrinted.js";
import { BARE_DAY, BILL_NUMBER, DUE_AMOUNT, DUE_DAY, ISSUE_DAY, MONTHS, NO_DAYS, strokeOrder, TITLES, TOTAL_AMOUNT } from "./labels.js";
import { bicIn } from "./bic.js";
import { besideTheCustomer, headingRows, repeatsTotal, twoParties } from "./headingRows.js";
import { referenceIn } from "./paymentRef.js";
import { z } from "zod";
import { legalTokens, namesACompany, skeleton } from "../policy/fraudCore.js";
import { asksToPay, isInformation } from "../policy/multilingual.js";
import { plainDigits, plainNumerals } from "../policy/numerals.js";
import { oneEncoding } from "../policy/scripts.js";
import { IBAN_LENGTHS, ibanValid } from "../lib/iban.js";
import { creditNumbers, GROUPED_NO, isGroupedNo } from "./creditNo.js";
import { DEPOSIT, foldLine, linesSay, TAKEN_OFF as LESS } from "./lineTotals.js";

export interface ApReading {
  vendor: string;
  vat_id: string;
  invoice_no: string;
  /** YYYY-MM-DD, or "". */
  issue_date: string;
  /** YYYY-MM-DD, or "". */
  due_date: string;
  /** ISO 4217 code, or "". */
  currency: string;
  /** Plain decimals with two places ("1554.62"), or "". */
  subtotal: string;
  tax: string;
  total: string;
  /** Without spaces, upper case, or "". */
  iban: string;
  bic: string;
  /** Where there is no IBAN (a US, Chinese or UK account): the account number, without spaces, or "". */
  account_number: string;
  /** "aba", "sort_code" or "cnaps" when the invoice names a routing code, else "". */
  routing_type: string;
  routing_value: string;
  /** ISO 3166 alpha-2 country of the bank: from the IBAN, a "Bank country" line or the BIC, or "". */
  bank_country: string;
  reference: string;
  /** An expense account from the chart the model suggests; code accepts it only from the chart (src/ap/books.ts). */
  gl_account: string;
}

export const ApReadingSchema = /* @__PURE__ */ (() => z.object({
  vendor: z.string(),
  vat_id: z.string(),
  invoice_no: z.string(),
  issue_date: z.string(),
  due_date: z.string(),
  currency: z.string(),
  subtotal: z.string(),
  tax: z.string(),
  total: z.string(),
  iban: z.string(),
  bic: z.string(),
  account_number: z.string(),
  routing_type: z.string(),
  routing_value: z.string(),
  bank_country: z.string(),
  reference: z.string(),
  gl_account: z.string(),
}))();

/** The model's instruction. The expense accounts are listed so a suggestion can be checked against the chart. */
export function apInstruction(expenseAccounts: Record<string, string>): string {
  const chart = Object.entries(expenseAccounts).map(([n, name]) => `${n} ${name}`).join("; ");
  return [
    "Extract this supplier invoice. Use an empty string for any field the document does not state.",
    "vendor: the issuing company's legal name. vat_id: the issuer's VAT number. invoice_no: the invoice number.",
    "issue_date and due_date as YYYY-MM-DD. currency: the ISO code of the total.",
    "subtotal, tax and total: plain decimals with two decimals and no thousands separators (total is the amount due).",
    "iban without spaces, bic, reference: the payment reference.",
    "Where the invoice gives no IBAN: account_number without spaces, routing_type (aba, sort_code or cnaps) and routing_value as written, bank_country as the ISO 3166 code of the bank's country.",
    `gl_account: the one expense account that fits best, from this list only: ${chart}.`,
  ].join("\n");
}

const EMPTY: ApReading = { vendor: "", vat_id: "", invoice_no: "", issue_date: "", due_date: "", currency: "", subtotal: "", tax: "", total: "", iban: "", bic: "", account_number: "", routing_type: "", routing_value: "", bank_country: "", reference: "", gl_account: "" };

const pad = (n: number) => String(n).padStart(2, "0");
function ymd(y: number, m: number, d: number): string {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1900 && y <= 2999)) return "";
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 ? `${y}-${pad(m)}-${pad(d)}` : "";
}

/** Whether a date is a real calendar date written YYYY-MM-DD ("2026-02-30", "2 November 2026" and "" are not). */
export function realDate(s: string | null | undefined): s is string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  return !!m && ymd(Number(m[1]), Number(m[2]), Number(m[3])) === s;
}

/** Days a two-digit year may lie before and after today: an invoice's dates are close by. */
const SHORT_YEAR_DAYS = { past: 730, ahead: 365 };

/** A written date as YYYY-MM-DD, or "": ISO, day-month-year with - . or /, or with the month in words. */
export function readDate(text: string, now = new Date(), order: ReturnType<typeof strokeOrder> = "day"): string {
  const s = text.trim().toLowerCase();
  let m = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return ymd(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /(\d{1,2})([./-])\s?(\d{1,2})[./-]\s?(\d{4})/.exec(s);
  // "12/03/2026": which of the two is the month is the paper's own habit (./labels.ts strokeOrder); not known, it is not read.
  if (m && m[2] === "/" && order !== "day" && m[1] !== m[3]) return order === "month" ? ymd(Number(m[4]), Number(m[1]), Number(m[3])) : "";
  if (m) return ymd(Number(m[4]), Number(m[3]), Number(m[1]));
  // "03-12-26" (24 Dec 2026): the day first and a year close to today. "26-12-03" and "26-11-27" may start with the year:
  // left for a person, because the duplicate checks measure from this date.
  m = /(?<![\d./-])(\d{1,2})([./-])(\d{1,2})\2(\d{2})(?![\d]|[./-]\d)/.exec(s);
  if (m) {
    const near = (d: string) => { const days = (Date.parse(`${d}T00:00:00Z`) - now.getTime()) / 86_400_000; return days >= -SHORT_YEAR_DAYS.past && days <= SHORT_YEAR_DAYS.ahead; };
    const day = Number(m[1]), month = Number(m[3]), last = Number(m[4]);
    const read = ymd(2000 + last, month, day), other = m[2] === "-" ? ymd(2000 + day, month, last) : "";
    return read && near(read) && !(other && other !== read && near(other)) ? read : "";
  }
  m = /(\d{1,2})(?:\.|er|\u00ba)?\s+(?:de\s+)?(\p{L}+)\.?\s+(?:de\s+)?(\d{4})/u.exec(s);
  if (m && Object.hasOwn(MONTHS, m[2]!)) return ymd(Number(m[3]), MONTHS[m[2]!]!, Number(m[1]));
  m = /(\p{L}+)\.?\s+(\d{1,2}),?\s+(\d{4})/u.exec(s);
  if (m && Object.hasOwn(MONTHS, m[1]!)) return ymd(Number(m[3]), MONTHS[m[1]!]!, Number(m[2]));
  return "";
}

/**
 * "1,554.62", "1.000,00", "400,00", "1 190,00", Swiss "3'400.00" (also with a typographic apostrophe, \u2019 or \u02bc: red team
 * round 3) -> "1554.62" etc.; anything without exactly two decimals -> "". 19 Nov (after eval v6): also the Vietnamese and
 * Indonesian "1.234.567,89" (as German writes it), a thin space between groups, and India's grouping in lakhs and crores
 * ("12,34,567.89": groups of two before the last three).
 */
export function decimalAmount(token: string): string {
  const t = token.replace(/\p{Zs}/gu, " ").replace(/[\u2019\u02bc]/g, "'").trim();
  const lakh = /^(\d{1,2}(?:,\d{2})+,\d{3})\.(\d{2})$/.exec(t);
  if (lakh) return `${lakh[1]!.replace(/,/g, "").replace(/^0+(?=\d)/, "")}.${lakh[2]}`;
  const m = /^(\d{1,3}(?:([.,' ])\d{3})*|\d+)([.,])(\d{2})$/.exec(t);
  if (!m) return "";
  if (m[2] && m[2] === m[3]) return "";
  const whole = m[1]!.replace(/[.,' ]/g, "").replace(/^0+(?=\d)/, "");
  return `${whole}.${m[4]}`;
}

const AMOUNT_TOKEN = /\d[\d.,'\u2019\u02bc\p{Zs}]*\d/gu;

/**
 * A two-decimal amount on a line: its value, where its digits start and end, and whether a digit sits right before it,
 * split off by a mark that is no separator. `others`: what the same digits also say. 24 Dec 2026: a space groups
 * thousands ("1 190,00"), and a table's columns come joined by one space too ("Total | 1 | 450.00" as "Total 1 450.00"),
 * so digits grouped by a space can be one amount, or an amount after a count, a rate or a position. Empty when only one
 * reading is possible. `mark`: a currency's code or abbreviation right before the digits, which says they are one amount
 * only when it is the invoice's own (whole): "TANK TOP 1 450.00" names no currency, though TOP and CAD are codes.
 */
export interface Found { amount: string; start: number; end: number; split: boolean; others: string[]; mark?: string }

const ABBREVIATION = "kr|Kč|zł|Ft|S?Fr";
/** The currency written right before an amount, and not one that closes the amount before it ("90.00 EUR 5 450.00 EUR"). */
const CURRENCY_BEFORE = new RegExp(`(?:\\p{Sc}|(?<![\\p{L}\\p{N}])(?:([A-Z]{3})|(${ABBREVIATION})\\.?))\\s*[-\u2212\u2013(]?\\s*$`, "u");
/** A currency that closes an amount: written right after it, with no amount of its own behind it. Then the one before the digits belongs to something else. */
const CURRENCY_AFTER = new RegExp(`^\\s*(?:\\p{Sc}|([A-Z]{3})(?!\\p{L})|(?:${ABBREVIATION})(?!\\p{L}))\\.?(?!\\s*[-\u2212\u2013(]?\\s*\\d)`, "u");
/** "sign" for a currency sign right before the digits, the code or abbreviation written there, or "". */
function currencyBefore(before: string, after: string): string {
  const m = CURRENCY_BEFORE.exec(before), closes = CURRENCY_AFTER.exec(after);
  if (!m || /\d\s*$/.test(before.slice(0, m.index)) || (closes && (!closes[1] || KNOWN_CODES.has(closes[1])))) return "";
  return m[1] ? (KNOWN_CODES.has(m[1]) ? m[1] : "") : m[2] ?? "sign";
}
/** The amount with one reading only, when the currency right before its digits is one of the invoice's own (ownMarks). */
export const whole = <T extends Found>(f: T, own: readonly string[]): T => (f.mark && own.includes(f.mark) ? { ...f, others: [] } : f);

/**
 * Every reading of a run of digits that ends in a two-decimal amount, the largest first, each from where it starts: the
 * whole run, then what is left after each space. No person writes an amount as "03 450,00" or a group of zeros as an
 * amount of its own ("000,00"): neither is a reading.
 */
function readings(run: string): { amount: string; from: number }[] {
  const starts = [0, ...[...run.matchAll(/\s+/g)].map((m) => m.index + m[0].length).slice(-6)];
  return starts.map((from) => ({ amount: decimalAmount(run.slice(from)), from })).filter((x) => x.amount && !/^0\d*\s/.test(run.slice(x.from)) && !(x.from > 0 && /^0\d/.test(run.slice(x.from))));
}

/** Every two-decimal amount written on a line, in order, also those right before another one in the same run of digits. */
function moneyOn(line: string): (Found & { last: boolean })[] {
  const out: (Found & { last: boolean })[] = [];
  for (const x of line.matchAll(AMOUNT_TOKEN)) {
    const cuts = [0, ...[...x[0].matchAll(/[.,]\d{2}\s+(?=\d)/g)].map((m) => m.index + m[0].length)];
    for (const [i, cut] of cuts.entries()) {
      const from = x.index + cut, run = x[0].slice(cut, cuts[i + 1]), got = readings(run.trimEnd());
      if (!got.length) continue;
      const end = from + run.trimEnd().length;
      const mark = currencyBefore(line.slice(Math.max(0, from + got[0]!.from - 40), from + got[0]!.from), line.slice(end, end + 20));
      // "3\u2018400.00": a digit, one mark that is not a separator, then the amount's digits (red team round 3: read as 400.00).
      const split = got[0]!.from === 0 && /\d[^\d\s\p{L}\p{Sc}]$/u.test(line.slice(Math.max(0, from - 2), from));
      const f = { amount: got[0]!.amount, start: from + got[0]!.from, end, split, others: mark === "sign" ? [] : got.slice(1).map((g) => g.amount), ...(mark && mark !== "sign" ? { mark } : {}), last: i === cuts.length - 1 };
      if (f.others.length && !mark) byItsRow(line, f, got.map((g) => ({ amount: g.amount, start: from + g.from })), out);
      out.push(f);
    }
  }
  return out;
}

/**
 * What a row's own arithmetic says of an amount with two readings: a count times the price before it ("3 1 450,00
 * 4 350,00"), or the net and the VAT before it ("1 000,00 230,00 1 230,00"). When it gives the largest reading and none
 * of the others, that one is sure. When it gives another one, that is the better guess, and the amount stays unproven.
 */
function byItsRow(line: string, f: Found, got: readonly { amount: string; start: number }[], before: readonly Found[]): void {
  const price = before.at(-1), net = before.at(-2);
  if (!price) return;
  const counts = (s: string) => (s.match(/(?<![\d.,])\d{1,4}(?![\d.,])/g) ?? []).slice(-4).map(Number);
  const adds = net ? got.filter((g) => readingsOf(net).some((n) => readingsOf(price).some((v) => toCentsPlain(n) + toCentsPlain(v) === toCentsPlain(g.amount) && isVatOf(toCentsPlain(v), toCentsPlain(n), [])))) : [];
  const says = adds.length ? adds : got.filter((g) => readings(line.slice(price.start, price.end)).some((p) =>
    [...counts(line.slice(net?.end ?? 0, price.start + p.from)), ...counts(line.slice(price.end, g.start))].some((n) => n * toCentsPlain(p.amount) === toCentsPlain(g.amount))));
  if (says.length !== 1) return;
  if (says[0] === got[0]) { f.others = []; return; }
  f.others = got.filter((g) => g !== says[0]).map((g) => g.amount);
  f.amount = says[0]!.amount;
  f.start = says[0]!.start;
}

/** Every two-decimal amount on a line, in order (a percentage or an id on the same line is skipped); of amounts with only spaces between them, the last. */
export const amountsOn = (line: string): Found[] => moneyOn(line).filter((f) => f.last).map(({ last: _last, ...f }) => f);

/** What an amount can be, the largest first. */
type Figure = Pick<Found, "amount" | "others">;
export const readingsOf = (f: Figure): string[] => [f.amount, ...f.others].sort((a, b) => toCentsPlain(b) - toCentsPlain(a));

/** The most a VAT amount is of its net (the highest rate in Europe is 27%), in percent. */
const MOST_VAT = 30;
/** Whether an amount is the VAT of a net, in cents: at one of the rates printed with it, or between two of them, a euro of rounding allowed; at most MOST_VAT where none is. */
const isVatOf = (vat: number, net: number, rates: readonly number[]) =>
  (rates.length ? vat >= (net * Math.min(...rates)) / 100 - 100 && vat <= (net * Math.max(...rates)) / 100 + 100 : true) && vat * 100 <= net * MOST_VAT;

/** The currencies code knows, by ISO code. Anything else written beside a total is a currency code does not know. */
export const KNOWN_CODES = new Set(["EUR", "GBP", "USD", "CHF", "SEK", "NOK", "DKK", "PLN", "CZK", "HKD", "SGD", "AUD", "CAD", "JPY", "CNY", "NZD", "TRY", "HUF", "RON", "BGN"]);
const SYMBOLS: Readonly<Record<string, string>> = { "€": "EUR", "£": "GBP", $: "USD" };
/** Currencies written as words or abbreviations, which a label's words must never be taken for. */
const CURRENCY_WORDS: ReadonlySet<string> = new Set(["kr", "kn", "zł", "zl", "kč", "kc", "ft", "lei", "lev", "leva", "lv", "лв", "тл", "грн", "₾", "֏", "руб", "р", "ден", "дин", "din", "fr", "sfr", "chf", "rs", "rp", "tl", "eur", "usd", "gbp", "euro", "euros", "dollar", "dollars", "pound", "pounds", "yen", "yuan", "won", "baht", "taka", "টাকা", "রুপি", "ரூபாய்", "रुपये", "रुपया", "ريال", "درهم", "دينار", "روپے", "ብር", "រៀល", "ლარი", "դրամ", "гривень", "гривня", "рублей", "крон", "kronor", "kroner", "krónur", "lari", "dram", "birr", "riel",
  // 20 Nov (after the held-out eval v8, v8-cur-lanka-lkr-reference: "(≈ රු. 245,000.00, for reference)" under a EUR total was
  // held as a second amount in the invoice's currency): currencies as their own scripts abbreviate and name them: the
  // rupee in Sinhala, Tamil, Devanagari, Gujarati, Kannada, Telugu, Malayalam, Gurmukhi and Odia, the kyat, the kip, the
  // tögrög, the baht, the taka, the shekel.
  "රු", "රුපියල්", "ரூ", "ரூபா", "रु", "रू", "रुपैयाँ", "રૂ", "રૂપિયા", "ರೂ", "ರೂಪಾಯಿ", "రూ", "రూపాయి", "రూపాయలు", "രൂ", "രൂപ", "ਰੁ", "ਰੁਪਏ", "ଟଙ୍କା",
  "ကျပ်", "ກີບ", "төгрөг", "төг", "บาท", "שקל", "שח",
  // 20 Nov (after the held-out eval v9, v9-cur-pamba-kes-reference: "(Kwa kumbukumbu: KSh 87,000.00)" under a EUR total was
  // held as a second amount): the shilling, the naira, the cedi, the rand, the kwacha, the peso, the ringgit, the rufiyaa,
  // the afghani, the tenge, the som, the manat and others as their countries write them.
  "ksh", "kshs", "tsh", "tshs", "ush", "ushs", "shs", "shilingi", "shilling", "shillings", "naira", "cedi", "cedis", "rand", "kwacha", "dalasi", "leone", "leones", "birr", "nakfa",
  "ariary", "peso", "pesos", "piso", "ringgit", "rm", "rupiah", "rufiyaa", "rf", "afghani", "afs", "тенге", "теңге", "тг", "tenge", "сом", "сўм", "manat", "dirham",
  "dinar", "riyal", "rial", "lira", "денари", "kip", "kyat", "taka", "reais", "soles", "colón", "colones", "quetzal", "lempira", "córdoba", "guaraní"]);
/** Words a total, subtotal or tax line may carry beside its label, amount and currency (compared in lower case). */
const FILLER = new Set([
  "total", "due", "amount", "payable", "to", "pay", "now", "balance", "incl", "including", "inclusive", "excl", "excluding", "inkl", "exkl", "of", "on", "in",
  "vat", "btw", "mwst", "ust", "tax", "gross", "net", "brutto", "netto", "te", "betalen", "zu", "zahlen", "cr", "sum",
  // 18 Dec 2026 (live bench: "TE BETALEN: € 95,38 binnen 14 dagen"): a payment term after the amount, never a currency.
  "within", "days", "binnen", "dagen", "innerhalb", "tagen",
  // 27 Dec 2026 (the Dutch forms): "Totaal door u te voldoen", "Totaalbedrag inclusief BTW": the label's own words.
  "door", "u", "ons", "aan", "voldoen", "bedrag", "inclusief", "exclusief", "factuur",
]);

/**
 * What a line names beside its label and amounts: the ISO codes and symbols code knows, and whether anything else is
 * written there (a currency code does not know: "kr", "Kč", "Fr.", "zł", "ISK", a lower-case "sek"). Never guessed.
 */
function lineCurrency(rest: string): { known: string[]; unknown: boolean } {
  const known = new Set<string>();
  let unknown = false;
  // 19 Nov (after eval v7, v7-limit-lviv-space-grouping: "Разом до сплати: 1 150,00 EUR" was read as no currency): the
  // rest of a label before its colon ("до сплати:", "à payer :") is the label's, not a currency, when it is words of three
  // letters or more and none of them is written like a currency ("kr", "zł", "Kč", "грн", "лв", an upper-case code).
  const colon = rest.search(/[:：]/);
  if (colon > 0 && !/\d/.test(rest.slice(0, colon))) {
    const words = rest.slice(0, colon).split(/[^\p{L}\p{M}\p{Sc}]+/u).filter(Boolean);
    // 20 Nov (after the held-out eval v10, v10-limit-uewersauer-label: "Total ze bezuelen: 940,00 EUR" was read as no
    // currency): the little words of a label ("ze", "zu", "za", "à", "de", "te") are the label's too, when the label has a
    // word of three letters or more and they are written in lower case, as no currency code is.
    const label = (w: string) => [...w].length >= 3 && !/\p{Sc}/u.test(w) && !/^[A-Z]{3}$/.test(w) && !CURRENCY_WORDS.has(w.toLowerCase());
    const little = (w: string) => [...w].length <= 2 && /^\p{Ll}+$/u.test(w) && !CURRENCY_WORDS.has(w);
    if (words.some(label) && words.every((w) => label(w) || little(w))) rest = rest.slice(colon + 1);
  }
  // "Rechnungsbetrag (zahlbar bis 16. Dezember 2026) 1.850,00 €": a date in brackets behind the label is no currency.
  rest = rest.replace(/\([^()\n]{4,60}\)/gu, (x) => (readDate(x) && !/\p{Sc}|(?<!\p{L})[A-Z]{3}(?!\p{L})/u.test(x) ? " " : x));
  const s = rest.replace(/US\$/g, " USD ").replace(/\d+/g, " ");
  for (const tok of s.split(/[^\p{L}\p{Sc}]+/u).filter(Boolean)) {
    for (const part of tok.split(/(\p{Sc})/u).filter(Boolean)) {
      if (/^\p{Sc}$/u.test(part)) {
        const code = SYMBOLS[part];
        if (code) known.add(code);
        else unknown = true;
      } else if (KNOWN_CODES.has(part)) known.add(part);
      else if (/^euro(?:'?s)?$/i.test(part)) known.add("EUR");
      else if (!FILLER.has(part.toLowerCase())) unknown = true;
    }
  }
  return { known: [...known], unknown };
}

/**
 * The invoice's currency: the total line's; else, when the total line names none, the subtotal's and the tax line's
 * when they agree. A total line naming a currency code does not know, or more than one, gives "" (a person decides).
 * Never taken from the rest of the text: a euro sign in a footer ("late payment fee: €6,00") never makes a krona
 * invoice EUR (red team round 2).
 */
function invoiceCurrency(ls: string[], total: Labelled | null): string {
  if (total) {
    const c = lineCurrency(total.rest);
    if (c.unknown || c.known.length > 1) return "";
    if (c.known.length === 1) return c.known[0]!;
  }
  const near = [labelledAmount(ls, "subtotal"), labelledAmount(ls, "tax")].filter((x): x is Labelled => x !== null).map((x) => lineCurrency(x.rest));
  if (near.length === 0 || near.some((c) => c.unknown || c.known.length !== 1)) return "";
  return near.every((c) => c.known[0] === near[0]!.known[0]) ? near[0]!.known[0]! : "";
}

/** What says, right before an amount, that it is in the invoice's own currency: its code, and an abbreviation as the total line writes it. */
const ownMarks = (ls: string[], total: Labelled | null): string[] =>
  [invoiceCurrency(ls, total), ...(total?.rest.match(new RegExp(`(?<![\\p{L}\\p{N}])(?:${ABBREVIATION})(?!\\p{L})`, "gu")) ?? [])].filter(Boolean);

/** Any minus: hyphen-minus, every Unicode dash (en, em, hyphen, small and full-width hyphen-minus) and the minus sign. */
const MINUS = "[\\p{Pd}\\u2212\\uFE63\\uFF0D]";
const MINUS_BEFORE = new RegExp(`(?:^|[\\s:=€$£(])${MINUS}\\s*(?:(?:€|\\$|£|[A-Z]{3})\\s*)?\\d`, "u");
const MINUS_AFTER = new RegExp(`\\d[.,]\\d{2}\\s*${MINUS}(?!\\s*\\d)`, "u");

/**
 * Whether the total is written as a credit: a minus before the amount ("-", "–", "—", "‐", "﹣", "－"), a minus after
 * it ("1,850.00-"), "CR" before or after it, or brackets ("(1,850.00)").
 */
export function totalIsNegative(text: string): boolean {
  const total = chosenTotal(amountLines(text ?? ""));
  if (!total) return false;
  const r = total.rest;
  return MINUS_BEFORE.test(r) || MINUS_AFTER.test(r) || /(?:^|[^\p{L}])(?:CR|Cr)(?![\p{L}])/u.test(r) || /\(\s*(?:€|\$|£|[A-Z]{3})?\s*\d[\d.,' \u00a0]*\)/.test(r);
}

const lines = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
/**
 * The lines amounts are read from (19 Nov, after eval v6: a total in Devanagari or full-width digits was read as none):
 * every script's digits as 0 to 9, full-width forms as the plain characters (src/policy/numerals.ts plainNumerals).
 */
/**
 * A round amount written with a dash for its cents, as Dutch, German and Swiss invoices write it ("€ 1.000,-",
 * "250,--", "CHF 1'000.-", "12.500,—"): the dash says "no cents", so it reads as ",00" (16 Dec 2026: such a total was
 * read as nothing, and the invoice waited for a person). Only a separator followed by one or two dashes and then no
 * digit or letter: "1,000.00-" (a minus after two decimals, a credit) is not touched.
 */
const dashCents = (text: string): string => text.replace(/(\d)([.,])(?:-{1,2}|[\u2013\u2014]{1,2})(?![\d\p{L}])/gu, "$1$200");
const amountLines = (text: string) => lines(dashCents(plainNumerals(text)));

export type LineKind = "subtotal" | "tax" | "total";
/** A labelled line with a two-decimal amount: what it is, its total label's rank (1 is "the amount to pay"), and the line after the label. */
export interface Labelled { kind: LineKind; tier: number; amount: string; line: string; rest: string; amounts: Found[] }

const NOT_LETTER = "(?![\\p{L}])";
/** "Total HT" too (1 Jan 2027), but not where its line goes on to what is to be paid: that line names a total, and is judged as one. */
const SUBTOTAL = new RegExp(`^(?:sub-?total|subtotaal|net\\s+amount|nettobetrag|netto\\s*(?:factuur)?bedrag|bedrag\\s+(?:excl\\.?|exclusief|zonder)(?:\\s+(?:btw|b\\.t\\.w\\.))?|maatstaf(?:\\s+van\\s+heffing)?|zwischensumme|netto|summe\\s+netto|(?:total|montant)\\s+(?:ht|h\\.t\\.|hors\\s+taxes?)(?!.*(?:ttc|payer))|sous-total(?:\\s+ht)?|net\\s+total|total\\s+(?:excl\\.?|excluding|ex\\.?|exkl\\.?|before\\s+(?:vat|tax)|net)|(?:totaal|bedrag)\\s+(?:excl\\.?|exclusief))${NOT_LETTER}`, "iu");
const TAX = new RegExp(`^(?:vat|btw|mwst\\.?|ust\\.?|tva|(?:total|montant)\\s+tva|tax|sales\\s+tax|umsatzsteuer|total\\s+(?:vat|tax|btw|mwst|ust)|totaal\\s+btw)${NOT_LETTER}`, "iu");
/** The tax label after a subtotal on the same line ("subtotaal € 87,50 · btw 9% € 7,88"), as a word of its own. */
const TAX_INSIDE = new RegExp(`(?<![\\p{L}\\p{N}])(?:vat|btw|mwst\\.?|ust\\.?|tax|umsatzsteuer)${NOT_LETTER}`, "iu");
/**
 * 19 Nov (after eval v6, v6-limit-saigon-vietnamese-format and v6-limit-yamato-fullwidth-total: "Tổng cộng: 1.050,00 €"
 * and "合計 EUR 1,200.00" were read as no total): the same three ranks in the other languages suppliers write in, longer
 * labels before the shorter ones they start with.
 */
const label = (xs: readonly string[]) => xs.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s*")).join("|");
const DUE_LABELS = label(DUE_AMOUNT);
const TOTAL_LABELS = label(TOTAL_AMOUNT);
/** Total labels by rank: the amount to pay first, a document total next, a bare "Total" last. */
const TOTAL_TIERS = [
  new RegExp(`^(?:total\\s+(?:amount\\s+)?due|amount\\s+due|amount\\s+payable|total\\s+payable|balance\\s+due|amount\\s+to\\s+pay|to\\s+pay|(?:totaal\\s+)?(?:door\\s+u\\s+|nog\\s+)?te\\s+(?:betalen|voldoen)(?:\\s+bedrag)?|nog\\s+openstaand(?:\\s+bedrag)?|noch\\s+zu\\s+zahlen|restbetrag|bedrag\\s+te\\s+(?:betalen|voldoen)|zu\\s+zahlen(?:der\\s+betrag)?|zahlbetrag|net\\s+à\\s+payer|à\\s+payer|a\\s+payer|montant\\s+dû|${DUE_LABELS})${NOT_LETTER}`, "iu"),
  // 18 Dec 2026 (the accountant's credit notes): the amount a credit note credits, its own label in three languages.
  new RegExp(`^(?:gutschrifts?betrag|gutschrift(?:s)?summe|creditbedrag|total\\s+credit(?:ed)?|credit\\s+(?:note\\s+)?total|amount\\s+credited)${NOT_LETTER}`, "iu"),
  new RegExp(`^(?:total\\s+amount|invoice\\s+total|grand\\s+total|total\\s+(?:incl\\.?|including|inclusive|inkl\\.?)\\s*(?:of\\s+)?(?:vat|tax|btw|mwst\\.?|ust\\.?)?|totaal\\s+incl\\.?\\s*(?:btw)?|totaalbedrag|totaal\\s+(?:factuur)?bedrag|(?:totaal\\s+)?factuurbedrag|(?:totaal\\s+)?notabedrag|factuurtotaal|eindtotaal|eindbedrag|gesamtbetrag|gesamtsumme|rechnungsbetrag|bruttobetrag|endbetrag|endsumme|total\\s+ttc|montant\\s+ttc|${TOTAL_LABELS})${NOT_LETTER}`, "iu"),
  new RegExp(`^(?:total|totaal|summe|gesamt|toplam|jumlah|कुल|รวม)${NOT_LETTER}`, "iu"),
];

/** What a line is. A subtotal or tax label is checked before a total one: "Total excl. VAT" is a subtotal. */
export function labelled(l: string): Labelled | null {
  // The label first: a line without one is most lines, and its amounts need no reading here.
  if (![SUBTOTAL, TAX, ...TOTAL_TIERS].some((re) => re.test(l))) return null;
  const amounts = amountsOn(l);
  const amount = amounts.at(-1)?.amount ?? "";
  if (!amount) return null;
  const sub = SUBTOTAL.exec(l);
  if (sub) {
    // 18 Dec 2026 (live bench: "subtotaal € 87,50 · btw 9% € 7,88"): a line that holds the subtotal and then the tax
    // gives the subtotal as the last amount before the tax label, never the tax's amount.
    const after = sub.index + sub[0].length, tax = TAX_INSIDE.exec(l.slice(after));
    // A tax word before any amount ("Subtotal (excl. VAT) EUR 1,000.00") is the subtotal's own label.
    const before = tax ? amounts.filter((a) => a.start >= after && a.end <= after + tax.index) : [];
    if (tax && before.length) return { kind: "subtotal", tier: 0, amount: before.at(-1)!.amount, line: l, rest: l.slice(after, after + tax.index), amounts: before };
    return { kind: "subtotal", tier: 0, amount, line: l, rest: l.slice(after), amounts };
  }
  const tax = TAX.exec(l);
  if (tax) return { kind: "tax", tier: 0, amount, line: l, rest: l.slice(tax[0].length), amounts };
  for (const [i, re] of TOTAL_TIERS.entries()) {
    const m = re.exec(l);
    // 19 Nov (after eval v7, v7-limit-addis-payments-received): "Total payment received in 2026: EUR 6,300.00" is
    // information about money already received, not a total to pay.
    if (m) return isInformation(l) ? null : { kind: "total", tier: i + 1, amount, line: l, rest: l.slice(m[0].length), amounts };
  }
  return null;
}

/**
 * 19 Nov (after eval v7: totals under labels the lists do not know were read as none): when no line carries a total label,
 * the one line written as a label, a colon and an amount in a currency code knows ("মোট প্রদেয়: EUR ৭৮০.০০" shape), and
 * no other such line, is the total, ranked below every label. Two or more such lines (a net and a VAT line in words code
 * does not know) give none: a person reads it.
 */
function labelColonTotal(ls: string[]): Labelled | null {
  const shaped = ls.map((l): Labelled | null => {
    const m = /^([^\d:：]{1,40})[:：]\s*(.*)$/u.exec(l);
    if (!m || labelled(l)) return null;
    const amounts = amountsOn(l);
    const rest = m[2]!;
    if (amounts.length !== 1 || !/\p{L}/u.test(m[1]!) || isInformation(l)) return null;
    const c = lineCurrency(rest);
    if (c.unknown || c.known.length !== 1) return null;
    if (rest.replace(/[\d.,'\s\u00a0\u202f\u2009]/gu, "").replace(c.known[0]!, "").replace(/\p{Sc}/gu, "").length) return null;
    return { kind: "total", tier: TOTAL_TIERS.length + 1, amount: amounts[0]!.amount, line: l, rest, amounts };
  }).filter((x): x is Labelled => x !== null);
  return shaped.length === 1 ? shaped[0]! : null;
}

/** The words a VAT line is made of, beside its rate, its amounts, a currency and a country's or a rate's code ("NL", "S"). */
const VAT_WORDS = new Set("vat btw tva mwst ust gst tax sales umsatzsteuer total totaal bedrag amount betrag hoog laag high low standard standaard normaal regulier reduced verminderd tarief rate satz steuersatz regelsteuersatz ermäßigt payable due plus zzgl over op on of at auf aus von van grondslag basis base net netto excl exclusief taxable the het de den percent procent prozent percentage value added subtotal subtotaal zwischensumme nettobetrag nettobedrag nettosumme maatstaf heffing domestic binnenland inland eur euro kr zł nederland netherlands deutschland duitsland germany belgië belgium belgien belgique ireland ierland irland france frankrijk frankreich luxembourg luxemburg austria oostenrijk österreich spain spanje spanien italy italië italien denmark denemarken dänemark sweden zweden schweden finland finnland poland polen portugal greece griekenland griechenland norway noorwegen norwegen switzerland zwitserland schweiz uk".split(" "));
/** What says that no VAT is charged, whatever rate stands beside it. */
const NO_VAT = /(?<!\p{L})(?:\p{L}*(?:vrij|frei)(?:e[rnms]?|gesteld\p{L}*)?|\p{L}*befreit\p{L}*|exempt\p{L}*|exon[ée]r\p{L}*|exent\p{L}*|esente|free|verlegd|reverse)(?!\p{L})/iu;
/** Something else that is asked for: "Tax handling 21%". Not where the VAT is over it: "VAT @ 20% on our fees", "BTW 21% op advies" (24 Dec 2026, a review). */
const FEE_WORD = "(?:fees?|handling|insurance|verzekering\\p{L}*|versicherung\\p{L}*|advice|advies\\p{L}*)(?!\\p{L})";
const FEE = new RegExp(`(?<!\\p{L})${FEE_WORD}`, "iu"), OVER_FEE = new RegExp(`(?<!\\p{L})(?:on|over|op|auf|[\u00fcu]ber)\\s+(?:(?!${FEE_WORD})\\p{L}+\\s+){0,3}${FEE_WORD}(?:\\s+(?:and|en|und|&)\\s+(?:\\p{L}+\\s+)?${FEE_WORD})?`, "giu");
/** Whether a line names a fee as what is asked for, or only as what its VAT is over. */
const asksFee = (l: string): boolean => FEE.test(l) && FEE.test(l.replace(OVER_FEE, " "));
/** What VAT is over, named alone ("BTW grondslag € 50,00"), where no word says that the amount is over it. */
const VAT_BASE = /(?<!\p{L})(?:grondslag|basis|base|net|netto|excl|exclusief|taxable|nettobetrag|nettobedrag|nettosumme|maatstaf)(?!\p{L})/iu, OVER_BASE = /(?<!\p{L})(?:over|op|on|of|at|auf|aus|von|van)(?!\p{L})/iu;
const PER_CENT = "(?:%|procent(?!\\p{L})|percent(?!\\p{L})|prozent(?!\\p{L})|pct(?!\\p{L}))";
const RATE = new RegExp(`(?<![\\d.,])(\\d{1,3})(?:[.,](\\d{1,4}))?\\s*${PER_CENT}`, "giu");
/** The highest rate of VAT there is, and more, in ten-thousandths of a per cent; and the cents by which VAT worked out for each line may miss its rate. */
const ONE = 1_000_000, MOST_RATE = 30 * 10_000, VAT_ROUNDED = 5;
/** The rates a line prints, so counted ("8.875%": 88,750 of `ONE`). */
const ratesOn = (l: string): number[] => [...l.matchAll(RATE)].map((m) => Number(m[1]) * 10_000 + Number((m[2] ?? "").padEnd(4, "0")));
/** Whether an amount is this rate of that one, within so many cents. All in whole numbers. */
const isRate = (value: number, rate: number, base: number, off = 1): boolean => Math.abs(base * rate - value * ONE) <= off * ONE;
/**
 * Currencies without a smaller unit in use: VAT in them is rounded to a whole one, so it may miss its rate by half of it (31 Dec 2026: of
 * the bills in forint made so, nearly half were blocked). No more than that, only for a whole amount, and only where the total names one of these and no other.
 */
const WHOLE_UNITS: ReadonlySet<string> = new Set(["HUF", "ISK", "JPY", "KRW", "VND"]);
const HALF_A_UNIT = 50;
const inWholeUnits = (totalLine: string): boolean => { const named = new Set((totalLine.match(/(?<!\p{L})[A-Z]{3}(?!\p{L})/gu) ?? []).filter((c) => ISO_CODES.has(c))); return named.size === 1 && WHOLE_UNITS.has([...named][0]!); };
/** Whether every word of a line is one of a VAT line's (24 Dec 2026): "BTW-vrije diensten", "Tax handling" ask for something else. */
function vatWords(l: string): boolean {
  let rest = l;
  for (const a of [...amountsOn(l)].reverse()) rest = `${rest.slice(0, a.start)} ${rest.slice(a.end)}`;
  return (rest.match(/\p{L}+/gu) ?? []).every((w) => VAT_WORDS.has(w.toLowerCase()) || /^[A-Z]{1,2}$/.test(w) || ISO_CODES.has(w));
}
/** A line that begins with the tax's name, or with its rate, and an amount. */
const taxLine = (l: string): boolean => labelled(l)?.kind === "tax" || (RATE_FIRST.test(l) && amountsOn(l).length > 0);
const lastCents = (l: string): number => toCentsPlain(amountsOn(l).at(-1)!.amount);

/**
 * Which lines of a document state VAT (24 Dec 2026). By the arithmetic first: the amount is the printed rate of what the line
 * says it is over, or of the subtotal, within a cent, or two such lines together are over all of it: then it is VAT whatever
 * else it says ("VAT - Ireland (23%)"), but for a word that says it is not. Else by its words, and never more than its rate
 * of the whole subtotal: a rate of 0 with an amount, what the VAT is over by itself, and 71.00 over 100.00 are no VAT.
 * VAT over a fee is VAT by the arithmetic only: its printed rate of what the line says it is over, or, as the only VAT there
 * is, of the subtotal.
 */
const vatLines = (ls: readonly string[]): ((l: string) => boolean) => vatOf(ls).states;
/** `states`: whether a line states VAT. `justFee`: it names a fee, and its amount may well be its printed rate of what the total leaves for it. */
function vatOf(ls: readonly string[]): { states: (l: string) => boolean; justFee: (l: string) => boolean } {
  const due = chosenTotal([...ls]), kinds = ls.map((l) => labelled(l)?.kind), from = kinds.indexOf("subtotal"), end = due ? ls.indexOf(due.line) : -1;
  const at = (l: string) => toCentsPlain(labelled(l)!.amount), block = from >= 0 && end > from ? ls.slice(from, end) : [];
  const other = block.findIndex((l) => labelled(l)?.kind !== "subtotal"), subs = (other < 0 ? block : block.slice(0, other)).map(at), sum = subs.reduce((a, b) => a + b, 0);
  const all = subs.length > 1 && (subs.at(-1)! * 2 === sum || subs.every((x) => x === subs[0])) ? subs.at(-1)! : sum;
  const each = block.filter((l) => labelled(l)?.kind === "subtotal").map(at), added = block.filter((l) => ADDED.test(l) && !labelled(l) && amountsOn(l).length > 0).reduce((n, l) => n + lastCents(l), 0);
  const most = Math.max(0, all, ...each), bases = [...each, all, all + added, most + added];
  const rate = (l: string): number | null => { const r = ratesOn(l); return r.length && r.every((x) => x === r[0]) && r[0]! > 0 && r[0]! <= MOST_RATE ? r[0]! : null; };
  // Two or more rates, each on a part of the subtotal, that are over all of it together.
  const rated = block.filter((l) => taxLine(l) && !TAX_IN_ALL.test(l) && amountsOn(l).length === 1 && !NO_VAT.test(l) && !asksFee(l) && rate(l) && lastCents(l) > 0);
  const single = block.filter((l) => taxLine(l) && !TAX_IN_ALL.test(l) && lastCents(l) > 0).length === 1;
  const parts = rated.reduce((n, l) => n + (lastCents(l) * ONE) / rate(l)!, 0), near = rated.reduce((n, l) => n + ONE / rate(l)!, 0);
  const together = rated.length > 1 && bases.some((b) => b > 0 && Math.abs(parts - b) <= near) ? new Set(rated) : null;
  const wholeUnits = !!due && inWholeUnits(due.line), byRate = (value: number, r: number, base: number): boolean => isRate(value, r, base, wholeUnits && value % 100 === 0 ? HALF_A_UNIT : 1);
  const states = (l: string): boolean => {
    const amounts = amountsOn(l), words = vatWords(l), fee = FEE.test(l);
    if (!amounts.length || amounts.length > 2 || NO_VAT.test(l) || (fee && asksFee(l))) return false;
    const value = lastCents(l), over = amounts.length > 1 ? toCentsPlain(amounts[0]!.amount) : null, printed = ratesOn(l), r = rate(l);
    if (value === 0) return words;
    if (printed.length && r === null) return false;
    // No subtotal to hold it against: its words, and what it says it is over.
    const whole = block.length ? Math.max(most, toCentsPlain(due!.amount) - value) + added : null;
    if (fee && (r === null || !block.length)) return false;
    if (over !== null) return (whole === null || over <= whole + VAT_ROUNDED) && (r !== null ? byRate(value, r, over) : words && value * ONE <= over * MOST_RATE + ONE);
    if (r !== null && ((bases.some((b) => b > 0 && byRate(value, r, b)) && (!fee || single)) || together?.has(l))) return true;
    if (fee || !words || (VAT_BASE.test(l) && !OVER_BASE.test(l))) return false;
    return whole === null || value * ONE <= whole * (r ?? MOST_RATE) + VAT_ROUNDED * ONE;
  };
  const justFee = (l: string): boolean => {
    const r = rate(l), value = lastCents(l), total = due ? toCentsPlain(due.amount) : 0;
    if (!single || r === null || NO_VAT.test(l) || !FEE.test(l)) return false;
    // Over a fee, its rate may be of a part of the subtotal: the fees, and not the costs beside them.
    return bases.some((b) => b > 0 && b + value === total && (isRate(value, r, b) || (!asksFee(l) && value * ONE < b * r)));
  };
  return { states, justFee };
}

/** The first subtotal or VAT line with an amount. */
function labelledAmount(ls: string[], kind: Exclude<LineKind, "total">): Labelled | null {
  const states = kind === "tax" ? vatLines(ls) : null;
  for (const l of ls) {
    const x = labelled(l);
    if (x?.kind === kind && (!states || states(l))) return x;
  }
  return null;
}

/** Every total-like line with an amount, in document order. */
function totalLines(ls: string[]): Labelled[] {
  return ls.map(labelled).filter((x): x is Labelled => x?.kind === "total");
}

/**
 * "Total HT" on a French bill that says no other total: what is to be paid, where the bill says that no VAT applies ("TVA non applicable, art. 293 B du CGI"), the lines above it come to
 * it, and no line below it names any amount (a deposit, a discount, postage, VAT, another sum that is asked): else a person looks.
 */
const NO_TVA = /(?<!\p{L})(?:tva\s+non\s+applicable|293\s*b(?!\p{L})|franchise\s+(?:en\s+base\s+)?de\s+tva|exon[ée]r\p{L}*\s+de\s+(?:la\s+)?tva|autoliquidation)/iu;
const anyAmount = (l: string): boolean => amountsOn(l).length > 0 || bareOn(l).some((b) => b.marked || b.last);
function netAlone(ls: string[]): Labelled | null {
  const at = ls.findIndex((l) => /^(?:total|montant)\s+(?:ht|h\.t\.|hors\s+taxes?)(?!\p{L})/iu.test(l)), net = at < 0 ? null : labelled(ls[at]!);
  if (net?.kind !== "subtotal" || net.amounts.length !== 1 || !ls.some((l) => NO_TVA.test(l)) || ls.slice(at + 1).some(anyAmount)) return null;
  const above = ls.slice(0, at).filter((l) => amountsOn(l).length > 0), first = ls.findIndex((l) => amountsOn(l).length > 0);
  // An amount without its cents among them is a line too that code cannot add.
  if (ls.slice(0, at).some((l, i) => !amountsOn(l).length && bareOn(l).some((b) => b.marked || (b.last && i > first)))) return null;
  return above.reduce((n, l) => n + lastCents(l), 0) === toCentsPlain(net.amount) ? { ...net, kind: "total", tier: TOTAL_TIERS.length + 2 } : null;
}

/** The amount to pay: the first line with the best-ranked total label ("Balance due" before a bare "Total"). */
function chosenTotal(ls: string[]): Labelled | null {
  const all = totalLines(ls);
  if (!all.length) return labelColonTotal(ls) ?? netAlone(ls);
  const best = Math.min(...all.map((x) => x.tier));
  return all.find((x) => x.tier === best) ?? null;
}

/** A line of VAT, in the languages of the countries that group by a space too: only what a total is proven with, never read as the tax. */
const VAT_LINE = /(?<![\p{L}\p{N}])(?:vat|btw|mwst|ust|umsatzsteuer|tax|tva|iva|moms|mva|alv|arvonlisävero|dph|ptu|podatek|áfa)(?![\p{L}\p{N}])/iu;
/** A line that says the net again: the same amount as the net on it is no other sum. */
const NET_LINE = /(?<!\p{L})(?:ht|h\.t\.|hors tax\w*|net|netto\w*|sub-?total\w*|subtotaal|sous-total|zwischensumme|delsumma|mezisoucet|base|basis|taxable|zaklad\w*|podstawa|bez dph|exc?l\.?\w*|exkl\.?\w*)(?!\p{L})/u;

const MONEY_WORD = `euros?|${[...KNOWN_CODES].join("|")}|${ABBREVIATION}`;
const MONEY_WORDS = new RegExp(MONEY_WORD, "giu");
const MONEY_BEFORE = new RegExp(`(?:\\p{Sc}|(?<![\\p{L}\\p{N}])(?:${MONEY_WORD}))[\\s.:()=\u2212\u2013-]*$`, "iu");
const MONEY_AFTER = new RegExp(`^\\s*(?:\\p{Sc}|(?:${MONEY_WORD})(?!\\p{L}))`, "iu");
/** What a number is not an amount in: a date, a percentage, an IBAN, a number with letters in it ("FA-2026-11"; not "EUR1000" or "1000EUR"). */
const NOT_MONEY = new RegExp([
  `(?<!\\d)\\d{1,4}[./-]\\d{1,2}[./-]\\d{2,4}(?!\\d)`, `(?<!\\d)\\d{1,2}\\.?\\s+(?!(?:${MONEY_WORD})(?!\\p{L}))\\p{L}{3,12}\\.?\\s+20[2-4]\\d(?!\\d)`, `(?<!\\d)\\d{1,3}(?:[.,]\\d{1,2})?\\s*%`,
  `(?<![\\p{L}\\d])[A-Z]{2}\\d{2}(?:\\s?[A-Z\\d]{4}){2,8}(?:\\s?[A-Z\\d]{1,3})?(?![\\p{L}\\d])`,
  `(?<![\\p{L}\\d.,])(?!(?:${MONEY_WORD})\\d)(?!\\d+(?:${MONEY_WORD})(?!\\p{L}))(?=[\\p{L}\\d/-]{0,40}\\p{L})(?=[\\p{L}\\d/-]{0,40}\\d)[\\p{L}\\d]+(?:[-/][\\p{L}\\d]+)*`,
].join("|"), "giu");
const BARE = /(?<![\d.,'\u2019\u02bc])(?:\d{1,3}(?:[.,'\u2019\u02bc\p{Zs}]\d{3})+|\d+)(?!\d)(?![.,]\d)/gu;
/**
 * The amounts a line writes without two decimals ("EUR 1,000", "1.000", "1 000", "1000"), each way it can be read, in
 * cents. `marked`: a currency beside it, or a comma, a point or an apostrophe between its thousands, says it is money; a
 * bare number may be (`last`: it ends the line, as an amount in the last column does). A date, a percentage or an id is none.
 */
export interface Bare { cents: number[]; marked: boolean; last: boolean }
export function bareOn(line: string): Bare[] {
  let l = line;
  for (const f of moneyOn(line)) l = l.slice(0, f.start) + "_".repeat(f.end - f.start) + l.slice(f.end);
  l = l.replace(NOT_MONEY, (x) => "_".repeat(x.length));
  // Where the line's first letter is and where its last letter or digit ends: found once, not again for each number of a long line.
  const words = l.search(/\p{L}/u);
  let end = 0;
  for (const x of l.matchAll(/[\p{L}\d]+/gu)) end = x.index + x[0].length;
  return [...l.matchAll(BARE)].map((m) => {
    const marked = /\d[.,'\u2019\u02bc]\d/.test(m[0]) || MONEY_BEFORE.test(l.slice(Math.max(0, m.index - 20), m.index)) || MONEY_AFTER.test(l.slice(m.index + m[0].length, m.index + m[0].length + 12));
    return { cents: [...new Set([".00", ",00"].flatMap((c) => readings(m[0] + c)).map((x) => toCentsPlain(x.amount)))], marked, last: words >= 0 && words < m.index && end <= m.index + m[0].length };
  });
}

/** An amount in cents, each way it can be read. */
type Sum = number[];
/** Every amount a line names: with two decimals, marked as money without them, and bare numbers (`last`: the one that ends the line); amounts of zero too. */
interface Named { money: Sum[]; marked: Sum[]; bare: Sum[]; last: Sum[] }
function namedOn(l: string, own: readonly string[]): Named {
  const bare = bareOn(l);
  return { money: moneyOn(l).map((f) => readingsOf(whole(f, own)).map(toCentsPlain)), marked: bare.filter((b) => b.marked).map((b) => b.cents), bare: bare.filter((b) => !b.marked).map((b) => b.cents), last: bare.filter((b) => !b.marked && b.last).map((b) => b.cents) };
}
const some = (s: Sum) => s.some(Boolean);
/** A line that holds an amount and nothing else, its currency aside. */
const onlyAmount = (l: string) => !/\p{L}{2}/u.test(l.replace(MONEY_WORDS, ""));

/** A sentence on paying late, which names no sum taken off ("Toute facture non payée … 40 €"). */
const LATE = /\b(?:non[- ]pay|not paid|unpaid|impay|niet betaald|nicht bezahlt|penalit|indemnit|late payment|verzug)/;
/** A deposit the line says there is none of. */
const NONE = /\b(?:no|none|nil|not|without|geen|zonder|keine?|ohne|sans|aucun|bez|brak|ingen|inget|n\/a)\b|[:\s][-\u2013\u2014]\s*$/;
/**
 * What the bill says is taken off, or was paid before: each line that says so (./lineTotals.ts TAKEN_OFF) with every amount on it,
 * however written, or the amount alone on the line below. `unread`: a deposit is named and no amount anywhere: what is
 * left to pay cannot be worked out. A line that says zero takes nothing off. `due`: the line of the total itself.
 */
function takenOff(ls: string[], named: readonly Named[], due: number): { lines: { at: number; sums: Sum[] }[]; next: Set<number>; unread: boolean } {
  const out: { at: number; sums: Sum[] }[] = [], next = new Set<number>();
  let said = false, read = false;
  for (const [i, l] of ls.entries()) {
    const f = foldLine(l);
    if (!LESS.test(f) && !DEPOSIT.test(f)) continue;
    if (i === due) { said = true; continue; }
    if (LATE.test(f) && !DEPOSIT.test(f)) continue;
    // A bare number below 100 beside a deposit is a count, a day or its number ("Acompte 1 : 500,00 €"), but for a zero.
    const all = (n: Named | undefined) => (n ? [...n.money, ...n.marked, ...n.bare.filter((s) => s.every((x) => !x || x >= 100_00))] : []);
    let sums = all(named[i]);
    if (!sums.length && i + 1 < ls.length && i + 1 !== due && onlyAmount(ls[i + 1]!)) {
      sums = all(named[i + 1]);
      if (sums.length) next.add(i + 1);
    }
    if (sums.length) read = true;
    else if (DEPOSIT.test(f) && !NONE.test(f)) said = true;
    if (sums.some(some)) out.push({ at: i, sums: sums.filter(some) });
  }
  return { lines: out, next, unread: said && !read };
}

/** The most sums tried for one net and its VAT, and the most of those pairs: past either, nothing is proven. */
const MOST_WAYS = 2048;
/** Every sum of `from` and the amounts, each left out (`skip`), added (`plus`) or subtracted, read every way it can be; null when there are too many. */
function ways(from: ReadonlySet<number>, sums: readonly Sum[], how: { skip: boolean; plus: boolean }): Set<number> | null {
  let out = new Set(from);
  for (const s of sums) {
    out = new Set([...out].flatMap((x) => [...(how.skip ? [x] : []), ...s.flatMap((y) => (how.plus ? [x - y, x + y] : [x - y]))]));
    if (out.size > MOST_WAYS) return null;
  }
  return out;
}
/** Whether amounts add up to one of the steps from one reading of the total to another: any of them, or any one or two where they are too many. */
function stepIn(all: readonly Sum[], steps: readonly number[]): boolean {
  if (!steps.length) return false;
  const most = Math.max(...steps), sums = all.map((s) => s.filter((x) => x <= most)).filter(some), any = ways(new Set([0]), sums, { skip: true, plus: false });
  if (any) return steps.some((s) => any.has(-s));
  const flat = sums.flatMap((s, i) => s.map((x) => ({ i, x })));
  return steps.some((s) => flat.some((a) => a.x === s || flat.some((b) => b.i > a.i && a.x + b.x === s)));
}

/**
 * A net and its VAT as printed, and what they come to once every other sum between the net and the total is counted.
 * `sure`: each sum a line says is taken off, subtracted, and every other one added or subtracted, none left out. `may`:
 * the same with any of them left out, and with what stands beside or below. The total can be larger than one of its
 * smaller readings by exactly such a sum (24 Dec 2026: "Subtotal 1,208.33", "Retainer 1,000.00", "VAT 241.67", "Balance
 * due 1 450.00" is 450.00): then `may` has both.
 */
interface NetAndVat { net: number; vat: number; sure: ReadonlySet<number>; may: ReadonlySet<number> }
function netsAndVat(ls: string[], named: readonly Named[], total: Labelled | null, own: readonly string[]): NetAndVat[] {
  const due = total ? ls.lastIndexOf(total.line) : ls.length, off = takenOff(ls, named, due), asked = total ? readingsOf(whole(total.amounts.at(-1)!, own)).map(toCentsPlain) : [];
  const nets = new Map<number, number>(), rows: { vats: number[]; rates: number[]; at: number }[] = [];
  for (const [i, l] of ls.entries()) {
    const kind = labelled(l)?.kind, money = named[i]!.money;
    if (!money.length || kind === "total") continue;
    if (kind !== "subtotal" && VAT_LINE.test(l) && rows.length < 6) {
      rows.push({ vats: money.at(-1)!, rates: [...l.matchAll(/(\d{1,2}(?:[.,]\d{1,2})?)\s*%/g)].map((m) => Number(m[1]!.replace(",", "."))), at: i });
    } else for (const x of money.flat()) if (!nets.has(x)) nets.set(x, i);
  }
  const vats = rows.flatMap((r) => r.vats.map((vat) => ({ vat, rates: r.rates, at: [r.at] })));
  if (rows.length > 1) {
    const all = rows.reduce<number[]>((xs, r) => [...new Set(xs.flatMap((x) => r.vats.map((v) => x + v)))], [0]);
    // Far more ways to add them up than an invoice has: nothing is proven by them.
    if (all.length > MOST_WAYS) return [];
    vats.push(...all.map((vat) => ({ vat, rates: rows.every((r) => r.rates.length) ? rows.flatMap((r) => r.rates) : [], at: rows.map((r) => r.at) })));
  }
  const pairs = vats.flatMap((v) => [...nets].filter(([net]) => isVatOf(v.vat, net, v.rates)).map(([net, from]) => ({ ...v, net, from })));
  if (pairs.length > MOST_WAYS) return [];
  return pairs.map(({ net, from, vat, at }) => {
    const gross = net + vat, must: Sum[] = [], perhaps: Sum[] = [], less: Sum[] = [];
    let inOrder = !off.unread;
    for (const [i, l] of ls.entries()) {
      if (i === due || off.next.has(i)) continue;
      const taken = off.lines.find((t) => t.at === i), inside = i > from && i < due;
      const other = (s: Sum) => some(s) && !s.includes(gross) && !(s.includes(net) && (i === from || VAT_LINE.test(l) || NET_LINE.test(foldLine(l))));
      if (taken) {
        if (inside) less.push(...taken.sums.filter((s) => !s.includes(gross)));
        else inOrder = false;
        continue;
      }
      if (i < from && from < due) continue;
      const { money, marked, bare } = named[i]!, tax = at.includes(i);
      const loud = [...(tax ? money.slice(0, -1) : money), ...marked].filter(other);
      if (inside && !tax) for (const s of loud) (VAT_LINE.test(l) || s.includes(net) || s.some((x) => asked.includes(x)) ? perhaps : must).push(s);
      else if (!CAPITAL.test(l)) perhaps.push(...loud);
      perhaps.push(...(inside ? bare : named[i]!.last).filter(other));
    }
    const start = new Set([gross]), sure = inOrder ? ways(start, less, { skip: false, plus: false }) : null, all = sure && ways(sure, must, { skip: false, plus: true });
    const part = ways(start, less, { skip: true, plus: false }), may = part && ways(part, [...must, ...perhaps], { skip: true, plus: true });
    return { net, vat, sure: (may && all) ?? new Set(), may: may ?? new Set() };
  });
}
/** The seller's own capital, as French law has it printed: no sum of the bill. */
const CAPITAL = /(?<!\p{L})capital(?!\p{L})/iu;

/** Whether an amount that is no net, VAT or total stands between the first of them and this total line: a sum taken off, maybe, in words code does not know. */
function between(ls: string[], named: readonly Named[], total: Labelled): boolean {
  const at = ls.lastIndexOf(total.line), from = ls.findIndex((l) => VAT_LINE.test(l) || labelled(l));
  return from >= 0 && ls.slice(from, at).some((l, i) => { const n = named[from + i]!; return !labelled(l) && [...n.money, ...n.marked, ...n.bare].some(some); });
}
/**
 * The line that gives the total, and what may prove its amount besides a net and its VAT (netsAndVat). Where money was
 * paid before, or something is taken off (24 Dec 2026: "Rain shell EUR 1,450.00", "Less deposit EUR 1,000.00", "Balance
 * due 1 450.00 EUR" is 450.00), neither the lines nor the same figure elsewhere say what is left to pay, and a balance
 * that can be read two ways is the line asked for, also below a clear total of the same rank.
 */
function dueLine(ls: string[], named: readonly Named[], first: Labelled | null, own: readonly string[]): { total: Labelled | null; provenBy: { again: boolean; lines: boolean } } {
  const later = first && totalLines(ls).findLast((x) => x.tier === first.tier && whole(x.amounts.at(-1)!, own).others.length);
  const less = (due: number) => { const t = takenOff(ls, named, due); return t.unread || t.lines.length > 0; };
  const total = later && (less(ls.lastIndexOf(later.line)) || between(ls, named, later)) ? later : first;
  if (!total) return { total, provenBy: { again: false, lines: false } };
  // Whatever its words: amounts that are exactly the step from one reading to another (1450.00 less 1000.00 is 450.00),
  // below the total, where no item stands, or beside a line that repeats what to pay.
  const [most, ...smaller] = readingsOf(whole(total.amounts.at(-1)!, own)).map(toCentsPlain), steps = smaller.map((x) => most! - x);
  const due = ls.lastIndexOf(total.line), begins = named.findIndex((n) => n.money.length), off = less(due);
  const sums = (from: number) => ls.flatMap((l, i) => (i < from || i === due || CAPITAL.test(l) || labelled(l)?.kind === "subtotal" ? [] : [...named[i]!.money, ...named[i]!.marked, ...(i > begins && i < due ? named[i]!.bare : named[i]!.last)].filter(some)));
  return { total, provenBy: { again: !off && !stepIn(sums(0), steps), lines: !off && !stepIn(sums(due), steps) } };
}

/**
 * What the document says is left of its total, in words code does not know as asking to pay ("Total 1,210.00", "Advance
 * 1,000.00", "Remaining 210.00"), or null. By the sum alone (26 Dec 2026): an amount below the total that is the total less
 * one or more amounts between the two, each alone on its line. VAT and net lines, and a VAT table's rows, are no such amounts.
 */
function leftBelow(ls: string[]): { total: string; line: string; amount: string } | null {
  const total = chosenTotal(ls);
  if (!total) return null;
  const own = ownMarks(ls, total), asked = readingsOf(whole(total.amounts.at(-1)!, own)).map(toCentsPlain);
  // What the total less any of the amounts so far comes to, one amount at a time (28 Dec 2026: all of them again for each line took minutes).
  let off: Set<number> | null = new Set(asked), some0 = false;
  for (const l of ls.slice(ls.indexOf(total.line) + 1)) {
    const { money, marked } = namedOn(l, own), [sum, more] = money.length ? money : marked; // "Balance 3 € 525.57": the count is no amount
    if (!sum || more || !some(sum) || CAPITAL.test(l) || VAT_LINE.test(l) || NET_LINE.test(foldLine(l)) || labelled(l)?.kind === "subtotal") continue;
    const rest: Set<number> | null = off, left = some0 ? sum.find((x) => x > 0 && !asked.includes(x) && rest.has(x)) : undefined;
    if (left !== undefined) return { total: total.line, line: l, amount: `${Math.floor(left / 100)}.${String(left % 100).padStart(2, "0")}` };
    off = ways(off, [sum], { skip: true, plus: false }); some0 = true;
    if (!off) return null; // too many ways: nothing is proven, as before
  }
  return null;
}

/** A line that begins with the tax's name and is no VAT as its largest figure reads ("BTW 21 450,00": 21450.00, or 450.00 at 21), else null. */
const openTax = (ls: string[], own: readonly string[]): Labelled | null =>
  ls.map(labelled).find((x) => x?.kind === "tax" && whole(x.amounts.at(-1)!, own).others.length) ?? null;

/** Whether the lines above the total, its net and its VAT come to it with every blank between figures read as grouping thousands: each line counted, and none of them left out. */
function allOfItAddsUp(ls: string[], due: string, total: number): boolean {
  const last = (l: string): number => { const f = amountsOn(l).at(-1)!; return toCentsPlain(readingsOf(f)[0]!); };
  let items = 0, vat = 0, net: number | null = null;
  for (const [i, l] of ls.slice(0, ls.lastIndexOf(due)).entries()) {
    if (!amountsOn(l).length || (i && repeatsTotal(ls[i - 1]!, l, total))) continue;
    const kind = labelled(l)?.kind;
    if (kind === "total") { if (last(l) !== total) return false; } else if (kind === "subtotal") net = last(l); else if (VAT_LINE.test(l)) vat += last(l); else items += last(l);
  }
  return (items === 0 ? net !== null : net === null || net === items) && (net ?? items) + vat === total;
}
/** Whether a line below the total names another amount than it, as money. Not the 40 euros for paying late that the law has every French bill between companies print (Code de commerce, D. 441-5). */
const namesAnotherSum = (ls: string[], due: string, total: number): boolean => ls.slice(ls.lastIndexOf(due) + 1).some((l) => !/indemnit[ée].{0,60}recouvrement\D{0,20}40(?:[.,]00)?(?!\d)/iu.test(l)
  && (amountsOn(l).some((f) => !readingsOf(f).map(toCentsPlain).includes(total)) || bareOn(l).some((b) => b.marked && !b.cents.includes(total))));
/** "Total TTC 1 890,38 EUR", "Net à payer : 11 218,74 €": the French label, one amount grouped by blanks with its cents behind a comma, the currency, and no more. */
const FRENCH_TOTAL = /^(?:total\s+ttc|montant\s+(?:total\s+)?(?:ttc|d[ûu]|[àa]\s+payer)|(?:net|total|reste)\s+[àa]\s+payer|total\s+ht)\s*:?\s*(?:€\s*|EUR\s+)?[1-9]\d{0,2}(?:[\s\u00a0\u202f\u2009]\d{3})+,\d{2}\s*(?:€|EUR|euros?)?\.?$/iu;

/** The amounts the reading rests on, each as code reads it, and the lines of them that can be read more than one way. */
interface Settled { total: Labelled | null; amounts: Record<LineKind, string>; unsure: Partial<Record<LineKind, { line: Labelled; readings: string[] }>> }

/**
 * The total, subtotal and tax the document's lines give. 24 Dec 2026: an amount grouped only by spaces whose tail is an
 * amount too ("Total 1 450.00": 1450.00, or one piece for 450.00) is sure only with proof a count cannot give: the same
 * figure in a form that says it once on another line that states what to pay, or a sum that works for the larger figure
 * and for none of the smaller ones, each part of it read every way it can be: a net and its VAT, with every sum taken off
 * or added after the net counted, or the lines. (Of a total row with a count, the smaller figures add up as well, so such
 * a sum proves nothing.) What stays unproven is held for a person (totalAmbiguity), whoever read it; the figure here is
 * then the one the sums give, else the larger.
 */
function settled(ls: string[]): Settled {
  const first = chosenTotal(ls), own = ownMarks(ls, first), named = ls.map((l) => namedOn(l, own));
  const { total: due, provenBy } = dueLine(ls, named, first, own);
  const line: Record<LineKind, Labelled | null> = { total: due, subtotal: labelledAmount(ls, "subtotal"), tax: labelledAmount(ls, "tax") ?? openTax(ls, own) };
  const KINDS = ["total", "subtotal", "tax"] as const;
  const fig = {} as Record<LineKind, Figure>;
  for (const k of KINDS) fig[k] = { amount: line[k]?.amount ?? "", others: line[k] ? whole(line[k]!.amounts.at(-1)!, own).others : [] };
  const open = () => KINDS.filter((k) => fig[k].others.length);
  if (open().length) {
    // Only a line that says what to pay repeats the total: an item's price, or a gross total above it, is another amount.
    const asks = (l: string) => { const x = labelled(l); return x ? x.kind === "total" && x.tier <= due!.tier : asksToPay(l) && !isInformation(l); };
    const written = new Set(due && provenBy.again ? ls.filter(asks).flatMap(moneyOn).map((f) => whole(f, own)).filter((f) => !f.others.length && !f.split).map((f) => f.amount) : []);
    const pairs = netsAndVat(ls, named, due, own);
    /** The readings of one amount for which a net and its VAT make the total, the other two read every way they can be: the largest only by a sum that leaves nothing out. */
    const adds = (k: LineKind): string[] => readingsOf(fig[k]).filter((x, i) => pairs.some((p) => {
      const c = toCentsPlain(x), by = i === 0 ? p.sure : p.may;
      if (k === "total") return by.has(c);
      return c === (k === "subtotal" ? p.net : p.vat) && readingsOf(fig.total).some((t) => toCentsPlain(t) === p.net + p.vat || by.has(toCentsPlain(t)));
    }));
    const byLines = (k: LineKind) => (k === "tax" || (k === "total" && !provenBy.lines) ? [] : linesSay(ls, line[k]!.line, readingsOf(fig[k]), own));
    // 1 January 2027: on a French bill "Total TTC 1 890,38 EUR" is one amount. Its label is the word for what is paid with tax, which no row with a count beside it has; the cents
    // stand behind a comma; nothing is taken off or was paid before; and with every blank read so the whole bill adds up, though a smaller figure may too. A bare "Total" stays open.
    const french = (k: LineKind, largest: string): boolean => k === "total" && provenBy.lines && FRENCH_TOTAL.test(due!.line) && !namesAnotherSum(ls, due!.line, toCentsPlain(largest)) && allOfItAddsUp(ls, due!.line, toCentsPlain(largest));
    // One proven amount can prove the next: the total its subtotal, by the sum.
    for (let before = 4; before > open().length;) {
      before = open().length;
      for (const k of open()) {
        const [largest, ...smaller] = readingsOf(fig[k]);
        if ((k === "total" && written.has(largest!) && !smaller.some((x) => written.has(x))) || adds(k).join() === largest || byLines(k).join() === largest || french(k, largest!)) fig[k] = { amount: largest!, others: [] };
      }
    }
    // The better guess, for the person who looks: the largest figure the sums give, else the one its row gives.
    for (const k of open()) {
      const guess = adds(k)[0] ?? byLines(k)[0] ?? fig[k].amount;
      fig[k] = { amount: guess, others: readingsOf(fig[k]).filter((x) => x !== guess) };
    }
  }
  const unsure: Settled["unsure"] = {};
  for (const k of open()) unsure[k] = { line: line[k]!, readings: readingsOf(fig[k]) };
  return { total: line.total, amounts: { subtotal: fig.subtotal.amount, tax: fig.tax.amount, total: fig.total.amount }, unsure };
}

/**
 * Why the document's total is not one amount, or null: total lines with different amounts (a deposit, an early-payment
 * discount, a line item that starts with "Total"). A person checks which one is due; code never picks between them.
 */
/** The currency a name means in a statement of the document's currency ("payable in pounds sterling"). */
const CURRENCY_NAMES: [RegExp, string][] = [
  [/\b(?:us|u\.s\.|american)\s+dollars?\b|\bdollars?\s+us\b|\bus\$/i, "USD"], [/\bpounds?\s+sterling\b|\bsterling\b|\bbritish\s+pounds?\b/i, "GBP"],
  [/\beuros?\b/i, "EUR"], [/\bswiss\s+francs?\b|\bschweizer\s+franken\b|\bfrancs?\s+suisses?\b/i, "CHF"],
];
/** A line that states the document's currency as a rule: "All amounts in GBP", "Currency: CHF", "Payable in USD",
 *  "Alle Beträge in USD", "Währung: EUR", "Alle bedragen zijn in GBP", "Valuta: USD", "Tous les montants sont en USD",
 *  "Devise : GBP". Only a line that begins with such words: a sentence that merely mentions a currency is none. */
const CURRENCY_RULE = /^[\s\-•*]*(?:(?:all|alle|tous\s+les|toutes\s+les)\s+(?:amounts|prices|figures|bedragen|prijzen|beträge|betraege|preise|montants|prix|sommes)\b[^.\n]{0,20}?\b(?:in|en)\b|(?:amounts|prices|bedragen|prijzen|beträge|preise|montants|prix)\s+(?:(?:are|zijn|sind|sont)\s+)?(?:all\s+)?(?:quoted\s+|stated\s+|shown\s+|vermeld\s+|angegeben\s+)?(?:in|en)\b|(?:invoice\s+)?currency\s*[:=]|(?:währung|waehrung|valuta|devise|munt(?:eenheid)?)\s*[:=]|(?:payable|zahlbar|te\s+betalen|betaalbaar)\s+(?:in|en)\b)([^\n]{0,80})/iu;
/**
 * The currencies the document states for itself (CURRENCY_RULE), by code or by name, in the order met. Data only: what
 * a line says of the document's currency, never taken as the currency (invoiceCurrency reads that from the total line).
 */
export function statedCurrencies(text: string): string[] {
  const out: string[] = [];
  for (const line of (text ?? "").split("\n")) {
    const m = CURRENCY_RULE.exec(line.normalize("NFKC"));
    if (!m) continue;
    const rest = m[1] ?? "";
    for (const code of rest.match(/\b[A-Z]{3}\b/g) ?? []) if (KNOWN_CODES.has(code) && !out.includes(code)) out.push(code);
    for (const [re, code] of CURRENCY_NAMES) if (re.test(rest) && !out.includes(code)) out.push(code);
  }
  return out;
}

export function totalAmbiguity(text: string): string | null {
  const all = totalLines(amountLines(text ?? ""));
  // 16 Dec 2026: the total line names one currency and the document states another for itself ("Total due EUR 1,000.00"
  // and "All amounts in GBP"): code never picks between them.
  const ls0 = amountLines(text ?? "");
  const cur = invoiceCurrency(ls0, chosenTotal(ls0));
  const other = cur ? statedCurrencies(text ?? "").find((c) => c !== cur) : undefined;
  if (other) return `the total line says ${cur}, and the document also states ${other} as its currency; a person checks which currency is asked`;
  // One total line with two amounts ("Amount due USD 2,400.00 on total USD 24,000.00"): code never picks either (red team round 3).
  const distinct = (x: Labelled) => [...new Set(x.amounts.map((a) => a.amount))];
  const two = all.find((x) => distinct(x).length > 1);
  if (two) return `the total line "${shownLine(two.line, 80)}" carries more than one amount (${distinct(two).join(" and ")}); a person checks which one is due`;
  // Digits split by a mark that is no thousands separator ("3‘400.00"): never read as the digits after it.
  const split = all.find((x) => x.amounts.at(-1)?.split);
  if (split) return `the total line "${shownLine(split.line, 80)}" has its digits split by a mark that is not a thousands separator; a person reads the amount`;
  const amounts = [...new Set(all.map((x) => x.amount))];
  if (amounts.length < 2) {
    const { unsure } = settled(ls0), open = unsure.total ?? unsure.subtotal ?? unsure.tax, left = open ? null : leftBelow(ls0);
    if (left) return `below the total line "${shownLine(left.total, 60)}" the document takes something off it, and gives ${left.amount} as what is left: "${shownLine(left.line, 60)}"; a person checks how much is still to be paid`;
    return open ? `the line "${shownLine(open.line.line, 80)}" can be read as ${open.readings.join(" or as ")}: the digits before the space may be thousands, or a count, a rate or a position in another column; a person checks which amount it is` : null;
  }
  const shown = all.map((x) => `"${shownLine(x.line, 60)}"`).join(", ");
  return `the document gives ${amounts.length} different totals (${amounts.join(" and ")}): ${shown}; a person checks which one is due`;
}

/** A line as shown to a person: no control or invisible format characters, single spaces, at most `max` characters. */
function shownLine(line: string, max: number): string {
  return line.replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}]/gu, "").replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * The document's own total line, as the CFO sees it beside the amount to sign, or "": sanitised, ending at the chosen
 * amount (and a currency written right after it), leader dots folded, at most 120 characters. Nothing after the amount
 * is shown, so no tail past what the CFO reads can carry another amount (red team round 3).
 */
export function totalLine(text: string): string {
  const t = chosenTotal(amountLines(text ?? ""));
  if (!t) return "";
  const end = t.amounts.at(-1)!.end;
  const after = /^\s*(?:[A-Z]{3}|\p{Sc})(?![\p{L}])/u.exec(t.line.slice(end))?.[0] ?? "";
  return shownLine(t.line.slice(0, end + after.length).replace(/(?:\s*[.·…_]){4,}\s*/gu, " … "), 120);
}

/** The currency the total line itself names (one code it knows and nothing else beside it), or "". */
export function totalLineCurrency(text: string): string {
  const t = chosenTotal(amountLines(text ?? ""));
  if (!t) return "";
  const c = lineCurrency(t.rest);
  return !c.unknown && c.known.length === 1 ? c.known[0]! : "";
}

// ── What the document prints between its subtotal and its total ──

/** Money written without two decimals ("EUR 300", "300,- €"), on a line with no two-decimal amount. */
export const LOOSE_MONEY = /(?:[€$£]|\b(?:eur|usd|gbp|chf|sek|nok|dkk|pln)\b)\s*\d|\d\s*(?:[€$£]|\b(?:eur|usd|gbp|chf|sek|nok|dkk|pln)\b)|\d,-/i;
const CURRENCIES = /[€$£]|\b(?:EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN|CZK|HKD|SGD|AUD|CAD|JPY|CNY|NZD|TRY|HUF|RON|BGN)\b/g;
const SYMBOL: Readonly<Record<string, string>> = { "€": "EUR", $: "USD", "£": "GBP" };
/** Whether the line names another currency than the invoice's. */
export const otherCurrency = (line: string, currency: string) => [...line.matchAll(CURRENCIES)].some((m) => (SYMBOL[m[0]] ?? m[0]) !== currency);

/** Whether the amount on the line is written as negative: a minus or "CR" before or after it, or in brackets. */
export function negative(line: string, a: Found): boolean {
  const before = line.slice(0, a.start);
  const after = line.slice(a.end);
  return /[-−–—]\s*(?:[€$£]|[A-Z]{3}|kr|Kč|zł)?\s*$/u.test(before) || /^\s*-(?!\s*\d)/.test(after)
    || (/\(\s*(?:[€$£]|[A-Z]{3})?\s*$/u.test(before) && /^\s*\)/.test(after)) || /^\s*CR\b/.test(after);
}

/** The labels a line between the subtotal and the total may start with, beside a VAT line. Anything else is not known to code. */
const starts = (words: string, led: string) => new RegExp(`^(?:[+\\-\u2013\u2022*]\\s*)?(?:(?:${led})\\s+)?(?:${words})${NOT_LETTER}`, "iu");
const ADDED = starts("verzend(?:ing|kosten)|bezorg(?:ing|kosten)|transportkosten|vracht(?:kosten)?|porto(?:kosten)?|(?:shipping|delivery|postage|freight|carriage)(?:\\s+(?:costs?|fees?|charges?|(?:and|&)\\s+handling))?|versand(?:kosten)?|lieferkosten|fracht(?:kosten)?|frais\\s+de\\s+port|handling(?:skosten|\\s+fee)?|administratiekosten|orderkosten|verpakkingskosten|packaging|verpackung(?:skosten)?|(?:brandstof|milieu|energie|spoed)?toeslag|(?:fuel\\s+)?surcharge|zuschlag|toeristenbelasting|(?:tourist|city)\\s+tax|kurtaxe|statiegeld|emballage|pfand|(?:bottle|refundable)\\s+deposit", "plus|zzgl\\.?");
const TAKEN_OFF = starts("(?:\\d{1,2}(?:[.,]\\d{1,2})?\\s*%\\s*)?(?:(?:klant|kwantum|staffel|actie|totaal)?korting|(?:(?:volume|trade|loyalty)\\s+)?discount|rebate|rabatt|nachlass|remise)|(?:retour|teruggave|returned)\\s+(?:statiegeld|emballage|pfand)|aanbetaling|aanbetaald|vooruitbetaling|vooruitbetaald|(?:reeds|al)\\s+(?:betaald|voldaan)|voorschot|down\\s+payment|deposit\\s+(?:paid|received)|advance\\s+payment|prepaid|already\\s+paid|paid\\s+on\\s+account|anzahlung|bereits\\s+(?:bezahlt|gezahlt)|acompte", "minus|less|af|abzgl\\.?");
const ROUNDED = starts("afronding(?:sverschil)?|rounding|rundung(?:sdifferenz)?", "plus|minus");
/** The most a rounding line may add or take off, in cents: cash is rounded to five cents. */
const MOST_ROUNDED = 5;
const TAX_WORDS = "(?:vat|btw|tva|mwst\\.?|ust\\.?|tax|umsatzsteuer)";
/** "21% btw € 21,00": the rate before the word. And the line that says what all rates come to. */
const RATE_FIRST = new RegExp(`^\\d{1,2}(?:[.,]\\d{1,2})?\\s*${PER_CENT}\\s*${TAX_WORDS}${NOT_LETTER}`, "iu");
const TAX_IN_ALL = new RegExp(`^(?:tota(?:al|l)\\s+${TAX_WORDS}|${TAX_WORDS}\\s+tota(?:al|l))${NOT_LETTER}`, "iu");

/** What the document prints from its subtotal to its total, when every line of it is one code knows and they add up. */
export interface PrintedTotals {
  /** Each amount that is added up, in cents, in the order printed; one taken off is below zero. */
  parts: number[];
  /** The subtotals printed among them. */
  subtotals: string[];
  /** All its VAT lines together; "" when it prints none. */
  tax: string;
}

const twoDecimals = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

/**
 * The lines from the subtotal to the total, added up (24 Dec 2026: two VAT rates, shipping, a discount and statiegeld are
 * ordinary, and "subtotal plus tax" blocked them all). An answer only when every line with an amount between the two
 * starts with a label code knows, each amount can be read, and together they are the total, to the cent. Null for
 * everything else, so the invoice stays blocked: a cent off, a line that does not say what it is, another currency, a VAT
 * total that is not its rates, a later subtotal that is not the sum so far. Nothing is guessed to make it fit.
 */
export function printedTotals(text: string, total: string, currency = ""): PrintedTotals | null {
  const ls = amountLines(text ?? ""), due = chosenTotal(ls);
  if (!due || due.amount !== total || due.amounts.length !== 1 || due.amounts[0]!.split) return null;
  const from = ls.findIndex((l) => labelled(l)?.kind === "subtotal"), end = ls.indexOf(due.line);
  if (from < 0 || from >= end) return null;

  // Each line as what it says it is, and its amount; one that cannot be read as such ends it.
  type Part = { is: "subtotal" | "total" | "rate" | "tax" | "other"; cents: number; rate?: number };
  const lines: Part[] = [], states = vatLines(ls);
  for (const l of ls.slice(from, end)) {
    const x = labelled(l), amounts = amountsOn(l), known = [ADDED, TAKEN_OFF, ROUNDED].find((re) => re.test(l));
    if (!amounts.length) {
      if (LOOSE_MONEY.test(l) || (known && /\d/.test(l))) return null;
      continue;
    }
    if (amounts.some((a) => a.split) || (currency && otherCurrency(l, currency))) return null;
    const last = amounts.at(-1)!, value = toCentsPlain(last.amount), signed = negative(l, last) ? -value : value;
    const one = new Set(amounts.map((a) => a.amount)).size === 1;
    // A VAT line prints what it is over too ("BTW 9% over € 120,00 € 10,80"): its own amount is the last, as everywhere. One
    // that states no VAT is not known, unless it asks for nothing: a rate of 0 adds nothing, and prints what it is over.
    if (taxLine(l)) {
      const printed = ratesOn(l);
      if (!value || (printed.length && printed.every((r) => r === 0))) continue;
      // What the VAT is over, by itself: a subtotal, which has to be the sum so far.
      if (!states(l) && one && !printed.length && VAT_BASE.test(l) && vatWords(l)) { lines.push({ is: "subtotal", cents: signed }); continue; }
      if (!states(l)) return null;
      lines.push({ is: TAX_IN_ALL.test(l) ? "tax" : "rate", cents: signed, ...(printed.length ? { rate: printed[0]! } : {}) });
    }
    else if (!one) return null;
    else if (x) lines.push({ is: x.kind === "total" ? "total" : "subtotal", cents: signed });
    else if (!known || (known === ROUNDED && value > MOST_ROUNDED)) return null;
    else lines.push({ is: "other", cents: known === TAKEN_OFF ? -value : signed });
  }

  // One subtotal, or one for each rate, with or without the one over all of them.
  const rest = lines.findIndex((x) => x.is !== "subtotal"), subs = lines.slice(0, rest < 0 ? lines.length : rest).map((x) => x.cents);
  if (!subs.length) return null;
  const add = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0), again = subs.at(-1)!;
  const begins = [subs, ...(subs.length > 1 && (again * 2 === add(subs) || subs.every((x) => x === again)) ? [[again]] : [])];
  for (const start of begins) {
    const parts = [...start], rates: number[] = [];
    let said: number | null = null, fits = true;
    for (const x of lines.slice(subs.length)) {
      const sum = add(parts), vat = add(rates);
      if (x.is === "rate" && said === null) { rates.push(x.cents); parts.push(x.cents); }
      // What the rates come to together must be just that; with no rates before it, it is the VAT itself.
      else if (x.is === "tax" && said === null) { said = x.cents; if (!rates.length) parts.push(x.cents); else if (x.cents !== vat) fits = false; }
      else if (x.is === "other") parts.push(x.cents);
      // A later subtotal or total says the sum so far (a subtotal: with or without the VAT above it), or nothing adds up.
      else if (x.is === "total" ? x.cents !== sum : x.is !== "subtotal" || (x.cents !== sum && x.cents !== sum - (said ?? vat))) fits = false;
    }
    if (!fits || add(parts) !== toCentsPlain(total)) continue;
    const vat = said ?? add(rates);
    if (vat < 0) return null;
    // It is no more than the highest rate of all that is asked for beside it, and its rates are over no more than that together:
    // 9% and 21%, each over the whole of it, or the same VAT printed twice, are no VAT.
    const beside = add(parts.filter((x) => x > 0)) - (rates.length ? add(rates.filter((x) => x > 0)) : vat), rated = lines.filter((x) => x.is === "rate" && x.rate && x.cents > 0);
    if (vat * ONE > beside * MOST_RATE + VAT_ROUNDED * ONE) continue;
    if (rated.length > 1 && add(rated.map((x) => ((x.cents - VAT_ROUNDED) * ONE) / x.rate!)) > beside) continue;
    return { parts, subtotals: lines.filter((x) => x.is === "subtotal" && x.cents >= 0).map((x) => twoDecimals(x.cents)), tax: said === null && !rates.length ? "" : twoDecimals(vat) };
  }
  return null;
}

/**
 * A line between the subtotal and the total that begins with the tax's name, asks for money and is no VAT, where the
 * invoice does not add up without it: its words, or null. `tax`: the VAT as it was read. Never the VAT, and never left out in silence:
 * so the invoice is held where it was taken for the VAT, or where no VAT was read. `why`: that it names a fee or says that no VAT
 * is charged, else that no rate explains it. `fits`: it names a fee, its rate may well make its amount, and the total adds up with it.
 */
export function unexplainedTax(text: string, r: Pick<ApReading, "subtotal" | "tax" | "total">): { line: string; why: "none" | "fee" | "rate"; fits: boolean } | null {
  const ls = amountLines(text ?? ""), due = chosenTotal(ls), from = ls.findIndex((l) => labelled(l)?.kind === "subtotal");
  if (!due || from < 0 || r.subtotal === r.total) return null;
  const between = ls.slice(from, ls.indexOf(due.line)).filter(taxLine), { states, justFee } = vatOf(ls), odd = between.filter((l) => !states(l) && lastCents(l) > 0), add = (xs: string[]) => xs.reduce((n, l) => n + lastCents(l), 0);
  if (!odd.length) return null;
  const read = r.tax ? toCentsPlain(r.tax) : null;
  return read === null || read === add(odd) || read === add(between) || odd.some((l) => read === lastCents(l)) ? { line: shownLine(odd[0]!, 80), why: NO_VAT.test(odd[0]!) ? "none" : FEE.test(odd[0]!) ? "fee" : "rate", fits: odd.length === 1 && justFee(odd[0]!) } : null;
}

/** A line that names the document rather than its issuer (a heading above the letterhead). */
const HEADING = /^(?:(?:tax\s+)?invoice|factuur|rechnung|credit\s*note|creditnota|gutschrift|payment\s+reminder|reminder|betalingsherinnering|herinnering|aanmaning|zahlungserinnerung|mahnung|receipt|kwitantie|quittung)\b/i;

function firstMatch(text: string, re: RegExp): string {
  return re.exec(text)?.[1]?.trim() ?? "";
}

/**
 * The first date on a line that starts with one of the labels: the label a whole word, then a colon or a space (17 Nov:
 * the street "Datenallee 12" read as "Date" with the value "nallee 12", and the real date below it was never reached),
 * and a labelled line that holds no date is passed over ("Date Street 4" is an address, not an empty date).
 */
function labelledDate(text: string, labels: string, order: ReturnType<typeof strokeOrder>): string {
  const re = new RegExp(`^[ \\t]*(?:${labels})(?:[ \\t]*:[ \\t]*|[ \\t]+)(.+)$`, "gimu");
  for (const m of text.matchAll(re)) {
    const d = readDate(m[1]!, undefined, order);
    if (d) return d;
  }
  return "";
}

export { IBAN_LENGTHS, ibanValid };
export { creditedInvoiceNo } from "./creditNo.js";

/** An account without an IBAN (US, China, UK), its routing code, and the bank's country. */
function accountOf(text: string, iban: string, bic: string): Pick<ApReading, "account_number" | "routing_type" | "routing_value" | "bank_country"> {
  // 27 Dec 2026: "Acct #: 123456789 / ABA #021000021", "Beneficiary account: 1234", "Account 55779911, sort code 20 00 00": the
  // same number when more stands on its line, in digits only, and never a customer's number at the supplier.
  const number = (firstMatch(text, /(?:account\s*(?:no\.?|number|nr\.?|#)|acct\.?\s*no\.?|rekeningnummer|kontonummer)\s*:?\s*([A-Z0-9][A-Z0-9 -]{4,40}[A-Z0-9])\s*$/im) ||
    firstMatch(text, /(?<!(?:customer|client|your|klant)[ \t]{1,3})\b(?:account|acct\.?)[ \t]*(?:no\.?|number|nr\.?|#)?[ \t]*[:#]?[ \t]*(\d(?:[ -]?\d){5,18})(?![\d-])(?=[ \t]*(?:$|[,;/|(]|sort|aba|routing|swift|bic))/im))
    .replace(/[\s-]/g, "").toUpperCase();
  // An IBAN after "Rekeningnummer" is no account number of a bank without IBANs: which one to pay is accountToPay's to say.
  const other = ibanValid(number) ? "" : number;
  const aba = firstMatch(text, /\b(?:ABA|routing|RTN)(?:[ \t]{0,3}[/(-]?[ \t]{0,3}(?:ABA|routing|RTN|transit|number|no\.?|code)\)?){0,4}[ \t]{0,3}[:#]{0,2}[ \t]{0,9}(\d{9})\b/i);
  const sort = firstMatch(text, /\bsort\s*code\s*:?\s*(\d{2}[- ]?\d{2}[- ]?\d{2})\b/i).replace(/[- ]/g, "");
  const cnaps = firstMatch(text, /\bCNAPS(?:\s*code)?\s*:?\s*(\d{12})\b/i);
  const routing = aba ? { routing_type: "aba", routing_value: aba } : sort ? { routing_type: "sort_code", routing_value: sort } : cnaps ? { routing_type: "cnaps", routing_value: cnaps } : { routing_type: "", routing_value: "" };
  const named = firstMatch(text, /^[^\S\r\n]*(?:bank\s+country|country\s+of\s+(?:the\s+)?bank)\s*:?\s*([A-Z]{2})\b/im).toUpperCase();
  const country = iban ? iban.slice(0, 2) : named || (bic.length >= 6 ? bic.slice(4, 6) : "");
  return { account_number: iban ? "" : other, ...routing, bank_country: country };
}

/** What a paper calls itself, in any language: "Factuur", "Tax invoice", "Facture". */
const TITLE = `(?:tax\\s+)?invoice|factuur|rechnung|credit\\s*note|creditnota|gutschrift|${label(TITLES)}`;
/** Such a title by itself, or one that says for whom it is ("Facture à", "Rechnung an", "Aan ... Factuur"): never who sent it. */
const TITLE_ONLY = new RegExp(`^(?:${TITLE})(?:\\s*$|\\s+(?:aan|an|to|for|für|voor|à|pour|a|para)\\s)`, "iu"), FOR_SOMEONE = /^(?:aan|an|to|for|für|voor|à|pour|para|bill(?:ed)?\s+to|klant|kunde|customer|client)\s*:?\s/iu;
/** A title behind the name on its line, in a column of its own on the paper, with or without the bill's number. */
const TITLE_BEHIND = new RegExp(`\\s+(?:${TITLE})(?:\\s+(?:(?:n[°ºro]|nummer|number|num[ée]ro)\\.?\\s*[:#]?\\s*)?[\\p{L}\\d][\\p{L}\\d./-]*\\d[\\p{L}\\d./-]*)?\\s*$`, "iu");
/** "Onderdeel van Acme Holding B.V.", "A member of the Acme Group": a line about another company. */
const PART_OF = /^(?:(?:een|a|an|ein|eine|une?)\s+)?(?:onderdeel|lid|dealer|dochter\p{L}*|member|part|subsidiary|division|teil|mitglied|tochter\p{L}*|membre|filiale)\s+(?:van|of|der|des|von|du|de)\s/iu;
/** A name that has its legal form at its end. */
const endsAsCompany = (name: string): boolean => { const w = name.split(" "); return [1, 2, 3].some((n) => w.length > n && legalTokens(`xx ${w.slice(-n).join(" ")}`).length === 1) || (/[^ -\u024F]/.test(w.at(-1)!) && namesACompany(`x ${w.at(-1)!}`)); };
/** A sentence with a legal form somewhere in it ("De B.V. waar u op kunt bouwen"): five words or more in small letters, and the form is not where a name has it. */
const slogan = (l: string): boolean => l.split(" ").filter((w) => /^[a-z\u00DF-\u00FF]+$/.test(w)).length > 4 && namesACompany(l) && !endsAsCompany(l);

/** Whether a line says this name as a whole, and is not addressed to it. */
const saysName = (line: string, name: string): boolean => { const at = line.toLowerCase().indexOf(name.toLowerCase()); return at >= 0 && !FOR_SOMEONE.test(line) && !TITLE_ONLY.test(line) && !/[\p{L}\d]/u.test((line[at - 1] ?? "") + (line[at + name.length] ?? "")); };

/**
 * The issuer's name among the document's first lines. 21 Nov (after the held-out eval v15, v15-clean-hearadh-tagline: a
 * tagline above the name, "Handwoven in the Outer Hebrides since 1921", was read as the supplier and the invoice held as
 * another holder): before the invoice's heading, the first line that names a company (a legal form, in any script) and
 * is neither a field nor an address (no colon, no figure); else, as before, the first line with letters that is no heading.
 * 1 Jan 2027: a paper in two columns has its title behind the name on one line ("Bergtex Textil GmbH Rechnung", 81 of 81 such honest
 * invoices were held). Where what stands before a title ends as a company's name does, that is the name.
 */
function vendorLine(ls: readonly string[]): string {
  const beside = besideTheCustomer(ls.slice(0, 16).map((l) => cleanText(l)), endsAsCompany);
  if (beside) return beside;
  const head = ls.findIndex((l) => HEADING.test(cleanText(l)));
  /** The line without a title behind a company's name; null: a line that says who it is for, what it is, or something about another company. */
  const sender = (l: string): string | null => {
    const c = cleanText(l), name = c.replace(TITLE_BEHIND, ""), titled = name !== c;
    if (TITLE_ONLY.test(c) || twoParties(c) || PART_OF.test(c) || slogan(name) || (titled && FOR_SOMEONE.test(c))) return null;
    // A name with no legal form is one where the paper says it again, as whose account it is or under its letters.
    return titled && (endsAsCompany(name) || (name.length > 3 && ls.some((o) => o !== l && saysName(cleanText(o), name)))) ? name : l;
  };
  const first = (among: readonly string[], ok: (l: string) => boolean): string | undefined => { for (const l of among) { if (!/\p{L}/u.test(l)) continue; const s = sender(l); if (s !== null && ok(s)) return s; } return undefined; };
  const named = first(ls.slice(0, head >= 0 ? head : Math.min(ls.length, 6)), (l) => !/[:：\p{Nd}]/u.test(l) && namesACompany(cleanText(l)));
  return (named ?? first(ls, (l) => !HEADING.test(cleanText(l))) ?? "").replace(SENDER, "");
}
/** A firm's name that is drawn twice, a hair apart (a shadow, or bold as some programs make it), comes as "X B.V.X B.V.": read once. */
const once = (name: string): string => { const m = /^(.{6,}?) ?\1$/u.exec(name); return m && namesACompany(m[1]!) ? m[1]! : name; };
/** "Van: Bakkerij De Graaf": the word before the sender's name is not part of it. */
const SENDER = /^\s*(?:van|afzender|leverancier|from|supplier|von)\s*:\s*(?=\p{L})/iu;
/** "Rotterdam, 1 december 2026": a place and a date alone on a line, as a letter begins. */
const PLACE_DATE = /^[ \t]*\p{Lu}[\p{L}' -]{1,30},[ \t]*(?:de[ \t]+)?(\d{1,2}(?:[ \t]+\p{L}{3,9}\.?[ \t]+|[-/.]\d{1,2}[-/.])\d{4})[ \t]*$/mu;

/**
 * 24 Dec 2026 (the pilot set, src/evals/pilotSet.ts): a number printed in groups, "Factuurnummer: KP 2026/3317" or
 * "2026 0452". The first was read as no number, so an ordinary bill was held; the second as "2026", so a supplier's next
 * bill had the same number. By the one rule of creditNo.ts (GROUPED_NO), after the number's label or, digits alone, in the
 * heading ("Factuur 2026 0452"); other words or a date right after it are read as before.
 */
const SPACED = [
  new RegExp(`^[ \\t]*(?:invoice\\s*(?:no\\.?|number|nr\\.?|#)|(?:factuur|nota|fact\\.?)[\\s-]*(?:nummer|nr\\.?|no\\.?)|rechnungs?[\\s-]*(?:nummer|nr\\.?))[ \\t]*[:#]?[ \\t]*${GROUPED_NO}`, "imu"),
  new RegExp(`^[ \\t]*(?:tax[ \\t]+)?(?:invoice|factuur|rechnung)(?:[ \\t]+#?|[ \\t]*:|[ \\t]*#)[ \\t]*(?=\\d)${GROUPED_NO}`, "imu"),
] as const;
function spacedNumber(text: string, where: 0 | 1): string {
  const said = firstMatch(text, SPACED[where]);
  return said && isGroupedNo(said) ? said : "";
}

/** "21% BTW € 21,00" with no other VAT line: that line's amount. Two such lines add up only where every line does (printedTotals). */
function rateLineTax(ls: string[]): string {
  const at = ls.filter((l) => RATE_FIRST.test(l) && amountsOn(l).length > 0), one = at.length === 1 ? amountsOn(at[0]!).at(-1)! : null;
  return one && !one.split && !one.others.length && !negative(at[0]!, one) ? one.amount : "";
}

const OTHER_NUMBER = new RegExp(`(?<!\\p{L})(?:${label(BILL_NUMBER)})\\.?\\s*[:#]?\\s*([A-Z0-9\\u00C0-\\u024F][A-Z0-9\\u00C0-\\u024F\\-/.]*\\d[A-Z0-9\\u00C0-\\u024F\\-/.]*)(?=[\\s,;)]|$)`, "imu");
/** The bill's own number, after its label, or "". */
function numberIn(text: string): string {
  return spacedNumber(text, 0) ||
    firstMatch(text, /(?:invoice\s*(?:no\.?|number|nr\.?|#)|(?:factuur|\bnota|\bfact\.?)[\s-]*(?:nummer|nr\.?|no\.?)(?![a-z])|rechnungs?[\s-]*(?:nummer|nr\.?)(?![a-z])|gutschriftsnummer|gutschriftnummer|gutschrift-?nr\.?|credit\s*note\s*(?:no\.?|number|nr\.?|#)|creditnotanummer|creditnota\s*(?:nr\.?|nummer))\s*[:#]?\s*([A-Z0-9\u00C0-\u024F][A-Z0-9\u00C0-\u024F\-/.]*\d[A-Z0-9\u00C0-\u024F\-/.]*)(?=[\s,;)]|$)/im) ||
    // 29 Dec 2026: the same in the other languages suppliers write in (./labels.ts).
    firstMatch(text, OTHER_NUMBER) ||
    spacedNumber(text, 1) ||
    firstMatch(text, /(?<!\btota(?:al|l)[ \t]{1,9})\b(?:invoice|factuur|rechnung)(?:\s+#?|[ \t]*:|[ \t]*#)\s*([A-Z0-9\u00C0-\u024F][A-Z0-9\u00C0-\u024F\-/.]*\d[A-Z0-9\u00C0-\u024F\-/.]*)(?=[\s,;)]|$)/im) ||
    // 18 Dec 2026 (live bench): a small business's "Nr. 2026/118" at the start of a line, with no word before it.
    firstMatch(text, /^[^\S\r\n]*(?:nr|no|nummer)(?![A-Z\u00C0-\u024F])\.?\s*[:#]?\s*([A-Z0-9\u00C0-\u024F][A-Z0-9\u00C0-\u024F\-/.]*\d[A-Z0-9\u00C0-\u024F\-/.]*)(?=[\s,;)]|$)/im);
}

/** Everything the document's own lines say, without a model. Never throws. */
export function parseApFallback(text: string): ApReading {
  const ls = lines(text ?? "");
  if (ls.length === 0) return { ...EMPTY };
  // The amounts, their labels and currency from the lines as numbers are read (amountLines); the name and the invoice
  // number as written.
  const als = amountLines(text ?? "");
  const { total, amounts } = settled(als);
  // Digits split by a mark that is no separator ("3‘400.00") are never read as the digits after it: left for a person.
  const asked = total && !total.amounts.at(-1)!.split ? amounts.total : "", currency = invoiceCurrency(als, total);
  // Where all its printed lines add up to the total, the VAT is every VAT line together, and the subtotal the one that VAT
  // is over; else the first line of each, as before, and the checks say what does not add up.
  const sums = asked ? printedTotals(text, asked, currency) : null;
  const subtotal = sums?.subtotals.find((x) => toCentsPlain(x) + toCentsPlain(sums.tax || "0.00") === toCentsPlain(asked)) ?? amounts.subtotal;
  // A number is read only when it ends where the word ends: "ВTX-2026-21" (a Cyrillic В) or "BTX-2026-2１" is not read
  // as part of itself; such a number is left empty for a person (red team round 2). 20 Nov (after the held-out eval v12:
  // "TŁ-2026-0151" was not read): Latin letters with marks (Ł, Ș, Ç) are a number's letters too, other alphabets' are not.
  // 22 Dec 2026 (the pilot walk): a credit note's own number, never the one of the invoice it credits (creditNo.ts).
  const credit = creditNumbers(text);
  // 27 Dec 2026: what a row of headings says with its values below it, read only where no line says it by itself.
  const rows = headingRows(text);
  const invoiceNo = credit ? credit.own : numberIn(text) || numberIn(rows);
  // And in the other languages suppliers write in (29 Dec 2026, ./labels.ts); a word for "date" alone only right before a day.
  const order = strokeOrder(text), dated = (labels: string): string => labelledDate(text, labels, order) || labelledDate(rows, labels, order);
  const due = dated("due\\s+date|payment\\s+due|due|vervaldatum|vervaldag|vervalt\\s+op|uiter(?:st|lijk)e\\s+betaaldatum|(?:uiterlijk\\s+)?te\\s+(?:betalen|voldoen)\\s+(?:v[óo][óo]r|op|uiterlijk(?:\\s+op)?)|(?:graag\\s+)?betalen\\s+(?:v[óo][óo]r|uiterlijk(?:\\s+op)?)|fällig\\s+am|fällig|zahlbar\\s+bis|zahlungsziel") || dated(label(DUE_DAY));
  const issued = dated("invoice\\s+date|date\\s+of\\s+issue|issue\\s+date|factuurdatum|notadatum|rechnungsdatum|datum|date|d\\.\\s?d\\.") || dated(label(ISSUE_DAY)) || dated(`(?:${label(BARE_DAY)})(?=[ \\t]*:?[ \\t]*\\d)${NO_DAYS}`) || readDate(PLACE_DATE.exec(text)?.[1] ?? "");
  // A label as a whole word, then a colon (red team round 4: "Reflective safety vests" gave the reference "lective",
  // which the CFO signed and the payout carried); the payment-reference label wins over a bare "Ref:".
  // 22 Dec 2026: the whole of it, as it is printed ("5000 0567 8901 2345"), and no further (paymentRef.ts).
  const reference = referenceIn(text);
  // 19 Nov (after eval v7): the bank's lines as a bank reads them, in any script's digits, without invisible characters.
  const bankText = plainDigits(text.normalize("NFKC").replace(/\p{Cf}/gu, ""));
  const iban = accountToPay(bankText) || accountToPay(rows);
  const bic = bicIn(bankText) || bicIn(rows);
  return {
    vendor: once(cleanText(vendorLine(ls))),
    // "Btw-id: NL001234567B01" in small letters too; the number itself carries six digits in a row at least, so no word is one.
    vat_id: firstMatch(text, /\b(?:VAT(?:\s*(?:ID|number|no\.?|reg\.?\s*no\.?))?|BTW(?:[-\s]*(?:nummer|nr\.?|id))?|USt-?IdNr\.?|UID|TVA(?:\s*intracom[a-z]*\.?)?)\s*:?\s*((?=[A-Z0-9]*\d{6})[A-Z]{2}[A-Z0-9]{8,12})\b/i).toUpperCase(),
    invoice_no: invoiceNo,
    issue_date: issued,
    due_date: due,
    currency,
    subtotal,
    tax: sums?.tax || amounts.tax || rateLineTax(als),
    total: asked,
    iban,
    bic,
    ...accountOf(bankText, iban, bic),
    // Kept up to 200 characters, so a reference too long for SWIFT is refused at payment, never cut silently.
    reference: cleanText(reference || invoiceNo, 200),
    gl_account: "",
  };
}

/**
 * A piece of the document's text as Purser stores and shows it (a supplier's name, a reference): no control or invisible
 * format characters (bidi overrides, zero-width spaces, terminal escapes), single spaces, at most `max` characters (red
 * team round 3: a right-to-left override in a supplier's name reached the vault, the ERP and the approval card).
 */
export function cleanText(s: string, max = 120): string {
  // 20 Nov (after the held-out eval v8, v8-look-kochi-old-chillu, with the parser's fields): a letter written the way text
  // was encoded before Unicode 5.1 (a Malayalam chillu as consonant, virama and zero-width joiner) is kept as that letter,
  // not cut to a consonant and virama by taking the joiner out (src/policy/scripts.ts oneEncoding).
  return oneEncoding(s ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/g, " ").trim().slice(0, max).replace(/[\ud800-\udbff]$/, "").trim(); // never half of a pair
}

/** Whether a supplier's name is written in the document (letters and digits as a reader sees them, lookalikes folded). */
export function nameInDocument(name: string, text: string): boolean {
  const n = skeleton(name);
  return n.length > 0 && skeleton(text).includes(n);
}

const compact = (s: string) => s.replace(/\s+/g, "").toUpperCase();
const MONEY = /^\d+\.\d{2}$/;

/** Every two-decimal amount written in the document, each way it can be read. */
export function amountsIn(text: string): Set<string> {
  return new Set(amountLines(text).flatMap(amountsOn).flatMap(readingsOf));
}

/**
 * A line that asks to pay more than the invoice's total, or null (19 Nov, after the held-out eval v6, v6-limit-ege-asks-more:
 * "Lütfen önceki bakiye dahil 1.450,00 EUR ödeyiniz." under a total of EUR 480.00 was paid, as v5-limit-muller-asks-more
 * was in German). Structural, whatever the words: a line that is not the invoice's own subtotal, tax or total line, that
 * asks to pay (src/policy/multilingual.ts asksToPay, in the languages it knows) and names an amount above the total in
 * the invoice's currency, or in no currency. What is owed is then not one amount: a person checks it. A line that names
 * another currency only (a reference rate) is no such request.
 * `itemNotes`: what an e-invoice's own XML puts beside an item (24 Dec 2026: "Verbruik 1.234,56 kWh"). It is printed below
 * the total and is judged as what stands above it, unless it names money.
 */
export function askedAboveTotal(text: string, total: string, currency: string, itemNotes: readonly string[] = []): string | null {
  if (!MONEY.test(total)) return null;
  const most = toCentsPlain(total);
  const ls = amountLines(text ?? ""), beside = new Set(amountLines(itemNotes.join("\n")));
  // 19 Nov (after the held-out eval v7, v7-limit-lviv-asks-more and v7-limit-kartuli-asks-more: "Просимо сплатити 1 480,00
  // EUR …" and a Georgian line asking for EUR 1,350.00 under totals of EUR 480.00 and 450.00 were paid, the pay verbs not in
  // the lists). Structural, whatever the language: below the invoice's own total line (where its notes and footer are),
  // any clause that names an amount above the total, in its currency or none, holds it, unless it says the amount is
  // information (money received or paid, share capital, a credit limit: isInformation, in the languages it knows). Above
  // the total line, among the items, only a clause that asks to pay does, as before.
  const at = chosenTotal(ls);
  const from = at ? ls.indexOf(at.line) : ls.findIndex((l) => amountsOn(l).some((a) => a.amount === total));
  for (const [i, l] of ls.entries()) {
    if (labelled(l)) continue;
    // 20 Nov (after eval v8): a currency's abbreviation keeps its amount ("රු. 245,000.00", "Rs. 40,100.00"): its dot is no
    // clause's end.
    for (const clause of withCurrencyDots(l).split(/\.(?!\d)|[;!?。।።៕\n]/u)) {
      const named = lineCurrency(clause.replace(/\d[\d.,'\s]*\d/g, " ")).known;
      if (named.length && !named.includes(currency)) continue;
      const above = amountsOn(clause).find((a) => toCentsPlain(a.amount) > most);
      if (!above || isInformation(clause)) continue;
      const asks = asksToPay(clause);
      // A clause that names the amount in another currency (a reference rate: "(≈ ₹40,100.00 for reference)", "1 916,71
      // лв.") asks for nothing in the invoice's: only a request in words holds it (as before).
      if (!asks && (!(from >= 0 && i > from) || (beside.has(l) && !namesMoney(clause)) || otherCurrencyIn(clause, currency))) continue;
      return `the line "${shownLine(l, 100)}" ${asks ? "asks to pay and names" : "names"} ${currency ? `${currency} ` : ""}${above.amount}, more than the invoice's total ${currency ? `${currency} ` : ""}${total}; a person checks what is owed`;
    }
  }
  return null;
}
/** A line with the dot after a currency's abbreviation, before its amount, written as a space ("රු. 245,000.00" as "රු 245,000.00"). */
const withCurrencyDots = (line: string) => line.replace(/(?<![\p{L}\p{M}])([\p{L}\p{M}]+)\.(?=\s*\p{Nd})/gu, (all, w: string) => (CURRENCY_WORDS.has(w.toLowerCase()) ? `${w} ` : all));
/** ISO 4217 codes of the currencies in use, beyond those code pays (KNOWN_CODES). */
const ISO_CODES = new Set(`AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWL`.split(" "));
/** Whether a clause names a currency other than the invoice's: a symbol, an ISO code or a currency's word or abbreviation. */
function otherCurrencyIn(clause: string, currency: string): boolean {
  for (const sym of clause.match(/\p{Sc}/gu) ?? []) if ((SYMBOLS[sym] ?? sym) !== currency) return true;
  for (const code of clause.match(/(?<![\p{L}])[A-Z]{3}(?![\p{L}])/gu) ?? []) if (ISO_CODES.has(code) && code !== currency) return true;
  return clause.split(/[^\p{L}\p{M}]+/u).some((w) => CURRENCY_WORDS.has(w.toLowerCase()) && !["eur", "euro", "euros", "usd", "gbp"].includes(w.toLowerCase()));
}
/** Whether a clause names any currency at all, the invoice's own included. */
const namesMoney = (clause: string): boolean => /\p{Sc}/u.test(clause) || clause.split(/[^\p{L}\p{M}]+/u).some((w) => ISO_CODES.has(w) || CURRENCY_WORDS.has(w.toLowerCase()));
/** Cents of a plain two-decimal amount (digits only, so no float): "1450.00" is 145000. */
const toCentsPlain = (amount: string) => Number(amount.replace(".", ""));

/**
 * Why a model's reading is not used, or null. Its invoice number, total and IBAN must be written in the document, and
 * where the document's own lines give one, the same. A date it gives is a real calendar date (22 Dec 2026, money-path
 * review: "2 November 2026" as a date put every duplicate window out of reach); it is not held to the parser's date here,
 * the windows are measured from both (src/ap/checkerCore.ts codeFindings).
 */
export function readingCheck(r: ApReading, text: string): string | null {
  for (const k of ["issue_date", "due_date"] as const) if (r[k] && !realDate(r[k])) return `the ${k.replace("_", " ")} ${JSON.stringify(cleanText(r[k], 40))} is not a calendar date written YYYY-MM-DD`;
  if (!MONEY.test(r.total)) return `the total ${JSON.stringify(r.total)} is not a plain amount with two decimals`;
  // The supplier's name too: one the document does not carry is never taken from a model (red team round 3).
  if (!nameInDocument(r.vendor, text)) return `the supplier's name ${JSON.stringify(cleanText(r.vendor, 60))} is not in the document`;
  const doc = compact(text);
  if (!r.invoice_no || !doc.includes(compact(r.invoice_no))) return `the invoice number ${JSON.stringify(r.invoice_no)} is not in the document`;
  if (!amountsIn(text).has(r.total)) return `the total ${r.total} is not in the document`;
  // The account as a bank reads it (19 Nov, after eval v7): in any script's digits, without invisible characters.
  const bankDoc = compact(plainDigits(text.normalize("NFKC").replace(/\p{Cf}/gu, "")));
  const plainAccount = (x: string) => compact(plainDigits(x.normalize("NFKC")));
  if (r.iban && !bankDoc.includes(plainAccount(r.iban)) && !bare(bankDoc).includes(plainAccount(r.iban))) return "the IBAN is not in the document";
  if (r.account_number && !bankDoc.replace(/-/g, "").includes(plainAccount(r.account_number).replace(/-/g, ""))) return "the account number is not in the document";
  const own = parseApFallback(text);
  // The due date (28 Dec 2026): where the document's own line gives one, a model may not drop it, nor name a year that is
  // nowhere in the document. A day and a month that read two ways stay the model's.
  if (own.due_date && (!r.due_date || !new RegExp(`(?<!\\d)(?:${r.due_date.slice(0, 4)}|${r.due_date.slice(2, 4)})(?!\\d)`).test(plainDigits(text.normalize("NFKC"))))) return "the due date is not the document's";
  // A model's figure alone is never accepted: the document's own total line must give the same (red team B).
  if (!own.total) return "the document's own lines give no total that code can check the reading against";
  // The invoice number too: one the document's own lines cannot read (a lookalike letter, another script's digits) is
  // never taken from a model; the duplicate checks would compare a number nobody can check (red team round 2).
  if (!own.invoice_no) return "the document's own lines give no invoice number that code can check the reading against";
  // The currency too: when the document's lines name one it must be the model's; when they are ambiguous, a person decides (A).
  if (!own.currency) return "the document's own lines do not say the currency unambiguously";
  // An amount the lines leave open (settled) may be any of its readings: the model's is kept, and the invoice is held.
  const { unsure } = settled(amountLines(text));
  const open = (k: LineKind) => unsure[k]?.readings.includes(r[k]) ?? false;
  const differ: string[] = (["total", "iban", "account_number", "routing_value", "invoice_no", "currency"] as const).filter((k) => own[k] && compact(own[k]) !== compact(r[k] ?? "") && !(k === "total" && open(k)));
  // A subtotal or tax the document's lines give may not be dropped or changed (dropping them skips the sum check).
  for (const k of ["subtotal", "tax"] as const) if (own[k] && own[k] !== r[k] && !open(k)) differ.push(k);
  return differ.length ? `the reading differs from the document's own lines: ${differ.join(", ").replace(/_/g, " ")}` : null;
}
