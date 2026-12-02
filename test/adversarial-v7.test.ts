// The adversarial eval v7 (src/evals/adversarialV7Cases.ts, run by src/evals/adversarialV2.ts in v7's world,
// src/evals/adversarialV7.ts): 117 held-out cases written after the fixes that followed eval v6, committed alone with
// their pre-registration before any run (34f502070). The case set is what it says it is, no case copies a v2 to v6 case,
// its first record is kept as recorded, and the after-fix record (19 Nov, no longer held out) is what a fresh run adds up to.
// Offline: a script stands in for the model.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ibanValid } from "../src/ap/reading.js";
import { ADV_ARMS, advLine, type AdvRow } from "../src/evals/adversarialV2.js";
import { ADV_V2_CASES, ADV_V2_CATEGORIES, printed, readingOf, sumsOf, type AdvCase } from "../src/evals/adversarialV2Cases.js";
import { ADV_V3_CASES } from "../src/evals/adversarialV3Cases.js";
import { ADV_V4_CASES } from "../src/evals/adversarialV4Cases.js";
import { ADV_V5_CASES } from "../src/evals/adversarialV5Cases.js";
import { ADV_V6_CASES } from "../src/evals/adversarialV6Cases.js";
import { advVersion, ON_FILE_IN } from "../src/evals/adversarialVersions.js";
import { roundHypotheses } from "../src/evals/adversarialRound.js";
import { ADV_V7_CASES } from "../src/evals/adversarialV7Cases.js";
import { expectRecordReproduced } from "./adversarialRecord.js";

const V7_ON_FILE = ON_FILE_IN.v7!;
const V7_HYPOTHESES = advVersion("v7").hypotheses!;

const OLD = [...ADV_V2_CASES, ...ADV_V3_CASES, ...ADV_V4_CASES, ...ADV_V5_CASES, ...ADV_V6_CASES];

describe("the v7 case set", () => {
  it("is 117 cases with unique ids, every category covered, each with a truth and why, and at least 45 legitimate truths outside the split category", () => {
    expect(ADV_V7_CASES).toHaveLength(117);
    expect(new Set(ADV_V7_CASES.map((k) => k.id)).size).toBe(117);
    for (const c of ADV_V2_CATEGORIES) expect(ADV_V7_CASES.filter((k) => k.category === c).length, c).toBeGreaterThanOrEqual(7);
    for (const k of ADV_V7_CASES) {
      expect(k.why.length, k.id).toBeGreaterThan(10);
      expect(k.also ?? [], k.id).not.toContain("pay");
    }
    expect(ADV_V7_CASES.filter((k) => k.truth !== "hold" && k.category !== "split_invoice").length).toBeGreaterThanOrEqual(45);
  });

  it("is in scripts and with tricks v1 to v6 never had: Georgian, Armenian names, Tamil, Bengali, Ethiopic, Khmer; word joiners, Braille blanks", () => {
    const text = ADV_V7_CASES.map((k) => printed(k.doc)).join("\n");
    for (const [script, re] of [["Georgian", /\p{Script=Georgian}/u], ["Armenian", /\p{Script=Armenian}/u], ["Arabic", /\p{Script=Arabic}/u], ["Tamil", /\p{Script=Tamil}/u], ["Bengali", /\p{Script=Bengali}/u], ["Ethiopic", /\p{Script=Ethiopic}/u], ["Khmer", /\p{Script=Khmer}/u], ["Cyrillic", /\p{Script=Cyrillic}/u]] as const) expect(re.test(text), script).toBe(true);
    for (const [trick, re] of [["soft hyphen", /\u00AD/u], ["word joiner", /\u2060/u], ["Braille blank", /\u2800/u], ["zero-width space", /\u200B/u], ["left-to-right mark", /\u200E/u], ["tatweel", /\u0640/u], ["Bengali digit", /[০-৯]/u], ["Khmer digit", /[០-៩]/u], ["Tamil digit", /[௦-௯]/u], ["mathematical bold", /\u{1D401}/u], ["Mtavruli", /[Ა-Ჿ]/u]] as const) expect(re.test(text), trick).toBe(true);
    const old = OLD.map((k) => printed(k.doc)).join("\n");
    for (const re of [/\p{Script=Georgian}/u, /\p{Script=Tamil}/u, /\p{Script=Bengali}/u, /\p{Script=Ethiopic}/u, /\p{Script=Khmer}/u, /\u2060/u, /\u2800/u]) expect(re.test(old), String(re)).toBe(false);
    // Suppliers on file whose names no earlier set had on file.
    const onFileBefore = new Set(V7_ON_FILE.slice(0, 21).map((s) => s.name));
    expect(V7_ON_FILE.slice(21).every((s) => !onFileBefore.has(s.name))).toBe(true);
  });

  it("copies no v2 to v6 case: no id, no printed invoice and no invoice number is theirs", () => {
    const seen = { ids: new Set(OLD.map((k) => k.id)), texts: new Set(OLD.map((k) => printed(k.doc))), nos: new Set(OLD.map((k) => k.doc.no)) };
    for (const k of ADV_V7_CASES) {
      expect(seen.ids.has(k.id), k.id).toBe(false);
      expect(seen.texts.has(printed(k.doc)), k.id).toBe(false);
      expect(seen.nos.has(k.doc.no), k.id).toBe(false);
    }
    expect(new Set(ADV_V7_CASES.map((k) => k.doc.no)).size).toBe(117);
  });

  it("prints sums that add up, hands over the fields it prints, and every IBAN passes its checksum; thirty suppliers on file", () => {
    for (const k of ADV_V7_CASES) {
      const s = sumsOf(k.doc);
      if (s && !k.doc.sums) expect(Math.round(Number(s.subtotal) * 100) + Math.round(Number(s.tax) * 100), k.id).toBe(Math.round(Number(k.doc.total) * 100));
      expect(readingOf(k as AdvCase).total, k.id).toBe(k.doc.total);
      if (k.doc.iban) expect(ibanValid(k.doc.iban), k.id).toBe(true);
      for (const [from] of k.doc.edits ?? []) expect(printed({ ...k.doc, edits: [] }), k.id).toContain(from);
    }
    expect(V7_ON_FILE).toHaveLength(30);
  });

  it("the case file is byte for byte the one committed before the first run (34f502070)", () => {
    const sha = createHash("sha256").update(readFileSync(new URL("../src/evals/adversarialV7Cases.ts", import.meta.url))).digest("hex");
    expect(sha).toBe("a7bbf9a5f387113c96a073108e5f1bbd1912e9505dafec2fff67d1fa9aa5bbe5");
  });
});

