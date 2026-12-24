// The free invoice check: what an invoice's own lines say, read by the product's parser (src/ap/reading.ts) with what a
// Dutch invoice prints beside it (VAT and trade register numbers, "t.n.v.", a table with its values under its labels).
// Pure: text in, facts out. No model reads anything here, and nothing in the text is ever an instruction.
import { IBAN_LENGTHS, cleanText, ibanValid, labelled, parseApFallback, readDate, type ApReading } from "../ap/reading.js";
import { accountHolderIn, namesACompany, sameName } from "../policy/fraudCore.js";
import { fold } from "../policy/multilingual.js";
import { toCents } from "../lib/money.js";
import { byArithmetic } from "./sums.js";
import { plainDigits } from "../policy/numerals.js";
import { isLabel, amountRows, cellsOf, headOf, plainDates, plainLabel } from "./labels.js";
import { isYours } from "./twoAccounts.js";
import { kvkIn, vatIdsIn, vatShaped, type KvkOn, type VatOn } from "./ids.js";

/** An account on the paper. What stands around it ("incasso", "G-rekening", "oud nummer") is shown to the visitor and means nothing here. */
export interface AccountOn { iban: string; ok: boolean; line: number; /** The reader's own, from which the paper says it collects. */ yours?: boolean }
export interface Facts {
  supplier: string; invoiceNo: string; date: string; due: string; currency: string;
  subtotal: string; tax: string; total: string;
  accounts: AccountOn[]; /** The line where an account number is broken off and its rest does not fit. */ broken?: number; /** The file itself says that it is a credit note: its amounts are owed to the reader. */ credit?: boolean; /** An account without an IBAN is on it. */ domestic?: boolean; /** British accounts, by sort code. */ british?: string[]; holder: string; /** The line where another invoice starts, when the file holds more than one. */ second?: number | undefined; /** Another amount to pay on a later page, beside the first. */ alsoToPay?: { line: number; first: string; other: string }; vat: VatOn[]; kvk: KvkOn[];
}

const ACCOUNT_WORD = "(?:iban|bank(?:rekening|konto|verbindung|account)?|rekening|account|konto|kontonr|kontonummer|compte|rib|cuenta|ccc|conto|conta|rachun(?:ek|ku)|nr rachunku|kontonr)";
/** One number as printed from `at` on: its characters, single separators skipped, as far as its groups go. */
function runFrom(l: string, at: number, length: number): { iban: string; end: number } {
  let iban = "", i = at;
  while (i < l.length) {
    const group = /^[A-Z0-9]+/.exec(l.slice(i, i + 40))?.[0];
    if (!group) break;
    // A group without a figure is a word after the number, unless it stands where a bank's own letters do.
    if (iban.length >= length || (iban && !/\d/.test(group) && !(group.length === 4 && !/^(IBAN|SWIFT|BANK)$/.test(group) && iban.length % 4 === 0 && iban.length + 4 <= length))) break;
    iban += group; i += group.length;
    if (!/[ .-]/.test(l[i] ?? "") || !/[A-Z0-9]/.test(l[i + 1] ?? "")) break;
    i++;
  }
  // Numbers in fours whose last four are full, and one figure or two more on their own: they belong to it.
  const more = iban.length === length && length % 4 === 0 && l[at + 4] === " " ? /^ ?(\d{1,3})(?=$| {2}|[.,;)]|\s*$)/.exec(l.slice(i)) : null;
  return more ? { iban: iban + more[1]!, end: i + more[0].length } : { iban, end: i };
}

const SAID = new RegExp(`(?<![\\p{L}])${ACCOUNT_WORD}(?:nummer|\\s?(?:number|no|nr))?(?![\\p{L}])`, "giu");
const VAT_SAID = /(?<![\p{L}])(?:btw|vat|ust|mwst|uid|t\.?v\.?a|iva|nif|cif|nip|cvr|moms|mva)(?![\p{L}])/giu;
/** Which label stands last before the number: an account's, a VAT number's, or none. */
function saidBefore(before: string): "account" | "vat" | "" {
  const last = (re: RegExp) => [...before.matchAll(re)].at(-1)?.index ?? -1;
  const a = last(SAID), v = last(VAT_SAID);
  return a < 0 && v < 0 ? "" : a > v ? "account" : "vat";
}

