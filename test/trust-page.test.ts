// /trust (16 Dec 2026, src/redesign/trust.ts): a buyer's privacy and security questions, each answered and routed to
// where it is held. It must say what is not done yet beside what is, link only to records that exist, and claim no
// transfer mechanism, certification or customer that no committed record shows.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TRUST_ANSWERS, TRUST_OPEN, TRUST_PATH, trustPage } from "../src/redesign/trust.js";
import { INDEXABLE_PATHS } from "../src/lib/siteIndex.js";
import { privacyPage } from "../src/redesign/privacy.js";

const html = trustPage();
const text = html.replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, " ").replace(/<style\b[\s\S]*?<\/style\b[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the trust page", () => {
  it("answers every question with at least one link, and is indexable", () => {
    expect(TRUST_ANSWERS.length).toBeGreaterThanOrEqual(6);
    for (const a of TRUST_ANSWERS) {
      expect(a.links.length, a.id).toBeGreaterThan(0);
      expect(text).toContain(a.q);
    }
    expect(INDEXABLE_PATHS).toContain(TRUST_PATH);
  });

  it("links only to repository files that exist and to /privacy anchors the privacy page has", () => {
    const privacy = privacyPage();
    for (const [href] of TRUST_ANSWERS.flatMap((a) => a.links)) {
      const repo = href.match(/\/blob\/main\/(.+)$/);
      if (repo) expect(existsSync(new URL(`../${repo[1]}`, import.meta.url)), href).toBe(true);
      const anchor = href.match(/^\/privacy#(.+)$/);
      if (anchor) expect(privacy, href).toContain(`id="${anchor[1]}"`);
    }
  });

  it("says what is not done yet, as the compliance records do", () => {
    for (const line of TRUST_OPEN) expect(text).toContain(line);
    expect(readFileSync(new URL("../docs/compliance/transfers.md", import.meta.url), "utf8")).toMatch(/A transfer mechanism is recorded for 4 of them \(Anthropic, Cloudflare, Resend, Twilio\)/);
    expect(text).toMatch(/not been reviewed by a lawyer/);
    expect(text).toMatch(/Test money only/);
  });

  it("claims no safeguard, certification or customer it does not have", () => {
    expect(text).not.toMatch(/\bSCCs? (?:are|is) in place|standard contractual clauses (?:are|is) (?:in place|signed)/i);
    expect(text).not.toMatch(/\b(?:ISO 27001|SOC 2) (?:certified|compliant)\b/i);
    expect(text).not.toMatch(/\bGDPR[- ]compliant\b/i);
    expect(text).not.toMatch(/\bour customers\b/i);
    // The AI answer says both halves: no training, and that the text passes through the United States.
    const ai = TRUST_ANSWERS.find((a) => a.id === "ai-train")!;
    expect(ai.a).toMatch(/does not train models on them without permission/);
    expect(ai.a).toMatch(/within 30 days, except/);
    expect(ai.a).toMatch(/United States/);
  });

  it("carries no inline style attribute (the site's CSP)", () => {
    expect(html).not.toMatch(/\sstyle="/);
  });

  it("the page's words are the answers and the open points, nothing about customers using or trusting it", () => {
    expect(text).not.toMatch(/\bcustomers? (?:use|trust|rely)/i);
  });
});
