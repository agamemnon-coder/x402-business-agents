// The workflows' shared settings (30 November): one Node version for CI and the release (.nvmrc, inside package.json's
// engines), one run per pull request at a time, Semgrep over all three code trees with its results in code scanning,
// and the README's offline check on Windows. Read from the files, so a workflow that drifts fails here.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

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
    expect(engines).toBe("^22.13.0 || >=24");
    const [, minor] = nvmrc.split(".").map(Number);
    expect(minor).toBeGreaterThanOrEqual(13);
    expect((JSON.parse(read("package-lock.json")) as { packages: Record<string, { engines?: { node: string } }> }).packages[""]!.engines!.node).toBe(engines);
  });

  it("every setup-node step reads it; the one exception, publish.yml, runs Node 24 for npm's trusted publishing", () => {
    let steps = 0;
    for (const f of workflows) {
      const text = read(`${WF}/${f}`);
      for (const m of text.matchAll(/uses: actions\/setup-node@[0-9a-f]{40}[^\n]*\n {8}with:\n((?: {10}[^\n]+\n)+)/g)) {
        steps++;
        if (f === "publish.yml") expect(m[1]).toContain("node-version: ${{ env.NODE_VERSION }}");
        else expect({ f, with: m[1] }).toEqual({ f, with: expect.stringContaining("node-version-file: .nvmrc") });
      }
      // No 22.x pinned by hand anywhere.
      expect({ f, pinned22: /node-version: "?22\b/.test(text) }).toEqual({ f, pinned22: false });
    }
    expect(read(`${WF}/publish.yml`)).toMatch(/^ {2}NODE_VERSION: 24\.\d+\.\d+ # [^\n]*trusted publishing/m);
    expect(steps).toBeGreaterThanOrEqual(10);
  });
});

describe("one run per pull request at a time", () => {
  it("ci, tap-interop, windows, threat-model and dco cancel a pull request's older run, and never a push to main", () => {
    for (const f of ["ci.yml", "tap-interop.yml", "windows.yml", "threat-model.yml", "dco.yml"]) {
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
    for (const lock of ["package-lock.json", "worker/package-lock.json", "integrations/n8n/package-lock.json", "test/interop/tap-ref-cdn-proxy.package-lock.json"]) {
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
