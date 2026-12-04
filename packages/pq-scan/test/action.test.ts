// The composite GitHub Action (packages/pq-scan/action.yml): every action it uses pinned to a commit SHA (the same
// SHAs this repository's workflows use), no secret, inputs reaching scripts only through environment variables (never
// ${{ inputs.* }} inside a script), the build tool installed from an integrity-pinned lockfile that matches the
// repository's, and the SARIF uploaded before the score can fail the job.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";

const PKG = resolve(import.meta.dirname, "..");
const ROOT = resolve(PKG, "../..");
const text = readFileSync(join(PKG, "action.yml"), "utf8");
interface Step { uses?: string; run?: string; if?: string; name?: string; env?: Record<string, string>; with?: Record<string, string> }
const action = parse(text) as { runs: { using: string; steps: Step[] }; inputs: Record<string, { default: string }>; outputs: Record<string, unknown> };

describe("packages/pq-scan/action.yml", () => {
  const steps = action.runs.steps;

  it("is a composite action whose every `uses` is pinned to a full SHA the repository's workflows also pin", () => {
    expect(action.runs.using).toBe("composite");
    const pinned = new Set<string>();
    for (const f of readdirSync(join(ROOT, ".github/workflows"))) for (const m of readFileSync(join(ROOT, ".github/workflows", f), "utf8").matchAll(/uses: ([\w./-]+@[0-9a-f]{40})/g)) pinned.add(m[1]!);
    const uses = steps.filter((s) => s.uses).map((s) => s.uses!);
    expect(uses.length).toBe(2);
    for (const u of uses) {
      expect(u).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
      expect({ u, alsoInWorkflows: pinned.has(u) }).toEqual({ u, alsoInWorkflows: true });
    }
    for (const line of text.split("\n").filter((l) => /^\s*(?:- )?uses: /.test(l))) expect(line).toMatch(/@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  });

  it("needs no secret and never expands an input or step output inside a script", () => {
    expect(text).not.toMatch(/secrets\.|GITHUB_TOKEN|github\.token/);
    for (const s of steps.filter((x) => x.run)) expect({ step: s.name, expands: /\$\{\{/.test(s.run!) }).toEqual({ step: s.name, expands: false });
  });

  it("installs only its build tools (TypeScript, Node's types), from a lockfile pinned to the repository's own", () => {
    const build = steps.find((s) => s.name === "Build purser-pq-scan")!;
    expect(build.run!.trim().split("\n")).toEqual(["npm ci --ignore-scripts --no-audit --no-fund", "npm run build"]);
    const lock = JSON.parse(readFileSync(join(PKG, "package-lock.json"), "utf8")) as { packages: Record<string, { version?: string; integrity?: string; resolved?: string; devDependencies?: Record<string, string> }> };
    const rootLock = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8")) as typeof lock;
    const TOOLS = ["node_modules/@types/node", "node_modules/typescript", "node_modules/undici-types"];
    expect(Object.keys(lock.packages)).toEqual(["", ...TOOLS]);
    for (const t of TOOLS) {
      const mine = lock.packages[t]!, theirs = rootLock.packages[t]!;
      expect({ t, version: mine.version, integrity: mine.integrity, resolved: mine.resolved }).toEqual({ t, version: theirs.version, integrity: theirs.integrity, resolved: theirs.resolved });
    }
    const pkg = JSON.parse(readFileSync(join(PKG, "package.json"), "utf8")) as { devDependencies: Record<string, string> };
    expect(lock.packages[""]!.devDependencies).toEqual(pkg.devDependencies);
    expect(pkg.devDependencies).toEqual({ "@types/node": rootLock.packages["node_modules/@types/node"]!.version, typescript: rootLock.packages["node_modules/typescript"]!.version });
  });

  it("uploads the SARIF before the score can fail the job, and both are switchable", () => {
    const names = steps.map((s) => s.name ?? s.uses!.split("@")[0]);
    expect(names).toEqual(["actions/setup-node", "Build purser-pq-scan", "Scan", "Upload SARIF to code scanning", "Hold the score"]);
    expect(steps[3]!.if).toBe("${{ inputs.upload-sarif == 'true' }}");
    expect(steps[4]!.if).toBe("${{ inputs.fail-under != '' }}");
    expect(Object.keys(action.inputs).sort()).toEqual(["category", "fail-under", "out", "path", "roots", "upload-sarif"]);
    expect(Object.keys(action.outputs).sort()).toEqual(["cbom", "grade", "sarif", "score"]);
  });
});
