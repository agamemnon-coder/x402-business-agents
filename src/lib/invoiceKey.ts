import { sameForm } from "./accountForm.js";
import { CONFUSABLES, skeleton } from "../policy/fraudCore.js";

/** Any dash, with the spaces around it: one "-" in an invoice number as compared. */
const DASH = /(?:(?<!\s)\s*)?[‐-―−﹘﹣－-]\s*/g;

/**
 * An invoice number as a duplicate check compares it: Unicode-normalised, invisible format characters (zero-width
 * spaces, soft hyphens) removed, upper case, any dash as "-", no spaces around it.
 */
export function invoiceKey(invoiceNo: string): string {
  return invoiceNo.normalize("NFKC").replace(/\p{Cf}/gu, "").toUpperCase().replace(DASH, "-").replace(/\s+/g, "");
}

/**
 * A payment reference's words, normalised as invoiceKey normalises a number (Unicode, invisible characters, upper case,
 * any dash as "-") but split wherever a character cannot be part of an invoice number (spaces, punctuation other than
 * "-" and "/"), with a dash or slash at a word's ends dropped. Review of 26 Nov: a reference names an invoice only as a
 * whole word, so "NW-1077" never names NW-10. Each run of a word's "/"-separated parts is a word too (review 153: the
 * SWIFT form "/INV/NW-R-101" names NW-R-101), so a number with "/" in it still matches whole, and a "-" never splits one.
 */
export function referenceTokens(reference: string): string[] {
  return [...new Set(referenceWords(reference).flat())];
}

/** A word of a reference: as it stands, and its "/"-separated parts without a dash at their ends. */
interface Word { whole: string; parts: string[] }
const wordsOf = (reference: string): Word[] => reference.normalize("NFKC").replace(/\p{Cf}/gu, "").toUpperCase().replace(DASH, "-")
  .split(/[^\p{L}\p{N}/-]+/u).map((t) => trimmed(t, "-/")).filter(Boolean).map((whole) => ({ whole, parts: whole.split("/").map((t) => trimmed(t, "-")).filter(Boolean) }));
/** Without these signs at its ends. */
function trimmed(t: string, signs: string): string {
  let a = 0, b = t.length;
  while (a < b && signs.includes(t[a]!)) a++;
  while (b > a && signs.includes(t[b - 1]!)) b--;
  return t.slice(a, b);
}

/**
 * referenceTokens word by word: for each word of the reference, every number it names (itself and each run of its
 * "/"-separated parts). Red team round 2 (finding C): "NW/7, NW/7/2" names NW/7 by a word of its own, which only the
 * words tell apart from "NW/7/2" alone, whose parts name NW/7 too. This spells out what the two functions below ask, which
 * never make the list: a word of n parts has n times n of them (test/patterns-one-pass.test.ts holds them to it).
 */
export function referenceWords(reference: string): string[][] {
  return wordsOf(reference).map(({ whole, parts }) => {
    const out = new Set<string>([whole]);
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j <= parts.length; j++) out.add(parts.slice(i, j).join("/"));
    return [...out];
  });
}

/**
 * The invoice numbers of these that a reference names, as whole words (referenceWords). A number that is only a
 * "/"-part of a longer one named ("NW/7" in "NW/7/2") is that one, not a second invoice; but only when every word that
 * names it names a longer one of these too (red team round 2, finding C: "NW/7, NW/7/2" names NW/7 by a word of its
 * own). Two or more returned is two different invoices named: which one is paid is a person's call, never the longer
 * number's (both matchers, src/receivables/ar.ts and src/agents/receivables.ts).
 */
export function namedInvoiceNos<T extends string>(reference: string, invoiceNos: readonly T[]): T[] {
  const perWord = wordsOf(reference).map((w) => ({ whole: w.whole, run: `/${w.parts.join("/")}/` })), keyOf = new Map(invoiceNos.map((no) => [no, invoiceKey(no)]));
  const names = (w: { whole: string; run: string }, k: string): boolean => k !== "" && (w.whole === k || w.run.includes(`/${k}/`));
  const found = invoiceNos.filter((no) => perWord.some((w) => names(w, keyOf.get(no)!)));
  const within = (a: string, b: string) => a !== b && `/${b}/`.includes(`/${a}/`);
  const partOnly = (k: string) => perWord.filter((w) => names(w, k)).every((w) => found.some((o) => within(k, keyOf.get(o)!) && names(w, keyOf.get(o)!)));
  return found.filter((no) => !partOnly(keyOf.get(no)!));
}

/**
 * A word of the reference shaped like one of these invoice numbers (the same letters before its first "-" or "/", and
 * a digit) that is none of them: "NW-1077" when NW-10 and NW-11 are on file. Null when there is none.
 */
