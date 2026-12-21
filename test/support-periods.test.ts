// The CRA security support period of each product (Art. 13(8); 21 Dec 2026): declared in docs/security/support-periods.md,
// shown on /security, and reachable from SECURITY.md, the Policy that /.well-known/security.txt names. Breaks if the page
// stops showing a product's period, the page and the doc say different things, a period below five years is declared,
// or SECURITY.md stops pointing to it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { securityPage } from "../src/redesign/security.js";
import { checkedSupportPeriods, SUPPORT_PERIODS, SUPPORT_PERIODS_DOC, SUPPORT_YEARS } from "../src/redesign/supportPeriods.js";
import { SECURITY_TXT } from "../src/lib/securityTxt.js";

// &amp; last, so an escaped "&amp;quot;" reads back as "&quot;", not as a quote.
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("security support periods", () => {
  it("names the four products, each pre-release with no period yet and five years at first release", () => {
    expect(SUPPORT_PERIODS.map((p) => p.product.split(" (")[0])).toEqual(["Purser OS", "Purser Key firmware", "npm packages", "Purser Cloud"]);
    expect(SUPPORT_YEARS).toBeGreaterThanOrEqual(5);
    for (const p of SUPPORT_PERIODS) {
      expect(p.period).toMatch(/^pre-release, no support period yet; at first release/);
      expect(p.period).toMatch(/\b5 years\b/);
    }
  });

  it("the /security page shows each product's period, in the doc's words", () => {
    const page = securityPage();
    expect(page).toContain('id="s-support"');
    const words = text(page);
    expect(words).toContain("Security support periods");
    for (const p of checkedSupportPeriods()) {
      expect(words).toContain(p.product);
      expect(words).toContain(p.period);
    }
    expect(page.indexOf('id="not-finished"')).toBeLessThan(page.indexOf('id="s-support"'));
    expect(page.indexOf('id="s-support"')).toBeLessThan(page.indexOf('id="report"'));
  });

  it("refuses to render a period the doc no longer says", () => {
    const doc = readFileSync(SUPPORT_PERIODS_DOC, "utf8");
    for (const p of SUPPORT_PERIODS) expect(doc.replace(/\s+/g, " ")).toContain(`| ${p.product} | ${p.status} | ${p.period} |`);
  });

  it("SECURITY.md, the policy security.txt names, points to the support periods", () => {
    expect(SECURITY_TXT).toMatch(/^Policy: .*SECURITY\.md$/m);
    const md = readFileSync("SECURITY.md", "utf8");
    expect(md).toMatch(/## Security support periods/);
    expect(md).toContain("(docs/security/support-periods.md)");
  });
});
