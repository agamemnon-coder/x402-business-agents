// The DORA and ISO/IEC 27001:2022 readiness pack (docs/compliance/controls.json, scripts/compliance-map.ts): the check
// the script runs with --check, here on every test run, so a moved file, a phrase edited out of its document, an
// "implemented" with nothing behind it, or a generated page left behind fails CI. And the rule of CLAUDE.md: nothing is
// claimed that no committed record shows, and the pages never call Purser certified or compliant.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HONEST_LINE } from "../src/compliance/controls.js";
import { ANNEX_A_IDS, checkPack, counts, drift, loadPack, parseRef } from "../scripts/compliance-map.js";

const PAGES = ["docs/compliance/dora.md", "docs/compliance/iso27001-soa.md", "docs/compliance/dora-register-of-information.md", "docs/compliance/dora-incident-classification.md"];

describe("the DORA and ISO/IEC 27001 readiness pack", () => {
  const pack = loadPack();

  it("passes its own check: every path exists, every quoted phrase is still in its document, no status beyond its evidence", () => {
    expect(checkPack(pack)).toEqual([]);
  });

  it("the generated pages are what the script writes now", () => {
    expect(drift(pack)).toEqual([]);
  });

  it("the Statement of Applicability holds the 93 Annex A controls of ISO/IEC 27001:2022, in order", () => {
    expect(ANNEX_A_IDS).toHaveLength(93);
    expect(pack.iso27001.controls.map((c) => c.id)).toEqual(ANNEX_A_IDS);
    const c = counts(pack.iso27001.controls);
    expect(c.implemented + c.partial + c.planned + c["not-applicable"]).toBe(93);
    expect(readFileSync("docs/compliance/iso27001-soa.md", "utf8")).toContain(`**${c.implemented} implemented, ${c.partial} partial, ${c.planned} planned.**`);
  });

  it("refuses an implemented row with nothing behind it, and a quote that is not in its document", () => {
    const bad = structuredClone(pack);
    const row = bad.iso27001.controls.find((x) => x.id === "A.8.17")!;
    row.tests = []; row.records = [];
    bad.dora.articles[0]!.evidence.push("SECURITY.md :: a phrase that was never written");
    const problems = checkPack(bad);
    expect(problems).toContain("ISO A.8.17: implemented with no test and no record");
    expect(problems.some((p) => p.includes("a phrase that was never written"))).toBe(true);
  });

  it("refuses an implemented row where the control map reads a gap, and a DORA row of the map left unanswered", () => {
    const bad = structuredClone(pack);
    const backup = bad.iso27001.controls.find((x) => x.id === "A.8.13")!;
    backup.status = "implemented";
    bad.dora.articles = bad.dora.articles.filter((a) => a.id !== "Art. 30");
    const problems = checkPack(bad);
    expect(problems).toContain("ISO A.8.13: implemented, but the control map or the programme reads it as a gap");
    expect(problems).toContain("DORA Art. 30(1): a row of the control map or the programme that no article here answers");
  });

  it("names a date read for every source, and parses its references as the check does", () => {
    for (const s of pack.sources) expect(s.retrieved).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(parseRef("docs/x.md#a-b :: a phrase :: with colons")).toEqual({ path: "docs/x.md", anchor: "a-b", quote: "a phrase :: with colons" });
  });

  for (const f of PAGES) it(`${f}: the honest line, and no word that claims more`, () => {
    const md = readFileSync(f, "utf8");
    expect(md).toContain(HONEST_LINE);
    expect(md).toMatch(/Test money \/ sandbox/);
    const rest = md.split(HONEST_LINE).join(" ");
    expect(rest, f).not.toMatch(/\b(compliant|compliance-ready|certified|certifies|certificate|certification|conforms?|conformant|guarantees?)\b/i);
  });
});
