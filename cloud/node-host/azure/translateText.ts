// The words of an invoice in rows, ready to be read beside themselves in another language (./translate.ts; the page: ./translateView.ts).
//
// A row is its words and its figures. The figures belong to no language: they are never sent as something to translate, they stand on the
// page once, between the two languages, and they are the document's own. A figure inside a sentence goes along with it, and comes back or
// the sentence is not shown: an amount, a date or a number of days is never the translator's.
//
// Nothing here asks anybody anything. What it is given is a document's text, and what comes back is data too: cut, without control signs,
// and read once more by Purser's own screen for orders to software (../../../src/policy/injection.ts), which knows more Dutch than Finnish.
import { findInjections } from "../../../src/policy/injection.js";
import { bankChangeLine } from "../../../src/policy/fraudCore.js";
import { LINE_MAX } from "../../../src/ap/textBounds.js";
import { accountsMasked } from "../../../src/lib/personalData.js";
import { dashes, masked, plain } from "./translateMask.js";

/** `name`: a name or an address, which nobody translates. `row`: words with figures behind them. `says`: a sentence. `line`: any other words. */
export type Kind = "name" | "row" | "says" | "line";
/** What Purser says of a row: it speaks to software, or it asks for another account. For whoever reads it: no hold comes of it. */
export type Warns = "order" | "account";
/** `warns`: what the document's own words are, looked at before anything was taken out of them. */
export interface Piece { kind: Kind; /** The words as they stand there. */ words: string; figures: string; warns: Warns | "" }
export interface Row extends Piece { /** In the reader's language; null: there is none, and `why` says why. */ said: string | null; why: "" | "name" | "figures" | "none"; /** The translation has a number written as a word, which nobody compared. */ spelled?: true; /** The line with what is to be paid, as Purser read that. */ total?: true }
export interface Unseen { words: string; said: string | null; page: number; /** Beside the page and not on it (./../../../src/ap/pdfHidden.ts, "note"). */ beside: boolean; /** Only the beginning of it was read (pdfHidden.ts). */ part: boolean; warns: Warns | "" }

/** The most of one document that is translated: a longer one is cut at a row, and the page says so. A line as long as the checks read is never cut. */
export const MOST_CHARS = 20_000, MOST_ROWS = 400;
/** The hidden words of one document: as many as are ever read of its pages (../../../src/ap/pdfHidden.ts HIDDEN_MAX_RUNS), and those beside them. More: the page says so. */
export const MOST_UNSEEN = 60;
/** Lines are joined to one sentence up to here, and a translation longer than this is not one. */
const JOIN_MOST = 2_000, ANSWER_MOST = 3 * LINE_MAX;

/** Purser's own screens, over the words with their accounts in them: "pay to NL91…" is an order, "pay to …4300" would pass. */
export function warned(...texts: (string | null | undefined)[]): Warns | "" {
  // With every dash the same, in the signs a program would read, and with each account in one piece: the screens know "NL91ABNA…", not "NL91-ABNA-…".
  const all = [...new Set(texts.flatMap((t) => { if (!t) return []; const flat = dashes(t); return [flat, flat.normalize("NFKC"), withAccount(accountsMasked(flat))]; }))];
  if (all.some((t) => findInjections(t).length)) return "order";
  if (all.some((t) => bankChangeLine(t))) return "account";
  return "";
}
/** For the screens alone: an answer has the last four of an account, and an account that is nobody's stands there in its place. */
function withAccount(s: string | undefined): string { return (s ?? "").replace(/…[0-9A-Za-z]{4}(?![0-9A-Za-z])/g, "NL91ABNA0417164300"); }

