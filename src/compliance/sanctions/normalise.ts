// Names as the sanctions screening compares them (src/compliance/sanctions/match.ts). Pure, no imports: the same code
// normalises the official list when it is ingested (scripts/sanctions-update.ts) and a payee or a pilot customer's name
// when it is screened, so both sides are read the same way.
//
//   case          lower case
//   diacritics    stripped (NFKD, combining marks out): "Société Générale" and "Societe Generale" are one name
//   letters       the Latin letters NFKD does not split are spelled out (ß ss, æ ae, ø o, ł l, đ d, þ th, œ oe, ı i,
//                 ŋ n, ə a)
//   Cyrillic      transliterated (Russian, Ukrainian and Belarusian letters, BGN/PCGN style): "Роснефть" reads
//                 "rosneft"; a name in another script (Arabic, Chinese, Greek), even in part, has no Latin form here: a
//                 listed one is left out, as the official lists give their Latin spellings beside it, and a payee's
//                 is never clear (unreadableName): a person decides
//   punctuation   dots and apostrophes out ("B.V." is "bv", "Ra'ad" is "raad"); every other mark a space
//   legal forms   a token that is only a legal form (bv, gmbh, ltd, llc, sa, ooo, ...) is dropped, so "Acme B.V." and
//                 "Acme Ltd" are both "acme"; a name that is nothing but legal forms keeps them

const CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "",
  ы: "y", ь: "", э: "e", ю: "yu", я: "ya", і: "i", ї: "yi", є: "ye", ґ: "g", ў: "u",
};

const LATIN: Record<string, string> = { ß: "ss", æ: "ae", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", œ: "oe", ı: "i", ħ: "h", ŧ: "t", ŀ: "l", ŋ: "n", ə: "a" };
/** Dots and the marks written as an apostrophe: out, without splitting the word. */
const APOSTROPHES = /[.'’`´ʹʻʼʾʿ]/g;

/** Tokens that are only a legal form, in the normalised spelling (dots out): dropped from a name unless it has nothing else. */
export const LEGAL_FORMS: ReadonlySet<string> = new Set([
  // Dutch, Belgian, German, Austrian, Swiss
  "bv", "nv", "vof", "cv", "bvba", "sprl", "gmbh", "ag", "kg", "ug", "ohg", "ev", "eg", "mbh", "co", "kgaa",
  // English-speaking
  "ltd", "limited", "llc", "llp", "lp", "plc", "inc", "incorporated", "corp", "corporation", "company", "pte", "pty", "pvt",
  // French, Spanish, Italian, Portuguese
  "sa", "sas", "sasu", "sarl", "eurl", "srl", "spa", "sl", "slu", "sapa", "lda", "ltda", "sca", "scs",
  // Nordic, Central and Eastern Europe
  "ab", "oy", "oyj", "as", "asa", "aps", "sro", "kft", "zrt", "nyrt", "doo", "dd", "ad", "ead", "eood", "sp", "zoo",
  // Russian, Ukrainian, Belarusian (transliterated)
  "ooo", "oao", "zao", "pao", "ao", "tov", "pat", "prat", "odo", "zat",
  "jsc", "ojsc", "cjsc", "pjsc",
  // Gulf free zones, South-East Asia
  "fze", "fzco", "fzc", "fzllc", "fzllc", "bhd", "sdn", "tbk", "pt",
]);

/** A name's letters in lower-case Latin: diacritics out, the other letters spelled out, Cyrillic transliterated. */
export function latin(name: string): string {
  const lower = name.normalize("NFKC").toLowerCase();
  let out = "";
  for (const ch of lower) out += CYRILLIC[ch] ?? LATIN[ch] ?? ch;
  // NFKD splits a letter from its accents; the combining marks (U+0300 to U+036F) go.
  return out.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}

/**
 * The tokens of a name as screening compares them: Latin letters and digits only, legal forms dropped (unless the name
 * is nothing else). Tokens with any other letter (another script) are left out; an empty list means no Latin name.
 */
export function nameTokens(name: string): string[] {
  const words = latin(name).replace(APOSTROPHES, "").replace(/&/g, " and ").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  // A name partly in another script is not screened by its Latin rest alone ("βιομηχανικό συγκρότημα Amin" is not
  // "Amin"): the official lists give each such name's Latin spelling as its own alias.
  if (words.some((w) => !/^[a-z0-9]+$/.test(w))) return [];
  const kept = words.filter((w) => !LEGAL_FORMS.has(w));
  return kept.length ? kept : words;
}

/** Cyrillic letters this file reads whose capital or small form has the shape of a Latin letter. */
const LOOKS_LATIN = /^[авеёгкмнорстухьії]+$/;
/** The marks an ordinary company or person's name is written with. Anything else may stand for a letter, or for nothing. */
const ORDINARY = /[\p{L}\p{M}\p{N} \u00a0&+'‘’`´ʹʻʼʾʿ.,:;\-‐‑–—/()"“”„«»]/u;

/**
 * Why screening cannot read this name in full, in words, or null (an outside reading, 24 Dec 2026): what it cannot read
 * it cannot compare, so such a name is never clear (./screen.ts). Three ways a name reads as another than the eye sees:
 *   - a character that is no letter, digit or ordinary mark, seen or unseen, splits a word in two;
 *   - Latin and Cyrillic in one name: a word in Cyrillic look-alikes beside Latin words is transliterated ("СОСО Trading"
 *     as "soso trading"). Any such mix is held, not only look-alikes: it is rare, and a person tells it apart at a glance;
 *   - a name whose every word, legal forms aside, is look-alikes only: it may be either script. One word with a letter
 *     only Cyrillic has shows the script, and the name reads as Cyrillic.
 */
export function unreadableName(name: string): string | null {
  const odd = [...name].find((ch) => !ORDINARY.test(ch));
  if (odd && /[\p{C}\p{Z}\u2800]/u.test(odd)) return `it has an invisible or unknown character in it (${codePoint(odd)})`;
  // Said by its code point only: these words go into records and screens.
  if (odd) return `it has a sign in it that is no letter, digit or ordinary mark (${codePoint(odd)})`;
  if (/\p{Script=Latin}/u.test(name) && /\p{Script=Cyrillic}/u.test(name)) return "it mixes Latin and Cyrillic letters, which can look alike";
  const read = latin(name).replace(APOSTROPHES, "");
  if (/(?![a-z0-9])[\p{L}\p{M}\p{N}]/u.test(read)) return "it has letters the check cannot read";
  if (!/[a-z0-9]/.test(read)) return "it has no letters to compare";
  const words = name.normalize("NFKC").toLowerCase().replace(APOSTROPHES, "").split(/[^\p{L}]+/u).filter(Boolean);
  const own = words.filter((w) => !LEGAL_FORMS.has(latin(w)));
  return (own.length ? own : words).some((w) => !LOOKS_LATIN.test(w)) || !words.length ? null : "every letter in it is a Cyrillic one that looks like a Latin one";
}

const codePoint = (ch: string): string => `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;

/** A name in one comparable string: its tokens, in order, one space apart. */
export function normaliseName(name: string): string {
  return nameTokens(name).join(" ");
}

/** The name's tokens sorted: two names with the same words in another order ("Hussein Saddam") are the same name. */
export function sortedKey(tokens: readonly string[]): string {
  return [...tokens].sort().join(" ");
}
