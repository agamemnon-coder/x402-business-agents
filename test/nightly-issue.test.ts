// A failed nightly run is told (30 Nov: 3 of the 6 nights before failed and nobody heard): the report job of
// .github/workflows/nightly-evidence.yml opens, or comments on, one issue labelled nightly-failure with each failed
// suite, its seed, the commands that replay it and the run's link. scripts/nightly-issue.ts writes the body from the
// suites' own reports; these are the forms those reports take (src/fuzz/run.ts, src/chaos/report.ts).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { failureOf, issueBody, LABEL, seedOf } from "../scripts/nightly-issue.js";

// The fuzz report of 28 Nov, as the nightly run wrote it (its failed property's section).
const FUZZ_MD = `# Fuzzing\n\n### \`bundle-context\` failed\n\n- Target: verifyProofBundle\n- What broke: docs/film/under-the-hood/record.json: replace at ledger.entries and it still verifies\n- Counterexample (shrunk 0 times): \`[0]\`\n- Replay: \`npm run fuzz -- --only bundle-context --seed 20261128 --path 3222:0:5:5\`\n\nWhat it means: ...\n`;
const CHAOS_MD = "# Chaos\n\n### R2277: a crash at transfer:before (seed 991)\n\n- I3 broken: reconciliation: 1 difference(s)\n- Repro: `npm run chaos:money -- --only R2277` (seed 20261126)\n\n    > life 1\n";

describe("the nightly failure issue (scripts/nightly-issue.ts)", () => {
  const reports: [string, string][] = [
    ["reports/nightly-fuzz/fuzzing.md", FUZZ_MD], ["reports/nightly-fuzz/seed.txt", "20261128\n"],
    ["reports/nightly-chaos-money/chaos-money.md", CHAOS_MD], ["reports/nightly-chaos-money/seed.txt", "20261126\n"],
  ];

  it("names the seed each suite ran with, from its own seed.txt, else the night's", () => {
    expect(seedOf("fuzz", reports, "20261130")).toBe("20261128");
    expect(seedOf("chaos-money", reports, "20261130")).toBe("20261126");
    expect(seedOf("chaos-money", [], "20261130")).toBe("20261130");
    expect(seedOf("redteam-api", reports, "20261130")).toBeNull();
    expect(seedOf("browser (pwa)", reports, "20261130")).toBeNull();
  });

  it("replays a fuzz failure by its own replay line, and the whole run by its seed and scale", () => {
    const f = failureOf("fuzz", reports, { seed: "20261128", chaosCount: "3000", fuzzScale: "5" });
    expect(f.findings).toEqual(["bundle-context: docs/film/under-the-hood/record.json: replace at ledger.entries and it still verifies"]);
    expect(f.replays).toEqual([
      "npm run fuzz -- --seed 20261128 --scale 5 --out /tmp/nightly",
      "npm run fuzz -- --only bundle-context --seed 20261128 --path 3222:0:5:5 --out /tmp/nightly",
    ]);
  });

  it("replays a broken chaos scenario alone, with the night's seed and count (the report's own repro has neither)", () => {
    const f = failureOf("chaos-money", reports, { seed: "20261126", chaosCount: "3000", fuzzScale: "5" });
    expect(f.findings).toEqual(["R2277: I3 broken: reconciliation: 1 difference(s)"]);
    expect(f.replays).toEqual([
      "npm run chaos:money -- --seed 20261126 --count 3000 --out /tmp/nightly",
      "npm run chaos:money -- --seed 20261126 --count 3000 --only R2277 --out /tmp/nightly",
    ]);
    // A run that died before writing its report (26 Nov) still gets the whole run's replay.
    expect(failureOf("chaos-money", [], { seed: "20261126", chaosCount: "3000", fuzzScale: "5" }).replays).toEqual(["npm run chaos:money -- --seed 20261126 --count 3000 --out /tmp/nightly"]);
  });

  it("replays the property tests with the night's seed, and names each failed test from vitest's report", () => {
    const json = JSON.stringify({ testResults: [{ name: "/w/test/property-policy-text.test.ts", assertionResults: [
      { fullName: "policy from plain words from the phone, nothing it keeps loosens the policy", status: "failed" }, { fullName: "reads amounts", status: "passed" }] }] });
    const own: [string, string][] = [["reports/nightly-properties/properties.json", json], ["reports/nightly-properties/seed.txt", "20261202\n"]];
    expect(seedOf("properties", own, "20261130")).toBe("20261202");
    const f = failureOf("properties", own, { seed: "20261202", chaosCount: "3000", fuzzScale: "5" });
    expect(f.findings).toEqual(["test/property-policy-text.test.ts: policy from plain words from the phone, nothing it keeps loosens the policy"]);
    expect(f.replays).toEqual(["FC_SEED=20261202 npm run test:properties", "FC_SEED=20261202 npx vitest run test/property-policy-text.test.ts"]);
    expect(failureOf("properties", [["reports/nightly-properties/properties.json", "not json"]], { seed: "1", chaosCount: "", fuzzScale: "" }).replays).toEqual(["FC_SEED=1 npm run test:properties"]);
  });

  it("replays a browser check, and the red team, by their commands", () => {
    expect(failureOf("browser (pwa)", [], { seed: null, chaosCount: "", fuzzScale: "" }).replays).toEqual(["npx tsx test/browser/pwa.check.ts test-results/pwa"]);
    expect(failureOf("redteam-api", [], { seed: null, chaosCount: "", fuzzScale: "" }).replays).toEqual(["npm run redteam:api -- --out /tmp/nightly"]);
  });

  it("writes one body: the suites, the run's link, each seed and its replay commands in a code block", () => {
    const body = issueBody({ failures: [failureOf("fuzz", reports, { seed: "20261128", chaosCount: "3000", fuzzScale: "5" })], runUrl: "https://github.com/o/r/actions/runs/1", date: "2026-11-28" });
    expect(body).toContain("Nightly evidence failed on 2026-11-28: fuzz.");
    expect(body).toContain("Run: https://github.com/o/r/actions/runs/1");
    expect(body).toContain("- Seed: 20261128");
    expect(body).toContain("```sh\nnpm run fuzz -- --seed 20261128 --scale 5 --out /tmp/nightly\nnpm run fuzz -- --only bundle-context --seed 20261128 --path 3222:0:5:5 --out /tmp/nightly\n```");
    expect(body).toContain(`Label: ${LABEL}`);
  });

  it("runs as the workflow runs it (node strips the types), reading the downloaded artifacts", () => {
    const dir = mkdtempSync(join(tmpdir(), "nightly-"));
    for (const [p, t] of reports) { mkdirSync(join(dir, p, ".."), { recursive: true }); writeFileSync(join(dir, p), t); }
    const r = spawnSync(process.execPath, ["scripts/nightly-issue.ts"], {
      encoding: "utf8", env: { ...process.env, FAILED: "chaos-money,fuzz", REPORTS: join(dir, "reports"), SEED_FALLBACK: "20261130", CHAOS_COUNT: "3000", FUZZ_SCALE: "5", RUN_URL: "https://x/runs/9" },
    });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("### chaos-money");
    expect(r.stdout).toContain("--only R2277");
    expect(r.stdout).toContain("--only bundle-context --seed 20261128");
  });
});

