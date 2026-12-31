// The shape of an IBAN (ISO 13616), on its own: src/ap/reading.ts checks a supplier's account with it, and the audit
// log masks accounts with it (src/lib/personalData.ts). Pure: no database, no Node modules, nothing else imported, so
// the cloud's Worker can carry it.

/** IBAN length per country, from the SWIFT IBAN registry (ISO 13616). A country not listed is not accepted. */
export const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24,
  DE: 22, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28,
  HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20,
  LV: 21, MC: 27, MD: 24, ME: 22, MK: 19, MR: 27, MT: 31, MU: 30, NL: 18, NO: 15, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29,
  RO: 24, RS: 22, SA: 24, SC: 31, SE: 24, SI: 19, SK: 24, SM: 27, ST: 25, SV: 28, TL: 23, TN: 24, TR: 26, UA: 29, VA: 22,
  VG: 24, XK: 20,
};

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
 * of them, as the inside of a character class of a pattern with the flag u; ACCOUNT_GAP has the blanks too.
 */
const DASH = "\\p{Pd}\u2212", MIDDLE = "\u00b7\u2022\u2219\u22c5";
export const ACCOUNT_SIGNS = `${DASH}${MIDDLE}._/`, ACCOUNT_GAP = `\\t\\p{Zs}${ACCOUNT_SIGNS}`;
const DASHES = new RegExp(`[${DASH}]`, "gu"), OTHERS = new RegExp(`[${MIDDLE}_/]`, "gu"), GAPS = new RegExp(`[${ACCOUNT_GAP}]+`, "gu");
/** The text with each of them as one of three: the hyphen on a keyboard, the dot, and the dot in the middle for the rest. */
export const plainSigns = (s: string): string => s.replace(DASHES, "-").replace(OTHERS, "\u00b7");
/** A number without the blanks and the signs in it. */
export const ungrouped = (s: string): string => s.replace(/\s+/g, "").replace(GAPS, "");

/** Not where an id of 8, 4, 4, 4 and 12 signs begins (a payout's): its first letters and figures can have an account's length and check number. For a pattern in any case. */
export const NOT_AN_ID = "(?![\\da-f]{8}(?:-[\\da-f]{4}){3}-[\\da-f]{12})";

/** An account's own length with up to three blanks or signs between its groups: a country's code, two figures and as many letters and figures as its accounts have, no more and no fewer. */
const GROUPED = new RegExp(`(?<![\\p{L}\\p{N}])${NOT_AN_ID}(?:${Object.entries(IBAN_LENGTHS).map(([c, n]) => `${c}\\d\\d(?:[${ACCOUNT_GAP}]{0,3}[A-Z\\d]){${n - 4}}`).join("|")})(?![\\p{L}\\p{N}])`, "giu");
/** A text in which the accounts have one space where signs or more blanks stand ("NL91-ABNA-0417-1643-00"). Everything else, an order number with dashes among it, is as it was. */
export const accountsSpaced = (s: string): string => s.replace(GROUPED, (a) => a.replace(GAPS, " "));

/** The text with each account in it that checks out, in whatever form it is written, replaced by what `to` makes of it. */
export const accountsReplaced = (s: string, to: (written: string) => string): string => s.replace(GROUPED, (a) => (ibanValid(ungrouped(a)) ? to(a) : a));

/** Whether a text has an account in it that checks out, with blanks, signs or nothing between its groups. */
export const holdsAccount = (s: string): boolean => (s.match(GROUPED) ?? []).some((a) => ibanValid(ungrouped(a)));

/** An account given on its own, in one piece: without spaces, and without the signs where what is left is an IBAN that checks out. */
export function accountAlone(s: string): string {
  const spaces = s.replace(/\s+/g, ""), whole = ungrouped(s);
  return ibanValid(whole) ? whole : spaces;
}
