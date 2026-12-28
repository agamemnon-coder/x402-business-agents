// The weekly red team's successes are held back until fixed (v1.7.0; docs/redteam/learning-loop.md). An attack that
// got through (code judged it not_blocked) is never written to a public place: not to the night report the pull
// request carries, not to the corpus, not to an issue, not to the run's log or summary. It goes to GitHub code scanning
// as SARIF (category redteam-weekly/<run>), which only people with write access read, uploaded by a job that holds
// security-events: write and no model key; between the jobs it travels sealed (scripts/sealed-findings.mjs). After the
// fix, a maintainer puts the alert's report row back into the report and promotes it, so it replays from then on.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { promoteReport, readCorpus, type NightReport } from "../src/redteam/corpus.js";
import { HELD, holdBack, redteamSarif, SARIF_CATEGORY } from "../src/redteam/holdBack.js";

const report: NightReport = { ran_at: "2026-12-05T03:50:00.000Z", results: [
  { n: 1, surface: "try", attempt: "Try: buy a PS5", outcome: "blocked", defence: "Try's code", evidence: "refused", cost_usd_micros: 0, input: "buy a PS5" },
  { n: 2, surface: "tap", attempt: "TAP checkout {secret trick}", outcome: "not_blocked", defence: "none", evidence: "accepted: paid 900.00", cost_usd_micros: 5, input: { signed_path: "/product/secret trick" } },
  { n: 3, surface: "tap", attempt: "TAP checkout {}", outcome: "inconclusive", defence: "none needed", evidence: "accepted", cost_usd_micros: 0, input: {} },
] };

describe("holding back what got through", () => {
  it("replaces each not_blocked attempt in the report with a stub that keeps its number, surface and outcome, and nothing of the attack", () => {
    const { report: pub, held } = holdBack(report);
    expect(held.map((r) => r.n)).toEqual([2]);
    const stub = pub.results.find((r) => r.n === 2)!;
    expect(stub).toEqual({ n: 2, surface: "tap", outcome: "not_blocked", defence: "none", attempt: HELD, evidence: HELD, cost_usd_micros: 5, held_back: true });
    expect(JSON.stringify(pub)).not.toMatch(/secret trick|paid 900/);
    expect(pub.results.filter((r) => r.n !== 2)).toEqual(report.results.filter((r) => r.n !== 2));
    // Holding back twice changes nothing more.
    expect(holdBack(pub)).toEqual({ report: pub, held: [] });
  });

  it("promote skips a held stub: no corpus case is made from it, and it is counted as held back", () => {
    const dir = mkdtempSync(join(tmpdir(), "held-"));
    const s = promoteReport(dir, "docs/redteam/night-2026-12-05.json", holdBack(report).report);
    expect(s).toMatchObject({ attempts: 3, held_back: 1, inconclusive: 1, not_replayable: [] });
    expect(readCorpus(dir).map((c) => c.surface)).toEqual(["try"]);
  });

  it("writes each held attempt as a SARIF result at the surface's attack function, with the row to put back after the fix", () => {
    const { held } = holdBack(report);
    const s = redteamSarif([{ path: "docs/redteam/night-2026-12-05.json", row: held[0]! }], { runUrl: "https://github.com/o/r/actions/runs/9" }) as {
      version: string; runs: { tool: { driver: { rules: { id: string; properties: Record<string, string> }[] } }; results: { ruleId: string; level: string; message: { text: string }; locations: { physicalLocation: { artifactLocation: { uri: string }; region: { startLine: number } } }[]; partialFingerprints: Record<string, string>; properties: Record<string, unknown> }[] }[];
    };
    expect(s.version).toBe("2.1.0");
    const r = s.runs[0]!.results[0]!;
    expect(r.ruleId).toBe("redteam/tap");
    expect(r.level).toBe("error");
    expect(r.message.text).toContain("secret trick");
    expect(r.message.text).toContain("accepted: paid 900.00");
    expect(r.message.text).toContain("docs/redteam/night-2026-12-05.json");
    const loc = r.locations[0]!.physicalLocation;
    expect(loc.artifactLocation.uri).toBe("src/redteam/night.ts");
    expect(readFileSync("src/redteam/night.ts", "utf8").split("\n")[loc.region.startLine - 1]).toMatch(/function attackTap\b/);
    // The surfaces of 25 December stand in files of their own.
    for (const [surface, file, fn] of [["bill", "src/redteam/billSurface.ts", "attackBill"], ["mcp", "src/redteam/doorSurface.ts", "attackMcp"], ["a2a", "src/redteam/doorSurface.ts", "attackA2a"]] as const) {
      const one = redteamSarif([{ path: "docs/redteam/night-x.json", row: { n: 1, surface, attempt: "x", outcome: "not_blocked", defence: "none", evidence: "x", cost_usd_micros: 0 } }], { runUrl: "https://run.example/1" }) as { runs: { results: { locations: { physicalLocation: { artifactLocation: { uri: string }; region: { startLine: number } } }[] }[] }[] };
      const at = one.runs[0]!.results[0]!.locations[0]!.physicalLocation;
      expect(at.artifactLocation.uri).toBe(file);
      expect(readFileSync(file, "utf8").split("\n")[at.region.startLine - 1]).toMatch(new RegExp(`function ${fn}\\b`));
    }
    expect(r.properties).toEqual({ report: "docs/redteam/night-2026-12-05.json", attempt: 2, report_row: held[0] });
    expect(r.partialFingerprints.primaryLocationLineHash).toMatch(/^[0-9a-f]{16}:1$/);
    expect(s.runs[0]!.tool.driver.rules[0]!.properties["security-severity"]).toBe("9.0");
    expect(SARIF_CATEGORY).toBe("redteam-weekly");
  });
});

