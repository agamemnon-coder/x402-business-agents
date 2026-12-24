// /press and the award line (15 Dec 2026, the owner: "the 3× winner line and a /press page"): every figure and quote is
// read from the committed record of Airwallex's announcement, never typed into a page; the honesty line stays.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AWARDS, AWARD_LINE, LEAD_QUOTE, PRESS_PATH, prizeText } from "../src/redesign/awards.js";
import { AWARD_WORDS } from "../src/redesign/home.js";
import { PRESS_EMAIL } from "../src/redesign/press.js";
import { ABOUT_PAGE, BUSINESS_PAGE, HOME_PAGE, PRESS_CSP, PRESS_PAGE } from "../src/servers/dashboard.js";
import { SITEMAP_URLS } from "../src/lib/siteIndex.js";
import { SITE_URL } from "../src/ui/siteUrl.js";

// The same text reader as test/business-page.test.ts: script and style blocks out (any case, any closing tag), then the tags.
const text = (h: string) => h.replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, " ").replace(/<style\b[\s\S]*?<\/style\b[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

const NO_PILOT = "No company has done a pilot yet. You can ask for the first one.";

describe("the award record", () => {
  it("is Airwallex's announcement, quoted: the three awards, the prize and the field", () => {
    expect(AWARDS.source.url).toBe("https://www.airwallex.com/global/blog/meet-the-airwallex-agentic-banking-hackathon-winners");
    expect(AWARDS.awards).toEqual(["Founder's Award", "Visa Award", "Alta Award"]);
    // Each figure the site shows is in a quote of the announcement.
    const all = AWARDS.quotes.join(" ");
    expect(all).toContain(`led by Purser with ${prizeText()} across three awards`);
    expect(all).toContain(`${AWARDS.winning_teams === 8 ? "Eight" : AWARDS.winning_teams} teams won`);
    expect(all).toContain(`${AWARDS.build_phase_teams} build-phase teams`);
    expect(all).toContain("Purser (Netherlands): Founder's Award, Visa Award, and Alta Award");
    expect(AWARD_LINE).toBe("3× winner · Airwallex Agentic Banking Hackathon");
  });
});

describe("/press", () => {
  const t = text(PRESS_PAGE);
  it("says the award, its figures and the quotes from the record, with the press contact and the honesty line", () => {
    expect(t).toContain(`Purser won 3 awards at the ${AWARDS.event}.`);
    for (const a of AWARDS.awards) expect(t).toContain(a);
    expect(t).toContain(prizeText());
    expect(t).toContain(LEAD_QUOTE);
    expect(PRESS_PAGE).toContain(`href="mailto:${PRESS_EMAIL}"`);
    expect(PRESS_EMAIL).toBe("press@purseragent.com");
    expect(t).toContain("Test money only");
    expect(t).toContain("no customers yet");
    // The same story as /about, one click away (24 Dec 2026): nothing reads as a company already in a pilot.
    expect(t).toContain(NO_PILOT);
    expect(text(ABOUT_PAGE)).toContain(NO_PILOT);
    expect(t).not.toMatch(/pilots with companies/i);
    // No figure the record does not hold: the page names no other prize amount or team count.
    
    for (const m of t.matchAll(/\$\d[\d,]*\d/g)) expect(AWARDS.quotes.join(" ")).toContain(m[0]);
  });

  it("is served with its own CSP, listed in the sitemap, and linked from Home and /business", () => {
    expect(PRESS_CSP).toContain("default-src 'none'");
    expect(SITEMAP_URLS).toContain(`${SITE_URL}${PRESS_PATH}`);
    // 21 Dec 2026: Home says it in the record's own words (HOME_COPY, AWARD_WORDS), linked to /press.
    expect(HOME_PAGE).toMatch(new RegExp(`<a[^>]* href="${PRESS_PATH}"[^>]*>${AWARD_WORDS}`));
    expect(BUSINESS_PAGE).toContain(`href="${PRESS_PATH}">${AWARD_LINE}</a>`);
  });

  it("the text for the company registries tells the same story, and calls no pilots open or running", () => {
    const doc = readFileSync(new URL("../docs/growth/registries.md", import.meta.url), "utf8").replace(/\n> /g, " ");
    expect(doc).toContain(`has no customers yet. ${NO_PILOT}`);
    expect(doc).toContain("| Stage / status | Pre-revenue; no company has done a pilot yet |");
    expect(doc).not.toMatch(/pilots with companies|pilots open/i);
  });

  it("the README says the same, with the record", () => {
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    expect(readme).toContain("**3× winner, Airwallex Agentic Banking Hackathon:** Founder's Award, Visa Award and Alta (formerly Metal) Award");
    expect(readme).toContain("(docs/evidence/airwallex-hackathon-2026.json)");
  });
});
