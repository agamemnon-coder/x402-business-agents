// Purser Pilot (appliance/workstation/src/pilot.ts): the acceptance tests from the committed record, the onboarding steps
// from the checklist; a missing, malformed, failing or old record says so rather than showing a pass.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { mergeProgress, onboardingSteps, pilotStatus } from "../appliance/workstation/src/pilot.js";

const record = JSON.parse(readFileSync("docs/pilot/acceptance-record.json", "utf8")) as { ran_at: string; rows: { verdict: string; tests: number }[] };
const checklist = readFileSync("docs/pilot/onboarding-checklist.md", "utf8");
const at = (days: number) => new Date(Date.parse(record.ran_at) + days * 86_400_000);

describe("the pilot", () => {
  it("reads the committed record: A1 to A7, each with its tests", () => {
    const p = pilotStatus({ record, checklist, now: at(1) });
    expect(p.acceptance.rows.map((r) => r.id)).toEqual(["A1", "A2", "A3", "A4", "A5", "A6", "A7"]);
    expect(p.acceptance.tests).toBe(record.rows.reduce((s, r) => s + r.tests, 0));
    expect(p.acceptance.stale).toBe(false);
    expect(p.sentence).toMatch(/1 day ago/);
  });
  it("one failing row makes it FAIL; older than a week is stale; no record or a wrong one is NO RECORD", () => {
    const bad = { ...record, rows: record.rows.map((r, i) => (i === 2 ? { ...r, verdict: "FAIL", failed: 1 } : r)) };
    expect(pilotStatus({ record: bad, checklist, now: at(0) }).acceptance).toMatchObject({ verdict: "FAIL", passed: 6 });
    expect(pilotStatus({ record, checklist, now: at(9) }).acceptance.stale).toBe(true);
    expect(pilotStatus({ record: null, checklist, now: at(0) }).acceptance.verdict).toBe("NO RECORD");
    expect(pilotStatus({ record: { ...record, schema: "other" }, checklist, now: at(0) }).acceptance.verdict).toBe("NO RECORD");
    expect(pilotStatus({ record: { ...record, rows: [] }, checklist, now: at(0) }).acceptance.verdict).toBe("FAIL");
  });
  it("the eleven onboarding steps, links and code marks taken out; 1, 2, 9 and 10 ticked by hand", () => {
    const s = onboardingSteps(checklist);
    expect(s.map((x) => x.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(s[1]!.step).toBe("Pilot agreement signed (template)");
    expect(s[2]!.step).not.toContain("`");
    expect(s.filter((x) => x.from === "by hand").map((x) => x.n)).toEqual([1, 2, 9, 10]);
    expect(s[4]!.who).toEqual(["Owner"]);
  });
  it("merges the company's own progress from Purser Cloud (GET /v1/pilot/progress): done, open with what is missing, outside", () => {
    const steps = [{ n: 3, step: "Sandbox company created", who: ["Purser"], done_when: "", from: "records" as const }, { n: 4, step: "Owner's passkey", who: ["Owner"], done_when: "", from: "records" as const }, { n: 1, step: "Pilot request", who: ["Owner"], done_when: "", from: "by hand" as const }];
    const m = mergeProgress(steps, { steps: [{ n: 3, step: "x", state: "done", missing: [], last_at: "2026-12-11T09:00:00Z" }, { n: 4, step: "x", state: "open", missing: ["approval_key.pq_bound"], last_at: null }, { n: 1, step: "x", state: "outside", missing: [], last_at: null }], done: 1, shown_here: 2 });
    expect(m.read).toBe(true);
    expect(m.steps.map((x) => [x.n, x.state])).toEqual([[3, "done"], [4, "open"], [1, "outside"]]);
    expect(m.steps[1]!.missing).toEqual(["approval_key.pq_bound"]);
    expect(m.done).toBe(1);
  });
  it("progress that did not come, or is not Cloud's shape, leaves every step unknown and says why; never done", () => {
    const steps = [{ n: 3, step: "Sandbox", who: [], done_when: "", from: "records" as const }];
    const a = mergeProgress(steps, null, "Purser Cloud answered HTTP 401");
    expect(a).toMatchObject({ read: false, why: "Purser Cloud answered HTTP 401", done: 0 });
    expect(a.steps[0]!.state).toBe("unknown");
    const b = mergeProgress(steps, { steps: [{ n: 3, state: "finished" }] });
    expect(b.read).toBe(false); expect(b.steps[0]!.state).toBe("unknown");
  });
});
