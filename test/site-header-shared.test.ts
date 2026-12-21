// The site's header, shared with Purser Cloud (12 Nov, owner: "/try still shows its own logo and has no menu"). The
// site's own output must not move by a byte: test/fixtures/site-header-1112.json was taken from origin/main's functions
// before the refactor. The cloud pages (/try and the console) draw the same brand and menu, with absolute links to the
// site except Try (/try) and Purser Cloud (/), under their unchanged nonce policy.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CSS, header, page } from "../src/redesign/ui.js";
import { MORE_CSS, moreHtml, moreLinks } from "../src/ui/more.js";
import { NAV_CSS, navHtml } from "../src/ui/nav.js";
import { MOTION_CSS, SITE_MOTION_CSS } from "../src/ui/motion.js";
import { SITE_HEADER_LINKS, SITE_ORIGIN, siteHeader } from "../cloud/src/siteHeader.js";
import { tryPage } from "../cloud/src/tryPage.js";
import { consoleCsp, consolePage } from "../cloud/src/console.js";

const snap = JSON.parse(readFileSync(new URL("./fixtures/site-header-1112.json", import.meta.url), "utf8")) as {
  header: Record<string, string>; more: Record<string, string>; nav: Record<string, string>; cssSha256: string; navCssSha256: string; moreCssSha256: string; pageSha256: string;
};
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]!);
/** The header's markup with every href and src blanked: the structure, classes and words, nothing else. */
const shape = (html: string) => html.replace(/href="[^"]*"/g, 'href=""').replace(/src="[^"]*"/g, 'src=""');

