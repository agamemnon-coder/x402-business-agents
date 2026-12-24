// The free invoice check's words, Dutch and English side by side: for each finding what it is, why it is worth a look
// and what to do now. Never "safe" and never "genuine" (test/invoice-check.test.ts holds it): a check of a paper can
// not know that. Values from the document go in as text; the page writes them as text nodes.
import { findingWords } from "./findingWords.js";

export type Lang = "nl" | "en";
export type FindingCode =
  | "iban_wrong" | "iban_country" | "several_accounts" | "account_over" | "account_unread" | "account_unchecked" | "account_typed" | "account_unseen" | "text_unseen" | "sum_read" | "holder_other" | "bank_change" | "pay_elsewhere"
  | "bypass" | "speed" | "orders" | "approval_claim" | "hidden_chars" | "hidden_text" | "mixed_letters"
  | "vat_form" | "vat_digits" | "kvk_form" | "sum" | "vat_rate"
  | "due_before" | "due_past" | "date_future" | "offer" | "credit_note" | "credit_asks" | "reminder" | "missing"
  | "no_account" | "picture_over" | "note" | "several_invoices" | "two_to_pay" | "page_unread" | "not_compared"
  | "account_changed" | "same_number" | "same_number_other_amount" | "same_amount" | "other_supplier" | "account_same";

export interface Words { title: string; why: string; now: string }
export type Values = Record<string, string>;

/** The one sentence when nothing was found: what we saw, never what the invoice is. The page puts T.unseen right below it. */
export const NOTHING: Record<Lang, string> = {
  nl: "We zagen niets vreemds.",
  en: "We saw nothing odd.",
};

const names: Partial<Record<Lang, Intl.DisplayNames>> = {};
/** A country's name in the page's language ("LT": Litouwen). VIES writes Greece as EL. */
export function countryName(code: string, lang: Lang): string {
  try { return (names[lang] ??= new Intl.DisplayNames([lang], { type: "region" })).of(code === "EL" ? "GR" : code)?.replace(/^(?=Netherlands|United |Czech Republic)/, "the ") ?? code; } catch { return code; }
}
/** An amount ("1210.00") as a reader of the language writes it. */
export function moneyWords(amount: string, currency: string, lang: Lang): string {
  const n = Number(amount);
  if (!amount || !Number.isFinite(n)) return amount;
  if (!currency) return new Intl.NumberFormat(lang === "nl" ? "nl-NL" : "en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
  try { return new Intl.NumberFormat(lang === "nl" ? "nl-NL" : "en-GB", { style: "currency", currency }).format(n).replace(/\u00a0/g, " "); } catch { return `${currency} ${amount}`.trim(); }
}
export function dateWords(iso: string, lang: Lang): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  return new Intl.DateTimeFormat(lang === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
}
export const ibanWords = (iban: string) => iban.replace(/(.{4})(?=.)/g, "$1 ");

/** A quoted text or a name with its own full stop ("B.V.") ends the sentence: no second one. */
const oneStop = (s: string): string => s.replace(/(?<!\.)\.(”?)\.(?=\s|$)/g, ".$1");
export const wordsFor = (code: FindingCode, lang: Lang, v: Values): Words => { const w = findingWords[code](v)[lang]; return { ...w, why: oneStop(w.why), now: oneStop(w.now) }; };
