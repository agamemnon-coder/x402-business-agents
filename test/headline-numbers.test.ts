// One set of headline numbers (site audit, 2 Dec: Home, the README, /security and /proof showed 48, 55 and "37 of 39"
// attacks, 111 and 24 Claude decisions, and "All 60 / 66 / 894"). Each headline figure has one definition, read from
// its record, and the same words wherever it is shown:
//   attacks  the red team's newest full run (src/redesign/redTeamRecord.ts; 21 Dec 2026, the owner: one count of attacks
//            on every page). The zero-trust harness is another test: a page that shows its count names it as such
//   Claude   the 20 Nov long run (docs/demo/long-run.json): "<N> decisions by Claude in the 20 Nov long run"; the main
//            run's own count only under that run's name
//   checks   verify-all's latest report (the evidence wall's tile)
// and no figure reads "All <N>": the number, with the label saying what each counts.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { homePage } from "../src/redesign/home.js";
import { proofPage } from "../src/redesign/proof.js";
import { securityPage } from "../src/redesign/security.js";
import { redTeamRun } from "../src/redesign/redTeamRecord.js";
import { longRun } from "../src/redesign/run.js";
import { builtOnItems } from "../src/redesign/partners.js";
import { committedWall } from "../src/redesign/evidenceWall.js";
import { mutation, supplyChain } from "../src/redesign/securityEvidence.js";
import { READ_TOOLS } from "../cloud/src/claude/mcp.js";
import { connectionsCatalogue } from "../cloud/src/connections.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const zt = JSON.parse(read("docs/zero-trust/report.json")) as { attacks_run: number; attacks_stopped: number; attacks_where_money_moved: number };
const rt = redTeamRun(), lr = longRun()!;
const text = (html: string) => html.replace(/<script\b[\s\S]*?<\/script[^>]*>/gi, " ").replace(/<style\b[\s\S]*?<\/style[^>]*>/gi, " ").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;|\u00a0/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " "); // &amp; last: nothing decoded twice
// /proof's chart of every red-team run is that suite's history, titled as such; its table cells run into each other here.
const withoutRedTeamChart = (html: string) => html.replace(/<figure[^>]*id="chart-redteam"[\s\S]*?<\/figure>/, " ");
const PAGES: [string, string][] = [["home", text(homePage())], ["proof", text(withoutRedTeamChart(proofPage()))], ["security", text(securityPage())], ["README", read("README.md").replace(/\s+/g, " ")]];

