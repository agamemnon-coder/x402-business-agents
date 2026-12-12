// Security metrics from the records' history (P20-033, src/sentinel/metrics.ts): open-finding age, time to close, per
// severity, and the patch time of dependency advisories. Breaks if a finding's age does not start at its first sighting,
// if one that went away is not counted as closed after the days it was open, if a reopened one keeps its old age, or if
// a snapshot after the day asked about is used.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { securityMetrics, type Snapshot } from "../src/sentinel/metrics.js";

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
