// The free invoice check: what the visitor confirmed after "Did we read this right?" (24 Dec 2026). The sum is judged from
// these amounts alone: subtotal + VAT + what else goes on or comes off = total, and the VAT against one rate. An amount
// left out or not readable means the sum was not checked, and the page says so. Pure.
import { readAmount, toCents } from "../lib/money.js";

export interface Said { supplier: string; /** The account the visitor will pay to, as they see it. */ iban: string; total: string; /** The step "Check the sum too", when it was opened. `rate`: one rate over the whole subtotal; `other`: shipping, a deposit. */ sum?: { subtotal: string; tax: string; rate: string; other: string } | undefined }
export interface Count { subtotal: number; tax: number; other: number; total: number; sum: number; sumOk: boolean; rate?: { percent: string; expected: number; ok: boolean } }

/** An amount as people type it, with its sign, in cents; null when it is none. */
export function centsIn(written: string): number | null {
  // "€ 500,-" is five hundred, "(250,00)" is taken off. Anything else beside the figures, a letter among them too, is no amount.
  const t = written.replace(/[\u2010-\u2015\u2212]/g, "-").replace(/(\d)[.,]\s*-{1,2}\s*$/, "$1").replace(/[€$£]|\b(?:EUR|USD|GBP|euro)\b/giu, " ").trim();
  const m = /^(\(|-)?\s*(\d[\d.,' \u00a0\u202f]*?)\s*(\)|-)?$/.exec(t);
  if (!m || (m[1] === "(") !== (m[3] === ")")) return null;
  const a = readAmount(m[2]!.trim());
  return a === null ? null : (m[1] || m[3] ? -1 : 1) * toCents(a);
}
const near = (a: number, b: number, by: number) => Math.abs(a - b) <= by;

/** Amounts and spaces as the rest of the check writes them. */
export function tidySaid(s: Said): Said {
  const short = (x: string) => x.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 200), total = centsIn(short(s.total));
  return { ...s, supplier: short(s.supplier), iban: short(s.iban), total: total === null ? "" : (total / 100).toFixed(2) };
}

/** null: not all of it was given, so nothing was counted. */
export function countOf({ total: t, sum }: Said): Count | null {
  if (!sum) return null;
  const subtotal = centsIn(sum.subtotal), tax = centsIn(sum.tax), other = sum.other.trim() ? centsIn(sum.other) : 0, total = centsIn(t);
  if (subtotal === null || tax === null || other === null || total === null) return null;
  const made = subtotal + tax + other, percent = /^\s*(\d{1,2})(?:[.,](\d{1,2}))?\s*%?\s*$/.exec(sum.rate);
  // Whole hundredths of a percent, so nothing is rounded before the end. An extra cost can carry the VAT as well.
  const bp = percent ? Number(percent[1]) * 100 + Number((percent[2] ?? "").padEnd(2, "0")) : null, of = (base: number) => Math.round((base * bp!) / 10_000);
  return { subtotal, tax, other, total, sum: made, sumOk: near(made, total, 2), ...(bp === null ? {} : { rate: { percent: percent![0].replace(/[%\s]/g, "").replace(".", ","), expected: of(subtotal), ok: near(of(subtotal), tax, 5) || (other !== 0 && near(of(subtotal + other), tax, 5)) } }) };
}
