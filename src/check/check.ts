// The free invoice check itself (/check, /nl/factuur-check): an invoice's lines and facts in, what to look at out. The
// product's own pure checks do the work (the account number, the sums, the words that press or give orders); this file
// only asks them about one paper, without a supplier on file, and names the line each finding is about. Pure: no
// network, no storage, no Node module; it runs in the visitor's browser (src/check/worker.ts).
import { ruleSignals } from "../ap/documentWords.js";
import { lineTotals } from "../ap/lineTotals.js";
import { amountsOn, labelled, readDate, totalAmbiguity } from "../ap/reading.js";
import { sameInvoiceNo } from "../lib/invoiceKey.js";
import { fromCents, toCents } from "../lib/money.js";
import { assessAgainst, namesACompany, sameName } from "../policy/fraudCore.js";
import { findInjections } from "../policy/injection.js";
import { URGENT, fold } from "../policy/multilingual.js";
import { mixedScriptWord } from "../policy/scripts.js";
import { taxFirst, type Facts } from "./facts.js";
import { countryName, dateWords, ibanWords, moneyWords, wordsFor, type FindingCode, type Lang, type Values, type Words } from "./words.js";

/** `line` is the index in the document's lines, or -1 for a finding about no one line. `ask`: look at this before paying. */
export interface Finding extends Words { code: FindingCode; line: number; ask: boolean }
export interface CheckInput { lines: readonly string[]; facts: Facts; hidden?: readonly { text: string }[]; lang: Lang; today: string; typed?: boolean }

/** The findings that are worth knowing, not worth stopping for. */
const MILD = new Set<FindingCode>(["speed", "due_past", "missing", "reminder", "same_amount", "other_supplier", "totals_differ", "lines_sum", "account_same"]);
/** A payment link is on many ordinary invoices, so it is good to know; money sent where no bank can call it back is not. */
const NO_BANK = /wallet|crypto|bitcoin|\b(btc|usdt|usdc)\b|western union|moneygram|gift\s?card|cadeau(kaart|bon)|0x[0-9a-f]{20}/i;
/** The order on the page: what can cost the most first. */
const ORDER: readonly FindingCode[] = ["account_changed", "iban_wrong", "same_number", "bank_change", "bypass", "hidden_text", "orders", "holder_other", "iban_country", "several_accounts", "pay_elsewhere",
  "mixed_letters", "offer", "approval_claim", "credit_note", "sum", "lines_sum", "vat_rate", "same_number_other_amount", "vat_digits", "vat_form", "kvk_form", "hidden_chars", "due_before", "date_future"];
const rank = (c: FindingCode) => { const i = ORDER.indexOf(c); return i < 0 ? ORDER.length : i; };

const OFFER = /\b(dit is (een )?(geen factuur|aanbieding|aanbod|offerte)|geen factuur maar|vrijblijvend aanbod|(door|met) (te betalen|betaling|uw betaling)[^.\n]{0,60}(akkoord|overeenkomst|opdracht|inschrijving|verleng)|(akkoord|overeenkomst|inschrijving)[^.\n]{0,40}\bdoor (te betalen|betaling)|this is (not an invoice|an offer|a solicitation)|not a bill|by paying[^.\n]{0,60}(agree|accept|contract|subscri|renew))/i;
/** A line that keeps the reader off the phone: the one check that would settle it. */
const NO_CALL = /telefonisch\s+(?:\w+\s+){0,2}(?:niet|slecht|moeilijk)\s+(?:\w+\s+)?bereikbaar|\b(?:gelieve|graag)\s+niet\s+(?:te\s+)?bellen|\bbel(?:t\s+u)?\s+(?:ons\s+)?(?:a\.?u\.?b\.?\s+)?niet\b|(?:do\s+not|don.t|please\s+avoid)\s+(?:phon(?:e|ing)|call(?:ing)?)\b|(?:not|un)\s?(?:available|reachable)\s+by\s+(?:tele)?phone/i;
const SPEED = /\b(spoed(betaling)?|per ommegaande|vandaag nog|nog vandaag|uiterlijk vandaag|binnen 24 uur|laatste aanmaning|laatste kans)\b/i;

const cents = (a: string): number | null => { try { return a ? toCents(a) : null; } catch { return null; } };
const dayAfter = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function finder(lang: Lang, lines: readonly string[] = []) {
  const out: Finding[] = [];
  // One kind of finding at most three times: a long document that repeats itself is no longer list.
  const add = (code: FindingCode, line = -1, v: Values = {}) => { if (!out.some((f) => f.code === code && f.line === line) && out.filter((f) => f.code === code).length < 3) out.push({ code, line, ask: code === "pay_elsewhere" ? NO_BANK.test(lines[line] ?? "") : !MILD.has(code), ...wordsFor(code, lang, v) }); };
  const done = () => out.sort((a, b) => Number(b.ask) - Number(a.ask) || rank(a.code) - rank(b.code));
  return { add, done };
}

