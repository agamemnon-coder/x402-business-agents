// The free invoice check on fields a person typed (a scan, a paper invoice, or a reading put right): the same facts and
// lines a file gives, so the same checks run and the same paper is drawn.
import { readDate, realDate } from "../ap/reading.js";
import { readAmount } from "../lib/money.js";
import { accountsIn, type Facts } from "./facts.js";
import { vatId } from "./ids.js";
import type { Paper } from "./read.js";
import { dateWords, ibanWords, moneyWords, type Lang } from "./words.js";

export const TYPED = ["supplier", "iban", "holder", "vat", "kvk", "no", "date", "due", "subtotal", "tax", "total", "words"] as const;
export type TypedFields = Partial<Record<(typeof TYPED)[number], string>>;

const LABEL: Record<Lang, Record<Exclude<(typeof TYPED)[number], "supplier" | "words">, string>> = {
  nl: { iban: "Rekeningnummer (IBAN)", holder: "Ten name van", vat: "Btw-nummer", kvk: "KvK-nummer", no: "Factuurnummer", date: "Factuurdatum", due: "Vervaldatum", subtotal: "Subtotaal", tax: "Btw", total: "Totaal te betalen" },
  en: { iban: "Account number (IBAN)", holder: "In the name of", vat: "VAT number", kvk: "KvK number", no: "Invoice number", date: "Invoice date", due: "Due date", subtotal: "Subtotal", tax: "VAT", total: "Total due" },
};
const amount = (s: string): string => (s ? readAmount(s) ?? "" : "");
const date = (s: string): string => (realDate(s) ? s : readDate(s));

/** `of`: the file these fields put right. Its own lines stay, with their words, and the typed fields say what it reads as. */
export function typedPaper(typed: TypedFields, lang: Lang, of?: Pick<Paper, "lines" | "hidden" | "facts" | "layered" | "covered" | "notes" | "unread">): Paper {
  const t = (k: keyof TypedFields) => String(typed[k] ?? "").normalize("NFC").replace(/[\p{Cc}]/gu, " ").trim().slice(0, k === "words" ? 4000 : 120);
  const L = LABEL[lang], lines: string[] = [];
  const put = (label: string, value: string): number => (value ? lines.push(`${label}  ${value}`) - 1 : -1);
  if (t("supplier")) lines.push(t("supplier"));
  const kvkNo = t("kvk").replace(/\D/g, ""), kvkLine = put(L.kvk, t("kvk")), vat = t("vat"), vatLine = put(L.vat, vat);
  if (lines.length) lines.push("");
  put(L.no, t("no"));
  const issued = date(t("date")), due = date(t("due"));
  put(L.date, issued ? dateWords(issued, lang) : t("date")); put(L.due, due ? dateWords(due, lang) : t("due"));
  lines.push("");
  const money = { subtotal: amount(t("subtotal")), tax: amount(t("tax")), total: amount(t("total")) };
  for (const k of ["subtotal", "tax", "total"] as const) put(L[k], money[k] ? moneyWords(money[k], "EUR", lang) : t(k));
  lines.push("");
  const written = t("iban"), accounts = written ? accountsIn([`IBAN ${written}`]) : [];
  const shown = accounts[0]?.iban ?? written.replace(/\s+/g, "").toUpperCase();
  const at = put(L.iban, ibanWords(shown));
  put(L.holder, t("holder"));
  for (const l of t("words") ? String(typed.words).slice(0, 4000).split(/\r?\n/) : []) lines.push(l.replace(/[\p{Cc}]/gu, " ").trim());
  while (lines.length && !lines.at(-1)) lines.pop();
  const facts: Facts = {
    supplier: t("supplier"), invoiceNo: t("no"), date: issued, due, currency: "EUR", ...money, holder: t("holder"),
    // What was typed in the account's field is meant as an account number, whatever it looks like.
    accounts: written ? [{ ...(accounts[0] ?? { iban: shown.slice(0, 34), ok: false, g: false, old: false }), line: at }] : [],
    vat: vat ? [{ ...vatId(vat), line: vatLine, customer: false }] : [],
    kvk: kvkNo ? [{ no: kvkNo, ok: kvkNo.length === 8, line: kvkLine }] : [],
  };
  if (of) {
    const at2 = (needle: string) => { const n = needle.replace(/[\s.-]/g, "").toUpperCase(); return n ? of.lines.findIndex((l) => l.replace(/[\s.-]/g, "").toUpperCase().includes(n)) : -1; };
    // The field showed one of the file's accounts: that one is put right. Every other the file prints stays on it.
    const typedIban = facts.accounts[0]?.iban, had = of.facts.accounts, shownBefore = had.find((a) => !a.yours) ?? had[0];
    const others = typedIban && had.some((a) => a.iban === typedIban) ? had.filter((a) => a.iban !== typedIban) : had.filter((a) => a !== shownBefore);
    return { kind: "typed", lines: [...of.lines], hidden: [...of.hidden], pages: 1, layered: of.layered, ...(of.covered ? { covered: of.covered } : {}), ...(of.notes ? { notes: of.notes } : {}), ...(of.unread ? { unread: of.unread } : {}), facts: {
      ...facts, currency: of.facts.currency, ...(of.facts.domestic ? { domestic: true } : {}), ...(of.facts.second === undefined ? {} : { second: of.facts.second }), ...(of.facts.alsoToPay ? { alsoToPay: of.facts.alsoToPay } : {}), accounts: [...facts.accounts.map((a) => ({ ...a, line: at2(a.iban) })), ...others], vat: facts.vat.map((v) => ({ ...v, line: at2(vat) })), kvk: facts.kvk.map((k) => ({ ...k, line: at2(k.no) })) } };
  }
  return { kind: "typed", lines, facts, hidden: [], pages: 1, layered: false };
}
