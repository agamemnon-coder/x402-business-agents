// The words of an invoice in rows, ready to be read beside themselves in another language (./translate.ts; the page: ./translateView.ts).
//
// A row is its words and its figures. The figures belong to no language: they are never sent as something to translate, they stand on the
// page once, between the two languages, and they are the document's own. A figure inside a sentence goes along with it, and comes back or
// the sentence is not shown: an amount, a date or a number of days is never the translator's.
//
// Nothing here asks anybody anything. What it is given is a document's text, and what comes back is data too: cut, without control signs,
// and read once more by Purser's own screen for orders to software (../../../src/policy/injection.ts), which knows more Dutch than Finnish.
import { visibleText, findInjections } from "../../../src/policy/injection.js";
import { bankChangeLine } from "../../../src/policy/fraudCore.js";
import { minimiseForModel } from "../../../src/lib/modelMinimise.js";
import { fewMarks } from "../../../src/lib/marks.js";

/** `name`: a name or an address, which nobody translates. `row`: words with figures behind them. `says`: a sentence. `line`: any other words. */
export type Kind = "name" | "row" | "says" | "line";
export interface Piece { kind: Kind; /** The words as they stand there. */ words: string; figures: string }
/** What Purser says of a row: it speaks to software, or it asks for another account. For whoever reads it: no hold comes of it. */
export type Warns = "order" | "account";
export interface Row extends Piece { /** In the reader's language; null: there is none, and `why` says why. */ said: string | null; why: "" | "name" | "figures" | "none"; warns: Warns | ""; /** The line with what is to be paid, as Purser read that. */ total?: true }
export interface Unseen { words: string; said: string | null; page: number; /** Beside the page and not on it (./../../../src/ap/pdfHidden.ts, "note"). */ beside: boolean; warns: Warns | "" }

/** The most of one document that is translated: a longer one is cut at a row, and the page says so. */
export const MOST_CHARS = 20_000, MOST_ROWS = 400, MOST_UNSEEN = 12;
const LINE_MOST = 2_000;

/** One line without what cannot be seen, and with accounts, addresses and card numbers cut as wherever a text leaves Purser. */
const tidy = (s: string): string => longNumbers(minimiseForModel(fewMarks(visibleText(s)).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/gu, " ").trim().slice(0, LINE_MOST)));
/** An account without a country in front of it: 12 figures and more in a row, of which the last four stay. */
const longNumbers = (s: string): string => s.replace(/(?<![\d.,…])\d(?:[ -]?\d){11,}(?![\d.,])/g, (n) => `…${n.replace(/\D/g, "").slice(-4)}`);

