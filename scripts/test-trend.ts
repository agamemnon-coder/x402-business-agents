// npx tsx scripts/test-trend.ts [--json <out.json>] <run>...   (oldest first)
// Each run is one of: a folder with the blob reports CI keeps of a run (ci.yml's artifacts vitest-blob-1 to -4 and
// vitest-blob-crypto, kept 3 days), one blob report, or a vitest JSON report (VITEST_JSON_REPORT, vitest.config.ts). Its
// commit: a JSON report's own "commit" field, else a hex commit id in the folder's or file's name. So, for runs of CI:
//   gh run download <run id> -p 'vitest-blob-*' -D runs/<when>-<commit>    and then    scripts/test-trend.ts runs/*
// Flakiness and duration over many runs (P18-031). It says, in Markdown:
//   - flaky tests: a test that failed in one run and passed in another of the SAME commit (only a test's own result
//     differing on the same code counts; a test that failed on one commit and passed after a fix is not flaky), and the
//     flakiness rate (flaky tests over the tests that ran more than once on one commit);
//   - tests that failed now and then: failed in a run between two runs they passed. Perhaps flaky, perhaps a fault that
//     was made and mended: the commits differ, so it is a list to look at, never counted as flaky;
//   - the slowest single tests of the latest run;
//   - per test file, its duration in the latest run against the median of the runs before, the slowest files, and the
//     files that became more than SLOWER_BY times slower (at least MIN_SECONDS);
//   - the tests that failed in the latest run with how often each failed before (to reproduce: their earlier runs).
// Read only; a report that does not parse is named and left out.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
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
  now_and_then: { test: string; failed: number; passed: number }[];
  slowest: { file: string; seconds: number }[];
  slowest_tests: { test: string; seconds: number }[];
  slower: { file: string; latest_seconds: number; median_before: number }[];
  latest_failures: { test: string; failed_before: number; runs_before: number }[];
}

const short = (f: string) => f.replace(/^.*?\/(test\/)/, "$1");
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

/**
 * A blob report as the JSON reporter's shape. vitest writes a blob as one flat list in which every string inside a value
 * is a place in the list ("flatted"): [ [vitest's version, files, ...], ... ]. Only what this script reads is taken out.
 */
export function readBlob(text: string): Run["report"] {
  const flat = JSON.parse(text) as unknown[];
  const at = (ref: unknown): unknown => (typeof ref === "string" ? flat[Number(ref)] : ref);
  const obj = (ref: unknown): Record<string, unknown> => { const v = at(ref); return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {}; };
  const list = (ref: unknown): unknown[] => { const v = at(ref); return Array.isArray(v) ? v : []; };
  const head = Array.isArray(flat) ? flat[0] : null;
  if (!Array.isArray(head) || typeof at(head[0]) !== "string" || !Array.isArray(at(head[1]))) throw new Error("not a vitest blob report");
  const tests = (task: Record<string, unknown>, before: string): { fullName: string; status: string; duration: number | null }[] => {
    const name = `${before}${before ? " " : ""}${String(at(task.name))}`;
    if (at(task.type) === "suite") return list(task.tasks).flatMap((t) => tests(obj(t), name));
    const r = obj(task.result), state = at(r.state);
    return [{ fullName: name, status: state === "pass" ? "passed" : state === "fail" ? "failed" : "skipped", duration: typeof r.duration === "number" ? r.duration : null }];
  };
  return {
    testResults: list(head[1]).map((f) => {
      const file = obj(f), r = obj(file.result), started = typeof r.startTime === "number" ? r.startTime : undefined;
      const all = list(file.tasks).flatMap((t) => tests(obj(t), ""));
      // The file's own time: loading it and its set-up, and then its tests.
      const ms = [r.duration, file.collectDuration, file.setupDuration].reduce<number>((n, x) => n + (typeof x === "number" ? x : 0), 0);
      return { name: String(at(file.filepath)), status: at(r.state) === "fail" ? "failed" : "passed", ...(started === undefined ? {} : { startTime: started, endTime: started + ms }), assertionResults: all };
    }),
  };
}