const letters = (s: string): string[] => s.match(/\p{L}{2,}/gu) ?? [];
/** Whether there is anything in it to translate: a word that is more than a unit or a code. */
const worded = (s: string): boolean => letters(s).some((w) => w.length > 2);
const SIGN = "[€$£¥₺₴₽]|zł|kr|Kč|Ft|lei|лв|EUR|USD|GBP|PLN|SEK|NOK|DKK|CZK|HUF|RON|BGN|CHF|JPY|TRY|UAH";
const FIGURE = new RegExp(`^(?:${SIGN}|%|[-+]|(?=[^\\s]*\\d)[-+(]?(?:${SIGN})?[\\p{L}\\d]{0,6}[-/.]?[\\d…][\\d….,:/'’()\\p{Lu}\\p{No}\\p{Pd}]*(?:%|${SIGN})?)$`, "u");
/** The words of a line, and the figures at the end of it. */
function cut(line: string): { words: string; figures: string } {
  const all = line.split(" ");
  let n = all.length;
  while (n > 0 && FIGURE.test(all[n - 1]!)) n--;
  // A currency or a dash alone is no figure.
  while (n < all.length && !/[\d…]/.test(all.slice(n).join(""))) n = all.length;
  return { words: all.slice(0, n).join(" "), figures: all.slice(n).join(" ") };
}
const ends = (s: string): boolean => /[.!?;:·]$/u.test(s);
const STREET = String.raw`(?:\p{Lu}[\p{L}.'’-]+|\d{1,3}\.?|de|la|du|des|van|der|den|het|von|zur|am|an|di|del)(?: (?:\p{Lu}[\p{L}.'’-]+|de|la|du|des|van|der|den|het|von|zur|am|an|di|del)){0,4} \d{1,4} ?\p{L}?`, TOWN = String.raw`(?:\p{Lu}{1,2}-)?(?:\d{4,5}|\d{2}-\d{3}|\d{3} \d{2})(?: ?\p{Lu}{2})? \p{Lu}[\p{L}-]+(?: \d{1,2})?`;
const ADDRESS = new RegExp(`^(?:${STREET}|(?:${STREET}, )?${TOWN})(?:, \\p{Lu}[\\p{L} ]{2,20})?$`, "u");
/** A street with its number, a town with its postcode, or both and nothing else: words before a postcode that are no street are words. */
const address = (s: string): boolean => s.length <= 80 && ADDRESS.test(s);
const same = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const FORMS = new Set(["bv", "nv", "vof", "oy", "oyj", "ab", "as", "asa", "aps", "gmbh", "ag", "kg", "ug", "se", "sa", "sas", "sarl", "srl", "spa", "spzoo", "sro", "kft", "zrt", "ae", "αε", "επε", "εε", "οε", "ltd", "limited", "llc", "llp", "inc", "plc", "group"]);

/** `names`: the supplier and the company it is for, which stand as they are. */
export function piecesOf(text: string, names: readonly string[]): { pieces: Piece[]; cut: boolean } {
  const known = names.map(same).filter((n) => n.length > 2), lines: string[] = [];
  let chars = 0, over = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = plain(raw);
    if (!line) { lines.push(""); continue; }
    if (line.length > LINE_MAX || chars + line.length > MOST_CHARS || lines.length >= MOST_ROWS) { over = true; break; }
    chars += line.length;
    // A sentence that goes on below is one sentence: half of it says something else in another language.
    const last = lines.at(-1);
    if (last && letters(last).length >= 5 && !ends(last) && /^\p{Ll}/u.test(line) && last.length + line.length < JOIN_MOST) lines[lines.length - 1] = `${last} ${line}`; else lines.push(line);
  }
  const pieces = lines.filter(Boolean).map((whole): Piece => {
    // Looked at first, and whole: what warns is no name, no address and no figure.
    const warns = warned(whole), line = masked(whole), s = same(line);
    if (warns) return { kind: "says", words: line, figures: "", warns };
    if (known.some((n) => s === n || (s.startsWith(n) && FORMS.has(s.slice(n.length)))) || address(line)) return { kind: "name", words: line, figures: "", warns };
    // "For: Northwind B.V.": the name stands where the figures stand, and is nobody's to translate.
    const label = /^([^:]{2,40}:) (\S.*)$/u.exec(line);
    if (label && known.includes(same(label[2]!))) return { kind: "row", words: label[1]!, figures: label[2]!, warns };
    const n = letters(line).length, says = n >= 7 || (n >= 4 && /[.!?]$/.test(line));
    if (says && !/(?:\s[\d.,]*\d[.,]\d{2}){2}$/.test(line)) return { kind: "says", words: line, figures: "", warns };
    const { words, figures } = cut(line);
    return words && figures ? { kind: "row", words, figures, warns } : { kind: "line", words: words || figures, figures: "", warns };
  });
  return { pieces, cut: over };
}
/** What there is to ask: no name, no figures alone. */
export const toAsk = (p: Piece): boolean => p.kind !== "name" && worded(p.words);

