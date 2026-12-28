// docs/security/asvs-5.md, the OWASP ASVS 5.0.0 self-assessment (scripts/asvs5.ts, docs/security/asvs5.json): every id of the
// standard once, at the standard's level; the page is its record; every file a verdict names exists; no claim beyond a
// self-assessment. It checks the paper's consistency, not the verdicts themselves.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { asvs5Page, ofApplying, PAGE, RECORD, type Asvs5 } from "../scripts/asvs5.js";

/** OWASP's own list (5.0.0): per section, the level of each requirement in order. */
const OFFICIAL = "1.1:22 1.2:1111122223 1.3:112222222223 1.4:222 1.5:123 2.1:122 2.2:112 2.3:12223 2.4:23 3.1:3 3.2:113 3.3:12223 3.4:11222233 3.5:11122333 3.6:3 3.7:22333 4.1:12233 4.2:23333 4.3:22 4.4:1222 5.1:2 5.2:112333 5.3:113 5.4:222 6.1:122 6.2:111111112222 6.3:11223333 6.4:112233 6.5:22222333 6.6:2223 6.7:33 6.8:2222 7.1:222 7.2:1111 7.3:22 7.4:11222 7.5:223 7.6:22 8.1:1233 8.2:1123 8.3:133 8.4:23 9.1:111 9.2:1222 10.1:22 10.2:223 10.3:22223 10.4:1111122222233333 10.5:22222 10.6:22 10.7:222 11.1:2233 11.2:22233 11.3:11233 11.4:1222 11.5:23 11.6:23 11.7:33 12.1:12233 12.2:11 12.3:22223 13.1:2333 13.2:222223 13.3:2233 13.4:1222233 14.1:22 14.2:12223333 14.3:122 15.1:12233 15.2:12233 15.3:1222222 15.4:3333 16.1:2 16.2:22222 16.3:2222 16.4:222 16.5:2223 17.1:23 17.2:22223333 17.3:22";
const d = JSON.parse(readFileSync(RECORD, "utf8")) as Asvs5, page = readFileSync(PAGE, "utf8");

describe("the ASVS 5.0 self-assessment", () => {
  it("lists each of the 345 requirements once, at the level the standard gives it", () => {
    const want = OFFICIAL.split(" ").flatMap((s) => { const [section, levels] = s.split(":") as [string, string]; return [...levels].map((l, i) => [`V${section}.${i + 1}`, Number(l)]); });
    expect(want).toHaveLength(345);
    expect(d.rows.map((r) => [r.id, r.level])).toEqual(want);
  });
  it("is written from its record, and says what it is", () => {
    expect(page).toBe(asvs5Page(d));
    expect(page).toContain("**A self-assessment, not a certification and not an audit.**");
    expect(page).not.toMatch(/\b(certified|compliant with ASVS|ASVS compliant)\b/i);
  });
  it("gives every verdict a reason, and names only files that are there", () => {
    for (const r of d.rows) {
      expect(["Pass", "Fail", "N/A"], r.id).toContain(r.verdict); expect(r.evidence.length, r.id).toBeGreaterThan(2); expect(r.topic + r.evidence, r.id).not.toMatch(/[|\n]/);
      for (const [, f] of r.evidence.matchAll(/`([\w./-]+\/[\w./-]+)`/g)) expect(existsSync(f!), `${r.id}: ${f}`).toBe(true);
    }
  });
  it("counts only what applies", () => {
    expect(ofApplying([{ id: "V1.1.1", level: 1, verdict: "Pass", topic: "", evidence: "" }, { id: "V1.1.2", level: 2, verdict: "Fail", topic: "", evidence: "" }, { id: "V1.1.3", level: 2, verdict: "N/A", topic: "", evidence: "" }])).toEqual({ pass: 1, of: 2 });
  });
});
