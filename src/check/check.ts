// The free invoice check itself (/check, /nl/factuur-check): an invoice's lines and facts in, what to look at out. The
// product's own pure checks do the work (the account number, the sums, the words that press or give orders); this file
// only asks them about one paper, without a supplier on file, and names the line each finding is about. What was read can be
// misread, so the visitor is asked first (src/check/said.ts). Pure: no
// network, no storage, no Node module; it runs in the visitor's browser (src/check/worker.ts).
import { amountsOn, labelled, readDate } from "../ap/reading.js";
import { sameInvoiceNo } from "../lib/invoiceKey.js";
import { fromCents, toCents } from "../lib/money.js";
import { assessAgainst, namesACompany, sameName } from "../policy/fraudCore.js";
import { findInjections } from "../policy/injection.js";
import { URGENT, fold } from "../policy/multilingual.js";
import { mixedScriptWord } from "../policy/scripts.js";
import { isCreditNote, isOffer, isReminder, keepsOffThePhone, ordersSoftware, ordinary, paysOutsideTheBank, aboutMessages, saysChanged, saysNotChanged, speaksOfChange } from "./change.js";
import { accountsIn, printed, type AccountOn, type Facts } from "./facts.js";
import { DIGIT_COUNTRIES, inVies } from "./ids.js";
import { saysOver } from "./twoAccounts.js";
import { TO_PAY_WORDS, plainDates, plainLabel } from "./labels.js";
import { countOf, type Said } from "./said.js";
import type { Marked } from "./read.js";
import { countryName, dateWords, ibanWords, moneyWords, wordsFor, type FindingCode, type Lang, type Values, type Words } from "./words.js";

/** `line` is the index in the document's lines, or -1 for a finding about no one line. `ask`: do not pay before this is sorted out. `said`: a sentence of the paper itself, quoted as the title; no verdict. */
export interface Finding extends Words { code: FindingCode; line: number; ask: boolean; said?: boolean; /** "We saw nothing odd" does not stand above it, whatever its code says. */ look?: boolean; /** The accounts of which the visitor can say that they paid it before. */ choices?: string[] }
export interface CheckInput { lines: readonly string[]; facts: Facts; hidden?: readonly { text: string }[]; covered?: readonly Marked[]; notes?: readonly Marked[]; unread?: readonly number[]; unseen?: readonly string[]; beside?: readonly string[]; lang: Lang; today: string; typed?: boolean; /** What the visitor confirmed. Absent when the question was skipped. */ said?: Said | undefined; /** The accounts of the earlier invoice, when one was laid beside this. */ known?: readonly string[]; /** The account on this paper that the visitor says they paid before. */ before?: string }

/** A stop hardly depends on how the paper is laid out, or the visitor confirmed what it rests on (24 Dec 2026: on invoices it had never seen, two in five good ones were stopped because we misread a name or a sum). */
const STOP = new Set<FindingCode>(["account_changed", "account_typed", "account_unseen", "iban_wrong", "picture_over", "hidden_text", "iban_country", "bank_change", "account_over", "same_number", "same_number_other_amount", "several_invoices", "two_to_pay", "page_unread", "sum", "vat_rate"]);
/** What we read and nobody confirmed: for the visitor to check, never an accusation. "We saw nothing odd" never stands above these. */
const LOOK = new Set<FindingCode>(["bypass", "holder_other", "text_unseen", "sum_read", "several_accounts", "account_unread", "mixed_letters", "vat_digits", "vat_form", "kvk_form", "due_before", "date_future", "same_amount", "credit_asks", "other_supplier"]);
/** Sentences people look at: quoted from the paper, with why, and nothing more. */
const SAID = new Set<FindingCode>(["bank_change", "account_over", "bypass", "pay_elsewhere", "approval_claim", "offer", "orders", "speed", "hidden_chars"]);
/** Settled by one call to the supplier: the page says so once, above the list. */
export const CALL: ReadonlySet<FindingCode> = new Set<FindingCode>(["account_changed", "account_typed", "account_unseen", "iban_wrong", "iban_country", "picture_over", "note", "bank_change", "account_over", "bypass", "speed"]);
/** The order on the page: what can cost the most first, then what was not checked, then the sentences. */
const ORDER: readonly FindingCode[] = ["account_changed", "account_typed", "account_unseen", "iban_wrong", "picture_over", "note", "bank_change", "account_over", "same_number", "hidden_text", "iban_country", "several_invoices", "two_to_pay", "page_unread", "sum", "vat_rate", "same_number_other_amount",
  "credit_note", "several_accounts", "account_unread", "bypass", "holder_other", "text_unseen", "account_unchecked", "sum_read", "credit_asks", "vat_digits", "vat_form", "kvk_form", "due_before", "no_account", "not_compared", "other_supplier", "mixed_letters", "pay_elsewhere", "approval_claim", "offer", "orders", "speed", "hidden_chars", "date_future"];