/** The commit id in a run's name: a date or a run's number is hex too, so one with a letter in it goes first, then the longest. */
export function commitIn(name: string): string | null {
  const ids = name.split(/[^0-9a-f]+/).filter((x) => /^[0-9a-f]{7,40}$/.test(x));
  return ids.sort((a, b) => Number(/[a-f]/.test(b)) - Number(/[a-f]/.test(a)) || b.length - a.length)[0] ?? null;
}

/** One run from a report file, or from a folder with the blobs of its parts. */
export function readRun(path: string): Run {
  const named = commitIn(basename(path)) ?? path;
  if (statSync(path).isDirectory()) {
    const blobs = (readdirSync(path, { recursive: true }) as string[]).filter((f) => /(^|[\\/])blob[^\\/]*\.json$/.test(f)).sort();
    if (!blobs.length) throw new Error("no blob report in this folder");
    return { commit: named, report: { testResults: blobs.flatMap((f) => readBlob(readFileSync(join(path, f), "utf8")).testResults) } };
  }
  const text = readFileSync(path, "utf8");
  const raw = JSON.parse(text) as { commit?: unknown };
  if (Array.isArray(raw)) return { commit: named, report: readBlob(text) };
  return { commit: typeof raw.commit === "string" ? raw.commit : named, report: Report.parse(raw) };
}

