// The regulatory perimeter and its detail pages (21 Dec 2026): docs/compliance/regulatory-perimeter.md, financial-
// regulation.md, cra.md, cra-vulnerability-reporting.md, nis2.md and marketing-outreach.md. Each is in the house style
// and claims nothing (no audit, no conformity), says test money and not legal advice, and has an owner and a review
// date. The facts are pinned, not the wording (test/README-docs-tests.md): the table's columns and the count of rules
// that apply now and of counsel points equal what the badges say; every relative link resolves; every SBOM the CRA page
// names is a CycloneDX or SPDX document; the runbook carries the CRA's clocks; and the accessibility figures are the
// committed axe-core record's.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HONEST_LINE } from "../src/compliance/controls.js";
import { linkResolves } from "./support/docFacts.js";

const DIR = "docs/compliance";
const PAGES = ["regulatory-perimeter.md", "financial-regulation.md", "cra.md", "cra-vulnerability-reporting.md", "nis2.md", "marketing-outreach.md"]
  .map((f) => `${DIR}/${f}`);
const read = (f: string) => readFileSync(f, "utf8");

/** Rows of the first table under a heading, as arrays of cells (header and separator dropped). */
function tableUnder(md: string, heading: string): string[][] {
  const start = md.indexOf(`\n## ${heading}\n`);
  expect(start, heading).toBeGreaterThan(-1);
  const lines = md.slice(start).split("\n");
  const first = lines.findIndex((l) => l.startsWith("|"));
  const rows: string[][] = [];
  for (const l of lines.slice(first)) {
    if (!l.startsWith("|")) break;
    rows.push(l.slice(1, -1).split(" | ").map((c) => c.trim()));
  }
  return rows;
}

function badgeFigure(md: string, label: string): number {
  const m = new RegExp(`\\[!\\[${label}: (\\d+)`).exec(md);
  expect(m, label).not.toBeNull();
  return Number(m![1]);
}

describe("the regulatory perimeter pages", () => {
  for (const f of PAGES) it(`${f}: house style, an owner and review date, test money, not legal advice, nothing claimed`, () => {
    const md = read(f);
    expect(md.startsWith('<div align="center">\n\n')).toBe(true);
    const head = md.slice(0, md.indexOf("</div>"));
    expect(head).toContain('<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser"');
    expect(md.match(/^# /gm) ?? []).toHaveLength(1);
    expect(head).toMatch(/^\*\*[^*\n]+\*\*$/m);
    for (const u of md.matchAll(/https:\/\/img\.shields\.io\/badge\/[^)\s"]+/g)) expect(u[0], f).toContain("style=flat-square");
    expect(md).toMatch(/^## Document control$/m);
    expect(md).toMatch(/\| Owner \| Version \| Written \| Review by \|/);
    expect(md).toContain("Test money / sandbox; not legal advice.");
    const rest = md.split(HONEST_LINE).join(" ");
    expect(rest, f).not.toMatch(/\b(compliant|compliance-ready|certified|certifies|certification|conforms?|conformant|guarantees?)\b/i);
  });

  for (const f of PAGES) it(`${f}: every relative link resolves, anchors included`, () => {
    const md = read(f).replace(/^```[\s\S]*?^```$/gm, "");
    const broken = [...md.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!).filter((t) => !linkResolves(f, t, read));
    expect(broken, f).toEqual([]);
  });

  it("the perimeter table has the seven columns, and the badges count its rows that apply now and the counsel points", () => {
    const md = read(`${DIR}/regulatory-perimeter.md`);
    const [header, , ...rows] = tableUnder(md, "The perimeter");
    expect(header).toEqual(["#", "Rule", "Applies now?", "Why", "What Purser does today", "Gap", "Owner action", "Counsel point"]);
    for (const r of rows) expect(r, r[1]).toHaveLength(8);
    expect(rows.map((r) => Number(r[0]))).toEqual(rows.map((_, i) => i + 1));
    const now = rows.filter((r) => r[2]!.startsWith("**Yes"));
    expect(now.length).toBe(badgeFigure(md, "Applies now"));
    const [, , ...counsel] = tableUnder(md, "Counsel points");
    expect(counsel.map((r) => r[0])).toEqual(counsel.map((_, i) => `C${i + 1}`));
    expect(counsel.length).toBe(badgeFigure(md, "Counsel points"));
    // Every counsel point the table raises is in the list: the rows that say "Counsel: open" are no more than the list.
    expect(rows.filter((r) => r[7]!.startsWith("Counsel: open")).length).toBeLessThanOrEqual(counsel.length);
  });

  it("the CRA page: each SBOM it names is a CycloneDX or SPDX document, and the dates are the regulation's", () => {
    const md = read(`${DIR}/cra.md`);
    const sboms = [...md.matchAll(/\]\(\.\.\/(security\/[^)]+\.(?:cdx|spdx)\.json)\)/g)].map((m) => `docs/${m[1]}`);
    expect(sboms.length).toBeGreaterThanOrEqual(4);
    for (const p of sboms) {
      const d = JSON.parse(read(p)) as { bomFormat?: string; spdxVersion?: string };
      expect(d.bomFormat === "CycloneDX" || typeof d.spdxVersion === "string", p).toBe(true);
    }
    for (const date of ["11 September 2026", "11 December 2027", "11 June 2026", "10 December 2024"]) expect(md).toContain(date);
    expect(read("appliance/scripts/sbom.sh")).toContain("--format cyclonedx");
  });

  it("the runbook carries the CRA's clocks and routes every report through ENISA's platform", () => {
    const md = read(`${DIR}/cra-vulnerability-reporting.md`);
    const clocks = tableUnder(md, "The clocks");
    const cell = (report: string) => clocks.find((r) => r[0] === `**${report}**`)!;
    expect(cell("Early warning").slice(1)).toEqual(["Within **24 hours** of T0", "Within **24 hours** of T0"]);
    expect(cell("Notification").slice(1)).toEqual(["Within **72 hours** of T0", "Within **72 hours** of T0"]);
    expect(cell("Final report")[1]).toContain("**14 days** after a corrective or mitigating measure");
    expect(cell("Final report")[2]).toContain("**one month** after the 72-hour notification");
    expect(md).toContain("ENISA's Single Reporting Platform");
  });

  it("the accessibility figures on the perimeter are the committed axe-core record's", () => {
    const rec = JSON.parse(read("docs/evidence/accessibility-axe-2026-12-21.json")) as {
      axe: string; pages_checked: number; serious_or_critical: number; moderate_or_minor: number; results: { server: string; path: string }[];
    };
    const pages = new Set(rec.results.map((r) => `${r.server}${r.path}`)).size;
    const md = read(`${DIR}/regulatory-perimeter.md`);
    expect(md).toContain(`**${pages} pages, ${rec.pages_checked} page views (390 px light, 1440 px dark), ${rec.serious_or_critical} serious or critical and ${rec.moderate_or_minor} moderate or`);
    expect(md).toContain(`${rec.pages_checked} page views, ${rec.serious_or_critical + rec.moderate_or_minor} violations`);
    expect(read("scripts/a11y-axe-fetch.sh")).toContain(`AXE_VERSION="${rec.axe}"`);
  });
});
