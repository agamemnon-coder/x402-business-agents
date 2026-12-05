// docs/security/asvs-l3.md, the OWASP ASVS 4.0.3 Level 3 self-assessment: it lists the 19 requirements the official CSV
// marks for Level 3 and not Level 2, each once with a verdict and evidence; its summary adds up from its rows; every
// failure is in the plan. It checks the page's consistency, not the verdicts themselves.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const md = readFileSync(new URL("../docs/security/asvs-l3.md", import.meta.url), "utf8");
/** ASVS 4.0.3's official CSV: the rows with a Level 3 mark and no Level 2 mark. */
const OFFICIAL = ["V1.11.3", "V2.2.4", "V2.2.5", "V2.2.6", "V2.2.7", "V3.6.1", "V3.6.2", "V6.2.7", "V6.2.8", "V6.3.3", "V8.1.5", "V8.1.6", "V9.2.5", "V10.1.1", "V10.2.3", "V10.2.4", "V10.2.5", "V10.2.6", "V14.1.5"];
const rows = [...md.matchAll(/^\| (V\d+)\.(\d+)\.(\d+) \| ([^|]+) \| (\*\*Fail\*\*|Pass|N\/A) \| (.+) \|$/gm)].map((m) => ({ id: `${m[1]}.${m[2]}.${m[3]}`, chapter: m[1]!, verdict: m[5]!.replace(/\*/g, ""), evidence: m[6]! }));

describe("the ASVS 4.0.3 Level 3 self-assessment", () => {
  it("says it is a self-assessment, not a certification", () => {
    expect(md).toContain("**A self-assessment, not a certification and not an audit.**");
    expect(md).not.toMatch(/\b(certified|compliant with ASVS|ASVS compliant)\b/i);
  });

  it("lists exactly the 19 Level 3-only requirements, once each", () => {
    expect(rows.map((r) => r.id)).toEqual(OFFICIAL);
  });

  it("gives every verdict its evidence or reason", () => {
    for (const r of rows) expect(r.evidence.length, r.id).toBeGreaterThan(40);
  });

  it("has a summary that adds up from the rows", () => {
    for (const ch of [...new Set(rows.map((r) => r.chapter))]) {
      const mine = rows.filter((r) => r.chapter === ch);
      const n = (v: string) => mine.filter((r) => r.verdict === v).length;
      expect(md, ch).toMatch(new RegExp(`^\\| ${ch} [^|]+ \\| ${n("Pass")} \\| ${n("Fail")} \\| ${n("N/A")} \\| ${mine.length} \\|$`, "m"));
    }
    const n = (v: string) => rows.filter((r) => r.verdict === v).length;
    expect(md).toContain(`| **Total** | **${n("Pass")}** | **${n("Fail")}** | **${n("N/A")}** | **19** |`);
    expect(md).toContain(`${n("Pass")}_pass_of_${n("Pass") + n("Fail")}_that_apply`);
  });

  it("puts every failure in the plan", () => {
    const plan = md.slice(md.indexOf("## The failures and the plan"), md.indexOf("## The requirements"));
    for (const r of rows.filter((x) => x.verdict === "Fail")) expect(plan, r.id).toContain(`(${r.id})`);
  });
});