const rank = (c: FindingCode) => { const i = ORDER.indexOf(c); return i < 0 ? ORDER.length : i; };

const SPEED = /\b(spoed(betaling)?|per ommegaande|vandaag nog|nog vandaag|uiterlijk vandaag|binnen 24 uur|laatste aanmaning|laatste kans)\b/i;

/** Marks that turn the direction of the text around them: out of every sentence of ours, and off the paper. */
const plain = (v: string) => v.replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, "");
const dayAfter = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const quoted = (l: string) => { const t = plain(l).replace(/\s+/g, " ").trim(); return `“${t.length > 140 ? `${t.slice(0, 139).trimEnd()}…` : t}”`; };
function finder(lang: Lang, lines: readonly string[] = []) {
  const out: Finding[] = [];
  // One kind of finding at most three times: a long document that repeats itself is no longer list.
  const add = (code: FindingCode, line = -1, v: Values = {}, stop = STOP.has(code), more: Pick<Finding, "look" | "choices"> = {}) => {
    if (out.some((f) => f.code === code && f.line === line) || out.filter((f) => f.code === code).length >= 3) return;
    const said = SAID.has(code) && line >= 0, words = wordsFor(code, lang, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])));
    out.push({ code, line, ask: stop, ...words, ...(said ? { said, title: quoted(lines[line] ?? "") } : {}), ...more });
  };
  // One sentence is quoted once, whatever it was looked at for.
  const done = () => { const all = out.sort((a, b) => Number(b.ask) - Number(a.ask) || rank(a.code) - rank(b.code)); return all.filter((f, i) => !f.said || all.findIndex((x) => x.said && x.line === f.line) === i); };
  // Another holder and a reader kept off the phone: together a stop.
  const both = (a: FindingCode, b: FindingCode) => { if ([a, b].every((c) => out.some((f) => f.code === c))) for (const f of out) if (f.code === a || f.code === b) f.ask = true; };
  return { add, done, both };
}

/** Every account on the paper once, a British one by its sort code too. The reader's own, from which the paper says it collects, is none to pay to, unless it is the only one. */
export function accountsOn(f: Facts, lines: readonly string[] = []): { no: string; line: number }[] {
  const theirs = f.accounts.filter((a) => !a.yours), all = [...(theirs.length || f.british?.length ? theirs : f.accounts).map((a) => ({ no: a.iban, line: a.line })), ...(f.british ?? []).map((no) => ({ no, line: lines.findIndex((l) => l.replace(/\s+/g, " ").includes(no)) }))];
  return all.filter((a, i) => all.findIndex((x) => x.no === a.no) === i);
}
/** The account the visitor will pay to; when none was confirmed, every one on the paper to pay to. */
const payTo = (f: Facts, said?: Said): AccountOn[] => { const a = said?.iban ? chosen(said.iban) : null; return (a ? [f.accounts.find((x) => x.iban === a.iban) ?? a] : f.accounts).filter((x) => !x.yours); };
function chosen(written: string): AccountOn {
  const iban = written.replace(/[\s.-]+/g, "").toUpperCase();
  return accountsIn([`IBAN ${written}`])[0] ?? { iban: iban.slice(0, 34), ok: false, line: -1 };
}
const isBritish = (no: string) => /^\d{2}-\d{2}-\d{2} \d{8}$/.test(no);
const hasAccount = (f: Facts) => f.accounts.length > 0 || !!f.domestic;
/** A note that can change what is paid: an account number or an amount in it. */
const COUNTS = /[A-Z]{2}\d{2}[ .]?[A-Z0-9]{4}|\d[.,]\d{2}(?!\d)|[€$£]\s?\d/;
/** Whether too little was read to say that nothing was found: no account or no total, or three of the five things an invoice has. */
export function reach(f: Facts, said?: Said): "" | "little" {
  const has = [hasAccount(f) || f.broken !== undefined || !!said?.iban, !!(said?.total || f.total), !!f.invoiceNo, !!f.date, f.vat.some((v) => !v.customer) || f.kvk.length > 0];
  return !has[0] || !has[1] || has.filter((x) => !x).length >= 3 ? "little" : "";
}

