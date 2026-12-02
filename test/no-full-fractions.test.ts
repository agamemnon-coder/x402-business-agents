// Standing rule (13 Nov, judge panel): a count of a whole never reads as a fraction on a page ("24 of 24", "2/2"); it
// says "all 24" or "both" (countOf in src/redesign/ui.ts). A real partial count ("3 of 4") stays. Renders every page the
// relay serves (buildPages) and fails on any N of N or N/N in the text a reader sees (scripts, styles and markup removed).
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { countOf, countWords } from "../src/redesign/ui.js";

const visible = (html: string) => html.replace(/<style\b[\s\S]*?<\/style[^>]*>/gi, " ").replace(/<script\b[\s\S]*?<\/script[^>]*>/gi, " ").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;|\u00a0/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const FULL = [/\b(\d[\d,]*) of \1\b/g, /\b(\d[\d,]*)\/\1\b/g];

describe("no N/N fraction on any page", () => {
  const pages = Object.entries(buildPages() as unknown as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string" && /<(html|main|body)\b/i.test(e[1]));
  it("renders the pages", () => expect(pages.length).toBeGreaterThan(10));
  for (const [name, html] of pages) {
    it(name, () => {
      // The one exception (15 Nov, the Airwallex API trail's brief): /airwallex/calls states its hash checks as
      // "N of N transfers carry the signed hash", the checks it re-runs, not a count of a whole in prose.
      const t = visible(html).replace(/\b\d+ of \d+ (?:batch )?transfers carry the signed (?:batch )?hash\b/g, "");
      const hits = FULL.flatMap((re) => [...t.matchAll(re)].map((m) => t.slice(Math.max(0, m.index! - 40), m.index! + m[0].length + 40)));
      expect(hits).toEqual([]);
    });
  }
});

describe("countOf", () => {
  it("says the number, both, or the partial count", () => {
    // 2 Dec (site audit): a whole count as a figure is the number alone, never "All 24"; in a sentence "all 130".
    expect([countOf(24, 24), countOf(2, 2), countOf(3, 4), countOf(130, 130, true), countOf(2, 2, true)]).toEqual(["24", "Both", "3 of 4", "all 130", "both"]);
    expect([countWords("5 of 5", true), countWords("3 of 4"), countWords("PAID")]).toEqual(["all 5", "3 of 4", "PAID"]);
  });
});
