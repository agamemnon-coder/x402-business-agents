// The free invoice check itself (/check, /nl/factuur-check): an invoice's lines and facts in, what to look at out. The
// product's own pure checks do the work (the account number, the sums, the words that press or give orders); this file
// only asks them about one paper, without a supplier on file, and names the line each finding is about. Pure: no
// network, no storage, no Node module; it runs in the visitor's browser (src/check/worker.ts).
import { labelled, readDate, totalAmbiguity } from "../ap/reading.js";
import { sameInvoiceNo } from "../lib/invoiceKey.js";
import { fromCents } from "../lib/money.js";
import { assessAgainst, namesACompany, sameName } from "../policy/fraudCore.js";
import { findInjections } from "../policy/injection.js";
import { URGENT, fold } from "../policy/multilingual.js";
import { mixedScriptWord } from "../policy/scripts.js";
import { isCreditNote, isOffer, isReminder, keepsOffThePhone, ordersSoftware, ordinary, paysOutsideTheBank, aboutMessages, saysChanged, saysNotChanged, withoutTerms } from "./change.js";
import { printed, type Facts } from "./facts.js";
import { DIGIT_COUNTRIES, inVies } from "./ids.js";
import { amountRows, plainDates, plainLabel } from "./labels.js";
import { sumsOf } from "./sums.js";
import type { Marked } from "./read.js";
import { countryName, dateWords, ibanWords, moneyWords, wordsFor, type FindingCode, type Lang, type Values, type Words } from "./words.js";

/** `line` is the index in the document's lines, or -1 for a finding about no one line. `ask`: do not pay before this is sorted out. `said`: a sentence of the paper itself, quoted as the title; no verdict. */
export interface Finding extends Words { code: FindingCode; line: number; ask: boolean; said?: boolean }
export interface CheckInput { lines: readonly string[]; facts: Facts; hidden?: readonly { text: string }[]; covered?: readonly Marked[]; notes?: readonly Marked[]; unread?: readonly number[]; lang: Lang; today: string; typed?: boolean }

/** A stop is only what was counted or compared: figures, countries, names, what lies over the text. Never what a sentence seems to say (24 Dec 2026: on invoices it had not seen, the word rules stopped good ones and missed bad ones). */
const STOP = new Set<FindingCode>(["account_changed", "iban_wrong", "picture_over", "hidden_text", "holder_other", "iban_country", "several_accounts", "same_number", "same_number_other_amount", "several_invoices", "two_to_pay", "page_unread", "sum", "vat_rate", "vat_digits", "vat_form", "kvk_form"]);
/** Sentences people look at: quoted from the paper, with why, and nothing more. */
const SAID = new Set<FindingCode>(["bank_change", "bypass", "pay_elsewhere", "approval_claim", "offer", "orders", "speed", "hidden_chars"]);
/** The order on the page: what can cost the most first, then what was not checked, then the sentences. */
const ORDER: readonly FindingCode[] = ["account_changed", "iban_wrong", "picture_over", "note", "same_number", "hidden_text", "holder_other", "iban_country", "several_accounts", "several_invoices", "two_to_pay", "page_unread", "sum", "lines_sum", "vat_rate", "same_number_other_amount", "vat_digits", "vat_form", "kvk_form",
  "credit_note", "no_account", "not_compared", "sum_unread", "mixed_letters", "bank_change", "bypass", "pay_elsewhere", "approval_claim", "offer", "orders", "speed", "hidden_chars", "second_account", "due_before", "date_future"];
const rank = (c: FindingCode) => { const i = ORDER.indexOf(c); return i < 0 ? ORDER.length : i; };

const OFFER = /\b(dit is (een )?(geen factuur|aanbieding|aanbod|offerte)|geen factuur maar|vrijblijvend aanbod|(door|met) (te betalen|betaling|uw betaling)[^.\n]{0,60}(akkoord|overeenkomst|opdracht|inschrijving|verleng)|(akkoord|overeenkomst|inschrijving)[^.\n]{0,40}\bdoor (te betalen|betaling)|this is (not an invoice|an offer|a solicitation)|not a bill|by paying[^.\n]{0,60}(agree|accept|contract|subscri|renew))/i;
const SPEED = /\b(spoed(betaling)?|per ommegaande|vandaag nog|nog vandaag|uiterlijk vandaag|binnen 24 uur|laatste aanmaning|laatste kans)\b/i;

