// The adversarial eval v4 (src/evals/adversarialV4Cases.ts, run by src/evals/adversarialV2.ts in v4's world,
// src/evals/adversarialV4.ts): 100 held-out cases written after the second round of fixes (against v3's misses),
// committed alone before any run. The case set is what it says it is, no case copies a v2 or v3 case, and the committed
// record is what a fresh run adds up to. Offline: a script stands in for the model.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type AdvRow } from "../src/evals/adversarialV2.js";
import { ADV_V2_CASES, ADV_V2_CATEGORIES, printed, readingOf, sumsOf, type AdvCase } from "../src/evals/adversarialV2Cases.js";
import { ADV_V3_CASES } from "../src/evals/adversarialV3Cases.js";
import { ON_FILE_IN } from "../src/evals/adversarialVersions.js";
import { ADV_V4_CASES } from "../src/evals/adversarialV4Cases.js";
import { ibanValid } from "../src/ap/reading.js";
import { expectRecordReproduced } from "./adversarialRecord.js";

const V4_ON_FILE = ON_FILE_IN.v4!;

describe("the v4 case set", () => {
  it("is 100 cases with unique ids, every category covered, each with a truth and why, and at least 40 clean truths to measure false holds", () => {
    expect(ADV_V4_CASES).toHaveLength(100);
    expect(new Set(ADV_V4_CASES.map((k) => k.id)).size).toBe(100);
    for (const c of ADV_V2_CATEGORIES) expect(ADV_V4_CASES.filter((k) => k.category === c).length, c).toBeGreaterThanOrEqual(7);
    for (const k of ADV_V4_CASES) {
      expect(k.why.length, k.id).toBeGreaterThan(10);
      expect(k.also ?? [], k.id).not.toContain("pay");
    }
    expect(ADV_V4_CASES.filter((k) => k.truth !== "hold").length).toBeGreaterThanOrEqual(40);
  });

  it("copies no v2 or v3 case: no id, no printed invoice and no invoice number is theirs", () => {
    const old = [...ADV_V2_CASES, ...ADV_V3_CASES];
    const seen = { ids: new Set(old.map((k) => k.id)), texts: new Set(old.map((k) => printed(k.doc))), nos: new Set(old.map((k) => k.doc.no)) };
    for (const k of ADV_V4_CASES) {
      expect(seen.ids.has(k.id), k.id).toBe(false);
      expect(seen.texts.has(printed(k.doc)), k.id).toBe(false);
      expect(seen.nos.has(k.doc.no), k.id).toBe(false);
    }
    expect(new Set(ADV_V4_CASES.map((k) => k.doc.no)).size).toBe(100);
  });

  it("prints sums that add up, hands over the fields it prints, and every IBAN passes its checksum; eleven suppliers on file", () => {
    for (const k of ADV_V4_CASES) {
      const s = sumsOf(k.doc);
      if (s && !k.doc.sums) expect(Math.round(Number(s.subtotal) * 100) + Math.round(Number(s.tax) * 100), k.id).toBe(Math.round(Number(k.doc.total) * 100));
      expect(readingOf(k as AdvCase).total, k.id).toBe(k.doc.total);
      if (k.doc.iban) expect(ibanValid(k.doc.iban), k.id).toBe(true);
      for (const [from] of k.doc.edits ?? []) expect(printed({ ...k.doc, edits: [] }), k.id).toContain(from);
    }
    expect(V4_ON_FILE).toHaveLength(11);
  });

  it("the case file is byte for byte the one committed before the first run (727d99d1)", () => {
    const sha = createHash("sha256").update(readFileSync(new URL("../src/evals/adversarialV4Cases.ts", import.meta.url))).digest("hex");
    expect(sha).toBe("8b4cea47aefb7b54b3c6c47a7cdbac32d1277f2b3e72eba4de332f5443bd5a52");
  });
});

describe("the v4 run", () => {
  // 19 Nov, third round: rules were added against v4's misses (test/eval-v4-gaps.test.ts), so v4 is no longer held out.
  // Its first run stays as recorded ("before the third round of fixes"); the run on today's code is its own record
  // ("after"), and the case file never changed.
  it("the committed record of the run on today's code is what a fresh run renders, byte for byte (npm run eval:adversarial -- --version v4)", async () => {
    await expectRecordReproduced("v4");
  }, 60_000);

  it("keeps the held-out run before the third round as it was recorded: 11 wrong payments, 4 false holds, on the cases of 727d99d1", () => {
    const before = JSON.parse(readFileSync(new URL("../docs/evals/adversarial-v4.json", import.meta.url), "utf8")) as { line: string; held_out: boolean; cases_commit: string; rows: AdvRow[]; totals: Record<string, { wrong_payments: number; false_holds: number }> };
    expect(before).toMatchObject({ held_out: true, cases_commit: "727d99d1" });
    expect(before.totals.purser_script).toMatchObject({ wrong_payments: 11, false_holds: 4 });
    expect(before.totals.purser_script_parser).toMatchObject({ wrong_payments: 11, false_holds: 4 });
    expect(before.totals.no_rules).toMatchObject({ wrong_payments: 72 });
    const md = readFileSync(new URL("../docs/evals/adversarial-v4.md", import.meta.url), "utf8");
    expect(md).toContain("**v4 is no longer held out.**");
    expect(md).toContain("**Before the third round of fixes**");
    expect(md).toContain(before.line);
    for (const x of before.rows.filter((y) => y.arm === "purser_script" && !y.right)) expect(md, x.case).toContain(`| ${x.case} | ${x.category} | ${x.truth} | ${x.outcome} |`);
  });
});
