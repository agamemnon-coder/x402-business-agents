// The site's header, shared with Purser Cloud (12 Nov, owner: "/try still shows its own logo and has no menu"). The
// site's own output must not move by a byte: test/fixtures/site-header-1221.json (taken on 21 Dec 2026, the owner's second
// design; before it site-header-1112.json, whose history is in git). The cloud pages (/try and the console) draw the same brand and menu, with absolute links to the
// site except Try (/try) and Purser Cloud (/), under their unchanged nonce policy.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CSS, header, page } from "../src/redesign/ui.js";
import { LOGIN_URL, MENU_CSS, menuHtml, moreLinks } from "../src/ui/more.js";
import { NAV_CSS, navHtml } from "../src/ui/nav.js";
import { MOTION_CSS } from "../src/ui/motion.js";
import { SITE_HEADER_LINKS, SITE_ORIGIN, siteHeader } from "../cloud/src/siteHeader.js";
import { tryPage } from "../cloud/src/tryPage.js";
import { consoleCsp, consolePage } from "../cloud/src/console.js";

const snap = JSON.parse(readFileSync(new URL("./fixtures/site-header-1221.json", import.meta.url), "utf8")) as {
  header: Record<string, string>; menu: Record<string, string>; nav: Record<string, string>; cssSha256: string; navCssSha256: string; menuCssSha256: string; pageSha256: string;
};
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]!);
/** The header's markup with every href and src blanked: the structure, classes and words, nothing else. */
const shape = (html: string) => html.replace(/href="[^"]*"/g, 'href=""').replace(/src="[^"]*"/g, 'src=""');

describe("the site's header, byte for byte as before", () => {
  it("header(key) for every page key, menuHtml, navHtml and their CSS are unchanged", () => {
    for (const [k, html] of Object.entries(snap.header)) expect(header(k === "null" ? null : (k as never))).toBe(html);
    for (const [k, html] of Object.entries(snap.menu)) expect(menuHtml(k === "null" ? null : k)).toBe(html);
    for (const [k, html] of Object.entries(snap.nav)) expect(navHtml(k === "null" ? null : (k as never))).toBe(html);
    expect(sha(CSS)).toBe(snap.cssSha256);
    expect(sha(NAV_CSS)).toBe(snap.navCssSha256);
    expect(sha(MENU_CSS)).toBe(snap.menuCssSha256);
    // 21 Dec 2026 (the owner's second design): every hash taken afresh, on the new header, menu, tokens and footer. A change
    // of any of them renews the fixture with its reason here; the reasons of November and December are in git.
    // 22 Dec 2026, the rail scenes: the stylesheet and the page anew, the accent and the focus ring alone: green in place of the old blue.
    // 22 Dec 2026: the stylesheet and the page anew: a darker --ok on white (AA) and the later edits of this same redesign; the footer of /business is the site's one footer, and the testnet note has its rule. Later that day the page again: the link preview's alt text says the new headline.
    // 22 Dec 2026, in the evening: the stylesheet and the page anew: one set of easings and lengths for all movement, and only transforms move.
    // 24 Dec 2026: header, menu, nav, stylesheet comment and page anew for the one button alone: "Try the demo", to /try/full.
    // 24 Dec 2026 (the outside check): the stylesheet and the page anew: a button's edge in forced colours, and the structured data's words on the post-quantum signature.
    // 24 Dec 2026 (for everyone): the stylesheet and the page anew: a heading breaks a word that is wider than the screen (320 px with wide letters).
    // 24 Dec 2026: the page anew: the footer's Product column names the questions (/faq), that one link alone.
    // 25 Dec 2026: the page anew: the footer names the bank's check, the fraud test, the answers, about and the Dutch pages.
    // 25 Dec 2026 (WCAG 1.4.4): the stylesheet and the page anew: the header wraps when its words are drawn twice as large, that alone.
    // 26 Dec 2026: the page anew: the footer names "Try to rob Purser" (/rob), and /verify has a sheet of its own, outside the open look's rules. The header, the menu and the stylesheet stand.
    // 27 Dec 2026: the page anew: the footer says "software, not a bank", has "Your data" on every page and names the privacy statement, how Purser uses AI and the disclaimer; the structured data no longer says banking. The header and the menu stand.
    // 23 Dec 2026: the page anew: the tour's "Try it" leads to the full demo, that one address alone.
    expect(sha(page({ title: "T", description: "D", tab: "home", css: "", body: "<main></main>", source: "s" }).replace(MOTION_CSS, ""))).toBe(snap.pageSha256);
    // 22 Dec 2026 (Firefox in CI): the menu's scrolling box carries tabindex="-1", so Tab from the open menu lands on Home,
    // not on the box; the menu and the page anew for that attribute alone.
    // 24 Dec 2026: one door to Purser Cloud. The menu's "Purser Cloud" (the demo deployment's address) is gone, Log in stays: the
    // header, the menu and the nav anew without that one link, and the page with the footer's links to the answers and the Dutch page.
  });

  it("the phone menu's scrolling box is out of the Tab order, its links in it, on every page and in Dutch", () => {
    for (const k of [null, "home", "business", "security", "login"]) {
      const html = menuHtml(k);
      expect(html).toMatch(/^<details class="pmore"><summary>[^<]+<\/summary><div class="pmenu" tabindex="-1"><a href="[^"]*"[^>]*>Home<\/a>/);
      expect([...html.matchAll(/tabindex/g)]).toHaveLength(1);
    }
    expect(menuHtml(null, undefined, "nl")).toContain('<div class="pmenu" tabindex="-1">');
    expect(header("home")).toContain('<div class="pmenu" tabindex="-1">');
  });
});