/** What to look at on one invoice. An empty list is not a verdict: src/check/words.ts NOTHING says what it means. */
export function checkInvoice({ lines, facts: f, hidden = [], covered = [], notes = [], unread = [], unseen = [], beside = [], lang, today, typed = false, said, known = [], before = "" }: CheckInput): Finding[] {
  const { add, done, both } = finder(lang, lines);
  const money = (a: string) => moneyWords(a, f.currency, lang);
  const lineWith = (needle: string) => { const n = needle.replace(/\s+/g, " ").trim(); return n ? lines.findIndex((l) => l.replace(/\s+/g, " ").includes(n)) : -1; };
  const lineOf = (kind: "subtotal" | "tax" | "total", amount: string) => lines.findLastIndex((l) => { const x = labelled(plainLabel(l).trim()); return x?.kind === kind && x.amount === amount; });

  // The account.
  const all = accountsOn(f, lines), given0 = said?.iban ? (isBritish(said.iban) ? said.iban : chosen(said.iban).iban) : "", list = all.slice(0, 4).map((a) => ibanWords(a.no)).join(lang === "nl" ? " en " : " and ");
  const pay = said && isBritish(said.iban) ? [] : payTo(f, said), given = said?.iban ? pay[0] : undefined;
  for (const a of f.accounts) if (!a.ok) add("iban_wrong", a.line, { iban: ibanWords(a.iban) });
  if (given && !given.ok && !f.accounts.some((a) => a.iban === given.iban)) add("iban_wrong", -1, { iban: ibanWords(given.iban) });
  const own = f.vat.filter((v) => !v.customer);
  const homes = new Set([...own.filter((v) => v.country).map((v) => (v.country === "EL" ? "GR" : v.country === "XI" ? "GB" : v.country)), ...(f.kvk.length ? ["NL"] : [])]);
  // Which of several will be paid is not known: no country is judged then.
  const abroad = homes.size && (given || all.length < 2) ? pay.find((a) => a.ok && !homes.has(a.iban.slice(0, 2))) : undefined;
  if (abroad) add("iban_country", abroad.line, { bank: countryName(abroad.iban.slice(0, 2), lang), home: countryName([...homes][0]!, lang) });
  // The visitor sees another account than the file holds: both are shown, whichever is right.
  if (!typed && said?.iban && all.length && !all.some((a) => a.no === (given?.iban ?? said.iban))) add("account_typed", all[0]!.line, { typed: ibanWords(given?.iban ?? said.iban), read: list });
  // More than one: whichever is chosen, only one that was paid before settles it, by an earlier invoice or in the visitor's own words.
  const had = before ? [...known, before] : known, settled = had.length > 0 && (given0 ? had.includes(given0) : before ? all.some((a) => a.no === before) : all.every((a) => had.includes(a.no)));
  const over = all.length > 1 && !(settled && (given0 || !before)) ? saysOver(lines) : -1;
  if (all.length > 1 && !settled) add("several_accounts", all[1]!.line, { list, n: String(all.length) }, false, { choices: all.slice(0, 4).map((a) => a.no) });
  if (before && given0 && !had.includes(given0)) add("account_changed", all.find((a) => a.no === given0)?.line ?? -1, { before: ibanWords(before), after: ibanWords(given0), told: "1" });
  // Broken off at the end of a line, and nobody typed it over.
  if (f.broken !== undefined && !given0) add("account_unread", f.broken);
  if (hasAccount(f) && !f.accounts.length && (!given0 || isBritish(given0))) add("account_unchecked", all[0]?.line ?? -1);
  // The same name with another legal form, or a trade name beside it, is the bank's name check's to judge.
  const supplier = said?.supplier || f.supplier, senders = [...new Set([supplier, f.supplier])].filter(Boolean), cut = (x: string, y: string) => fold(y).startsWith(fold(x));
  if (f.holder && (!senders.length || senders.some((s) => !(sameName(f.holder, s) || cut(f.holder, s) || cut(s, f.holder)))) && !printed(lines, f.holder) && (supplier ? namesACompany(supplier) || namesACompany(f.holder) : !typed)) {
    add("holder_other", lineWith(f.holder), { supplier: f.supplier || supplier, holder: f.holder });
  }

  // What lies on top of the page. One picture often covers several lines: one finding names them.
  const bare = (s: string) => s.replace(/[^\p{L}\d]/gu, "").toUpperCase(), apart = unseen.filter((n) => !covered.some((c) => bare(c.text).includes(n)));
  for (const n of apart) add("account_unseen", -1, { iban: ibanWords(n) });
  // Text that is that account and hardly more is said once.
  const more = (t: string) => bare(apart.reduce((x, n) => x.replace(n, ""), bare(t))).length > (apart.some((n) => bare(t).includes(n)) ? 12 : 0);
  if (covered.length) add("picture_over", covered.find((c) => c.line >= 0)?.line ?? -1, { text: covered.map((c) => c.text).join(" / ").slice(0, 160) });
  if (notes.length) add("note", notes.find((n) => n.line >= 0)?.line ?? -1, { text: notes.map((n) => n.text).filter(Boolean).join(" / ").slice(0, 160) }, notes.some((n) => !n.text || COUNTS.test(n.text)));

  // What was not checked is said: nothing found is about what was read.
  const several = f.second !== undefined;
  if (several) add("several_invoices", f.second);
  else if (f.alsoToPay) add("two_to_pay", f.alsoToPay.line, { first: money(f.alsoToPay.first), other: money(f.alsoToPay.other) });
  if (unread.length) add("page_unread", -1, { pages: unread.length === 1 ? String(unread[0]) : `${unread.slice(0, -1).join(", ")} ${lang === "nl" ? "en" : "and"} ${unread.at(-1)}` });

  // The words.
  const under = hidden.map((h) => h.text).filter(more), aside = beside.filter(more);
  if (under.length) add("hidden_text", -1, { text: under.join(" / ").slice(0, 160) });
  else if (aside.length) add("text_unseen", -1, { text: aside.join(" / ").slice(0, 160) });
  const odd = mixedScriptWord(f.supplier) ? f.supplier : f.holder && mixedScriptWord(f.holder) ? f.holder : "";
  if (odd) add("mixed_letters", lineWith(odd), { name: odd });
  // Line by line, so each finding is about the line it stands on. The product's fraud check with nobody on file: only its words count here.
  let speed = false;
  const told = { bank: false };
  lines.slice(0, 1500).forEach((l, i) => {
    if (l.trim().length < 4) return;
    const line = l.slice(0, 1000);
    // A sentence that runs on into the next line is one sentence.
    const next = lines[i + 1] ?? "", runsOn = !/ {2,}\S/.test(`${line.trim()}|${next.trim()}`) && !/[.!?:;]\s*$/.test(line) && line.trim().split(/\s+/).length > 2 && /^\s*\p{Ll}/u.test(next), whole = runsOn ? `${line} ${next.trim().slice(0, 1000)}` : line;
    const usual = ordinary(line);
    const above = lines[i - 1] ?? "", mail = aboutMessages(whole) || (!/[.!?]\s*$/.test(above) && /^\s*\p{Ll}/u.test(line) && aboutMessages(`${above} ${line}`));
    let changed = saysChanged(line) || (runsOn && saysChanged(whole) && !saysChanged(next)), bypassed = keepsOffThePhone(line) || (runsOn && keepsOffThePhone(whole) && !keepsOffThePhone(next));
    for (const x of findInjections(line)) add(x.kind === "hidden_characters" ? "hidden_chars" : x.kind === "approval_claim" ? "approval_claim" : "orders", i);
    for (const s of assessAgainst([], { vendor: supplier || "-", iban: "", bic: "" }, usual, "").signals) {
      if (s.code === "bank_change_language") { if (/through a link|wallet/.test(s.detail)) add("pay_elsewhere", i); else if (!saysNotChanged(line) && !mail && speaksOfChange(usual)) changed = true; }
      if (s.code === "pressure_language" && s.holds) bypassed = true;
      else if (s.code === "pressure_language" && !speed) { speed = true; add("speed", i); }
    }
    if (ordersSoftware(line) || (runsOn && ordersSoftware(whole))) add("orders", i);
    if (paysOutsideTheBank(line) || (runsOn && paysOutsideTheBank(whole) && !paysOutsideTheBank(next))) add("pay_elsewhere", i, {}, false, { look: true });
    if (changed) { told.bank = true; add("bank_change", i); }
    // What not calling means, a person judges: the sentence is quoted, and is no stop, whatever stands beside it.
    if (bypassed) add("bypass", i);
    if (!speed && (SPEED.test(line) || URGENT.test(fold(usual)))) { speed = true; add("speed", i); }
    if (isOffer(line) || (runsOn && isOffer(whole) && !isOffer(next))) add("offer", i);
  });
  // A sentence that already says the account changed says it once.
  if (over >= 0 && !told.bank) add("account_over", over);
  both("bypass", "holder_other");

  // The numbers of the company.
  for (const v of own) if (!v.ok) add(v.why === "form" ? "vat_form" : "vat_digits", v.line, { id: v.id, ...(inVies(v.country) ? {} : { own: countryName(v.country, lang) }) });
  for (const k of f.kvk) if (!k.ok) add("kvk_form", k.line, { n: String(k.no.length) });

  // A credit note has nothing to pay, unless it asks for money all the same.
  const credit = lines.findIndex(isCreditNote), reminder = lines.findIndex(isReminder);
  const owed = said ? countOf({ ...said, sum: { subtotal: "0", tax: "0", rate: "", other: "" } })?.total ?? 0 : 0;
  const asks = credit >= 0 && !f.credit && (owed > 0 || (Number(f.total) > 0 && lines.some((l) => { const x = TO_PAY_WORDS.test(l) ? labelled(plainLabel(l).trim()) : null; return x?.kind === "total" && x.amount === f.total && !/[-\u2212\u2013]\s*(?:[€$£]|EUR)?\s*\d[\d.,\s]*$|\d\s*-\s*$/.test(l); })));
  if (credit >= 0) add(asks ? "credit_asks" : "credit_note", credit, asks ? { total: money(said?.total || f.total) } : {});
  else if (reminder >= 0) add("reminder", reminder);
  // The sum: from the amounts the visitor confirmed and nothing else. No word on the paper excuses a difference.
  const c = said ? countOf(said) : null, of = (n: number) => `${n < 0 ? "-" : ""}${money(fromCents(Math.abs(n)))}`;
  if (c && !c.sumOk) add("sum", lineOf("total", fromCents(Math.abs(c.total))), { parts: [c.subtotal, c.tax, ...(c.other ? [c.other] : [])].map(of).join(" + ").replaceAll("+ -", "- "), sum: of(c.sum), total: of(c.total) });
  // As we read it, and nobody confirmed it: for the visitor to add up. An amount printed beside them that makes up the difference is part of the sum.
  const cents = (a: string) => (/^\d{1,12}\.\d{2}$/.test(a) ? toCents(a) : null), [sub, vat, sum] = [cents(f.subtotal), cents(f.tax), cents((said?.total || f.total))];
  if (!c && !typed && !several && sub && vat && sum && vat <= sub * 0.3 && Math.abs(sub + vat - sum) > 2) {
    const at = [lineOf("subtotal", f.subtotal), lineOf("tax", f.tax), lineOf("total", f.total)].filter((n) => n >= 0), near = lines.slice(Math.max(0, Math.min(...at) - 2), Math.max(...at) + 3);
    const beside = [...new Set(near.flatMap((l) => amountsOn(l).map((a) => cents(a.amount) ?? 0)))].filter((n) => n && n !== sub && n !== vat && n !== sum).slice(0, 10);
    if (!makes(sum - sub - vat, beside, 3)) add("sum_read", lineOf("total", f.total), { sub: money(f.subtotal), vat: money(f.tax), total: money(said?.total || f.total) });
  }
  if (c?.rate && !c.rate.ok) add("vat_rate", lineOf("tax", fromCents(Math.abs(c.tax))), { rate: c.rate.percent, subtotal: of(c.subtotal), expected: of(c.rate.expected), tax: of(c.tax) });

  // The dates.
  const dateLine = (iso: string) => lines.findIndex((l) => writes(l, iso));
  if (!several && f.date && f.due && f.due < f.date) add("due_before", dateLine(f.due), { date: dateWords(f.date, lang), due: dateWords(f.due, lang) });
  else if (!several && f.due && f.due < today) add("due_past", dateLine(f.due), { due: dateWords(f.due, lang) });
  if (!several && f.date && f.date > dayAfter(today, 1)) add("date_future", dateLine(f.date), { date: dateWords(f.date, lang) });

  // A visitor who typed no account knows it.
  if (!hasAccount(f) && f.broken === undefined && !typed && !said?.iban) add("no_account");
  const none = [
    ...(typed && !hasAccount(f) ? [lang === "nl" ? "rekeningnummer" : "account number"] : []),
    ...(f.invoiceNo ? [] : [lang === "nl" ? "factuurnummer" : "invoice number"]),
    ...(f.date ? [] : [lang === "nl" ? "factuurdatum" : "invoice date"]),
    ...(own.length ? [] : [lang === "nl" ? "btw-nummer" : "VAT number"]),
    ...(f.total || said?.total ? [] : [lang === "nl" ? "totaal" : "total"]),
  ];
  if (none.length) add("missing", -1, { list: none.length === 1 ? none[0]! : `${none.slice(0, -1).join(", ")} ${lang === "nl" ? "of" : "or"} ${none.at(-1)}` });
  return done();
}

