// /pilot-scope (P25-034): the pilot's Annex A drafted in the browser. Nothing leaves the page (no request at all), no
// figure is filled in for the company, every answer is the company's own, and what it types is written as text.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { PILOT_SCOPE_CSP, PILOT_SCOPE_PAGE } from "../src/servers/dashboard.js";
import { ANNEX_FIELDS, annexMarkdown, type AnnexAnswers } from "../src/redesign/pilotScope.js";

const answers = (o: Partial<AnnexAnswers> = {}): AnnexAnswers => ({ company: "Acme B.V.", flows: ["supplier-invoices"], rails: ["airwallex-sandbox"], perPayment: "250", monthly: "5000", currency: "EUR", approvers: "CFO; Head of Finance", weeks: "6", start: "2027-01-11", success: ["no-wrong-payment", "approval-time"], exit: "Either party, in writing", ...o });

describe("/pilot-scope", () => {
  it("is served under a policy with no connect-src: the page can send nothing anywhere", () => {
    expect(PILOT_SCOPE_CSP).toMatch(/connect-src 'none'/);
    expect(PILOT_SCOPE_CSP).toContain("require-trusted-types-for 'script'");
    expect(PILOT_SCOPE_CSP).toMatch(/form-action 'none'/);
    expect(PILOT_SCOPE_PAGE).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket/);
  });

  it("asks every field of Annex A and fills none in", () => {
    for (const f of ANNEX_FIELDS) expect(PILOT_SCOPE_PAGE).toContain(`name="${f}"`);
    expect(PILOT_SCOPE_PAGE).not.toMatch(/<input[^>]*name="(perPayment|monthly|weeks|approvers|company)"[^>]*value="[^"]+"/);
  });

  it("writes the annex from the answers, test money only, every amount as typed", () => {
    const md = annexMarkdown(answers());
    expect(md).toContain("# Annex A");
    expect(md).toContain("Acme B.V.");
    expect(md).toContain("EUR 250.00");
    expect(md).toContain("EUR 5,000.00");
    expect(md).toContain("6 weeks");
    expect(md).toMatch(/test money only/i);
    expect(md).toContain("CFO; Head of Finance");
  });

  it("refuse: a blank or unreadable answer stays a blank to fill in together, never a number made up", () => {
    const md = annexMarkdown(answers({ perPayment: "", monthly: "lots", weeks: "0", approvers: "" }));
    expect(md).not.toMatch(/EUR \d/);
    expect(md.match(/\[to agree\]/g)!.length).toBeGreaterThanOrEqual(4);
  });

  it("refuse: a monthly cap under the per-payment limit is named, not silently fixed", () => {
    expect(annexMarkdown(answers({ perPayment: "500", monthly: "100" }))).toMatch(/monthly cap is lower than one payment/i);
  });

  it("escapes Markdown in what the company types", () => {
    const md = annexMarkdown(answers({ company: "[click](javascript:alert(1)) <img>" }));
    expect(md).not.toContain("](javascript:");
    expect(md).not.toContain("<img>");
  });

  it("the page's own copy of the annex writer gives the same text as the module's", () => {
    const js = /<script>([\s\S]*?)<\/script\s*>/i.exec(PILOT_SCOPE_PAGE)![1]!;
    const ctx: Record<string, unknown> = { window: {}, document: { querySelector: () => null, addEventListener: () => undefined } };
    runInNewContext(js, ctx);
    const fromPage = (ctx.window as { purserAnnex?: (a: AnnexAnswers) => string }).purserAnnex!;
    expect(fromPage(answers())).toBe(annexMarkdown(answers()));
    expect(fromPage(answers({ perPayment: "", monthly: "x" }))).toBe(annexMarkdown(answers({ perPayment: "", monthly: "x" })));
  });
});
