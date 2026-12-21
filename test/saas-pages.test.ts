// The product page under "More" (12 Nov): /security ("Security and trust"). Since 21 Nov (the owner: "we still have a
// lot of old things on the new page") only what is current: the architecture with its controls, "What we did, with
// evidence", the limits of this build and the CI checks; the layers diagram, its charts, the eleven control cards and
// the red team's October rounds are gone. Nothing on it is typed in by hand. It is served by the Worker and by
// `npm run judge` under a style-only policy (no script), linked from "More" and from the footer, and named in llms.txt.
// /pricing went on 13 Nov, evening (owner): it answers 302 to /home, and nothing links to it.

import { redTeamRun } from "../src/redesign/redTeamRecord.js";
import { withSeo } from "../src/redesign/seoHead.js";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHECK_PATHS } from "../src/cli/judge.js";
import { repoHref } from "../src/redesign/productPage.js";
import { HARNESS_LINE, NOT_YET_LINE, NOT_YET_SOURCES, docLine, securityLead, securityPage } from "../src/redesign/security.js";
import { evidenceItems } from "../src/redesign/securityEvidence.js";
import { buildPages } from "../src/relay/assets.js";
import { AIRWALLEX_PAGE, BOOKS_PAGE, METAL_PAGE, PROOF_PAGE, RUNS_PAGE, SECURITY_CSP, SECURITY_PAGE, VISA_PAGE } from "../src/servers/dashboard.js";
import { menuItemOf } from "../src/ui/more.js";
import { navHtml } from "../src/ui/nav.js";
import { pageResponse, type Pages } from "../worker/src/core.js";
import { HEADER_PATHS } from "./security-headers.rules.js";
import { scriptBlocks } from "./support/scriptBlocks.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
// "&amp;" last, so an escaped entity ("&amp;lt;") is decoded once, never twice.
const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** The page's <main> as a person reads it with every fold open: tags out, entities decoded, white space single. */
const mainText = (html: string) => decode((/<main[\s\S]*<\/main>/.exec(html)?.[0] ?? "").replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const REPO = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/";
/** The repository files a page links to on GitHub (without any #anchor). */
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const repoLinks = (html: string) => [...html.matchAll(new RegExp(`href="${reEscape(REPO)}([^"#]+)`, "g"))].map((m) => m[1]!);

describe("/security: security and trust, current only (21 Nov)", () => {
  const html = securityPage(), text = mainText(html);

  // 21 Nov (Max: "security page is still not upgraded"): the hero's figures, the architecture, the six categories
  // (approval with "If the approver is unavailable" folded, the CI checks folded under testing), the limits last.
  it("runs top to bottom: the hero's figures, the architecture, the six categories, the limits", () => {
    const at = (s: string) => html.indexOf(s);
    const order = ['class="sxstats"', 'id="invariants"', 'id="hybrid"', 'id="classical"', 'id="arch"', 'id="c-approval"', 'id="unavailable"', 'id="c-limits"', 'id="c-agents"', 'id="c-money"', 'id="c-testing"', 'id="cichk-h"', 'id="c-data"', 'id="s-notyet"', 'id="not-finished"'].map(at);
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("keeps none of the old blocks: no layers diagram or its charts, no control cards, no October red-team rounds", () => {
    for (const gone of ['id="layers"', 'id="hostile"', 'id="where"', 'id="s-sign"', 'id="s-redteam"', 'id="s-audit"', "zheat", "zlayers"]) expect({ gone, found: html.includes(gone) }).toEqual({ gone, found: false });
    expect(text).not.toMatch(/31 October|2 November|Red team: \d+ attacks/);
  });

  it("says under the heading the newest attack tests' figures, as the evidence items show them", () => {
    const items = evidenceItems();
    // 21 Dec 2026: the first figure is the red team's newest full run, the one count of attacks every page shows.
    const at = items.find((x) => x.id === "e-attacks")!, zt = items.find((x) => x.id === "e-zerotrust")!, rt = items.find((x) => x.id === "e-redteam")!;
    expect(securityLead()).toContain(`${at.fig.toLowerCase()} attacks were stopped before money moved`);
    expect(securityLead()).toContain(`${rt.fig.toLowerCase()} on the public API`);
    expect(at.fig).toBe(String(redTeamRun().run));
    expect(text).toContain(securityLead());
    const report = JSON.parse(read("docs/zero-trust/report.json")) as { attacks_run: number; attacks_stopped: number; attacks_where_money_moved: number };
    expect(zt.fig).toBe(report.attacks_stopped === report.attacks_run ? String(report.attacks_run) : `${report.attacks_stopped} of ${report.attacks_run}`); // 2 Dec: no "All N"
    expect(zt.note.startsWith(report.attacks_where_money_moved === 0 ? "None moved money" : `${report.attacks_where_money_moved} moved money`)).toBe(true);
  });

  it("not yet: one honest sentence, each part of it a sentence the docs say, word for word", () => {
    expect(text).toContain(NOT_YET_LINE);
    for (const l of NOT_YET_SOURCES) expect(docLine(l)).toBe(l);
    expect(html).toContain(repoHref("docs/controls.md", "#not-in-place-summary"));
  });

  it("says what is real in its own words: sandbox and testnet only, the harness simulated", () => {
    const real = html.slice(html.indexOf('<details class="real"'));
    expect(real).toContain("Sandbox and testnet only");
    expect(decode(real)).toContain(HARNESS_LINE);
  });
});

describe("the page on the site, and the one that went", () => {
  const pages = buildPages() as Pages;

  it("is built once and served as it is: the same page from the Worker's bundle and the judge server; /pricing is gone", () => {
    expect(SECURITY_PAGE).toBe(withSeo(securityPage(), "/security")); // 21 Dec 2026: with its search head (src/redesign/seoHead.ts)
    // Without /try/sign in the bundle the page is served unchanged; with it, /security's link to Try leads there.
    expect(pages.security).toBe(SECURITY_PAGE);
    const gone = pageResponse(new Request("https://x.test/pricing"), pages);
    // 21 Nov (Max): /pricing lands on /business, the 30-Day Founding Partner Pilot (since 22 Nov without an anchor).
    expect({ status: gone?.status, to: gone?.headers.get("location") }).toEqual({ status: 302, to: "/business" });
    expect((buildPages({ TRY_SIGN_ENABLED: "on" } as NodeJS.ProcessEnv) as Pages).security).toContain('href="/pilot"'); // 21 Dec 2026: the page's way on is the trial on your own invoices
    expect(CHECK_PATHS).toEqual(expect.arrayContaining(["/security"]));
    expect(CHECK_PATHS).not.toContain("/pricing");
    // 12 Nov (review): the README said "18 pages" while the list grew; it now names the list, which no count can outdate.
    // Since 13 Nov (the README upgrade) the quick start's own line says it, as a comment beside the command.
    const check = read("README.md").split("\n").find((l) => l.startsWith("npm run judge -- --check")) ?? "";
    expect(check).toContain("every page in CHECK_PATHS built from the main run's record, offline");
    expect(check).not.toMatch(/\b\d+ pages\b/);
    expect(read("src/cli/judge.ts")).toContain("for (const path of CHECK_PATHS) {");
    expect(HEADER_PATHS.filter((h) => ["/pricing", "/security"].includes(h.path))).toEqual(expect.arrayContaining([{ path: "/pricing", kind: "redirect", status: 302 }, { path: "/security", kind: "page", status: 200 }]));
  });

  // 21 Nov (Max: "security page is still not upgraded"): one script, the site's wave behind the heading. 4 Dec 2026, later
  // (owner: the hero's own background in place of the main page's): no script at all, the background CSS and inline
  // SVG, so a policy with the style's hash and nothing else (no script-src, no connect-src).
  // 11 Dec 2026 (the owner: "the shield and a different flow at the top"): one script again, the network behind the hero.
  it("carries one script, the example seal's, and is served under a policy of its own that hashes it and its style", () => {
    for (const [name, html, csp] of [["security", SECURITY_PAGE, SECURITY_CSP]] as const) {
      expect({ name, scripts: scriptBlocks(html).length }).toEqual({ name, scripts: 1 });
      expect(html.match(/<canvas\b[^>]*>/g)).toBeNull(); // 21 Dec 2026 (the owner's banknote design): no light behind the page; the one script draws the example seal
      expect({ name, styles: (html.match(/<style>/g) ?? []).length }).toEqual({ name, styles: 1 });
      expect({ name, csp }).toEqual({ name, csp: expect.stringMatching(/^default-src 'none'; script-src 'sha256-[A-Za-z0-9+/=]+'; style-src 'sha256-[A-Za-z0-9+/=]+'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types default$/) });
      expect(pages.csp[name]).toBe(csp);
      const res = pageResponse(new Request(`https://x.test/${name}`), pages)!;
      expect({ name, status: res.status, type: res.headers.get("content-type"), csp: res.headers.get("content-security-policy") }).toEqual({ name, status: 200, type: "text/html; charset=utf-8", csp });
      // No image, font or script from anywhere but the site itself.
      // (The canonical and language links name the page's own address: nothing is loaded from them.)
      expect({ name, outside: html.match(/<(?:img|script|link)(?![^>]*rel="(?:canonical|alternate)")[^>]*(?:src|href)="https?:[^"]*"/g) ?? [] }).toEqual({ name, outside: [] });
    }
    // An older bundle without the pages answers nothing for them (the Worker then serves the clean 404).
    const { security: _s, ...older } = pages;
    expect(pageResponse(new Request("https://x.test/security"), older as Pages)).toBeNull();
  });

  // 2 Dec (site audit): Security is a tab of its own, so it marks itself, not More.
  it("is marked in the menu as the page the reader is on, its own tab", () => {
    for (const [key, html] of [["security", SECURITY_PAGE]] as const) {
      const nav = /<nav class="tabs" aria-label="Main">([\s\S]*?)<\/nav>/.exec(html)![1]!;
      expect({ key, more: /<details class="pmore"><summary class="on">More<\/summary>/.test(nav), here: nav.includes(`<a href="${key}" class="on" aria-current="page">`), tabs: (nav.match(/class="on" aria-current="page"/g) ?? []).length }).toEqual({ key, more: false, here: true, tabs: 1 });
    }
    // 21 Dec 2026 (the owner: three pages in the header): no "More" menu; the other pages are in the footer's "All pages".
    const home = /<nav class="tabs" aria-label="Main">([\s\S]*?)<\/nav>/.exec(pages.home!)![1]!;
    expect(home).not.toContain("pmore");
    expect(pages.home!).toMatch(/<footer[\s\S]*All pages/);
  });

  // 12 Nov (orchestrator's preview): the marked item follows the page. A page listed under More marks More and its own
  // link there, never a tab; /runs marks Proof. One mapping in the nav code (src/ui/more.ts menuItemOf).
  // Jury, 13 Nov: /runs highlighted Proof, which read as a bug; it marks no tab now.
  it("mark the page the reader is on: a tab for the three in the header, else its line under the footer's list", () => {
    const state = (html: string) => {
      const nav = /<nav class="tabs" aria-label="Main">([\s\S]*?)<\/nav>/.exec(html)![1]!;
      return { tabs: [...nav.matchAll(/<a href="(\w+)" class="on" aria-current="page">/g)].map((m) => m[1]) };
    };
    // 21 Dec 2026 (the owner: three pages in the header): no "More" menu in the header; the footer's list marks the page.
    for (const [key, html] of [["airwallex", AIRWALLEX_PAGE], ["metal", METAL_PAGE], ["visa", VISA_PAGE], ["books", BOOKS_PAGE], ["proof", PROOF_PAGE]] as const) {
      expect({ key, ...state(html), here: html.includes(`<a href="${key === "metal" ? "alta" : key}" aria-current="page">`) }).toEqual({ key, tabs: [], here: true });
    }
    expect(state(RUNS_PAGE)).toEqual({ tabs: [] });
    expect(state(SECURITY_PAGE)).toEqual({ tabs: ["security"] });
    expect(state(pages.home!)).toEqual({ tabs: [] });
    // The older navigation (src/ui/nav.ts) maps the same way.
    for (const key of ["airwallex", "metal", "visa"] as const) { // 13 Dec 2026: /claude out of the menu
      const nav = navHtml(key);
      expect({ key, proof: /data-nav="proof" class="on"/.test(nav), more: /<summary[^>]*>More</.test(nav) }).toEqual({ key, proof: false, more: false }); // 21 Dec 2026: no "More" menu
    }
    expect(navHtml("month")).not.toMatch(/class="on"/); // 21 Dec 2026: Proof is in the footer's list, no tab to mark
    expect(menuItemOf("runs")).toBeNull();
    // The product tour and Pricing went on 13 Nov, evening (owner): neither is under More.
    expect(menuItemOf("tour")).toBeNull();
    expect(menuItemOf("pricing")).toBeNull();
    expect(menuItemOf("security")).toBe("security"); // 2 Dec: a tab of its own
    expect(menuItemOf("proof")).toBeNull(); // 21 Dec 2026: in the footer's list
    expect(menuItemOf(null)).toBeNull();
  });

  it("links only to repository files that exist", () => {
    for (const [name, html] of [["security", SECURITY_PAGE]] as const) {
      const files = repoLinks(html);
      expect({ name, some: files.length > 0 }).toEqual({ name, some: true });
      for (const f of files) expect({ name, file: f, exists: existsSync(new URL(`../${f}`, import.meta.url)) }).toEqual({ name, file: f, exists: true });
    }
  });

  it("is named in llms.txt, one line, with what it is; /pricing is not", () => {
    const lines = read("llms.txt").split("\n");
    expect(lines.filter((l) => /kit11\.max-31b\.workers\.dev\/(pricing|tour)\b/.test(l))).toEqual([]);
    expect(lines.filter((l) => / https:\/\/purseragent\.com\/security( |$)/.test(l))).toEqual(["- Security and trust: https://purseragent.com/security (each control with its proof, and what is not in place yet; sandbox and testnet only)"]);
  });
});