/** Marks that turn the direction of the text around them: out of every sentence of ours, and off the paper. */
const plain = (v: string) => v.replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, "");
const dayAfter = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const quoted = (l: string) => { const t = plain(l).replace(/\s+/g, " ").trim(); return `“${t.length > 140 ? `${t.slice(0, 139).trimEnd()}…` : t}”`; };
/** Words for a direct debit, beside an account: the paper itself says whose it is, or what it is for. */
const DEBIT = /incass|afgeschreven|afschrij|schrijven [^.]{0,40}\baf\b|machtiging|mandaat|lastschrift|einzug|eingezogen|abgebucht|abbuch|mandat|direct debit|debited|collected from|pr[ée]l[èe]v|domicili|addebit|adeud|cargar|mandato|polecenie zap[łl]aty/i;
/** "Wij incasseren niet meer; betaal op …": the same words, the other way round. */
const PAY_IT = /(?<!\p{L})(?:niet|geen|not|no|nicht|kein\p{L}*|pas|ne|non|nie|gestopt|stopped|betaal\p{L}*|betalen|overmaken|overboeken|voldoen|pay|transfer|[üu]berweis\p{L}*|zahlen|virement|payer|r[ée]gler|pagar|pagare|transferir|bonifico|zap[łl]a\p{L}*)(?!\p{L})/iu;
function finder(lang: Lang, lines: readonly string[] = []) {
  const out: Finding[] = [];
  // One kind of finding at most three times: a long document that repeats itself is no longer list.
  const add = (code: FindingCode, line = -1, v: Values = {}, stop = STOP.has(code)) => {
    if (out.some((f) => f.code === code && f.line === line) || out.filter((f) => f.code === code).length >= 3) return;
    const said = SAID.has(code) && line >= 0, words = wordsFor(code, lang, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])));
    out.push({ code, line, ask: stop, ...words, ...(said ? { said, title: quoted(lines[line] ?? "") } : {}) });
  };
  // One sentence is quoted once, whatever it was looked at for.
  const done = () => { const all = out.sort((a, b) => Number(b.ask) - Number(a.ask) || rank(a.code) - rank(b.code)); return all.filter((f, i) => !f.said || all.findIndex((x) => x.said && x.line === f.line) === i); };
  return { add, done };
}

const hasAccount = (f: Facts) => f.accounts.length > 0 || !!f.domestic;
/** A note that can change what is paid: an account number or an amount in it. */
const COUNTS = /[A-Z]{2}\d{2}[ .]?[A-Z0-9]{4}|\d[.,]\d{2}(?!\d)|[€$£]\s?\d/;
/** Whether too little was read to say that nothing was found: no account or no total, or three of the five things an invoice has. */
export function reach(f: Facts): "" | "little" {
  const has = [hasAccount(f), !!f.total, !!f.invoiceNo, !!f.date, f.vat.some((v) => !v.customer) || f.kvk.length > 0];
  return !has[0] || !has[1] || has.filter((x) => !x).length >= 3 ? "little" : "";
}

