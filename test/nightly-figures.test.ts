// P18-031 and P20-033: the nightly run collects how many tests are flaky and how the security findings stand, and a rise
// opens the night's issue (scripts/nightly-figures.ts, nightly-evidence.yml's job figures).
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { figures, headline, rises } from "../scripts/nightly-figures.js";
import { failureOf } from "../scripts/nightly-issue.js";

const dir = mkdtempSync(join(tmpdir(), "purser-figures-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const trend = (flaky: string[] = [], rate: number | null = 0) => ({ runs: 9, flaky: flaky.map((test) => ({ test, commit: "a", passed: 1, failed: 1 })), flakiness_rate: rate });
const metrics = (o: { high?: number; medium?: number; past?: number } = {}) => ({ as_of: "2026-12-26", open: { critical: { count: 0 }, high: { count: o.high ?? 0 }, medium: { count: o.medium ?? 6 }, low: { count: 3 } }, advisory_times: { past_their_day: o.past ?? 0 } });
const f = (t = trend(), m = metrics()) => figures(t, m);

describe("the figures", () => {
  it("reads the committed security figures as they are", () => {
    const m = JSON.parse(readFileSync("docs/evidence/security-metrics.json", "utf8")) as { open: { medium: { count: number } } };
    expect(figures(trend(), m).open.medium).toBe(m.open.medium.count);
  });
  it("a new flaky test, more open findings and an advisory past its day are each a rise; the same or fewer are none", () => {
    expect(rises(f(trend(["a", "b"])), f(trend(["b"])))).toEqual([]);
    expect(rises(f(trend(["a"])), f(trend(["a", "b"])))).toEqual(["flaky since last night: b"]);
    expect(rises(f(), f(trend(), metrics({ high: 1, medium: 7, past: 1 })))).toHaveLength(3);
    expect(rises(f(trend(), metrics({ medium: 9 })), f())).toEqual([]);
  });
  it("says when there is no rate yet", () => {
    expect(headline(f(trend([], null)))).toContain("no rate yet");
    expect(headline(f(trend(["a"], 0.0125)))).toContain("1 flaky test(s), 1.25%");
  });
  it("the command: 0 on the first night, 1 on a rise, 2 when a file does not read", () => {
    const w = (n: string, v: unknown) => { writeFileSync(join(dir, n), typeof v === "string" ? v : JSON.stringify(v)); return join(dir, n); };
    const go = (t: string, before?: string) => spawnSync("npx", ["tsx", "scripts/nightly-figures.ts", "--trend", t, "--metrics", w("m.json", metrics()), "--out", join(dir, "now.json"), ...(before ? ["--before", before] : [])], { encoding: "utf8" });
    expect(go(w("t.json", trend(["a"])), join(dir, "missing.json")).status).toBe(0);
    const last = w("last.json", readFileSync(join(dir, "now.json"), "utf8"));
    const rose = go(w("t2.json", trend(["a", "b"])), last);
    expect([rose.status, rose.stdout]).toEqual([1, expect.stringContaining("ROSE  flaky since last night: b")]);
    rmSync(join(dir, "now.json"));
    expect(go(w("t3.json", "not json"), last).status).toBe(2);
    expect(existsSync(join(dir, "now.json"))).toBe(false);
  }, 60_000);
});

describe("the job", () => {
  type Job = { name?: string; needs?: string[]; permissions: Record<string, string>; steps: { name?: string; if?: string; run?: string; uses?: string; with?: Record<string, unknown> }[] };
  const wf = parse(readFileSync(".github/workflows/nightly-evidence.yml", "utf8")) as { jobs: Record<string, Job> }, job = wf.jobs.figures!;
  it("only reads: no commit, no write right, egress blocked; its figures are kept and a rise reaches the night's issue", () => {
    expect(job.permissions).toEqual({ contents: "read", actions: "read" });
    expect(job.steps[0]!.with!["egress-policy"]).toBe("block");
    const runs = job.steps.map((s) => s.run ?? "").join("\n");
    expect(runs).not.toMatch(/git (push|commit)|-X POST/);
    expect(job.steps.find((s) => s.uses?.startsWith("actions/checkout@"))!.with!["fetch-depth"]).toBe(0);
    for (const x of ["scripts/test-trend.ts", "npm run --silent security-metrics", "scripts/nightly-figures.ts"]) expect(runs).toContain(x);
    const keep = job.steps.find((s) => s.uses?.startsWith("actions/upload-artifact@"))!;
    expect([keep.if, keep.with!.name]).toEqual(["always()", "nightly-figures"]);
    expect(wf.jobs.report!.needs).toContain("figures");
  });
  it("compares with main's own last night only, never with a file of that name from a fork's or a branch's run", () => {
    const query = /artifacts\?name=nightly-figures[^"]*" --jq '([^']+)'/.exec(job.steps.map((s) => s.run ?? "").join("\n"))![1]!;
    const a = (id: number, o: object = {}, expired = false) => ({ expired, workflow_run: { id, repository_id: 1, head_repository_id: 1, head_branch: "main", ...o } });
    const pick = (artifacts: unknown[]) => spawnSync("jq", ["-r", query], { encoding: "utf8", input: JSON.stringify({ artifacts }) }).stdout.trim();
    expect(pick([a(9, { head_repository_id: 2 }), a(8, { head_branch: "x" }), a(7, {}, true), a(6), a(5)])).toBe("6");
    expect(pick([a(9, { head_repository_id: 2 })])).toBe("");
    expect(pick([])).toBe("");
  });
  it("reads the reports of this repository's own runs, not of a fork's: what they say goes into a public issue", () => {
    const query = /ci\.yml\/runs[^"]*" --jq '([^']+)'/.exec(job.steps.map((s) => s.run ?? "").join("\n"))![1]!;
    const r = (id: number, head: { id: number } | null) => ({ id, created_at: "2026-12-26T01:02:03Z", head_sha: "a".repeat(40), repository: { id: 1 }, head_repository: head });
    const out = spawnSync("jq", ["-r", query], { encoding: "utf8", input: JSON.stringify({ workflow_runs: [r(4, { id: 1 }), r(3, { id: 2 }), r(2, null), r(1, { id: 1 })] }) }).stdout;
    expect(out.trim().split("\n")).toEqual([`1\t2026-12-26T010203Z\t${"a".repeat(40)}`, `4\t2026-12-26T010203Z\t${"a".repeat(40)}`]);
  });
  it("the issue names what rose and how to look", () => {
    const x = failureOf("figures", [["reports/nightly-figures/figures.txt", "9 run(s) of CI read\nROSE  flaky since last night: b\n"]], { seed: null, chaosCount: "1", fuzzScale: "1" });
    expect(x.findings).toEqual(["flaky since last night: b"]);
    expect(x.replays.join()).toContain("npm run security-metrics");
  });
});