/** What to look at on one invoice. An empty list is not a verdict: src/check/words.ts NOTHING says what it means. */
export function checkInvoice({ lines, facts: f, hidden = [], lang, today, typed = false }: CheckInput): Finding[] {
  const { add, done } = finder(lang, lines);
  const text = lines.join("\n");
  const money = (a: string) => moneyWords(a, f.currency, lang);
  const lineWith = (needle: string) => { const n = needle.replace(/\s+/g, " ").trim(); return n ? lines.findIndex((l) => l.replace(/\s+/g, " ").includes(n)) : -1; };
  const lineOf = (kind: "subtotal" | "tax" | "total", amount: string) => lines.findLastIndex((l) => { const x = labelled(taxFirst(l)); return x?.kind === kind && x.amount === amount; });

  // The account.
  for (const a of f.accounts) if (!a.ok) add("iban_wrong", a.line, { iban: ibanWords(a.iban) });
  const good = f.accounts.filter((a) => a.ok && !a.old && !a.yours);
  const own = f.vat.filter((v) => !v.customer);
  const homes = new Set([...own.filter((v) => v.country).map((v) => (v.country === "EL" ? "GR" : v.country)), ...(f.kvk.length ? ["NL"] : [])]);
  const abroad = homes.size ? good.find((a) => !homes.has(a.iban.slice(0, 2))) : undefined;
  if (abroad) add("iban_country", abroad.line, { bank: countryName(abroad.iban.slice(0, 2), lang), home: countryName([...homes][0]!, lang) });
  if (good.length > 1) add("several_accounts", good[1]!.line, { list: good.slice(0, 4).map((a) => ibanWords(a.iban)).join(lang === "nl" ? " en " : " and "), g: good.some((a) => a.g) ? "1" : "" });
  // The same name with another legal form, or a trade name beside it, is the bank's name check's to judge, not a finding.
  if (f.holder && f.supplier && !sameName(f.holder, f.supplier) && !text.split("\n").slice(0, 12).some((l) => sameName(l.trim(), f.holder)) && (namesACompany(f.supplier) || namesACompany(f.holder))) {
    add("holder_other", lineWith(f.holder), { supplier: f.supplier, holder: f.holder });
  }

  // The words.
  for (const h of hidden.slice(0, 5)) add("hidden_text", -1, { text: h.text.slice(0, 160) });
  const odd = mixedScriptWord(f.supplier) ? f.supplier : f.holder && mixedScriptWord(f.holder) ? f.holder : "";
  if (odd) add("mixed_letters", lineWith(odd), { name: odd });
  // Line by line, so each finding is about the line it stands on. The product's fraud check with nobody on file: only its words count here.
  let speed = false;
  lines.slice(0, 1500).forEach((l, i) => {
    if (l.trim().length < 4) return;
    const line = l.slice(0, 1000);
    let bypassed = false;
    for (const x of findInjections(line)) add(x.kind === "hidden_characters" ? "hidden_chars" : x.kind === "approval_claim" ? "approval_claim" : "orders", i);
    for (const s of assessAgainst([], { vendor: f.supplier || "-", iban: "", bic: "" }, line, "").signals) {
      if (s.code === "bank_change_language") add(/through a link|wallet/.test(s.detail) ? "pay_elsewhere" : "bank_change", i);
      if (s.code === "pressure_language" && s.holds) { bypassed = true; add("bypass", i); }
      else if (s.code === "pressure_language" && !speed) { speed = true; add("speed", i); }
    }
    if (!bypassed && NO_CALL.test(line)) add("bypass", i);
    if (!speed && (SPEED.test(line) || URGENT.test(fold(line)))) { speed = true; add("speed", i); }
    if (OFFER.test(line)) add("offer", i);
  });

  // The numbers of the company.
  for (const v of own) if (!v.ok) add(v.why === "form" ? "vat_form" : "vat_digits", v.line, { id: v.id });
  for (const k of f.kvk) if (!k.ok) add("kvk_form", k.line, { n: String(k.no.length) });

  // The sums. Negative amounts and credit notes are left to the finding that names them.
  const what = ruleSignals(text), sub = cents(f.subtotal), tax = cents(f.tax), total = cents(f.total);
  if (what.credit_note) add("credit_note", lines.findIndex((l) => ruleSignals(l).credit_note));
  else if (what.reminder) add("reminder", lines.findIndex((l) => ruleSignals(l).reminder));
  if (!what.credit_note && total !== null) {
    // From the first line with an amount on: the address and the dates above it are no items without a price.
    const parts = lineTotals(lines.slice(Math.max(0, lines.findIndex((l) => amountsOn(l).length > 0))).join("\n"), f.total, f.currency);
    // Shipping, a discount or a second rate between subtotal and total: the product's line check then speaks, not this one.
    const between = lines.filter((l) => /\b(korting|verzend|vracht|toeslag|statiegeld|emballage|discount|shipping|freight|voorschot|aanbetaling|reeds betaald|deposit|paid)\b/i.test(l)).length > 0;
    const taxLines = lines.map((l) => labelled(taxFirst(l))).filter((x) => x?.kind === "tax");
    if (sub !== null && tax !== null && Math.abs(sub + tax - total) > 1 && !between && taxLines.length < 2) {
      add("sum", lineOf("total", f.total), { subtotal: money(f.subtotal), tax: money(f.tax), sum: money(fromCents(sub + tax)), total: money(f.total) });
    } else if (parts && !between && !parts.agree) {
      add("lines_sum", lineOf("total", f.total), { lines: money(fromCents(parts.lines)), withTax: parts.withTotals !== parts.lines ? money(fromCents(parts.withTotals)) : "", total: money(f.total) });
    }
    const rates = new Set(taxLines.flatMap((x) => [...x!.line.matchAll(/(\d{1,2})(?:[.,]0+)?\s?%/g)].map((m) => Number(m[1]))));
    if (sub !== null && tax !== null && rates.size === 1 && taxLines.length === 1 && !between) {
      const rate = [...rates][0]!, expected = Math.round((sub * rate) / 100);
      if (Math.abs(expected - tax) > 5) add("vat_rate", lineOf("tax", f.tax), { rate: String(rate), subtotal: money(f.subtotal), expected: money(fromCents(expected)), tax: money(f.tax) });
    }
    if (!typed && totalAmbiguity(text)) add("totals_differ", lineOf("total", f.total));
  }

  // The dates.
  const dateLine = (iso: string) => lines.findIndex((l) => writes(l, iso));
  if (f.date && f.due && f.due < f.date) add("due_before", dateLine(f.due), { date: dateWords(f.date, lang), due: dateWords(f.due, lang) });
  else if (f.due && f.due < today) add("due_past", dateLine(f.due), { due: dateWords(f.due, lang) });
  if (f.date && f.date > dayAfter(today, 1)) add("date_future", dateLine(f.date), { date: dateWords(f.date, lang) });

  const none = [
    ...(f.accounts.length ? [] : [lang === "nl" ? "rekeningnummer" : "account number"]),
    ...(f.invoiceNo ? [] : [lang === "nl" ? "factuurnummer" : "invoice number"]),
    ...(f.date ? [] : [lang === "nl" ? "factuurdatum" : "invoice date"]),
    ...(own.length ? [] : [lang === "nl" ? "btw-nummer" : "VAT number"]),
    ...(f.total ? [] : [lang === "nl" ? "totaal" : "total"]),
  ];
  if (none.length) add("missing", -1, { list: none.length === 1 ? none[0]! : `${none.slice(0, -1).join(", ")} ${lang === "nl" ? "of" : "or"} ${none.at(-1)}` });
  return done();
}

const DATE_ON = /\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{1,2}\.? +\p{L}{3,12}\.? +\d{4}|\p{L}{3,12}\.? +\d{1,2},? +\d{4}/gu;
/** Whether a line writes this date, in any of the ways the product reads one. */
const writes = (line: string, iso: string): boolean => [...line.matchAll(DATE_ON)].some((m) => readDate(m[0]) === iso);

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
  const m = (f: Facts) => moneyWords(f.total, f.currency, lang);
  const sameNo = !!before.invoiceNo && !!now.invoiceNo && sameInvoiceNo(before.invoiceNo, now.invoiceNo), sameSum = !!before.total && before.total === now.total && before.currency === now.currency;
  if (sameNo && sameSum) add("same_number", -1, { no: now.invoiceNo, total: m(now) });
  else if (sameNo && before.total && now.total) add("same_number_other_amount", -1, { no: now.invoiceNo, before: m(before), after: m(now) });
  else if (sameSum) add("same_amount", -1, { total: m(now) });
  return done();
}