export function unknownInvoiceWord(reference: string, invoiceNos: readonly string[]): string | null {
  const keys = new Set(invoiceNos.map(invoiceKey));
  const prefixes = new Set([...keys].map((k) => /^[\p{L}]+[-/]/u.exec(k)?.[0]).filter((x): x is string => !!x));
  const shaped = (t: string): boolean => prefixes.has(/^\p{L}+[-/]/u.exec(t)?.[0] ?? "");
  for (const { whole, parts } of wordsOf(reference)) {
    if (!keys.has(whole) && /\p{N}/u.test(whole) && shaped(whole)) return whole;
    // The first run of its parts, from each part on, that has a figure: one more part at a time only while the run is a number on file.
    let next = parts.length;
    const first = parts.map(() => parts.length);
    for (let i = parts.length - 1; i >= 0; i--) { if (/\p{N}/u.test(parts[i]!)) next = i; first[i] = next; }
    for (let i = 0; i < parts.length; i++) {
      if (first[i] === parts.length) break;
      const alone = shaped(parts[i]!);
      if (!alone && !(i + 1 < parts.length && shaped(`${parts[i]!}/`))) continue;
      for (let j = Math.max(first[i]! + 1, alone ? i + 1 : i + 2); j <= parts.length; j++) { const t = parts.slice(i, j).join("/"); if (!keys.has(t)) return t; }
    }
  }
  return null;
}

/** A decimal digit of any script ("٢", "२", "２") as its value, or null. Unicode keeps each script's 0-9 in one run of ten. */
function digitValue(ch: string): number | null {
  if (!/^\p{Nd}$/u.test(ch)) return null;
  let cp = ch.codePointAt(0)!;
  let start = cp;
  while (/^\p{Nd}$/u.test(String.fromCodePoint(start - 1))) start--;
  cp -= start;
  return cp % 10;
}

/**
 * One character as a reader sees it in a number: any script's digit as its ASCII digit; a lookalike letter as its Latin
 * one (the fraud check's confusables: Cyrillic "В" is "b"); and "O" as zero, "I" and "l" as one, which a number's
 * reader cannot tell apart (red team round 2: "ВTX-2026-21", "BTX-2O26-21", "BTX-2026-2l", "BTX-٢٠٢٦-٢١").
 */
function seen(ch: string): string {
  const d = digitValue(ch);
  if (d !== null) return String(d);
  const lower = ch.toLowerCase();
  const latin = CONFUSABLES[lower] ?? lower;
  return latin === "o" ? "0" : latin === "l" || latin === "i" ? "1" : latin;
}

/**
 * The same number however it is punctuated or written (red team, 8 November: "BTX-2026-021", "BTX/2026/21",
 * "BTX.2026.21" and "BTX202621" are one invoice; round 2: lookalike letters and other scripts' digits too): what a
 * reader sees, letters and digits only, leading zeros dropped from each group of digits. Coarser than invoiceKey, so a
 * match on this alone is a possible duplicate for a person, never proof of one.
 */
export function invoiceKeyLoose(invoiceNo: string): string {
  const shown = [...invoiceKey(invoiceNo).normalize("NFKD").replace(/\p{M}/gu, "")].map(seen).join("");
  const groups = shown.match(/[\p{L}]+|\d+/gu) ?? [];
  return groups.map((g) => (/^\d+$/.test(g) ? g.replace(/^0+(?=\d)/, "") : g)).join("");
}

/** Whether two invoice numbers are the same invoice however punctuated (the guard before any money moves). */
export function sameInvoiceNo(a: string, b: string): boolean {
  return invoiceKeyLoose(a) === invoiceKeyLoose(b);
}

/** The separator the payables inbox puts between a supplier's number and its name in the payment ledger (src/ap/ledgerKey.ts). */
export const LEDGER_SEPARATOR = " · ";

/** Who an invoice in the payment ledger is from, as far as is known: the supplier's name and its account's hash. */
export interface LedgerParty { vendor?: string | null; accountSha256?: string | null }

/** A ledger number split into the supplier's own number and, for the inbox's form "NUM · Supplier", the supplier. */
export function ledgerParts(ledgerNo: string): { no: string; vendor: string | null } {
  const at = ledgerNo.lastIndexOf(LEDGER_SEPARATOR);
  return at < 0 ? { no: ledgerNo, vendor: null } : { no: ledgerNo.slice(0, at), vendor: ledgerNo.slice(at + LEDGER_SEPARATOR.length).trim() || null };
}

