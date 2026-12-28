// /about and /nl/over-ons (24 Dec 2026, src/redesign/about.ts): who makes Purser and why. The order the owner asked for, the
// awards and the count of attacks from their committed records, nothing claimed that is not true today, the founder's
// name here and on no other page but /press (the owner, 24 Dec 2026), and one picture drawn in code.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FOUNDER_ON_ABOUT, aboutPage } from "../src/redesign/about.js";
import { sealPaths } from "../src/redesign/aboutPicture.js";
import { AWARDS, prizeText } from "../src/redesign/awards.js";
import { redTeamRun } from "../src/redesign/redTeamRecord.js";
import { buildPages } from "../src/relay/assets.js";
import { ABOUT_CSP, ABOUT_NL_CSP, ABOUT_NL_PAGE, ABOUT_PAGE } from "../src/servers/dashboard.js";
import { SITEMAP_URLS } from "../src/lib/siteIndex.js";
import { SITE_URL } from "../src/ui/siteUrl.js";

const main = (h: string) => h.slice(h.indexOf("<main"), h.indexOf("</main>"));
const text = (h: string) => main(h).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const ld = (h: string) => [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((m) => [JSON.parse(m[1]!) as Record<string, unknown>].flat());
const PAGES = [["/about", ABOUT_PAGE, ABOUT_CSP], ["/nl/over-ons", ABOUT_NL_PAGE, ABOUT_NL_CSP]] as const;

describe.each(PAGES)("%s", (path, html, csp) => {
  const nl = path.startsWith("/nl"), t = text(html), body = main(html);
  it("tells it in this order: the reason, how it is built, what it won, what is true today, what comes next, the two buttons", () => {
    const heads = [...body.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => m[1]!.split(/<[^>]+>/).join(""));
    expect(heads).toEqual(nl
      ? ["Waarom Purser bestaat", "Hoe het is gebouwd", `${AWARDS.awards.length} prijzen op één hackathon`, "Wat vandaag waar is", "Wat nu komt", "Zie het werken."]
      : ["Why Purser exists", "How it is built", `${AWARDS.awards.length} awards at one hackathon`, "What is true today", "What comes next", "See it work."]);
    expect([...body.matchAll(/<h1/g)]).toHaveLength(1);
    const acts = body.slice(body.lastIndexOf('<div class="acts">'));
    expect([...acts.matchAll(/<a class="btn[^"]*" href="([^"]+)"/g)].map((m) => m[1])).toEqual(["/try/full", "/business#pilot"]);
  });

  it("reads its figures from the records: the awards, the prize, the attacks", () => {
    const rt = redTeamRun();
    for (const a of AWARDS.awards) expect(t).toContain(a);
    expect(t).toContain(nl ? `$ ${AWARDS.prize_usd.toLocaleString("nl-NL")}` : prizeText());
    expect(t).toContain(String(AWARDS.winning_teams));
    expect(t).toContain(nl ? `zelf ${rt.run} bekende aanvallen, in onze eigen testwereld` : `We tried ${rt.run} known attacks ourselves, in our own test world, on ${rt.day}`);
    expect(body).toContain(`data-rec="${rt.file}"`);
    expect(html).toContain(AWARDS.source.url);
  });

  it("says what is not there yet, and claims no customer, partner, certificate or encryption", () => {
    for (const w of nl ? ["enige oprichter, in Nederland", "Nog geen klanten", "Geen echt geld", "Nog geen audit van buiten", "We kenden ze al vóór de test", "Nog geen bedrijf heeft een pilot gedaan"] : ["one founder, in the Netherlands", "No customers yet", "No real money", "No outside audit yet", "We knew them before the run", "No company has done a pilot yet"]) expect(t).toContain(w);
    expect(t).not.toMatch(/\bpartners?\b|certified|gecertificeerd|encrypt|versleutel|quantum|KvK|\bB\.?V\.?\b/i);
    expect(t).not.toMatch(/pilots with companies|pilots met bedrijven/i); // reads as companies that already run one
  });

  it("promises an outside test before real money, and the list it links has that test as an open item", () => {
    expect(t).toContain(nl ? "Een test door een bedrijf van buiten Vóór echt geld, niet erna." : "A test by an outside firm Before real money, not after.");
    expect(body).toContain("/blob/main/docs/go-live.md");
    expect(readFileSync("docs/go-live.md", "utf8")).toMatch(/^\| A security test by an outside firm \| Open \|/m); // done one day: change the page with it
  });

  it("names the founder once, in the row about what is true today, with one line that says no more than the page did", () => {
    expect(FOUNDER_ON_ABOUT?.name).toBe("Max Geurtsen");
    expect(html.match(/Geurtsen/gi)).toHaveLength(1); // the whole page: the head, the structured data and the footer too
    expect(t.match(/Max Geurtsen/g)).toHaveLength(1);
    expect(body).toContain(`<div class="row"><span class="t"><b>Max Geurtsen</b><span>${nl ? "Bouwt Purser als enige oprichter, in Nederland." : "Builds Purser as its one founder, in the Netherlands."}</span></span></div>`);
    expect(t).not.toMatch(/student|school|universit|hogeschool/i);
  });

  it("without a name says one founder, in the Netherlands, as before", () => {
    const none = text(aboutPage(nl ? "nl" : "en", null));
    expect(none).toContain(nl ? "Eén oprichter, in Nederland" : "One founder, in the Netherlands");
    expect(none).not.toMatch(/Geurtsen/i);
  });

  it("is one AboutPage about one Organization, in the sitemap, under its own CSP, with no script and no inline style", () => {
    const nodes = ld(html), about = nodes.filter((n) => n["@type"] === "AboutPage");
    expect(about).toHaveLength(1);
    expect(about[0]).toMatchObject({ "@id": `${SITE_URL}${path}#webpage`, inLanguage: nl ? "nl" : "en", mainEntity: { "@id": `${SITE_URL}/#organization` } });
    expect(nodes.filter((n) => n["@type"] === "Organization")).toHaveLength(1);
    expect(nodes.some((n) => n["@type"] === "WebPage")).toBe(false);
    expect(SITEMAP_URLS).toContain(`${SITE_URL}${path}`);
    expect(csp).toContain("default-src 'none'");
    expect(body).not.toMatch(/\sstyle="|<script|<img/);
  });

  it("draws its picture in code, once for a wide screen and once for a phone, each said in words", () => {
    const pics = [...body.matchAll(/<svg class="[wn]"[^>]*role="img" aria-label="([^"]+)"/g)];
    expect(pics).toHaveLength(2);
    expect(pics[0]![1]).toMatch(nl ? /Een tekening.*Face ID/ : /A drawing.*Face ID/);
    expect(body.match(/<g id="ab-seal">/g)).toHaveLength(1);
  });
});

describe("the founder's name", () => {
  it("stands on the two About pages and on /press, which had it before, and nowhere else on the site or in llms.txt", () => {
    const found: string[] = [];
    const walk = (at: string, v: unknown): void => {
      if (typeof v === "string") { if (/Geurtsen/i.test(v)) found.push(at); } else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(`${at} ${k}`, x);
    };
    walk("", buildPages()); // every page the site serves, and each public page as Markdown
    expect(found.map((x) => x.trim()).sort()).toEqual(["about", "aboutNl", "markdown /about", "markdown /nl/over-ons", "markdown /press", "press"]);
    expect(readFileSync("llms.txt", "utf8")).not.toMatch(/Geurtsen/i);
  }, 60_000); // builds every page once
});

describe("the seal in the picture", () => {
  it("is drawn from the example payment's fingerprint: the same digits draw the same lines, others draw other lines", () => {
    const a = "ab".repeat(32);
    expect(sealPaths(a)).toEqual(sealPaths(a));
    expect(sealPaths(a)).not.toEqual(sealPaths(`ac${"ab".repeat(31)}`));
    expect(sealPaths()).toHaveLength(3);
    expect(() => sealPaths("no hash")).toThrow();
  });
});
