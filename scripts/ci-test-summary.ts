// The test job's summary on GitHub (ci.yml, job test): what the run's own reports say, in a few lines on the run's
// page, so nobody has to scroll the log for the count. It reads vitest's JSON report (written when VITEST_JSON_REPORT
// names a file, vitest.config.ts) and the coverage totals (coverage/coverage-summary.json, from npm run test:coverage),
// and prints Markdown; a report that is missing (the step before it failed early) is said to be missing, never guessed.
//   npx tsx scripts/ci-test-summary.ts test-results/vitest.json coverage/coverage-summary.json >> "$GITHUB_STEP_SUMMARY"
import { existsSync, readFileSync } from "node:fs";
import process from "node:process";

/** The fields of vitest's JSON reporter this summary reads. */
export interface VitestReport {
  numTotalTests: number; numPassedTests: number; numFailedTests: number; numPendingTests: number; numTodoTests: number;
  numTotalTestSuites: number; numFailedTestSuites: number; startTime: number; success: boolean;
  testResults?: { name: string; status: string; endTime?: number }[];
}
/** One measure of the json-summary; its pct is the string "Unknown" when nothing was measured. */
interface Pct { total: number; covered: number; pct: number | string }
/** coverage/coverage-summary.json: the total and one entry per file. */
export type CoverageSummary = { total: { statements: Pct; branches: Pct; functions: Pct; lines: Pct } } & Record<string, unknown>;
export interface Meta { node?: string; commit?: string }

const n = (x: number) => x.toLocaleString("en-GB");
const pct = (p: Pct) => (typeof p.pct === "number" ? `${p.pct.toFixed(1)}% (${n(p.covered)} of ${n(p.total)})` : "not measured");

/** The summary's Markdown, from whichever reports there are. */
export function testSummaryMarkdown(report: VitestReport | null, coverage: CoverageSummary | null, meta: Meta = {}): string {
  const out = ["### Tests", ""];
  if (!report) out.push("No vitest report was written: the test step stopped before vitest finished (see its log).");
  else {
    const skipped = report.numPendingTests + report.numTodoTests;
    const files = report.testResults?.length ?? report.numTotalTestSuites;
    const ends = (report.testResults ?? []).map((r) => r.endTime ?? 0).filter((t) => t > 0);
    const seconds = ends.length ? Math.round((Math.max(...ends) - report.startTime) / 1000) : null;
    out.push(`| | |`, `|---|---|`,
      `| Result | ${report.success && report.numFailedTests === 0 ? "passed" : "**failed**"} |`,
      `| Passed | ${n(report.numPassedTests)} of ${n(report.numTotalTests)} |`,
      `| Failed | ${n(report.numFailedTests)} |`,
      `| Skipped | ${n(skipped)} |`,
      `| Test files | ${n(files)}${report.numFailedTestSuites ? `, ${n(report.numFailedTestSuites)} failed` : ""} |`);
    if (seconds !== null) out.push(`| Duration | ${Math.floor(seconds / 60)} min ${seconds % 60} s |`);
    const failed = (report.testResults ?? []).filter((r) => r.status === "failed").map((r) => r.name);
    if (failed.length) out.push("", "Failed files:", "", ...failed.slice(0, 20).map((f) => `- \`${f.replace(/^.*?\/(test\/)/, "$1")}\``), ...(failed.length > 20 ? [`- and ${failed.length - 20} more`] : []));
  }
  out.push("", "### Coverage", "");
  if (!coverage) out.push("No coverage summary was written (coverage/coverage-summary.json).");
  else {
    const t = coverage.total;
    out.push("| Measure | Covered |", "|---|---|", `| Statements | ${pct(t.statements)} |`, `| Branches | ${pct(t.branches)} |`,
      `| Functions | ${pct(t.functions)} |`, `| Lines | ${pct(t.lines)} |`, "",
      `Scope and floors: vitest.config.ts (coverage); per area: the step's log (test/coverage-areas.ts). ${n(Object.keys(coverage).length - 1)} files measured.`);
  }
  if (meta.node || meta.commit) out.push("", [meta.node ? `Node ${meta.node}` : "", meta.commit ? `commit \`${meta.commit.slice(0, 12)}\`` : ""].filter(Boolean).join(", "));
  return `${out.join("\n")}\n`;
}

const readJson = <T>(file: string | undefined): T | null => {
  if (!file || !existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, "utf8")) as T; } catch { return null; }
};

if (process.argv[1]?.endsWith("ci-test-summary.ts")) {
  const [report, coverage] = process.argv.slice(2);
  process.stdout.write(testSummaryMarkdown(readJson<VitestReport>(report), readJson<CoverageSummary>(coverage), { node: process.version, commit: process.env.GITHUB_SHA }));
}
