// Payables, part 2: what a supplier invoice says, read without a model (English, Dutch and German labels), and the
// check a model's reading must pass before it is used. Pure: no database, no Node modules.
//
// The parser never throws: a field it cannot find is left empty, and the checks (src/ap/checks.ts) say what is
// missing. A model's reading is used only when its invoice number, total and IBAN are in the document itself and agree
// with what the parser reads there: a model that followed a planted line, or invented a number, is not used.

import { bicIn } from "./bic.js";
import { referenceIn } from "./paymentRef.js";
import { z } from "zod";
import { namesACompany, skeleton } from "../policy/fraudCore.js";
import { asksToPay, isInformation } from "../policy/multilingual.js";
import { plainDigits, plainNumerals } from "../policy/numerals.js";
import { oneEncoding } from "../policy/scripts.js";
import { IBAN_LENGTHS, ibanValid } from "../lib/iban.js";
import { creditNumbers, GROUPED_NO, isGroupedNo } from "./creditNo.js";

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

export const ApReadingSchema = z.object({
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
});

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

const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  januari: 1, februari: 2, maart: 3, mei: 5, juni: 6, juli: 7, augustus: 8, oktober: 10,
  januar: 1, februar: 2, märz: 3, maerz: 3, dezember: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, okt: 10, nov: 11, dec: 12, dez: 12,
};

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
export function readDate(text: string, now = new Date()): string {
  const s = text.trim().toLowerCase();
  let m = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return ymd(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(s);
  if (m) return ymd(Number(m[3]), Number(m[2]), Number(m[1]));
  // "03-12-26" (24 Dec 2026): the day first and a year close to today. "26-12-03" and "26-11-27" may start with the year:
  // left for a person, because the duplicate checks measure from this date.
  m = /(?<![\d./-])(\d{1,2})([./-])(\d{1,2})\2(\d{2})(?![\d]|[./-]\d)/.exec(s);
  if (m) {
    const near = (d: string) => { const days = (Date.parse(`${d}T00:00:00Z`) - now.getTime()) / 86_400_000; return days >= -SHORT_YEAR_DAYS.past && days <= SHORT_YEAR_DAYS.ahead; };
    const day = Number(m[1]), month = Number(m[3]), last = Number(m[4]);
    const read = ymd(2000 + last, month, day), other = m[2] === "-" ? ymd(2000 + day, month, last) : "";
    return read && near(read) && !(other && other !== read && near(other)) ? read : "";
  }
  m = /(\d{1,2})\.?\s+([a-zäéû]+)\.?\s+(\d{4})/.exec(s);
  if (m && MONTHS[m[2]!]) return ymd(Number(m[3]), MONTHS[m[2]!]!, Number(m[1]));
  m = /([a-zäéû]+)\.?\s+(\d{1,2}),?\s+(\d{4})/.exec(s);
  if (m && MONTHS[m[1]!]) return ymd(Number(m[3]), MONTHS[m[1]!]!, Number(m[2]));
  return "";
}

/**
 * "1,554.62", "1.000,00", "400,00", "1 190,00", Swiss "3'400.00" (also with a typographic apostrophe, \u2019 or \u02bc: red team
 * round 3) -> "1554.62" etc.; anything without exactly two decimals -> "". 19 Nov (after eval v6): also the Vietnamese and
 * Indonesian "1.234.567,89" (as German writes it), a thin space between groups, and India's grouping in lakhs and crores
 * ("12,34,567.89": groups of two before the last three).
 */
export function decimalAmount(token: string): string {
  const t = token.replace(/[\u00a0\u202f\u2009]/g, " ").replace(/[\u2019\u02bc]/g, "'").trim();
  const lakh = /^(\d{1,2}(?:,\d{2})+,\d{3})\.(\d{2})$/.exec(t);
  if (lakh) return `${lakh[1]!.replace(/,/g, "").replace(/^0+(?=\d)/, "")}.${lakh[2]}`;
  const m = /^(\d{1,3}(?:([.,' ])\d{3})*|\d+)([.,])(\d{2})$/.exec(t);
  if (!m) return "";
  if (m[2] && m[2] === m[3]) return "";
  const whole = m[1]!.replace(/[.,' ]/g, "").replace(/^0+(?=\d)/, "");
  return `${whole}.${m[4]}`;
}

const AMOUNT_TOKEN = /\d[\d.,'\u2019\u02bc \u00a0\u202f\u2009]*\d/g;

/** A two-decimal amount on a line: its value, where its digits start and end, and whether a digit sits right before it, split off by a mark that is no separator. */
export interface Found { amount: string; start: number; end: number; split: boolean }

/** Every two-decimal amount on a line, in order (a percentage or an id on the same line is skipped). */
export function amountsOn(line: string): Found[] {
  return [...line.matchAll(AMOUNT_TOKEN)].map((x) => {
    // "EUR 1 190,00" may have run on into a following number; try the token, then its tail after a space.
    const tok = x[0];
    const at = x.index;
    const end = at + tok.length;
    // "3\u2018400.00": a digit, one mark that is not a separator, then the amount's digits (red team round 3: read as 400.00).
    const split = /\d[^\d\s\p{L}\p{Sc}]$/u.test(line.slice(Math.max(0, at - 2), at));
    const whole = decimalAmount(tok);
    if (whole) return { amount: whole, start: at, end, split };
    const tail = tok.split(/\s+/).pop() ?? "";
    return { amount: decimalAmount(tail), start: end - tail.length, end, split: false };
  }).filter((f) => f.amount);
}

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
  const s = rest.replace(/US\$/g, " USD ").replace(/\d+/g, " ");
  for (const tok of s.split(/[^\p{L}\p{Sc}]+/u).filter(Boolean)) {
    for (const part of tok.split(/(\p{Sc})/u).filter(Boolean)) {
      if (/^\p{Sc}$/u.test(part)) {
        const code = SYMBOLS[part];
        if (code) known.add(code);
        else unknown = true;
      } else if (KNOWN_CODES.has(part)) known.add(part);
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
const SUBTOTAL = new RegExp(`^(?:sub-?total|subtotaal|net\\s+amount|nettobetrag|zwischensumme|netto|summe\\s+netto|total\\s+(?:excl\\.?|excluding|ex\\.?|exkl\\.?|before\\s+(?:vat|tax)|net)|(?:totaal|bedrag)\\s+(?:excl\\.?|exclusief))${NOT_LETTER}`, "iu");
const TAX = new RegExp(`^(?:vat|btw|mwst\\.?|ust\\.?|tax|sales\\s+tax|umsatzsteuer|total\\s+(?:vat|tax|btw|mwst|ust)|totaal\\s+btw)${NOT_LETTER}`, "iu");
/** The tax label after a subtotal on the same line ("subtotaal € 87,50 · btw 9% € 7,88"), as a word of its own. */
const TAX_INSIDE = new RegExp(`(?<![\\p{L}\\p{N}])(?:vat|btw|mwst\\.?|ust\\.?|tax|umsatzsteuer)${NOT_LETTER}`, "iu");
/**
 * 19 Nov (after eval v6, v6-limit-saigon-vietnamese-format and v6-limit-yamato-fullwidth-total: "Tổng cộng: 1.050,00 €"
 * and "合計 EUR 1,200.00" were read as no total): the same three ranks in the other languages suppliers write in, longer
 * labels before the shorter ones they start with.
 */
const label = (xs: readonly string[]) => xs.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s*")).join("|");
const DUE_LABELS = label([
  "total a pagar", "importe a pagar", "a pagar", "totale da pagare", "importo da pagare", "da pagare", "valor a pagar", "razem do zapłaty", "do zapłaty", "celkem k úhradě", "k úhradě",
  "ödenecek tutar", "tổng tiền thanh toán", "số tiền phải trả", "số tiền thanh toán", "total yang harus dibayar", "jumlah yang harus dibayar", "total tagihan", "jumlah perlu dibayar",
  "итого к оплате", "всего к оплате", "к оплате", "сума до сплати", "до сплати", "сума за плащане", "за плащане", "πληρωτέο ποσό", "πληρωτέο",
  "应付金额", "應付金額", "应付总额", "應付總額", "价税合计", "價稅合計", "ご請求金額", "請求金額", "お支払い金額", "お支払金額", "税込合計",
  "청구 금액", "결제 금액", "지급 금액", "ยอดที่ต้องชำระ", "จำนวนเงินที่ต้องชำระ", "ยอดชำระ", "סה״כ לתשלום", "סה\"כ לתשלום", "לתשלום",
  "المبلغ المستحق", "المبلغ الواجب الدفع", "مبلغ قابل پرداخت", "قابل پرداخت", "कुल देय राशि", "देय राशि", "कुल देय",
  // 19 Nov (after eval v7: totals under labels in Ukrainian, Bengali, Khmer and Tamil were read as none by the parser), and
  // the languages of the suppliers on file since: Georgian, Armenian, Amharic, Urdu, Baltic, Nordic.
  "разом до сплати", "усього до сплати", "всього до сплати", "მოსაკრებელი თანხა", "გადასახდელი თანხა", "სულ გადასახდელი", "გადასახდელი", "վճարման ենթակա գումար", "վճարման ենթակա",
  "মোট প্রদেয়", "প্রদেয় অর্থ", "প্রদেয়", "செலுத்த வேண்டிய மொத்தம்", "செலுத்த வேண்டிய தொகை", "செலுத்த வேண்டியது", "የሚከፈል ጠቅላላ", "የሚከፈል መጠን", "የሚከፈል",
  "کل واجب الادا", "واجب الادا رقم", "واجب الادا", "قابل ادائیگی", "ចំនួនទឹកប្រាក់ត្រូវបង់", "ត្រូវបង់", "mokėtina suma", "iš viso mokėti", "apmaksai", "kopā apmaksai", "samtals til greiðslu", "til greiðslu", "att betala", "å betale", "at betale", "maksettava",
]);
const TOTAL_LABELS = label([
  "total general", "importe total", "totale fattura", "totale", "valor total", "suma", "razem", "celkem", "genel toplam", "toplam tutar", "tổng cộng", "tổng tiền", "jumlah total",
  "итого", "всего", "разом", "общо", "σύνολο", "合计金额", "合計金額", "总计", "總計", "合计", "合計", "総額", "합계 금액", "합계", "총 금액", "총액",
  "รวมทั้งสิ้น", "ยอดรวม", "סה״כ", "סה\"כ", "الإجمالي", "الاجمالي", "المجموع", "جمع کل", "مجموع", "कुल राशि", "कुल योग",
  "усього", "ჯამი", "სულ", "ընդամենը", "ընդհանուր", "মোট", "সর্বমোট", "மொத்தம்", "மொத்த தொகை", "ጠቅላላ ድምር", "ጠቅላላ", "ድምር", "کل رقم", "میزان", "សរុប", "សរុបទាំងអស់",
  "iš viso", "viso", "kopā", "summa", "samtals", "alls", "yhteensä", "summa yhteensä", "i alt", "totalt", "tổng",
]);
/** Total labels by rank: the amount to pay first, a document total next, a bare "Total" last. */
const TOTAL_TIERS = [
  new RegExp(`^(?:total\\s+(?:amount\\s+)?due|amount\\s+due|amount\\s+payable|total\\s+payable|balance\\s+due|amount\\s+to\\s+pay|to\\s+pay|totaal\\s+te\\s+betalen|te\\s+betalen|zu\\s+zahlen(?:der\\s+betrag)?|zahlbetrag|net\\s+à\\s+payer|à\\s+payer|a\\s+payer|montant\\s+dû|${DUE_LABELS})${NOT_LETTER}`, "iu"),
  // 18 Dec 2026 (the accountant's credit notes): the amount a credit note credits, its own label in three languages.
  new RegExp(`^(?:gutschrifts?betrag|gutschrift(?:s)?summe|creditbedrag|total\\s+credit(?:ed)?|credit\\s+(?:note\\s+)?total|amount\\s+credited)${NOT_LETTER}`, "iu"),
  new RegExp(`^(?:total\\s+amount|invoice\\s+total|grand\\s+total|total\\s+(?:incl\\.?|including|inclusive|inkl\\.?)\\s*(?:of\\s+)?(?:vat|tax|btw|mwst\\.?|ust\\.?)?|totaal\\s+incl\\.?\\s*(?:btw)?|totaalbedrag|factuurbedrag|gesamtbetrag|gesamtsumme|rechnungsbetrag|bruttobetrag|endbetrag|endsumme|total\\s+ttc|montant\\s+ttc|${TOTAL_LABELS})${NOT_LETTER}`, "iu"),
  new RegExp(`^(?:total|totaal|summe|gesamt|toplam|jumlah|कुल|รวม)${NOT_LETTER}`, "iu"),
];

/** What a line is. A subtotal or tax label is checked before a total one: "Total excl. VAT" is a subtotal. */
export function labelled(l: string): Labelled | null {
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
const VAT_WORDS = new Set("vat btw mwst ust gst tax sales umsatzsteuer total totaal bedrag amount betrag hoog laag high low standard standaard normaal regulier reduced verminderd tarief rate satz steuersatz regelsteuersatz ermäßigt payable due plus zzgl over op on of at auf aus von van grondslag basis base net netto excl exclusief taxable the het de den percent procent prozent percentage value added subtotal subtotaal zwischensumme nettobetrag nettobedrag nettosumme maatstaf heffing domestic binnenland inland eur euro kr zł nederland netherlands deutschland duitsland germany belgië belgium belgien belgique ireland ierland irland france frankrijk frankreich luxembourg luxemburg austria oostenrijk österreich spain spanje spanien italy italië italien denmark denemarken dänemark sweden zweden schweden finland finnland poland polen portugal greece griekenland griechenland norway noorwegen norwegen switzerland zwitserland schweiz uk".split(" "));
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
  const states = (l: string): boolean => {
    const amounts = amountsOn(l), words = vatWords(l), fee = FEE.test(l);
    if (!amounts.length || amounts.length > 2 || NO_VAT.test(l) || (fee && asksFee(l))) return false;
    const value = lastCents(l), over = amounts.length > 1 ? toCentsPlain(amounts[0]!.amount) : null, printed = ratesOn(l), r = rate(l);
    if (value === 0) return words;
    if (printed.length && r === null) return false;
    // No subtotal to hold it against: its words, and what it says it is over.
    const whole = block.length ? Math.max(most, toCentsPlain(due!.amount) - value) + added : null;
    if (fee && (r === null || !block.length)) return false;
    if (over !== null) return (whole === null || over <= whole + VAT_ROUNDED) && (r !== null ? isRate(value, r, over) : words && value * ONE <= over * MOST_RATE + ONE);
    if (r !== null && ((bases.some((b) => b > 0 && isRate(value, r, b)) && (!fee || single)) || together?.has(l))) return true;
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

/** The amount to pay: the first line with the best-ranked total label ("Balance due" before a bare "Total"). */
function chosenTotal(ls: string[]): Labelled | null {
  const all = totalLines(ls);
  if (!all.length) return labelColonTotal(ls);
  const best = Math.min(...all.map((x) => x.tier));
  return all.find((x) => x.tier === best) ?? null;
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
const CURRENCY_RULE = /^[\s\-•*]*(?:(?:all|alle|tous\s+les|toutes\s+les)\s+(?:amounts|prices|figures|bedragen|prijzen|beträge|betraege|preise|montants|prix|sommes)\b[^.\n]{0,20}?\b(?:in|en)\b|(?:amounts|prices|bedragen|prijzen|beträge|preise|montants|prix)\s+(?:are|zijn|sind|sont)\s+(?:all\s+)?(?:quoted\s+|stated\s+|shown\s+|vermeld\s+|angegeben\s+)?(?:in|en)\b|(?:invoice\s+)?currency\s*[:=]|(?:währung|waehrung|valuta|devise|munt(?:eenheid)?)\s*[:=]|(?:payable|zahlbar|te\s+betalen|betaalbaar)\s+(?:in|en)\b)([^\n]{0,80})/iu;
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
  if (amounts.length < 2) return null;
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
  return /[-−–—]\s*(?:[€$£]|[A-Z]{3})?\s*$/u.test(before) || /^\s*-(?!\s*\d)/.test(after)
    || (/\(\s*(?:[€$£]|[A-Z]{3})?\s*$/u.test(before) && /^\s*\)/.test(after)) || /^\s*CR\b/.test(after);
}

/** The labels a line between the subtotal and the total may start with, beside a VAT line. Anything else is not known to code. */
const starts = (words: string, led: string) => new RegExp(`^(?:[+\\-\u2013\u2022*]\\s*)?(?:(?:${led})\\s+)?(?:${words})${NOT_LETTER}`, "iu");
const ADDED = starts("verzend(?:ing|kosten)|bezorg(?:ing|kosten)|transportkosten|vracht(?:kosten)?|porto(?:kosten)?|(?:shipping|delivery|postage|freight|carriage)(?:\\s+(?:costs?|fees?|charges?|(?:and|&)\\s+handling))?|versand(?:kosten)?|lieferkosten|fracht(?:kosten)?|frais\\s+de\\s+port|handling(?:skosten|\\s+fee)?|administratiekosten|orderkosten|verpakkingskosten|packaging|verpackung(?:skosten)?|(?:brandstof|milieu|energie|spoed)?toeslag|(?:fuel\\s+)?surcharge|zuschlag|toeristenbelasting|(?:tourist|city)\\s+tax|kurtaxe|statiegeld|emballage|pfand|(?:bottle|refundable)\\s+deposit", "plus|zzgl\\.?");
const TAKEN_OFF = starts("(?:\\d{1,2}(?:[.,]\\d{1,2})?\\s*%\\s*)?(?:(?:klant|kwantum|staffel|actie|totaal)?korting|(?:(?:volume|trade|loyalty)\\s+)?discount|rebate|rabatt|nachlass|remise)|(?:retour|teruggave|returned)\\s+(?:statiegeld|emballage|pfand)|aanbetaling|aanbetaald|vooruitbetaling|vooruitbetaald|(?:reeds|al)\\s+(?:betaald|voldaan)|voorschot|down\\s+payment|deposit\\s+(?:paid|received)|advance\\s+payment|prepaid|already\\s+paid|paid\\s+on\\s+account|anzahlung|bereits\\s+(?:bezahlt|gezahlt)|acompte", "minus|less|af|abzgl\\.?");
const ROUNDED = starts("afronding(?:sverschil)?|rounding|rundung(?:sdifferenz)?", "plus|minus");
/** The most a rounding line may add or take off, in cents: cash is rounded to five cents. */
const MOST_ROUNDED = 5;
const TAX_WORDS = "(?:vat|btw|mwst\\.?|ust\\.?|tax|umsatzsteuer)";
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
function labelledDate(text: string, labels: string): string {
  const re = new RegExp(`^[ \\t]*(?:${labels})(?:[ \\t]*:[ \\t]*|[ \\t]+)(.+)$`, "gimu");
  for (const m of text.matchAll(re)) {
    const d = readDate(m[1]!);
    if (d) return d;
  }
  return "";
}

/** The IBAN after an "IBAN" label, exactly as long as its country's IBANs are (a BIC on the same line is not read into it). */
function ibanIn(text: string): string {
  const m = /IBAN[ \t]*:?[ \t]*([A-Z]{2}\d{2}(?:[ \t]?[A-Z0-9]){10,30})/i.exec(text);
  if (!m) return "";
  const run = m[1]!.replace(/\s+/g, "").toUpperCase();
  const len = IBAN_LENGTHS[run.slice(0, 2)];
  return len && run.length >= len ? run.slice(0, len) : run;
}

export { IBAN_LENGTHS, ibanValid };
export { creditedInvoiceNo } from "./creditNo.js";

/** An account without an IBAN (US, China, UK), its routing code, and the bank's country. */
function accountOf(text: string, iban: string, bic: string): Pick<ApReading, "account_number" | "routing_type" | "routing_value" | "bank_country"> {
  const number = firstMatch(text, /(?:account\s*(?:no\.?|number|nr\.?|#)|acct\.?\s*no\.?|rekeningnummer|kontonummer)\s*:?\s*([A-Z0-9][A-Z0-9 -]{4,40}[A-Z0-9])\s*$/im)
    .replace(/[\s-]/g, "").toUpperCase();
  const aba = firstMatch(text, /\b(?:ABA(?:\s*(?:routing\s*)?(?:no\.?|number))?|routing\s*(?:no\.?|number))\s*:?\s*(\d{9})\b/i);
  const sort = firstMatch(text, /\bsort\s*code\s*:?\s*(\d{2}[- ]?\d{2}[- ]?\d{2})\b/i).replace(/[- ]/g, "");
  const cnaps = firstMatch(text, /\bCNAPS(?:\s*code)?\s*:?\s*(\d{12})\b/i);
  const routing = aba ? { routing_type: "aba", routing_value: aba } : sort ? { routing_type: "sort_code", routing_value: sort } : cnaps ? { routing_type: "cnaps", routing_value: cnaps } : { routing_type: "", routing_value: "" };
  const named = firstMatch(text, /^[^\S\r\n]*(?:bank\s+country|country\s+of\s+(?:the\s+)?bank)\s*:?\s*([A-Z]{2})\b/im).toUpperCase();
  const country = iban ? iban.slice(0, 2) : named || (bic.length >= 6 ? bic.slice(4, 6) : "");
  return { account_number: iban ? "" : number, ...routing, bank_country: country };
}

/**
 * The issuer's name among the document's first lines. 21 Nov (after the held-out eval v15, v15-clean-hearadh-tagline: a
 * tagline above the name, "Handwoven in the Outer Hebrides since 1921", was read as the supplier and the invoice held as
 * another holder): before the invoice's heading, the first line that names a company (a legal form, in any script) and
 * is neither a field nor an address (no colon, no figure); else, as before, the first line with letters that is no heading.
 */
function vendorLine(ls: readonly string[]): string {
  const head = ls.findIndex((l) => HEADING.test(cleanText(l)));
  const named = ls.slice(0, head >= 0 ? head : Math.min(ls.length, 6))
    .find((l) => /\p{L}/u.test(l) && !/[:：\p{Nd}]/u.test(l) && namesACompany(cleanText(l)));
  return named ?? ls.find((l) => /\p{L}/u.test(l) && !HEADING.test(cleanText(l))) ?? "";
}

/**
 * 24 Dec 2026 (the pilot set, src/evals/pilotSet.ts): a number printed in groups, "Factuurnummer: KP 2026/3317" or
 * "2026 0452". The first was read as no number, so an ordinary bill was held; the second as "2026", so a supplier's next
 * bill had the same number. By the one rule of creditNo.ts (GROUPED_NO), after the number's label or, digits alone, in the
 * heading ("Factuur 2026 0452"); other words or a date right after it are read as before.
 */
const SPACED = [
  new RegExp(`^[ \\t]*(?:invoice\\s*(?:no\\.?|number|nr\\.?|#)|factuur[\\s-]*(?:nummer|nr\\.?|no\\.?)|rechnungs?[\\s-]*(?:nummer|nr\\.?))[ \\t]*[:#]?[ \\t]*${GROUPED_NO}`, "imu"),
  new RegExp(`^[ \\t]*(?:tax[ \\t]+)?(?:invoice|factuur|rechnung)[ \\t]+#?[ \\t]*(?=\\d)${GROUPED_NO}`, "imu"),
] as const;
function spacedNumber(text: string, where: 0 | 1): string {
  const said = firstMatch(text, SPACED[where]);
  return said && isGroupedNo(said) ? said : "";
}

/** Everything the document's own lines say, without a model. Never throws. */
export function parseApFallback(text: string): ApReading {
  const ls = lines(text ?? "");
  if (ls.length === 0) return { ...EMPTY };
  // The amounts, their labels and currency from the lines as numbers are read (amountLines); the name and the invoice
  // number as written.
  const als = amountLines(text ?? "");
  const total = chosenTotal(als);
  // Digits split by a mark that is no separator ("3‘400.00") are never read as the digits after it: left for a person.
  const asked = total && !total.amounts.at(-1)!.split ? total.amount : "", currency = invoiceCurrency(als, total);
  // Where all its printed lines add up to the total, the VAT is every VAT line together, and the subtotal the one that VAT
  // is over; else the first line of each, as before, and the checks say what does not add up.
  const sums = asked ? printedTotals(text, asked, currency) : null;
  const subtotal = sums?.subtotals.find((x) => toCentsPlain(x) + toCentsPlain(sums.tax || "0.00") === toCentsPlain(asked)) ?? labelledAmount(als, "subtotal")?.amount ?? "";
  // A number is read only when it ends where the word ends: "ВTX-2026-21" (a Cyrillic В) or "BTX-2026-2１" is not read
  // as part of itself; such a number is left empty for a person (red team round 2). 20 Nov (after the held-out eval v12:
  // "TŁ-2026-0151" was not read): Latin letters with marks (Ł, Ș, Ç) are a number's letters too, other alphabets' are not.
  // 22 Dec 2026 (the pilot walk): a credit note's own number, never the one of the invoice it credits (creditNo.ts).
  const credit = creditNumbers(text);
  const invoiceNo = credit ? credit.own : spacedNumber(text, 0) ||
    firstMatch(text, /(?:invoice\s*(?:no\.?|number|nr\.?|#)|factuur[\s-]*(?:nummer|nr\.?|no\.?)(?![a-z])|rechnungs?[\s-]*(?:nummer|nr\.?)(?![a-z])|gutschriftsnummer|gutschriftnummer|gutschrift-?nr\.?|credit\s*note\s*(?:no\.?|number|nr\.?|#)|creditnotanummer|creditnota\s*(?:nr\.?|nummer))\s*[:#]?\s*([A-Z0-9\u00C0-\u024F][A-Z0-9\u00C0-\u024F\-/.]*\d[A-Z0-9\u00C0-\u024F\-/.]*)(?=[\s,;)]|$)/im) ||
    spacedNumber(text, 1) ||
    firstMatch(text, /\b(?:invoice|factuur|rechnung)\s+#?\s*([A-Z0-9\u00C0-\u024F][A-Z0-9\u00C0-\u024F\-/.]*\d[A-Z0-9\u00C0-\u024F\-/.]*)(?=[\s,;)]|$)/im) ||
    // 18 Dec 2026 (live bench): a small business's "Nr. 2026/118" at the start of a line, with no word before it.
    firstMatch(text, /^[^\S\r\n]*(?:nr|no|nummer)\.?\s*[:#]?\s*([A-Z0-9\u00C0-\u024F][A-Z0-9\u00C0-\u024F\-/.]*\d[A-Z0-9\u00C0-\u024F\-/.]*)(?=[\s,;)]|$)/im);
  const due = labelledDate(text, "due\\s+date|payment\\s+due|due|vervaldatum|uiterste\\s+betaaldatum|fällig\\s+am|fällig|zahlbar\\s+bis|zahlungsziel");
  const issued = labelledDate(text, "invoice\\s+date|date\\s+of\\s+issue|issue\\s+date|factuurdatum|rechnungsdatum|datum|date");
  // A label as a whole word, then a colon (red team round 4: "Reflective safety vests" gave the reference "lective",
  // which the CFO signed and the payout carried); the payment-reference label wins over a bare "Ref:".
  // 22 Dec 2026: the whole of it, as it is printed ("5000 0567 8901 2345"), and no further (paymentRef.ts).
  const reference = referenceIn(text);
  // 19 Nov (after eval v7): the bank's lines as a bank reads them, in any script's digits, without invisible characters.
  const bankText = plainDigits(text.normalize("NFKC").replace(/\p{Cf}/gu, ""));
  const iban = ibanIn(bankText);
  const bic = bicIn(bankText);
  return {
    vendor: cleanText(vendorLine(ls)),
    vat_id: firstMatch(text, /\b(?:VAT(?:\s*(?:ID|number|no\.?|reg\.?\s*no\.?))?|BTW(?:-nummer|\s*nr\.?|-id)?|USt-?IdNr\.?|UID)\s*:?\s*([A-Z]{2}[A-Z0-9]{8,12})\b/).toUpperCase(),
    invoice_no: invoiceNo,
    issue_date: issued,
    due_date: due,
    currency,
    subtotal,
    tax: sums?.tax || (labelledAmount(als, "tax")?.amount ?? ""),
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

/** Every two-decimal amount written in the document. */
export function amountsIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const l of amountLines(text)) {
    for (const x of l.matchAll(AMOUNT_TOKEN)) {
      const a = decimalAmount(x[0]) || decimalAmount(x[0].split(/\s+/).pop() ?? "");
      if (a) out.add(a);
    }
  }
  return out;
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
  if (r.iban && !bankDoc.includes(plainAccount(r.iban))) return "the IBAN is not in the document";
  if (r.account_number && !bankDoc.replace(/-/g, "").includes(plainAccount(r.account_number).replace(/-/g, ""))) return "the account number is not in the document";
  const own = parseApFallback(text);
  // A model's figure alone is never accepted: the document's own total line must give the same (red team B).
  if (!own.total) return "the document's own lines give no total that code can check the reading against";
  // The invoice number too: one the document's own lines cannot read (a lookalike letter, another script's digits) is
  // never taken from a model; the duplicate checks would compare a number nobody can check (red team round 2).
  if (!own.invoice_no) return "the document's own lines give no invoice number that code can check the reading against";
  // The currency too: when the document's lines name one it must be the model's; when they are ambiguous, a person decides (A).
  if (!own.currency) return "the document's own lines do not say the currency unambiguously";
  const differ: string[] = (["total", "iban", "account_number", "routing_value", "invoice_no", "currency"] as const).filter((k) => own[k] && compact(own[k]) !== compact(r[k] ?? ""));
  // A subtotal or tax the document's lines give may not be dropped or changed (dropping them skips the sum check).
  for (const k of ["subtotal", "tax"] as const) if (own[k] && own[k] !== r[k]) differ.push(k);
  return differ.length ? `the reading differs from the document's own lines: ${differ.join(", ").replace(/_/g, " ")}` : null;
}