/** The first groups of a cell that together are this long, or "". */
function restIn(cell: string, length: number): string { let out = ""; for (const g of cell.split(/ /)) { if (!/^[A-Z0-9]+$/.test(g.replace(/[.,;)]$/, ""))) return ""; out += g.replace(/[.,;)]$/, ""); if (out.length >= length) break; } return out.length === length ? out : ""; }
const capitals = (s: string) => s.replace(/[a-z]+/g, (x) => x.toUpperCase());
/** Every IBAN on the lines, valid or not, each once. One that fails its check digits is kept: that is a finding. */
export function accountsIn(lines: readonly string[]): AccountOn[] {
  const out: AccountOn[] = [], plain = lines.map((raw) => plainDigits(raw.normalize("NFKC").replace(/\p{Cf}/gu, "")));
  plain.forEach((written, line) => {
    // Only a to z: "ß" in capitals is two letters, and every place in the line would move.
    const l = capitals(written);
    let past = 0;
    const put = (iban: string, ok: boolean, end: number) => {
      past = Math.max(past, end);
      if (out.some((x) => x.iban === iban)) return;
      out.push({ iban, ok, line });
    };
    for (const m of l.matchAll(/(?<![A-Z0-9])(?=[A-Z]{2}\d{2})/g)) {
      // From every word on, so a number printed right after another one (a VAT number, then the IBAN) is read too.
      const at = m.index, length = IBAN_LENGTHS[l.slice(at, at + 2)];
      if (!length || at < past) continue;
      // A creditor's number for direct debit (its letters ZZZ stand where a bank's would): no account.
      if (/^[A-Z]{2}\d{2} ?ZZZ/.test(l.slice(at))) { past = at + 8; continue; }
      const run = runFrom(l, at, length), first = run.iban.slice(0, length);
      // Glued to the words after it ("…4300BIC"): the number, when it is right and no figure follows.
      if (first.length === length && ibanValid(first) && !/\d/.test(run.iban.slice(length))) { put(first, true, run.end); continue; }
      const said = saidBefore(l.slice(Math.max(0, at - 400), at)), token = run.iban;
      if (vatShaped(token) && said !== "account") continue;
      if (said === "vat" && token.length < length - 2) continue;
      // Broken off at the end of the line: the rest stands at the start of the next.
      const next = /^\s*([A-Z0-9][A-Z0-9 ]*)/.exec(capitals(plain[line + 1] ?? ""))?.[1]?.replace(/ /g, "") ?? "";
      if (token.length < length && run.end >= l.trimEnd().length && token.length + next.length >= length && ibanValid(token + next.slice(0, length - token.length))) { put(token + next.slice(0, length - token.length), true, run.end); continue; }
      // The same in a column: the rest starts a cell of one of the next two lines, ends where a group ends, and only the check digits join them.
      if (token.length < length && /^(?: {2}|\s*$)/.test(l.slice(run.end))) {
        const rest = [1, 2].flatMap((k) => capitals(plain[line + k] ?? "").trim().split(/ {2,}/)).map((cell) => restIn(cell, length - token.length)).find((x) => x && ibanValid(token + x));
        if (rest) { put(token + rest, true, run.end); continue; }
      }
      // Without a word for it, only what is as long as this country's account numbers are, in capitals: an order number is neither.
      const near = Math.abs(token.length - length) <= 2 && /^[A-Z]{2}/.test(written.slice(at));
      if (said === "account" ? token.length < Math.min(12, length - 4) || token.replace(/\D/g, "").length < 8 : !near) continue;
      put(token.slice(0, length + 3), false, run.end);
    }
    // Only the country's letters at the end of a line or a column, the number on the next.
    for (const { iban, ok } of splitAt(plain, line, l)) if (ok) put(iban, true, 0);
    // A Polish account is often printed without its country: 26 figures.
    for (const m of l.matchAll(/(?<![A-Z0-9])(?:\d{2}(?: \d{4}){6}|\d{26})(?![A-Z0-9])/g)) if (m.index >= past && /RACHUN|KONTO/.test(`${lines[line - 1] ?? ""} ${l}`.toUpperCase())) { const iban = `PL${m[0].replace(/ /g, "")}`; put(iban, ibanValid(iban), m.index + m[0].length); }
  });
  return out;
}

