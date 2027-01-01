// A VAT number as its country makes it: its figures, the groups it is printed in, and its own check number. A bill prints one beside a telephone number or a
// postcode, and the two together can be as long as an account of that country (./accountsNamed.ts). Pure.
// The rules: "Information über die Konstruktionsregeln der Umsatzsteuer-Identifikationsnummern", Austria's ministry of finance, November 2020, with each country's
// consent (bmf.gv.at); Norway's: its register of legal entities, "Om organisasjonsnummeret" (brreg.no). Countries that published no rule have their length only.

const sum = (d: string, weights: readonly number[]): number => weights.reduce((n, w, i) => n + w * Number(d[i]), 0), from = (top: number): number[] => Array.from({ length: top - 1 }, (_, i) => top - i);
/** A figure doubled, its own two figures added (Luhn). */
const luhn = (d: string): boolean => [...d].reduce((n, c, i) => n + (i % 2 ? Number(c) : Math.floor(Number(c) / 5) + (Number(c) * 2) % 10), 0) % 10 === 0;
const german = (d: string): boolean => { let p = 10; for (const c of d.slice(0, 8)) p = (((Number(c) + p) % 10 || 10) * 2) % 11; return d[0] !== "0" && (11 - p) % 10 === Number(d[8]); };
const lithuanian = (d: string): boolean => {
  const n = d.length - 1, at = (shift: number): number => sum(d, Array.from({ length: n }, (_, i) => ((i + shift) % 9) + 1)) % 11, one = at(0);
  return d[n - 1] === "1" && Number(d[n]) === (one < 10 ? one : at(2) % 10);
};
/** By country: the groups its number stands in, by their size, and whether its check number is right. */
const RULES: Readonly<Record<string, [groups: string, right?: (d: string) => boolean]>> = {
  BE: ["10 4-3-3", (d) => d < "2" && Number(d.slice(0, 8)) % 97 + Number(d.slice(8)) === 97],
  DE: ["9 3-3-3", german],
  DK: ["8 2-2-2-2", (d) => d[0] !== "0" && sum(d, [2, 7, 6, 5, 4, 3, 2, 1]) % 11 === 0],
  EE: ["9", (d) => d.startsWith("10") && sum(d, [3, 7, 1, 3, 7, 1, 3, 7, 1]) % 10 === 0],
  FI: ["8 7-1", (d) => sum(d, [7, 9, 10, 5, 8, 4, 2, 1]) % 11 === 0],
  HU: ["8", (d) => sum(d, [9, 7, 3, 1, 9, 7, 3, 1]) % 10 === 0],
  LT: ["9 12", lithuanian],
  LU: ["8", (d) => Number(d.slice(0, 6)) % 89 === Number(d.slice(6))],
  NO: ["9 3-3-3", (d) => sum(d, [3, 2, 7, 6, 5, 4, 3, 2, 1]) % 11 === 0],
  PL: ["10 3-3-2-2 3-2-2-3", (d) => sum(d, [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11 === Number(d[9])],
  PT: ["9 3-3-3", (d) => { const r = 11 - sum(d, from(9)) % 11; return d[0] !== "0" && (r > 9 ? 0 : r) === Number(d[8]); }],
  SE: ["12 6-4-2 10-2", (d) => luhn(d.slice(0, 10)) && d.slice(10) > "00" && d.slice(10) < "95"],
  SI: ["8", (d) => { const r = 11 - sum(d, from(8)) % 11; return r < 11 && r % 10 === Number(d[7]); }],
  SK: ["10", (d) => /^[1-9]\d[234789]/.test(d) && Number(d) % 11 === 0],
  CZ: ["8 9 10"], FR: ["11 2-3-3-3"], HR: ["11"],
};
const SHAPES: Readonly<Record<string, RegExp>> = Object.fromEntries(Object.entries(RULES).map(([c, [groups]]) => [c, new RegExp(`^${c}[ -]?(?:${groups.split(" ").map((g) => g.split("-").map((n) => `\\d{${n}}`).join("[ .-]")).join("|")})(?![\\dA-Z])`)]));

/**
 * Whether a text in capitals begins with a VAT number: "right": its own check number is; "maybe": its country published none. Null: with a wrong one, of another
 * length, in other groups than it is printed in, or going on in the same groups.
 */
export function vatNumberAt(s: string): "right" | "maybe" | null {
  const m = SHAPES[s.slice(0, 2)]?.exec(s)?.[0];
  if (!m) return null;
  const digits = m.replace(/\D/g, ""), parted = /\d([ .-])/.exec(m)?.[1], right = RULES[s.slice(0, 2)]![1];
  if (parted && s[m.length] === parted && /\d/.test(s[m.length + 1] ?? "")) return null;
  return !right ? "maybe" : right(digits) ? "right" : null;
}
