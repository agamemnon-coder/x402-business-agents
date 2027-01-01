// The scheduled runs that propose their own record (agents-nightly.yml, redteam-weekly.yml): the job that runs the npm
// packages only reads; the job that may push a branch installs nothing and takes only the files on its list
// (scripts/take-record.sh). And every workflow: a job that reads a secret and can be started by hand runs main's code
// only, the off-site backup's two steps each hold their own secrets, and each environment that holds a secret is on the
// list the weekly settings check reads (scripts/github-settings.ts). The steps run here, in a throwaway repository.
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { ENVIRONMENTS } from "../scripts/github-settings.js";

type Step = { name?: string; id?: string; if?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> };
type Job = { if?: string; needs?: string | string[]; permissions?: Record<string, string>; environment?: string | { name: string }; steps?: Step[]; uses?: string };
type Wf = { on: Record<string, unknown>; jobs: Record<string, Job> };
const DIR = ".github/workflows";
const all = Object.fromEntries(readdirSync(DIR).filter((f) => f.endsWith(".yml")).map((f) => [f, parse(readFileSync(join(DIR, f), "utf8")) as Wf]));
const ROOT = mkdtempSync(join(tmpdir(), "purser-record-"));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));
const installs = (j: Job) => (j.steps ?? []).some((s) => /\bnpm\b[^\n]*\b(ci|install)\b|\bnpx\b/.test(s.run ?? ""));

let made = 0;
/** A checkout with the paths a record may touch, and a folder for the record beside it. */
function repo() {
  const top = join(ROOT, String(++made)), work = join(top, "work"), temp = join(top, "temp");
  const put = (base: string, f: string, text: string) => { mkdirSync(dirname(join(base, f)), { recursive: true }); writeFileSync(join(base, f), text); };
  const git = (...a: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: work, encoding: "utf8" }).stdout.trim();
  for (const f of ["README.md", "docs/README.md", "llms.txt", "docs/runs/agents-nightly/latest.md", "docs/runs/api-budget.jsonl", "docs/redteam/learning-loop.md", "src/pay.ts"]) put(work, f, "before\n");
  mkdirSync(join(work, "scripts"), { recursive: true });
  cpSync("scripts/take-record.sh", join(work, "scripts/take-record.sh"));
  mkdirSync(temp, { recursive: true });
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: work }); git("add", "-A"); git("commit", "-q", "-m", "before");
  const bash = (script: string, env: Record<string, string> = {}) => {
    const r = spawnSync("bash", ["-e", "-o", "pipefail", "-c", script], { cwd: work, encoding: "utf8", env: { PATH: `${temp}:${process.env.PATH}`, HOME: temp, RUNNER_TEMP: temp, GITHUB_OUTPUT: join(temp, "out"), GITHUB_STEP_SUMMARY: "/dev/null", GITHUB_ENV: join(temp, "env"), GIT_CONFIG_GLOBAL: "/dev/null", REPO: "o/r", ...env } });
    return { status: r.status, said: r.stdout + r.stderr };
  };
  return { work, temp, git, bash, inWork: (f: string, t: string) => put(work, f, t), inRecord: (f: string, t: string) => put(join(temp, "record"), f, t) };
}

