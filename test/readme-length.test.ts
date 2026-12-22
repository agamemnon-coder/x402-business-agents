// Jury panel, 15 Nov: "the README is 6,255 words". About 2,500 since: the first screen as #374 made it, the quick start,
// verify-it-yourself and what is live and what is simulated stay; the long sections are docs/ files, one line each.
// 13 Dec 2026: a two-minute front page; the rest in docs/readme-in-full.md.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { README_IN_FULL, readmeInFull } from "../scripts/readme-in-full.js";
import { README_DOCS, movedBody, readmeFull } from "./readmeFull.js";

const README = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

describe("the README, short (15 Nov)", () => {
  // 13 Dec 2026 (Max, before sending Purser to judges, Visa and pilot companies: "the README is a mess", 430 lines and
  // about 6,600 words): a front page read in two minutes; what it said beyond that is docs/readme-in-full.md.
  // Since the pictures (13 Dec 2026, later), the words a reader reads: the prose, not the pictures' tags and alt texts.
  it("is a two-minute read: at most 1,800 words, down from about 6,600", () => {
    expect(words(README.replace(/<[^>]+>/g, " ").replace(/\]\([^)]*\)/g, "]"))).toBeLessThanOrEqual(1800);
  });

  it("keeps the quick start, verify-it-yourself, Built with and what's live and what's simulated in the README itself", () => {
    for (const h of ["## Verify it yourself in 3 commands", "## Built with", "## What is not finished"]) expect(README).toContain(`\n${h}\n`);
    // 22 Dec 2026: a list, one line each, what ran live and what was simulated beside the name; the runs one click away.
    for (const n of ["Airwallex", "Alta", "Visa", "Claude", "T:0"]) expect(README).toMatch(new RegExp(`\\n- \\*\\*${n}\\*\\*[^:\\n(]*\\([^)]*live (?:calls|transactions)[^)]*\\): `));
    expect(README).toContain("](docs/runs/README.md)");
    expect(README).toMatch(/\n> \*\*Test money only\.\*\* Live: [^\n]+ Simulated: [^\n]+\n/);
    expect(README).toContain("](docs/in-depth.md#whats-live-whats-simulated-run-by-run)");
    // "Try it in 2 minutes" and the judges' table are in the README in full, which the README links.
    const full = readmeInFull();
    expect(full).toContain("\n## Try it in 2 minutes\n");
    expect(full).toContain("\n| **For judges:** the four things every entry shows");
    expect(README).toContain(`](${README_IN_FULL})`);
  });

  // 19 Nov 2026: under its heading (Kit 11, Airwallex at the centre) or in its row of the "More" table (the rest); since
  // 13 Dec 2026 in docs/readme-in-full.md, which holds what the README said.
  it("links each moved section's file once, under its heading or in its row of More, and each file holds the words the README had", () => {
    const full = readmeInFull();
    for (const f of README_DOCS) {
      expect({ f, there: existsSync(new URL(`../${f}`, import.meta.url)) }).toEqual({ f, there: true });
      expect({ f, links: full.split(`](${f})`).length - 1 }).toEqual({ f, links: 1 });
      expect(movedBody(f).length).toBeGreaterThan(100);
    }
    expect(words(readmeFull())).toBeGreaterThan(6000);
  });
});
