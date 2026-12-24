// publish.yml's gate, its last step as the runner runs it (bash, the workflow's own text): on a real git repository with
// a version tag on main and one on a commit that main does not hold, and a stand-in for `gh` whose checks all passed.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { REQUIRED_ON_MAIN } from "../scripts/release-gate.js";

const gate = (parse(readFileSync(".github/workflows/publish.yml", "utf8")) as { jobs: { gate: { steps: { name?: string; run?: string }[] } } }).jobs.gate;
const step = gate.steps.find((s) => s.name === "The tag's commit is on origin/main, and its required checks passed")!.run!;
let dir: string, repo: string;
const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...a], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

beforeAll(() => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "publish-gate-")); repo = join(dir, "repo");
  mkdirSync(join(repo, "scripts"), { recursive: true }); mkdirSync(join(dir, "bin"));
  cpSync("scripts/release-gate.ts", join(repo, "scripts/release-gate.ts"));
  writeFileSync(join(repo, "package.json"), '{"type":"module"}\n');
  git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "merged"); git("tag", "v1.0.0");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-q", "-b", "aside"); git("commit", "-q", "--allow-empty", "-m", "never merged"); git("tag", "v1.0.1");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(tag: string, conclusion = "success") {
  const runs = REQUIRED_ON_MAIN.map((name, i) => ({ id: i + 1, name, status: "completed", conclusion, started_at: "2026-12-24T00:00:00Z", app: { slug: "github-actions" } }));
  writeFileSync(join(dir, "answer.json"), JSON.stringify([{ check_runs: runs }]));
  writeFileSync(join(dir, "bin/gh"), `#!/bin/sh\ncat "${join(dir, "answer.json")}"\n`, { mode: 0o755 });
  const r = spawnSync("bash", ["-e", "-c", step], { cwd: repo, encoding: "utf8", env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, GITHUB_REF: `refs/tags/${tag}`, GITHUB_REF_NAME: tag, REPO: "o/r", GH_TOKEN: "none", RUNNER_TEMP: dir, GITHUB_STEP_SUMMARY: join(dir, "summary.md") } });
  return { status: r.status, out: r.stdout };
}

describe("publish.yml's gate, run on real tags", () => {
  it("lets a tag on main through when every required check passed", () => {
    expect(run("v1.0.0")).toMatchObject({ status: 0, out: expect.stringContaining("is on main") });
  });
  it("refuses a tag on a commit that is not on main, also when its checks all passed", () => {
    const r = run("v1.0.1");
    expect(r.status).toBe(1);
    expect(r.out).toContain("is not on origin/main");
  });
  it("refuses a tag on main with a required check that failed", () => {
    expect(run("v1.0.0", "failure").status).toBe(1);
  });
});
