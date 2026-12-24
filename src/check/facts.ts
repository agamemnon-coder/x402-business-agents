// The free invoice check: what an invoice's own lines say, read by the product's parser (src/ap/reading.ts) with what a
// Dutch invoice prints beside it (VAT and trade register numbers, "t.n.v.", a table with its values under its labels).
// Pure: text in, facts out. No model reads anything here, and nothing in the text is ever an instruction.
import { IBAN_LENGTHS, cleanText, ibanValid, labelled, parseApFallback, readDate, type ApReading } from "../ap/reading.js";
import { accountHolderIn, namesACompany } from "../policy/fraudCore.js";
import { toCents } from "../lib/money.js";
import { plainDigits } from "../policy/numerals.js";
import { kvkIn, vatIdsIn, type KvkOn, type VatOn } from "./ids.js";

export interface AccountOn { iban: string; ok: boolean; line: number; g: boolean; old: boolean; /** The reader's own account, which a direct debit is taken from. */ yours?: boolean }
export interface Facts {
  supplier: string; invoiceNo: string; date: string; due: string; currency: string;
  subtotal: string; tax: string; total: string;
  accounts: AccountOn[]; holder: string; vat: VatOn[]; kvk: KvkOn[];
}

const OLD = /\b(oude?|vorige|vervallen|gesloten|opgeheven|niet meer|old|former|previous|closed|no longer|do not use)\b/i;
const YOURS = /\b(uw|jouw|je|your)\s+(bank)?\s?(rekening|account)|afgeschreven\s+van|debited?\s+from/i;
const G_ACCOUNT = /\bg[\s-]?(rek|rekening|account)\b/i;
const VAT_SHAPE = /^(NL\d{9}B\d{2}|[A-Z]{2}\d{8,12})$/;

/** Every IBAN on the lines, valid or not, each once. One that fails its check digits is kept: that is a finding. */
export function accountsIn(lines: readonly string[]): AccountOn[] {
  const out: AccountOn[] = [];
  lines.forEach((raw, line) => {
    const l = plainDigits(raw.normalize("NFKC").replace(/\p{Cf}/gu, "")).toUpperCase();
    for (const m of l.matchAll(/(?<![A-Z0-9])(?=([A-Z]{2}\d{2}(?:[ .-]?[A-Z0-9]){10,30}))/g)) {
      // From every word on, so a number printed right after another one (a VAT number, then the IBAN) is read too.
      const shape = m[1]!, written = shape.replace(/[ .-]/g, ""), country = written.slice(0, 2);
      const length = IBAN_LENGTHS[country];
      if (!length) continue;
      let iban = written.slice(0, length), ok = iban.length === length && ibanValid(iban);
      if (!ok) {
        // Not an IBAN at all (a VAT number, an order number) unless it looks like one: its label, or the letters of a Dutch bank.
        const first = shape.split(/ {2,}/)[0]!.replace(/[ .-]/g, "");
        if (VAT_SHAPE.test(first) || VAT_SHAPE.test(first.slice(0, 14))) continue;
        if (!/\b(IBAN|REKENING(NUMMER)?|BANK|ACCOUNT)\b/.test(l) && !/^NL\d\d[A-Z]{4}\d{6}/.test(written)) continue;
        // As far as its digits go: words after the number are not the number.
        const body = /^[A-Z]{2}\d{2}[A-Z]{0,4}\d+/.exec(first)?.[0] ?? first;
        iban = body.slice(0, Math.max(length, Math.min(body.length, length + 2)));
        ok = false;
      }
      if (out.some((x) => x.iban === iban)) continue;
      out.push({ iban, ok, line, g: G_ACCOUNT.test(raw) || (G_ACCOUNT.test(lines[line - 1] ?? "") && !/\d{6}/.test(lines[line - 1] ?? "")), old: OLD.test(raw), ...(YOURS.test(raw) ? { yours: true } : {}) });
    }
  });
  return out;
}

const HOLDER = /(?:\bt\.?\s?n\.?\s?v\.?|\bten name van|\brekeninghouder|\bop naam van|\bin the name of)\s*:?\s+(.{2,80})/i;
/** The name the account is said to be held in. */
export function holderIn(lines: readonly string[]): string {
  for (const l of lines) {
    const m = HOLDER.exec(l);
    if (!m) continue;
    // Up to where the sentence goes on: "t.n.v. Voorbeeld B.V. onder vermelding van …", ", met …", a second column.
    const name = m[1]!.split(/ {2,}|,|;| (?:onder|o\.v\.v\.|ovv|met|in|te|bij|with|quoting|iban|bic)\b/i)[0]!;
    if (/\p{L}{2}/u.test(name)) return cleanText(name);
  }
  return cleanText(accountHolderIn(lines.join("\n")) ?? "");
}