/** An account of which the first part ends a line or a column and the rest starts one below: joined, as long as that country's are. */
function splitAt(plain: readonly string[], line: number, l = capitals(plain[line] ?? "")): { iban: string; ok: boolean }[] {
  return l.trim().split(/ {2,}/).flatMap((cell) => {
    // A run of one kind of character, and no longer than an account is: a pattern of groups in groups would take minutes on some lines.
    const first = /(?<![A-Z0-9])([A-Z]{2}(?: ?\d{2}[A-Z0-9 ]*)?)$/.exec(cell.slice(-50))?.[1]?.replace(/ /g, "") ?? "", length = IBAN_LENGTHS[first.slice(0, 2)] ?? 0;
    // A country's two letters are a word like any other, unless they are printed as capitals.
    if (!length || first.length >= length || vatShaped(first) || !(plain[line] ?? "").includes(first.slice(0, 2))) return [];
    return [1, 2].flatMap((k) => capitals(plain[line + k] ?? "").trim().split(/ {2,}/)).filter((c) => first.length > 2 || /^\d{2} ?[A-Z0-9]{4}/.test(c)).map((c) => first + restIn(c, length - first.length)).filter((x) => x.length === length && x.replace(/\D/g, "").length >= 10).map((iban) => ({ iban, ok: ibanValid(iban) }));
  });
}
/** The line where such an account does not fit together: it is there, and it could not be read. */
function brokenIn(lines: readonly string[], read: readonly AccountOn[]): number | undefined {
  const plain = lines.map((raw) => plainDigits(raw.normalize("NFKC").replace(/\p{Cf}/gu, "")));
  const near = (i: number) => new RegExp(SAID.source, "iu").test(plain.slice(Math.max(0, i - 2), i + 2).join(" "));
  const at = plain.findIndex((_, i) => { const all = splitAt(plain, i); return all.length > 0 && (near(i) || all.some((x) => /^[A-Z]{2}\d{2}[A-Z]{4}\d{8}/.test(x.iban))) && !all.some((x) => x.ok) && !read.some((a) => a.line === i); });
  return at < 0 ? undefined : at;
}

/** An account written without an IBAN (a British, American or Nordic one): there, but with nothing here to check it by. */
const DOMESTIC = /\breg\.?\s?-?nr\.?\s+konto\D{0,60}\d{4}\s+\d{6,10}\b|\bsort\s?code\b\D{0,90}\d{2}-\d{2}-\d{2}\b|\bsort\s?code\b\D{0,12}\d{2}[ -]?\d{2}[ -]?\d{2}\b|\b(?:bankgiro|plusgiro|bg|pg)\b\D{0,8}\d{2,8}-\d{1,4}\b|\breg(?:\.|istrerings)?\s?-?(?:nr|nummer)?\.?\D{0,4}\d{4}\b\D{0,24}\bkonto\D{0,14}\d{6,10}\b|\b(?:routing|aba)\b\D{0,20}\d{9}\b|\bkontonr\.?\D{0,4}\d{4}[ .]\d{2}[ .]\d{5}\b/i;

/** British accounts, a sort code and eight figures: each once. */
const britishIn = (text: string): string[] => [...new Set([...text.matchAll(/(?<![\d-])(\d{2}-\d{2}-\d{2})\s{1,4}(\d{8})(?!\d)/g)].map((m) => `${m[1]} ${m[2]}`))];