/** The one place the headline is chosen, from the findings themselves. "good" never stands above anything counted or compared that does not fit. */
export type Verdict = "stop" | "credit" | "little" | "look" | "good";
export function verdictOf(findings: readonly Pick<Finding, "code" | "ask" | "look">[], little: boolean): Verdict {
  const has = (s: ReadonlySet<FindingCode>) => findings.some((f) => s.has(f.code));
  return findings.some((f) => f.ask || (STOP.has(f.code))) ? "stop" : findings.some((f) => f.code === "credit_note") ? "credit" : little ? "little" : has(LOOK) || findings.some((f) => f.look) ? "look" : "good";
}

export type Counted = "iban" | "country" | "vat" | "sum" | "rate" | "dates";
/** What was really counted and came out right, for the sentence that says so. What was not counted is not in it: the sum and the VAT only from confirmed amounts. */
export function countedOf({ facts: f, said }: Pick<CheckInput, "facts" | "said">): Counted[] {
  const pay = said && isBritish(said.iban) ? [] : payTo(f, said), own = f.vat.filter((v) => !v.customer), c = said ? countOf(said) : null;
  return ([["iban", pay.length > 0 && pay.every((a) => a.ok)], ["country", pay.length === 1 && (own.some((v) => v.country) || f.kvk.length > 0)], ["vat", own.length > 0 && own.every((v) => v.ok && DIGIT_COUNTRIES.includes(v.country))],
    ["sum", !!c?.sumOk], ["rate", !!c?.rate?.ok], ["dates", f.second === undefined && !!f.date && !!f.due && f.due >= f.date]] as [Counted, boolean][]).filter(([, yes]) => yes).map(([k]) => k);
}

