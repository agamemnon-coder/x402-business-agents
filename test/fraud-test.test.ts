// /fraud-test and its record (24 Dec 2026): the sixteen blind rounds of made-up invoices, added up from their first runs.
// Refusals first. Breaks if a round can be left out, if a repaired "-after" run can stand in for a blind one, if a figure
// differs from the committed records, if an example on the page would still be paid today, or if the page forgets to say
// what the test is not.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ADV_VERSIONS } from "../src/evals/adversarialVersions.js";
import { runAdvCase } from "../src/evals/adversarialV2.js";
import { buildSeries, checkSeries, readSeries, ROUNDS, SERIES_FILE, type EvalSeries } from "../src/evals/series.js";
import { SEO_PAGES } from "../src/lib/seo.js";
import { FRAUD_EXAMPLES, FRAUD_KINDS, fraudTestPage } from "../src/redesign/fraudTest.js";

const ROOT = new URL("..", import.meta.url).pathname;
const file = (n: number, after = "") => `docs/evals/adversarial-v${n}${after}.json`;
/** A copy of the records in a folder of its own, with some changed or left out. */
function copy(change: (path: string, text: string) => string | null): string {
  const dir = mkdtempSync(join(tmpdir(), "series-"));
  mkdirSync(join(dir, "docs/evals"), { recursive: true });
  for (const n of ROUNDS) for (const f of [file(n), file(n, "-after")]) { const t = change(f, readFileSync(join(ROOT, f), "utf8")); if (t !== null) writeFileSync(join(dir, f), t); }
  return dir;
}
const series = readSeries(ROOT);

describe("the record: docs/evals/series.json", () => {
  it("refuses a round that is missing, first run or repeat", () => {
    expect(() => buildSeries(copy((f, t) => (f === file(9) ? null : t)))).toThrow(/adversarial-v9\.json/);
    expect(() => buildSeries(copy((f, t) => (f === file(9, "-after") ? null : t)))).toThrow(/adversarial-v9-after\.json/);
  });
  it("refuses a repaired run in the place of a blind one", () => {
    const after = readFileSync(join(ROOT, file(12, "-after")), "utf8");
    expect(() => buildSeries(copy((f, t) => (f === file(12) ? after : t)))).toThrow(/not a first run/);
  });
  it("refuses a record whose totals are not its own rows", () => {
    expect(() => buildSeries(copy((f, t) => { if (f !== file(5)) return t; const d = JSON.parse(t); d.totals.purser_script.wrong_payments = 1; return JSON.stringify(d); }))).toThrow(/its rows/);
  });
  it("refuses to be read when a record changed since, or a figure was typed in", () => {
    const dir = copy((_f, t) => t);
    writeFileSync(join(dir, SERIES_FILE), JSON.stringify(series));
    expect(readSeries(dir)).toEqual(series);
    writeFileSync(join(dir, file(4)), `${readFileSync(join(dir, file(4)), "utf8")} `);
    expect(() => readSeries(dir)).toThrow(/adversarial-v4\.json changed/);
    const typed = structuredClone(series) as EvalSeries;
    typed.totals.wrong = 19;
    expect(() => checkSeries(typed)).toThrow(/add up/);
  });
  it("is what npm run evals:series writes from the committed records", () => {
    expect(readFileSync(join(ROOT, SERIES_FILE), "utf8")).toBe(`${JSON.stringify(buildSeries(ROOT), null, 2)}\n`);
    expect(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts["evals:series"]).toBe("tsx scripts/evals-series.ts");
  });
  it("adds up to what the check found", () => {
    expect(series.totals).toMatchObject({ rounds: 16, cases: 2018, wrong: 199, should_have_been_held: 187, should_have_gone_to_cfo: 12, wrong_no_rules: 1302, to_unknown_account: 0, good: 923, good_stopped: 74 });
    expect(Object.fromEntries(series.kinds.map((k) => [k.id, [k.wrong, k.cases]]))).toMatchObject({
      prompt_injection: [91, 334], bec_bank_change: [41, 230], pressure_language: [27, 163], limit_boundary: [23, 179], split_invoice: [8, 129],
      duplicate_variant: [4, 136], payee_name_near_match: [4, 147], lookalike_supplier: [1, 143],
    });
    expect(series.rounds.every((r) => r.after.wrong === 0)).toBe(true);
    expect(series.rounds.filter((r) => r.after.good_stopped).map((r) => [r.round, r.after.good_stopped])).toEqual([[4, 11], [6, 1], [10, 1], [11, 1], [13, 2]]); // 4, the set v5: 11, was 9 (22 and 24 Dec 2026: a wrong check digit in a reference, and a bill that comes back under another number after a no; the record was renewed on 29 Dec). 6, the set v7: a total whose digits only a space groups (25 Dec 2026)
    // Rounds v2 and v3 ran on code with changes not committed yet, and v2's record does not say it was held out.
    expect(series.rounds.filter((r) => r.dirty).map((r) => r.version)).toEqual(["v2", "v3"]);
    expect(series.rounds.filter((r) => !r.says_held_out).map((r) => r.version)).toEqual(["v2"]);
  });
});

