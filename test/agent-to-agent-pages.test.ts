// Agent to agent on the site's own /try copies (12 Dec 2026, src/redesign/agentToAgent.ts), after "Or change the world",
// in their own styles (21 Dec 2026: the block left Home; the demo itself is on /try/full, its page /for-agents); the page's one style still the one its
// policy hashes, and no inline style or script added outside it.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { A2A_AGENTS_HREF, A2A_DOC_HREF, A2A_EYEBROW, A2A_FINE, A2A_HEAD, A2A_POINTS, a2aTryHtml } from "../src/redesign/agentToAgent.js";
import { TRY_CSP, TRY_PAGE, TRY_PAGE_OFFLINE } from "../src/servers/dashboard.js";

const sha = (s: string) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;
const styleOf = (html: string) => /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
const text = (html: string) => html.replace(/<svg\b[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const a2aOf = (html: string) => /<section class="(?:worlds a2a|e-a2a)"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";

describe("/try, 12 Dec 2026: agent to agent", () => {
  it("is on both copies, after the world changes and before the page's script", () => {
    for (const html of [TRY_PAGE, TRY_PAGE_OFFLINE]) {
      expect(html).not.toContain("__TRY_A2A__");
      const s = a2aOf(html);
      expect(s).toBe(a2aTryHtml());
      expect(html.indexOf(s)).toBeGreaterThan(html.indexOf('<section class="worlds" aria-labelledby="w-h">'));
      expect(html.indexOf(s)).toBeLessThan(html.indexOf("</main>"));
      const t = text(s);
      expect(t.startsWith(`${A2A_EYEBROW} ${A2A_HEAD}`)).toBe(true);
      for (const p of A2A_POINTS) expect(t).toContain(`${p.title} ${p.text}`);
      expect(t).toContain(A2A_FINE);
      expect(s).toContain(`href="${A2A_AGENTS_HREF}"`);
      expect(s).toContain(`href="${A2A_DOC_HREF}" target="_blank" rel="noopener"`);
    }
  });

  it("adds no inline style or script outside the page's one style, which its policy still hashes", () => {
    for (const [html, csp] of [[TRY_PAGE, TRY_CSP]] as const) {
      const s = a2aOf(html);
      expect(s).not.toMatch(/\sstyle=|<style|<script|\son[a-z]+=/i);
      expect(html.match(/<style>/g)).toHaveLength(1);
      expect(csp).toContain(`style-src ${sha(styleOf(html))}`);
      expect(styleOf(html)).toMatch(/\.a2a/);
    }
  });
});
