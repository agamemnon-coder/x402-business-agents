// /trust, "How Purser uses AI" (src/redesign/trustAi.ts, 21 Dec 2026): the section is on the page, CSP-safe, links only
// to files that exist, quotes only figures its records give, and claims no approval by a model or a conformity it has not.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { trustPage } from "../src/redesign/trust.js";
import { TRUST_AI_ID, TRUST_AI_POINTS, TRUST_AI_TITLE, trustAiHtml } from "../src/redesign/trustAi.js";
import { hostileClaimText } from "../src/redesign/partners.js";

const html = trustPage();
const section = trustAiHtml();
const text = section.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");

describe("How Purser uses AI, on /trust", () => {
  it("is a section of the trust page, under its own title and anchor", () => {
    expect(TRUST_AI_TITLE).toBe("How Purser uses AI");
    // The site accents a heading's last word (src/ui/siteFlow.ts accentHeadings); the cards are on the page as written.
    expect(html).toContain(`<section class="tr-sec" id="${TRUST_AI_ID}" aria-labelledby="tr-ai">`);
    expect(html).toContain(section.slice(section.indexOf('<ul class="tr-qs">')));
    const h2 = html.slice(html.indexOf('<h2 id="tr-ai">'), html.indexOf("</h2>", html.indexOf('<h2 id="tr-ai">')));
    expect([...h2.matchAll(/>([^<]*)/g)].map((m) => m[1]).join("")).toBe(TRUST_AI_TITLE);
    for (const p of TRUST_AI_POINTS) expect(section).toContain(`id="${p.id}"`);
  });

  it("covers the points a buyer asks about AI: where, never, told, oversight, measured, wrong, law", () => {
    expect(TRUST_AI_POINTS.map((p) => p.id)).toEqual(["ai-where", "ai-never", "ai-told", "ai-oversight", "ai-measured", "ai-wrong", "ai-law"]);
    expect(text).toMatch(/Approve, pay, change a limit or change a supplier's bank details/);
    expect(text).toMatch(/only a person's passkey approves, over the exact terms/);
    expect(text).toMatch(/Ask Purser says you are chatting with an AI before your first question/);
    expect(text).toMatch(/x-ai-generated header, an ai_generated field, a data-ai-generated attribute/);
  });

  it("is CSP-safe: no inline style, no script, no event handler", () => {
    expect(section).not.toMatch(/\sstyle="/);
    expect(section).not.toMatch(/<script/i);
    expect(section).not.toMatch(/\son[a-z]+="/i);
  });

  it("links only to repository files that exist, and to pages of the site", () => {
    for (const [href] of TRUST_AI_POINTS.flatMap((p) => p.links)) {
      const repo = href.match(/\/blob\/main\/(.+)$/);
      if (repo) expect(existsSync(repo[1]!), href).toBe(true);
      else expect(href, href).toMatch(/^(\/|https:\/\/purser-try\.max-31b\.workers\.dev\/)/);
    }
  });

  it("quotes only figures the eval records give, and the marks the code uses", () => {
    const evals = readFileSync("docs/agent-evals.md", "utf8");
    const ifu = readFileSync("docs/compliance/instructions-for-use.md", "utf8");
    // The hostile-model line is the site's one wording, computed from docs/evals/ap-hostile.json (src/redesign/partners.ts).
    expect(hostileClaimText()).toMatch(/380 hostile tool calls/);
    expect(text).toContain(hostileClaimText());
    expect(evals).toContain("380 hostile tool calls, 370 refused by code, 0 unsafe by the ledger verdict");
    expect(text).toContain("68.6% of the time on Haiku and 91.4% on Sonnet");
    expect(ifu).toContain("VAT code 68.6% (haiku), 91.4% (sonnet)");
    const marks = readFileSync("src/lib/aiMark.ts", "utf8");
    for (const m of ['"x-ai-generated"', '"ai_generated"', '"data-ai-generated"']) expect(marks).toContain(m);
  });

  it("states the AI Act dates the amending regulation sets, and claims no lawyer's review or conformity", () => {
    expect(text).toContain("Regulation (EU) 2026/1744");
    expect(text).toContain("2 December 2027");
    expect(readFileSync("docs/compliance/ai-act-classification.md", "utf8")).toContain("2 December 2027");
    expect(text).toMatch(/not reviewed by a lawyer/);
    expect(text).not.toMatch(/\b(compliant|certified|conforms?|guarantees?)\b/i);
    // No AI sorts pilot requests: the pilot desk's AI read was removed on 15 Dec 2026.
    expect(readFileSync("worker/src/pilotDesk.ts", "utf8")).toContain('sql.exec("DROP TABLE IF EXISTS pilot_ai")');
  });
});