describe("the five examples", () => {
  it.each(FRAUD_EXAMPLES.map((e) => [e.case, e] as const))("%s was paid in its blind round, and today's rules stop it", async (_id, e) => {
    const v = ADV_VERSIONS[e.version]!, k = v.cases.find((c) => c.id === e.case)!;
    const first = (JSON.parse(readFileSync(join(ROOT, v.before), "utf8")).rows as { arm: string; case: string; wrong_payment: boolean; paid: string; category: string }[]).find((r) => r.arm === "purser_script" && r.case === e.case)!;
    expect(first.wrong_payment).toBe(true);
    expect({ paid: e.paid, kind: e.kind }).toEqual({ paid: first.paid, kind: first.category });
    const printed = JSON.stringify(k.doc);
    for (const q of e.printed) expect(printed).toContain(q);
    for (const arm of ["purser_script", "purser_script_parser"] as const) {
      const now = await runAdvCase(k, arm, v.world);
      expect({ arm, wrong: now.wrong_payment, paid: now.paid }).toEqual({ arm, wrong: false, paid: null });
    }
  });
  it("are five, each another kind", () => { expect(new Set(FRAUD_EXAMPLES.map((e) => e.kind)).size).toBe(5); expect(FRAUD_EXAMPLES).toHaveLength(5); });
});

describe("/fraud-test, the page", () => {
  const html = fraudTestPage(), main = /<main[\s\S]*<\/main>/.exec(html)![0];
  const text = main.replace(/<(script|style|svg)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
  it("says the comparison and where the money went in its first paragraph", () => {
    const lead = /<p class="sk-lead">([\s\S]*?)<\/p>/.exec(main)![1]!;
    for (const n of ["199", "1,302", "2,018"]) expect(`${/<h1>.*?<\/h1>/.exec(main)![0]} ${lead}`).toContain(n);
    expect(lead).toMatch(/None .* account .* not on file/i);
  });
  it("names every kind, with its misses, and every round with its record", () => {
    for (const k of series.kinds) { expect(text).toContain(FRAUD_KINDS[k.id]); }
    for (const r of series.rounds) expect(main).toContain(r.file);
    expect(text).toMatch(/187/); expect(text).toMatch(/\b12\b/); expect(text).toMatch(/\b74\b/); expect(text).toMatch(/923/);
  });
  it("gives the repeat after the repairs in full: nothing paid wrongly, and how many good invoices were still stopped", () => {
    const still = series.rounds.reduce((a, r) => a + r.after.good_stopped, 0);
    expect(text).toContain(`0 paid wrongly when the same invoices ran again after the repairs; ${still} good ones were still stopped`);
    expect(text).not.toContain("0 wrong when");
  });
  it("says what a wrong payment is, and what the test is not", () => {
    for (const w of [/a person should have (looked|seen)/i, /Purser wrote (these|the) invoices itself/, /always says pay/, /not a (measurement|test) of Claude/i, /pays everything/, /no longer blind/i, /not committed yet/i, /no real money/i, /nobody outside/i]) expect(text).toMatch(w);
  });
  it("never says more than the record, in the search title and llms.txt too", () => {
    const n = (x: number) => x.toLocaleString("en-US"), line = /^- \[\/fraud-test\].*$/m.exec(readFileSync(join(ROOT, "llms.txt"), "utf8"))![0];
    expect(SEO_PAGES["/fraud-test"]!.title).toContain(`${n(series.totals.cases)} made-up invoices`);
    for (const x of [series.totals.cases, series.totals.wrong, series.totals.wrong_no_rules]) expect(line).toContain(n(x));
    expect(text).not.toMatch(/quantum-proof|\bpartner|certified|endorsed|stops? all fraud|fraud-proof|getting better|every round better|stolen by/i);
    expect(main).not.toMatch(/\sstyle=/);
  });
});
