// Flakiness and duration trends over vitest's JSON reports (P18-031, scripts/test-trend.ts). Breaks if a test that
// failed on one commit and passed after a fix counts as flaky, if one that both passed and failed on the same commit
// does not, if a file that became much slower is not named, if a latest failure loses its history, if a run is left out
// without a word, or if the blob reports CI keeps are read wrong. test/fixtures/vitest-blobs: two real blobs of one run,
// recorded with this repository's vitest (their paths changed to /repo).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { argsOf, commitIn, readBlob, readRun, testTrend, trendMarkdown, type Run } from "../scripts/test-trend.js";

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

  it("lists a test that failed between two runs it passed, on other commits, apart from the flaky ones", () => {
    const a = (r: "passed" | "failed", b: "passed" | "failed") => [file("a.test.ts", 1, [["sometimes", r], ["broken, then mended", b]])];
    const t = testTrend([run("c1", a("passed", "failed")), run("c2", a("failed", "failed")), run("c3", a("passed", "passed"))]);
    expect(t.now_and_then).toEqual([{ test: "test/a.test.ts > sometimes", failed: 1, passed: 2 }]);
    expect(t.flaky).toEqual([]);
    expect(trendMarkdown(t)).toMatch(/Failed now and then[^]*`test\/a\.test\.ts > sometimes`: failed 1, passed 2/);
  });

  it("names a file that failed as a whole, with no test of its own in the report: it did not load, or its set-up failed", () => {
    const broke = { name: "/repo/test/a.test.ts", status: "failed", startTime: 0, endTime: 1000, assertionResults: [] };
    const t = testTrend([run("c1", [file("a.test.ts", 1, [["x", "passed"]])]), run("c1", [broke])]);
    expect(t.latest_failures).toEqual([{ test: "test/a.test.ts (the file as a whole)", failed_before: 0, runs_before: 1 }]);
    expect(t.flaky).toEqual([{ test: "test/a.test.ts (the file as a whole)", commit: "c1", passed: 1, failed: 1 }]);
    expect(testTrend([run("c1", [file("a.test.ts", 1, [["x", "failed"]])])]).latest_failures.map((f) => f.test)).toEqual(["test/a.test.ts > x"]);
  });
});

describe("the reports CI keeps", () => {
  const BLOBS = "test/fixtures/vitest-blobs";

  it("reads a run's blobs from the folder they were downloaded into: every part, each test's result and time", () => {
    const r = readRun(BLOBS);
    expect(r.report.testResults.map((f) => [f.name, f.status])).toEqual([["/repo/test/zz-tmp.test.ts", "failed"], ["/repo/test/zz-tmp2.test.ts", "passed"]]);
    expect(r.report.testResults.flatMap((f) => f.assertionResults ?? []).map((a) => [a.fullName, a.status])).toEqual([
      ["a passes", "passed"], ["a waits", "passed"], ["a is skipped", "skipped"], ["a inner fails", "failed"], ["outside", "passed"], ["another file", "passed"]]);
    const t = testTrend([r]);
    expect(t.slowest_tests[0]).toEqual({ test: "test/zz-tmp.test.ts > a waits", seconds: 0.7 });
    expect(t.slowest[0]!.seconds).toBeGreaterThan(0.7);
    expect(t.latest_failures.map((f) => f.test)).toEqual(["test/zz-tmp.test.ts > a inner fails"]);
  });

  it("the blobs here were written by the vitest this repository runs (another one: record them again)", () => {
    const version = (JSON.parse(readFileSync(`${BLOBS}/vitest-blob-1/blob-1.json`, "utf8")) as string[])[1]!;
    const installed = (JSON.parse(readFileSync("node_modules/vitest/package.json", "utf8")) as { version: string }).version;
    expect(version.split(".")[0]).toBe(installed.split(".")[0]);
  });

  it("refuses what is no report, and a folder without one, instead of counting it as an empty run", () => {
    expect(() => readBlob("[]")).toThrow(/not a vitest blob report/);
    expect(() => readBlob('[["1","2"],"5.1.2",{"a":1}]')).toThrow(/not a vitest blob report/);
    expect(() => readRun("test/fixtures/vitest-blobs/vitest-blob-1/blob-1.json")).not.toThrow();
    expect(() => readRun("test/fakes")).toThrow(/no blob report in this folder/);
  });

  it("a run's commit is the one in its name, not the date before it: two commits of one day are not one", () => {
    expect(["20261225-8fa5ed3", "2026-12-25-8fa5ed38d", "20261225T1910-8fa5ed38dfea688555ced32e2f37f4ae799754ea", "vitest-8fa5ed38dfea688555ced32e2f37f4ae799754ea-20385551234.json", "vitest-1234567-2.json", "latest"].map(commitIn))
      .toEqual(["8fa5ed3", "8fa5ed38d", "8fa5ed38dfea688555ced32e2f37f4ae799754ea", "8fa5ed38dfea688555ced32e2f37f4ae799754ea", "1234567", null]);
    const dir = mkdtempSync(join(tmpdir(), "purser-trend-"));
    try {
      const runs = [["20261225-aaaaaa1.json", "failed"], ["20261225-bbbbbb2.json", "passed"]].map(([name, result]) => {
        writeFileSync(join(dir, name!), JSON.stringify({ testResults: [file("a.test.ts", 1, [["mended", result as "passed"]])] }));
        return readRun(join(dir, name!));
      });
      expect(testTrend(runs)).toMatchObject({ flaky: [], flakiness_rate: null });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("reads every run it is given: without --json the first one was left out, without a word, until 25 December", () => {
    expect(argsOf(["runs/a", "runs/b"])).toEqual({ runs: ["runs/a", "runs/b"], json: null });
    expect(argsOf(["runs/a", "--json", "out.json", "runs/b"])).toEqual({ runs: ["runs/a", "runs/b"], json: "out.json" });
    expect(() => argsOf(["runs/a", "--json"])).toThrow(/needs a file name/);
  });
});