// --- The figures in a text, by what they are worth ---

/** What a figure is of, by its sign or its word: those words whole, for "levering" is no lev and "Frankrijk" no franc. A word that is not here is no unit. */
const UNITS: readonly [string, string][] = [
  ["%", String.raw`%|per ?cent|procent(?:en|u|om|ach|y)?|prosent(?:ti|tia|in|tiin)|prozent|pour cent|por ciento|per cento|τοις εκατό`], ["EUR", String.raw`€|eur|euro(?:a|n|ja|s|t)?|ευρώ|ευρω`], ["PLN", String.raw`zł|pln|zlot(?:y|ys|ies)|złot(?:y|e|ych|ego)`],
  ["USD", String.raw`\$|usd|dollar(?:s|i|ia|in)?|dolar(?:y|a|ów)?|δολάρια`], ["GBP", String.raw`£|gbp|pond|pounds?|puntaa?`], ["KR", String.raw`kr\.?|kron(?:e|en|er|or|a|ur)|kruunua?`], ["CZK", String.raw`kč|czk|korun[ay]?`],
  ["HUF", String.raw`huf|ft|forint(?:s|ów|ia)?`], ["RON", String.raw`lei|leu`], ["BGN", String.raw`лв\.?|bgn|leva?`], ["CHF", String.raw`chf|frank(?:en)?|francs?`], ["JPY", String.raw`¥|yen`], ["TRY", String.raw`₺|lira`], ["UAH", String.raw`₴`],
];
const unitAt = (at: "before" | "after"): [string, RegExp][] => UNITS.map(([u, w]) => [u, at === "after" ? new RegExp(`^ ?(?:${w})(?!\\p{L})`, "iu") : new RegExp(`(?<!\\p{L})(?:${w}) ?$`, "iu")]);
const AFTER = unitAt("after"), BEFORE = unitAt("before");
/** The code of a currency says more than its sign: 500 NOK is not 500 SEK, and a Canadian dollar no Australian one. */
const CODES = new Set(Intl.supportedValuesOf("currency"));
const CODE_AFTER = /^ ?(?:[€$£¥] ?)?(\p{Lu}{3}|\p{Lu}{1,2}\$)(?!\p{L})/u, CODE_BEFORE = /(?<!\p{L})(\p{Lu}{3}|\p{Lu}{1,2}\$) ?(?:[€$£¥] ?)?$/u;
const code = (m: RegExpExecArray | null): [string, string] | undefined => (m && (m[1]!.endsWith("$") || CODES.has(m[1]!)) ? [m[1] === "US$" ? "USD" : m[1]!, m[0]] : undefined);
const NUMBER = /…[0-9A-Za-z]{4}(?![0-9A-Za-z])|(?:(?<=^|[\s(:])-)?(?:\d{1,3}(?:[ '’]\d{3})+(?:[.,]\d+)?(?!\d)|\d+(?:[.,:/'’-]\d+)*)\p{No}*|\p{No}+/gu;
/** Two numbers or two days with a dash between them are those two: "10-14 dagen" comes back as "10 tot 14 dagen" too. */
const ENDS = String.raw`(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{1,3})`, RANGE = new RegExp(String.raw`(?<![\d.,:/'’-])${ENDS}-${ENDS}(?!\d|[.,:/'’-]\d|\p{No})`, "gu");
const HALVES: Record<string, string> = { "¼": "25", "½": "50", "¾": "75" };
/**
 * What a number is worth. One that can be read two ways ("1.853") is what it says in `to`, the language of the answer, whose sign for thousands and for decimals
 * is known; on the paper nobody knows, so there it keeps its own form. A date is its day, month and year in that order.
 */
function worth(form: string, to?: Lang): string {
  const minus = form.startsWith("-") ? "-" : "", n = form.replace(/^-/, "").replace(/[ '’]/g, "");
  const half = /^(\d*)([¼½¾])$/.exec(n);
  if (half) return `${minus}${half[1] ? String(BigInt(half[1])) : "0"}.${HALVES[half[2]!]}`;
  if (/^\d+$/.test(n)) return minus + (/^0\d/.test(n) ? n : String(BigInt(n)));
  if (/^\d{1,2}[./-]\d{1,2}[./-](?:\d{4}|\d{2})$/.test(n)) return minus + n.split(/[./-]/).map((x) => x.padStart(2, "0")).join("-");
  // Groups of three with one sign, and one or two decimals behind another; or those alone.
  const m = /^(\d{1,3}(?:([.,])\d{3})+)(?:(?!\2)[.,](\d{1,2}))?$/.exec(n) ?? /^(\d+)()[.,](\d{1,2})$/.exec(n);
  if (m?.[2] && m[3] === undefined && n.split(m[2]).length === 2) return to ? (m[2] === (to === "nl" ? "." : ",") ? minus + n.replace(/\D/g, "") : `${minus}${n.split(m[2]).join(".")} exactly`) : `${minus}${n} ?`;
  if (!m) return minus + n;
  const cents = (m[3] ?? "").padEnd(2, "0");
  return `${minus}${String(BigInt(m[1]!.replace(/\D/g, "")))}${/^0*$/.test(cents) ? "" : `.${cents}`}`;
}
interface Figure { form: string; worth: string; unit: string }
/** In the order they stand in, each with the per cent or the currency beside it. */
function figuresIn(s: string, to?: Lang): Figure[] {
  // "m²" is "m2"; behind a figure a raised one stays what it is, a note or a power.
  const t = dashes(plain(s)).replace(RANGE, "$1 | $2").replace(/(?<=\p{L})[²³₂₃]/gu, (x) => x.normalize("NFKC"));
  // What a sign belongs to is settled once: in "1.554,62 euro 12.12.2026" the euro is the amount's, and not the day's.
  let used = 0;
  return [...t.matchAll(NUMBER)].map((m) => {
    const end = m.index + m[0].length, rest = t.slice(end), had = t.slice(used, m.index);
    const after = code(CODE_AFTER.exec(rest)) ?? AFTER.map(([u, x]): [string, string] => [u, x.exec(rest)?.[0] ?? ""]).find(([, x]) => x), before = after ? undefined : code(CODE_BEFORE.exec(had))?.[0] ?? BEFORE.find(([, x]) => x.test(had))?.[0];
    used = end + (after?.[1].length ?? 0);
    return { form: m[0], worth: m[0].startsWith("…") ? m[0] : worth(m[0], to), unit: after?.[0] ?? before ?? "" };
  });
}
/**
 * Whether an answer has exactly the figures that were asked: the same values, in the same order, of the same thing. Two figures of which one alone is
 * read as something ("5 prosenttiyksikköä", "5 %") are not the same: rather no translation than another amount.
 */
const sameFigures = (paper: string, answer: string, to?: Lang): boolean => { const x = figuresIn(paper), y = figuresIn(answer, to); return x.length === y.length && x.every((f, i) => (f.worth === y[i]!.worth || f.form === y[i]!.form) && f.unit === y[i]!.unit); };

/** A number as a word, in the two languages it can come back in. "Een" and "one" are more often no number. */
const SPELLED = String.raw`(?:twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf|twaalf|dertien|veertien|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|\p{L}*(?:tien|twintig|dertig|veertig|vijftig|zestig|zeventig|tachtig|negentig|honderd|duizend|miljoen|miljard|teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion))`;
const IN_WORDS = new RegExp(`(?<!\\p{L})${SPELLED}(?!\\p{L})`, "iu"), MONEY_IN_WORDS = new RegExp(`(?<!\\p{L})(?:${SPELLED}|een|één|one)(?: \\p{L}+)? (?:${UNITS.map(([, w]) => w).join("|")})(?!\\p{L})`, "iu");

/** One answer of the translator's as it may be shown, or why not. */
function taken(words: string, answer: string | undefined, to?: Lang): Pick<Row, "said" | "why" | "spelled"> {
  const said = answer === undefined || answer.length > ANSWER_MOST ? "" : masked(plain(answer));
  if (!said) return { said: null, why: "none" };
  // An amount or a per cent in words is a figure nobody can compare: where the paper has none in figures there, it is not taken over.
  if (!sameFigures(words, said, to) || MONEY_IN_WORDS.test(said)) return { said: null, why: "figures" };
  return { said, why: "", ...(IN_WORDS.test(said) ? { spelled: true as const } : {}) };
}
/** `answers`: by the words that were asked; `to`: the language they are in. */
export const rowsWith = (pieces: readonly Piece[], answers: ReadonlyMap<string, string>, to?: Lang): Row[] => pieces.map((p): Row => {
  const t: Pick<Row, "said" | "why" | "spelled"> = toAsk(p) ? taken(p.words, answers.get(p.words), to) : { said: null, why: "name" };
  // Screened also where it is not shown: an order that changed a figure on its way is an order.
  return { ...p, ...t, warns: p.warns || (p.kind === "name" ? "" : warned(withAccount(answers.get(p.words)))) };
});

/** The last row that ends in the amount Purser read as the invoice's own: it stands large. None that does: none. */
export function withTotal(rows: Row[], total: string): Row[] {
  const sum = figuresIn(total), at = sum.length === 1 ? rows.findLastIndex((r) => r.kind === "row" && !r.warns && figuresIn(r.figures).at(-1)?.worth === sum[0]!.worth) : -1;
  return at >= 0 ? rows.map((r, i) => (i === at ? { ...r, total: true } : r)) : rows;
}

export interface Hidden { page: number; why: string; text: string; part?: boolean }
export interface HiddenPiece { page: number; beside: boolean; part: boolean; text: string; warns: Warns | "" }
/** The words the paper does not show, each once, those that warn first; `more`: there were more than are looked at. */
export function hiddenWords(hidden: readonly Hidden[]): { all: HiddenPiece[]; more: boolean } {
  const seen = new Set<string>(), all = hidden.flatMap((h): HiddenPiece[] => { const whole = plain(h.text).slice(0, LINE_MAX), text = masked(whole); if (!text || seen.has(text)) return []; seen.add(text); return [{ page: h.page, beside: h.why === "note", part: h.part === true, text, warns: warned(whole) }]; });
  return { all: warningsFirst(all).slice(0, MOST_UNSEEN), more: all.length > MOST_UNSEEN };
}
const warningsFirst = <T extends { warns: Warns | "" }>(all: readonly T[]): T[] => [...all.filter((h) => h.warns), ...all.filter((h) => !h.warns)];
export const unseenWith = (hidden: readonly HiddenPiece[], answers: ReadonlyMap<string, string>, to?: Lang): Unseen[] => warningsFirst(hidden.map((h): Unseen => ({ words: h.text, said: taken(h.text, answers.get(h.text), to).said, page: h.page, beside: h.beside, part: h.part, warns: h.warns || warned(withAccount(answers.get(h.text))) })));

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
