// The design-partner call to action (review 9 Nov, founder: no call to action anywhere). One constant, DESIGN_PARTNER_URL;
// while it is empty nothing shows, once it is set the link shows on Home, on /try/sign's closing card and in the README.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readmeInFull } from "../scripts/readme-in-full.js";
import { DESIGN_PARTNER_LABEL, DESIGN_PARTNER_URL, designPartnerHtml } from "../src/config/brand.js";
import { homePage } from "../src/redesign/home.js";
import { trySignPage } from "../src/try/sign.js";

const README = readFileSync(new URL("../README.md", import.meta.url), "utf8");

describe("the design-partner link", () => {
  it("renders nothing without a valid address, and a link with one", () => {
    expect(designPartnerHtml("")).toBe("");
    expect(designPartnerHtml("javascript:alert(1)")).toBe("");
    expect(designPartnerHtml('https://x.example/"><script>')).toBe("");
    expect(designPartnerHtml("mailto:partners@example.com")).toBe(`<p class="partner"><a href="mailto:partners@example.com">${DESIGN_PARTNER_LABEL} →</a></p>`);
    // 30 Nov: a page of this site too (Home's link leads to the pilot's form, business#pilot).
    expect(designPartnerHtml("business#pilot")).toBe(`<p class="partner"><a href="business#pilot">${DESIGN_PARTNER_LABEL} →</a></p>`);
    expect(designPartnerHtml("//evil.example")).toBe("");
  });

  it("shows on Home and on /try/sign's closing card once set, and nowhere while empty", () => {
    const url = "https://partners.example/purser";
    expect(homePage(undefined, { trySign: true, partnerUrl: url })).toContain(`<a href="${url}">${DESIGN_PARTNER_LABEL} →</a>`);
    expect(homePage(undefined, { trySign: true, partnerUrl: "" })).not.toContain(DESIGN_PARTNER_LABEL);
    const end = (html: string) => html.slice(html.indexOf('<nav class="end"'), html.indexOf("</nav>", html.indexOf('<nav class="end"')));
    expect(end(trySignPage(url))).toContain(`<a href="${url}">${DESIGN_PARTNER_LABEL} →</a>`);
    expect(end(trySignPage(""))).not.toContain(DESIGN_PARTNER_LABEL);
  });

  // 13 Dec 2026 (the README a two-minute front page): the README's top links say "Start a pilot", to the same address;
  // the Founding Partner line is in docs/readme-in-full.md with the rest of what the README said.
  it("is in the README exactly when the constant is set", () => {
    if (DESIGN_PARTNER_URL) {
      expect(README).toContain(`<a href="${DESIGN_PARTNER_URL}"><picture>`); // the "Start a pilot" button (scripts/readme-visuals.ts)
      expect(README).toMatch(/alt="Start a pilot: /);
      expect(readmeInFull()).toContain(`**[${DESIGN_PARTNER_LABEL} →](${DESIGN_PARTNER_URL})**`);
    } else {
      expect(README).not.toContain("Start a pilot");
      expect(readmeInFull()).not.toContain(DESIGN_PARTNER_LABEL);
    }
  });
});
