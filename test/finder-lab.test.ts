// The Finder measured against made-up firms (fixtures/finder-lab/README.md): what is truly in twelve months of invoices
// was written down by someone who never saw the code. A wrong finding fails this test at once; what is missed is counted
// and may only go down. Lab figures, for this test only: they say nothing about a real company's invoices.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyFallback } from "../src/ap/classify.js";
import { docOf, measure, type Firm } from "./support/finderLab.js";

const DIR = "fixtures/finder-lab";
/** Missed at most, per firm; the README says which and why. */
const MISSED: Readonly<Record<string, number>> = { a: 0, b: 0, c: 0, d: 1, e: 2, f: 2, g: 1, h: 3, i: 2, j: 5, k: 5 };
const firm = (k: string) => JSON.parse(readFileSync(`${DIR}/firm-${k}.json`, "utf8")) as Firm;

describe("the Finder on the lab firms", () => {
  it("measures every firm there is", () => {
    expect(readdirSync(DIR).filter((f) => f.endsWith(".json")).sort()).toEqual(Object.keys(MISSED).map((k) => `firm-${k}.json`));
  });
  it.each(Object.keys(MISSED))("firm %s: nothing wrong, no other amount, no more missed than before", (k) => {
    const m = measure(firm(k));
    expect(m.wrong.map((f) => f.key)).toEqual([]);
    expect(m.cents.map((c) => c.truth.note)).toEqual([]);
    expect(m.missed.length).toBeLessThanOrEqual(MISSED[k]!);
    expect(m.found.length + m.missed.length).toBe(firm(k).truth.length);
  });
  it("compares no paper that is no invoice, as the inbox files it", () => {
    const papers = ["j", "k"].flatMap((k) => firm(k).invoices.filter((i) => i.kind === "other"));
    expect(papers.length).toBeGreaterThan(20);
    for (const p of papers) { const kind = classifyFallback(p.text); expect([p.id, docOf({ ...p, kind: kind === "invoice" || kind === "credit_note" ? kind : "other" }, "").state]).toEqual([p.id, "out"]); }
  });
  it("holds no account number that could be someone's", () => {
    for (const k of Object.keys(MISSED)) expect(JSON.stringify(firm(k)).match(/\b[A-Z]{2}\d{2}(?!TEST)[A-Z]{4}\d{10}\b/g)).toBeNull();
  });
});