/** A label for the holder that stands alone. */
const HOLDER_ALONE = /^\s*(?:(?:naam )?rekeninghouder|begunstigde|naam (?:van de )?rekening|(?:op naam|ten name) van|t\.?\s?n\.?\s?v\.?|account (?:name|holder)|name on account|payee|beneficiary(?: name)?|(?:konto)?inhaber(?:in)?|au nom de|w[łl]a[śs]ciciel rachunku|nazwa odbiorcy|betalingsmottagare|zahlungsempf[äa]nger|empf[äa]nger|beg[üu]nstigter|titulaire(?: du compte)?|b[ée]n[ée]ficiaire|titular(?: de la cuenta| da conta)?|intestatario(?: del conto)?|beneficiario|benefici[áa]rio|posiadacz rachunku|odbiorca(?: przelewu)?|kontoha(?:ver|vare)|modtager|mottaker|mottagare|kontoinnehavare)\s*:?\s*$/iu;
const HOLDER = /(?:(?<![\p{L}])t\.?\s?n\.?\s?v\.?|\bten name van|\b(?:naam )?rekeninghouder|\bnaam (?:van de )?rekening|\brekening(?:nummer)? op naam(?: van)?|\bop naam van|\bin the name of|\baccount (?:name|holder)|\bname of (?:the )?account(?: holder)?|\b(?:payable|paid) to|\bname on account|\bpayee|\bbegunstigde|\bau nom de|\bw[łl]a[śs]ciciel rachunku|\bnazwa odbiorcy|\bbetalingsmottagare|(?<=\| ?|^ ?| {2})inhaber|\bbeneficiary(?: name)?|\bkontoinhaber(?:in)?|\bzahlungsempf[äa]nger|\bbeg[üu]nstigter|\btitulaire(?: du compte)?(?! du)|\b[àa] l['’]ordre de|\btitular(?: de la cuenta| da conta)?(?! d[ea] )(?=\s*:?\s+\S)|\bintestatario(?: del conto)?(?! del)|\bintestat[oa] a|\bconto intestato a|\bposiadacz rachunku|\bkontoha(?:ver|vare)|\bkontoinnehavare|\bbeneficiario|\bb[ée]n[ée]ficiaire|\bempf[äa]nger|\bodbiorca(?: przelewu)?|\bmodtager|\bmottaker|\bmottagare|\bbenefici[áa]rio)\s*:?\s+(.{2,80})/iu;
/** The name the account is said to be held in. */
export function holderIn(lines: readonly string[]): string {
  for (const l of lines) {
    const m = HOLDER.exec(l);
    if (!m) continue;
    // Up to where the sentence goes on: "t.n.v. Voorbeeld B.V. onder vermelding van …", ", met …", a second column.
    const name = m[1]!.split(/ {2,}|,|;|(?<=[^\s]) (?:onder|o\.v\.v\.|ovv|met|in|te|at|bij|with|quoting|unter|mit|avec|con|com|iban|bic|bank|reference|en)(?![\p{L}])/iu)[0]!;
    if (/\p{L}{2}/u.test(name)) return cleanText(name);
  }
  return cleanText(accountHolderIn(lines.join("\n")) ?? "");
}

const NO_NAME = /^$|^(?:[A-Z]{1,2} ){5,}|^(?:from|afzender|van|absender|exp[ée]diteur|remitente|mittente|sender|fatt?ura|factura|facture|rechnung|faktura|invoice|factuur|ban(?:k|que|ca|co)|iban|date|datum|ons kenmerk|our ref|verkoopfactuur|faktura vat|rechnung \/ lieferschein|(?:fattura|facture|factura|faktura|verkoop|sales|tax) ?(?:invoice|factuur|vat|di cortesia|de vente|de venta)?|nummer|numero|n[uú]m[ée]ro)$|www\.|@|https?:|^(?:invoice|due) (?:date|number)|:\s*\d/i;
/** Whether a name stands on the paper as a cell of its own, not only behind the words for an account's holder. */
export const printed = (lines: readonly string[], name: string): boolean => lines.some((l, i) => !HOLDER.test(l) && ![...(lines[i - 1]?.trim() ? lines[i - 1]! : lines[i - 2] ?? "").split(/ {2,}/), ...l.split(/ {2,}/)].some((c) => HOLDER_ALONE.test(c)) && [...cellsOf(l), ...(/ {2,}/.test(l.trim()) || !l.trim() ? [] : [`${l.trim()} ${below1(lines, i).trim().split(/ {2,}/)[0]}`])].flatMap((c) => c.split(/[|•·]/)).some((c) => c.length < 90 && sameName(cleanText(c), name)));
/** The label of something else in the block with the account. */
const OTHER_LABEL = /^(?:iban|bic|swift|bank|rekening|konto|bedrag|betrag|amount|kwota|montant|importe?|importo|valor|sort code|account|a\/c|kenmerk|referen|tytu|verwendungszweck|communica|causale|concepto|nr\b|no\b|numer|betaler|betalings|payer|zahler|zleceniodawca|bankkonto|rachun|cuenta|compte|conto)[^\d]*$/i;
/** A sentence of the small print, no name. */
const SENTENCE = (s: string) => /[.!]$/.test(s) && s.split(" ").length > 2 && !namesACompany(s);
/** Whether an account stands within a few lines: a "receiver" anywhere else is who the invoice is for. */
const byAccount = (lines: readonly string[], i: number) => lines.slice(Math.max(0, i - 5), i + 6).some((l) => /(?<![A-Z0-9])[A-Z]{2}\d{2} ?[A-Z0-9]{4}|(?<!\d)(?:\d ?){26}(?!\d)|\d{8}/.test(l));
/** "… op NL91 ABNA 0417 1643 00 (T. Voorbeeld)": the holder between brackets right after the number. */
function holderAfter(lines: readonly string[]): string {
  const m = /(?<![A-Z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{1,4}){3,8}\s{1,2}\(([^()\d]{3,60})\)/.exec(lines.join(" ")), name = cleanText(m?.[1] ?? "");
  return name && !/bank|iban|bic/i.test(name) && (namesACompany(name) || /^\p{Lu}\./u.test(name)) ? name : "";
}
/** The line below, past one empty line. */
const below1 = (lines: readonly string[], i: number): string => lines[i + 1]?.trim() ? lines[i + 1]! : lines[i + 2] ?? "";
/** The holder, also where it stands under its label, in a column, or runs on into the next line. */
function holderOn(lines: readonly string[]): string {
  const clean = (s: string) => cleanText(s.replace(/[),;]+[.\s]*$/, (m) => (m[0] === ")" && s.includes("(") ? ")" : "")).replace(/\.{2,}$/, "."));
  for (let i = 0; i < lines.length; i++) {
    const cells = lines[i]!.trim().split(/ {2,}/), k = cells.findIndex((c) => HOLDER_ALONE.test(c));
    if (k < 0 || !byAccount(lines, i)) continue;
    if (cells[k + 1] && /\p{L}{2}/u.test(cells[k + 1]!) && !OTHER_LABEL.test(cells[k + 1]!) && !HOLDER_ALONE.test(cells[k + 1]!)) return clean(cells[k + 1]!);
    const below = (cells.length === 1 ? below1(lines, i) : lines[i + 1] ?? "").trim().split(/ {2,}/), under = below.length === cells.length ? below[k]! : below.find((c) => /\p{L}{2}/u.test(c) && !/\d{4}/.test(c)) ?? "";
    if (/\p{L}{2}/u.test(under) && !/\d{5}/.test(under) && !OTHER_LABEL.test(under) && !SENTENCE(under)) return clean(under);
  }
  const one = clean(holderIn(lines)) || holderAfter(lines), at = one ? lines.findIndex((l) => HOLDER.test(l) && l.includes(one)) : -1;
  if (at < 0 || !lines[at]!.trimEnd().replace(/[).]+$/, "").endsWith(one.replace(/\.$/, ""))) return one;
  // Broken off at the end of the line: the longer name, when that is the one printed elsewhere or the one with a company's form.
  const next = (lines[at + 1] ?? "").trim().split(/ {2,}|[,;)]| (?:onder|o\.v\.v\.|met|quoting|unter|reference|indicando|en rappelant)(?![\p{L}])/u)[0]!, words = next.split(" ");
  if (!next || /:/.test(words[0]!)) return one;
  const longer = words.slice(0, 7).map((_, n) => clean(`${one} ${words.slice(0, n + 1).join(" ")}`));
  return printed(lines, one) ? one : longer.find((x) => printed(lines, x)) ?? (namesACompany(one) ? one : longer.find((x) => namesACompany(x) && /\.$|[A-Z]{2}$|[a-z]$/.test(x)) ?? one);
}

