// /business (site audit, 2 Dec): the pilot card says the key is for a sandbox company (test money); and a small, honest
// "Who runs this" sits by the form: the maintainer, a private person in the Netherlands, the GitHub profile, how to reach
// them. Nothing claims a company, a team or customers.
// 10 Dec (the owner: "The companies page already gives the prices: remove that and make the page tighter"): the plans
// of 2 Dec are gone from /business and /one-pager (src/config/pricing.ts stays as it is, for docs/business/); who runs
// it is one line under the form. test/business-page.test.ts holds the "no price" check on both pages in full.
import { describe, expect, it } from "vitest";
import { PRICING, euro } from "../src/config/pricing.js";
import { businessPage, onePagerPage, PILOT_CARD_LINE } from "../src/redesign/business.js";

// Scripts and styles out by a case-insensitive pattern; entities decoded with &amp; last, so nothing is unescaped twice.
const text = (html: string) => html.replace(/<script\b[\s\S]*?<\/script[^>]*>/gi, " ").replace(/<style\b[\s\S]*?<\/style[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("/business: no prices, the sandbox key, who runs it", () => {
  const html = businessPage(), t = text(html);

  it("shows no price and no plan on /business or /one-pager: no €, no monthly figure, no fee per payout", () => {
    // The price list itself is unchanged (src/config/pricing.ts); the pages no longer show it.
    expect([euro(PRICING.starter.monthlyCents), euro(PRICING.business.fromMonthlyCents)]).toEqual(["€49", "€249"]);
    for (const [name, page] of [["/business", html], ["/one-pager", onePagerPage()]] as const) {
      const words = text(page);
      expect({ name, euro: words.includes("€"), month: /a month\b(?!-)|per month/i.test(words) /* 13 Dec 2026: "a month-end review" (src/config/brand.ts WHY_COMPANY) is no price */, fee: /fee per payout|capped at \d+%/i.test(words), plans: /Plans after the pilot/.test(words) }).toEqual({ name, euro: false, month: false, fee: false, plans: false });
      expect(page).not.toContain('data-rec="src/config/pricing.ts"');
      expect(page).not.toMatch(/class="bz-(plans|price)\b/);
    }
  });

  it("the pilot card says it is a sandbox company's key: test money, no real payments", () => {
    expect(PILOT_CARD_LINE).toMatch(/sandbox/i);
    expect(PILOT_CARD_LINE).toMatch(/test money/i);
    expect(t).toContain(PILOT_CARD_LINE);
  });

  // 11 Dec 2026 (the owner): the "who runs this" line under the form is gone; the contact stays: the form itself, and
  // its fallback, the contact on /privacy, beside the form's note.
  it("keeps the contact: the form, and the contact on /privacy beside its note", () => {
    expect(html).toContain('href="privacy#contact"');
    expect(html).not.toContain('class="bz-who"');
  });
});
