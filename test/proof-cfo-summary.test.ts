// /proof opens with five lines for a CFO (site audit, 2 Dec): what it proves, what ran, what was attacked, what it does
// not prove, how to check. Each figure is the evidence wall's tile, in its own words and with its record; the summary
// comes before everything else in <main>, the rest of /proof below it.
import { describe, expect, it } from "vitest";
import { proofPage } from "../src/redesign/proof.js";
import { cfoSummaryLines, CFO_SUMMARY_HEAD, CFO_SUMMARY_ID } from "../src/redesign/proofCfo.js";
import { committedWall } from "../src/redesign/evidenceWall.js";

const text = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

describe("/proof's CFO summary", () => {
  const html = proofPage();
  const main = /<main[^>]*>([\s\S]*)<\/main>/.exec(html)![1]!;

  it("is first in <main>, five lines under its heading", () => {
    expect(main.trimStart().startsWith(`<section class="pcfo" id="${CFO_SUMMARY_ID}"`)).toBe(true);
    const block = /<section class="pcfo"[\s\S]*?<\/section>/.exec(main)![0];
    expect(text(/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(block)![1]!)).toBe(CFO_SUMMARY_HEAD);
    expect([...block.matchAll(/<li class="pcfo-([a-z]+)"/g)].map((m) => m[1])).toEqual(["proves", "ran", "attacked", "not", "check"]);
  });

  it("says each figure as its wall tile says it, with the tile's record", () => {
    const tiles = new Map((committedWall()?.groups ?? []).flatMap((g) => g.tiles.map((t) => [t.key, t] as const)));
    const lines = Object.fromEntries(cfoSummaryLines().map((l) => [l.key, l]));
    const said = (key: string) => `${tiles.get(key)!.fig} ${tiles.get(key)!.label}`;
    expect(text(lines.proves!.html)).toContain(said("try-cent"));
    expect(text(lines.ran!.html)).toContain(said("try-transfers"));
    expect(text(lines.ran!.html)).toContain(said("claude-main"));
    expect(text(lines.attacked!.html)).toContain(said("zero-trust"));
    expect(text(lines.check!.html)).toContain(said("verify-all"));
    expect(lines.attacked!.rec).toBe(tiles.get("zero-trust")!.rec);
  });

  it("says what it does not prove, and links what is not finished", () => {
    const not = cfoSummaryLines().find((l) => l.key === "not")!;
    expect(text(not.html)).toMatch(/No real money, no customers, no independent security review/);
    expect(not.html).toContain('href="security#not-finished"');
  });
});
