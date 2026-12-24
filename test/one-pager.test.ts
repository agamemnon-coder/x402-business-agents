import { describe, expect, it } from "vitest";
import { ONE_PAGER_PAGE, TRUST_PAGE, BOOKS_PAGE, PILOT_SCOPE_PAGE } from "../src/servers/dashboard.js";
import { SHEET_CHANGES, SHEET_DATA, SHEET_STEPS, centHtml } from "../src/redesign/onePager.js";
import { proofTiles } from "../src/redesign/home.js";
import { moneyFlowFacts } from "../src/redesign/moneyFlow.js";
import { residency } from "../src/redesign/privacy.js";

// 24 Dec 2026: /one-pager is one A4 to hand to a business owner, and /trust, /books and /pilot-scope print clean. How
// many sheets each takes was counted in a browser (one for /one-pager); what makes it so is held here.
const main = (html: string) => /<main[\s\S]*<\/main>/.exec(html)![0];
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const printCss = (html: string) => [.../@media print \{([\s\S]*?)\n\}/g[Symbol.matchAll](html)].map((m) => m[1]).join("\n");

describe("/one-pager", () => {
  const sheet = text(/<article[\s\S]*<\/article>/.exec(ONE_PAGER_PAGE)![0]);

  // 357 words filled one A4 with room for about two lines (24 Dec 2026, Chromium): add a sentence only by taking one out.
  it("stays short enough for one A4 page", () => {
    expect(sheet.split(" ").length).toBeLessThanOrEqual(365);
    expect(SHEET_CHANGES).toHaveLength(3);
    expect(SHEET_STEPS).toHaveLength(4);
  });

  it("has no small print and no grey words", () => {
    const css = /<style>([\s\S]*?)<\/style>/.exec(ONE_PAGER_PAGE)![1]!;
    const own = css.slice(css.indexOf(".op { padding"));
    expect(own).not.toMatch(/\.sheet[^{]*\{[^}]*var\(--(muted|faint)\)/);
    for (const [, px] of own.matchAll(/\.sheet[^{}]*\{[^}]*font-size: ([\d.]+)px/g)) expect(Number(px)).toBeGreaterThanOrEqual(14);
  });

  it("takes its amounts from the records, and says nothing without them", () => {
    const f = moneyFlowFacts()!;
    expect(sheet).toContain(`${f.cent!.currency} ${f.cent!.asked}`);
    expect(centHtml(null)).toBe("");
    expect(centHtml({ ...f, cent: null })).toBe("");
    for (const t of proofTiles().filter((x) => !(x.rec ?? "").includes("try-refused"))) expect(ONE_PAGER_PAGE).toContain(`data-rec="${t.rec}"`);
  });

  it("says where the data is as /privacy reads it from the configs", () => {
    const z = Object.fromEntries(residency().map((r) => [r.id, r.zone]));
    expect([z.db, z.docs, z.engine, z.ai]).toEqual(["eu", "eu", "open", "out"]);
    expect(SHEET_DATA).toMatch(/stored in the EU; the logs and older engines are not pinned to a region yet\. Claude \(Anthropic, United States\)/);
  });
});

describe("the pages a buyer prints", () => {
  it.each([["/one-pager", ONE_PAGER_PAGE], ["/trust", TRUST_PAGE], ["/books", BOOKS_PAGE], ["/pilot-scope", PILOT_SCOPE_PAGE]])("%s: on paper always light, without menu, buttons, footer or a heading left alone", (_p, html) => {
    const css = printCss(html);
    expect(css).toMatch(/header\.top, section\.end, footer\.foot, a\.skip, \.noprint, main \.btn, main button \{ display: none !important; \}/);
    expect(css).toMatch(/:root\[data-theme="dark"\] \{ --bg: #ffffff;/);
    expect(css).toMatch(/main :is\(h1, h2, h3, h4, legend, summary, \.sk-head\) \{ break-after: avoid; \}/);
  });

  it("/books leaves its screen tools off the paper and gives the chart's axis room; /pilot-scope prints the annex and the answers", () => {
    for (const id of ["flow", "close", "cent", "t0-close-check"]) expect(main(BOOKS_PAGE)).toContain(`id="${id}"`);
    expect(BOOKS_PAGE).toMatch(/\.bkp #flow, \.bkp #close, \.bkp #cent, \.bkp #t0-close-check/);
    expect(BOOKS_PAGE).toMatch(/\.bk-chart \{ max-width: 600px; padding-left: 62px;/);
    expect(PILOT_SCOPE_PAGE).toMatch(/\.ps #ps-form \{ display: none !important; \}/);
    expect(PILOT_SCOPE_PAGE).toMatch(/details::details-content \{ content-visibility: visible;/);
  });
});
