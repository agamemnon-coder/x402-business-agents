// What the Growth desk may say about Purser (src/growth/claims.ts): every line's record is committed and still holds the
// passage the line rests on; the figures are the records' own; the week's drafts carry a record for every line and pass
// the same checker as a message; a draft with a made-up claim is refused. And the owner's profile file parses.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ATTACKS_FACT, CLAIMS, MONEY_FACT, recordUrl } from "../src/growth/claims.js";
import { contentRefusals, mergedWork, mondayOf, themeOfWeek, weekDrafts } from "../src/growth/content.js";
import { PROFILE } from "../src/growth/profile.js";
import { wordRefusals } from "../src/growth/rules.js";
import { THEMES } from "../src/growth/themes.js";

const flat = (s: string) => s.replace(/\*\*/g, "").replace(/\s+/g, " ");
const WORK = mergedWork(readFileSync("CHANGELOG.md", "utf8"));

describe("the lines about Purser", () => {
  it("each rest on a passage that is in its committed record", () => {
    for (const c of CLAIMS) {
      expect(existsSync(c.record), c.record).toBe(true);
      expect(flat(readFileSync(c.record, "utf8")), `${c.id}: ${c.record} no longer says so`).toContain(c.proof);
      expect(recordUrl(c.record)).toBe(`https://github.com/agamemnon-coder/x402-business-agents/blob/main/${c.record}`);
      if (!c.proof) expect(c.id).toBe("attacks");
    }
  });
  it("take the attack figure from its record, and the pilot's from the code that runs it", () => {
    const attacks = CLAIMS.find((c) => c.id === "attacks")!;
    expect(attacks.record).toBe(ATTACKS_FACT.record);
    expect(attacks.en).toContain(ATTACKS_FACT.value);
    expect(attacks.nl).toContain(ATTACKS_FACT.value.split(" ")[0]!);
    expect(MONEY_FACT.value).toMatch(/test money only.*no customer yet/);
    // The figures a line names are in its proof, or in the record's own fact.
    for (const c of CLAIMS) for (const n of c.en.match(/\d+/g) ?? []) expect(c.proof + ATTACKS_FACT.value, c.id).toContain(n);
  });
  it("say the same figures in Dutch as in English", () => {
    for (const c of CLAIMS) expect(c.nl.match(/\d+/g) ?? [], c.id).toEqual(c.en.match(/\d+/g) ?? []);
  });
});

describe("the week's drafts", () => {
  it("are a post, an outline and an answer idea for every theme, each line on the list, each with its records", () => {
    for (const t of THEMES) {
      const drafts = weekDrafts(t, null, WORK);
      expect(drafts.map((d) => d.kind)).toEqual(["post", "article", "answer"]);
      for (const d of drafts) {
        expect(contentRefusals(d), `${t.id} ${d.kind}`).toEqual([]);
        expect(d.sources.length).toBeGreaterThanOrEqual(3);
        for (const s of d.sources) expect(s.url).toMatch(/^https:\/\/github\.com\/agamemnon-coder\/x402-business-agents\/(blob\/main|pull)\//);
      }
    }
  });
  it("are refused with a claim no record backs, or without the test-money line", () => {
    const [post] = weekDrafts(THEMES[0]!, null, []);
    expect(contentRefusals({ ...post!, text: `${post!.text}\n\nPurser saves finance teams 12 hours a week.` }).length).toBeGreaterThan(1);
    expect(contentRefusals({ ...post!, text: THEMES[0]!.question }).map((r) => r.why)).toEqual(["Say that Purser runs on test money only."]);
    expect(contentRefusals({ ...post!, sources: [] }).length).toBe(1);
  });
  it("name merged work by its pull request's title, never a branch's name", () => {
    expect(WORK.length).toBeGreaterThan(0);
    for (const w of WORK) { expect(w.title).toContain(" "); expect(w.title).not.toMatch(/^claude\//); expect(w.url).toMatch(/\/pull\/\d+$/); }
  });
  it("belong to a Monday, and the theme changes from week to week", () => {
    expect(mondayOf(Date.parse("2026-12-21T00:00:00Z"))).toBe("2026-12-21");
    expect(mondayOf(Date.parse("2026-12-27T23:59:59Z"))).toBe("2026-12-21");
    expect(themeOfWeek("2026-12-28", [themeOfWeek("2026-12-21", []).id]).id).not.toBe(themeOfWeek("2026-12-21", []).id);
  });
  it("have questions and headings that claim nothing", () => {
    for (const t of THEMES) for (const s of [t.question, t.answer, ...t.headings]) { expect(s).toMatch(/\?$/); expect(wordRefusals(s, { known: "" }), s).toEqual([]); }
  });
});

describe("the owner's profile file", () => {
  it("parses, and asks what docs/growth/growth-desk.md says", () => {
    expect(PROFILE.criteria.map((c) => c.id)).toEqual(["europe", "size", "invoices", "finance", "currencies", "airwallex"]);
    const page = readFileSync("docs/growth/growth-desk.md", "utf8");
    for (const c of PROFILE.criteria) expect(page).toContain(c.label);
  });
});