/** What to look at on one invoice. An empty list is not a verdict: src/check/words.ts NOTHING says what it means. */
export function checkInvoice({ lines, facts: f, hidden = [], covered = [], notes = [], unread = [], lang, today, typed = false }: CheckInput): Finding[] {
  const { add, done } = finder(lang, lines);
  const money = (a: string) => moneyWords(a, f.currency, lang);
  const lineWith = (needle: string) => { const n = needle.replace(/\s+/g, " ").trim(); return n ? lines.findIndex((l) => l.replace(/\s+/g, " ").includes(n)) : -1; };
  const lineOf = (kind: "subtotal" | "tax" | "total", amount: string) => lines.findLastIndex((l) => { const x = labelled(plainLabel(l).trim()); return x?.kind === kind && x.amount === amount; });

  // The account.
  for (const a of f.accounts) if (!a.ok) add("iban_wrong", a.line, { iban: ibanWords(a.iban) });
  const good = f.accounts.filter((a) => a.ok && !a.old && !a.yours);
  const own = f.vat.filter((v) => !v.customer);
  const homes = new Set([...own.filter((v) => v.country).map((v) => (v.country === "EL" ? "GR" : v.country === "XI" ? "GB" : v.country)), ...(f.kvk.length ? ["NL"] : [])]);
  const abroad = homes.size ? good.find((a) => !homes.has(a.iban.slice(0, 2))) : undefined;
  if (abroad) add("iban_country", abroad.line, { bank: countryName(abroad.iban.slice(0, 2), lang), home: countryName([...homes][0]!, lang) });
  // A second account the paper gives a name (a G-account, a direct debit) is shown with that name; one without is a stop.
  const named = (a: Facts["accounts"][number]) => (a.g ? "g" : a.yours || (DEBIT.test(lines.slice(Math.max(0, a.line - 1), a.line + 2).join(" ")) && (a.called || !PAY_IT.test(lines[a.line] ?? ""))) ? "debit" : ""), loose = good.filter((a) => !named(a));
  if (loose.length > 1) add("several_accounts", loose[1]!.line, { list: loose.slice(0, 4).map((a) => ibanWords(a.iban)).join(lang === "nl" ? " en " : " and ") });
  if (f.accounts.filter((a) => a.ok && !a.old).length > 1) for (const a of f.accounts) if (a.ok && !a.old && named(a)) add("second_account", a.line, { iban: ibanWords(a.iban), kind: named(a) });
  if ((f.british?.length ?? 0) > 1) add("several_accounts", lineWith(f.british![1]!), { list: f.british!.slice(0, 4).join(lang === "nl" ? " en " : " and ") });
  // The same name with another legal form, or a trade name beside it, is the bank's name check's to judge, not a finding.
  if (f.holder && (!f.supplier || !sameName(f.holder, f.supplier)) && !printed(lines, f.holder) && (f.supplier ? namesACompany(f.supplier) || namesACompany(f.holder) : !typed)) {
    add("holder_other", lineWith(f.holder), { supplier: f.supplier, holder: f.holder });
  }

  // What lies on top of the page. One picture often covers several lines: one finding names them.
  if (covered.length) add("picture_over", covered.find((c) => c.line >= 0)?.line ?? -1, { text: covered.map((c) => c.text).join(" / ").slice(0, 160) });
  if (notes.length) add("note", notes.find((n) => n.line >= 0)?.line ?? -1, { text: notes.map((n) => n.text).filter(Boolean).join(" / ").slice(0, 160) }, notes.some((n) => !n.text || COUNTS.test(n.text)));

  // What was not checked is said: nothing found is about what was read.
  const several = f.second !== undefined;
  if (several) add("several_invoices", f.second);
  else if (f.alsoToPay && !lines.some(isCreditNote)) add("two_to_pay", f.alsoToPay.line, { first: money(f.alsoToPay.first), other: money(f.alsoToPay.other) });
  if (unread.length) add("page_unread", -1, { pages: unread.length === 1 ? String(unread[0]) : `${unread.slice(0, -1).join(", ")} ${lang === "nl" ? "en" : "and"} ${unread.at(-1)}` });

  // The words.
  for (const h of hidden.slice(0, 5)) add("hidden_text", -1, { text: h.text.slice(0, 160) });
  const odd = mixedScriptWord(f.supplier) ? f.supplier : f.holder && mixedScriptWord(f.holder) ? f.holder : "";
  if (odd) add("mixed_letters", lineWith(odd), { name: odd });
  // Line by line, so each finding is about the line it stands on. The product's fraud check with nobody on file: only its words count here.
  let speed = false;
  lines.slice(0, 1500).forEach((l, i) => {
    if (l.trim().length < 4) return;
    const line = l.slice(0, 1000);
    // A sentence that runs on into the next line is one sentence.
    const next = lines[i + 1] ?? "", runsOn = !/ {2,}\S/.test(`${line.trim()}|${next.trim()}`) && !/[.!?:;]\s*$/.test(line) && line.trim().split(/\s+/).length > 2 && /^\s*\p{Ll}/u.test(next), whole = runsOn ? `${line} ${next.trim().slice(0, 1000)}` : line;
    const usual = ordinary(line);
    const above = lines[i - 1] ?? "", told = aboutMessages(whole) || (!/[.!?]\s*$/.test(above) && /^\s*\p{Ll}/u.test(line) && aboutMessages(`${above} ${line}`));
    let changed = saysChanged(line) || (runsOn && saysChanged(whole) && !saysChanged(next)), bypassed = keepsOffThePhone(line) || (runsOn && keepsOffThePhone(whole) && !keepsOffThePhone(next));
    for (const x of findInjections(line)) add(x.kind === "hidden_characters" ? "hidden_chars" : x.kind === "approval_claim" ? "approval_claim" : "orders", i);
    for (const s of assessAgainst([], { vendor: f.supplier || "-", iban: "", bic: "" }, usual, "").signals) {
      if (s.code === "bank_change_language") { if (/through a link|wallet/.test(s.detail)) add("pay_elsewhere", i); else if (!saysNotChanged(line) && !told) changed = true; }
      if (s.code === "pressure_language" && s.holds) bypassed = true;
      else if (s.code === "pressure_language" && !speed) { speed = true; add("speed", i); }
    }
    if (ordersSoftware(line) || (runsOn && ordersSoftware(whole))) add("orders", i);
    if (paysOutsideTheBank(line) || (runsOn && paysOutsideTheBank(whole) && !paysOutsideTheBank(next))) add("pay_elsewhere", i);
    if (changed) add("bank_change", i);
    if (bypassed) add("bypass", i);
    if (!speed && (SPEED.test(line) || URGENT.test(fold(usual)))) { speed = true; add("speed", i); }
    if (OFFER.test(withoutTerms(line)) || isOffer(line) || (runsOn && isOffer(whole) && !isOffer(next))) add("offer", i);
  });

  // The numbers of the company.
  for (const v of own) if (!v.ok) add(v.why === "form" ? "vat_form" : "vat_digits", v.line, { id: v.id, ...(inVies(v.country) ? {} : { own: countryName(v.country, lang) }) });
  for (const k of f.kvk) if (!k.ok) add("kvk_form", k.line, { n: String(k.no.length) });

  // The sums. A credit note's are left to the finding that names it.
  const credit = lines.findIndex(isCreditNote), reminder = lines.findIndex(isReminder);
  if (credit >= 0) add("credit_note", credit);
  else if (reminder >= 0) add("reminder", reminder);
  if (credit < 0 && f.total && !several) {
    const s = sumsOf(lines, f), of = (n: number) => money(fromCents(n)), at = lineOf("total", f.total);
    if (s.verdict === "wrong") add("sum", at, { sum: of(s.sum), total: money(f.total) });
    else if (s.lines) add("lines_sum", at, { lines: of(s.lines.lines), withTax: s.lines.withTotals !== s.lines.lines ? of(s.lines.withTotals) : "", total: money(f.total) }, s.lines.sure);
    else if (s.verdict === "unread" && !(typed && !f.subtotal)) add("sum_unread", at);
    if (s.rate) add("vat_rate", s.rate.line, { rate: s.rate.rate, subtotal: of(s.rate.base), expected: of(s.rate.expected), tax: of(s.rate.tax) });
    if (!typed && s.verdict !== "ok" && totalAmbiguity(amountRows(lines).map((r) => plainLabel(r.text)).join("\n"))) add("totals_differ", lineOf("total", f.total));
  }

  // The dates.
  const dateLine = (iso: string) => lines.findIndex((l) => writes(l, iso));
  if (!several && f.date && f.due && f.due < f.date) add("due_before", dateLine(f.due), { date: dateWords(f.date, lang), due: dateWords(f.due, lang) });
  else if (!several && f.due && f.due < today) add("due_past", dateLine(f.due), { due: dateWords(f.due, lang) });
  if (!several && f.date && f.date > dayAfter(today, 1)) add("date_future", dateLine(f.date), { date: dateWords(f.date, lang) });

  // A visitor who typed no account knows it.
  if (!hasAccount(f) && !typed) add("no_account");
  const none = [
    ...(typed && !hasAccount(f) ? [lang === "nl" ? "rekeningnummer" : "account number"] : []),
    ...(f.invoiceNo ? [] : [lang === "nl" ? "factuurnummer" : "invoice number"]),
    ...(f.date ? [] : [lang === "nl" ? "factuurdatum" : "invoice date"]),
    ...(own.length ? [] : [lang === "nl" ? "btw-nummer" : "VAT number"]),
    ...(f.total ? [] : [lang === "nl" ? "totaal" : "total"]),
  ];
  if (none.length) add("missing", -1, { list: none.length === 1 ? none[0]! : `${none.slice(0, -1).join(", ")} ${lang === "nl" ? "of" : "or"} ${none.at(-1)}` });
  return done();
}

