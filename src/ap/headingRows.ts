// A row of headings with their values in the row below ("Factuurnummer  Factuurdatum  Vervaldatum" over "2026-0418
// 01-12-2026  15-12-2026"), as many bills print them, or one heading above its value, written out as "heading: value" lines
// (27 Dec 2026). Code read no number there, so a right reading by a model was refused and an ordinary bill was held. 1 Jan 2027: in
// every language of ./labels.ts, and a date in words ("3 décembre 2026") is one value. Only where every heading of the row is one
// this file knows and the row below holds just one value of its own kind for each; anything else gives nothing. Pure text, no model.
import { IBAN_LENGTHS } from "../lib/iban.js";
import { BARE_DAY, BILL_NUMBER, DUE_DAY, ISSUE_DAY, MONTHS } from "./labels.js";

const NO = "[ -]?(?:nummer|number|nr\\.?|no\\.?|#)";
const is = (words: string): RegExp => new RegExp(`^(?:${words})$`, "i");
type Kind = "number" | "day" | "iban" | "bic" | "word";
/** A heading: the label the rest of the reader knows, "" for one that is only counted, and what stands below it. */
type Heading = readonly [label: string, kind: Kind];
const ISSUED: Heading = ["Factuurdatum", "day"], DUE: Heading = ["Vervaldatum", "day"], NUMBER: Heading = ["Factuurnummer", "number"];
const HEADINGS: readonly (readonly [RegExp, Heading])[] = [
  [is(`(?:factuur|nota|fact\\.?|invoice|rechnungs?)${NO}`), NUMBER],
  [is("(?:factuur|nota|rechnungs)?-?datum|(?:invoice |issue )?date|date of issue"), ISSUED],
  [is("verval(?:datum|dag)|uiter(?:ste|lijke) betaaldatum|(?:te )?betalen v[óo][óo]r|due(?: date)?|payment due|fällig(?:keitsdatum| am)?|zahlbar bis"), DUE],
  [is(`iban(?:${NO})?`), ["IBAN", "iban"]],
  [is("(?:bic|swift)(?:[ /-]?(?:bic|swift|code))?"), ["BIC", "bic"]],
  [is("leverdatum|orderdatum|besteldatum|lieferdatum|leistungsdatum|order date|delivery date"), ["", "day"]],
  [is(`(?:debiteur(?:en)?|klant|relatie|order|bestel|project|offerte|contract|btw-?|customer|client|kunden|auftrags)(?:${NO}|[ -]?(?:id|code))|n° client`), ["", "word"]],
  [is("(?:(?:uw|onze|ons|your|our) )?(?:referentie|kenmerk|ref\\.?|reference)|pagina|page|valuta|currency|betaaltermijn"), ["", "word"]],
];
/** The labels of ./labels.ts that stand by themselves, in small letters. */
const LISTED = new Map<string, Heading>([...BARE_DAY, ...ISSUE_DAY].map((x) => [x, ISSUED] as const).concat(DUE_DAY.map((x) => [x, DUE] as const), BILL_NUMBER.map((x) => [x, NUMBER] as const)));
/** The most words one of them has. */
const MOST = 4;
const heading = (cell: string): Heading | undefined => { const c = cell.replace(/\s*:$/, ""); return HEADINGS.find(([re]) => re.test(c))?.[1] ?? LISTED.get(c.toLowerCase()); };
const cells = (l: string): string[] => l.split(/\s{2,}|\t+|\s*\|\s*/).filter(Boolean);

/** A line's headings, the longest first: a page's columns often keep only one blank between them. */
function headingsOf(l: string): Heading[] | null {
  const words = l.split(/[\s|]+/).filter(Boolean), out: Heading[] = [];
  for (let i = 0; i < words.length;) {
    let n = Math.min(MOST, words.length - i), found: Heading | undefined;
    while (n > 0 && !(found = heading(words.slice(i, i + n).join(" ")))) n--;
    if (!found) return null;
    out.push(found);
    i += n;
  }
  return out;
}

const DAY = /(?:\d{1,4}[./-]\s?\d{1,2}[./-]\s?\d{2,4}|\d{1,2}(?:\.|er|\u00ba)?\s+(?:de\s+)?(\p{L}{3,12})\.?\s+(?:de\s+)?\d{4}|(\p{L}{3,12})\.?\s+\d{1,2},?\s+\d{4})(?![\p{L}\d])/uy;
const NUMBERED = /[\p{L}\d][\p{L}\d./_-]*/uy, BANK = /[A-Z]{6}[A-Z\d]{2}(?:[A-Z\d]{3})?(?![\p{L}\d])/uy, WORD = /\S+/y;
/** Where a value of this kind that begins here ends, or -1. */
function ends(s: string, at: number, kind: Kind): number {
  if (kind === "iban") {
    const most = IBAN_LENGTHS[s.slice(at, at + 2)];
    let n = 0, i = at;
    for (; most && n < most && i < s.length; i++) { if (/[A-Z\d]/.test(s[i]!)) n++; else if (s[i] !== " " || s[i - 1] === " ") return -1; }
    return most && n === most && !/[\p{L}\d]/u.test(s[i] ?? "") ? i : -1;
  }
  DAY.lastIndex = at;
  const day = DAY.exec(s), month = (day?.[1] ?? day?.[2])?.toLowerCase(), isDay = !!day && (month === undefined || Object.hasOwn(MONTHS, month));
  if (kind === "day") return isDay ? at + day[0].length : -1;
  const re = kind === "number" ? NUMBERED : kind === "bic" ? BANK : WORD;
  re.lastIndex = at;
  const m = re.exec(s);
  return !m || (kind === "number" && (isDay || !/\d/.test(m[0]))) ? -1 : at + m[0].length;
}
/** The values in the row below, one of its own kind for each heading and nothing more; null where it is not so. */
function valuesOf(s: string, heads: readonly Heading[]): string[] | null {
  const out: string[] = [];
  let at = 0;
  for (const [, kind] of heads) {
    const end = ends(s, at, kind);
    if (end < 0) return null;
    out.push(s.slice(at, end));
    for (at = end; /[\s|]/.test(s[at] ?? ""); at++);
    if (at === end && at < s.length) return null;
  }
  return at === s.length ? out : null;
}

/** Each such row written out, "label: value" a line; "" where the page has none. A label found twice with two values is left out. */
export function headingRows(text: string): string {
  const ls = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean), got = new Map<string, Set<string>>();
  for (const [i, l] of ls.entries()) {
    const below = ls[i + 1];
    if (l.length > 160 || !below || below.length > 300 || /\d/.test(l)) continue;
    const heads = headingsOf(l);
    if (!heads || !heads.some(([h]) => h)) continue;
    // In columns that stand apart each cell is a value, also one of some words ("14 dagen", "KP 2026/3317").
    const apart = heads.length > 1 ? cells(below) : [], values = valuesOf(below, heads) ?? (apart.length === heads.length ? apart : null);
    if (!values) continue;
    heads.forEach(([h], n) => { if (h) got.set(h, (got.get(h) ?? new Set()).add(values[n]!)); });
  }
  return [...got].filter(([, v]) => v.size === 1).map(([h, v]) => `${h}: ${[...v][0]}`).join("\n");
}
