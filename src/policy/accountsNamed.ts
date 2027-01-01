// The accounts a bill, or the mail it came with, names in its words: for the check that it names no other one than it asks to be paid to
// (src/ap/checkerCore.ts), and for the screen that reads its sentences (./paymentTalk.ts), which leaves an account to that check only when the check sees it.
import { accountsAt, asWritten, ibanValid, isAccount, PAID_INTO, runsIn, type Run } from "../lib/iban.js";
import { plainDigits } from "./numerals.js";
import { vatNumberAt } from "./vatNumber.js";

/** Words that call an account old or closed, in the languages suppliers write in. */
export const OLD_ACCOUNT = /\b(OLD|FORMER|PREVIOUS|CLOSED|NO LONGER|DO NOT USE|ALTE[NRS]?|EHEMALIGE[NRS]?|BISHERIGE[NRS]?|GESCHLOSSEN|AUFGEL(Ö|OE)ST|NICHT MEHR|OUDE?|VORIGE|GESLOTEN|OPGEHEVEN|NIET MEER|ANCIEN(NE)?|FERM(É|E)|ANTIGU[OA]|CERRAD[OA]|VECCHIO|CHIUSO)\b/;

/**
 * A text as a bank reads it, whatever the script around it (19 Nov, after eval v5): full-width letters and digits as plain ones (NFKC), the digits of other
 * scripts (Arabic-Indic, Devanagari, Thai) as 0 to 9, invisible format characters (zero-width, direction marks) taken out, so "ＴＲ３３ ０００６ …" or an IBAN
 * split by a zero-width space is still an IBAN. A numero sign is no country: the figures right behind it stand apart from it.
 */
const written = (text: string): string => plainDigits(text.replace(/[\u2116\u00ba](?=\d)/g, "$& ").normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\u00df/g, "ss"));
/** In capitals. The two are of one length, but for a few letters that have no capital of their own: then those capitals stand for both. */
const capitals = (as: string): [line: string, as: string] => { const line = as.toUpperCase(); return [line, line.length === as.length ? as : line]; };

/** Its country and check figures in one piece, then one space between its groups or none, and no letter or figure right beside it: so they were first found, by length and check number alone, and that still counts. */
const asFirst = (line: string, r: Run): boolean => /^[A-Z]{2}\d\d(?: ?[A-Z\d])+$/.test(line.slice(r.start, r.end)) && !/\w/.test(line[r.start - 1] ?? "") && !/[A-Z\d]/.test(line[r.end] ?? "");
/** What calls a number a VAT number, in the languages suppliers write in; and that right before it: between the two only "no.", "number", "ID" and the like. */
const VAT = "(?<!\\p{L})(?:BTW|VAT|TVA|UST|UMSATZSTEUER|MWST|MEHRWERTSTEUER|IVA|MOMS|MVA|CVR|ALV|UID|DI\u010c|DPH|PVM|KMKR|NIP|NIPC|\u00c1FA|DDV|PDV)";
const CALLED_VAT = new RegExp(`${VAT}(?:[\\s.:#()/\u00b0-]|NR|NO?(?!\\p{L})|NUM(?:MER|BER|\u00c9RO|ERO|ER)?|N\u00daMERO|ID|(?:IDENT|REG|INTRA)\\p{L}*(?!\\p{L})|DE|DU|K\u00d3D|KODAS)*$`, "u");
const SAYS = new RegExp(`(${PAID_INTO})|${VAT}`, "giu");
/**
 * For the accounts of a line, in their order: whether one is a VAT number, and behind it a telephone number or a postcode: together they can have an account's
 * length, and one in a hundred its check number. It is called a VAT number right before it (./vatNumber.ts). Without that word it is held, about one in a hundred
 * of such lines: a person looks, and an account whose first figures are a VAT number's too is not missed. Only a Belgian one, as the Belgians print it, needs no
 * word, unless the last word before it, here or on the line above, is for a bank or a payment and not for VAT.
 */
function vatNumbers(line: string, above: string): (r: Run) => boolean {
  let says: RegExpExecArray[] | undefined, n = 0;
  return (r) => {
    const as = line.slice(r.start, r.start + 24);
    if (!vatNumberAt(as)) return false;
    if (CALLED_VAT.test(line.slice(Math.max(0, r.start - 60), r.start))) return true;
    if (!/^BE ?[01]\d{3}[. ]?\d{3}[. ]?\d{3}/.test(as)) return false;
    says ??= [...`${above}\n${line}`.matchAll(SAYS)];
    while (n < says.length && says[n]!.index <= above.length + r.start) n++;
    return !says[n - 1]?.[1];
  };
}

/** The accounts one line names, each with its place in the line as it is read. `as`: the line in its own letters; `above`: the line before. `below`: the next line, where the sentence may go on. */
function onLine(line: string, as: string, above: string, below: string, oldOnesToo: boolean): Run[] {
  const isVat = vatNumbers(line, above), found = runsIn(line).filter((r) => (isAccount(r) && asWritten(as, r, above) && !isVat(r)) || (ibanValid(r.flat) && asFirst(line, r)));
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
  const lines = written(text).split("\n").map(capitals);
  return [...new Set(lines.flatMap(([line, as], i) => onLine(line, as, lines[i - 1]?.[0] ?? "", lines[i + 1]?.[0] ?? "", oldOnesToo)).map((r) => r.flat))];
}

/** In capitals, what could be an account of any country: two letters, two figures and six more; and a number of eight figures or more. */
const LIKE_ONE = /[A-Z]{2}(?:\W{0,3}\d){2}(?:\W{0,3}[A-Z\d]){6}|(?:\d\W?){8}/g;
/**
 * Whether a line names accounts, and nothing that looks like one is anything else than an account the check above returns: then the check compares every one of
 * them with the account to pay. `below`: the next line of the text.
 */
export function namesOnlyAccounts(line: string, below = ""): boolean {
  // As it is written: in capitals throughout, every word would look like a part of an account.
  const as = written(line), text = as.toUpperCase(), named = new Set(onLine(text, as, "", written(below).toUpperCase().split("\n")[0]!, false).map((r) => r.flat));
  if (!named.size || as.length !== text.length || as.includes("\n")) return false;
  const at = accountsAt(text).filter((r) => named.has(r.flat)), inside = (i: number): Run | undefined => at.find((r) => i >= r.start && i < r.end);
  LIKE_ONE.lastIndex = 0;
  for (let m = LIKE_ONE.exec(as); m; m = LIKE_ONE.exec(as)) { const r = inside(m.index); if (!r) return false; LIKE_ONE.lastIndex = r.end; }
  return runsIn(text).every((r) => inside(r.start) || !/(\D*\d){6}/.test(r.flat));
}