describe("the site's header, byte for byte as before", () => {
  it("header(key) for every page key, moreHtml, navHtml and their CSS are unchanged", () => {
    for (const [k, html] of Object.entries(snap.header)) expect(header(k === "null" ? null : (k as never))).toBe(html);
    for (const [k, html] of Object.entries(snap.more)) expect(moreHtml(k === "null" ? null : k)).toBe(html);
    for (const [k, html] of Object.entries(snap.nav)) expect(navHtml(k === "null" ? null : (k as never))).toBe(html);
    expect(sha(CSS)).toBe(snap.cssSha256);
    expect(sha(NAV_CSS)).toBe(snap.navCssSha256);
    expect(sha(MORE_CSS)).toBe(snap.moreCssSha256);
    // 21 Dec 2026, later (the tap-target check): pageSha256 renewed: the footer's links are 44 px tall up to 430 px wide.
    // 21 Dec 2026 (the owner: "a footer full with everything"): pageSha256 renewed: the footer carries the site's
    // navigation in columns (src/ui/footerNav.ts, its style after CSS), the legal regions and the year's slot; CSS, the
    // header, More and nav are byte for byte as before.
    // 13 Dec 2026, later (the design pass: green only for money gained, amber only for built-not-live, mono micro-labels):
    // pageSha256 renewed; the header, More, nav and their CSS are byte for byte as before.
    // 13 Dec 2026 (the owner: "no green anywhere"): cssSha256 and pageSha256 renewed: the tokens --ok and --metal (and their
    // soft tints) are Purser's blues in both themes (src/ui/premium.ts); the header, More and nav are byte for byte as before.
    // 12 Dec 2026 (GEO, "AI-proof everywhere"): pageSha256 renewed: the page's JSON-LD names what it is about (Purser,
    // the software) and who publishes it; the header, More, nav and their CSS are byte for byte as before.
    // 11 Dec 2026, later (X-PLAN-042, and its security review: an allow-list of icon attributes): pageSha256 renewed: the page's script starts with the Trusted Types policy
    // (src/ui/trustedTypes.ts); the header, More, nav and their CSS are byte for byte as before.
    // 11 Dec 2026 (the owner): header and every hash renewed: no "Built on Airwallex" badge in the header (nor its
    // phone line), the feather drawn with a second barb, navy and light blue tokens, light type.
    // 2 Dec (site audit): header, More, nav and every hash renewed: Try left the tabs for a button of its own after the
    // menu (a.hdr-try), Security joined the tabs, and the tabs say "For companies" and "Purser Cloud" as the menu does.
    // 13 Dec 2026 (the owner: easy for AI agents to find Purser): pageSha256 renewed: the head links llms.txt and the agent
    // card (<link rel="alternate">); the header is byte for byte as before.
    // 30 Nov, the owner: cssSha256 and pageSha256 renewed: the footer's last line is "Pilot or partnership? Contact" (to
    // /business#pilot, no personal address) with the slot for the running commit, and the head carries the page's own
    // preview title and words and its JSON-LD; the header is byte for byte as before.
    // 30 Nov, later: cssSha256 and pageSha256 renewed: the skip link, once focused, is at least 44 px high (a tap target).
    // 30 Nov (site audit): header, cssSha256 and pageSha256 renewed: "Skip to content" first in the header (a.skip in
    // HEADER_CSS, out of sight until focused) and the page's <main id="main">; nothing else in the header moved.
    // 13 Dec 2026 (Max: "a finance security layer"): pageSha256 renewed: the page's last style carries the instrument's
    // tokens and the two tones (green for money's gain, amber for built-not-live, src/ui/premium.ts); CSS, the header,
    // More and nav are byte for byte as before.
    // 21 Nov, later (review): pageSha256 renewed: a page whose main never names Alta says "Alta (formerly Metal)" at the
    // first mention in its footer (src/ui/formerly.ts).
    // 21 Nov (the owner's concept): header, More, nav and every hash renewed: dark violet tokens, the brand mark in violet,
    // and "Business" (/business) a tab of its own before "Cloud", out of More.
    // 28 Nov (the owner: "replace everything with this blue"): header, More, nav and every hash renewed: violet and indigo
    // moved to the promo film's blue (hue 217), each at its own lightness; words and structure unchanged.
    // 21 Nov: cssSha256 and pageSha256 renewed (the premium pass): the shared CSS's dark surfaces, mono eyebrows, the
    // cards' lit edge and the primary button's glow; header(), HEADER_CSS, NAV_CSS and MORE_CSS are byte for byte as before.
    // 21 Nov: header, More and pageSha256 renewed: "For companies" (/business) leads the More menu and the footer.
    // 20 Nov: pageSha256 renewed: "Privacy" joined the More menu and the footer (outside audit, finding 3.4).
    // 21 Dec 2026: pageSha256 renewed: the footer's Legal column links the acceptable use policy, responsible disclosure and cookies.
    // 15 Dec 2026: pageSha256 renewed: the site's address is purseragent.com (src/ui/siteUrl.ts); with it put back, the old hash.
    // 15 Nov: pageSha256 renewed: "Agents negotiate" left the More menu (Max; /try/negotiate has a card on Home).
    // 13 Dec 2026 (the owner: Claude out of the menu): header, More and pageSha256 renewed; nothing else moved.
    // 14 Nov: pageSha256 renewed: the shared page script names Alta where it said Metal, and the More menu links /alta.
    // 12 Nov (wire-in): every page's stylesheet carries the shared motion (src/ui/motion.ts) after CSS; the rest is unchanged.
    expect(sha(page({ title: "T", description: "D", tab: "home", css: "", body: "<main></main>", source: "s" }).replace(`\n${MOTION_CSS}${SITE_MOTION_CSS}`, ""))).toBe(snap.pageSha256);
  });
});

const CLOUD = "https://purser-try.max-31b.workers.dev/";

describe("the header's skip link (30 Nov, site audit)", () => {
  it("is the first focusable element of every page, and its target is the page's main", () => {
    const html = page({ title: "T", description: "D", tab: "home", css: "", body: '<main class="x"><p>Body</p></main>', source: "s" });
    const body = html.slice(html.indexOf("<body>"));
    expect(body.indexOf('<a class="skip" href="#main">Skip to content</a>')).toBeGreaterThan(0);
    expect(body.slice(0, body.indexOf('<a class="skip"'))).not.toMatch(/<(a|button|input|select|textarea|summary)\b/);
    expect(html).toContain('<main id="main" class="x">');
    // A main with its own id keeps it.
    expect(page({ title: "T", description: "D", tab: "home", css: "", body: '<main id="own"></main>', source: "s" })).toContain('<main id="own">');
    for (const k of ["try", "cloud", null] as const) expect(siteHeader(k).startsWith('<header class="top"><a class="skip" href="#main">Skip to content</a>')).toBe(true);
    expect(CSS).toContain("a.skip:not(:focus) { width: 1px; height: 1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }");
  });
});

