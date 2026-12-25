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
import { readSeries } from "../src/evals/series.js";
import { BUILT_BY, PRESS_COPY, PRESS_PICTURES } from "../src/redesign/press.js";
import { NL_PRESS_CSP, NL_PRESS_PAGE } from "../src/servers/dashboard.js";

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

// 24 Dec 2026: a journalist can write from the page alone, in English and in Dutch.
describe("/press and /nl/pers, for a journalist", () => {
  const PAGES = [["en", PRESS_PAGE], ["nl", NL_PRESS_PAGE]] as const, series = readSeries(new URL("..", import.meta.url).pathname).totals;
  const main = (h: string) => text(/<main[\s\S]*<\/main>/.exec(h)![0]).replace(/\s+/g, " ");
  it("refuses sentences that are not true", () => {
    // (The quotes' footers hold the job title of the person at Airwallex who wrote them, "Product Partnerships".)
    for (const [lang, h] of PAGES) for (const bad of [/\bour (customers|clients)\b|onze klanten/i, /licen[cs]ed (by|bank)|vergunning van|onder toezicht/i, /\bpartner/i, /quantum-proof|certified|gecertificeerd|endorsed/i, /trusted by|used by companies|gebruikt door bedrijven/i, /audited by|gecontroleerd door/i, /stops? (all|every) fraud|stopt alle fraude/i])
      expect({ lang, bad: bad.exec(main(h.replace(/<footer>.*?<\/footer>/g, "")))?.[0] }).toEqual({ lang, bad: undefined });
    // The founder is named on /press alone.
    expect(NL_PRESS_PAGE).not.toContain(BUILT_BY.name);
  });
  it.each(["en", "nl"] as const)("%s: a text of 50 and one of 150 words to copy, each with test money and no customers in it", (lang) => {
    const c = PRESS_COPY[lang];
    for (const [t, n] of [[c.short, 50], [c.long, 150]] as const) {
      const words = t.split(/\s+/).length;
      expect({ n, words, fits: words <= n && words >= n * 0.9 }).toEqual({ n, words, fits: true });
      expect(t).toMatch(lang === "en" ? /test money/i : /testgeld/i);
      expect(t).toMatch(lang === "en" ? /no customers yet/i : /nog geen klanten/i);
    }
    expect(main(PAGES.find(([l]) => l === lang)![1])).toContain(c.long.split("\n")[0]!);
  });
  it.each(["en", "nl"] as const)("%s: says what Purser is not and answers six hard questions", (lang) => {
    const c = PRESS_COPY[lang], t = main(PAGES.find(([l]) => l === lang)![1]);
    expect(c.not).toHaveLength(5); expect(c.hard).toHaveLength(6);
    for (const x of [...c.not, ...c.hard]) expect(t).toContain(x[0]);
    for (const w of lang === "en" ? [/Not a bank/, /no licence/, /no customers yet/, /nobody outside/i, /One person built it/] : [/Geen bank/, /geen vergunning/, /nog geen klanten/, /niemand van buiten/i, /Eén persoon heeft/]) expect(t).toMatch(w);
  });
  it("tells the 199 from the record, with the comparison, and links to it", () => {
    for (const [lang, h] of PAGES) {
      const f = (n: number) => n.toLocaleString(lang === "en" ? "en-US" : "nl-NL"), t = main(h);
      for (const n of [series.cases, series.wrong, series.wrong_no_rules]) expect({ lang, has: t.includes(f(n)) }).toEqual({ lang, has: true });
      expect(h).toContain('href="/fraud-test"');
    }
  });
  it("shows four pictures that are in the repository, with the month they were taken", () => {
    expect(PRESS_PICTURES).toHaveLength(4);
    for (const p of PRESS_PICTURES) { expect(readFileSync(new URL(`../${p.file}`, import.meta.url)).length).toBeGreaterThan(10_000); for (const [, h] of PAGES) { expect(h).toContain(p.file); expect(h).toContain(`/assets/${p.thumb}`); } }
    expect(main(PRESS_PAGE)).toMatch(/say “test money”\. The first three are from November 2026.*The fourth is \/bank-check, December 2026/); expect(main(NL_PRESS_PAGE)).toMatch(/‘test money’\. De eerste drie zijn van november 2026.*De vierde is van december 2026/);
  });
  it("the picture of a refusal is /bank-check's: refused before anything was paid, small enough to open on a phone", () => {
    const p = PRESS_PICTURES.find((x) => x.en.includes("refused"))!;
    // Not a step of /try after the payment: that screen says "paid" beside "refused".
    expect(p.file).toBe("docs/assets/press/refused-1440.webp");
    const bytes = readFileSync(new URL(`../${p.file}`, import.meta.url));
    expect(bytes.subarray(8, 12).toString("latin1")).toBe("WEBP"); expect(bytes.length).toBeLessThan(150_000);
  });
  it("/nl/pers is Dutch, has its own CSP and is in the sitemap; each names the other", () => {
    expect(NL_PRESS_PAGE).toContain('<html lang="nl"'); expect(NL_PRESS_PAGE).not.toMatch(/(href|src)="(?!https?:|#|\/|data:|mailto:)/); expect(NL_PRESS_CSP).toContain("default-src 'none'"); expect(SITEMAP_URLS).toContain(`${SITE_URL}/nl/pers`);
    expect(PRESS_PAGE).toMatch(/href="\/nl\/pers"[^>]*hreflang="nl"/); expect(NL_PRESS_PAGE).toMatch(/href="\/press"[^>]*hreflang="en"/);
  });
});
