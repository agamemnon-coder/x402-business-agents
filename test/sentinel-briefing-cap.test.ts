// The analyst's input is bounded: on a bad day with many findings it still gets the worst ones, and is told how many it
// was not shown, instead of the run's cost cap leaving no briefing at all.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BRIEFING_MAX_FINDINGS, sentinelAgentInput } from "../src/sentinel/briefing.js";
import type { SentinelReport } from "../src/sentinel/report.js";

const base = JSON.parse(readFileSync("security/record/purser-security.json", "utf8")) as SentinelReport;
const ORDER = ["critical", "high", "medium", "low", "info"] as const;

function many(n: number): SentinelReport {
  const f = base.findings[0]!;
  // 5 critical and 10 high spread through the list; the rest medium, low and info in turn.
  const findings = Array.from({ length: n }, (_, i) => ({ ...f, id: `x:${i}`, severity: i % 20 === 7 && i < 100 ? "critical" as const : i % 20 === 13 && i < 200 ? "high" as const : ORDER[2 + (i % 3)]! }));
  return { ...base, findings };
}

describe("sentinelAgentInput's bound", () => {
  it("passes a normal day whole", () => {
    const input = sentinelAgentInput(base);
    expect(input.findings).toHaveLength(Math.min(base.findings.length, BRIEFING_MAX_FINDINGS));
    if (base.findings.length <= BRIEFING_MAX_FINDINGS) expect(input.findings_not_shown).toEqual({ count: 0, by_severity: {} });
  });

  it("keeps the worst findings first and names what it left out", () => {
    const r = many(300);
    const input = sentinelAgentInput(r);
    expect(input.findings).toHaveLength(BRIEFING_MAX_FINDINGS);
    const crit = r.findings.filter((f) => f.severity === "critical").length;
    expect(input.findings.slice(0, crit).every((f) => f.severity === "critical")).toBe(true);
    const rank = input.findings.map((f) => ORDER.indexOf(f.severity));
    expect(rank).toEqual([...rank].sort((a, b) => a - b));
    expect(input.findings_not_shown.count).toBe(300 - BRIEFING_MAX_FINDINGS);
    const total = Object.values(input.findings_not_shown.by_severity).reduce((a, b) => a + b, 0);
    expect(total).toBe(300 - BRIEFING_MAX_FINDINGS);
    expect(input.findings_not_shown.by_severity.critical).toBeUndefined();
  });

  it("never drops a critical or high finding to fit, whatever their number", () => {
    const r = { ...many(10), findings: Array.from({ length: BRIEFING_MAX_FINDINGS + 5 }, (_, i) => ({ ...base.findings[0]!, id: `c:${i}`, severity: "critical" as const })) };
    expect(sentinelAgentInput(r).findings).toHaveLength(BRIEFING_MAX_FINDINGS + 5);
  });
});
