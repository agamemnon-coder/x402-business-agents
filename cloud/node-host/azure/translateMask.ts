// What of an invoice's line never leaves and never stands on the sheet: an account but for its last four, an address, a card (./translateText.ts asks this first).
// And what it leaves alone: every other figure, in the very signs of the paper. Both halves are held by one table (test/azure-translate.test.ts, LINES).
import { visibleText } from "../../../src/policy/injection.js";
import { namesAccount } from "../../../src/policy/multilingual.js";
import { plainNumerals } from "../../../src/policy/numerals.js";
import { minimiseForModel } from "../../../src/lib/modelMinimise.js";
import { fewMarks } from "../../../src/lib/marks.js";

/**
 * One line as a person sees it: no sign that cannot be seen, and the digits of every script, also in full width, in the figures we know. Nothing else is put
 * in another form: "7½" and "30²" are figures of their own, and "71/2" and "302" are others. Letters of another shape, and six raised figures in a row or
 * more, are neither a fraction nor a power: those are read as what they spell.
 */
export const plain = (s: string): string => plainNumerals(fewMarks(visibleText(s)).normalize("NFC").replace(/[\u{1D400}-\u{1D7FF}]+|[⁰¹²³⁴-⁹₀-₉]{6,}/gu, (x) => x.normalize("NFKC"))).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/gu, " ").trim();
/** Every dash as the one on the keyboard: for the screens, for the accounts and to compare. */
export const dashes = (s: string): string => s.replace(/[\p{Pd}−⁃]/gu, "-");

