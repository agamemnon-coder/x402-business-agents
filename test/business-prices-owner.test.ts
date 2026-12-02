// /business (site audit, 2 Dec): the prices /one-pager shows are on /business too, read from src/config/pricing.ts (€49 a
// month, from €249 a month, the fee per payout capped at 1% in code); the pilot card says the key is for a sandbox
// company (test money); and a small, honest "Who runs this" sits by the form: the maintainer, a private person in the
// Netherlands, the GitHub profile, how to reach them. Nothing claims a company, a team or customers.
import { describe, expect, it } from "vitest";
import { PRICING, euro } from "../src/config/pricing.js";
import { FEE_BPS_CAP } from "../src/airwallex/platform.js";
import { businessPage, onePagerPage, PILOT_CARD_LINE, WHO_RUNS, WHO_RUNS_HEAD } from "../src/redesign/business.js";
import { COMPANY_LEGAL } from "../src/redesign/privacy.js";

// Scripts and styles out by a case-insensitive pattern; entities decoded with &amp; last, so nothing is unescaped twice.
const text = (html: string) => html.replace(/<script\b[\s\S]*?<\/script[^>]*>/gi, " ").replace(/<style\b[\s\S]*?<\/style[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("/business: prices, the sandbox key, who runs it", () => {
  const html = businessPage(), t = text(html);

  it("shows the plans with the exact figures from src/config/pricing.ts, labelled pilot prices", () => {
    expect([euro(PRICING.starter.monthlyCents), euro(PRICING.business.fromMonthlyCents), PRICING.platformFee.capBps]).toEqual(["€49", "€249", FEE_BPS_CAP]);
    expect(html).toContain('<div class="bz-price" data-rec="src/config/pricing.ts">');
    expect(t).toContain(`${euro(PRICING.starter.monthlyCents)} a month`);
    expect(t).toContain(`from ${euro(PRICING.business.fromMonthlyCents)} a month`);
    expect(t).toContain(`capped at ${FEE_BPS_CAP / 100}% of the payout`);
    expect(t).toMatch(/Pilot prices\. Nothing is on sale yet\./);
    // The same block as the one-pager's.
    expect(text(onePagerPage())).toContain(`${euro(PRICING.starter.monthlyCents)} a month`);
  });

  it("the pilot card says it is a sandbox company's key: test money, no real payments", () => {
    expect(PILOT_CARD_LINE).toMatch(/sandbox/i);
    expect(PILOT_CARD_LINE).toMatch(/test money/i);
    expect(t).toContain(PILOT_CARD_LINE);
  });

  it("the checklists sit on a plain surface, so the sky's dots never run through their words", () => {
    const css = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
    expect(css).toMatch(/\.bz-need, \.bz-nx \{[^}]*background: color-mix\(in srgb, var\(--bg\) 90%, transparent\)/);
  });

  it("says who runs it, honestly, near the form: the maintainer, a private person in the Netherlands, GitHub, a contact", () => {
    expect(COMPANY_LEGAL).toBeNull();
    expect(WHO_RUNS_HEAD).toBe("Who runs this");
    expect(WHO_RUNS).toMatch(/maintainer, a private person in the Netherlands/);
    expect(WHO_RUNS).toMatch(/No company is registered yet/);
    const block = /<section class="bz-who"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
    expect(block).toContain('href="https://github.com/agamemnon-coder"');
    expect(block).toContain('href="privacy#contact"');
    expect(html.indexOf('class="bz-who"')).toBeGreaterThan(html.indexOf('id="pilot"'));
    expect(text(block)).not.toMatch(/\bteam\b|\bcustomers\b|\bwe have\b/i);
  });
});
