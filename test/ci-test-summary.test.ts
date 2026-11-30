// The test job's summary on GitHub (scripts/ci-test-summary.ts): the counts and coverage exactly as the run's own reports
// give them, and a missing report said to be missing. ci.yml writes the vitest report and runs the summary even when
// the tests fail.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { testSummaryMarkdown, type CoverageSummary, type VitestReport } from "../scripts/ci-test-summary.js";

const report: VitestReport = {
  numTotalTests: 10_244, numPassedTests: 10_239, numFailedTests: 0, numPendingTests: 4, numTodoTests: 1, numTotalTestSuites: 969,
  numFailedTestSuites: 0, startTime: 1_000_000, success: true,
  testResults: [{ name: "/repo/test/a.test.ts", status: "passed", endTime: 1_000_000 + 125_000 }, { name: "/repo/test/b.test.ts", status: "passed", endTime: 1_010_000 }],
};
const p = (covered: number, total: number) => ({ covered, total, pct: (100 * covered) / total });
const coverage: CoverageSummary = { total: { statements: p(65_458, 71_122), branches: p(819, 1000), functions: p(9, 10), lines: p(92, 100) }, "/repo/src/a.ts": {}, "/repo/src/b.ts": {} };

describe("the test job's summary", () => {
  it("gives the counts and the coverage from the reports", () => {
    const md = testSummaryMarkdown(report, coverage, { node: "v22.23.5", commit: "0123456789abcdef" });
    expect(md).toContain("| Result | passed |");
    expect(md).toContain("| Passed | 10,239 of 10,244 |");
    expect(md).toContain("| Failed | 0 |");
    expect(md).toContain("| Skipped | 5 |");
    expect(md).toContain("| Test files | 2 |");
    expect(md).toContain("| Duration | 2 min 5 s |");
    expect(md).toContain("| Statements | 92.0% (65,458 of 71,122) |");
    expect(md).toContain("| Branches | 81.9% (819 of 1,000) |");
    expect(md).toContain("2 files measured.");
    expect(md).toContain("Node v22.23.5, commit `0123456789ab`");
  });

  it("names the failed files, and says so when a report is missing", () => {
    const failed = { ...report, success: false, numFailedTests: 2, numPassedTests: 10_237, numFailedTestSuites: 1, testResults: [{ name: "/home/runner/work/x/x/test/broken.test.ts", status: "failed", endTime: 1_001_000 }] };
    const md = testSummaryMarkdown(failed, null);
    expect(md).toContain("| Result | **failed** |");
    expect(md).toContain("| Test files | 1, 1 failed |");
    expect(md).toContain("- `test/broken.test.ts`");
    expect(md).toContain("No coverage summary was written");
    expect(testSummaryMarkdown(null, coverage)).toContain("No vitest report was written");
    const empty = { ...coverage, total: { ...coverage.total, functions: { total: 0, covered: 0, pct: "Unknown" } } };
    expect(testSummaryMarkdown(report, empty)).toContain("| Functions | not measured |");
  });

  it("runs in ci.yml's test job, after the tests and even when they fail", () => {
    const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
    const job = ci.slice(ci.indexOf("\n  test:\n"), ci.indexOf("\n  judge:\n"));
    expect(job).toContain("VITEST_JSON_REPORT: test-results/vitest.json");
    const step = job.slice(job.indexOf("- name: Test summary"));
    expect(step).toMatch(/^- name: Test summary[^\n]*\n {8}if: always\(\)\n {8}run: npx tsx scripts\/ci-test-summary\.ts test-results\/vitest\.json coverage\/coverage-summary\.json >> "\$GITHUB_STEP_SUMMARY"/);
    // 30 Nov: the test job merges the four shards' blob reports (ci.yml, test-shard); the summary reads the merged report.
    expect(job).toContain("npx vitest run --merge-reports=vitest-blob --coverage && npx tsx test/coverage-areas.ts");
    expect(job.indexOf("- name: Test summary")).toBeGreaterThan(job.indexOf("npx vitest run --merge-reports=vitest-blob"));
  });
});
