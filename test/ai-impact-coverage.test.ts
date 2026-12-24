import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The impact assessment covers every AI feature (ISO/IEC 42001 A.5.2 to A.5.5). The audit of 24 December 2026 found ten
// features in the classification that nobody had assessed, one of which can lead to a held payment. A feature added to
// docs/compliance/ai-act-classification.md (test/ai-surfaces-classified.test.ts makes sure of that) needs its place here.
const read = (f: string) => readFileSync(`docs/compliance/${f}`, "utf8");
/** A row's name without bold and without what stands in brackets. */
const name = (row: string): string => { let depth = 0, out = ""; for (const ch of row.split(" | ")[0]!.slice(2).replaceAll("**", "")) { if (ch === "(") depth++; if (!depth) out += ch; if (ch === ")") depth--; } return out.replace(/\s+/g, " ").trim(); };
/** Rows where no model of Purser's makes an output; the assessment says so in words. */
const NO_MODEL = ["Autopilot", "MCP server, WebMCP, agent API and A2A agent cards", "Pilot requests", "Cloudflare AI Gateway"];
const slug = (h: string) => h.toLowerCase().replace(/[^a-z0-9 -]/g, "").trim().replaceAll(" ", "-");

const page = read("ai-act-classification.md"), assessment = read("ai-impact-assessment.md");
const table = page.slice(page.indexOf("## The classification"), page.indexOf("### Files that call a model"));
const features = table.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| Agent or feature")).map(name);
const index = new Map([...assessment.matchAll(/^\| ([^|]+) \| \[[^\]]+\]\(#([a-z0-9-]+)\) \|$/gm)].map((m) => [m[1]!, m[2]!]));

describe("the AI impact assessment", () => {
  it("has a place for every AI feature the classification names", () => {
    expect(features.length).toBeGreaterThan(20);
    for (const n of NO_MODEL) expect(features, n).toContain(n);
    expect(features.filter((f) => !index.has(f) && !NO_MODEL.includes(f))).toEqual([]);
    expect([...index.keys()].filter((f) => !features.includes(f)), "a row for a feature that is gone").toEqual([]);
  });

  it("and each place holds at least one scored risk", () => {
    const parts = new Map(assessment.split(/^## /m).slice(1).map((s) => [slug(s.split("\n")[0]!), s]));
    for (const [feature, at] of index) expect(parts.get(at) ?? "", `${feature}: #${at}`).toMatch(/\| [1-3]×[1-3] = \d \|/);
  });

  it("names each feature of the added sections in its own risk", () => {
    const own = assessment.split("## Added 24 December 2026")[1]!.split("\n## ")[0]!;
    for (const [feature, at] of index) if (at === "added-24-december-2026") expect(own, feature).toContain(`| ${feature.replace(" behind /inbox", "")}:`);
  });
});