export function testTrend(runs: readonly Run[]): Trend {
  // Each test's results per commit, and each file's seconds per run.
  const perCommit = new Map<string, Map<string, { passed: number; failed: number }>>();
  const fileSeconds: Map<string, number>[] = [];
  const failedIn: Set<string>[] = [], history = new Map<string, boolean[]>();
  let testSeconds = new Map<string, number>();
  // A file that did not load, or whose set-up failed, has no failed test of its own: it counts as one, by its name.
  const isBroken = (f: Run["report"]["testResults"][number]) => f.status === "failed" && !f.assertionResults?.some((a) => a.status === "failed");
  const brokenWhole = new Set(runs.flatMap((r) => r.report.testResults.filter(isBroken).map((f) => short(f.name))));
  for (const r of runs) {
    const secs = new Map<string, number>(), failed = new Set<string>();
    testSeconds = new Map();
    const tests = perCommit.get(r.commit) ?? new Map<string, { passed: number; failed: number }>();
    for (const f of r.report.testResults) {
      const file = short(f.name);
      if (f.startTime !== undefined && f.endTime !== undefined && f.endTime >= f.startTime) secs.set(file, (f.endTime - f.startTime) / 1000);
      const results: { id: string; status: string; duration?: number | null }[] = (f.assertionResults ?? []).map((a) => ({ id: `${file} > ${a.fullName ?? a.title ?? "?"}`, status: a.status, duration: a.duration }));
      if (brokenWhole.has(file)) results.push({ id: `${file} (the file as a whole)`, status: isBroken(f) ? "failed" : "passed" });
      for (const { id, ...a } of results) {
        if (a.status !== "passed" && a.status !== "failed") continue;
        const t = tests.get(id) ?? { passed: 0, failed: 0 };
        t[a.status]++;
        tests.set(id, t);
        if (a.status === "failed") failed.add(id);
        history.set(id, [...(history.get(id) ?? []), a.status === "passed"]);
        if (typeof a.duration === "number") testSeconds.set(id, a.duration / 1000);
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
  const now_and_then = [...history].filter(([test, h]) => h.some((ok, i) => !ok && h.slice(0, i).includes(true) && h.slice(i).includes(true)) && !flaky.some((f) => f.test === test))
    .map(([test, h]) => ({ test, failed: h.filter((ok) => !ok).length, passed: h.filter(Boolean).length }));
  const latestFailed = [...(failedIn.at(-1) ?? [])].sort();
  return {
    runs: runs.length,
    flaky: flaky.sort((a, b) => b.failed - a.failed || a.test.localeCompare(b.test)),
    flakiness_rate: repeated ? Math.round((flaky.length / repeated) * 10_000) / 10_000 : null,
    now_and_then: now_and_then.sort((a, b) => b.failed - a.failed || a.test.localeCompare(b.test)),
    slowest_tests: [...testSeconds].filter(([, s]) => s >= 0.5).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([test, s]) => ({ test, seconds: Math.round(s * 10) / 10 })),
    slowest: [...latest].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([file, s]) => ({ file, seconds: Math.round(s * 10) / 10 })),
    slower: slower.sort((a, b) => b.latest_seconds / b.median_before - a.latest_seconds / a.median_before),
    latest_failures: latestFailed.map((test) => ({ test, failed_before: failedIn.slice(0, -1).filter((s) => s.has(test)).length, runs_before: runs.length - 1 })),
  };
}

export function trendMarkdown(t: Trend): string {
  const out = ["### Test trend", "", `${t.runs} run(s) read.`, ""];
  out.push(`Flakiness: ${t.flakiness_rate === null ? "not measured (no test ran twice on one commit)" : `${(t.flakiness_rate * 100).toFixed(2)}% of the tests that ran more than once on one commit`}.`);
  if (t.flaky.length) out.push("", "| Flaky test | Commit | Passed | Failed |", "|---|---|---|---|", ...t.flaky.slice(0, 20).map((f) => `| \`${f.test}\` | ${f.commit.slice(0, 12)} | ${f.passed} | ${f.failed} |`));
  if (t.now_and_then.length) out.push("", "Failed now and then, on different commits (look at these: flaky, or broken and mended):", "", ...t.now_and_then.slice(0, 20).map((f) => `- \`${f.test}\`: failed ${f.failed}, passed ${f.passed}`));
  if (t.slower.length) out.push("", `Files more than ${SLOWER_BY} times slower than before:`, "", ...t.slower.slice(0, 10).map((s) => `- \`${s.file}\`: ${s.latest_seconds} s (median before ${s.median_before} s)`));
  if (t.latest_failures.length) out.push("", "Failed in the latest run:", "", ...t.latest_failures.slice(0, 20).map((f) => `- \`${f.test}\`: failed in ${f.failed_before} of the ${f.runs_before} run(s) before`));
  if (t.slowest.length) out.push("", "Slowest files in the latest run:", "", ...t.slowest.map((s) => `- \`${s.file}\`: ${s.seconds} s`));
  if (t.slowest_tests.length) out.push("", "Slowest tests in the latest run:", "", ...t.slowest_tests.map((s) => `- \`${s.test}\`: ${s.seconds} s`));
  return `${out.join("\n")}\n`;
}

/** The arguments: the runs, oldest first, and where the JSON goes. */
export function argsOf(args: readonly string[]): { runs: string[]; json: string | null } {
  const j = args.indexOf("--json");
  if (j >= 0 && !args[j + 1]) throw new Error("--json needs a file name");
  return { runs: args.filter((_, i) => j < 0 || (i !== j && i !== j + 1)), json: j < 0 ? null : args[j + 1]! };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { runs: paths, json } = argsOf(process.argv.slice(2));
  const runs: Run[] = [];
  for (const f of paths) {
    try { runs.push(readRun(f)); } catch (e) { console.error(`test-trend: ${f} left out (${(e as Error).message.slice(0, 120)})`); }
  }
  if (!runs.length) { console.error("test-trend: no run could be read"); process.exit(1); }
  const t = testTrend(runs);
  if (json) writeFileSync(json, `${JSON.stringify(t, null, 2)}\n`);
  process.stdout.write(trendMarkdown(t));
}