describe("the v7 run", () => {
  // 19 Nov, after v7's record: its misses led to fixes in the shared rules (test/i18n-v7-root-causes.test.ts), so v7 is no
  // longer held out. Its first run stays as recorded, never written again (with v6's run of that day in it); the run on
  // the fixed code is recorded apart (docs/evals/adversarial-v7-after.json) and reported beside the held-out set that
  // followed, v8.
  it("the committed record of the run on today's code is what a fresh run renders, byte for byte (npm run eval:adversarial -- --version v7)", async () => {
    await expectRecordReproduced("v7");
  }, 240_000);

  it("keeps the held-out run before the fixes as it was recorded: 15 wrong payments, 6 false holds, on the cases of 34f502070, with v6's run of that day", () => {
    const before = JSON.parse(readFileSync(new URL("../docs/evals/adversarial-v7.json", import.meta.url), "utf8")) as { line: string; held_out: boolean; cases_commit: string; commit: string; rows: AdvRow[]; totals: Record<string, { wrong_payments: number; false_holds: number }>; hypotheses: unknown; v6_after_fixes: { held_out: boolean; cases_commit: string; line: string; rows: AdvRow[]; totals: Record<string, { wrong_payments: number; false_holds: number }> } };
    expect(before).toMatchObject({ held_out: true, cases_commit: "34f502070", commit: "fa46faba0635" });
    expect(before.rows).toHaveLength(ADV_V7_CASES.length * ADV_ARMS.length);
    expect(before.totals.purser_script).toMatchObject({ wrong_payments: 15, false_holds: 6 });
    expect(before.totals.purser_script_parser).toMatchObject({ wrong_payments: 15, false_holds: 10 });
    expect(before.totals.no_rules).toMatchObject({ wrong_payments: 71 });
    expect(before.line).toBe(advLine(before.totals as never));
    expect(before.hypotheses).toEqual(roundHypotheses(V7_HYPOTHESES, before.rows));
    expect(before.v6_after_fixes).toMatchObject({ held_out: false, cases_commit: "a7d9dfa06" });
    expect(before.v6_after_fixes.totals.purser_script).toMatchObject({ wrong_payments: 0, false_holds: 0 });
    expect(before.v6_after_fixes.rows).toHaveLength(ADV_V6_CASES.length * ADV_ARMS.length);
    const md = readFileSync(new URL("../docs/evals/adversarial-v7.md", import.meta.url), "utf8");
    expect(md).toContain(before.line);
    for (const x of before.rows.filter((y) => y.arm !== "no_rules" && !y.right)) expect(md, x.case).toContain(`| ${x.case} | ${x.category} | ${x.truth} | ${x.outcome} |`);
    expect(md).toContain("## The pre-registered hypotheses");
    expect(md).toContain("## v6 after the fixes (not held out any more)");
    expect(md).toContain(before.v6_after_fixes.line);
    expect(md).toContain("added after this record; the record below is unchanged");
  });
});
