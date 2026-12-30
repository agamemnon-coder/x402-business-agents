// A supplier's statement of account ("rekeningoverzicht"), part 1: what its own lines say (docs/statement.md). Read by code
// from the document's text, never by a model: the number, the day, the amount and whether the supplier calls it open.
// Every number and amount keeps the place it was read from, and is shown only while it stands there (proven). A line that
// can be read two ways is not read: it is counted, and the page says so. Pure: no database, no model. The words are the
// document's: data, never an instruction.
import { strokeOrder } from "../ap/labels.js";
import { isGroupedNo } from "../ap/creditNo.js";
import { amountsOn, KNOWN_CODES, LOOSE_MONEY, negative, readDate, statedCurrencies } from "../ap/reading.js";
import { accountsPrinted } from "../ap/accountPrinted.js";
import { invoiceKey } from "../lib/invoiceKey.js";
import { toCents } from "../lib/money.js";

export interface StatementLine {
  /** Which line of the text it was read from, and its amount as printed there: what `proven` looks for. */
  at: number; said: string;
  no: string; date: string; kind: "invoice" | "credit"; cents: number;
  /** What the supplier says of it; "unknown" where the statement does not say, or not clearly. */
  state: "open" | "paid" | "unknown";
}
export interface StatementRead {
  lines: StatementLine[];
  /** The day of the statement, "" when it prints none; the first day a line of it names. */
  asOf: string; from: string;
  currencies: string[];
  /** The statement's own total and where it stands; null: it prints none. */
  total: { cents: number; at: number; said: string } | null;
  /** Whether what was read adds up to that total; "unclear": it does not say what is open, so nobody can add it up. */
  check: "fits" | "differs" | "no_total" | "unclear";
  /** Lines with an amount in the list that were not understood. */
  leftOut: number;
  /** It lists what happened (a running balance), not only what is open. */
  running: boolean;
  /** Payments on it that name no invoice: what they settled is not known. */
  loosePayments: number;
  lang: "nl" | "en";
}

const LINES_CAP = 1000, LINE_CAP = 300, HEAD = 25;
/** Never longer than it was allowed to be: one sign can become many here. */
const fold = (s: string) => s.normalize("NFKD").slice(0, LINE_CAP).replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
const linesOf = (text: string) => text.split(/\r?\n/).slice(0, LINES_CAP).map((l) => (l.length > LINE_CAP ? "" : l));