const CARD = '<svg xmlns="http://www.w3.org/2000/svg"><style>@keyframes a{to{opacity:1}}</style><use href="#a"/></svg>';
for (const [file, job, sub, good] of [
  ["agents-nightly.yml", "night", "", { "docs/runs/agents-nightly/latest.json": "{}", "docs/runs/agents-nightly/latest.md": "a\nb\n", "docs/badges/agents-nightly.json": "{}", "docs/assets/pages/agents-nightly-dark.svg": CARD, "README.md": "after\n" }],
  ["redteam-weekly.yml", "generate", "files/", { [`docs/redteam/corpus/agent/${"a".repeat(64)}.json`]: "{}", "docs/redteam/night-2026-12-26-weekly-4.json": "{}", "docs/runs/api-budget.jsonl": "{}\n{}\n", "llms.txt": "after\n" }],
] as const) describe(file, () => {
  const jobs = all[file]!.jobs, from = jobs[job]!, to = jobs.propose!;
  const step = (j: Job, p: (s: Step) => boolean) => j.steps!.find(p)!;
  const take = step(to, (s) => /take-record\.sh/.test(s.run ?? "")).run!, open = step(to, (s) => s.id === "open");

  it("the job that runs packages only reads; the one that may push runs none, holds no secret and starts on main only", () => {
    expect(installs(from)).toBe(true);
    expect(from.permissions).toEqual({ contents: "read" });
    expect(to.permissions).toEqual({ contents: "write", "pull-requests": "write" });
    expect(installs(to)).toBe(false);
    expect(to.steps!.map((s) => s.uses?.split("@")[0] ?? "run")).toEqual(["step-security/harden-runner", "actions/checkout", "actions/download-artifact", "run", "run"]);
    expect(JSON.stringify(to)).not.toMatch(/secrets\./);
    expect(to.if).toBe(`\${{ always() && github.ref == 'refs/heads/main' && needs.${job}.outputs.record == 'yes' }}`);
    expect(to.steps!.at(-1)).toBe(open);
  });

  it("from the changed files to the commit: exactly the record, no hook, whatever else the first job left behind", () => {
    const a = repo();
    for (const [f, t] of Object.entries(good)) a.inWork(f, t);
    a.inWork("src/pay.ts", "changed by a package\n");
    writeFileSync(join(a.temp, "promote.txt"), "p\n"); writeFileSync(join(a.temp, "replay.txt"), "try 86 of 86 stopped\nnot for the pull request\n");
    const aside = a.bash(step(from, (s) => s.id === "record").run!);
    expect(aside.status, aside.said).toBe(0);
    expect(readFileSync(join(a.temp, "out"), "utf8")).toBe("ready=yes\n");
    // The other job: a checkout of its own.
    const b = repo();
    cpSync(join(a.temp, "record"), join(b.temp, "record"), { recursive: true });
    const taken = b.bash(take);
    expect(taken.status, taken.said).toBe(0);
    writeFileSync(join(b.temp, "gh"), '#!/bin/bash\ncase "$*" in *branches*) exit 1 ;; esac\nprintf "812\\thttps://x\\n"\n'); chmodSync(join(b.temp, "gh"), 0o755);
    for (const h of ["pre-commit", "commit-msg", "pre-push"]) { writeFileSync(join(b.work, ".git/hooks", h), `#!/bin/sh\necho ran > "${b.temp}/hook"\n`); chmodSync(join(b.work, ".git/hooks", h), 0o755); }
    b.git("init", "-q", "--bare", join(b.temp, "origin")); b.git("remote", "add", "origin", join(b.temp, "origin"));
    const r = b.bash(open.run!, { GH_TOKEN: "stand-in", RUN_NUMBER: "7", RUN_URL: "https://run", REPORT: "docs/redteam/x.json" });
    expect(r.status, r.said).toBe(0);
    expect(b.git("show", "--name-only", "--format=", "HEAD").split("\n").sort()).toEqual(Object.keys(good).sort());
    expect(existsSync(join(b.temp, "hook"))).toBe(false);
    expect(readFileSync(join(b.temp, "out"), "utf8")).toMatch(/^pr=812\nbranch=(agents\/nightly|redteam\/weekly)-\d{4}-\d{2}-\d{2}\n$/);
    expect(readFileSync(join(b.temp, "pr.md"), "utf8")).not.toContain("not for the pull request");
  });

  it("nothing changed: nothing is proposed", () => {
    const a = repo();
    for (const f of ["promote.txt", "replay.txt"]) writeFileSync(join(a.temp, f), "");
    writeFileSync(join(a.temp, "out"), "");
    expect(a.bash(step(from, (s) => s.id === "record").run!).status).toBe(0);
    expect(readFileSync(join(a.temp, "out"), "utf8")).toBe("");
  });

  it("one file that is not on the list, or not what its name says: nothing at all is taken", () => {
    const [json] = Object.keys(good), bad: [string, string][] = [
      ["src/pay.ts", "x"], ["package.json", "{}"], [".github/workflows/x.yml", "on: push"], ["scripts/take-record.sh", "x"], [`${json}.sh`, "x"], [`x/${json}`, "{}"], ["docs/redteam/learning-loop.md", "x"],
      [json!, "{} {}"], [json!, "not json"], [json!, ""], ["README.md", "a\0b"], ["README.md\nsrc/pay.ts", "x"],
      ...(file === "agents-nightly.yml" ? ["<script>x</script>", '<a onload="x"/>', '<a href="https://x"/>', "<style>@import 'x'</style>", "<style>a{b:url(https://x)}</style>", "<foreignObject/>"].map((x): [string, string] => ["docs/assets/pages/agents-nightly-dark.svg", `<svg>${x}</svg>`]) : []),
    ];
    for (const [f, text] of bad) {
      const r = repo();
      for (const [g, t] of Object.entries(good)) r.inRecord(sub + g, t);
      r.inRecord(sub + f, text);
      const out = r.bash(take);
      expect({ f, text, status: out.status, changed: r.git("status", "--porcelain") }).toEqual({ f, text, status: 1, changed: "" });
      expect(out.said).toContain("nothing was taken");
    }
    const link = repo();
    link.inRecord(`${sub}README.md`, "x"); symlinkSync("/etc/hostname", join(link.temp, "record", sub, "llms.txt"));
    expect(link.bash(take).status).toBe(1);
    expect(repo().bash(take).status).toBe(1); // no record at all
  });
});