/**
 * Whether two payment-ledger numbers are the same invoice (red team round 3: the inbox files "BTX-2026-21 · Bergtex
 * Textil GmbH", Kit 11 the bare "BTX-2026-21", and each guard missed the other): the supplier's numbers are the same
 * however written, and the supplier is the same, by name (its skeleton) or by the account it is paid to (a supplier on
 * file under a second name: round 3). An invoice whose supplier is not known matches any supplier's: before money
 * moves, the guard errs on refusing.
 */
export function sameLedgerInvoice(a: string, aParty: LedgerParty, b: string, bParty: LedgerParty): boolean {
  const x = ledgerParts(a);
  const y = ledgerParts(b);
  if (!sameInvoiceNo(x.no, y.no)) return false;
  const xv = x.vendor ?? aParty.vendor ?? null;
  const yv = y.vendor ?? bParty.vendor ?? null;
  if (!xv || !yv) return true;
  if (skeleton(xv) === skeleton(yv)) return true;
  if (!aParty.accountSha256 || !bParty.accountSha256) return false;
  // 24 Dec 2026: two fingerprints written in two forms (./accountForm.ts) cannot be told apart from one account's.
  return aParty.accountSha256 === bParty.accountSha256 || !sameForm(aParty.accountSha256, bParty.accountSha256);
}

/** The one ledger read negotiatedOriginal makes (a better-sqlite3 handle; no import, so the Worker bundles this file). */
export interface LedgerReader { prepare(sql: string): { get(...params: unknown[]): unknown } }

/**
 * The bill a payment-ledger number pays when it is a negotiation's agreed invoice (src/negotiate/rails.ts agreedInvoiceNo:
 * "<original>-<sha8>"): the original number its signed terms name, negotiation.original_invoice_no; else null. 27 Nov
 * (red team, runner finding 2): the bill as issued and its agreed invoice are one bill, paid once.
 */
export function negotiatedOriginal(db: LedgerReader, invoiceNo: string): string | null {
  const r = db.prepare(`SELECT json_extract(terms_json, '$.negotiation.original_invoice_no') AS o FROM proposals
    WHERE kind IN ('invoice_payment', 'supplier_payment') AND json_extract(terms_json, '$.invoice_no') = ?
      AND json_extract(terms_json, '$.negotiation.original_invoice_no') IS NOT NULL LIMIT 1`).get(invoiceNo) as { o?: unknown } | undefined;
  return typeof r?.o === "string" && r.o ? r.o : null;
}

/**
 * negotiatedOriginal for a whole list: every negotiation is read once, at the first number asked, not once for each
 * (P10-032: with 2,000 bills on file the difference is seconds a payment). For one pass over a list, never kept after it.
 */
export function negotiatedOriginals(db: { prepare(sql: string): { all(...params: unknown[]): unknown[] } }): (invoiceNo: string) => string | null {
  let by: Map<string, string | null> | null = null;
  return (invoiceNo) => {
    if (!by) {
      by = new Map();
      for (const r of db.prepare(`SELECT json_extract(terms_json, '$.invoice_no') AS no, json_extract(terms_json, '$.negotiation.original_invoice_no') AS o FROM proposals
        WHERE kind IN ('invoice_payment', 'supplier_payment') AND json_extract(terms_json, '$.negotiation.original_invoice_no') IS NOT NULL ORDER BY rowid`).all() as { no: unknown; o: unknown }[])
        // The first one of a number speaks for it, as there.
        if (typeof r.no === "string" && !by.has(r.no)) by.set(r.no, typeof r.o === "string" && r.o ? r.o : null);
    }
    return by.get(invoiceNo) ?? null;
  };
}

/** Who the payment ledger says an invoice number is from: its invoices row's supplier and account hash, if any. */
export function partyOf(db: LedgerReader, invoiceNo: string): LedgerParty {
  const r = db.prepare("SELECT vendor, iban_sha256 FROM invoices WHERE invoice_no = ?").get(invoiceNo) as { vendor: string; iban_sha256: string } | undefined;
  return r ? { vendor: r.vendor, accountSha256: r.iban_sha256 } : {};
}

/** One entry of the payment ledger as the duplicate guards compare it: its number, who it is from, and its bill's original number when it is an agreed invoice. */
export interface LedgerBill { no: string; party: LedgerParty; original: string | null }

/**
 * Whether two ledger entries pay the same bill: the same invoice (sameLedgerInvoice), or one is a negotiation's agreed
 * invoice of the other, or both are agreed invoices of one original (27 Nov, red team, runner finding 2).
 */
export function sameBill(a: LedgerBill, b: LedgerBill): boolean {
  const xs = a.original ? [a.no, a.original] : [a.no];
  const ys = b.original ? [b.no, b.original] : [b.no];
  return xs.some((x) => ys.some((y) => sameLedgerInvoice(x, a.party, y, b.party)));
}
