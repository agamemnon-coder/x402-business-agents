// X-591-002: a pull request opened by the weekly agent run or the weekly red team gets every check main's ruleset
// requires (docs/evidence/github-settings.json), although GitHub starts nothing for a pull request opened with a
// workflow's own token. One job per workflow may start workflows and has no other right; it starts them on its own
// branch only, never on main. A check started by number refuses a pull request whose newest commit is not the one it
// runs on. The steps themselves run here with a stand-in for gh.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { threatModelProblems } from "../scripts/pr-threat-model.js";

type Step = { id?: string; if?: string; name?: string; uses?: string; run?: string; env?: Record<string, string> };
type Job = { name?: string; if?: string; needs?: string; permissions?: Record<string, string>; steps: Step[] };
type Wf = { on: Record<string, { inputs?: Record<string, unknown> } | null>; jobs: Record<string, Job> };
const DIR = ".github/workflows";
const read = (f: string) => parse(readFileSync(`${DIR}/${f}`, "utf8")) as Wf;
const required = (JSON.parse(readFileSync("docs/evidence/github-settings.json", "utf8")) as { main: { required_checks: string[] } }).main.required_checks;

const dir = mkdtempSync(join(tmpdir(), "purser-bot-pr-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
writeFileSync(join(dir, "gh"), `#!/bin/bash\nprintf '%s\\n' "$*" >> "${dir}/calls"\ncat "${dir}/answer" 2>/dev/null || true\n`);
chmodSync(join(dir, "gh"), 0o755);
function run(script: string, env: Record<string, string>, answer = "") {
  for (const f of ["calls", "out"]) writeFileSync(join(dir, f), "");
  writeFileSync(join(dir, "answer"), answer);
  const r = spawnSync("bash", ["-e", "-o", "pipefail", "-c", script], { encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: dir, GITHUB_OUTPUT: join(dir, "out"), GITHUB_STEP_SUMMARY: "/dev/null", REPO: "o/r", ...env } });
  return { status: r.status, out: readFileSync(join(dir, "out"), "utf8"), calls: readFileSync(join(dir, "calls"), "utf8").split("\n").filter(Boolean) };
}

for (const [file, job, branch] of [["agents-nightly.yml", "propose", "agents/nightly-2026-12-28"], ["redteam-weekly.yml", "propose", "redteam/weekly-2026-12-26-31"]] as const) describe(file, () => {
  const wf = read(file), checks = wf.jobs.checks!;
  const script = checks.steps.find((s) => s.run)!.run!;
  it("starts a workflow for every check main requires, each one that can be started this way", () => {
    const { status, calls } = run(script, { BRANCH: branch, PR: "812" });
    expect(status).toBe(0);
    const started = calls.map((c) => /workflows\/([\w-]+\.yml)\/dispatches -f ref=(\S+)/.exec(c)!);
    expect(started.every((m) => m[2] === branch)).toBe(true);
    const names = started.flatMap((m) => {
      const w = read(m[1]!);
      expect(w.on, m[1]).toHaveProperty("workflow_dispatch");
      // GitHub refuses a start with an input the workflow does not take, or without one it needs.
      expect(calls.find((c) => c.includes(m[1]!))!.includes("inputs[pull_request]=812"), m[1]).toBe(Boolean(w.on.workflow_dispatch?.inputs?.pull_request));
      return Object.entries(w.jobs).map(([id, j]) => j.name ?? id);
    });
    expect(required.length).toBeGreaterThanOrEqual(14);
    expect(required.filter((c) => !names.includes(c))).toEqual([]);
  });
  it("starts nothing on main, on another branch or without a number", () => {
    for (const [b, pr] of [["main", "1"], ["refs/heads/main", "1"], [`${branch}/../main`, "1"], ["feature", "1"], [branch, ""], [branch, "1; x"]] as const) {
      const r = run(script, { BRANCH: b, PR: pr });
      expect([b, pr, r.status, r.calls]).toEqual([b, pr, 1, []]);
    }
  });
  it("runs also when the run ended red, after the pull request is there, with that one right and no checkout", () => {
    expect(checks.needs).toBe(job);
    expect(checks.if).toBe(`\${{ always() && needs.${job}.outputs.pr != '' }}`);
    expect(checks.permissions).toEqual({ actions: "write" });
    expect(checks.steps.map((s) => s.uses?.split("@")[0])).toEqual(["step-security/harden-runner", undefined]);
    expect(readFileSync(`${DIR}/${file}`, "utf8")).not.toContain("close and reopen");
  });
  it("the pull request's own text passes the threat-model check", () => {
    const text = wf.jobs[job]!.steps.find((s) => s.id === "open")!.run!;
    const body = [...text.matchAll(/^\s*echo(?: "(.*)")?$/gm)].map((m) => m[1] ?? "").join("\n");
    expect(threatModelProblems(body, ["docs/runs/x.json", "README.md", "llms.txt"])).toEqual([]);
    expect(text).toContain("$RUN_URL");
  });
});

it("no other workflow may start workflows", () => {
  const who = readdirSync(DIR).filter((f) => f.endsWith(".yml")).flatMap((f) => Object.entries(read(f).jobs).filter(([, j]) => j.permissions?.actions === "write").map(([id]) => `${f} ${id}`));
  expect(who).toEqual(["agents-nightly.yml checks", "redteam-weekly.yml checks"]);
});

describe("a check started by the pull request's number", () => {
  const SHA = "a".repeat(40);
  const pr = (over: Record<string, unknown> = {}) => JSON.stringify({ number: 812, state: "open", body: "Run\nnumber=9\nend", user: { login: "github-actions[bot]" }, base: { sha: "b".repeat(40) }, head: { sha: SHA, repo: { full_name: "o/r" } }, ...over });
  for (const f of ["change-ticket.yml", "threat-model.yml", "dco.yml", "dependency-review.yml"]) it(`${f}: takes the pull request on this commit, refuses any other`, () => {
    const job = Object.values(read(f).jobs)[0]!, step = job.steps.find((s) => s.id === "pr")!;
    expect(step.if).toBe("github.event_name == 'workflow_dispatch'");
    expect(job.steps.indexOf(step)).toBe(1);
    const ok = run(step.run!, { NUMBER: "812", GITHUB_SHA: SHA }, pr());
    expect(ok.status).toBe(0);
    // The description is text: its own "number=9" line stays inside the body.
    expect(ok.out).toMatch(/^number=812\nbase=b{40}\nauthor=github-actions\[bot\]\nbody<<(end-[0-9a-f]{32})\nRun\nnumber=9\nend\n\1\n$/);
    for (const [n, answer] of [["812", pr({ head: { sha: "c".repeat(40), repo: { full_name: "o/r" } } })], ["812", pr({ state: "closed" })], ["812", pr({ head: { sha: SHA, repo: { full_name: "fork/r" } } })], ["812/x", pr()], ["", pr()]] as const) {
      const bad = run(step.run!, { NUMBER: n, GITHUB_SHA: SHA }, answer);
      expect([bad.status, bad.out]).toEqual([1, ""]);
    }
  });
});