/** An earlier invoice with the account the visitor says they paid to. */
export const paidTo = (f: Facts, written: string): Facts => (written.trim() ? { ...f, accounts: isBritish(written.trim()) ? [] : [chosen(written)], british: isBritish(written.trim()) ? [written.trim()] : [] } : f);

/** Whether some of these amounts, added or taken off, make up a difference. */
const makes = (off: number, of: readonly number[], most: number): boolean => Math.abs(off) <= 2 || (most > 0 && of.some((n, i) => makes(off - n, of.slice(i + 1), most - 1) || makes(off + n, of.slice(i + 1), most - 1)));

const DATE_ON = /\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{1,2}\.? +\p{L}{3,12}\.? +\d{4}|\p{L}{3,12}\.? +\d{1,2},? +\d{4}/gu;
/** Whether a line writes this date, in any of the ways the product reads one. */
const writes = (line: string, iso: string): boolean => [...plainDates(line).matchAll(DATE_ON)].some((m) => readDate(m[0]) === iso);

/** What an earlier invoice (`before`) says beside the one being checked (`now`). The visitor says that both are one supplier's: the accounts are always compared, and another name is said beside it. */
export function compareInvoices(before: Facts, now: Facts, lang: Lang, said?: Said): Finding[] {
  const { add, done } = finder(lang);
  const shared = (a: string[], b: string[]) => a.some((x) => b.includes(x)), name = said?.supplier || now.supplier;
  const same = shared(before.kvk.map((k) => k.no), now.kvk.map((k) => k.no)) || shared(before.vat.filter((v) => !v.customer).map((v) => v.id), now.vat.filter((v) => !v.customer).map((v) => v.id))
    || (!!before.supplier && !!name && sameName(before.supplier, name));
  if (!same) add("other_supplier", -1, { a: before.supplier || "?", b: name || "?" });
  const words = (l: { no: string }[]) => l.map((x) => ibanWords(x.no)).join(lang === "nl" ? " en " : " and ");
  const a = accountsOn(before), all = accountsOn(now), one = said?.iban ? (isBritish(said.iban) ? said.iban : chosen(said.iban).iban) : "";
  // One the visitor typed over what stands in the file: the file's own is compared as well.
  const b = !one ? all : all.some((x) => x.no === one) ? all.filter((x) => x.no === one) : [{ no: one, line: -1 }, ...all], rest = all.filter((x) => !b.includes(x) && !a.some((y) => y.no === x.no));
  const fresh = b.find((x) => !a.some((y) => y.no === x.no));
  if (a.length && fresh) add("account_changed", fresh.line, { before: words(a), after: ibanWords(fresh.no) });
  else if (a.length && b.length) add("account_same", b[0]!.line, { iban: words(b), also: words(rest) });
  const total = said?.total || now.total;
  const none = [...(a.length && b.length ? [] : [lang === "nl" ? "rekeningnummer" : "account number"]), ...(before.invoiceNo && now.invoiceNo ? [] : [lang === "nl" ? "factuurnummer" : "invoice number"]), ...(before.total && total ? [] : [lang === "nl" ? "bedrag" : "amount"])];
  if (before.second !== undefined || none.length) add("not_compared", -1, { list: before.second === undefined ? none.join(lang === "nl" ? " en " : " and ") : lang === "nl" ? "eerdere bestand" : "earlier file", more: before.second === undefined ? "" : "1" });
  const m = (t: string, f: Facts) => moneyWords(t, f.currency, lang);
  const sameNo = !!before.invoiceNo && !!now.invoiceNo && sameInvoiceNo(before.invoiceNo, now.invoiceNo), sameSum = !!before.total && before.total === total && before.currency === now.currency;
  if (sameNo && sameSum) add("same_number", -1, { no: now.invoiceNo, total: m(total, now) });
  else if (sameNo && before.total && total) add("same_number_other_amount", -1, { no: now.invoiceNo, before: m(before.total, before), after: m(total, now) });
  else if (sameNo) add("same_number", -1, { no: now.invoiceNo, total: "" });
  else if (sameSum) add("same_amount", -1, { total: m(total, now) });
  return done();
}