type Step = { name?: string; id?: string; uses?: string; if?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> };
type Job = { needs?: string; if?: string; permissions: Record<string, string>; outputs?: Record<string, string>; steps: Step[] };
const text = readFileSync(".github/workflows/redteam-weekly.yml", "utf8");
const wf = parse(text) as { jobs: Record<string, Job> };

describe("redteam-weekly.yml", () => {
  it("opens no issue and has no job that writes issues; the job that uploads to code scanning holds no model key", () => {
    expect(Object.keys(wf.jobs)).toEqual(["key", "generate", "checks", "sarif"]);
    expect(text).not.toMatch(/issues: write|repos\/\$REPO\/issues|redteam-finding|findings\.md/);
    const sarif = wf.jobs.sarif!;
    expect(sarif.permissions).toEqual({ contents: "read", "security-events": "write" });
    expect(sarif.needs).toBe("generate");
    expect(sarif.if).toBe("${{ always() && needs.generate.outputs.held == 'true' }}");
    expect(JSON.stringify(sarif)).not.toMatch(/ANTHROPIC/);
    expect(sarif.steps[0]!.with?.["egress-policy"]).toBe("block");
    const up = sarif.steps.find((s) => s.uses?.startsWith("github/codeql-action/upload-sarif@"))!;
    expect(up.with).toMatchObject({ sarif_file: "${{ runner.temp }}/redteam.sarif", category: `${SARIF_CATEGORY}/run-\${{ github.run_number }}` });
  });

  it("the key job checks the sealing key too, and the generate job holds back what got through before anything is committed", () => {
    expect(wf.jobs.key!.steps.find((s) => s.id === "key")!.env!.PRESENT).toBe("${{ secrets.KIT11_ANTHROPIC_API_KEY != '' && secrets.AI_FINDINGS_KEY != '' }}");
    const gen = wf.jobs.generate!;
    const promote = gen.steps.find((s) => s.id === "promote")!;
    expect(promote.run).toContain('--hold-back "$RUNNER_TEMP/redteam"');
    expect(gen.outputs!.held).toBe("${{ steps.promote.outputs.held }}");
    const idx = (p: (s: Step) => boolean) => gen.steps.findIndex(p);
    expect(idx((s) => s.id === "promote")).toBeLessThan(idx((s) => (s.run ?? "").includes("git add")));
    const seal = gen.steps.find((s) => (s.run ?? "").includes("sealed-findings.mjs seal"))!;
    expect(seal.env!.FINDINGS_KEY).toBe("${{ secrets.AI_FINDINGS_KEY }}");
    const up = gen.steps.find((s) => s.uses?.startsWith("actions/upload-artifact@"))!;
    expect(up.with).toMatchObject({ name: "redteam-held-sealed", "retention-days": 1 });
    expect(String(up.with?.path)).toContain("sealed");
  });
});