describe("nightly-evidence.yml's report and browser jobs", () => {
  const wf = parseYaml(readFileSync(".github/workflows/nightly-evidence.yml", "utf8")) as {
    permissions: unknown;
    jobs: Record<string, { needs?: string[]; if?: string; permissions?: Record<string, string>; strategy?: { matrix: { check?: string[] } }; steps: { name?: string; run?: string; uses?: string; if?: string; with?: Record<string, unknown> }[] }>;
  };

  it("report runs on a failure only, with issues: write on that job alone, and opens or comments on the labelled issue", () => {
    expect(wf.permissions).toEqual({});
    const r = wf.jobs.report!;
    expect(r.needs).toEqual(["evidence", "browser-extended", "figures"]);
    expect(r.if).toBe("${{ failure() }}");
    expect(r.permissions).toEqual({ contents: "read", actions: "read", issues: "write" });
    for (const [name, j] of Object.entries(wf.jobs)) if (name !== "report") expect({ name, issues: j.permissions?.issues }).toEqual({ name, issues: undefined });
    const run = r.steps.find((s) => s.name === "Open or update the nightly-failure issue")!.run!;
    expect(run).toContain('select(.conclusion == "failure") | .name');
    expect(run).toContain("node scripts/nightly-issue.ts");
    expect(run).toContain('issues?labels=nightly-failure&state=open');
    expect(run).toContain('issues/$open/comments');
    expect(run).toContain('-f "labels[]=nightly-failure"');
  });

  it("each suite keeps its seed with its reports", () => {
    const run = wf.jobs.evidence!.steps.find((s) => s.name?.startsWith("Run the suite"))!.run!;
    expect(run).toContain('mkdir -p "$OUT" && echo "$seed" > "$OUT/seed.txt"');
  });

  it("runs every fast-check property test each night with that night's seed (a pull request's run uses the fixed one)", () => {
    const j = wf.jobs.evidence! as unknown as { strategy: { matrix: { suite: string[] } }; steps: { name?: string; run?: string }[] };
    expect(j.strategy.matrix.suite).toContain("properties");
    const run = j.steps.find((s) => s.name?.startsWith("Run the suite"))!.run!;
    expect(run).toContain('properties)  FC_SEED="$seed" npm run -s test:properties -- --reporter=default --reporter=json --outputFile.json="$OUT/properties.json" ;;');
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["test:properties"]).toBe("tsx scripts/test-properties.ts");
  });

  it("browser-extended runs each listed check, every one a file in test/browser, and keeps test-results/ on failure", () => {
    const j = wf.jobs["browser-extended"]!;
    const checks = j.strategy!.matrix.check!;
    expect(checks.length).toBeGreaterThanOrEqual(10);
    for (const c of checks) expect(readFileSync(`test/browser/${c}.check.ts`, "utf8").length).toBeGreaterThan(0);
    expect(j.steps.find((s) => s.name === "The check")!.run).toBe('npx tsx "test/browser/$CHECK.check.ts" "test-results/$CHECK"');
    const keep = j.steps.at(-1)!;
    expect({ if: keep.if, path: keep.with?.path }).toEqual({ if: "failure()", path: "test-results/" });
  });
});