it("the committed cards and records pass the same check, so a true one is never refused", () => {
  const r = repo(), files = ["docs/assets/pages/agents-nightly-dark.svg", "docs/assets/pages/agents-nightly-light.svg", "docs/runs/agents-nightly/latest.json", "docs/runs/agents-nightly/latest.md", "docs/badges/agents-nightly.json", "docs/runs/api-budget.jsonl", "docs/evidence/evidence-wall.json", "docs/evidence/proof-index.md", "README.md", "docs/README.md", "llms.txt"];
  for (const f of files) { mkdirSync(dirname(join(r.temp, "record", f)), { recursive: true }); cpSync(f, join(r.temp, "record", f)); }
  const out = r.bash(`bash scripts/take-record.sh "$RUNNER_TEMP/record" '.*'`);
  expect(out.said).toContain(`${files.length} file(s) checked and taken`);
});

describe("every workflow", () => {
  const MAIN = "github.ref == 'refs/heads/main'";
  const secret = (j: Job) => /secrets\.(?!GITHUB_TOKEN\b)/.test(JSON.stringify(j));
  it("no job with the right to push or to open a pull request installs a package, but the release's own", () => {
    const who = Object.entries(all).flatMap(([f, w]) => Object.entries(w.jobs).filter(([, j]) => (j.permissions?.contents === "write" || j.permissions?.["pull-requests"] === "write") && installs(j)).map(([id]) => `${f} ${id}`));
    // Both by hand or on a tag, never on a schedule: release.yml after its gate, the rebuild check on main only.
    expect(who).toEqual(["purser-os-rebuild.yml rebuild", "release.yml release"]);
  });
  it("a job that reads a secret and can be started by hand runs on main only (release.yml: on its tag, after its gate)", () => {
    const open = Object.entries(all).filter(([, w]) => "workflow_dispatch" in w.on).flatMap(([f, w]) => Object.entries(w.jobs).filter(([, j]) => secret(j)).filter(([, j]) => !(j.if ?? "").includes(MAIN) || /refs\/tags/.test(j.if ?? "")).map(([id]) => `${f} ${id}`));
    expect(open).toEqual(["release.yml release"]);
    expect(all["release.yml"]!.jobs.release!.needs).toContain("gate");
    // The main guard is never one side of an "or".
    for (const w of Object.values(all)) for (const j of Object.values(w.jobs)) if (secret(j) && j.if?.includes(MAIN)) expect(j.if).toMatch(/^(\$\{\{ )?((always\(\)|!cancelled\(\)|needs\.key\.outputs\.present == 'true'|github\.event_name == 'workflow_dispatch'|inputs\.publish) && )*github\.ref == 'refs\/heads\/main'( && [\s\S]*| \}\})?$/);
  });
  it("each environment that holds a secret is on the weekly check's list, and no other", () => {
    const named = Object.values(all).flatMap((w) => Object.values(w.jobs)).filter((j) => j.environment && secret(j)).map((j) => (typeof j.environment === "string" ? j.environment : j.environment!.name));
    expect([...new Set(named)].sort()).toEqual(Object.keys(ENVIRONMENTS).sort());
    const page = readFileSync("docs/repo-settings.md", "utf8");
    for (const [name, need] of Object.entries(ENVIRONMENTS)) expect(page.split("\n").find((l) => l.startsWith("|") && l.includes(`\`${name}\``))).toMatch(need === "person" ? /\| yes \|$/ : /\| no \|$/);
  });
  it("the off-site backup: wrangler exports with the Cloudflare token alone, the seal and push never see it, the export is deleted", () => {
    const steps = all["offsite-backup.yml"]!.jobs.d1!.steps!, has = (s: Step, re: RegExp) => Object.values(s.env ?? {}).some((v) => re.test(v) && !v.includes("!= ''"));
    const cf = steps.filter((s) => has(s, /secrets\.CLOUDFLARE_/)), own = steps.filter((s) => has(s, /secrets\.PURSER_BACKUP_/));
    expect([cf.length, own.length]).toEqual([1, 1]);
    expect(cf[0]).not.toBe(own[0]);
    expect(cf[0]!.run).toMatch(/^worker\/node_modules\/\.bin\/wrangler d1 export /);
    // The repository's own packages arrive after the step with the token.
    expect(steps.findIndex((s) => /^npm ci /.test(s.run ?? ""))).toBeGreaterThan(steps.indexOf(cf[0]!));
    expect(steps.at(-1)).toMatchObject({ if: "always()", run: 'rm -f "$RUNNER_TEMP/$DATABASE.sql"' });
    // 1 Jan 2027: skipped while no second location is chosen; from then on one missing secret is red, before anything else.
    expect(all["offsite-backup.yml"]!.jobs.d1!.if).toBe("github.ref == 'refs/heads/main' && vars.PURSER_BACKUP_EGRESS != ''");
    expect(steps[1]!.run).toMatch(/if \[ "\$READY" != true \]; then[\s\S]*exit 1\n/);
  });
});

it("npm run relay:deploy is the deploy of kit11 with all its checks, and nothing else in the code runs wrangler deploy for it", () => {
  const scripts = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts;
  expect(scripts["relay:deploy"]).toBe("tsx scripts/deploy.ts --only kit11");
  expect(existsSync(resolve("src/cli/relay-deploy.ts"))).toBe(false);
});
