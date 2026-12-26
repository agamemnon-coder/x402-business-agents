// One file that ties a release together (P14-026) and the signed proof of its tests (P17-019; release.yml):
//   node scripts/release-report.ts make --tag v1.2.3 --commit <sha> --runs <check-runs.json> --dist dist --predicate <file>
//   npm run release:report -- <report.json> [--dir <folder with the release's files>] [--repo <a clone>]
// `make` writes, beside the release's files, x402-business-agents-<tag>.tests.json (GitHub's own answer about the required
// checks of exactly that commit, as the release gate read it) and x402-business-agents-<tag>.report.json: the tag and commit,
// the machine and the tools it was built with, the tools the lock file fixes, each required check with its run, and the
// SHA-256 of every file. --predicate is the same test result in in-toto's form, which release.yml attests to the archive.
// The other form checks a report: every file's hash, that each check passed on that commit, and, with --repo, that Node and
// the tools are the ones that commit names. It exits 1 on the first thing that does not match. That a person reviewed the
// release is not said anywhere: the report says so itself.
// Plain TypeScript with node: built-ins only, so Node runs it as it is.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { release as kernel } from "node:os";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import type * as Gate from "./release-gate.js";

const gate = (await import(new URL("./release-gate.ts", import.meta.url).href)) as typeof Gate;

export const SCHEMA = "purser.release-report/v1";
/** in-toto's test result predicate (https://github.com/in-toto/attestation/blob/main/spec/predicates/test-result.md). */
export const TEST_RESULT = "https://in-toto.io/attestation/test-result/v0.1";
export const TOOLS = ["typescript", "vitest", "eslint", "tsx"] as const;
const REVIEW = "not claimed: this file says what was built and tested, not that a person reviewed it";

interface Check { name: string; run: number; conclusion: string; commit: string; finished: string | null }
export interface ReleaseReport {
  schema: typeof SCHEMA; tag: string; commit: string;
  environment: { os: string; image: string | null; node: string; npm: string; git: string };
  tools: Record<string, string>;
  tests: { source: string; checks: Check[] };
  files: { name: string; sha256: string; bytes: number }[];
  review: string;
}

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** The required checks as GitHub gave them for the commit; throws when one is missing, failed or of another commit. */
export function testsOf(raw: string, commit: string, required: readonly string[] = gate.REQUIRED_ON_MAIN): Check[] {
  const latest = gate.latestByName(gate.parseCheckRuns(raw)) as Map<string, Gate.CheckRun & { head_sha?: string; completed_at?: string | null }>;
  return required.map((name) => {
    const r = latest.get(name);
    if (!r) throw new Error(`the check ${name} has not run on this commit`);
    if (r.head_sha !== commit) throw new Error(`the check ${name} ran on another commit`);
    if (r.status !== "completed" || r.conclusion !== "success") throw new Error(`the check ${name} did not pass (${r.conclusion ?? r.status})`);
    return { name, run: r.id, conclusion: r.conclusion, commit: r.head_sha, finished: r.completed_at ?? null };
  });
}

/** The versions the lock file fixes for the tools that checked the code. */
export function lockedTools(lock: string): Record<string, string> {
  const p = (JSON.parse(lock) as { packages: Record<string, { version?: string }> }).packages;
  return Object.fromEntries(TOOLS.map((t) => { const v = p[`node_modules/${t}`]?.version; if (!v) throw new Error(`the lock file names no ${t}`); return [t, v]; }));
}

export const predicate = (r: ReleaseReport) => ({ result: "PASSED", configuration: [{ name: ".github/workflows/ci.yml", digest: { gitCommit: r.commit } }], passedTests: r.tests.checks.map((c) => c.name), warnedTests: [], failedTests: [] });

export function makeReport(o: { tag: string; commit: string; raw: string; lock: string; environment: ReleaseReport["environment"]; files: { name: string; bytes: Uint8Array }[]; source: string }): ReleaseReport {
  if (!/^v[0-9A-Za-z._-]+$/.test(o.tag) || !/^[0-9a-f]{40}$/.test(o.commit)) throw new Error("a report names a version tag and a full commit");
  return {
    schema: SCHEMA, tag: o.tag, commit: o.commit, environment: o.environment, tools: lockedTools(o.lock), tests: { source: o.source, checks: testsOf(o.raw, o.commit) },
    files: o.files.map((f) => ({ name: f.name, sha256: sha256(f.bytes), bytes: f.bytes.length })).sort((a, b) => (a.name < b.name ? -1 : 1)), review: REVIEW,
  };
}

export interface CheckPorts { /** A file of the release, or null. */ file(name: string): Uint8Array | null; /** A file at the report's commit, or null; absent: the tools are not looked at. */ atCommit?(commit: string, path: string): string | null }

