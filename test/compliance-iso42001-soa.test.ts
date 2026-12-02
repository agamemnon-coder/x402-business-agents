// The ISO/IEC 42001:2023 Statement of Applicability (v1.7.0): every Annex A control once, each applied with its
// controls, excluded with a reason, or a gap that says what is missing; held to the control map where they overlap, and
// rendered to docs/compliance/iso42001-soa.md (npm run compliance:controls).
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTROLS, REQUIREMENTS } from "../src/compliance/controls.js";
import { SOA, soaMarkdown } from "../src/compliance/iso42001Soa.js";

// Annex A of ISO/IEC 42001:2023: 38 reference controls.
const ANNEX_A = [
  "A.2.2", "A.2.3", "A.2.4", "A.3.2", "A.3.3", "A.4.2", "A.4.3", "A.4.4", "A.4.5", "A.4.6", "A.5.2", "A.5.3", "A.5.4", "A.5.5",
  "A.6.1.2", "A.6.1.3", "A.6.2.2", "A.6.2.3", "A.6.2.4", "A.6.2.5", "A.6.2.6", "A.6.2.7", "A.6.2.8",
  "A.7.2", "A.7.3", "A.7.4", "A.7.5", "A.7.6", "A.8.2", "A.8.3", "A.8.4", "A.8.5", "A.9.2", "A.9.3", "A.9.4", "A.10.2", "A.10.3", "A.10.4",
];

describe("the ISO/IEC 42001 Statement of Applicability", () => {
  it("has every Annex A control once, in order, each with a decision and its reason", () => {
    expect(SOA.map((r) => r.id)).toEqual(ANNEX_A);
    const ids = new Set(CONTROLS.map((c) => c.id));
    for (const r of SOA) {
      expect(r.how.length, r.id).toBeGreaterThan(30);
      if (r.decision === "applied") expect(r.controls.length, r.id).toBeGreaterThan(0);
      if (r.decision === "excluded") expect(r.controls, r.id).toEqual([]);
      for (const c of r.controls) expect(ids.has(c), `${r.id}: ${c}`).toBe(true);
      for (const d of r.docs) expect(existsSync(d), `${r.id}: ${d}`).toBe(true);
    }
    expect(SOA.some((r) => r.decision === "gap")).toBe(true);
  });

  it("agrees with the control map wherever both name the same Annex A control", () => {
    const rows = REQUIREMENTS.filter((r) => r.framework === "iso-42001");
    expect(rows.length).toBeGreaterThan(10);
    for (const req of rows) {
      const s = SOA.find((r) => r.id === req.clause);
      expect(s, req.clause).toBeDefined();
      expect(s!.decision, req.clause).toBe(req.status === "gap" ? "gap" : "applied");
      for (const c of req.controls) expect(s!.controls, `${req.clause}: ${c}`).toContain(c);
    }
  });

  it("is rendered to docs/compliance/iso42001-soa.md", () => {
    expect(readFileSync("docs/compliance/iso42001-soa.md", "utf8")).toBe(soaMarkdown());
  });
});