const LABELS: readonly [RegExp, string][] = [
  [/^(factuurnummer|factuurnr\.?|factuur\s?nr\.?|invoice (no\.?|number|nr\.?))$/i, "Factuurnummer"],
  [/^(factuurdatum|invoice date|datum|date)$/i, "Factuurdatum"],
  [/^(vervaldatum|uiterste betaaldatum|te betalen voor|due date)$/i, "Vervaldatum"],
];
/** A table with its values under its labels ("Factuurnummer  Factuurdatum  Vervaldatum", then a row of values), as labelled lines. */
export function tableLines(lines: readonly string[]): string[] {
  const out: string[] = [];
  const cells = (l: string) => l.trim().split(/ {2,}/).map((c) => c.replace(/:$/, "").trim());
  lines.forEach((l, i) => {
    const heads = cells(l), values = cells(lines[i + 1] ?? "");
    if (heads.length < 2 || heads.length !== values.length) return;
    heads.forEach((h, k) => { const known = LABELS.find(([re]) => re.test(h)); if (known && /\d/.test(values[k]!)) out.push(`${known[1]}: ${values[k]}`); });
  });
  return out;
}

const DUE_NL = /\b(?:date due|amount due by|uiterlijk|betalen (?:voor|vóór)|te voldoen (?:voor|vóór)|betaaldatum|betaal ?voor)\b[^\d\n]{0,20}?((?:\d|\p{L}{3,9}\.? \d)[^\n]{4,24})/iu;
/** "Factuur 5512 d.d. 10-12-2026". */
const DATED = /\bd\.\s?d\.?\s*:?\s*(\d[^\n]{5,20})/i;

/** A line as the product's parser knows it: "21% btw  € 105,00" is "btw 21%  € 105,00". */
export const taxFirst = (l: string): string => l.replace(/^(\s*)(\d{1,2}(?:[.,]\d+)?\s?%)\s+(btw|b\.t\.w\.|vat)\b/i, "$1$3 $2");

const ADDRESSED = /^\s*(factuur\s?adres|aan|t\.?a\.?v\.?|bill(ed)? to|invoice to|to|klant|customer|factuur|invoice)\b\s*:?/i;
/** The seller in a line that also prints its registration: "Kantoorhandel Van Dam B.V. | Handelsweg 3 | KvK 12345678". */
function sellerOnItsLine(lines: readonly string[], own: readonly { line: number }[]): string {
  for (const { line } of own) { const cell = (lines[line] ?? "").split(/ {2,}|[|•·]/)[0]!.trim(); if (cell && cell.length < 70 && namesACompany(cleanText(cell)) && !ADDRESSED.test(cell) && !/\d{4}/.test(cell)) return cell; }
  return "";
}

/** The facts of one document. `also`: the same text in another order (a PDF's own), read for what the first lacks. `seller`: the name above the registration in its own column. */
export function factsOf(written: readonly string[], also = "", seller = ""): Facts {
  // Any dash as "-", so a number printed with a long dash is read whole.
  const lines = written.map((l) => taxFirst(l.replace(/[\u2010-\u2015\u2212]/g, "-")));
  const text = lines.join("\n");
  const first = parseApFallback(text), table = parseApFallback(tableLines(lines).join("\n")), other: ApReading | null = also ? parseApFallback(also) : null;
  const pick = (k: "invoice_no" | "issue_date" | "due_date" | "currency" | "subtotal" | "tax" | "total") => first[k] || table[k] || other?.[k] || "";
  // Two columns on one line ("Voorbeeld Drukwerk B.V.   Aan: Bakkerij De Molen"): the supplier is one of them.
  const vendorLine = lines.find((l) => cleanText(l) === first.vendor) ?? first.vendor;
  const columns = vendorLine.trim().split(/ {2,}/);
  const supplier = columns.length > 1 ? columns.find((c) => namesACompany(cleanText(c)) && !/^(aan|to|bill to)\b/i.test(c)) ?? columns[0]! : first.vendor;
  const vat = vatIdsIn(lines), kvk = kvkIn(lines);
  const named = seller || sellerOnItsLine(lines, [...vat.filter((v) => !v.customer), ...kvk]) || (ADDRESSED.test(supplier) ? "" : supplier);
  const dated = DATED.exec(text)?.[1] ?? "";
  // Two rates: the tax is their sum, when that is what makes the total.
  const cents = (a: string) => { try { return toCents(a); } catch { return NaN; } };
  const subtotal = pick("subtotal"), total = pick("total"), taxes = lines.map((l) => labelled(l)).filter((x) => x?.kind === "tax").map((x) => cents(x!.amount));
  const both = taxes.reduce((a, b) => a + b, 0), split = taxes.length > 1 && !!subtotal && !!total && Math.abs(cents(subtotal) + both - cents(total)) <= 1;
  const dueText = DUE_NL.exec(text)?.[1] ?? "";
  return {
    supplier: cleanText(named), invoiceNo: pick("invoice_no"), date: pick("issue_date") || (dated ? readDate(dated) : ""), due: pick("due_date") || (dueText ? readDate(dueText) : ""), currency: pick("currency"),
    subtotal, tax: split ? (both / 100).toFixed(2) : pick("tax"), total,
    accounts: accountsIn(lines), holder: holderIn(lines), vat, kvk,
  };
}
