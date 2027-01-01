// The shape of an IBAN (ISO 13616), on its own: src/ap/reading.ts checks a supplier's account with it, and the audit
// log masks accounts with it (src/lib/personalData.ts). Pure: no database, no Node modules, nothing else imported, so
// the cloud's Worker can carry it.

/**
 * What follows the country's code and the two check figures of an IBAN, from the SWIFT IBAN registry (ISO 13616): n figures, a letters, c either,
 * and the countries that have it so. A country not listed is not accepted.
 */
export const IBAN_SHAPES = "n16ATBAEELTXK n18CRDEMERSVA n20CZESSESKTN n14DKFIFOGL n19AEILTL a1n10c12ITSM a4c16PKRO a4c21PSQA a4n14GBIE n10c11n2FRMC n21PTST n24HUPL n3c13KZLU n5c12CHLI n8c16ALCY "
  + "a2n16GE a4c13LV a4c14BH a4c15GI a4c20AZ a4c22KW a4c24LC a4n10NL a4n15IQ a4n16VG a4n19a3MU a4n20SV a4n20a3SC a4n4c18JO a4n5c18MT a4n6c8BG c20MD c24GT c4n20DO c4n4c16BY "
  + "n11NO n12BE n15SI n17HR n22IS n23MR n23a1c1BR n25EG n2c18SA n3c10n2MK n4c20LB n6c16TR n6c19UA n7c16GR n8c12AD";
const SHAPE: Record<string, RegExp> = {}, LENGTHS: Record<string, number> = {};
for (const [, shape, countries] of IBAN_SHAPES.matchAll(/([nac\d]+)([A-Z]+)/g)) {
  let size = 4;
  const as = new RegExp(`^....${shape!.replace(/(.)(\d+)/g, (_, kind: string, n: string) => { size += Number(n); return `[${kind === "n" ? "" : "A-Z"}${kind === "a" ? "" : "\\d"}]{${n}}`; })}$`);
  for (const c of countries!.match(/../g)!) { LENGTHS[c] = size; SHAPE[c] = as; }
}
/** IBAN length per country: its code and check figures, and what follows them. */
export const IBAN_LENGTHS: Readonly<Record<string, number>> = LENGTHS;

