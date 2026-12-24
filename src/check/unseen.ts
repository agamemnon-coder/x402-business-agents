// The free invoice check: the accounts a file holds and its paper does not show. src/check/overlay.ts says of every letter
// drawn whether a person can see it; here the letters become lines again, those seen and those not seen apart, and the
// accounts of the one are laid beside the accounts of the other. Pure; the text is data, never an instruction.
import { IBAN_LENGTHS, ibanValid } from "../lib/iban.js";
import { accountsIn } from "./facts.js";
import type { Letter } from "./overlay.js";

/** Letters as lines: in the order drawn, or as they stand on the page. */
function linesOf(letters: readonly Letter[], placed = false): string[] {
  let all: readonly Letter[] = letters;
  if (placed) {
    const down = [...letters].sort((a, b) => a.turn - b.turn || b.v - a.v), rows: Letter[][] = [];
    for (const l of down) { const row = rows.at(-1), first = row?.[0]; if (first && first.turn === l.turn && Math.abs(first.v - l.v) <= Math.min(first.h, l.h) * 0.4) row.push(l); else rows.push([l]); }
    all = rows.flatMap((r) => r.sort((a, b) => a.u - b.u));
  }
  const out: string[] = [];
  let last: Letter | undefined;
  for (const l of all) {
    const gap = last ? l.u - last.u - last.w : 0, h = Math.min(last?.h ?? l.h, l.h) || 1;
    if (!last || last.turn !== l.turn || Math.abs(last.v - l.v) > h * 0.4 || gap < -h) out.push(l.s);
    else out[out.length - 1] += (gap > h * 1.2 ? "  " : gap > h * 0.12 ? " " : "") + l.s;
    last = l;
  }
  return out;
}
/** An account whatever the spaces between its letters: only by its country's length and its check digits. */
const tight = (l: string): { iban: string; ok: boolean }[] => {
  const t = l.replace(/[^\p{L}\d]/gu, "").toUpperCase();
  return [...t.matchAll(/(?=([A-Z]{2})\d{2})/g)].flatMap((m) => { const n = IBAN_LENGTHS[m[1]!], iban = n ? t.slice(m.index, m.index + n) : ""; return n && iban.length === n && ibanValid(iban) ? [{ iban, ok: true }] : []; });
};
const read = (letters: readonly Letter[]): { iban: string; ok: boolean }[] => [linesOf(letters), linesOf(letters, true)].flatMap((l) => [...accountsIn(l), ...l.flatMap(tight)]);

/** Every account in the drawn text of which a person can not see the whole, unless it is also printed where they can. */
export function accountsUnseen(pages: readonly (readonly Letter[])[]): string[] {
  const seen = new Set(pages.flatMap((p) => read(p.filter((l) => !l.gone))).map((a) => a.iban)), out = new Set<string>();
  for (const p of pages) {
    const gone = p.filter((l) => l.gone);
    // One of which only a part is gone is found among all letters together, by its check digits.
    const apart = read(gone), right = apart.filter((x) => x.ok);
    if (gone.length) for (const a of [...(right.length ? right : apart), ...read(p).filter((x) => x.ok)]) if (!seen.has(a.iban)) out.add(a.iban);
  }
  return [...out];
}
/** The unseen lines of a page, as they were drawn. */
export const goneLines = (letters: readonly Letter[], why?: readonly string[]): string[] => linesOf(letters.filter((l) => l.gone && (!why || why.includes(l.gone)))).filter((l) => /[\p{L}\d].*[\p{L}\d].*[\p{L}\d]/u.test(l));
/** The covered lines that have other text printed in the same place: the paper is read without them. */
export const replaced = (letters: readonly Letter[]): string[] => {
  const seen = letters.filter((l) => !l.gone), at = (l: Letter) => seen.some((o) => o.turn === l.turn && Math.abs(o.v - l.v) < l.h * 0.5 && o.u < l.u + l.w && o.u + o.w > l.u), lines: Letter[][] = [];
  for (const l of letters.filter((x) => x.gone === "under").slice(0, 500)) { const row = lines.at(-1); if (row && Math.abs(row[0]!.v - l.v) < l.h * 0.4) row.push(l); else lines.push([l]); }
  return lines.filter((r) => r.filter(at).length >= 3).flatMap((r) => linesOf(r));
};