describe("the header's skip link (30 Nov, site audit)", () => {
  it("is the first focusable element of every page, and its target is the page's main", () => {
    const html = page({ title: "T", description: "D", tab: "home", css: "", body: '<main class="x"><p>Body</p></main>', source: "s" });
    const body = html.slice(html.indexOf("<body>"));
    expect(body.indexOf('<a class="skip" href="#main">Skip to content</a>')).toBeGreaterThan(0);
    expect(body.slice(0, body.indexOf('<a class="skip"'))).not.toMatch(/<(a|button|input|select|textarea|summary)\b/);
    expect(html).toContain('<main id="main" class="x">');
    // A main with its own id keeps it.
    expect(page({ title: "T", description: "D", tab: "home", css: "", body: '<main id="own"></main>', source: "s" })).toContain('<main id="own">');
    for (const k of ["try", null] as const) expect(siteHeader(k).startsWith('<header class="top"><a class="skip" href="#main">Skip to content</a>')).toBe(true);
    expect(CSS).toContain("a.skip:not(:focus) { width: 1px; height: 1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }");
  });
});

describe("the header on a Dutch page", () => {
  it("says the same links in Dutch, and an English page is what it was", () => {
    const en = header(null, SITE_HEADER_LINKS), nl = header(null, SITE_HEADER_LINKS, "nl"), hrefs = (h: string) => [...h.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(header(null, SITE_HEADER_LINKS, "en")).toBe(en); expect(hrefs(nl)).toEqual(hrefs(en));
    for (const w of ["Voor bedrijven", "Beveiliging", "Documentatie", "Inloggen", "Probeer de demo", "Naar de inhoud"]) expect(nl).toContain(`>${w}</a>`);
    for (const w of ["For companies", "Security", "Docs", "Proof", "Log in", "Try the demo", "Skip to content", "Books"]) expect(nl).not.toContain(`>${w}</a>`);
  });
});

describe("the cloud pages carry the site's header", () => {
  it("reads the site's origin from package.json's homepage", () => {
    const home = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { homepage: string }).homepage;
    expect(SITE_ORIGIN).toBe(home);
    expect(SITE_HEADER_LINKS.base).toBe(home);
  });

  it("is the site's markup (same classes, items and words); links absolute to the site except the log-in", () => {
    for (const k of ["try", null] as const) {
      const html = siteHeader(k);
      expect(shape(html)).toBe(shape(snap.header[String(k)]!));
      for (const h of hrefs(html)) {
        if (h === "#main" || h === LOGIN_URL) continue;
        expect(h.startsWith(`${SITE_ORIGIN}/`), h).toBe(true);
      }
    }
    const t = siteHeader("try");
    expect(t).toContain(`<a class="hdr-pilot" href="${SITE_ORIGIN}/try/full">Try the demo</a>`);
    expect(t).toContain(`<a class="login" href="${LOGIN_URL}">Log in</a>`);
    expect(t).toContain(`<a class="brand" href="${SITE_ORIGIN}/home"`);
    expect(t).toContain(`<a href="${SITE_ORIGIN}/proof">Proof</a>`);
    // 24 Dec 2026: Purser Cloud has one door, Log in: the menu no longer names its demo deployment beside it.
    expect(t).not.toContain("workers.dev"); expect(t).not.toContain(">Purser Cloud<");
    expect(hrefs(t)).not.toContain("/");
    expect(t).toContain(`<a href="${SITE_ORIGIN}/security">Security</a>`);
    expect(t).not.toMatch(/\/(pricing|tour)"/);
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
const HEADER_CSS_MARK = '/* Header: the brand, three pages, Log in, Try the demo; on a phone the brand and a menu that holds the rest. */';
/** The console's policy (cloud/src/console.ts consoleCsp) as it was before the header came (12 Nov), with NONCE for the nonce. */
// 14 Nov: images from the site's origin too, for the "Built on Airwallex" badge's logo (src/ui/builtOn.ts), served by the site.
// 19 Nov: the installed app's manifest and service worker (cloud/src/pwa.ts), from this origin only.
const CSP_BEFORE = "default-src 'none'; script-src 'nonce-NONCE' 'self'; style-src 'nonce-NONCE'; img-src 'self' data: blob: https://purseragent.com; font-src 'self'; connect-src 'self'; frame-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types default";
