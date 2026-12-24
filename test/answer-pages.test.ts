// The answer pages (src/redesign/answers.ts, 21 Dec 2026): /answers and /answers/<slug>, each from its file in
// docs/growth/answers/. Each is a public page (200, its own CSP, indexable with its canonical address, in the sitemap);
// every link in a file points at a file that exists or a page this site serves; a file that does not open with its
// short answer, or names another slug or language, is refused; and the Dutch answer says it is Dutch.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse, type Pages } from "../worker/src/core.js";
import { INDEXABLE_PATHS, SITEMAP_URLS, canonicalUrl, isIndexable, sitemapXml } from "../src/lib/siteIndex.js";
import { ANSWERS, ANSWERS_DIR, ANSWER_PATHS, answersIndexPage, answerDoc, answerPage, answerPath, parseAnswer } from "../src/redesign/answers.js";
import { REPO_BLOB } from "../src/redesign/metalStory.js";

const BASE = "https://purseragent.com";
const pages = buildPages() as unknown as Pages;
const get = (path: string) => pageResponse(new Request(`${BASE}${path}`), pages);
const text = (html: string) => html.replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, " ").replace(/<style\b[\s\S]*?<\/style\b[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const md = (slug: string) => readFileSync(answerDoc(slug), "utf8");

describe("the answer pages", () => {
  it("the list leads to the free invoice check, in both languages", () => {
    for (const h of ["/check", "/nl/factuur-check"]) expect(answersIndexPage()).toContain(`<a href="${h}"`);
  });

  it("are six answers, one Dutch, each a file in docs/growth/answers/", () => {
    expect(ANSWERS).toHaveLength(6);
    expect(ANSWERS.filter((a) => a.lang === "nl").map((a) => a.slug)).toEqual(["ai-agent-facturen-veilig-betalen"]);
    for (const a of ANSWERS) expect(existsSync(`${ANSWERS_DIR}/${a.slug}.md`), a.slug).toBe(true);
    expect(ANSWER_PATHS).toEqual(["/answers", ...ANSWERS.map((a) => `/answers/${a.slug}`)]);
  });

  it("answer 200 with a CSP of hashes, indexable with their canonical address, and are in the sitemap", () => {
    for (const p of ANSWER_PATHS) {
      const res = get(p)!;
      expect(res?.status, p).toBe(200);
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp, p).toMatch(/^default-src 'none'/);
      expect(csp, p).toMatch(/style-src 'sha256-[A-Za-z0-9+/=]+'/);
      expect(csp, p).not.toContain("script-src"); // 21 Dec 2026: no script on these pages, so none is allowed
      expect(csp, p).not.toMatch(/'unsafe-inline'|'unsafe-eval'/);
      expect(res.headers.get("x-robots-tag"), p).toBeNull();
      expect(res.headers.get("link")?.split(", ")[0], p).toBe(`<${canonicalUrl(p)}>; rel="canonical"`);
      expect(INDEXABLE_PATHS, p).toContain(p);
      expect(isIndexable(p), p).toBe(true);
      expect(SITEMAP_URLS, p).toContain(`${BASE}${p}`);
      expect(sitemapXml(), p).toContain(`<loc>${BASE}${p}</loc>`);
    }
  });

  it("carry no inline script and one style, which the CSP's hashes name", async () => {
    for (const p of ANSWER_PATHS) {
      const res = get(p)!;
      const html = await res.text();
      expect(html.split("<script>").length - 1, p).toBe(0);
      expect(html.match(/<style>/g)?.length, p).toBe(1);
    }
  });

  it("show the question as the one H1 and the short answer as the lead, and link the other answers", async () => {
    for (const a of ANSWERS) {
      const html = await get(answerPath(a.slug))!.text();
      const parsed = parseAnswer(md(a.slug));
      expect(html.match(/<h1\b/g)?.length, a.slug).toBe(1);
      expect(text(html), a.slug).toContain(parsed.question);
      expect(text(html), a.slug).toContain(parsed.short.replace(/\*\*/g, "").slice(0, 80));
      for (const b of ANSWERS.filter((x) => x.slug !== a.slug)) expect(html, `${a.slug} -> ${b.slug}`).toContain(`href="${answerPath(b.slug)}"`);
    }
  });

  it("say test money, and the Dutch answer is marked Dutch", async () => {
    for (const a of ANSWERS) {
      const t = text(await get(answerPath(a.slug))!.text());
      expect(t, a.slug).toMatch(a.lang === "nl" ? /alleen met testgeld|testgeld/i : /test money/i);
    }
    const nl = await get("/answers/ai-agent-facturen-veilig-betalen")!.text();
    expect(nl).toMatch(/^<!doctype html>\s*<html lang="nl"/i);
    expect(nl).toContain('<article class="card an-doc" lang="nl">');
    expect(await get("/answers")!.text()).toContain('hreflang="nl"');
  });

  it("link only to files in this repository, to the answer pages, or to this site's own pages", async () => {
    const own = new Set(INDEXABLE_PATHS.map((p) => `${BASE}${p}`).concat([`${BASE}/auth.md`, `${BASE}/try`])); // /try: 302 to the live demo on Home (21 Dec 2026)
    for (const a of ANSWERS) {
      const html = await get(answerPath(a.slug))!.text();
      const body = html.slice(html.indexOf('<article'), html.indexOf("</article>"));
      const hrefs = [...body.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));
      expect(hrefs.length, a.slug).toBeGreaterThan(5);
      for (const h of hrefs) {
        if (h.startsWith(REPO_BLOB)) expect(existsSync(h.slice(REPO_BLOB.length).split("#")[0]!), `${a.slug}: ${h}`).toBe(true);
        else if (h.startsWith("/answers/")) expect(ANSWER_PATHS, `${a.slug}: ${h}`).toContain(h);
        else expect(own.has(h.split("#")[0]!), `${a.slug}: ${h}`).toBe(true);
      }
    }
  });

  it("each file opens with its short answer and links the code or a record more than once", () => {
    for (const a of ANSWERS) {
      const m = md(a.slug);
      expect(m, a.slug).toMatch(a.lang === "nl" ? /\n\*\*Kort antwoord:\*\* / : /\n\*\*Short answer:\*\* /);
      // Relative links: the code (../../../src/) or a record in docs/ (../../).
      expect((m.match(/\]\((?:\.\.\/){2,3}[^)\s]+\)/g) ?? []).length, a.slug).toBeGreaterThanOrEqual(5);
      expect(m, a.slug).not.toMatch(/sk-ant-|sk_live|pck_[A-Za-z0-9]{8,}|Bearer [A-Za-z0-9._-]{20,}/);
    }
  });

  it("refuses a file without its short answer, without front matter, or naming another slug or language", () => {
    const good = md(ANSWERS[0]!.slug);
    expect(() => parseAnswer(good.replace("**Short answer:**", "**In short:**"))).toThrow(/short answer/);
    expect(() => parseAnswer(good.replace(/^---[\s\S]*?---\n/, ""))).toThrow(/front matter/);
    expect(() => parseAnswer(good.replace("lang: en", "lang: de"))).toThrow(/en or nl/);
    const read = (path: string) => (path === answerDoc(ANSWERS[1]!.slug) ? md(ANSWERS[1]!.slug).replace(`slug: ${ANSWERS[1]!.slug}`, "slug: something-else") : readFileSync(path, "utf8"));
    expect(() => answerPage(ANSWERS[0]!.slug, read)).toThrow(/front matter says something-else/);
  });

  it("answer 404 (no page) for a slug the build does not carry", () => {
    for (const p of ["/answers/nope", "/answers/", "/answers/AI-AGENT-SPENDING-LIMITS"]) expect(get(p), p).toBeNull();
  });
});