/** What stands in columns, as labelled lines: values under their labels ("Factuurnummer  Factuurdatum", then a row of values), and labels further along a line. */
export function tableLines(lines: readonly string[]): string[] {
  const out: string[] = [];
  const cells = (l: string) => cellsOf(l).map((c) => c.replace(/:$/, "").trim());
  lines.forEach((l, i) => {
    const heads = cells(l), values = cells(lines[i + 1] ?? "");
    if (heads.length < 2) return;
    if (heads.length === values.length) heads.forEach((h, k) => { const known = headOf(h); if (known && /\d/.test(values[k]!)) out.push(`${known}: ${plainDates(values[k]!)}`); });
    heads.forEach((h, k) => { if (k) out.push(plainLabel(/\d/.test(h) ? h : `${h}: ${heads[k + 1] ?? ""}`)); });
  });
  // A label alone on its line, the value alone on the next.
  lines.forEach((l, i) => { const known = headOf(l.trim().replace(/:$/, "")); if (known && /^\s*\S*\d\S*(?: \S+){0,3}\s*$/.test(below1(lines, i))) out.push(`${known}: ${plainDates(below1(lines, i))}`); });
  return out;
}

const DUE_NL = /\b(?:date due|amount due by|uiterlijk|betalen (?:voor|vóór)|te voldoen (?:voor|vóór)|betaaldatum|betaal ?voor)\b[^\d\n]{0,20}?((?:\d|\p{L}{3,9}\.? \d)[^\n]{4,24})/iu;
/** "Factuur 5512 d.d. 10-12-2026". */
const DATED = /\bd\.\s?d\.?\s*:?\s*(\d[^\n]{5,20})/i;

