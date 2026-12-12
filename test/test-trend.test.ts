// Flakiness and duration trends over vitest's JSON reports (P18-031, scripts/test-trend.ts). Breaks if a test that
// failed on one commit and passed after a fix counts as flaky, if one that both passed and failed on the same commit
// does not, if a file that became much slower is not named, or if a latest failure loses its history.
import { describe, expect, it } from "vitest";
import { testTrend, trendMarkdown, type Run } from "../scripts/test-trend.js";

const file = (name: string, secs: number, tests: [string, "passed" | "failed"][]) => ({ name: `/repo/test/${name}`, status: tests.some((t) => t[1] === "failed") ? "failed" : "passed", startTime: 0, endTime: secs * 1000, assertionResults: tests.map(([fullName, status]) => ({ fullName, status, duration: 1 })) });
const run = (commit: string, files: ReturnType<typeof file>[]): Run => ({ commit, report: { startTime: 0, testResults: files } });

describe("the test trend", () => {
  it("counts as flaky only a test whose result differs on the same commit", () => {
    const t = testTrend([
      run("aaa1111", [file("a.test.ts", 3, [["fixed later", "failed"], ["races", "passed"], ["steady", "passed"]])]),
      run("aaa1111", [file("a.test.ts", 3, [["fixed later", "failed"], ["races", "failed"], ["steady", "passed"]])]),
      run("bbb2222", [file("a.test.ts", 3, [["fixed later", "passed"], ["races", "passed"], ["steady", "passed"]])]),
    ]);
    expect(t.flaky).toEqual([{ test: "test/a.test.ts > races", commit: "aaa1111", passed: 1, failed: 1 }]);
    expect(t.flakiness_rate).toBe(0.3333);
  });

  it("names a file more than 1.5 times slower than its median before, and the slowest; small files are not news", () => {
    const t = testTrend([
      run("c1", [file("slow.test.ts", 10, []), file("tiny.test.ts", 0.5, [])]),
      run("c2", [file("slow.test.ts", 12, []), file("tiny.test.ts", 0.6, [])]),
      run("c3", [file("slow.test.ts", 30, []), file("tiny.test.ts", 1.8, [])]),
    ]);
    expect(t.slower).toEqual([{ file: "test/slow.test.ts", latest_seconds: 30, median_before: 11 }]);
    expect(t.slowest[0]).toEqual({ file: "test/slow.test.ts", seconds: 30 });
    expect(t.flakiness_rate).toBeNull();
  });

  it("gives each latest failure its history, in Markdown too", () => {
    const t = testTrend([
      run("c1", [file("a.test.ts", 1, [["x", "failed"]])]),
      run("c2", [file("a.test.ts", 1, [["x", "passed"]])]),
      run("c3", [file("a.test.ts", 1, [["x", "failed"]])]),
    ]);
    expect(t.latest_failures).toEqual([{ test: "test/a.test.ts > x", failed_before: 1, runs_before: 2 }]);
    expect(trendMarkdown(t)).toMatch(/`test\/a.test.ts > x`: failed in 1 of the 2 run\(s\) before/);
  });
});