/** Words for an account that the house's own list does not have (../../../src/policy/multilingual.ts). */
const ACCOUNT = /tilinumero|tilille|tililtä|(?<!\p{L})tili(?!\p{L})|konto(?:nummer|nr)|bankkonto|bankgiro|plusgiro|rekening(?:nummer|nr)|bankrekening|(?<!\p{L})iban/iu;
/** A word for the paper itself, for whose it is, or for a telephone or a register, with a number behind it: that number is no account. Unless the word is an account's after all. */
const OF_THE_PAPER = /(?<!\p{L})((?:e-)?(?:fakt|fact|rechnung|lasku|viite|τιμολ|invoice|order|bestel|tilau|zamów|commande|client|customer|klient|klant|kunde|asiakas|kenmerk|refer|réf|ref|tel|tél|phone|puh|fax|τηλ|kvk|nip|regon|krs|siren|siret|αφμ|hrb|steuer|ust|tunnus)\p{L}*)\.?(?:[ -]?(?:nr|no|n°|nº|αρ|numer|numero|numéro|nummer|number|αριθμός)\.?)?[ :#]*$/iu, OF_AN_ACCOUNT = /k[oe]nto|rekening|tili|rachunk|compte|account|λογαριασμ/iu;
/** In Dutch a "rekening" is an invoice as well: beside a number that begins with a year it is one, unless money goes to it. */
const A_BILL = /(?<!\p{L}|(?:op|naar|van|onze|uw|nieuwe|andere) )rekening(?: ?(?:nr|no)\.?)?[ :#]*$/iu;

const YEAR = "(?:19[5-9]\\d|20[0-4]\\d)", D = String.raw`(?:0?[1-9]|[12]\d|3[01])`, M = "(?:0?[1-9]|1[0-2])", DAY = String.raw`(?:${D}([./-])${M}\1(?:${YEAR}|\d{2})|${YEAR}([./-])${M}\2${D})`;
const re = (s: string): RegExp => new RegExp(`^(?:${s})$`);
/** A day, two of them, or a month with its year. */
const TIME = re(`${DAY}(?:-${DAY.replace("\\1", "\\3").replace("\\2", "\\4")})?|\\d{1,2}[./-]${YEAR}|${YEAR}[./-]\\d{1,2}`), ALL_YEARS = re(`${YEAR}(?:[ -]${YEAR})*`);
/** An amount: groups of three, or decimals behind at most eleven figures. Nothing else is one, whatever stands beside it. */
const SUM = re(String.raw`\d{1,3}(?:([.,])\d{3})+(?:[.,]\d{1,2})?|\d{1,11}[.,]\d{1,2}`), SPACED_SUM = /^\d{1,3}(?: \d{3})+$/;
const MONEY = String.raw`[€$£]|(?:EUR|USD|GBP|PLN|SEK|NOK|DKK|CZK|CHF|euro|zł|kr)`, MONEY_BEFORE = new RegExp(`(?:^|[^\\p{L}])(?:${MONEY}) ?$`, "u"), MONEY_AFTER = new RegExp(`^ ?(?:${MONEY})(?!\\p{L})`, "u");
/** Behind a number of its own: "…2874 14 dni". */
const COUNTED = /^ ?(?:%|(?:dni|dag|päiv|tag|jour|day|ημέρ|kg|kpl|szt|st|pcs)\p{L}*)/iu;
/** The way accounts are written in groups: fours, counted from the left or from the right; two, eight and sixteen; three eights. */
const G = "(?: ?[./-] ?| )", FOURS = String.raw`\d{1,3}(?:${G}\d{4}){3,}|\d{4}(?:${G}\d{4}){2,}(?:${G}\d{1,3})?|\d{2} \d{8} \d{16}|\d{8} \d{8} \d{8}`;
const GROUPS = new RegExp(String.raw`(?<![\d…]|\d[.,/-])(?:${FOURS})(?!\d)`, "g");

const digits = (s: string): number => s.replace(/\D/g, "").length;
const lastFour = (n: string): string => `…${n.replace(/\D/g, "").slice(-4)}`;
/** Without a last short group that is counted in days or pieces. */
function own(n: string, after: string, least: number): [string, string] {
  const m = COUNTED.test(after) ? /^(.*\d)( \d{1,3})$/.exec(n) : null;
  return m && digits(m[1]!) >= least ? [m[1]!, m[2]!] : [n, ""];
}

/** One number without a space in it: masked, or as it is. `about`: the line says that it is about an account. */
function one(n: string, before: string, about: boolean): string {
  if (SUM.test(n) || TIME.test(n)) return n;
  // A comma belongs to no account: what stands behind it is another number.
  if (n.includes(",")) { let at = 0; return n.split(",").map((x) => { const y = one(x, before + n.slice(0, at), about); at += x.length + 1; return y; }).join(","); }
  const slash = /^(\d{12,})(\/\d{1,3})$/.exec(n);
  if (slash) return one(slash[1]!, before, about) + slash[2]!;
  const size = digits(n), parted = /\D/.test(n), dated = parted && size <= 16 && n.split(/\D/).some((x) => ALL_YEARS.test(x));
  if (size < (about ? 6 : 12)) return n;
  // "RF18…" is a payment's reference, which the bank itself prints on the paper.
  if (size >= 12) return (dated && !about) || (/(?:^|[^\p{L}])RF$/u.test(before) && size <= 23) ? n : lastFour(n);
  const word = OF_THE_PAPER.exec(before);
  return (dated && /\p{L}[./-]$/u.test(before)) || (word && !OF_AN_ACCOUNT.test(word[1]!)) || (A_BILL.test(before) && new RegExp(`^${YEAR}`).test(n)) || (dated && A_BILL.test(before)) ? n : lastFour(n);
}
/** Numbers with a space between them, on a line about an account: which of them are one. */
function several(run: string, before: string, after: string): string {
  if (SPACED_SUM.test(run) && (MONEY_BEFORE.test(before) || MONEY_AFTER.test(after))) return run;
  const out: string[] = [];
  let group: string[] = [];
  const close = (next: string): void => {
    if (!group.length) return;
    const all = group.join(" "), [n, rest] = own(all, next, 6);
    out.push(group.length === 1 ? one(all, before + run.slice(0, Math.max(0, run.indexOf(all))), true) : digits(n) >= 6 && !ALL_YEARS.test(n) ? lastFour(n) + rest : all);
    group = [];
  };
  for (const x of run.split(" ")) {
    const last = group.at(-1);
    // A sum, a day and a year stand alone, and so does a short number beside a long one.
    if (/\D/.test(x) || ALL_YEARS.test(x) || (last !== undefined && (/\D/.test(last) || ALL_YEARS.test(last) || (x.length <= 2 && last.length >= 6) || (last.length <= 2 && x.length >= 6)))) close("");
    group.push(x);
  }
  close(after);
  return out.join(" ");
}

/**
 * The line with accounts, addresses and card numbers cut as wherever a text leaves Purser: an IBAN by the house's own rule; an account without its country
 * from twelve figures, in one piece or in the groups accounts are written in; and six and more on a line that says that it is about one. The last four stay.
 * A line of which nothing is cut keeps its own dashes.
 */
export function masked(line: string): string {
  const flat = dashes(line), about = namesAccount(flat) || ACCOUNT.test(flat);
  const rows = (s: string, f: (n: string, before: string, after: string) => string, r: RegExp): string => s.replace(r, (n: string, at: number) => f(n, s.slice(0, at), s.slice(at + n.length)));
  let s = rows(minimiseForModel(flat), (n, _before, after) => {
    // "1250 1500 1875,00": three numbers of a row, the last with its cents. From sixteen figures on nobody has such a row.
    const fours = n.split(/\D+/).filter((x) => x.length === 4);
    if ((fours.length > 0 && fours.every((x) => ALL_YEARS.test(x))) || (digits(n) < 16 && !about && /^[.,]\d{2}(?!\d)/.test(after))) return n;
    const [x, rest] = own(n, after, 12);
    return lastFour(x) + rest;
  }, GROUPS);
  s = rows(s, (n, before, after) => {
    if (n.startsWith("…")) return n;
    if (about) return n.includes(" ") ? several(n, before, after) : one(n, before, true);
    let at = 0;
    return n.split(" ").map((x) => { const y = one(x, before + n.slice(0, at), false); at += x.length + 1; return y; }).join(" ");
  }, /…[0-9A-Za-z]{4}|\d+(?:[ .,/-]\d+)*/g);
  return s === flat ? line : s;
}