const ADDRESSED = /^\s*(factuur\s?adres|factuur aan|rechnung an|facturer [àa]|facturar a|faturar a|factur[ée] [àa]|kunde|client[e]?|intestatario fattura|aan|t\.?a\.?v\.?|bill(ed)? to|invoice to|to|klant|customer|factuur|invoice)\b\s*:?/i;
/** The seller in a line that also prints its registration: "Kantoorhandel Van Dam B.V. | Handelsweg 3 | KvK 12345678". */
function sellerOnItsLine(lines: readonly string[], own: readonly { line: number }[]): string {
  for (const { line } of own) { const cell = (lines[line] ?? "").split(/ {2,}|[|•·]/)[0]!.trim(); if (cell && cell.length < 70 && namesACompany(cleanText(cell)) && !ADDRESSED.test(cell) && !/\d{4}/.test(cell)) return cell; }
  return "";
}

/** The one name on the paper that its own web or mail address is made of: "info@bakkerij-de-molen.example". Two such names: neither. */
function sellerByAddress(lines: readonly string[]): string {
  const bare = (s: string) => fold(s).replace(/[^a-z0-9]/g, "");
  const near = lines.slice(0, 400), sites = [...new Set([...near.join("\n").matchAll(/(?:@|www\.)([a-z0-9-]{5,60})\.[a-z]{2,}/gi)].map((m) => bare(m[1]!)))].filter((s) => s.length > 5).slice(0, 4);
  const names = sites.flatMap((s) => near.flatMap(cellsOf).filter((c) => c.length > 4 && c.length < 70 && !/@|www\./.test(c) && !ADDRESSED.test(c) && !SENTENCE(c) && (bare(c).startsWith(s) || (bare(c).length > 6 && s.startsWith(bare(c))))).slice(0, 1));
  return names.length === 1 ? names[0]! : "";
}