const DAY_OR_NO = "(?:\\s*(?:[:|–-]|per|op|van|tot(?: en met)?|t/m|voor|as (?:at|of)|at|for|to|on|no\\.?|nr\\.?|date|datum|period|periode)?\\s*[\\p{L}\\d ./-]*\\d[\\p{L}\\d ./-]*)?";
/** How a statement names itself, as a heading of its own or at the end of the letterhead's line. */
const OPEN_ITEMS = "(?:overzicht(?: van)?(?: uw| de)? )?(?:openstaande|open) (?:posten|facturen|rekeningen)(?:lijst|overzicht)?|(?:overview of |list of |statement of )?(?:open|outstanding) (?:items|invoices)(?: list| statement)?";
const NAME = `(?:maandelijks |uw |your |monthly |customer |supplier )?(?:rekening-?overzicht|factuur-?overzicht|klant-?overzicht|debiteuren-?overzicht|saldo-?overzicht|saldo-?opgave|${OPEN_ITEMS}|statement of (?:your )?account|(?:customer|account|supplier|monthly|invoice) statement|statement)`;
const TITLE = new RegExp(`^${NAME}${DAY_OR_NO}$`, "u"), TITLE_LAST = new RegExp(`\\b(?:b\\.?v\\.?|n\\.?v\\.?|ltd\\.?|limited|gmbh|v\\.?o\\.?f\\.?) ${NAME}${DAY_OR_NO}$`, "u");
/** Its own name as another paper: then it is that paper, whatever it lists. */
const OTHER_PAPER = /^\W*(?:(?:tax|vat|btw|verzamel|pro-?forma)[ -]?)?(?:invoice|factuur|rechnung|credit ?-?(?:note|nota|factuur|invoice)|(?:betalings)?herinnering|aanmaning|(?:payment )?reminder|kwitantie|receipt)(?: ?(?:nr|no|number|nummer)\b\.?)?\W*(?:[\p{L}\d./-]*\d[\p{L}\d./-]*)?$/u;
/** What a bill prints of itself: a number after its name, and the day it is to be paid by. On a statement, outside its list, either is a reason to ask. */
const OWN_NO = /(?<!\p{L})(?:factuur|invoice|rechnung|nota|bill|rekening)s?[ -]?(?:nummer|number|num|nr|no)?\.?[^\p{L}\d]{0,4}(?:(\p{L}{1,8})[ ./#-]{0,2})?(\d[\p{L}\d./-]{0,40}(?: \d{3,8}(?![\d.,]))?)/gu;
/** Words before a day or a year; other letters ("INV 2041") are the number's own. */
const NO_PREFIX = /^(?:date|datum|dated|van|of|per|op|on|tot|to|from|en|and|voor|for|in|jan\p{L}*|feb\p{L}*|m(?:aart|arch|ei|ay|rt|ar)|apr\p{L}*|jun\p{L}*|jul\p{L}*|aug\p{L}*|sep\p{L}*|o[kc]t\p{L}*|nov\p{L}*|dec\p{L}*)$/u;
const OWN_DUE = /(?<!\p{L})(?:verval(?:datum|dag)|uiterste betaaldatum|(?:payment )?due(?: date| on| by)?|(?:te betalen|betaalbaar) (?:voor|uiterlijk|op))[^\p{L}\d]{0,4}(?:\d{1,4}[./-]\d{1,2}[./-]\d{1,4}|\d{1,2}\.? \p{L}{3,9}\.? \d{4})/u;
const BANK = /\bbank ?(?:statement|afschrift)|rekeningafschrift/;

/** The columns of its table that hold money, in the order they are printed. */
type Column = "amount" | "net" | "tax" | "paid" | "open" | "debit" | "credit" | "balance";
const COLUMNS: readonly (readonly [Column, string])[] = [
  ["open", "openstaand(?: bedrag| saldo)?|open(?:staand)? bedrag|nog te (?:betalen|voldoen)|restant|outstanding(?: amount)?|open amount|amount (?:due|outstanding|open)|open(?! ?date)"],
  ["net", "(?:bedrag |amount |totaal |total )?(?:excl\\.?(?:usief)? ?(?:btw|vat)|netto|net)(?: bedrag| amount)?"], ["tax", "btw(?:-?bedrag)?|vat(?: amount)?"],
  ["paid", "betaald(?: bedrag)?|ontvangen|voldaan|amount paid|paid|received"],
  ["debit", "debet|debit|af"], ["credit", "credit(?! ?no)|bij"], ["balance", "saldo|balance"],
  ["amount", "(?:factuur|origineel |oorspronkelijk |totaal)?bedrag|(?:invoice |original |total )?amount|totaal|total"],
];
const COLUMN = new RegExp(COLUMNS.map(([k, re]) => `(?<${k}>(?<!\\p{L})(?:${re})(?!\\p{L}))`).join("|"), "gu");
const NO_LABEL = /(?<!\p{L})(?:(?:factuur|document|stuk|boekstuk)[ -]?(?:nummer|nr\.?|no\.?)?|(?:invoice|document|doc\.?)(?: (?:number|no\.?|nr\.?))?|nummer|number|nr\.?|no\.?)(?!\p{L})/u, BEFORE_NO = /(?<!\p{L})(?:(?:uw |your |onze |our )?(?:referentie|reference|ref|kenmerk|order\p{L}*)|omschrijving|description|details|type)(?!\p{L})/u;

const CREDIT = /\b(?:credit ?-?(?:nota|note|factuur|invoice|memo)|creditering|gutschrift)\b/, PAYMENT = /\b(?:betaling|ontvangst|ontvangen|incasso|received|overboeking|payment|remittance|bank transfer|receipt)\b/, OPENING = /\b(?:begin ?saldo|openingssaldo|vorig saldo|saldo vorige? \p{L}+|opening balance|previous balance|balance (?:(?:brought )?forward|b\/?f)|brought forward)\b/u;
const PASSED_ON = /^\W*(?:sub-? ?tota\p{L}+|transport|over te brengen|carried (?:forward|over)|balance carried|te transporteren)\b/u;
const STILL_OPEN = /\b(?:niet (?:betaald|voldaan)|nog niet|onbetaald|unpaid|not (?:yet )?paid|open|openstaand|outstanding|overdue|vervallen|due)\b/, SETTLED = /\b(?:betaald|voldaan|paid|settled)\b/;
/** The total of what is open; a part of it (overdue only, VAT) is none. */
const TOTAL_OPEN = /^\W*(?:(?:eind)?totaal (?:nog )?(?:openstaand|open|te betalen|te voldoen|verschuldigd|saldo)|(?:totaal )?openstaand (?:saldo|bedrag|totaal)|eindsaldo|(?:nog )?te (?:betalen|voldoen)|saldo(?! \p{L}*vorig)|total (?:outstanding|open|due|amount due|balance)|(?:closing|outstanding|statement|current) balance|balance (?:due|outstanding)|amount (?:due|outstanding))(?!\p{L})/u, TOTAL = /^\W*(?:(?:eind)?totaal|total)(?!\p{L})/u;
const PART = /\b(?:vervallen|achterstallig|overdue|btw|vat|excl\p{L}*|facturen|creditnota\p{L}*|invoices|credits?|dagen|days|payments|betalingen)\b/u;

const DATES = /(?<![\d.,/-])(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}([./-])\d{1,2}\1(?:\d{4}|\d{2}))(?![\d/-])|(?<!\d)\d{1,2}\.? \p{L}{3,9}\.? \d{4}(?!\d)/gu;
const AMOUNT = /^[-(]?(?:\d{1,3}(?:[.,']\d{3})*|\d+)[.,]\d{2}\)?-?$/;
const NUMBER = /^(?=.*\d)[\p{L}\d][\p{L}\d./_-]{0,38}$/u;
const mask = (s: string, start: number, end: number) => `${s.slice(0, start)}${"_".repeat(end - start)}${s.slice(end)}`;

/** The words on a line that can be a document's number, dates and amounts left out. */
function numbersOn(line: string): { no: string; start: number; end: number }[] {
  const words = [...line.matchAll(/[^\s|;]+/g)].map((m) => ({ t: m[0].replace(/^[#:("']+|[:,)"'.]+$/g, ""), start: m.index + (/^[#:("']+/.exec(m[0])?.[0].length ?? 0) }));
  const out: { no: string; start: number; end: number }[] = [];
  for (let i = 0; i < words.length; i++) {
    const { t, start } = words[i]!, next = words[i + 1];
    // "2026 0452", "KP 3317": one number in two groups, as src/ap/creditNo.ts reads it on a bill.
    const two = next && !AMOUNT.test(next.t) && line.slice(start + t.length, next.start) === " " && ((/^\d{4}$/.test(t) && /^\d{3,8}$/.test(next.t)) || (/^[A-Z]{1,5}$/.test(t) && !KNOWN_CODES.has(t) && /^\d{2,}[\w/-]*$/.test(next.t))) ? `${t} ${next.t}` : "";
    if (two && isGroupedNo(two)) { out.push({ no: two, start, end: next!.start + next!.t.length }); i++; continue; }
    const digits = t.replace(/\D/g, "").length;
    if (!NUMBER.test(t) || AMOUNT.test(t) || t.includes("_") || digits < (/^\p{L}{2,}[-/]\d/u.test(t) ? 1 : /\p{L}/u.test(t) ? 2 : 3) || /^(?:19|20)\d\d$/.test(t) || accountsPrinted(t).length) continue;
    out.push({ no: t, start, end: start + t.length });
  }
  return out;
}

const markOf: Readonly<Record<string, string>> = { "€": "EUR", $: "USD", "£": "GBP" };
const moneyMarks = (line: string) => [...line.matchAll(/[€$£]|(?<![\p{L}\d-])[A-Z]{3}(?![\p{L}\d-])/gu)].flatMap((m) => markOf[m[0]] ?? (KNOWN_CODES.has(m[0]) ? [m[0]] : []));

interface Row { at: number; no: string; date: string; words: string; sums: { cents: number; said: string }[]; marks: string[] }

/** `apart`: "Amount Outstanding" as two columns; a PDF puts one blank between two columns and between two words. */
function columnsOf(line: string, apart = false): Column[] {
  return [...(apart ? fold(line).replace(/ (?=(?:open|outstanding|due(?! ?date)|openstaand|saldo|bedrag)(?!\p{L}))/gu, "  ") : fold(line)).matchAll(COLUMN)].map((m) => Object.entries(m.groups!).find(([, v]) => v !== undefined)![0] as Column);
}
const isHeader = (l: string) => { const f = fold(l); return (NO_LABEL.test(f) || /(?<!\p{L})(?:date|\p{L}*datum)(?!\p{L})/u.test(f)) && !amountsOn(l).length && !/\d{3}/.test(f) && columnsOf(l).length > 0; };

/** What a statement's lines say. `known`: whether a number stands in the company's own books, to tell the number's column from another one. */
export function readStatement(text: string, known: (no: string) => boolean = () => false, now = new Date()): StatementRead {
  const all = linesOf(text), order = strokeOrder(text), day = (s: string) => readDate(s, now, order);
  const head = all.findIndex(isHeader), label = head < 0 ? "" : fold(all[head]!);
  const no = NO_LABEL.exec(label), before = BEFORE_NO.exec(label), last = !!no && !!before && before.index < no.index;
  const rows: Row[] = [];
  let leftOut = 0, opening: number | null = null, total: (StatementRead["total"] & { strong: boolean }) | null = null;
  for (const [at, line] of all.entries()) {
    if (at <= head || !line.trim() || isHeader(line)) continue;
    let rest = line, date = "";
    for (const m of line.matchAll(DATES)) { if (!date) date = day(m[0]); rest = mask(rest, m.index, m.index + m[0].length); }
    const words = fold(rest.replace(/_+/g, " ")), nos = numbersOn(rest), named = nos.filter((x) => known(x.no));
    for (const x of nos) rest = mask(rest, x.start, x.end);
    // Two columns with one blank between them are two amounts ("121,00 221,00").
    const found = amountsOn(rest.replace(/(?<=[.,]\d{2})\s(?=\s*\d)/g, "x"));
    // Money written another way ("€ 121,-") on a line of the list: not read, and said so.
    if (!found.length) { if (date && nos.length && LOOSE_MONEY.test(rest)) leftOut++; continue; }
    const sums = found.map((a) => ({ cents: toCents(a.amount) * (negative(rest, a) ? -1 : 1), said: line.slice(a.start, a.end) })), sure = found.every((a) => !a.others.length && !a.split);
    if (TOTAL_OPEN.test(words) || TOTAL.test(words)) {
      // The strongest name wins, the last of the same strength: "Totaal" above "Totaal openstaand" is only a sum on the way.
      const strong = TOTAL_OPEN.test(words), end = sums.at(-1)!;
      if (sure && !PART.test(words) && (strong || !total?.strong)) total = { cents: end.cents, at, said: end.said, strong };
      continue;
    }
    if (PASSED_ON.test(words)) continue;
    if (OPENING.test(words)) { if (sure && !rows.length) opening = sums.at(-1)!.cents; else leftOut++; continue; }
    const pick = named.length === 1 ? named[0] : named.length ? undefined : last ? nos.at(-1) : nos[0], kind = CREDIT.test(words) || PAYMENT.test(words) || /\b(?:factuur|invoice)\b/.test(words);
    // Nothing that says it is a line of the list: an address, a table of how old the debt is.
    if (!date && !(kind && nos.length)) { if (total === null && rows.length && nos.length) leftOut++; continue; }
    if (!sure || (!pick && !PAYMENT.test(words))) { leftOut++; continue; }
    rows.push({ at, no: pick?.no ?? "", date, words, sums, marks: moneyMarks(rest) });
  }

  const title = all.slice(0, HEAD).map(fold).find((l) => TITLE.test(l) || TITLE_LAST.test(l)) ?? "", onlyOpen = new RegExp(OPEN_ITEMS, "u").test(title);
  // Read as two columns only where the lines have an amount for each of them.
  const joined = head < 0 ? [] : columnsOf(all[head]!), columns = rows.some((r) => r.sums.length > joined.length) && head >= 0 ? columnsOf(all[head]!, true) : joined;
  const run = runs(rows, columns, opening), got = run ?? items(rows, columns, onlyOpen, total);
  const lines = got.lines, asOf = all.slice(0, head < 0 ? HEAD : head).reduce((d, l) => {
    const f = fold(l);
    return d || (TITLE.test(f) || TITLE_LAST.test(f) || (/(?<!\p{L})(?:(?:statement |overzichts?|peil|print|afdruk)?(?:datum|date)|per|as (?:at|of))(?!\p{L})/u.test(f) && !/verval|due|btw|vat/.test(f)) ? day(l) : "");
  }, "");
  const closing = run ? run.end : null, seen = new Set(rows.flatMap((r) => r.marks).concat(total ? moneyMarks(all[total.at]!) : []));
  const dutch = (text.match(/\b(?:factuur\w*|datum|bedrag|openstaand\w*|overzicht|betaling\w*|saldo|totaal|geachte|omschrijving)\b/gi) ?? []).length, english = (text.match(/\b(?:invoices?|date|amount|outstanding|statement|payments?|balance|total|dear|description)\b/gi) ?? []).length;
  return {
    lines, asOf: asOf && asOf <= now.toISOString().slice(0, 10) ? asOf : "", from: rows.map((r) => r.date).filter(Boolean).sort()[0] ?? "",
    currencies: [...(seen.size ? seen : new Set(statedCurrencies(text)))].sort(), total: total && { cents: total.cents, at: total.at, said: total.said },
    check: !total ? "no_total" : run ? (closing === total.cents && !got.leftOut ? "fits" : "differs") : got.sum === null ? "unclear" : got.sum === total.cents ? "fits" : "differs",
    leftOut: leftOut + got.leftOut, running: !!run, loosePayments: got.loose, lang: dutch > english ? "nl" : "en",
  };
}

interface Got { lines: StatementLine[]; leftOut: number; loose: number; sum: number | null }
const kindOf = (r: Row, cents: number): "invoice" | "credit" => (CREDIT.test(r.words) || cents < 0 ? "credit" : "invoice");

/**
 * A list with a running balance: the balance before and after a line prove what the line did, so an amount in the wrong
 * column is never read as an invoice. Null: the last column is no running balance (or there is none).
 */
function runs(rows: readonly Row[], columns: readonly Column[], opening: number | null): (Got & { end: number }) | null {
  if (!columns.includes("balance") || columns.includes("open") || rows.length === 0) return null;
  const lines: StatementLine[] = [], paid: { key: string; cents: number }[] = [];
  let was = opening ?? 0, leftOut = 0, loose = 0, moved = 0;
  for (const r of rows) {
    const now = r.sums.at(-1)!.cents, by = now - was, own = r.sums.slice(0, -1).find((s) => Math.abs(s.cents) === Math.abs(by));
    was = now;
    if (!own || by === 0) { leftOut++; continue; }
    moved++;
    if (by < 0 && !CREDIT.test(r.words) && (PAYMENT.test(r.words) || !r.no)) { if (r.no) paid.push({ key: invoiceKey(r.no), cents: -by }); else loose++; continue; }
    if (!r.no) { leftOut++; continue; }
    lines.push({ at: r.at, said: own.said, no: r.no, date: r.date, kind: by < 0 ? "credit" : "invoice", cents: Math.abs(by), state: "unknown" });
  }
  // One line only proves nothing of a balance that runs; and a balance per invoice ("Amount", "Balance") does not run.
  if (moved < 2 || leftOut > moved) return null;
  settle(lines, paid, loose);
  return { lines, leftOut, loose, sum: null, end: was };
}

/** What a list says of each line by the payments on it: one that names an invoice for all of it settled it; one that names none may have settled any. */
function settle(lines: readonly StatementLine[], paid: readonly { key: string; cents: number }[], loose: number): void {
  for (const l of lines) {
    const got = paid.filter((p) => p.key === invoiceKey(l.no)).reduce((n, p) => n + p.cents, 0);
    l.state = got && got >= l.cents ? "paid" : loose ? "unknown" : "open";
  }
}

/** A list of invoices, each with its own amounts. */
function items(rows: readonly Row[], columns: readonly Column[], onlyOpen: boolean, total: { cents: number; strong: boolean } | null): Got {
  const lines: StatementLine[] = [], opens: (number | null)[] = [], all: number[] = [], paid: { key: string; cents: number }[] = [];
  const cols: Column[] = columns.map((c) => (c === "balance" ? "open" : c)), at = cols.indexOf("open"), first = cols[0] === "amount";
  // "Balance" is what is left of each invoice only while it is never more than that invoice; else it runs, and says nothing of one line.
  const each = !columns.includes("balance") || rows.every((r) => r.sums.length !== cols.length || Math.abs(r.sums[at]!.cents) <= Math.max(...r.sums.filter((_, i) => i !== at).map((s) => Math.abs(s.cents)), 0));
  // Two columns, one for what is billed and one for what came off, and no balance: the words of the line say which it is.
  const sides = cols.length === 2 && cols.every((c) => c === "debit" || c === "credit");
  let leftOut = 0, loose = 0;
  for (const r of rows) {
    const whole = r.sums.length === cols.length, of = (c: Column) => (whole ? r.sums[cols.indexOf(c)] : undefined);
    const own = whole ? of("amount") ?? of("debit") ?? of("open") ?? of("credit") : !cols.length ? (r.sums.length === 1 ? r.sums[0] : undefined) : (first || sides) && r.sums.length < cols.length ? r.sums[0] : undefined;
    if (!own) { leftOut++; continue; }
    const kind = kindOf(r, own.cents), sign = (n: number) => (kind === "credit" ? -Math.abs(n) : n), left = each ? of("open") : undefined;
    if (PAYMENT.test(r.words) && !CREDIT.test(r.words)) { if (r.no) paid.push({ key: invoiceKey(r.no), cents: Math.abs(own.cents) }); else loose++; opens.push(-Math.abs(own.cents)); all.push(-Math.abs(own.cents)); continue; }
    const state = left ? (left.cents === 0 ? "paid" : "open") : STILL_OPEN.test(r.words) ? "open" : SETTLED.test(r.words) ? "paid" : onlyOpen && r.sums.length === 1 ? "open" : "unknown";
    lines.push({ at: r.at, said: own.said, no: r.no, date: r.date, kind, cents: Math.abs(own.cents), state });
    opens.push(state === "paid" ? 0 : state === "unknown" ? null : sign(left?.cents ?? own.cents)); all.push(sign(own.cents));
  }
  // What it does not say line by line its own total may prove: everything on it together is exactly what it says is open.
  const sum = all.reduce((n, x) => n + x, 0);
  if (lines.length && lines.every((l) => l.state === "unknown") && total?.strong && !leftOut && sum === total.cents) { settle(lines, paid, loose); return { lines, leftOut, loose, sum }; }
  return { lines, leftOut, loose, sum: opens.some((o) => o === null) ? null : opens.reduce<number>((n, x) => n + (x ?? 0), 0) };
}

const TITLE_AT_END = new RegExp(`(?:^|\\s+)${NAME}${DAY_OR_NO}$`, "u"), CUSTOMER = /^\W*(?:aan|t\.?a\.?v\.?|t\.?n\.?v\.?|klant\p{L}*|debiteur\p{L}*|to|for|voor|attn|bill to|customer\p{L}*|account(?: name)?)\b/iu;
/** The names its letterhead can hold: each line above the list, also without the heading or the address behind a company's name. The customer's own line is none. */
export function letterhead(text: string): string[] {
  const all = linesOf(text), end = all.findIndex(isHeader), out = new Set<string>();
  for (const l of all.slice(0, end < 0 ? HEAD : Math.min(end, HEAD))) {
    if (!/\p{L}{2}/u.test(l) || CUSTOMER.test(l)) continue;
    const plain = l.trim(), t = fold(plain).length === plain.length ? TITLE_AT_END.exec(fold(plain)) : null, form = /^.{2,80}?\b(?:b\.?\s?v|n\.?v|gmbh|ltd|limited|v\.?o\.?f|llp|plc|ag|s\.?a)\b\.?/i.exec(plain);
    for (const c of [plain, t ? plain.slice(0, t.index) : "", form?.[0] ?? "", plain.split(/\s{2,}|\t|[|,•]/)[0]!]) if (c.trim()) out.add(c.trim());
  }
  return [...out];
}

/** Only the lines whose number and amount stand on that very line of the text, whoever read them; the rest is left out, and counted. */
export function proven(lines: readonly StatementLine[], text: string): { lines: StatementLine[]; dropped: number } {
  const all = linesOf(text);
  const kept = lines.filter((l) => {
    const line = all[l.at] ?? "", a = line.indexOf(l.said);
    return !!l.no && !!l.said && a >= 0 && line.includes(l.no) && amountsOn(l.said).some((x) => toCents(x.amount) === l.cents);
  });
  return { lines: kept, dropped: lines.length - kept.length };
}

/** Whether a document is a statement of account: its heading says so, nothing in the heading says it is another paper, and it is a list: a numbered line with an amount, or more than one that could not be read. */
export function isStatement(text: string): boolean { return statementBy(text) !== null; }

/** The same, and whether anything beside its list says that it is a bill as well: "doubted" is for a person to say. Null: it is none. */
export function statementBy(text: string): "sure" | "doubted" | null {
  const top = linesOf(text).filter((l) => l.trim()).slice(0, HEAD).map(fold), at = top.findIndex((l) => TITLE.test(l) || TITLE_LAST.test(l));
  if (at < 0 || top.some((l) => BANK.test(l)) || top.slice(0, Math.max(at + 1, 12)).some((l) => OTHER_PAPER.test(l) && !amountsOn(l).length)) return null;
  const r = readStatement(text);
  if (!r.lines.length && r.leftOut < 2) return null;
  const listed = new Set(r.lines.map((l) => l.at));
  return linesOf(text).some((l, n) => /\d/.test(l) && !listed.has(n) && billsItself(fold(l))) ? "doubted" : "sure";
}

/** Whether this line, which is none of the list, gives a bill's own number or its last day. What was paid on another bill is neither. */
function billsItself(l: string): boolean {
  if (OWN_DUE.test(l)) return true;
  if (PAYMENT.test(l) || accountsPrinted(l).length) return false;
  return [...l.matchAll(OWN_NO)].some(([, letters, no = ""]) => no.replace(/\D/g, "").length >= 3 && ((!!letters && !NO_PREFIX.test(letters)) || !/^(?:(?:19|20)\d\d|\d{1,4}[./-]\d{1,2}[./-]\d{1,4})[./-]*$/.test(no)));
}