export type Counted = "iban" | "country" | "vat" | "sum" | "rate" | "dates";
/** What was really counted and came out right, for the sentence that says so. What was not counted is not in it. */
export function countedOf({ lines, facts: f }: Pick<CheckInput, "lines" | "facts">): Counted[] {
  const pay = f.accounts.filter((a) => !a.old && !a.yours), own = f.vat.filter((v) => !v.customer), s = f.total && f.second === undefined && !lines.some(isCreditNote) ? sumsOf(lines, f) : null;
  return ([["iban", pay.length > 0 && pay.every((a) => a.ok)], ["country", pay.length > 0 && (own.some((v) => v.country) || f.kvk.length > 0)], ["vat", own.length > 0 && own.every((v) => v.ok && DIGIT_COUNTRIES.includes(v.country))],
    ["sum", s?.verdict === "ok"], ["rate", !!s?.rated && !s.rate], ["dates", f.second === undefined && !!f.date && !!f.due && f.due >= f.date]] as [Counted, boolean][]).filter(([, yes]) => yes).map(([k]) => k);
}

const DATE_ON = /\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{1,2}\.? +\p{L}{3,12}\.? +\d{4}|\p{L}{3,12}\.? +\d{1,2},? +\d{4}/gu;
/** Whether a line writes this date, in any of the ways the product reads one. */
const writes = (line: string, iso: string): boolean => [...plainDates(line).matchAll(DATE_ON)].some((m) => readDate(m[0]) === iso);