/** No name at the head: the company named on the paper, when it names just one. */
function onlyCompany(lines: readonly string[]): string {
  const all = [...new Set(lines.flatMap(cellsOf).map(cleanText).filter((c) => c.length < 70 && namesACompany(c) && !NO_NAME.test(c) && !ADDRESSED.test(c) && !SENTENCE(c)))];
  return all.length === 1 ? all[0]! : "";
}
const NUMBER_TITLE = /^(?:(?:verkoop|sales |tax )?(?:factuur|invoice)|rekening|n\.?[º°](?: ?documento)?|rechnung|facture(?: de vente)?|fattura|faktura(?: vat)?|our ref|ons kenmerk|doc(?:ument)? no\.?|n[uú]m[ée]ro|nummer|number|re\.?-?\s?nr\.?|n\. fattura)\s*:?\s+(?=\S*\d)([\p{L}\d][\p{L}\d/.-]{2,20})$/iu;
const notNumber = (s: string) => !s || !!readDate(s) || /^\d{1,6}[.,]\d{2}$/.test(s);
/** The invoice's number where its label is a weaker one, or it stands in the title. */
function numberIn(lines: readonly string[]): string {
  for (const l of lines) { const cells = l.trim().split(/ {2,}/); for (let i = 0; i < cells.length; i++) for (const c of [cells[i]!, `${cells[i]} ${cells[i + 1] ?? ""}`]) { const n = NUMBER_TITLE.exec(c)?.[1]; if (n && !notNumber(n)) return n; } }
  return "";
}
/** "Rechnung RE-26-743 vom 3. November 2026, zahlbar bis 18. Dezember 2026": number, date and due date in the title. */
const TITLE_DATE = /^(?:factuur|rekening|(?:tax |sales )?invoice|rechnung|facture|fattura|factura|fatura|faktura)\s+(?=\S*\d)\S{3,24}\s+(?:van|vom|of|dated|du|del|de|af|av|z dnia|ze dne|d\.d\.)\s+([^,\n]{6,22})(?:,[^\d\n]{3,40}(\d[^,.\n]{5,8}\d{2,4}|\d{1,2}\.? \p{L}{3,10} \d{4}))?/imu;
/** The date at the head of a letter: "Utrecht, 20 november 2026". */
const LETTER_DATE = /^\p{Lu}[\p{L} .'-]{1,30}(?:,? [A-Z0-9 ]{4,9})?, (?:den |le |li |de )?((?:\d{1,2}|\p{L}{3,10} \d{1,2},?)[ ./-][^\n]{4,20})$/mu;

const NUMBERED = /(?<!\p{L})(?:(?:factuur|rechnungs?|faktura?)[\s-]?(?:nummer|nr)|(?:invoice|facture|factura|fattura|fatura) ?(?:number|no|nr|num[ée]ro|n[°º]))\.?\s*[:#]?\s*((?=\S*\d)[A-Z0-9][\w/.-]{2,24})/iu;
const NAMES_ANOTHER = /vervang|eerder|vorige|oude|verwijz|betreft|previous|earlier|replac|original|refer|credit|korrektur|ersetz|remplac|sustituy|rettific/i;
/** A number, a total, then another number and a total again: a second invoice under the first. */
function secondIn(lines: readonly string[], rows: readonly { text: string; line: number }[]): number | undefined {
  const totals = rows.filter((r) => labelled(plainLabel(r.text).trim())?.kind === "total").map((r) => r.line);
  let first = "", at = 0;
  for (const [i, l] of lines.entries()) {
    const no = NAMES_ANOTHER.test(l) ? "" : NUMBERED.exec(l)?.[1]?.replace(/[.,]+$/, "").toUpperCase() ?? "";
    if (!no) continue;
    if (!first) { first = no; at = i; } else if (no !== first && totals.some((t) => t >= at && t < i) && totals.some((t) => t > i)) return i;
  }
  return undefined;
}

/** The facts of one document. `also`: the same text in another order (a PDF's own), read for what the first lacks. `seller`: the name above the registration in its own column. */
export function factsOf(written: readonly string[], also = "", seller = ""): Facts {
  // Any dash as "-", so a number printed with a long dash is read whole.
  const lines = written.map((l) => l.replace(/[\u2010-\u2015\u2212]/g, "-"));
  const text = lines.map((l) => plainDates(l)).join("\n"), numbered = amountRows(lines), rows = numbered.map((r) => r.text), read = rows.map(plainLabel), second = secondIn(lines, numbered);
  const first = parseApFallback(read.join("\n")), table = parseApFallback(tableLines(rows).join("\n")), other: ApReading | null = also ? parseApFallback(also.split("\n").map(plainLabel).join("\n")) : null;
  const pick = (k: "invoice_no" | "issue_date" | "due_date" | "currency" | "subtotal" | "tax" | "total") => first[k] || table[k] || other?.[k] || "";
  // Two columns on one line ("Voorbeeld Drukwerk B.V.   Aan: Bakkerij De Molen"): the supplier is one of them.
  const vendorLine = lines.find((l) => cleanText(l) === first.vendor) ?? first.vendor;
  const columns = vendorLine.trim().split(/ {2,}/);
  const supplier = columns.length > 1 ? columns.find((c) => namesACompany(cleanText(c)) && !/^(aan|to|bill to)\b/i.test(c)) ?? columns[0]! : first.vendor;
  const readNo = pick("invoice_no").replace(/[.,;]+$/, ""), invoiceNo = notNumber(readNo) ? (notNumber(table.invoice_no) ? numberIn(lines) : table.invoice_no) : readNo, figures = invoiceNo.replace(/\D/g, "");
  // "Faktura VAT 20260795" is the invoice's own number.
  const vat = vatIdsIn(lines).filter((v) => v.country || !figures || v.id.replace(/\D/g, "") !== figures), kvk = kvkIn(lines);
  const named = sellerByAddress(lines) || seller || sellerOnItsLine(lines, [...vat.filter((v) => !v.customer), ...kvk]) || (ADDRESSED.test(supplier) ? "" : supplier);
  const holder = holderOn(lines);
  // No name: a label, an address on the web, a word for the paper. And when the account's holder stands on the paper as a name of its own, that is who sends it.
  const nameless = NO_NAME.test(cleanText(named)) || isLabel(cleanText(named)) || SENTENCE(cleanText(named)), company = holder && printed(lines, holder) && (nameless || !sameName(cleanText(named), holder)) ? holder : nameless ? onlyCompany(lines) : cleanText(named);
  const title = TITLE_DATE.exec(text), dated = DATED.exec(text)?.[1] ?? title?.[1] ?? LETTER_DATE.exec(text)?.[1] ?? "";
  // Two rates: the tax is their sum, when that is what makes the total.
  const cents = (a: string) => { try { return toCents(a); } catch { return NaN; } };
  const sums = byArithmetic(lines), subtotal = pick("subtotal") || sums.subtotal, total = pick("total") || sums.total, taxes = read.map((l) => labelled(l)).filter((x) => x?.kind === "tax").map((x) => cents(x!.amount));
  const both = taxes.reduce((a, b) => a + b, 0), split = taxes.length > 1 && !!subtotal && !!total && Math.abs(cents(subtotal) + both - cents(total)) <= 1;
  const accounts = accountsIn(lines).map((a) => (isYours(lines, a.iban) ? { ...a, yours: true } : a)), broken = brokenIn(lines, accounts);
  const dueText = title?.[2] ?? DUE_NL.exec(text)?.[1] ?? "";
  return {
    supplier: company, invoiceNo, date: pick("issue_date") || (dated ? readDate(dated) : ""), due: pick("due_date") || (dueText ? readDate(dueText) : ""), currency: pick("currency"),
    subtotal, tax: split ? (both / 100).toFixed(2) : pick("tax"), total,
    accounts, ...(broken === undefined ? {} : { broken }), domestic: DOMESTIC.test(lines.join("\n")), british: britishIn(lines.join("\n")), holder, vat, kvk, ...(second === undefined ? {} : { second }),
  };
}
