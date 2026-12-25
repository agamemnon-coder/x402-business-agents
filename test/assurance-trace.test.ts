// P01-015: each money invariant traced from control to code, test, CI job, release and runtime record
// (src/ops/assuranceTrace.ts, docs/assurance-trace.json, npm run assurance:trace). The committed trace holds exactly the
// rows, functions, tests, jobs and records docs/assurance.md holds (so a change to the case without the trace fails
// here); a control counts as shipped only when every file it rests on is in a release; a file changed after the last
// release is "unreleased" (null), never counted as shipped.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildTrace, traceRows, type Git, type Trace } from "../src/ops/assuranceTrace.js";

const doc = readFileSync("docs/assurance.md", "utf8");
const committed = JSON.parse(readFileSync("docs/assurance-trace.json", "utf8")) as Trace;

describe("assurance trace (P01-015)", () => {
  it("the committed trace holds every row of docs/assurance.md, with its functions, tests, CI jobs and records", () => {
    const rows = traceRows(doc);
    expect(rows).toHaveLength(16);
    expect(committed.schema).toBe("purser.assurance-trace/v1");
    expect(committed.rows.map(({ invariant, enforced, tests, ci_jobs, records }) => ({ invariant, enforced, tests, ci_jobs, records }))).toEqual(rows);
    for (const r of committed.rows) {
      expect(r.enforced.length, r.invariant).toBeGreaterThan(0);
      expect(r.files.map((f) => f.file)).toEqual([...new Set(r.enforced.map((e) => e.file))].sort());
      expect(r.shipped).toBe(r.files.every((f) => f.release !== null));
      for (const f of r.files) expect(f.last_commit, f.file).toMatch(/^[0-9a-f]{40}$/);
    }
  });

  it("a control is shipped only when every file it rests on is in a release", () => {
    const git: Git = {
      lastCommit: (f) => (f.endsWith("approvals.ts") ? "c2" : "c1"),
      firstTagContaining: (c) => (c === "c1" ? "v1.8.0" : null),
      latestTag: () => "v1.8.1",
    };
    const t = buildTrace(doc, git);
    expect(t.latest_release).toBe("v1.8.1");
    const first = t.rows[0]!;
    expect(first.files.find((f) => f.file === "src/policy/approvals.ts")).toEqual({ file: "src/policy/approvals.ts", last_commit: "c2", release: null });
    expect(first.shipped).toBe(false);
    const payout = t.rows.find((r) => r.invariant.startsWith("A payout that fails after PAID"))!;
    expect(payout.shipped).toBe(true);
    // No git at all (a tarball): nothing counts as shipped.
    expect(buildTrace(doc, { lastCommit: () => null, firstTagContaining: () => null, latestTag: () => null }).rows.every((r) => !r.shipped)).toBe(true);
  });
});
