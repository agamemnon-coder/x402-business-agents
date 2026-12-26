// P17-019 and P14-026: a release's report (scripts/release-report.ts): what was tested, on which commit, with which tools, and
// the hash of every file. A report whose commit, tool version or file does not match is refused; so is one that rests on a
// check that did not pass, or passed on another commit. Then release.yml: the gate still comes first, and the test result
// is signed for the archive.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { REQUIRED_ON_MAIN } from "../scripts/release-gate.js";
import { lockedTools, makeReport, predicate, reportProblems, TEST_RESULT, testsOf, type ReleaseReport } from "../scripts/release-report.js";

const COMMIT = "c".repeat(40), dir = mkdtempSync(join(tmpdir(), "purser-release-report-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
type Run = { id: number; name: string; status: string; conclusion: string | null; head_sha: string; started_at: string; completed_at: string; app: { slug: string } };
const runs = (change: (r: Run) => void = () => {}, commit = COMMIT) => JSON.stringify([{ check_runs: REQUIRED_ON_MAIN.map((name, i) => { const r: Run = { id: i + 1, name, status: "completed", conclusion: "success", head_sha: commit, started_at: "2026-12-26T00:00:00Z", completed_at: "2026-12-26T00:30:00Z", app: { slug: "github-actions" } }; change(r); return r; }) }]);
const lock = readFileSync("package-lock.json", "utf8"), nvm = readFileSync(".nvmrc", "utf8").trim();
const raw = runs(), files: Record<string, Buffer> = { "x.tar.gz": Buffer.from("the archive"), "x.tests.json": Buffer.from(raw) };
const environment = { os: "linux x64 6", image: "ubuntu24 1", node: nvm, npm: "10", git: "2" };
const make = () => makeReport({ tag: "v9.9.9", commit: COMMIT, raw, lock, environment, files: Object.entries(files).map(([name, bytes]) => ({ name, bytes })), source: "x.tests.json" });
const ports = { file: (n: string) => files[n] ?? null, atCommit: (c: string, p: string) => (c === COMMIT ? (p === ".nvmrc" ? `${nvm}\n` : lock) : null) };
const change = (f: (r: ReleaseReport) => void) => { const r = structuredClone(make()); f(r); return reportProblems(r, ports); };

describe("the report", () => {
  it("holds: the commit, every required check, the tools the lock fixes, each file's hash; and says that review is not claimed", () => {
    const r = make();
    expect(reportProblems(r, ports)).toEqual([]);
    expect(r.tests.checks.map((c) => c.name)).toEqual([...REQUIRED_ON_MAIN]);
    expect(r.tools).toEqual(lockedTools(lock));
    expect(r.review).toMatch(/^not claimed/);
    expect(predicate(r)).toMatchObject({ result: "PASSED", passedTests: [...REQUIRED_ON_MAIN], failedTests: [], configuration: [{ digest: { gitCommit: COMMIT } }] });
  });
  it("refuses another commit, another tool or Node, a changed or missing file, and checks that are not GitHub's answer", () => {
    expect(change((r) => { r.commit = "d".repeat(40); }).join()).toMatch(/ran on another commit.*is not in this clone/);
    expect(change((r) => { r.tools.vitest = "0.0.1"; })).toEqual([`vitest 0.0.1 in the report; the commit's lock file fixes ${lockedTools(lock).vitest}`]);
    expect(change((r) => { r.environment.node = "18.0.0"; })).toEqual([`built with Node 18.0.0; the commit names ${nvm}`]);
    expect(change((r) => { r.files[0]!.sha256 = "0".repeat(64); })).toEqual(["x.tar.gz is not the file the report names"]);
    expect(change((r) => { r.files.push({ name: "gone", sha256: "0".repeat(64), bytes: 1 }); })).toEqual(["gone is not here"]);
    expect(change((r) => { r.tests.checks[0]!.run = 999; })).toEqual(["the checks in the report are not the ones GitHub answered with"]);
    expect(change((r) => { r.files = r.files.filter((f) => f.name !== "x.tests.json"); })).toEqual(["the report does not list the test answer it rests on"]);
    expect(reportProblems({} as ReleaseReport, ports)).toEqual(["it is not a release report"]);
  });
  it("is never made from a check that is missing, failed, still running, from another app or of another commit", () => {
    const no = (t: string, why: RegExp) => expect(() => testsOf(t, COMMIT)).toThrow(why);
    no(runs((r) => { if (r.name === "formal") r.conclusion = "failure"; }), /formal did not pass \(failure\)/);
    no(runs((r) => { if (r.name === "test") { r.status = "in_progress"; r.conclusion = null; } }), /test did not pass \(in_progress\)/);
    no(runs((r) => { if (r.name === "judge") r.app.slug = "stranger"; }), /judge has not run/);
    no(runs(() => {}, "d".repeat(40)), /ran on another commit/);
  });
  it("made and checked by the commands release.yml runs, with plain Node", () => {
    const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), dist = join(dir, "dist");
    execFileSync("mkdir", [dist]);
    writeFileSync(join(dist, "x402-business-agents-v9.9.9.tar.gz"), "archive"); writeFileSync(join(dir, "runs.json"), runs(() => {}, head));
    const go = (...a: string[]) => spawnSync("node", ["scripts/release-report.ts", ...a], { encoding: "utf8" }), report = join(dist, "x402-business-agents-v9.9.9.report.json");
    const made = go("make", "--tag", "v9.9.9", "--commit", head, "--runs", join(dir, "runs.json"), "--dist", dist, "--predicate", join(dir, "p.json"));
    expect([made.status, made.stderr]).toEqual([0, expect.not.stringContaining("Error")]);
    expect((JSON.parse(readFileSync(report, "utf8")) as ReleaseReport).files.map((f) => f.name)).toEqual(["x402-business-agents-v9.9.9.tar.gz", "x402-business-agents-v9.9.9.tests.json"]);
    expect(go(report).status).toBe(0);
    if (process.versions.node === nvm) expect(go(report, "--repo", ".").status).toBe(0);
    writeFileSync(join(dist, "x402-business-agents-v9.9.9.tar.gz"), "Archive");
    const bad = go(report);
    expect([bad.status, bad.stderr]).toEqual([1, expect.stringContaining("is not the file the report names")]);
  }, 60_000);
});

describe("release.yml", () => {
  type Job = { needs?: string | string[]; permissions: Record<string, string>; steps: { name?: string; id?: string; if?: string; run?: string; uses?: string; with?: Record<string, string> }[] };
  const wf = parse(readFileSync(".github/workflows/release.yml", "utf8")) as { jobs: Record<string, Job> };
  it("the gate still decides first; its answer is what the report and the signed test result rest on", () => {
    const g = wf.jobs.gate!.steps, r = wf.jobs.release!.steps, at = (f: (s: Job["steps"][number]) => boolean) => r.findIndex(f);
    expect(wf.jobs.release!.needs).toEqual(["gate", "build"]);
    expect(g.findIndex((s) => s.with?.name === "release-tests")).toBeGreaterThan(g.findIndex((s) => s.run?.includes("scripts/release-gate.ts")));
    expect(wf.jobs.gate!.permissions).toEqual({ contents: "read", checks: "read" });
    const report = at((s) => s.id === "report"), attest = r[at((s) => s.id === "tests")]!;
    expect(at((s) => s.with?.name === "release-tests")).toBeLessThan(report);
    expect(at((s) => s.name === "Publish the GitHub release")).toBeGreaterThan(at((s) => s.name === "Keep the signed test result with the release"));
    expect(attest.with!["predicate-type"]).toBe(TEST_RESULT);
    expect(attest.with!["subject-path"]).toContain(".tar.gz");
    // The report is made, then checked against the tag's own files before it is signed.
    expect(r[report]!.run).toMatch(/release-report\.ts make[\s\S]*release-report\.ts "dist\/x402-business-agents-\$TAG\.report\.json" --repo \./);
  });
});
