// A row of headings with their values in the row below ("Factuurnummer  Factuurdatum  Vervaldatum" over "2026-0418
// 01-12-2026  15-12-2026"), as many Dutch bills print them, written out as "heading: value" lines (27 Dec 2026). Code read
// no number there, so a right reading by a model was refused and an ordinary bill was held. Only where every heading of the
// row is one this file knows and there are exactly as many values; anything else gives nothing. Pure text, no model.

const NO = "[ -]?(?:nummer|number|nr\\.?|no\\.?|#)";
const is = (words: string): RegExp => new RegExp(`^(?:${words})$`, "i");
/** The headings a bill's rows use, each with the label the rest of the reader knows; "" is one that is only counted. */
const HEADINGS: readonly (readonly [RegExp, string])[] = [
  [is(`(?:factuur|nota|fact\\.?|invoice|rechnungs?)${NO}`), "Factuurnummer"],
  [is("(?:factuur|nota|rechnungs)?-?datum|(?:invoice |issue )?date"), "Factuurdatum"],
  [is("verval(?:datum|dag)|uiter(?:ste|lijke) betaaldatum|due(?: date)?|fällig(?:keitsdatum)?"), "Vervaldatum"],
  [is(`iban(?:${NO})?`), "IBAN"],
  [is("(?:bic|swift)(?:[ /-]?(?:bic|swift|code))?"), "BIC"],
  [is(`(?:debiteur(?:en)?|klant|relatie|order|bestel|project|offerte|contract|btw-?|customer|client|kunden|auftrags)(?:${NO}|[ -]?(?:id|code))`), ""],
  [is("(?:(?:uw|onze|ons|your|our) )?(?:referentie|kenmerk|ref\\.?|reference)|pagina|page|valuta|currency|betaaltermijn|leverdatum|orderdatum"), ""],
];
const heading = (cell: string): string | undefined => HEADINGS.find(([re]) => re.test(cell))?.[1];
const cells = (l: string): string[] => l.trim().split(/\s{2,}|\t+|\s*\|\s*/).filter(Boolean);

/** A line's headings, one or two words each: a page's columns often keep only one blank between them. */
function headingsOf(l: string): string[] | null {
  const words = l.split(/[\s|]+/), out: string[] = [];
  for (let i = 0; i < words.length;) {
    const two = heading(words.slice(i, i + 2).join(" ")), one = two ?? heading(words[i]!);
    if (one === undefined) return null;
    out.push(one);
    i += two === undefined ? 1 : 2;
  }
  return out;
}

/** Each such row written out, "label: value" a line; "" where the page has none. A label found twice with two values is left out. */
export function headingRows(text: string): string {
  const ls = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean), got = new Map<string, Set<string>>();
  for (const [i, l] of ls.entries()) {
    const below = ls[i + 1];
    if (l.length > 160 || !below || /\d/.test(l)) continue;
    const heads = headingsOf(l);
    if (!heads || heads.length < 2 || !heads.some(Boolean)) continue;
    const values = [cells(below), below.split(/\s+/)].find((v) => v.length === heads.length);
    if (!values) continue;
    heads.forEach((h, n) => { if (h) got.set(h, (got.get(h) ?? new Set()).add(values[n]!)); });
  }
  return [...got].filter(([, v]) => v.size === 1).map(([h, v]) => `${h}: ${[...v][0]}`).join("\n");
}
