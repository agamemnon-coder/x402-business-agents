// The accounts a bill, or the mail it came with, names in its words: for the check that it names no other one than it asks to be paid to
// (src/ap/checkerCore.ts), and for the screen that reads its sentences (./paymentTalk.ts), which leaves an account to that check only when the check sees it.
import { accountsAt, asWritten, ibanValid, isAccount, runsIn, type Run } from "../lib/iban.js";
import { plainDigits } from "./numerals.js";

/** Words that call an account old or closed, in the languages suppliers write in. */
export const OLD_ACCOUNT = /\b(OLD|FORMER|PREVIOUS|CLOSED|NO LONGER|DO NOT USE|ALTE[NRS]?|EHEMALIGE[NRS]?|BISHERIGE[NRS]?|GESCHLOSSEN|AUFGEL(Ö|OE)ST|NICHT MEHR|OUDE?|VORIGE|GESLOTEN|OPGEHEVEN|NIET MEER|ANCIEN(NE)?|FERM(É|E)|ANTIGU[OA]|CERRAD[OA]|VECCHIO|CHIUSO)\b/;

/**
 * A text as a bank reads it, whatever the script around it (19 Nov, after eval v5): full-width letters and digits as plain ones (NFKC), the digits of other
 * scripts (Arabic-Indic, Devanagari, Thai) as 0 to 9, invisible format characters (zero-width, direction marks) taken out, so "ＴＲ３３ ０００６ …" or an IBAN
 * split by a zero-width space is still an IBAN. A numero sign is no country: the figures right behind it stand apart from it.
 */
const written = (text: string): string => plainDigits(text.replace(/[\u2116\u00ba](?=\d)/g, "$& ").normalize("NFKC").replace(/\p{Cf}/gu, "")), asRead = (text: string): string => written(text).toUpperCase();

/** Its country and check figures in one piece, then one space between its groups or none, and no letter or figure right beside it: so they were first found, by length and check number alone, and that still counts. */
const asFirst = (line: string, r: Run): boolean => /^[A-Z]{2}\d\d(?: ?[A-Z\d])+$/.test(line.slice(r.start, r.end)) && !/\w/.test(line[r.start - 1] ?? "") && !/[A-Z\d]/.test(line[r.end] ?? "");
/**
 * A VAT number as it is written (its figures in one piece, or with dots or single blanks), and behind it a stroke, a dash or a column with a telephone number
 * or a postcode: together they can have an account's length, and one in a hundred its check number. A Belgian one begins with 0 or 1 and has a check number of
 * its own, so it needs no word; any other is called that right before it, and not an account.
 */
const BELGIAN = /^BE ?([01]\d{3})[. ]?(\d{3})[. ]?(\d)(\d\d)(?!\d)/;
const CALLED_VAT = /\b(?:BTW|VAT|TVA|UST|MWST|IVA|MOMS|CVR|ALV)(?!\D*(?:KONT|CONT|COMPT|ACC|REK|IBAN))\D{0,20}$/, AS_VAT = /^[A-Z]{2} ?\d(?:[. ]?\d){7,11}(?! ?[.\dA-Z])/;
const isVat = (line: string, r: Run): boolean => {
  const as = line.slice(r.start, r.end), be = BELGIAN.exec(as);
  return as.startsWith("BE") ? !!be && Number(be[1]! + be[2]! + be[3]!) % 97 + Number(be[4]) === 97 : AS_VAT.test(as) && CALLED_VAT.test(line.slice(Math.max(0, r.start - 32), r.start));
};

/** The accounts one line names, each with its place in the line as it is read. `below`: the next line, where the sentence may go on. */
function onLine(line: string, below: string, oldOnesToo: boolean): Run[] {
  const found = runsIn(line).filter((r) => (isAccount(r) && asWritten(line, r) && !isVat(line, r)) || (ibanValid(r.flat) && asFirst(line, r)));
  if (oldOnesToo || !found.length) return found;
  // An account its own sentence calls old, closed or not to be used ("Old bank details (DE12 …) are closed; please do not use them") is left out.
  const two = `${line} ${below}`, stops = [-1, ...[...two.matchAll(/[.;]/g)].map((m) => m.index), two.length];
  let from = 0, was = "", old = false;
  return found.filter((r) => {
    while (stops[from + 1]! < r.start) from++;
    let to = from;
    while (stops[to]! < r.end) to++;
    if (was !== `${from} ${to}`) { was = `${from} ${to}`; old = OLD_ACCOUNT.test(two.slice(stops[from]! + 1, stops[to])); }
    return !old;
  });
}

/**
 * The valid IBANs written anywhere in a text, without what stands between their groups (19 Nov, eval v3: an account named in a footer): in groups with a space or
 * none, and in every other form the one scanner reads (src/lib/iban.ts), also two on a line and one behind a VAT number. One its own sentence calls old is left
 * out, unless the caller asks for those too (a mail's words, src/ap/mailWords.ts).
 */
export function ibansIn(text: string, oldOnesToo = false): string[] {
  const lines = asRead(text).split("\n");
  return [...new Set(lines.flatMap((line, i) => onLine(line, lines[i + 1] ?? "", oldOnesToo)).map((r) => r.flat))];
}

/** In capitals, what could be an account of any country: two letters, two figures and six more; and a number of eight figures or more. */
const LIKE_ONE = /[A-Z]{2}(?:\W{0,3}\d){2}(?:\W{0,3}[A-Z\d]){6}|(?:\d\W?){8}/g;
/**
 * Whether a line names accounts, and nothing that looks like one is anything else than an account the check above returns: then the check compares every one of
 * them with the account to pay. `below`: the next line of the text.
 */
export function namesOnlyAccounts(line: string, below = ""): boolean {
  // As it is written: in capitals throughout, every word would look like a part of an account.
  const as = written(line), text = as.toUpperCase(), named = new Set(onLine(text, asRead(below).split("\n")[0]!, false).map((r) => r.flat));
  if (!named.size || as.length !== text.length || as.includes("\n")) return false;
  const at = accountsAt(text).filter((r) => named.has(r.flat)), inside = (i: number): Run | undefined => at.find((r) => i >= r.start && i < r.end);
  LIKE_ONE.lastIndex = 0;
  for (let m = LIKE_ONE.exec(as); m; m = LIKE_ONE.exec(as)) { const r = inside(m.index); if (!r) return false; LIKE_ONE.lastIndex = r.end; }
  return runsIn(text).every((r) => inside(r.start) || !/(\D*\d){6}/.test(r.flat));
}