/** What of a report does not hold; [] when all of it does. */
export function reportProblems(r: ReleaseReport, p: CheckPorts): string[] {
  const out: string[] = [];
  if (r?.schema !== SCHEMA || !/^[0-9a-f]{40}$/.test(String(r.commit)) || !Array.isArray(r.files) || !Array.isArray(r.tests?.checks)) return ["it is not a release report"];
  for (const f of r.files) {
    const b = p.file(f.name);
    if (!b) out.push(`${f.name} is not here`);
    else if (sha256(b) !== f.sha256 || b.length !== f.bytes) out.push(`${f.name} is not the file the report names`);
  }
  if (!r.files.some((f) => f.name === r.tests.source)) out.push("the report does not list the test answer it rests on");
  const raw = p.file(r.tests.source);
  if (raw) {
    try { if (JSON.stringify(testsOf(Buffer.from(raw).toString("utf8"), r.commit)) !== JSON.stringify(r.tests.checks)) out.push("the checks in the report are not the ones GitHub answered with"); } catch (e) { out.push((e as Error).message); }
  }
  if (p.atCommit) {
    const node = p.atCommit(r.commit, ".nvmrc")?.trim(), lock = p.atCommit(r.commit, "package-lock.json");
    if (!node || !lock) out.push(`commit ${r.commit.slice(0, 12)} is not in this clone`);
    else {
      if (node !== r.environment.node) out.push(`built with Node ${r.environment.node}; the commit names ${node}`);
      const want = lockedTools(lock);
      for (const [t, v] of Object.entries(want)) if (r.tools[t] !== v) out.push(`${t} ${r.tools[t] ?? "(not named)"} in the report; the commit's lock file fixes ${v}`);
    }
  }
  return out;
}

if (process.argv[1]?.endsWith("release-report.ts")) {
  const argv = process.argv.slice(2).filter((a) => a !== "--"), opt = (n: string) => { const i = argv.indexOf(n); return i < 0 ? "" : argv[i + 1] ?? ""; }, said = (cmd: string, ...a: string[]) => execFileSync(cmd, a, { encoding: "utf8" }).trim();
  try {
    if (argv[0] === "make") {
      const tag = opt("--tag"), dist = opt("--dist"), base = `x402-business-agents-${tag}`, source = `${base}.tests.json`;
      copyFileSync(opt("--runs"), join(dist, source));
      const files = readdirSync(dist).sort().map((name) => ({ name, bytes: new Uint8Array(readFileSync(join(dist, name))) }));
      const report = makeReport({
        tag, commit: opt("--commit"), raw: readFileSync(join(dist, source), "utf8"), lock: readFileSync("package-lock.json", "utf8"), files, source,
        environment: { os: `${process.platform} ${process.arch} ${kernel()}`, image: process.env.ImageOS ? `${process.env.ImageOS} ${process.env.ImageVersion ?? ""}`.trim() : null, node: process.versions.node, npm: said("npm", "--version"), git: said("git", "--version").replace(/^git version /, "") },
      });
      writeFileSync(join(dist, `${base}.report.json`), `${JSON.stringify(report, null, 2)}\n`);
      writeFileSync(opt("--predicate"), `${JSON.stringify(predicate(report), null, 2)}\n`);
      console.log(`${base}.report.json: ${report.files.length} files, ${report.tests.checks.length} checks passed on ${report.commit.slice(0, 12)}, Node ${report.environment.node}`);
    } else {
      const file = argv[0] ?? "", dir = opt("--dir") || dirname(file), repo = opt("--repo");
      if (!file || file.startsWith("--")) throw new Error("npm run release:report -- <report.json> [--dir <folder>] [--repo <a clone>]");
      const r = JSON.parse(readFileSync(file, "utf8")) as ReleaseReport;
      const problems = reportProblems(r, {
        file: (n) => (n === basename(n) && existsSync(join(dir, n)) ? new Uint8Array(readFileSync(join(dir, n))) : null),
        ...(repo ? { atCommit: (c: string, p: string) => { try { return said("git", "-C", repo, "show", `${c}:${p}`); } catch { return null; } } } : {}),
      });
      for (const p of problems) console.error(`REFUSED  ${p}`);
      if (problems.length) process.exit(1);
      console.log(`${r.tag} (${r.commit.slice(0, 12)}): ${r.files.length} files as named, ${r.tests.checks.length} checks passed on that commit${repo ? ", Node and the tools are the commit's" : ""}. Review: ${r.review}`);
    }
  } catch (e) { console.error(`release report: ${(e as Error).message}`); process.exit(1); }
}