/** ISO 13616: a known country, its exact length, and the mod-97 check. */
export function ibanValid(iban: string): boolean {
  const s = iban.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  if (IBAN_LENGTHS[s.slice(0, 2)] !== s.length) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const v = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

/**
 * The signs a text may have between the groups of an account: every dash and the minus, a dot, a dot in the middle, an underscore, a stroke. The one list
 * of them, as the inside of a character class of a pattern with the flag u.
 */
const SIGNS = "\\p{Pd}\u2212\u00b7\u2022\u2219\u22c5_/";
export const ACCOUNT_SIGNS = `${SIGNS}.`;
const GAP = new RegExp(`[\\s${ACCOUNT_SIGNS}]`, "u"), GAPS = new RegExp(`${GAP.source}+`, "gu");
/** The text with each of them but the dot as the hyphen on a keyboard. */
export const plainSigns = (s: string): string => s.replace(new RegExp(`[${SIGNS}]`, "gu"), "-");
/** A number without the blanks and the signs in it. */
export const ungrouped = (s: string): string => s.replace(GAPS, "");

const LINE_END = /[\n\r\u2028\u2029]/, WORD = /[\p{L}\d]/u;
/** What may be an account: from `start` to `end` a country's code, two figures and as many letters and figures as its accounts have (`flat`, in capitals), whatever stands between them. */
export interface Run { start: number; end: number; flat: string }
/**
 * Every such run in a text, from every place where one can begin: also behind a sign or a letter, inside another one and right after it, so nothing that is
 * found, or that turns out to be no account, takes what follows it along. `lines`: also over the end of a line; "wide", to hide them: also an account with an
 * upright stroke, a colon or a comma in it. Each place reads at most 34 letters and
 * figures, so a text of twice the length takes twice as long.
 */
export function runsIn(s: string, lines: boolean | "wide" = false): Run[] {
  const out: Run[] = [];
  for (let i = 0; i < s.length; i++) {
    let flat = "", end = i, size = 2, wide = false;
    for (let j = i; j < s.length && flat.length < size; j++) {
      const c = s[j]!;
      // Two letters, two figures, and then either.
      if ((flat.length < 2 ? /[a-z]/i : flat.length < 4 ? /\d/ : /[a-z\d]/i).test(c)) { flat += c.toUpperCase(); end = j + 1; if (flat.length === 2) size = IBAN_LENGTHS[flat] ?? 0; }
      else if (flat && lines === "wide" && /[|:,]/.test(c)) wide = true;
      else if (!flat || !GAP.test(c) || (!lines && LINE_END.test(c))) break;
    }
    const r = { start: i, end, flat };
    if (size > 2 && flat.length === size && (!wide || (isAccount(r) && asWritten(s, r)))) out.push(r);
  }
  return out;
}
/** Whether a run is an account: letters and figures where that country's accounts have them, and the check number right. */
export const isAccount = (r: Run): boolean => SHAPE[r.flat.slice(0, 2)]!.test(r.flat) && ibanValid(r.flat);
/** The accounts in a text, each where it stands: they may overlap. */
export const accountsAt = (s: string, lines: boolean | "wide" = false): Run[] => runsIn(s, lines).filter(isAccount);
/** Whether a run stands on its own: no letter or figure right before it or behind it, and its country in one piece. */
export const standsAlone = (s: string, r: Run): boolean => /^[a-z]{2}/i.test(s.slice(r.start, r.end)) && !WORD.test((s[r.start - 1] ?? "") + (s[r.end] ?? ""));
/** A word for an account, a bank or a payment, in the languages suppliers write in. */
export const PAID_INTO = "(?<!\\p{L})(?:IBAN|BIC|SWIFT|\\p{L}*BANK\\p{L}*|BANC[AO]\\p{L}*|BANQUES?|SPARKASSE|KONTO(?!R)\\p{L}*|KONTA|REKENING\\p{L}*|ACCOUNTS?|ACCT|A/C|COMPTE|CUENTA|CONTO|CONTA|RACHUN\\p{L}*|[\u00daU]\u010cE?T\\p{L}*|SZ[\u00c1A]ML\\p{L}*|TILI(?:NUMERO|LLE)?"
  + "|\\p{L}*\u0411\u0410\u041d\u041a\\p{L}*|\u0421\u0427[\u0415\u0401]\u0422\\p{L}*|\u03a4\u03a1\u0391\u03a0\u0395\u0396\\p{L}*|PAY(?:MENTS?|ABLE)?|BETAA?L\\p{L}*|BETAL(?:ES|AS|T)|OVER(?:MAKE|BOEK|SCHR)\\p{L}*|ZAHL\\p{L}*|(?:\u00dc|UE)BERWEIS\\p{L}*|VIREMENT|VERSER|PAIEMENT|PAG[AO]\\p{L}*|TRANSFER\\p{L}*|REMIT\\p{L}*|SETTLE)(?!\\p{L})";
const INTO = new RegExp(PAID_INTO, "iu");
/** Right before a run: the word IBAN, or such a word. Between the two only signs, and behind IBAN also "no.", "number" or a word in brackets. */
const IBAN_IS = /(?<!\p{L})IBAN[^\p{L}\d]*(?:N(?:UMMER|UMBER|UM|R|O)?(?!\p{L})[^\p{L}\d]*|\([^()]{1,20}\)[^\p{L}\d]*)?$/iu, INTO_THIS = new RegExp(`${PAID_INTO}[\\s:=]*$`, "iu");
/** The line a place in a text is on, and up to where its first such word runs. The last two asked are kept (a line, and the one above), as a line can hold many accounts. */
interface Line { s: string; at: number; end: number; to: number }
const asked: Line[] = [];
function lineAt(slot: 0 | 1, s: string, place: number): Line {
  const was = asked[slot];
  if (was && was.s === s && was.at <= place && place <= was.end) return was;
  const at = place ? s.lastIndexOf("\n", place - 1) + 1 : 0, lf = s.indexOf("\n", place), end = lf < 0 ? s.length : lf, m = INTO.exec(s.slice(at, end));
  return (asked[slot] = { s, at, end, to: m ? at + m.index + m[0].length : Infinity });
}
/** Countries whose letters are no word before a number in any of those languages ("no.", "de", "at" are). */
const NO_WORD = /^(?:AE|CH|CY|CZ|DK|EG|FR|GR|GT|HU|KZ|LB|LT|MK|PL|RS|SK|UA|XK)/;
/**
 * Whether a run is written as an account is, and not as a short word with numbers behind it ("no. 4567260574 - 26-03-2026", "de 12-3188-6261"): its country
 * begins a word, also right behind the word IBAN, and a figure follows it at once, or all of it stands in ones or twos. Where the country stands apart from its
 * check figures and groups of four follow ("DE 44 5001 0517 ..."), a word for a bank or a payment stands before it, on its line or the line before (`above`);
 * or its country is in capitals, its groups are parted in one way, no figure follows it, and its country is no word or stands first on the line or behind a sign.
 * Right behind the word IBAN, or in capitals right behind another such word ("Bank: BE 68539007547034"), its groups are of any size.
 * With letters of a bank in their place ("NL - 44 RABO ...") it is one in any form.
 */
export function asWritten(s: string, r: Run, above = ""): boolean {
  const t = s.slice(r.start, r.end);
  if (/\[A-Z\]/.test(SHAPE[r.flat.slice(0, 2)]!.source)) return true;
  if (!/(^|[^\p{L}\d]|IBAN)$/iu.test(s.slice(Math.max(0, r.start - 4), r.start))) return false;
  const groups = t.split(GAPS);
  if (/^[a-z]{2}\d/i.test(t) || groups.every((g) => g.length < 3)) return true;
  const near = s.slice(Math.max(0, r.start - 40), r.start), capital = /^[A-Z]{2}/.test(t) && !t.startsWith("NO");
  if (IBAN_IS.test(near) || (capital && INTO_THIS.test(near))) return true;
  if (!groups.every((g, i) => g.length === (i < 2 ? 2 : 4) || (i === groups.length - 1 && g.length < 4))) return false;
  const { at, to } = lineAt(0, s, r.start), prior = at ? lineAt(1, s, at - 1) : lineAt(1, above, 0), line = s.slice(Math.max(at, r.start - 40), r.start).trimEnd();
  return to <= r.start || prior.to < Infinity || (capital && new Set(t.match(GAPS)).size === 1 && !/^[^\p{L}\d]*\d/u.test(s.slice(r.end, r.end + 6)) && (NO_WORD.test(t) || !WORD.test(line.at(-1) ?? "")));
}

/** A text in which what may be an account has one space where signs or more blanks stand ("NL91-ABNA-0417-1643-00"): the rules that read words know it so. */
export function accountsSpaced(s: string): string {
  let out = "", at = 0;
  for (const r of runsIn(s)) if (r.end > at && standsAlone(s, r)) { const from = Math.max(at, r.start); out += s.slice(at, from) + s.slice(from, r.end).replace(GAPS, " "); at = r.end; }
  return out + s.slice(at);
}

/** An account given on its own, in one piece: without blanks, and without the signs where what is left is an IBAN that checks out. */
export function accountAlone(s: string): string {
  const whole = ungrouped(s);
  return ibanValid(whole) ? whole : s.replace(/\s+/g, "");
}
