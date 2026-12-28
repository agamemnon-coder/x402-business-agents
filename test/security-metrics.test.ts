// Security metrics from the records' history (P20-033, src/sentinel/metrics.ts): open-finding age, time to close, per
// severity, and the patch time of dependency advisories. Breaks if a finding's age does not start at its first sighting,
// if one that went away is not counted as closed after the days it was open, if a reopened one keeps its old age, or if
// a snapshot after the day asked about is used.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { timesFromRecords } from "../scripts/security-metrics.js";
import { advisoryTimes, drillTimes, securityMetrics, type Drill, type Snapshot } from "../src/sentinel/metrics.js";

const f = (id: string, severity: Snapshot["findings"][number]["severity"], kind = "other") => ({ id, severity, kind });

describe("security metrics", () => {
  it("ages open findings from their first sighting and closes those that went away", () => {
    const m = securityMetrics([
      { as_of: "2026-12-01", findings: [f("a", "high"), f("adv:x", "critical", "dependency-advisory"), f("b", "low")] },
      { as_of: "2026-12-04", findings: [f("a", "high"), f("b", "low")] },
      { as_of: "2026-12-08", findings: [f("a", "medium"), f("c", "info")] },
      { as_of: "2026-12-20", findings: [f("z", "critical")] }, // after the day asked about: not used
    ], "2026-12-10");
    expect(m.snapshots).toBe(3);
    expect(m.open.medium).toEqual({ count: 1, median_days: 9, max_days: 9 }); // a: open since 1 Dec, now medium
    expect(m.open.info).toEqual({ count: 1, median_days: 2, max_days: 2 });
    expect(m.open.critical.count).toBe(0);
    expect(m.closed.critical).toEqual({ count: 1, median_days: 3, max_days: 3 });
    expect(m.closed.low).toEqual({ count: 1, median_days: 7, max_days: 7 });
    expect(m.advisories).toEqual({ open: { count: 0, median_days: null, max_days: null }, patched: { count: 1, median_days: 3, max_days: 3 } });
    expect(m.oldest_open).toEqual([{ id: "a", severity: "medium", days: 9 }]);
  });

  it("counts a finding that comes back as a new opening, and keeps one snapshot a day (the last given)", () => {
    const m = securityMetrics([
      { as_of: "2026-12-01", findings: [f("a", "high")] },
      { as_of: "2026-12-02", findings: [] },
      { as_of: "2026-12-05", findings: [f("b", "low")] },
      { as_of: "2026-12-05", findings: [f("a", "high")] },
    ], "2026-12-06");
    expect(m.closed.high).toEqual({ count: 1, median_days: 1, max_days: 1 });
    expect(m.open.high).toEqual({ count: 1, median_days: 1, max_days: 1 });
    expect(m.open.low.count).toBe(0);
  });

  it("the committed record is a metrics file of a day the security record has reached", () => {
    const m = JSON.parse(readFileSync("docs/evidence/security-metrics.json", "utf8")) as { schema: string; as_of: string; snapshots: number };
    const rec = JSON.parse(readFileSync("security/record/purser-security.json", "utf8")) as { as_of: string };
    expect(m.schema).toBe("purser.security-metrics/v1");
    expect(m.as_of <= rec.as_of).toBe(true);
    expect(m.snapshots).toBeGreaterThan(0);
  });
});

describe("patch, answer and drill times", () => {
  const stated = { "GHSA-1": { hole: "CVE-1", published: "2026-12-01" }, "CVE-1": { hole: "CVE-1", published: "2026-12-01" }, "RUSTSEC-2": { hole: "RUSTSEC-2", published: "2025-01-01" }, "RUSTSEC-3": { hole: "RUSTSEC-3", published: "2026-12-10" }, "RUSTSEC-4": { hole: "RUSTSEC-4", published: null }, "RUSTSEC-5": { hole: "RUSTSEC-5", published: "2026-12-05" } };
  const at = (day: string) => `${day}T12:00:00Z`;

  it("counts one hole once under its two names, from its publication to the last fix", () => {
    const m = advisoryTimes([{ name: "GHSA-1", status: "fixed", timestamp: at("2026-12-04") }, { name: "CVE-1", status: "fixed", timestamp: at("2026-12-06") }], stated, [], "2026-12-25");
    expect(m.patched).toEqual({ count: 1, median_days: 5, max_days: 5 });
    expect(m.answered.count).toBe(1);
  });
  it("does not call a hole patched that a second statement still says is open, nor count one older than Purser for longer", () => {
    const m = advisoryTimes([{ name: "GHSA-1", status: "fixed", timestamp: at("2026-12-04") }, { name: "CVE-1", status: "affected", timestamp: at("2026-12-06") }, { name: "RUSTSEC-2", status: "fixed", timestamp: at("2026-11-08") }], stated, [], "2026-12-25");
    expect(m.patched).toEqual({ count: 1, median_days: 10, max_days: 10 }); // since 29 October, Purser's first day
  });
  it("names how many have no day instead of guessing one, and ages the open ones", () => {
    const m = advisoryTimes([{ name: "RUSTSEC-4", status: "fixed", timestamp: at("2026-12-06") }, { name: "RUSTSEC-3", status: "not_affected" }, { name: "RUSTSEC-9", status: "fixed", timestamp: at("2026-12-06") }, { name: "RUSTSEC-5", status: "not_affected", timestamp: at("2026-12-07") }], stated, [{ published: "2026-12-15", days_left: 20 }, { published: "2026-10-01", days_left: -3 }], "2026-12-25");
    expect(m).toEqual({ as_of: "2026-12-25", patched: { count: 0, median_days: null, max_days: null }, answered: { count: 1, median_days: 2, max_days: 2 }, undated: 3, open: { count: 2, median_days: 33.5, max_days: 57 }, past_their_day: 1 });
  });

  const drill = (o: Partial<Drill>): Drill => ({ scenario: "a", date: "2026-12-04", observations: [{ ok: true }, { ok: true }], time_to_detect_ms: 10, time_to_contain_ms: 100, target_contain_ms: 1000, ...o });
  it("takes the newest record of each drill, and names one that did not contain, was late or missed an alarm", () => {
    const m = drillTimes([drill({ date: "2026-12-01", time_to_detect_ms: 999 }), drill({}), drill({ scenario: "b", time_to_contain_ms: null, observations: [{ ok: true }, { ok: false }] }), drill({ scenario: "c", time_to_contain_ms: 1001, time_to_detect_ms: 30 })]);
    expect(m).toEqual({ drills: 3, first: "2026-12-04", last: "2026-12-04", expected: 6, fired: 5, detect_ms: { median: 10, max: 30 }, contain_ms: { median: 550.5, max: 1001 }, not_contained_in_time: ["b", "c"] });
    expect(drillTimes([])).toMatchObject({ drills: 0, detect_ms: { median: null, max: null } });
  });
  it("reads them from the committed records: every fix has a day, every game day is in", () => {
    const { advisory_times: a, drill_times: d } = timesFromRecords();
    expect(a!.patched.count).toBeGreaterThan(10);
    expect(a!.patched.max_days).not.toBeNull();
    expect(d.drills).toBeGreaterThanOrEqual(5);
    expect(d.fired).toBeLessThanOrEqual(d.expected);
  });
});
