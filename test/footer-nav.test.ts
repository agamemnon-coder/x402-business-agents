// The site's footer (21 Dec 2026, the owner: "full with everything"): one multi-column <nav> on every page the design
// system builds, each column with its heading, every link a page the site serves (asked of the Worker's router here),
// and a bottom row with "Test money only", the year, and the imprint line only once PURSER_LEGAL_ENTITY is set.
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse, type Pages } from "../worker/src/core.js";
import { FOOTER_COLUMNS, FOOTER_NAV_CSS, FOOTER_NL, FOOTER_NL_PAGES, footerNavHtml } from "../src/ui/footerNav.js";
import { footer } from "../src/redesign/ui.js";
import { isTryEngineRequest } from "../worker/src/tryEngine.js";
import { LOGIN_URL, PILOT_PATH } from "../src/ui/more.js";

const pages = buildPages() as unknown as Pages;
const get = (path: string) => pageResponse(new Request(`https://purseragent.com${path}`), pages);

describe("the footer navigation", () => {
  it("has the columns the owner asked for, each with a heading, in one labelled nav", () => {
    expect(FOOTER_COLUMNS.map((c) => c.title)).toEqual(["Product", "Proof and trust", "Built on", "Developers", "Legal", "Company"]);
    const nav = footerNavHtml();
    expect(nav).toMatch(/^<nav class="fnav" aria-label="Footer">/);
    for (const c of FOOTER_COLUMNS) expect(nav).toContain(`<h2 class="fh" id="f-${c.id}">${c.title}</h2><ul aria-labelledby="f-${c.id}">`);
    expect(nav).not.toMatch(/\sstyle="/);
  });

  it("in Dutch has the same links, or the page's own Dutch version, each label in Dutch but a name's", () => {
    const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), nl = footerNavHtml("nl"), whole = footer("x", ["y"], [], "", "z", "nl");
    expect(hrefs(nl)).toEqual(hrefs(footerNavHtml()).map((h) => FOOTER_NL_PAGES[h!] ?? h));
    const NAMES = ["Purser Cloud", "Airwallex", "Alta", "Visa", "Claude", "llms.txt", "Agent card", "MCP card", "GitHub", "security.txt", "Nederlands"];
    for (const [href, label] of FOOTER_COLUMNS.flatMap((c) => c.links)) if (!NAMES.includes(label)) expect(FOOTER_NL[href], `${href} ${label}`).toBeTruthy();
    for (const x of [">Security<", ">Legal<", ">For companies<", ">Proof and trust<", ">Press<", "All pages", "What's real?", ">What isn't finished<", ">For AI agents<"]) expect(whole, x).not.toContain(x);
    expect(whole).toContain("Alle pagina's");
  });

  it("links only to addresses the site serves (each answers 200), or to Purser Cloud and the repository", () => {
    for (const c of FOOTER_COLUMNS) {
      for (const [href] of c.links) {
        if (/^https:/.test(href)) { expect([LOGIN_URL, "https://github.com/agamemnon-coder/x402-business-agents"], href).toContain(href); continue; }
        expect(href, href).toMatch(/^\//);
        // /try/full is the engine's page, answered before the page router (test/relay-try-engine.test.ts).
        if (href === "/try/full") { expect(isTryEngineRequest("GET", href)).toBe(true); continue; }
        const res = get(href.split("#")[0]!);
        expect({ href, status: res?.status }).toEqual({ href, status: href === PILOT_PATH ? expect.toBeOneOf([200, 301]) : 200 }); // 21 Dec 2026: /pilot leads to the form on /business until its own page is live
      }
    }
  });

  it("the Dutch versions it leads to are served too", () => {
    for (const p of Object.values(FOOTER_NL_PAGES)) expect({ p, status: get(p)?.status }).toEqual({ p, status: 200 });
  });

  it("never lists /terms or /dpa itself: only the Worker adds them, once they are live", () => {
    const all = FOOTER_COLUMNS.flatMap((c) => c.links.map(([h]) => h));
    expect(all).not.toContain("/terms");
    expect(all).not.toContain("/dpa");
    expect(footerNavHtml()).toContain("<!--purser:legal:footlegal--><!--/purser:legal:footlegal-->");
  });

  it("is on the design system's pages, with the bottom row, and wraps to two columns on a phone", async () => {
    for (const html of [pages.home!, pages.privacy!, pages.security!, pages.legal!.index!.page, pages.trust!]) {
      expect(html).toContain(footerNavHtml());
      expect(html).toContain(`<p class="fbottom"><span>© <!--purser:year-->Purser</span>`);
      // 21 Dec 2026: the footer's first row says the money is test money and carries the imprint's slot.
      expect(html).toContain('<div class="frow"><span>Purser is software, not a bank. Test money only.</span><!--purser:legal:footer--><!--/purser:legal:footer-->');
      // The personal address stays on /privacy only (test/site-audit-fixes.test.ts): the footer names none.
      expect(footerNavHtml()).not.toContain("mailto:");
    }
    expect(footer("x")).toContain('<nav class="fnav" aria-label="Footer">');
    // The Worker fills the year from its clock as it answers; the built page carries the slot.
    const now = new Date("2031-06-01T00:00:00Z");
    expect(await pageResponse(new Request("https://purseragent.com/legal"), pages, { now })!.text()).toContain("<span>© 2031 Purser</span>");
    expect(await get("/legal")!.text()).toContain("<span>© <!--purser:year-->Purser</span>");
    expect(FOOTER_NAV_CSS).toContain("footer.foot .fnav { grid-template-columns: repeat(2, minmax(0, 1fr))");
    // Colours from the page's tokens only, so light and dark both hold.
    expect(FOOTER_NAV_CSS).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
