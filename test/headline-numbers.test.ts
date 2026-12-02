// One set of headline numbers (site audit, 2 Dec: Home, the README, /security and /proof showed 48, 55 and "37 of 39"
// attacks, 111 and 24 Claude decisions, and "All 60 / 66 / 894"). Each headline figure has one definition, read from
// its record, and the same words wherever it is shown:
//   attacks  the zero-trust harness's attacks on the payment path (docs/zero-trust/report.json):
//            "<N> attacks on the payment path stopped", money moved in <M>
//   Claude   the 20 Nov long run (docs/demo/long-run.json): "<N> decisions by Claude in the 20 Nov long run"; the main
//            run's own count only under that run's name
//   checks   verify-all's latest report; transfers, /try's PAID transfers (the evidence wall's tiles)
// and no figure reads "All <N>": the number, with the label saying what each counts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { homePage } from "../src/redesign/home.js";
import { proofPage } from "../src/redesign/proof.js";
import { securityPage } from "../src/redesign/security.js";
import { heroStats } from "../src/redesign/heroWave.js";
import { longRun } from "../src/redesign/run.js";
import { builtOnItems } from "../src/redesign/partners.js";
import { committedWall } from "../src/redesign/evidenceWall.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const zt = JSON.parse(read("docs/zero-trust/report.json")) as { attacks_run: number; attacks_stopped: number; attacks_where_money_moved: number };
const lr = longRun()!;
const text = (html: string) => html.replace(/<script\b[\s\S]*?<\/script[^>]*>/gi, " ").replace(/<style\b[\s\S]*?<\/style[^>]*>/gi, " ").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;|\u00a0/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " "); // &amp; last: nothing decoded twice
// /proof's chart of every red-team run is that suite's history, titled as such; its table cells run into each other here.
const withoutRedTeamChart = (html: string) => html.replace(/<figure[^>]*id="chart-redteam"[\s\S]*?<\/figure>/, " ");
const PAGES: [string, string][] = [["home", text(homePage())], ["proof", text(withoutRedTeamChart(proofPage()))], ["security", text(securityPage())], ["README", read("README.md").replace(/\s+/g, " ")]];

describe("one set of headline numbers", () => {
  it("Home's three stats: checks, sandbox transfers and the zero-trust attacks, in the canonical words", () => {
    const s = heroStats();
    expect(s.map((x) => x.words)).toEqual(["checks re-run from the records, 0 failed", "Airwallex sandbox transfers PAID from the public /try", "attacks on the payment path stopped, money moved in 0"]);
    expect(s[2]!.value).toBe(String(zt.attacks_stopped));
    expect(s[2]!.rec).toBe("docs/zero-trust/report.json");
    expect(zt.attacks_where_money_moved).toBe(0);
  });

  for (const [name, t] of PAGES) {
    it(`${name}: every "attacks on the payment path stopped" is the zero-trust report's figure, and every other count of attacks says which run`, () => {
      const figs = [...t.matchAll(/(\d[\d,]*) (?:of \d+ )?attacks on the payment path stopped/g)].map((m) => m[1]);
      if (name !== "README") expect(figs.length, name).toBeGreaterThan(0);
      expect({ name, figs: [...new Set(figs)] }).toEqual({ name, figs: figs.length ? [String(zt.attacks_stopped)] : [] });
      // A number of attacks stopped always says which: the payment path (the headline), or a named red-team run.
      const loose = [...t.matchAll(/\b\d+ attacks stopped\b(?! in the red team's)/g)].map((m) => t.slice(Math.max(0, m.index! - 40), m.index! + 50));
      expect({ name, loose }).toEqual({ name, loose: [] });
    });

    it(`${name}: Claude's decisions are the long run's, named the same way; the main run's only under its name`, () => {
      const off = [...t.matchAll(/(\d+) decisions by Claude(?! in the main run)/g)].filter((m) => !(m[1] === String(lr.byClaude) && t.startsWith(" in the 20 Nov long run", m.index! + m[0].length)))
        .map((m) => t.slice(Math.max(0, m.index! - 40), m.index! + 60));
      expect({ name, off }).toEqual({ name, off: [] });
    });

    it(`${name}: no figure reads "All <N>"`, () => {
      const hits = [...t.matchAll(/\bAll \d[\d,]*\b(?! (?:Oct|Nov|Dec)\b)/g)].map((m) => t.slice(Math.max(0, m.index! - 30), m.index! + 40));
      expect({ name, hits }).toEqual({ name, hits: [] });
    });
  }

  it("the footer's Built on names Claude by the long run, in the same words", () => {
    expect(builtOnItems().find((x) => x.name === "Claude")!.proof).toBe(`${lr.byClaude} decisions by Claude in the 20 Nov long run`);
  });

  it("the evidence wall's figures are numbers or partial counts, never 'All N'", () => {
    const figs = (committedWall()?.groups ?? []).flatMap((g) => g.tiles.map((x) => x.fig));
    expect(figs.length).toBeGreaterThan(20);
    expect(figs.filter((f) => /^All\b/.test(f))).toEqual([]);
  });
});
