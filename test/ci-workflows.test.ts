// The workflows' shared settings (30 November): one Node version for CI and the release (.nvmrc, inside package.json's
// engines), one run per pull request at a time, Semgrep over all three code trees with its results in code scanning,
// and the README's offline check on Windows. Read from the files, so a workflow that drifts fails here.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { docsOnly } from "../scripts/ci-changes.js";
import { type CheckRun, parseCheckRuns, releaseGate, REQUIRED_ON_MAIN } from "../scripts/release-gate.js";
import { BUILT_BY_DISPATCH_FROM_MAIN, checkProvenance, sourceFlag } from "../scripts/release-provenance.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const WF = ".github/workflows";
const workflows = readdirSync(new URL(`../${WF}`, import.meta.url)).filter((f) => f.endsWith(".yml"));
const ci = read(`${WF}/ci.yml`);
/** One job's text in a workflow (from its key to the next top-level job). */
const job = (wf: string, name: string) => {
  const start = wf.indexOf(`\n  ${name}:\n`);
  expect(start, name).toBeGreaterThan(-1);
  const next = wf.slice(start + 1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  return next < 0 ? wf.slice(start) : wf.slice(start, start + 1 + next);
};

describe("one Node version", () => {
  const nvmrc = read(".nvmrc").trim();

  it(".nvmrc names an exact 22.x release that package.json's engines allow", () => {
    expect(nvmrc).toMatch(/^22\.\d+\.\d+$/);
    const engines = (JSON.parse(read("package.json")) as { engines: { node: string } }).engines.node;
    // Posture review (4 Dec): no Node without OpenSSL 3.5, so outbound TLS can offer post-quantum key exchange
    // (X25519MLKEM768). Node's changelogs: 22.20.0 (2025-09-24) is the first 22.x to bundle OpenSSL 3.5 (3.5.2), and
    // 24.5.0 (2025-07-31) the first 24.x (3.5.1); before them both bundled OpenSSL 3.0.
    expect(engines).toBe("^22.20.0 || >=24.5.0");
    const [, minor] = nvmrc.split(".").map(Number);
    expect(minor).toBeGreaterThanOrEqual(20);
    expect((JSON.parse(read("package-lock.json")) as { packages: Record<string, { engines?: { node: string } }> }).packages[""]!.engines!.node).toBe(engines);
  });

  it("every setup-node step reads it; the exceptions, on Node 24: publish.yml (npm's trusted publishing), and what signs a release or tests that", () => {
    let steps = 0, signing = 0;
    for (const f of workflows) {
      const text = read(`${WF}/${f}`);
      for (const m of text.matchAll(/uses: actions\/setup-node@[0-9a-f]{40}[^\n]*\n {8}with:\n((?: {10}[^\n]+\n)+)/g)) {
        steps++;
        if (f === "publish.yml") expect(m[1]).toContain("node-version: ${{ env.NODE_VERSION }}");
        else if (m[1]!.includes("SIGNING_NODE")) { expect(["release.yml", "ci.yml"]).toContain(f); signing++; }
        else expect({ f, with: m[1] }).toEqual({ f, with: expect.stringContaining("node-version-file: .nvmrc") });
      }
      // No 22.x pinned by hand anywhere.
      expect({ f, pinned22: /node-version: "?22\b/.test(text) }).toEqual({ f, pinned22: false });
    }
    expect(read(`${WF}/publish.yml`)).toMatch(/^ {2}NODE_VERSION: 24\.\d+\.\d+ # [^\n]*trusted publishing/m);
    expect(signing).toBe(2);
    // The Node that signs is the one CI tests the signing script with.
    const versions = ["release.yml", "ci.yml"].map((f) => /SIGNING_NODE: (24\.\d+\.\d+)/.exec(read(`${WF}/${f}`))?.[1]);
    expect(versions[0]).toMatch(/^24\./);
    expect(versions[1]).toBe(versions[0]);
    expect(steps).toBeGreaterThanOrEqual(10);
  });
});

describe("one run per pull request at a time", () => {
  it("ci, tap-interop, windows, threat-model and dco cancel a pull request's older run, and never a push to main", () => {
    for (const f of ["ci.yml", "tap-interop.yml", "windows.yml", "threat-model.yml", "dco.yml", "change-ticket.yml"]) {
      const text = read(`${WF}/${f}`);
      const m = /^concurrency:\n {2}group: (\$\{\{ [^\n]+ \}\})\n {2}cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}\n/m.exec(text);
      expect(m, f).not.toBeNull();
      // Workflows that also run on a push to main group those runs by commit, so none is cancelled or dropped.
      if (/^ {2}push:/m.test(text)) expect(m![1], f).toBe("${{ github.workflow }}-${{ github.event_name == 'pull_request' && github.ref || github.sha }}");
      else expect(m![1], f).toBe("${{ github.workflow }}-${{ github.ref }}");
    }
  });
});

describe("Semgrep", () => {
  const security = job(ci, "security");

  it("scans src, worker/src and cloud/src, says how many files of each, and fails if one had none", () => {
    expect(security).toMatch(/semgrep scan [^\n]* --sarif-output semgrep\.sarif src worker\/src cloud\/src\n/);
    expect(security).toContain('const trees=["src/","worker/src/","cloud/src/"]');
    expect(security).toContain("per.some(([,n])=>!n)");
    expect(security).toContain('tee -a "$GITHUB_STEP_SUMMARY"');
  });

  it("uploads its SARIF to code scanning, category semgrep, with the one job that may write security events", () => {
    expect(security).toMatch(/uses: github\/codeql-action\/upload-sarif@[0-9a-f]{40} # v[\d.]+\n {8}with:\n {10}sarif_file: semgrep\.sarif\n {10}category: semgrep\n/);
    expect(security).toMatch(/\n {4}permissions:\n {6}contents: read\n {6}security-events: write\n/);
    expect(ci.split("security-events: write").length - 1).toBe(1);
    // The same codeql-action commit as the other workflows' uploads.
    const pins = new Set(workflows.flatMap((f) => [...read(`${WF}/${f}`).matchAll(/github\/codeql-action\/upload-sarif@([0-9a-f]{40})/g)].map((m) => m[1])));
    expect(pins.size).toBe(1);
  });
});

describe("the README's offline check on Windows", () => {
  const win = read(`${WF}/windows.yml`);

  it("runs npm ci --ignore-scripts and npm run verify-approval on windows-latest, nothing else, on every push to main and pull request", () => {
    expect(win).toMatch(/^on:\n {2}push:\n {4}branches: \[main\]\n {2}pull_request:\n/m);
    expect(win).toContain("runs-on: windows-latest");
    expect([...win.matchAll(/^ +(?:- )?run: ([^\n]+)$/gm)].map((m) => m[1])).toEqual(["npm ci --ignore-scripts", "npm run verify-approval"]);
    expect(read("README.md")).toContain("npm run verify-approval");
    expect((JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts["verify-approval"]).toMatch(/^tsx src\/cli\/verifyReceipt\.ts docs\/runs\//);
  });

  it("pins its actions by commit like the rest, and says why it has no Harden-Runner", () => {
    for (const u of win.matchAll(/uses: ([^\s]+)/g)) expect(u[1]).toMatch(/@[0-9a-f]{40}$/);
    expect(win).not.toContain("harden-runner@");
    expect(win).toContain("Harden-Runner, the first step of every Linux job, supports Linux runners only");
  });
});

describe("dependency review", () => {
  const dr = read(`${WF}/dependency-review.yml`);
  const allowed = new Set(/allow-licenses: >-\n((?: {12}[^\n]+\n)+)/.exec(dr)![1]!.split(",").map((l) => l.trim()).filter(Boolean));

  it("fails on runtime and development dependencies, shows Scorecard, and comments only on a failure", () => {
    expect(dr).toContain("fail-on-scopes: runtime, development\n");
    expect(dr).toContain("show-openssf-scorecard: true\n");
    expect(dr).toContain("warn-on-openssf-scorecard-level: 3\n");
    expect(dr).toContain("comment-summary-in-pr: on-failure\n");
    expect(dr).toMatch(/permissions:\n {6}contents: read[^\n]*\n {6}pull-requests: write[^\n]*\n {4}steps:/);
    for (const l of ["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD", "OFL-1.1", "BlueOak-1.0.0", "CC0-1.0", "Python-2.0", "Unlicense"]) expect(allowed).toContain(l);
  });

  it("allows every licence the npm lockfiles hold today, so no dependency in use is refused", () => {
    const byName = new Set(/allow-dependencies-licenses: >-\n((?: {12}[^\n]+\n)+)/.exec(dr)![1]!.split(",").map((l) => decodeURIComponent(l.trim().replace(/^pkg:npm\//, ""))).filter(Boolean));
    // An SPDX expression without parentheses inside (all the lockfiles hold): OR needs one allowed licence, AND all.
    const ok = (expr: string) => expr.replace(/^\((.*)\)$/, "$1").split(/\s+OR\s+/).some((alt) => alt.split(/\s+AND\s+/).every((id) => allowed.has(id.trim())));
    let checked = 0;
    for (const lock of ["package-lock.json", "worker/package-lock.json", "integrations/n8n/package-lock.json", "test/interop/tap-ref-cdn-proxy.package-lock.json", "fuzz/package-lock.json"]) {
      const packages = (JSON.parse(read(lock)) as { packages: Record<string, { license?: string }> }).packages;
      for (const [path, p] of Object.entries(packages)) {
        if (!path || !p.license) continue; // our own package, or one that states no licence (dependency review lists those as unknown)
        const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
        checked++;
        if (p.license.startsWith("SEE LICENSE IN")) expect({ lock, name, allowedByName: byName.has(name) }).toEqual({ lock, name, allowedByName: true });
        else expect({ lock, name, license: p.license, allowed: ok(p.license) }).toEqual({ lock, name, license: p.license, allowed: true });
      }
    }
    expect(checked).toBeGreaterThan(500);
    expect(ok("(AFL-2.1 OR BSD-3-Clause)")).toBe(true);
    expect(ok("Apache-2.0 AND GPL-3.0-only")).toBe(false);
  });
});

// Every workflow is read with a YAML parser here, so one that does not parse fails before GitHub refuses it.
type Step = { name?: string; uses?: string; run?: string; if?: string; env?: Record<string, string>; with?: Record<string, string | number | boolean> };
type Job = { name?: string; needs?: string | string[]; if?: string; uses?: string; permissions?: Record<string, string>; strategy?: { matrix: Record<string, unknown> }; steps?: Step[]; env?: Record<string, string> };
const parsed = (f: string) => parseYaml(read(`${WF}/${f}`)) as { on: unknown; jobs: Record<string, Job> };

describe("every workflow parses", () => {
  it("as YAML, with jobs, each job's steps a list", () => {
    expect(workflows.length).toBeGreaterThanOrEqual(14);
    for (const f of workflows) {
      const wf = parsed(f);
      expect({ f, jobs: Object.keys(wf.jobs ?? {}).length > 0 }).toEqual({ f, jobs: true });
      for (const [name, j] of Object.entries(wf.jobs)) expect({ f, name, ok: j.uses !== undefined || Array.isArray(j.steps) }).toEqual({ f, name, ok: true });
    }
  });
});

// 30 Nov: Harden-Runner blocks (egress-policy: block) every job of ours that releases, publishes or deploys, each with
// its own list of hosts. The one exception, publish.yml's pypi job, stays on audit and says why in the workflow.
describe("a check piped into tee still fails its step", () => {
  type Step = { name?: string; run?: string; shell?: string; "continue-on-error"?: boolean };
  type Wf = { defaults?: { run?: { shell?: string } }; jobs: Record<string, { defaults?: { run?: { shell?: string } }; steps?: Step[] }> };
  /** GitHub's own shell is `bash -e`, without pipefail: `check | tee` then passes whatever `check` said. */
  const unguarded = (step: Step, shell?: string): string[] => {
    const run = step.run ?? "";
    if ((step.shell ?? shell) === "bash" || /set -[a-z]*o pipefail/.test(run) || step["continue-on-error"]) return [];
    return run
      .replace(/\\\n/g, " ")
      .split("\n")
      .filter((l) => /\b(?:npx|npm|node|gh|python3?|scripts\/|fuzz\/|oasdiff)\b.*\| *tee\b/.test(l) && !/^\s*(?:#|(?:if .*then )?echo |\{ echo )/.test(l))
      .filter((l) => !/\}? ?\| *tee\b.*$/.test(l) || !run.slice(run.indexOf(l) + l.length).trimStart().match(/^(?:code="\$\{PIPESTATUS\[0\]\}"|exit "\$\{PIPESTATUS\[0\]\}")/));
  };

  it("in every workflow: pipefail is on, or the first command's own exit code is read right after", () => {
    const open: string[] = [];
    let piped = 0;
    for (const f of workflows) {
      const wf = parseYaml(read(`${WF}/${f}`)) as Wf;
      for (const [name, j] of Object.entries(wf.jobs))
        for (const s of j.steps ?? []) {
          if (/\| *tee\b/.test(s.run ?? "")) piped++;
          for (const l of unguarded(s, j.defaults?.run?.shell ?? wf.defaults?.run?.shell)) open.push(`${f} ${name}: ${l.trim().slice(0, 90)}`);
        }
    }
    expect(piped).toBeGreaterThan(20);
    expect(open).toEqual([]);
  });

  it("finds one without it, and accepts each of the ways to be safe", () => {
    const run = "npx tsx scripts/scan.ts | tee -a out";
    expect(unguarded({ run })).toHaveLength(1);
    expect(unguarded({ run, shell: "bash" })).toEqual([]);
    expect(unguarded({ run: `set -o pipefail\n${run}` })).toEqual([]);
    expect(unguarded({ run: `${run}\nexit "\${PIPESTATUS[0]}"` })).toEqual([]);
    expect(unguarded({ run: 'echo "npm done" | tee -a out' })).toEqual([]);
  });
});

describe("egress blocked where the release, the packages and the deploys are made", () => {
  const GITHUB = ["github.com:443", "api.github.com:443"];
  const ARTIFACTS = ["pipelines.actions.githubusercontent.com:443", "results-receiver.actions.githubusercontent.com:443"];
  // Where gh attestation verify downloads each attestation bundle (the API's bundle_url): #555's deploy failed without it.
  const ATTESTATION_BUNDLES = "tmaproduction.blob.core.windows.net:443";
  const NODE = ["objects.githubusercontent.com:443", "release-assets.githubusercontent.com:443", "nodejs.org:443"];
  const SIGSTORE = ["fulcio.sigstore.dev:443", "rekor.sigstore.dev:443", "tuf-repo-cdn.sigstore.dev:443", "timestamp.sigstore.dev:443", "token.actions.githubusercontent.com:443"];
  const EXPECTED: Record<string, Record<string, string[]>> = {
    "release.yml": {
      gate: [...GITHUB, ...NODE],
      build: [...GITHUB, "codeload.github.com:443", ...NODE, "registry.npmjs.org:443", ...ARTIFACTS],
      sign: [...GITHUB, "codeload.github.com:443", ...NODE, ...ARTIFACTS],
      "check-signatures": [...GITHUB, "codeload.github.com:443", ...NODE, "registry.npmjs.org:443", ...ARTIFACTS],
      release: [...GITHUB, "uploads.github.com:443", "codeload.github.com:443", ...ARTIFACTS, ...SIGSTORE],
      publish: [...GITHUB, "uploads.github.com:443", ...ARTIFACTS],
    },
    "publish.yml": {
      gate: [...GITHUB, ...NODE],
      build: [...GITHUB, ...NODE, "registry.npmjs.org:443", "pypi.org:443", "files.pythonhosted.org:443", ...ARTIFACTS],
      npm: [...GITHUB, ...NODE, "registry.npmjs.org:443", ...ARTIFACTS, ...SIGSTORE],
    },
    "mcp-publish.yml": { gate: [...GITHUB, ...NODE], publish: [...GITHUB, "objects.githubusercontent.com:443", "release-assets.githubusercontent.com:443", "token.actions.githubusercontent.com:443", "registry.modelcontextprotocol.io:443"] },
    "deploy.yml": {
      build: [...GITHUB, ...NODE, "registry.npmjs.org:443", ...ARTIFACTS, ...SIGSTORE],
      "code-manifest": [...GITHUB, ...NODE, "registry.npmjs.org:443", ...ARTIFACTS, "tuf-repo-cdn.sigstore.dev:443", ATTESTATION_BUNDLES, "rekor.sigstore.dev:443"],
      "purser-try": [...GITHUB, ...NODE, "registry.npmjs.org:443", ...ARTIFACTS, "tuf-repo-cdn.sigstore.dev:443", ATTESTATION_BUNDLES, "api.cloudflare.com:443", "purser-try.max-31b.workers.dev:443"],
      kit11: [...GITHUB, ...NODE, "registry.npmjs.org:443", ...ARTIFACTS, "tuf-repo-cdn.sigstore.dev:443", ATTESTATION_BUNDLES, "api.cloudflare.com:443", "kit11.max-31b.workers.dev:443"],
    },
  };
  const harden = (j: Job) => j.steps?.[0];

  it("each of those jobs starts with Harden-Runner on block, listing at least its hosts, one host:443 per line (folded, no wildcards)", () => {
    for (const [f, jobs] of Object.entries(EXPECTED)) {
      const wf = parsed(f);
      for (const [name, hosts] of Object.entries(jobs)) {
        const h = harden(wf.jobs[name]!)!;
        expect({ f, name, uses: h.uses }).toEqual({ f, name, uses: expect.stringMatching(/^step-security\/harden-runner@[0-9a-f]{40}$/) });
        expect({ f, name, policy: h.with?.["egress-policy"] }).toEqual({ f, name, policy: "block" });
        const listed = String(h.with?.["allowed-endpoints"] ?? "").trim().split(/\s+/);
        for (const host of hosts) expect({ f, name, host, listed: listed.includes(host) }).toEqual({ f, name, host, listed: true });
        for (const e of listed) expect({ f, name, e }).toEqual({ f, name, e: expect.stringMatching(/^[a-z0-9.-]+\.[a-z]+:443$/) });
        // Folded (>), so the agent gets one space-separated list (a literal | block becomes one entry: harden-runner#718).
        expect(read(`${WF}/${f}`)).not.toMatch(/allowed-endpoints: \|/);
      }
    }
  });

  it("every job of release.yml and deploy.yml that runs steps blocks; publish.yml's pypi job alone audits, and says why", () => {
    for (const f of ["release.yml", "deploy.yml", "mcp-publish.yml"]) {
      for (const [name, j] of Object.entries(parsed(f).jobs)) if (j.steps) expect({ f, name, policy: harden(j)?.with?.["egress-policy"] }).toEqual({ f, name, policy: "block" });
    }
    const pub = parsed("publish.yml").jobs;
    expect(Object.entries(pub).map(([n, j]) => [n, harden(j)?.with?.["egress-policy"]])).toEqual([["gate", "block"], ["build", "block"], ["npm", "block"], ["pypi", "audit"]]);
    expect(read(`${WF}/publish.yml`)).toContain("# Audit, not block, for this job alone (30 November): pypa/gh-action-pypi-publish runs a container image");
  });
});

// 30 Nov: a tag is released only from main, and only when its required checks passed on its commit.
describe("the release gate", () => {
  const rel = parsed("release.yml");

  it("is release.yml's first job; the release waits for it; it reads the checks with a read-only token", () => {
    expect(Object.keys(rel.jobs)[0]).toBe("gate");
    expect(rel.jobs.build!.needs).toBe("gate");
    expect(rel.jobs.sign!.needs).toEqual(["gate", "build"]);
    expect(rel.jobs.release!.needs).toEqual(["gate", "build", "sign", "check-signatures"]);
    expect(rel.jobs.gate!.permissions).toEqual({ contents: "read", checks: "read" });
    const run = rel.jobs.gate!.steps!.map((s) => s.run ?? "").join("\n");
    expect(run).toContain('git merge-base --is-ancestor "$commit" origin/main');
    expect(run).toContain('gh api --paginate --slurp "repos/$REPO/commits/$commit/check-runs?per_page=100"');
    expect(run).toContain("node scripts/release-gate.ts");
    expect(rel.jobs.gate!.steps!.find((s) => s.uses?.startsWith("actions/checkout@"))?.with?.["fetch-depth"]).toBe(0);
  });

  it("requires every check the ruleset requires that runs on main, all of them jobs of ci.yml", () => {
    const ciJobs = parsed("ci.yml").jobs;
    for (const name of REQUIRED_ON_MAIN) expect({ name, inCi: name in ciJobs }).toEqual({ name, inCi: true });
    expect([...REQUIRED_ON_MAIN].sort()).toEqual(["firefox", "formal", "formal-dafny", "judge", "reuse", "secrets", "security", "test", "webkit"]);
  });

  const run = (name: string, conclusion: string | null, o: Partial<CheckRun> = {}): CheckRun =>
    ({ id: 1, name, status: conclusion === null ? "in_progress" : "completed", conclusion, started_at: "2026-11-30T10:00:00Z", app: { slug: "github-actions" }, ...o });
  const all = (c = "success") => REQUIRED_ON_MAIN.map((n) => run(n, c));
  const commit = "a".repeat(40);

  it("passes a commit on main whose required checks all passed", () => {
    expect(releaseGate({ tag: "v1.7.0", commit, onMain: true, runs: [...all(), run("try-walk", "failure")] })).toEqual({ problems: [], pending: [] });
  });

  it("refuses a commit not on main, a missing or failed check, and another app's check of the same name", () => {
    expect(releaseGate({ tag: "v1.7.0", commit, onMain: false, runs: all() }).problems).toEqual([expect.stringMatching(/is not on origin\/main/)]);
    expect(releaseGate({ tag: "v1.7.0", commit, onMain: true, runs: all().filter((r) => r.name !== "firefox") }).problems).toEqual([expect.stringMatching(/firefox has not run/)]);
    expect(releaseGate({ tag: "v1.7.0", commit, onMain: true, runs: [...all().filter((r) => r.name !== "test"), run("test", "failure")] }).problems).toEqual([expect.stringMatching(/test is failure/)]);
    expect(releaseGate({ tag: "v1.7.0", commit, onMain: true, runs: [...all().filter((r) => r.name !== "test"), run("test", "skipped")] }).problems).toEqual([expect.stringMatching(/test is skipped/)]);
    const forged = [...all().filter((r) => r.name !== "test"), run("test", "success", { app: { slug: "some-app" } })];
    expect(releaseGate({ tag: "v1.7.0", commit, onMain: true, runs: forged }).problems).toEqual([expect.stringMatching(/test has not run/)]);
    expect(releaseGate({ tag: "v1.7.0", commit: "", onMain: true, runs: all() }).problems[0]).toMatch(/no commit/);
  });

  // v1.7.1, 3 Dec: the tag was pushed while main's CI still ran; `test` and `judge` are summary jobs that appear only
  // after their shards, so the gate read them as "has not run" and refused at once instead of waiting.
  it("waits for a summary check whose own shards are still running, and refuses one with no run at all", () => {
    const shardsRunning = [...all().filter((r) => r.name !== "test" && r.name !== "judge"), run("test (shard 2/4)", null), run("judge (pages)", null)];
    expect(releaseGate({ tag: "v1.7.1", commit, onMain: true, runs: shardsRunning })).toEqual({ problems: [], pending: ["test is waiting for test (shard 2/4)", "judge is waiting for judge (pages)"] });
    const shardsDone = [...all().filter((r) => r.name !== "test"), run("test (shard 2/4)", "success")];
    expect(releaseGate({ tag: "v1.7.1", commit, onMain: true, runs: shardsDone }).problems).toEqual([expect.stringMatching(/test has not run/)]);
    const otherApp = [...all().filter((r) => r.name !== "test"), run("test (shard 1/4)", null, { app: { slug: "some-app" } })];
    expect(releaseGate({ tag: "v1.7.1", commit, onMain: true, runs: otherApp }).problems).toEqual([expect.stringMatching(/test has not run/)]);
  });

  it("takes the latest run of a check (a re-run that passed after a failure), and waits for one still running", () => {
    const rerun = [...all().filter((r) => r.name !== "judge"), run("judge", "failure", { id: 5, started_at: "2026-11-30T09:00:00Z" }), run("judge", "success", { id: 6, started_at: "2026-11-30T09:30:00Z" })];
    expect(releaseGate({ tag: "v1.7.0", commit, onMain: true, runs: rerun })).toEqual({ problems: [], pending: [] });
    const running = [...all().filter((r) => r.name !== "webkit"), run("webkit", null)];
    expect(releaseGate({ tag: "v1.7.0", commit, onMain: true, runs: running })).toEqual({ problems: [], pending: ["webkit is in_progress"] });
  });

  it("reads gh api --paginate --slurp's pages of check runs", () => {
    const pages = [{ total_count: 2, check_runs: [run("test", "success")] }, { total_count: 2, check_runs: [run("judge", "success")] }];
    expect(parseCheckRuns(JSON.stringify(pages)).map((r) => r.name)).toEqual(["test", "judge"]);
    expect(parseCheckRuns(JSON.stringify(pages[0]))).toHaveLength(1);
  });

  it("the script exits 0, 1 or 75 (wait), run as the workflow runs it (node strips the types)", () => {
    const dir = mkdtempSync(join(tmpdir(), "gate-"));
    const go = (runs: CheckRun[], onMain: boolean) => {
      writeFileSync(join(dir, "runs.json"), JSON.stringify([{ check_runs: runs }]));
      return spawnSync(process.execPath, ["scripts/release-gate.ts"], { encoding: "utf8", env: { ...process.env, TAG: "v9.9.9", TAG_COMMIT: commit, ON_MAIN: String(onMain), CHECK_RUNS_JSON: join(dir, "runs.json") } });
    };
    expect(go(all(), true).status).toBe(0);
    expect(go(all(), false).status).toBe(1);
    expect(go(all(), false).stdout).toContain("::error title=Release gate::");
    expect(go([...all().filter((r) => r.name !== "test"), run("test", null)], true).status).toBe(75);
  });

  // 3 Dec: v1.6.1 and v1.7.0 were built by runs by hand started on main, so their SLSA provenance names main, not the
  // tag. A run by hand must now be started on the tag itself.
  it("refuses a run by hand that is not started on the tag it releases", () => {
    const step = rel.jobs.gate!.steps!.find((s) => s.name?.startsWith("Check the tag's name"))!;
    expect(step.run).toContain('if [ "$GITHUB_REF" != "refs/tags/$TAG" ]; then');
    expect(step.run).toContain("gh workflow run release.yml --ref $TAG -f tag=$TAG");
    const gateSteps = rel.jobs.gate!.steps!.map((s) => s.name ?? s.uses ?? "");
    expect(gateSteps.indexOf(step.name!)).toBeLessThan(gateSteps.findIndex((s) => s.startsWith("actions/checkout@")));
  });
});

// 24 Dec 2026: what can sign or publish runs no development tool, reads no shared cache, and starts on the tag.
describe("the jobs that sign, publish or hold a secret", () => {
  const runs = (j: Job) => (j.steps ?? []).map((s) => s.run ?? "").join("\n");
  const rel = parsed("release.yml").jobs;

  it("release.yml builds and scans in a job that can only read; the signing job installs nothing and checks the files against the tag; what checks the signatures holds no secret", () => {
    expect(rel.build!.permissions).toEqual({ contents: "read" });
    expect(JSON.stringify(rel.build)).not.toContain("secrets.");
    expect(runs(rel.build!)).toContain("npx tsx scripts/secret-scan-artifacts.ts");
    const sign = runs(rel.sign!);
    // No package reaches the job with the secrets, nor the one that writes the release: nothing installed, no registry.
    for (const j of [rel.sign!, rel.release!]) {
      expect(runs(j)).not.toMatch(/\b(npm|npx|tsx|pnpm|yarn|pip|curl|wget)\b(?! run pq-release-verify| run verify-release)/);
      expect(JSON.stringify(j.steps![0])).not.toContain("registry.npmjs.org");
    }
    expect(rel.sign!.permissions).toEqual({ contents: "read" });
    expect(Object.entries(rel).filter(([, j]) => JSON.stringify(j).includes("secrets.")).map(([n]) => n)).toEqual(["sign"]);
    expect(rel["check-signatures"]!.permissions).toEqual({ contents: "read" });
    expect(runs(rel["check-signatures"]!).match(/npm ci[^\n]*/g)).toEqual(["npm ci --omit=dev --ignore-scripts --no-audit --no-fund"]);
    for (const j of [rel["check-signatures"]!, rel.release!]) expect(runs(j)).toContain('sha256sum --strict -c "$RUNNER_TEMP/signed.sha256"');
    expect(sign).toContain('cmp "$RUNNER_TEMP/again.tar.gz" "dist/x402-business-agents-$TAG.tar.gz"');
    expect(sign).toContain('node scripts/sbom-reproducible.mjs compare docs/security/sbom.cdx.json "dist/x402-business-agents-$TAG.sbom.cdx.json"');
    const names = rel.sign!.steps!.map((s) => s.name ?? "");
    expect(names.indexOf("Check both files against the tag")).toBeGreaterThan(-1);
    expect(names.indexOf("Check both files against the tag")).toBeLessThan(names.findIndex((n) => n.startsWith("Post-quantum signature")));
  });

  const sh = (run: string, env: Record<string, string>) => spawnSync("bash", ["-e", "-c", run], { encoding: "utf8", env: { PATH: process.env.PATH!, ...env } }).status;

  it("publish.yml refuses to publish from a branch, or one tag on a run of another; the registries wait for its gate", () => {
    const { gate, build, npm, pypi } = parsed("publish.yml").jobs;
    const step = gate!.steps!.find((s) => s.name?.startsWith("The run is on the version tag"))!.run!;
    expect(sh(step, { GITHUB_REF: "refs/tags/v2.0.0", ASKED: "" })).toBe(0);
    expect(sh(step, { GITHUB_REF: "refs/tags/v2.0.0", ASKED: "v2.0.0" })).toBe(0);
    expect(sh(step, { GITHUB_REF: "refs/heads/main", ASKED: "v2.0.0" })).toBe(1);
    expect(sh(step, { GITHUB_REF: "refs/heads/v2.0.0", ASKED: "refs/tags/v2.0.0" })).toBe(1);
    expect(sh(step, { GITHUB_REF: "refs/tags/v2.0.0", ASKED: "v1.0.0" })).toBe(1);
    expect(runs(gate!)).toContain('git merge-base --is-ancestor "$commit" origin/main');
    expect(runs(gate!)).toContain("node scripts/release-gate.ts");
    expect(gate!.permissions).toEqual({ contents: "read", checks: "read" });
    expect((build as { if?: string }).if).toBe("${{ !cancelled() && (needs.gate.result == 'success' || (inputs.dry_run && needs.gate.result == 'skipped')) }}");
    for (const j of [npm!, pypi!]) expect(j.needs).toEqual(["gate", "build"]);
  });

  it("mcp-publish.yml refuses a branch, and a called tag that is not the run's", () => {
    const { gate, publish } = parsed("mcp-publish.yml").jobs, step = gate!.steps!.find((s) => s.name === "Started on the release tag")!.run!;
    expect(publish!.needs).toBe("gate");
    expect(gate!.permissions).toEqual({ contents: "read", checks: "read" });
    // What checks main and its required checks is publish.yml's own step, word for word.
    const last = (j: Job) => j.steps!.at(-1)!;
    expect(last(gate!).run).toBe(last(parsed("publish.yml").jobs.gate!).run);
    expect(sh(step, { GITHUB_REF: "refs/tags/v2.0.0", CALLED_TAG: "" })).toBe(0);
    expect(sh(step, { GITHUB_REF: "refs/tags/v2.0.0", CALLED_TAG: "v2.0.0" })).toBe(0);
    expect(sh(step, { GITHUB_REF: "refs/heads/main", CALLED_TAG: "" })).toBe(1);
    expect(sh(step, { GITHUB_REF: "refs/tags/v2.0.0", CALLED_TAG: "v1.0.0" })).toBe(1);
  });

  it("a tag that is no final version never reaches the registry, and does not fail the release it made", () => {
    expect((rel["mcp-registry"] as { if?: string }).if).toBe("${{ !contains(needs.release.outputs.tag, '-') }}");
    expect((parsed("mcp-publish.yml").jobs.gate as { if?: string }).if).toBe("${{ github.event_name != 'release' || !github.event.release.prerelease }}");
    // The caller hands on every permission the called workflow's jobs ask for: without one, GitHub refuses the whole file.
    expect(rel["mcp-registry"]!.permissions).toEqual({ contents: "read", checks: "read", "id-token": "write" });
  });

  it("no job that names a secret or can write reads the npm cache or runs install scripts", () => {
    const bad: string[] = [];
    for (const f of readdirSync(WF).filter((x) => x.endsWith(".yml"))) {
      const wf = parsed(f) as unknown as { permissions?: unknown; jobs: Record<string, Job> };
      for (const [name, j] of Object.entries(wf.jobs)) {
        const text = JSON.stringify(j).replaceAll("secrets.GITHUB_TOKEN", "");
        const writes = Object.entries((j.permissions ?? {}) as Record<string, string>).filter(([k, v]) => v === "write" && k !== "security-events").length > 0;
        if (!text.includes("secrets.") && !writes) continue;
        for (const s of j.steps ?? []) {
          if (s.uses?.startsWith("actions/setup-node@") && s.with?.cache) bad.push(`${f} ${name}: npm cache`);
          for (const line of (s.run ?? "").split("\n")) if (/\bnpm (--prefix \S+ )?ci\b/.test(line) && !line.includes("--ignore-scripts")) bad.push(`${f} ${name}: ${line.trim()}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});

// 3 Dec (release-verify run 47008170651): the provenance slsa-verifier verified, read against the tag's commit.
describe("a release's SLSA provenance", () => {
  const repo = "agamemnon-coder/x402-business-agents";
  const tagCommit = "f578b53abcd9f0ceef01669ce46af80fa541275f";
  const statement = (tag: string, o: { ref?: string; sha1?: string; event?: string; inputs?: unknown; entryPoint?: string; names?: string[] } = {}) => ({
    _type: "https://in-toto.io/Statement/v0.1",
    predicateType: "https://slsa.dev/provenance/v0.2",
    subject: (o.names ?? [`x402-business-agents-${tag}.tar.gz`, `x402-business-agents-${tag}.sbom.cdx.json`]).map((name) => ({ name, digest: { sha256: "0".repeat(64) } })),
    predicate: {
      builder: { id: "https://github.com/slsa-framework/slsa-github-generator/.github/workflows/generator_generic_slsa3.yml@refs/tags/v2.1.0" },
      invocation: {
        configSource: { uri: `git+https://github.com/${repo}@${o.ref ?? `refs/tags/${tag}`}`, digest: { sha1: o.sha1 ?? tagCommit }, entryPoint: o.entryPoint ?? ".github/workflows/release.yml" },
        environment: { github_event_name: o.event ?? "push", github_ref: o.ref ?? `refs/tags/${tag}`, github_event_payload: o.inputs === undefined ? {} : { inputs: o.inputs } },
      },
    },
  });
  const v170 = BUILT_BY_DISPATCH_FROM_MAIN["v1.7.0"]!;
  const fromMain = (tag = "v1.7.0", o: Parameters<typeof statement>[1] = {}) =>
    statement(tag, { ref: "refs/heads/main", sha1: v170.workflowCommit, event: "workflow_dispatch", inputs: { tag }, ...o });

  it("pins the tag for every release but v1.6.1 and v1.7.0, built by hand from main", () => {
    expect(sourceFlag("v1.6.0")).toBe("--source-tag=v1.6.0");
    expect(sourceFlag("v1.7.1")).toBe("--source-tag=v1.7.1");
    expect(sourceFlag("v1.6.1")).toBe("--source-branch=main");
    expect(sourceFlag("v1.7.0")).toBe("--source-branch=main");
    expect(sourceFlag("constructor")).toBe("--source-tag=constructor");
    expect(Object.keys(BUILT_BY_DISPATCH_FROM_MAIN)).toEqual(["v1.6.1", "v1.7.0"]);
  });

  it("passes a release built from its tag, at the tag's commit, by a push or a run by hand on the tag", () => {
    expect(checkProvenance({ tag: "v1.6.0", tagCommit, repo, statements: [statement("v1.6.0")] })).toEqual({ problems: [], summary: "v1.6.0: PASSED, built from refs/tags/v1.6.0 at the tag's commit f578b53" });
    expect(checkProvenance({ tag: "v1.6.0", tagCommit, repo, statements: [statement("v1.6.0", { event: "workflow_dispatch", inputs: { tag: "v1.6.0" } })] }).problems).toEqual([]);
  });

  it("refuses provenance at another commit than the tag's, from another workflow or repository, or for missing files", () => {
    const other = "b".repeat(40);
    expect(checkProvenance({ tag: "v1.6.0", tagCommit: other, repo, statements: [statement("v1.6.0")] }).problems).toEqual([expect.stringMatching(/built at f578b53a.*not the tag's commit b{40}/)]);
    expect(checkProvenance({ tag: "v1.6.0", tagCommit, repo, statements: [statement("v1.6.0", { entryPoint: ".github/workflows/ci.yml" })] }).problems).toEqual([expect.stringMatching(/not \.github\/workflows\/release\.yml/)]);
    expect(checkProvenance({ tag: "v1.6.0", tagCommit, repo: "someone/fork", statements: [statement("v1.6.0")] }).problems).toEqual([expect.stringMatching(/not someone\/fork@refs\/tags\/v1\.6\.0/)]);
    expect(checkProvenance({ tag: "v1.6.0", tagCommit, repo, statements: [statement("v1.6.0", { names: ["x402-business-agents-v1.6.0.tar.gz"] })] }).problems).toEqual(["no verified provenance for x402-business-agents-v1.6.0.sbom.cdx.json"]);
    expect(checkProvenance({ tag: "v1.6.0", tagCommit, repo, statements: [] }).problems).toContain("slsa-verifier printed no provenance");
    expect(checkProvenance({ tag: "v1.6.0", tagCommit, repo, statements: [statement("v1.6.0", { event: "workflow_dispatch", inputs: { tag: "v1.5.0" } })] }).problems).toEqual([expect.stringMatching(/a run by hand for v1\.5\.0, not v1\.6\.0/)]);
    expect(checkProvenance({ tag: "v1.6.0", tagCommit, repo, statements: [statement("v1.6.0", { event: "pull_request_target" })] }).problems).toEqual([expect.stringMatching(/started by pull_request_target/)]);
  });

  it("refuses a release built from a branch unless it is one of the two pinned, and says a pinned one was built by hand", () => {
    expect(checkProvenance({ tag: "v1.7.1", tagCommit, repo, statements: [fromMain("v1.7.1", { sha1: tagCommit })] }).problems).toEqual([expect.stringMatching(/source git\+https:\/\/github\.com\/.*@refs\/heads\/main, not .*@refs\/tags\/v1\.7\.1/)]);
    const ok = checkProvenance({ tag: "v1.7.0", tagCommit: v170.tagCommit, repo, statements: [fromMain()] });
    expect(ok.problems).toEqual([]);
    expect(ok.summary).toBe("v1.7.0: PASSED, built by workflow_dispatch from refs/heads/main at 31244f5 for v1.7.0 (not from a tag push): the provenance names main's commit, which contains the tag's commit 43a423c; the tarball is tied to the tag by the reproducible build");
  });

  it("refuses a pinned release whose tag moved, whose run was for another tag, or that names another commit of main", () => {
    expect(checkProvenance({ tag: "v1.7.0", tagCommit, repo, statements: [fromMain()] }).problems).toEqual([expect.stringMatching(/v1\.7\.0 is at f578b53abcd9, not 43a423c87acb as when it was built/)]);
    expect(checkProvenance({ tag: "v1.7.0", tagCommit: v170.tagCommit, repo, statements: [fromMain("v1.7.0", { inputs: { tag: "v1.6.1" } })] }).problems).toEqual([expect.stringMatching(/a run by hand for v1\.6\.1, not v1\.7\.0/)]);
    expect(checkProvenance({ tag: "v1.7.0", tagCommit: v170.tagCommit, repo, statements: [fromMain("v1.7.0", { sha1: v170.tagCommit })] }).problems).toEqual([expect.stringMatching(/not the run's commit 31244f54/)]);
    expect(checkProvenance({ tag: "v1.7.0", tagCommit: v170.tagCommit, repo, statements: [fromMain("v1.7.0", { event: "push" })] }).problems).toEqual([expect.stringMatching(/started by push/)]);
    expect(checkProvenance({ tag: "v1.7.0", tagCommit: v170.tagCommit, repo, statements: [statement("v1.7.0", { sha1: v170.tagCommit })] }).problems).toEqual(
      expect.arrayContaining([expect.stringMatching(/@refs\/tags\/v1\.7\.0, not .*@refs\/heads\/main/)]));
  });

  it("release-verify runs slsa-verifier with the script's source flag, then checks what it verified; the script runs as the workflow runs it", () => {
    const verify = read(`${WF}/release-verify.yml`);
    expect(verify).toContain('source_flag="$(node ../scripts/release-provenance.ts source "$TAG")"');
    expect(verify).toContain('--source-uri "github.com/$REPO" "$source_flag" --print-provenance > verified.jsonl');
    expect(verify).toContain('TAG_COMMIT="$tag_commit" node ../scripts/release-provenance.ts check verified.jsonl');
    expect(verify).toContain('gh api "repos/$REPO/commits/refs/tags/$TAG" --jq .sha');
    expect(verify).not.toMatch(/--source-branch|--source-tag "\$TAG"/);
    const dir = mkdtempSync(join(tmpdir(), "prov-"));
    writeFileSync(join(dir, "v.jsonl"), [statement("v1.6.0"), statement("v1.6.0")].map((s) => JSON.stringify(s)).join("\n") + "\n");
    const go = (tag: string, commit: string, ...args: string[]) =>
      spawnSync(process.execPath, ["scripts/release-provenance.ts", ...args], { encoding: "utf8", env: { ...process.env, TAG: tag, TAG_COMMIT: commit, REPO: repo } });
    expect(go("v1.6.0", tagCommit, "check", join(dir, "v.jsonl"))).toMatchObject({ status: 0, stdout: "v1.6.0: PASSED, built from refs/tags/v1.6.0 at the tag's commit f578b53\n" });
    const bad = go("v1.6.0", "c".repeat(40), "check", join(dir, "v.jsonl"));
    expect(bad.status).toBe(1);
    expect(bad.stdout.trim().split("\n")).toEqual([expect.stringMatching(/^::error title=SLSA provenance::.*not the tag's commit c{40}$/)]);
    expect(go("", "", "source", "v1.7.0").stdout).toBe("--source-branch=main\n");
    expect(go("", "", "nonsense").status).toBe(2);
  });
});

// 30 Nov: OpenSSF Scorecard's Pinned-Dependencies (9 of 10) flagged two things: the SLSA generator by tag (the owner's
// decision, its README requires a tag) and publish.yml's `npm install <tarball>`. No workflow step installs without a
// lockfile or hashes now.
describe("every install in the workflows is pinned", () => {
  it("npm installs only with npm ci (a lockfile), pip only with --require-hashes or a local wheel without the index", () => {
    for (const f of workflows) {
      for (const [name, j] of Object.entries(parsed(f).jobs)) {
        for (const s of j.steps ?? []) {
          for (const line of (s.run ?? "").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))) {
            expect({ f, name, line, npmInstall: /\bnpm (install|i|add)\b/.test(line) }).toEqual({ f, name, line, npmInstall: false });
            if (/\bpip3? install\b|-m pip install\b/.test(line)) expect({ f, line, pinned: /--require-hashes|--no-index/.test(line) }).toEqual({ f, line, pinned: true });
            expect({ f, line, pipeToShell: /\b(curl|wget)\b[^|]*\|\s*(ba)?sh\b/.test(line) }).toEqual({ f, line, pipeToShell: false });
          }
        }
      }
    }
  });
});

// 3 Dec: five checkouts in ci.yml kept the job's token in .git/config (actions/checkout's default), while
// docs/security/osps-baseline.md says checkouts set persist-credentials: false; and dco.yml's one job had no
// Harden-Runner, while the docs say only the Windows job goes without it. Both now hold in every workflow.
describe("every checkout and every Linux job", () => {
  it("checks out with persist-credentials: false, so no later step or upload finds the token on disk", () => {
    for (const f of workflows) {
      for (const [name, j] of Object.entries(parsed(f).jobs)) {
        for (const s of (j.steps ?? []).filter((x) => x.uses?.startsWith("actions/checkout@"))) expect({ f, name, persist: s.with?.["persist-credentials"] }).toEqual({ f, name, persist: false });
      }
    }
  });

  it("starts with Harden-Runner, but for the Windows job, where it does not run", () => {
    const without: string[] = [];
    for (const f of workflows) {
      for (const [name, j] of Object.entries(parsed(f).jobs)) if (j.steps && !j.steps[0]?.uses?.startsWith("step-security/harden-runner@")) without.push(`${f} ${name}`);
    }
    expect(without).toEqual(["windows.yml verify-windows"]);
  });
});

// 3 Dec: GitHub's Copilot coding agent runs the job named copilot-setup-steps before it starts. It reads only the
// repository, installs from the lockfile and the dev container's pinned tools, and uses no secret.
describe("the Copilot coding agent's setup", () => {
  const f = "copilot-setup-steps.yml";
  const text = read(`${WF}/${f}`);
  const wf = parsed(f);

  it("is one job named copilot-setup-steps, read-only, under GitHub's 59-minute limit", () => {
    expect(Object.keys(wf.jobs)).toEqual(["copilot-setup-steps"]);
    const j = wf.jobs["copilot-setup-steps"]! as Job & { "timeout-minutes"?: number };
    expect(j.permissions).toEqual({ contents: "read" });
    expect(text).toMatch(/^permissions: \{\}$/m);
    expect(j["timeout-minutes"]).toBeLessThanOrEqual(59);
  });

  it("hardens the runner, checks out without credentials, runs Node from .nvmrc with npm's cache, npm ci, then the dev container's tools", () => {
    const steps = wf.jobs["copilot-setup-steps"]!.steps!;
    expect(steps.map((s) => s.uses?.replace(/@.*/, "") ?? s.run)).toEqual(["step-security/harden-runner", "actions/checkout", "actions/setup-node", "npm ci", "bash .devcontainer/tools.sh"]);
    for (const s of steps.filter((x) => x.uses)) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
    // The same pins as ci.yml, not new ones.
    for (const s of steps.filter((x) => x.uses)) expect(ci).toContain(`uses: ${s.uses}`);
    expect(steps[0]!.with).toEqual({ "egress-policy": "audit" });
    expect(steps[1]!.with).toEqual({ "persist-credentials": false });
    expect(steps[2]!.with).toEqual({ "node-version-file": ".nvmrc", cache: "npm" });
    expect(text).not.toMatch(/secrets\.|\$\{\{\s*github\.token/);
  });
});

// 30 Nov: the Python client on every Python its package says it supports.
describe("the Python client's versions", () => {
  it("requires Python 3.10 or later, says it is stable (1.x, 2.x since v2.0.0), and CI runs its tests on 3.10 to 3.14 with a pinned setup-python", () => {
    const py = read("sdk/python/pyproject.toml");
    expect(py).toContain('requires-python = ">=3.10"');
    expect(py).toContain('"Development Status :: 5 - Production/Stable"');
    const versions = ["3.10", "3.11", "3.12", "3.13", "3.14"];
    for (const v of versions) expect(py).toContain(`"Programming Language :: Python :: ${v}"`);
    expect(read("sdk/python/purser_client/__init__.py")).toMatch(/^__version__ = "[12]\.\d+\.\d+"$/m); // 13 Dec 2026: 2.0.0 with Purser v2.0.0
    const job = parsed("python-sdk.yml").jobs.python!;
    expect(job.strategy!.matrix).toEqual({ python: versions });
    const setup = job.steps!.find((s) => s.uses?.startsWith("actions/setup-python@"))!;
    expect(setup.uses).toMatch(/^actions\/setup-python@[0-9a-f]{40}$/);
    expect(setup.with!["python-version"]).toBe("${{ matrix.python }}");
    expect(job.steps!.at(-1)!.run).toBe("python -B sdk/python/tests/test_client.py -v");
    expect(job.steps![0]!.with!["egress-policy"]).toBe("block");
  });
});

// 30 Nov: the test job split for speed (31 minutes in one runner); its required name stays, and fails with any part.
describe("ci.yml: the test check in parts, and the browser jobs skipped on documentation-only changes", () => {
  const jobs = parsed("ci.yml").jobs;

  it("shards vitest four ways with blob reports, and test merges them and fails unless every part passed", () => {
    expect(jobs["test-shard"]!.strategy!.matrix).toEqual({ shard: [1, 2, 3, 4] });
    const shardRun = jobs["test-shard"]!.steps!.map((s) => s.run ?? "").join("\n");
    expect(shardRun).toContain('npx vitest run --shard="$SHARD/4" --reporter=default --reporter=github-actions --reporter=blob --outputFile.blob="vitest-blob/blob-$SHARD.json" $COVERAGE');
    // Coverage in every shard, pull requests too since 2 Dec (+~15% per shard, off the critical path once judge is
    // split), its floors checked on the merge (never per shard).
    expect(jobs["test-shard"]!.env!.COVERAGE).toBe("--coverage --coverage.thresholds.statements=0 --coverage.thresholds.branches=0");
    const mergeStep = jobs.test!.steps!.find((s) => s.run?.includes("--merge-reports"))!;
    expect(mergeStep.run).toContain("npx vitest run --merge-reports=vitest-blob --coverage && npx tsx test/coverage-areas.ts");
    expect(mergeStep.run).not.toContain("WITH_COVERAGE");
    const t = jobs.test!;
    expect(t.needs).toEqual(["static", "test-shard", "test-extra", "test-d1"]);
    // The cloud's tests on D1, in three parts since 22 Dec: together the whole list, each part run.
    expect(jobs["test-d1"]!.strategy!.matrix).toEqual({ shard: [1, 2, 3] });
    expect(jobs["test-d1"]!.steps!.at(-1)!.run).toBe('npm run test:d1 -- --shard="$SHARD/3"');
    expect(t.if).toBe("${{ !cancelled() }}");
    const last = t.steps!.at(-1)!;
    expect(last.if).toBe("always()");
    expect(last.env!.RESULTS).toBe("${{ toJSON(needs) }}");
    expect(last.run).toContain('v.result!=="success"');
    expect(last.run).toContain("process.exit(1)");
    const merge = t.steps!.find((s) => s.run?.includes("--merge-reports"))!.run!;
    expect(merge).toContain('test "$(ls vitest-blob | wc -l)" = 5');
    // 24 Dec: the shards leave the signature mathematics to test-extra, which runs it without coverage; both parts run.
    expect(jobs["test-shard"]!.steps!.find((s) => s.run?.includes("--shard="))!.env!.PURSER_TEST_PART).toBe("rest");
    const crypto = jobs["test-extra"]!.steps!.find((s) => s.env?.PURSER_TEST_PART === "crypto")!;
    expect(crypto.run).toBe('npx vitest run --reporter=default --reporter=github-actions --reporter=blob --outputFile.blob="vitest-blob/blob-crypto.json"');
    // What the one test job ran is all still run somewhere.
    const everything = Object.values(jobs).flatMap((j) => j.steps ?? []).map((s) => s.run ?? "").join("\n");
    for (const cmd of ["npm run typecheck", "npm run lint", "npm run test:shim", "npm run -s ap-hostile-eval", "npm run relay:pages", "npm run test:d1", "npx tsx scripts/audit-check.ts", "npx tsc --noEmit && npm audit --audit-level=low"]) {
      expect({ cmd, run: everything.includes(cmd) }).toEqual({ cmd, run: true });
    }
  });

  it("keeps every required check's name a job of ci.yml, and the browser jobs run unless changes said documentation only", () => {
    for (const name of ["test", "judge", "firefox", "webkit", "security", "secrets", "formal", "formal-dafny", "reuse"]) {
      expect({ name, job: name in jobs, renamed: jobs[name]?.name }).toEqual({ name, job: true, renamed: undefined });
    }
    for (const name of ["judge-browser", "try-walk", "webkit", "firefox"]) {
      expect(jobs[name]!.needs).toBe("changes");
      expect(jobs[name]!.if).toBe("${{ !cancelled() && (needs.changes.result != 'success' || needs.changes.outputs.docs-only != 'true') }}");
      const keep = jobs[name]!.steps!.at(-1)!;
      expect({ name, if: keep.if, path: keep.with?.path }).toEqual({ name, if: "failure()", path: "test-results/" });
    }
    const decide = jobs.changes!.steps!.find((s) => s.name === "Documentation only?")!;
    expect(decide.run).toContain("node scripts/ci-changes.ts");
    // The rule is the base branch's copy, not the pull request's.
    expect(jobs.changes!.steps!.find((s) => s.uses?.startsWith("actions/checkout@"))!.with!.ref).toBe("${{ github.event.pull_request.base.sha }}");
  });

  // 2 Dec: judge took 22-26 minutes in one runner, the longest job of every run; its browser checks run in parallel
  // groups (judge-browser), and the job named judge, the required check, fails unless every group passed (skipped only
  // on a documentation-only pull request).
  it("runs judge's browser checks in parallel groups, each check once, and judge fails unless every group passed", () => {
    const jb = jobs["judge-browser"]!;
    expect(jb.name).toBe("judge (${{ matrix.group }})");
    const groups = (jb.strategy!.matrix.group as string[]);
    expect(groups.length).toBeGreaterThanOrEqual(3);
    const checks = jb.steps!.filter((s) => /npx tsx test\/browser\/[a-z-]+\.check\.ts/.test(s.run ?? ""));
    // Each check in exactly one group, the group named in its step's if.
    for (const s of checks) expect({ run: s.run, if: s.if }).toEqual({ run: s.run, if: expect.stringMatching(new RegExp(`^matrix\\.group == '(${groups.join("|")})'$`)) });
    const ran = checks.flatMap((s) => [...s.run!.matchAll(/test\/browser\/([a-z-]+)\.check\.ts/g)].map((m) => m[1]!));
    expect(ran.sort()).toEqual(["admin-passkey", "approve-design", "awx-live", "awx-proof", "connector", "console", "judge-try", "pages", "partner-live", "trace", "try-nav", "try-passkey", "try-rail", "trysign"]);
    for (const g of groups) expect({ g, steps: checks.filter((s) => s.if === `matrix.group == '${g}'`).length > 0 }).toEqual({ g, steps: true });
    const cli = jb.steps!.find((s) => s.run === "npm run judge -- --check")!;
    expect(cli.if).toBe(`matrix.group == '${groups[0]}'`);
    expect(jb.steps!.find((s) => s.uses?.startsWith("actions/checkout@"))!.with!["persist-credentials"]).toBe(false);
    expect(jb.steps![0]!.uses).toMatch(/^step-security\/harden-runner@/);
    const keep = jb.steps!.at(-1)!;
    expect(keep.with!.name).toBe("test-results-judge-${{ matrix.group }}");

    const j = jobs.judge!;
    expect(j.needs).toEqual(["changes", "judge-browser"]);
    expect(j.if).toBe("${{ !cancelled() }}");
    expect(j.steps![0]!.uses).toMatch(/^step-security\/harden-runner@/);
    const last = j.steps!.at(-1)!;
    expect(last.env).toEqual({ RESULT: "${{ needs.judge-browser.result }}", CHANGES: "${{ needs.changes.result }}", DOCS_ONLY: "${{ needs.changes.outputs.docs-only }}" });
    // Passed; or skipped because changes said documentation only; anything else fails.
    const verdict = (env: Record<string, string>) => spawnSync("bash", ["-c", last.run!], { env: { ...process.env, ...env }, encoding: "utf8" }).status;
    expect(verdict({ RESULT: "success", CHANGES: "success", DOCS_ONLY: "false" })).toBe(0);
    expect(verdict({ RESULT: "skipped", CHANGES: "success", DOCS_ONLY: "true" })).toBe(0);
    for (const bad of [{ RESULT: "failure", CHANGES: "success", DOCS_ONLY: "false" }, { RESULT: "skipped", CHANGES: "success", DOCS_ONLY: "false" }, { RESULT: "skipped", CHANGES: "failure", DOCS_ONLY: "" }, { RESULT: "cancelled", CHANGES: "success", DOCS_ONLY: "true" }]) {
      expect({ bad, status: verdict(bad) }).toEqual({ bad, status: 1 });
    }
  });

  it("documentation only: Markdown outside the code, the records and what the pages read", () => {
    expect(docsOnly(["docs/releasing.md", "CHANGELOG.md", "docs/security/README.md"])).toBe(true);
    for (const f of ["README.md", "docs/claims.md", "docs/runs/2026-11-07-awx-1.md", "docs/demo/x.md", "docs/evidence/fuzzing.md", "docs/releases/v1.6.0.md",
      "src/x.md", "cloud/README.md", "worker/README.md", "sdk/python/README.md", "integrations/n8n/README.md", "test/x.md", ".github/pull_request_template.md",
      "docs/assets/test-summary.json", "package.json", "src/index.ts", "docs/x.png"]) {
      expect({ f, docs: docsOnly(["docs/releasing.md", f]) }).toEqual({ f, docs: false });
    }
    expect(docsOnly([])).toBe(false);
    const r = spawnSync(process.execPath, ["scripts/ci-changes.ts"], { input: "docs/releasing.md\nCHANGELOG.md\n", encoding: "utf8" });
    expect(r.stdout.trim()).toBe("docs-only=true");
    expect(spawnSync(process.execPath, ["scripts/ci-changes.ts"], { input: "docs/releasing.md\nsrc/a.ts\n", encoding: "utf8" }).stdout.trim()).toBe("docs-only=false");
  });

  it("checks the published API against the latest release tag with a pinned oasdiff, failing on a breaking change within a major", () => {
    const step = jobs.static!.steps!.find((s) => s.name?.startsWith("API compatibility"))!;
    expect(step.env).toEqual({ OASDIFF_VERSION: "1.41.0", OASDIFF_SHA256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(step.run).toContain('echo "${OASDIFF_SHA256}  $RUNNER_TEMP/oasdiff.tar.gz" | sha256sum -c -');
    // 1 Dec: when GitHub's release download fails, the same version from the Go module proxy (checked by sum.golang.org).
    expect(step.run).toContain('go install "github.com/oasdiff/oasdiff@v${OASDIFF_VERSION}"');
    expect(step.run).toContain('"$RUNNER_TEMP/oasdiff/oasdiff" --version | grep -qF "${OASDIFF_VERSION}"');
    expect(step.run).toContain("grep -E '^v[0-9]+\\.[0-9]+\\.[0-9]+$' | sort -V | tail -1");
    expect(step.run).toContain('openapi/purser.yaml --err-ignore openapi/accepted-breaking.txt --fail-on ERR');
    // What it passes over: only a check made stricter, one line each. A longer list is a new major version.
    expect(read("openapi/accepted-breaking.txt").split("\n").filter((l) => /in API/.test(l))).toEqual([expect.stringContaining("POST /v1/engine/proposals/{id}/release the endpoint scheme security `bearer: [approve]` was removed")]);
    expect(step.run).toContain('if [ "$now" -gt "$was" ]; then');
  });

  it("runs WebKit and Firefox in the Playwright image of the lockfile's Playwright, pinned by digest", () => {
    const lock = JSON.parse(read("package-lock.json")) as { packages: Record<string, { version: string }> };
    const v = lock.packages["node_modules/playwright"]!.version;
    const images = [...read(`${WF}/ci.yml`).matchAll(/mcr\.microsoft\.com\/playwright:(v[\d.]+)-noble@sha256:([0-9a-f]{64})/g)];
    expect(images.length).toBe(3);
    for (const m of images) expect(m[1]).toBe(`v${v}`);
    expect(new Set(images.map((m) => m[2])).size).toBe(1);
  });
});
