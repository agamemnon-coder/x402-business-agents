// The free invoice check's paper: an invoice's lines as rows of one white sheet, the amount at the right, the numbers of
// the findings beside the line each is about. The page's script and the page's own example (src/redesign/invoiceCheckPage.ts) draw
// the same rows, as text only.
import { amountsOn } from "../ap/reading.js";
import type { Facts } from "./facts.js";

export interface Row { left: string[]; right: string; kind: "" | "name" | "total" | "gap"; /** Which findings stand on it, from 1. */ marks: number[]; /** On a gap: how many lines are left out. */ skipped?: number; /** The document's line it draws. */ line?: number }
export const SHEET_ROWS = 90;

const AMOUNT = /^(?:[€$£]|EUR|USD|GBP)?\s?-?\d[\d.,' ]*(?:\s?(?:€|EUR|USD|GBP))?$/;
const TAIL = /^(.*\S)\s+((?:[€$£]|EUR|USD|GBP)\s?-?\d[\d.,']*)$/;

export function sheetRows(lines: readonly string[], facts: Pick<Facts, "total">, findings: readonly { line: number }[]): Row[] {
  const marks = new Map<number, number[]>();
  findings.forEach((f, i) => { if (f.line >= 0) marks.set(f.line, [...(marks.get(f.line) ?? []), i + 1]); });
  const total = facts.total.replace(/\D/g, "");
  const totalAt = total ? lines.findLastIndex((l) => /tota|total|te betalen|verschuldigd|due/i.test(l) && l.replace(/\D/g, "").endsWith(total)) : -1;
  const first = lines.findIndex((l) => l.trim());
  const near = (i: number) => [...marks.keys()].some((m) => Math.abs(m - i) <= 2);
  const out: Row[] = [];
  let skipped = 0;
  lines.forEach((l, i) => {
    if (!l.trim()) return;
    if (i >= SHEET_ROWS && !near(i)) { skipped++; return; }
    if (skipped) { out.push({ left: [], right: "", kind: "gap", marks: [], skipped }); skipped = 0; }
    let left = l.replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 400).split(/ {2,}/), right = "";
    if (left.length > 1 && AMOUNT.test(left.at(-1)!) && /[.,€$£]/.test(left.at(-1)!)) right = left.pop()!;
    else if (left.length === 1) { const m = TAIL.exec(left[0]!); if (m) { left = [m[1]!]; right = m[2]!; } }
    out.push({ left, right, kind: i === first ? "name" : i === totalAt ? "total" : "", marks: marks.get(i) ?? [], line: i });
  });
  if (skipped) out.push({ left: [], right: "", kind: "gap", marks: [], skipped });
  return out;
}

/** Where each value we ask about stands on the paper, so touching it can light its line up. */
export function placesOf(lines: readonly string[], f: Facts): Record<"supplier" | "total" | "subtotal" | "tax", number> {
  const amount = (a: string) => (a ? lines.findLastIndex((l) => amountsOn(l).some((x) => x.amount === a)) : -1), name = f.supplier.replace(/\s+/g, " ");
  return { supplier: name ? lines.findIndex((l) => l.replace(/\s+/g, " ").includes(name)) : -1, total: amount(f.total), subtotal: amount(f.subtotal), tax: amount(f.tax) };
}
/** One rate on the paper, and only one above nought: a proposal for the visitor. */
export function rateOn(lines: readonly string[]): string {
  const all = new Set(lines.filter((l) => /btw|vat|mwst|ust|tva|iva|moms|mva|dph/i.test(l)).flatMap((l) => [...l.matchAll(/(?<![\d.,])(\d{1,2}(?:[.,]\d{1,2})?)\s?%/g)].map((m) => m[1]!.replace(",", ".").replace(/\.0+$/, ""))).filter((r) => Number(r) > 0));
  return all.size === 1 ? [...all][0]! : "";
}
