// The nightly run's failure report (.github/workflows/nightly-evidence.yml, job report): when a suite fails, one issue
// labelled nightly-failure says which suite, with which seed, the command that replays it and the run's link; the
// workflow opens it, or adds a comment to the one still open. This script only writes the Markdown: it reads the
// names of the failed jobs, the reports the suites kept (their artifacts, downloaded into one folder) and the run's
// settings, and prints the body. The workflow does the GitHub calls.
//   FAILED="fuzz,browser (pwa)" REPORTS=dir SEED_FALLBACK=20261130 CHAOS_COUNT=3000 FUZZ_SCALE=5 RUN_URL=... npx tsx scripts/nightly-issue.ts
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

export const LABEL = "nightly-failure";

export interface SuiteFailure { suite: string; seed: string | null; replays: string[]; findings: string[] }

/** Every file under a folder, as [path, text] (the downloaded artifacts: one folder per suite). */
function files(dir: string): [string, string][] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [[p, readFileSync(p, "utf8")] as [string, string]];
  });
}

/** The seed a suite ran with (its seed.txt), else the fallback; null for a suite with no seed. */
export function seedOf(suite: string, reports: [string, string][], fallback: string | null): string | null {
  if (suite === "redteam-api" || suite === "figures" || suite.startsWith("browser")) return null;
  const s = reports.find(([p]) => p.includes(`nightly-${suite}`) && p.endsWith("seed.txt"))?.[1].trim();
  return s && /^\d+$/.test(s) ? s : fallback;
}

/** What one failed suite needs to be replayed: the whole run with its seed, and each finding its report names. */
export function failureOf(suite: string, reports: [string, string][], o: { seed: string | null; chaosCount: string; fuzzScale: string }): SuiteFailure {
  const own = reports.filter(([p]) => p.includes(`nightly-${suite}`)).map(([, t]) => t).join("\n");
  const seed = o.seed;
  const out: SuiteFailure = { suite, seed, replays: [], findings: [] };
  const browser = /^browser \(([a-z0-9-]+)\)$/.exec(suite);
  if (suite === "chaos-money") {
    // docs/evidence/chaos-money.md's form (src/chaos/report.ts): "### R123: title (seed N)", then "- I2 broken: ...".
    out.replays.push(`npm run chaos:money -- --seed ${seed} --count ${o.chaosCount} --out /tmp/nightly`);
    for (const m of own.matchAll(/^### (R\d+|H\d+|[A-Z]+\d+): [^\n]*\n\n((?:- I\d broken: [^\n]*\n)+)/gm)) {
      out.findings.push(`${m[1]}: ${m[2]!.trim().split("\n").map((l) => l.replace(/^- /, "")).join("; ")}`);
      out.replays.push(`npm run chaos:money -- --seed ${seed} --count ${o.chaosCount} --only ${m[1]} --out /tmp/nightly`);
    }
  } else if (suite === "fuzz") {
    // docs/evidence/fuzzing.md's form (src/fuzz/run.ts): "### `id` failed", "- What broke: ...", "- Replay: `npm run fuzz -- ...`".
    out.replays.push(`npm run fuzz -- --seed ${seed} --scale ${o.fuzzScale} --out /tmp/nightly`);
    for (const m of own.matchAll(/^### `([^`]+)` failed\n([\s\S]*?)(?=\n### |\n\n[^-]|(?![\s\S]))/gm)) {
      const broke = /^- What broke: (.*)$/m.exec(m[2]!)?.[1];
      out.findings.push(`${m[1]}: ${broke ?? "see the report"}`);
      const replay = /^- Replay: `(npm run fuzz -- [^`]+)`/m.exec(m[2]!)?.[1];
      if (replay) out.replays.push(`${replay} --out /tmp/nightly`);
    }
  } else if (suite === "properties") {
    // vitest's JSON report (properties.json): each failed test, and its file alone with the night's seed.
    out.replays.push(`FC_SEED=${seed} npm run test:properties`);
    const json = reports.find(([p]) => p.includes(`nightly-${suite}`) && p.endsWith("properties.json"))?.[1];
    let parsed: { testResults?: { name: string; assertionResults?: { fullName: string; status: string }[] }[] } = {};
    try { parsed = json ? JSON.parse(json) as typeof parsed : {}; } catch { /* a run that died mid-write: the whole run's replay only */ }
    for (const f of parsed.testResults ?? []) {
      const file = f.name.split("\\").join("/").replace(/^.*?(?=test\/)/, "");
      const failed = (f.assertionResults ?? []).filter((a) => a.status === "failed");
      for (const a of failed) out.findings.push(`${file}: ${a.fullName}`);
      if (failed.length) out.replays.push(`FC_SEED=${seed} npx vitest run ${file}`);
    }
  } else if (suite === "redteam-api") {
    out.replays.push("npm run redteam:api -- --out /tmp/nightly");
    for (const m of own.matchAll(/^(?:FAIL|ERROR)\s+(.*)$/gm)) out.findings.push(m[1]!.trim());
  } else if (suite === "figures") {
    // scripts/nightly-figures.ts: "ROSE  what is worse than last night".
    for (const m of own.matchAll(/^ROSE {2}(.*)$/gm)) out.findings.push(m[1]!.trim());
    out.replays.push("npm run security-metrics", "gh run download <run id> -p 'vitest-blob-*' -D runs/<when>-<commit>   # then: npx tsx scripts/test-trend.ts runs/*");
  } else if (browser) {
    out.replays.push(`npx tsx test/browser/${browser[1]}.check.ts test-results/${browser[1]}`);
  } else {
    out.replays.push("(no replay known for this job: see the run's log)");
  }
  return out;
}

/** The issue's (or comment's) Markdown. */
export function issueBody(o: { failures: SuiteFailure[]; runUrl: string; date: string }): string {
  const lines = [`Nightly evidence failed on ${o.date}: ${o.failures.map((f) => f.suite).join(", ")}.`, "", `Run: ${o.runUrl}`, ""];
  for (const f of o.failures) {
    lines.push(`### ${f.suite}`, "", `- Seed: ${f.seed ?? "none (this suite has no seed)"}`);
    for (const x of f.findings) lines.push(`- Finding: ${x.replace(/`/g, "'")}`);
    lines.push("- Replay (from a clone at the run's commit):", "", "```sh", ...f.replays, "```", "");
  }
  lines.push(`A finding is a bug until shown otherwise: replay it, fix it test-first, and close this issue when the nightly run passes again. (Label: ${LABEL}; .github/workflows/nightly-evidence.yml, job report.)`);
  return lines.join("\n");
}

if (process.argv[1]?.endsWith("nightly-issue.ts")) {
  const failed = (process.env.FAILED ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const reports = files(process.env.REPORTS ?? "reports");
  const fallback = /^\d+$/.test(process.env.SEED_FALLBACK ?? "") ? process.env.SEED_FALLBACK! : new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const failures = (failed.length ? failed : ["(unknown job)"]).map((suite) =>
    failureOf(suite, reports, { seed: seedOf(suite, reports, fallback), chaosCount: process.env.CHAOS_COUNT ?? "3000", fuzzScale: process.env.FUZZ_SCALE ?? "5" }));
  console.log(issueBody({ failures, runUrl: process.env.RUN_URL ?? "", date: new Date().toISOString().slice(0, 10) }));
}