describe("the cloud pages carry the site's header", () => {
  it("reads the site's origin from package.json's homepage", () => {
    const home = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { homepage: string }).homepage;
    expect(SITE_ORIGIN).toBe(home);
    expect(SITE_HEADER_LINKS.base).toBe(home);
  });

  it("is the site's markup (same classes, items and words); links absolute to the site except Try and Purser Cloud", () => {
    for (const k of ["try", "cloud", null] as const) {
      const html = siteHeader(k);
      expect(shape(html)).toBe(shape(snap.header[String(k)]!));
      for (const h of hrefs(html)) {
        if (h === "#main" || h === "/try" || (h === "/" && k !== "try") || (h === CLOUD && k === "try") || h === `${CLOUD}try/negotiate`) continue;
        expect(h.startsWith(`${SITE_ORIGIN}/`), h).toBe(true);
      }
    }
    const t = siteHeader("try");
    expect(t).toContain('<a class="hdr-try" href="/try" aria-current="page">Try it</a>');
    expect(t).toContain(`<a class="brand" href="${SITE_ORIGIN}/home"`);
    expect(t).toContain(`<a href="${SITE_ORIGIN}/proof">Proof</a>`);
    // /try is served on the site's host too (kit11's TRY_ENGINE): Purser Cloud is absolute there, never "/".
    // 21 Nov: the menu's "Cloud" tab (Max: "simple and tight").
    expect(t).toContain(`<a href="${CLOUD}">Purser Cloud</a>`);
    expect(hrefs(t)).not.toContain("/");
    expect(t).toContain(`<a href="${SITE_ORIGIN}/security">Security</a>`);
    expect(t).not.toMatch(/\/(pricing|tour)"/);
    const c = siteHeader("cloud");
    expect(c).toContain('<a href="/" class="on" aria-current="page">Purser Cloud</a>');
    expect(c).not.toContain('<summary class="on">More</summary>');
    expect(c).not.toContain('class="on" aria-current="page">Try');
    expect(c).toContain('<a class="hdr-try" href="/try">Try it</a>');
    // Every item of the site's menu is there, in its order.
    expect([...c.matchAll(/<a href="[^"]*"[^>]*>([^<]+)<\/a>/g)].map((m) => m[1])).toEqual([...shape(snap.header.cloud!).matchAll(/<a href="[^"]*"[^>]*>([^<]+)<\/a>/g)].map((m) => m[1]));
    expect(moreLinks().length).toBeGreaterThan(4);
  });

  // 21 Dec 2026 (the owner's design): the portal has a frame of its own (a menu on the left), so only /try has the header.
  it("/try starts with the site's header and the portal has its own frame; the nonce policy is unchanged and nothing inline runs", () => {
    const n = "bm9uY2Vub25jZQ==";
    const hands = tryPage(n, { origin: "https://x.test", rpId: "x.test" }), portal = consolePage(n, { origin: "https://x.test", rpId: "x.test", mailDomain: "x.test" });
    expect(hands.slice(hands.indexOf("<body"))).toContain(siteHeader("try"));
    expect(hands).toContain(HEADER_CSS_MARK);
    expect((hands.match(/<header class="top">/g) ?? []).length).toBe(1);
    expect(portal).not.toContain('<header class="top">');
    for (const html of [hands, portal]) {
      expect(html).not.toMatch(/\son[a-z]+="/);
      expect(html).not.toMatch(/<script(?![^>]*nonce=)/);
      expect(html).not.toMatch(/<script[^>]*\bsrc=/);
    }
    expect(consoleCsp(n)).toBe(CSP_BEFORE.replaceAll("NONCE", n));
  });
});

/** The header's own CSS (src/redesign/ui.ts HEADER_CSS) in the cloud pages: its first line. */
const HEADER_CSS_MARK = '/* Header: brand, four tabs and "More" (a <details>, no script), nothing else. */';
/** The console's policy (cloud/src/console.ts consoleCsp) as it was before the header came (12 Nov), with NONCE for the nonce. */
// 14 Nov: images from the site's origin too, for the "Built on Airwallex" badge's logo (src/ui/builtOn.ts), served by the site.
// 19 Nov: the installed app's manifest and service worker (cloud/src/pwa.ts), from this origin only.
const CSP_BEFORE = "default-src 'none'; script-src 'nonce-NONCE' 'self'; style-src 'nonce-NONCE'; img-src 'self' data: blob: https://purseragent.com; font-src 'self'; connect-src 'self'; frame-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types default";