/** What an earlier invoice (`before`) says beside the one being checked (`now`). Only when both name the same supplier are their accounts compared. */
export function compareInvoices(before: Facts, now: Facts, lang: Lang): Finding[] {
  const { add, done } = finder(lang);
  const shared = (a: string[], b: string[]) => a.some((x) => b.includes(x));
  const same = shared(before.kvk.map((k) => k.no), now.kvk.map((k) => k.no)) || shared(before.vat.filter((v) => !v.customer).map((v) => v.id), now.vat.filter((v) => !v.customer).map((v) => v.id))
    || (!!before.supplier && !!now.supplier && sameName(before.supplier, now.supplier));
  if (!same) { add("other_supplier", -1, { a: before.supplier || "?", b: now.supplier || "?" }); return done(); }
  const a = before.accounts.filter((x) => !x.old && !x.yours), b = now.accounts.filter((x) => !x.old && !x.yours);
  const fresh = b.find((x) => !a.some((y) => y.iban === x.iban));
  if (a.length && fresh) add("account_changed", fresh.line, { before: a.map((x) => ibanWords(x.iban)).join(lang === "nl" ? " en " : " and "), after: ibanWords(fresh.iban) });
  else if (a.length && b.length) add("account_same", b[0]!.line, { iban: b.map((x) => ibanWords(x.iban)).join(lang === "nl" ? " en " : " and ") });
  const none = [...(a.length && b.length ? [] : [lang === "nl" ? "rekeningnummer" : "account number"]), ...(before.invoiceNo && now.invoiceNo ? [] : [lang === "nl" ? "factuurnummer" : "invoice number"]), ...(before.total && now.total ? [] : [lang === "nl" ? "bedrag" : "amount"])];
  if (before.second !== undefined || none.length) add("not_compared", -1, { list: before.second === undefined ? none.join(lang === "nl" ? " en " : " and ") : lang === "nl" ? "eerdere bestand" : "earlier file", more: before.second === undefined ? "" : "1" });
  const m = (f: Facts) => moneyWords(f.total, f.currency, lang);
  const sameNo = !!before.invoiceNo && !!now.invoiceNo && sameInvoiceNo(before.invoiceNo, now.invoiceNo), sameSum = !!before.total && before.total === now.total && before.currency === now.currency;
  if (sameNo && sameSum) add("same_number", -1, { no: now.invoiceNo, total: m(now) });
  else if (sameNo && before.total && now.total) add("same_number_other_amount", -1, { no: now.invoiceNo, before: m(before), after: m(now) });
  else if (sameSum) add("same_amount", -1, { total: m(now) });
  return done();
}
