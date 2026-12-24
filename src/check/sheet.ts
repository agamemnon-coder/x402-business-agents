// The free invoice check's paper: an invoice's lines as rows of one white sheet, the amount at the right, the numbers of
// the findings beside the line each is about. The page's script and the page's own example (src/redesign/invoiceCheckPage.ts) draw
// the same rows, as text only.
import type { Facts } from "./facts.js";

export interface Row { left: string[]; right: string; kind: "" | "name" | "total" | "gap"; /** Which findings stand on it, from 1. */ marks: number[]; /** On a gap: how many lines are left out. */ skipped?: number }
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
    out.push({ left, right, kind: i === first ? "name" : i === totalAt ? "total" : "", marks: marks.get(i) ?? [] });
  });
  if (skipped) out.push({ left: [], right: "", kind: "gap", marks: [], skipped });
  return out;
}