describe("one set of headline numbers", () => {
  it("the attacks are the newest full run's: every one of them named, stopped before money moved", () => {
    expect(rt.attacks).toHaveLength(rt.run);
    expect(rt.stopped).toBe(rt.run);
    expect(PAGES.find(([n]) => n === "home")![1]).toContain(`${rt.run} attacks.`);
    expect(PAGES.find(([n]) => n === "security")![1]).toContain(`${rt.run} attacks were stopped before money moved`);
    expect(PAGES.find(([n]) => n === "README")![1]).toContain(`${rt.stopped} of ${rt.run} attacks stopped before money moved`);
  });

  for (const [name, t] of PAGES) {
    it(`${name}: a count of attacks is the newest red-team run's, and the zero-trust harness's only under its name`, () => {
      const near = (m: RegExpMatchArray) => t.slice(Math.max(0, m.index! - 60), m.index! + 140);
      // Any count of attacks: the headline run's own, or one whose words say which other test it is.
      const loose = [...t.matchAll(/\b(\d[\d,]*)(?: of (\d+))?(?: \1)? (?:red-team )?attacks\b/g)].filter((m) => m[1] !== String(rt.run) && !/zero-trust harness|on the (?:public|demo's|\/try) API|Claude invented|in the threat model|against the agent loop|held-out|red team's|October|20 Nov|19 Nov/.test(near(m))).map(near);
      expect({ name, loose }).toEqual({ name, loose: [] });
      for (const m of t.matchAll(new RegExp(`\\b${zt.attacks_run} (?:of ${zt.attacks_run} )?attacks\\b`, "g"))) expect(near(m)).toMatch(/zero-trust harness/);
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

  // Numbers audit, 2 Dec: /connections said "14 read tools" (the 14 Nov deployment's count) while the server lists 15.
  it("the MCP server's read tools: every present-tense count is the server's own list", () => {
    const n = READ_TOOLS.length;
    // The catalogue speaks to owners and names no count (22 Dec); the guide it links to does.
    const mcp = connectionsCatalogue("https://example.test").connections.find((c) => c.name.startsWith("MCP server"))!;
    expect(mcp.doc).toMatch(/docs\/connect-any-ai\.md$/); expect(read("docs/connect-any-ai.md")).toContain(`at \`/mcp\` with ${n} read tools`);
    expect(read("docs/mcp.md")).toContain(`RD["${n} read tools<br/>resources, prompts"]`);
    expect(read("docs/enterprise.md")).toContain(`**MCP connector:** ${n} read tools`);
    expect(read("docs/agentic-banking.md")).toContain(`Purser Cloud's \`/mcp\`: ${n} read tools`);
  });

  // Numbers audit, 2 Dec: docs/evidence/README.md's "At a glance" still read the 15 Nov verification, 56 Airwallex
  // endpoints, a red team with 2 FAIL and fuzzing with 4 failed; each line now says its record's figures.
  it("docs/evidence/README.md states each set's figures as its record has them", () => {
    const ev = read("docs/evidence/README.md");
    const ver = JSON.parse(read("docs/evidence/verification-2026-11-20.json")) as { summary: string };
    const [first, ...rest] = ver.summary.split(", ");
    expect(ev).toContain(`| **${first}**, ${rest.join(", ")} (20 Nov`);
    const awx = (JSON.parse(read("docs/evidence/airwallex-api-coverage.json")) as { totals: { endpoints: number; live: number; testedOnly: number; codeOnly: number } }).totals;
    expect(ev).toContain(`${awx.endpoints} endpoints the code calls; ${awx.live} in a committed sandbox run record, ${awx.testedOnly} named only by tests, ${awx.codeOnly} in the code only`);
    const rt = (JSON.parse(read("docs/evidence/redteam-api.json")) as { totals: { attacks: number; pass: number; fail: number; error: number } }).totals;
    expect(ev).toContain(`${rt.attacks} attacks, ${rt.pass} PASS, ${rt.fail} FAIL, ${rt.error} ERROR`);
    const fz = (JSON.parse(read("docs/evidence/fuzzing.json")) as { totals: { properties: number; runs: number; passed: number; failed: number } }).totals;
    const fuzzWords = `${fz.properties} properties, ${fz.runs.toLocaleString("en-US")} runs, ${fz.passed} held, ${fz.failed} failed`;
    expect(ev).toContain(fuzzWords);
    expect(read("docs/security/SECURITY-MAPPING.md")).toContain(`${fz.runs.toLocaleString("en-US")} runs, ${fz.passed} properties held, ${fz.failed} failed`);
    // C16 counts Harden-Runner as the workflows have it (it said "every CI job (egress audit, not block)").
    const sc = supplyChain(), blocking = readdirSync(new URL("../.github/workflows/", import.meta.url)).filter((f) => /\.ya?ml$/.test(f))
      .reduce((n, f) => n + (read(`.github/workflows/${f}`).match(/^\s*egress-policy:\s*block\b/gm) ?? []).length, 0);
    expect(read("docs/security/SECURITY-MAPPING.md")).toContain(`| C16 | Harden-Runner on ${sc.hardened} of ${sc.jobs} CI jobs (not on Windows or macOS): egress blocked to a list of hosts in ${blocking}, audited in the rest |`);
    const mu = mutation();
    expect(ev).toContain(`every behaviour change caught, ${mu.caught.toLocaleString("en-US")} of ${mu.killable.toLocaleString("en-US")}`);
  });

  // Numbers audit, 2 Dec: JUDGES.md's "on main now" column still named v1.6.0 and 218 run records after v1.7.0.
  it("JUDGES.md's column for main names this version and counts docs/runs/ as it is", () => {
    const j = read("JUDGES.md");
    const v = (JSON.parse(read("package.json")) as { version: string }).version;
    expect(j).toContain(`On \`main\` now ([\`v${v}\`](docs/releases/v${v}.md),`);
    const runs = readdirSync(new URL("../docs/runs/", import.meta.url)).length;
    expect(j).toMatch(new RegExp(`\\| Files in \`docs/runs/\` \\(run records\\) \\| \\d+ \\| ${runs} \\|`));
  });

  it("the evidence wall's figures are numbers or partial counts, never 'All N'", () => {
    const figs = (committedWall()?.groups ?? []).flatMap((g) => g.tiles.map((x) => x.fig));
    expect(figs.length).toBeGreaterThan(20);
    expect(figs.filter((f) => /^All\b/.test(f))).toEqual([]);
  });
});
