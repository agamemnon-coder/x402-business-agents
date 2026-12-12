// npx tsx scripts/test-trend.ts [--json <out.json>] <vitest.json>...   (oldest first; each a vitest JSON report, its commit
// in a top-level "commit" field or in its file name, vitest-<sha>-<n>.json)
// Flakiness and duration over many runs (P18-031): reads vitest's JSON reports (VITEST_JSON_REPORT, vitest.config.ts;
// CI keeps one per run as an artifact) and says, in Markdown:
//   - flaky tests: a test that failed in one run and passed in another of the SAME commit (only a test's own result
//     differing on the same code counts; a test that failed on one commit and passed after a fix is not flaky), and the
//     flakiness rate (flaky tests over the tests that ran more than once on one commit);
//   - per test file, its duration in the latest run against the median of the runs before, the slowest files, and the
//     files that became more than SLOWER_BY times slower (at least MIN_SECONDS);
//   - the tests that failed in the latest run with how often each failed before (to reproduce: their earlier runs).
// Read only; a report that does not parse is named and left out.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";

export const SLOWER_BY = 1.5;
export const MIN_SECONDS = 2;

const Report = z.object({
  startTime: z.number().optional(),
  testResults: z.array(z.object({
    name: z.string(), status: z.string(), startTime: z.number().optional(), endTime: z.number().optional(),
    assertionResults: z.array(z.object({ fullName: z.string().optional(), title: z.string().optional(), status: z.string(), duration: z.number().nullable().optional() })).optional(),
  })),
}).passthrough();
export type Run = { commit: string; report: z.infer<typeof Report> };

export interface Trend {
  runs: number;
  flaky: { test: string; commit: string; passed: number; failed: number }[];
  flakiness_rate: number | null;
  slowest: { file: string; seconds: number }[];
  slower: { file: string; latest_seconds: number; median_before: number }[];
  latest_failures: { test: string; failed_before: number; runs_before: number }[];
}

const short = (f: string) => f.replace(/^.*?\/(test\/)/, "$1");
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

export function testTrend(runs: readonly Run[]): Trend {
  // Each test's results per commit, and each file's seconds per run.
  const perCommit = new Map<string, Map<string, { passed: number; failed: number }>>();
  const fileSeconds: Map<string, number>[] = [];
  const failedIn: Set<string>[] = [];
  for (const r of runs) {
    const secs = new Map<string, number>(), failed = new Set<string>();
    const tests = perCommit.get(r.commit) ?? new Map<string, { passed: number; failed: number }>();
    for (const f of r.report.testResults) {
      const file = short(f.name);
      if (f.startTime !== undefined && f.endTime !== undefined && f.endTime >= f.startTime) secs.set(file, (f.endTime - f.startTime) / 1000);
      for (const a of f.assertionResults ?? []) {
        if (a.status !== "passed" && a.status !== "failed") continue;
        const id = `${file} > ${a.fullName ?? a.title ?? "?"}`;
        const t = tests.get(id) ?? { passed: 0, failed: 0 };
        t[a.status]++;
        tests.set(id, t);
        if (a.status === "failed") failed.add(id);
      }
    }
    perCommit.set(r.commit, tests);
    fileSeconds.push(secs);
    failedIn.push(failed);
  }
  const flaky: Trend["flaky"] = [];
  let repeated = 0;
  for (const [commit, tests] of perCommit) for (const [test, t] of tests) {
    if (t.passed + t.failed < 2) continue;
    repeated++;
    if (t.passed > 0 && t.failed > 0) flaky.push({ test, commit, ...t });
  }
  const latest = fileSeconds.at(-1) ?? new Map<string, number>();
  const slower: Trend["slower"] = [];
  for (const [file, s] of latest) {
    const before = fileSeconds.slice(0, -1).map((m) => m.get(file)).filter((x): x is number => x !== undefined);
    if (!before.length) continue;
    const med = median(before);
    if (s >= MIN_SECONDS && s > med * SLOWER_BY) slower.push({ file, latest_seconds: Math.round(s * 10) / 10, median_before: Math.round(med * 10) / 10 });
  }
  const latestFailed = [...(failedIn.at(-1) ?? [])].sort();
  return {
    runs: runs.length,
    flaky: flaky.sort((a, b) => b.failed - a.failed || a.test.localeCompare(b.test)),
    flakiness_rate: repeated ? Math.round((flaky.length / repeated) * 10_000) / 10_000 : null,
    slowest: [...latest].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([file, s]) => ({ file, seconds: Math.round(s * 10) / 10 })),
    slower: slower.sort((a, b) => b.latest_seconds / b.median_before - a.latest_seconds / a.median_before),
    latest_failures: latestFailed.map((test) => ({ test, failed_before: failedIn.slice(0, -1).filter((s) => s.has(test)).length, runs_before: runs.length - 1 })),
  };
}

export function trendMarkdown(t: Trend): string {
  const out = ["### Test trend", "", `${t.runs} run(s) read.`, ""];
  out.push(`Flakiness: ${t.flakiness_rate === null ? "not measured (no test ran twice on one commit)" : `${(t.flakiness_rate * 100).toFixed(2)}% of the tests that ran more than once on one commit`}.`);
  if (t.flaky.length) out.push("", "| Flaky test | Commit | Passed | Failed |", "|---|---|---|---|", ...t.flaky.slice(0, 20).map((f) => `| \`${f.test}\` | ${f.commit.slice(0, 12)} | ${f.passed} | ${f.failed} |`));
  if (t.slower.length) out.push("", `Files more than ${SLOWER_BY} times slower than before:`, "", ...t.slower.slice(0, 10).map((s) => `- \`${s.file}\`: ${s.latest_seconds} s (median before ${s.median_before} s)`));
  if (t.latest_failures.length) out.push("", "Failed in the latest run:", "", ...t.latest_failures.slice(0, 20).map((f) => `- \`${f.test}\`: failed in ${f.failed_before} of the ${f.runs_before} run(s) before`));
  if (t.slowest.length) out.push("", "Slowest files in the latest run:", "", ...t.slowest.map((s) => `- \`${s.file}\`: ${s.seconds} s`));
  return `${out.join("\n")}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const j = args.indexOf("--json");
  const jsonOut = j >= 0 ? args[j + 1] : undefined;
  const files = args.filter((_, i) => i !== j && i !== j + 1);
  const runs: Run[] = [];
  for (const f of files) {
    try {
      const raw = JSON.parse(readFileSync(f, "utf8")) as { commit?: unknown };
      // The commit: the report's own "commit" field, else a hex commit id in the file's name (vitest-<sha>-<n>.json).
      const named = /(?:^|[^0-9a-f])([0-9a-f]{7,40})(?:[^0-9a-f]|$)/.exec(f.split("/").pop() ?? "")?.[1];
      runs.push({ commit: typeof raw.commit === "string" ? raw.commit : named ?? f, report: Report.parse(raw) });
    } catch (e) { console.error(`test-trend: ${f} left out (${(e as Error).message.slice(0, 120)})`); }
  }
  const t = testTrend(runs);
  if (jsonOut) writeFileSync(jsonOut, `${JSON.stringify(t, null, 2)}\n`);
  process.stdout.write(trendMarkdown(t));
}