const letters = (s: string): string[] => s.match(/\p{L}{2,}/gu) ?? [];
/** Whether there is anything in it to translate: a word that is more than a unit or a code. */
const worded = (s: string): boolean => letters(s).some((w) => w.length > 2);
const SIGN = "[€$£¥₺₴₽]|zł|kr|Kč|Ft|lei|лв|EUR|USD|GBP|PLN|SEK|NOK|DKK|CZK|HUF|RON|BGN|CHF|JPY|TRY|UAH";
const FIGURE = new RegExp(`^(?:${SIGN}|%|[-+]|(?=[^\\s]*\\d)[-+(]?(?:${SIGN})?[\\p{L}\\d]{0,6}[-/.]?[\\d…][\\d….,:/'’()\\p{Lu}-]*(?:%|${SIGN})?)$`, "u");
/** The words of a line, and the figures at the end of it. */
function cut(line: string): { words: string; figures: string } {
  const all = line.split(" ");
  let n = all.length;
  while (n > 0 && FIGURE.test(all[n - 1]!)) n--;
  // A currency or a dash alone is no figure.
  while (n < all.length && !/[\d…]/.test(all.slice(n).join(""))) n = all.length;
  return { words: all.slice(0, n).join(" "), figures: all.slice(n).join(" ") };
}
const STREET = /^(?:\p{Lu}|\d)[^:]{1,60}$/u, ends = (s: string): boolean => /[.!?;:·]$/u.test(s);
/** A street with its number, or a town with its postcode. */
const address = (s: string): boolean => STREET.test(s) && s.split(" ").length <= 7 && !/\d[.,]\d{2}(?!\d)|%|[€$£]/u.test(s)
  && (/^(?:\p{Lu}[\p{L}.'-]+ ){1,4}\d{1,4} ?\p{L}?(?:,|$)/u.test(s) || /(?:^|, |\p{L} )(?:\p{Lu}{1,2}-)?(?:\d{4,5}|\d{2}-\d{3}|\d{3} \d{2})(?: ?\p{Lu}{2})? \p{Lu}[\p{L}-]+(?: \d{1,2})?(?:,|$)/u.test(s));
const same = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** `names`: the supplier and the company it is for, which stand as they are. */
export function piecesOf(text: string, names: readonly string[]): { pieces: Piece[]; cut: boolean } {
  const known = names.map(same).filter((n) => n.length > 2), lines: string[] = [];
  let chars = 0, over = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = tidy(raw);
    if (!line) { lines.push(""); continue; }
    if (chars + line.length > MOST_CHARS || lines.length >= MOST_ROWS) { over = true; break; }
    chars += line.length;
    // A sentence that goes on below is one sentence: half of it says something else in another language.
    const last = lines.at(-1);
    if (last && letters(last).length >= 5 && !ends(last) && /^\p{Ll}/u.test(line)) lines[lines.length - 1] = `${last} ${line}`; else lines.push(line);
  }
  const pieces = lines.filter(Boolean).map((line): Piece => {
    const s = same(line);
    if (known.some((n) => s === n || (s.startsWith(n) && s.length <= n.length + 12)) || address(line)) return { kind: "name", words: line, figures: "" };
    // "For: Northwind B.V.": the name stands where the figures stand, and is nobody's to translate.
    const label = /^([^:]{2,40}:) (\S.*)$/u.exec(line);
    if (label && known.includes(same(label[2]!))) return { kind: "row", words: label[1]!, figures: label[2]! };
    const n = letters(line).length, says = n >= 7 || (n >= 4 && /[.!?]$/.test(line));
    if (says && !/(?:\s[\d.,]*\d[.,]\d{2}){2}$/.test(line)) return { kind: "says", words: line, figures: "" };
    const { words, figures } = cut(line);
    return words && figures ? { kind: "row", words, figures } : { kind: "line", words: words || figures, figures: "" };
  });
  return { pieces, cut: over };
}
/** What there is to ask: no name, no figures alone. */
export const toAsk = (p: Piece): boolean => p.kind !== "name" && worded(p.words);

/** The numbers in a text, whatever their signs between: "1 554,62" and "1,554.62" are one, "12.12.2026" and "12/12/2026" too. */
const numbers = (s: string): string => (s.normalize("NFKC").replace(/(?<!\d)(\d{1,3})((?: \d{3})+)(?!\d)/g, (_all, a: string, b: string) => a + b.replace(/ /g, "")).match(/\d(?:[.,:/'’]?\d)*/g) ?? []).map((n) => n.replace(/\D/g, "")).sort().join(" ");

const warned = (...texts: (string | null)[]): Warns | "" => {
  for (const t of texts) if (t && findInjections(t).length) return "order";
  for (const t of texts) if (t && bankChangeLine(t)) return "account";
  return "";
};
/** One answer of the translator's as it may be shown, or why not. */
function taken(words: string, answer: string | undefined): Pick<Row, "said" | "why"> {
  const said = answer === undefined ? "" : tidy(answer);
  if (!said) return { said: null, why: "none" };
  return numbers(said) === numbers(words) ? { said, why: "" } : { said: null, why: "figures" };
}
/** `answers`: by the words that were asked. */
export const rowsWith = (pieces: readonly Piece[], answers: ReadonlyMap<string, string>): Row[] => pieces.map((p): Row => {
  const t: Pick<Row, "said" | "why"> = p.kind === "name" ? { said: null, why: "name" } : toAsk(p) ? taken(p.words, answers.get(p.words)) : { said: null, why: "name" };
  // Screened also where it is not shown: an order that changed a figure on its way is an order.
  return { ...p, ...t, warns: p.kind === "name" ? "" : warned(p.words, answers.get(p.words) ?? null) };
});

/** The last row that ends in the amount Purser read as the invoice's own: it stands large. None that does: none. */
export function withTotal(rows: Row[], total: string): Row[] {
  const cents = numbers(total), at = rows.findLastIndex((r) => r.kind === "row" && !r.warns && numbers(r.figures.split(" ").filter((f) => /\d/.test(f)).at(-1) ?? "") === cents);
  return cents && at >= 0 ? rows.map((r, i) => (i === at ? { ...r, total: true } : r)) : rows;
}

export interface Hidden { page: number; why: string; text: string }
export const hiddenWords = (hidden: readonly Hidden[]): Hidden[] => hidden.slice(0, MOST_UNSEEN).map((h) => ({ ...h, text: tidy(h.text) })).filter((h) => h.text);
export const unseenWith = (hidden: readonly Hidden[], answers: ReadonlyMap<string, string>): Unseen[] => hidden.map((h) => ({ words: h.text, ...taken(h.text, answers.get(h.text)), page: h.page, beside: h.why === "note", warns: warned(h.text, answers.get(h.text) ?? null) })).map(({ words, said, page, beside, warns }) => ({ words, said, page, beside, warns }));

// Whether the reader needs it at all, told without asking anybody: the few words every invoice has, in the two languages Purser speaks.
const PLAIN = {
  nl: /(?<!\p{L})(?:factuur|factuurnummer|factuurdatum|vervaldatum|bedrag|totaal|btw|betalen|betaling|binnen|dagen|aantal|omschrijving|klantnummer|te|het|een|van|voor|onze|uw|op|en|wij)(?!\p{L})/giu,
  en: /(?<!\p{L})(?:invoice|date|due|amount|total|vat|payment|please|within|days|quantity|description|customer|the|of|for|our|your|and|to|we|is)(?!\p{L})/giu,
} as const;
export type Lang = keyof typeof PLAIN;
/** Whether most of it reads as this language already: at least five of its words, and one in every six. */
export function alreadyIn(text: string, lang: Lang): boolean {
  const t = text.slice(0, MOST_CHARS), all = letters(t).length, hits = (l: Lang): number => (t.match(PLAIN[l]) ?? []).length, own = hits(lang);
  return own >= 5 && own * 6 >= all && own >= hits(lang === "nl" ? "en" : "nl");
}
