// /business (site audit, 2 Dec): the pilot card says the key is for a sandbox company (test money); and a small, honest
// "Who runs this" sits by the form: the maintainer, a private person in the Netherlands, the GitHub profile, how to reach
// them. Nothing claims a company, a team or customers.
// 10 Dec (the owner: "The companies page already gives the prices: remove that and make the page tighter"): the plans
// of 2 Dec are gone from /business and /one-pager (src/config/pricing.ts stays as it is, for docs/business/); who runs
// it is one line under the form. test/business-page.test.ts holds the "no price" check on both pages in full.
import { describe, expect, it } from "vitest";
import { PRICING, euro } from "../src/config/pricing.js";
import { businessPage, onePagerPage, PILOT_CARD_LINE, WHO_RUNS, WHO_RUNS_HEAD } from "../src/redesign/business.js";
import { COMPANY_LEGAL } from "../src/redesign/privacy.js";

// Scripts and styles out by a case-insensitive pattern; entities decoded with &amp; last, so nothing is unescaped twice.
const text = (html: string) => html.replace(/<script\b[\s\S]*?<\/script[^>]*>/gi, " ").replace(/<style\b[\s\S]*?<\/style[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("/business: no prices, the sandbox key, who runs it", () => {
  const html = businessPage(), t = text(html);

  it("shows no price and no plan on /business or /one-pager: no €, no monthly figure, no fee per payout", () => {
    // The price list itself is unchanged (src/config/pricing.ts); the pages no longer show it.
    expect([euro(PRICING.starter.monthlyCents), euro(PRICING.business.fromMonthlyCents)]).toEqual(["€49", "€249"]);
    for (const [name, page] of [["/business", html], ["/one-pager", onePagerPage()]] as const) {
      const words = text(page);
      expect({ name, euro: words.includes("€"), month: /a month|per month/i.test(words), fee: /fee per payout|capped at \d+%/i.test(words), plans: /Plans after the pilot/.test(words) }).toEqual({ name, euro: false, month: false, fee: false, plans: false });
      expect(page).not.toContain('data-rec="src/config/pricing.ts"');
      expect(page).not.toMatch(/class="bz-(plans|price)\b/);
    }
  });

  it("the pilot card says it is a sandbox company's key: test money, no real payments", () => {
    expect(PILOT_CARD_LINE).toMatch(/sandbox/i);
    expect(PILOT_CARD_LINE).toMatch(/test money/i);
    expect(t).toContain(PILOT_CARD_LINE);
  });

  it("the line under the form sits on a plain surface, so the sky's dots never run through its words", () => {
    const css = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
    expect(css).toMatch(/p\.bz-who \{[^}]*background: color-mix\(in srgb, var\(--bg\) 92%, transparent\)/);
  });

  it("says who runs it, honestly, under the form: the maintainer, a private person in the Netherlands, GitHub, a contact", () => {
    expect(COMPANY_LEGAL).toBeNull();
    expect(WHO_RUNS_HEAD).toBe("Who runs this");
    expect(WHO_RUNS).toMatch(/maintainer, a private person in the Netherlands/);
    expect(WHO_RUNS).toMatch(/no company is registered yet/i);
    const block = /<p class="bz-who">[\s\S]*?<\/p>/.exec(html)?.[0] ?? "";
    expect(block).toContain('href="https://github.com/agamemnon-coder"');
    expect(text(block)).toContain(`${WHO_RUNS_HEAD}:`);
    // The contact: the form itself, and its fallback, the contact on /privacy, just above.
    expect(html).toContain('href="privacy#contact"');
    expect(html.indexOf('class="bz-who"')).toBeGreaterThan(html.indexOf('id="pilot"'));
    expect(text(block)).not.toMatch(/\bteam\b|\bcustomers\b|\bwe have\b/i);
  });
});
