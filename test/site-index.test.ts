// Which pages search engines may index (the owner, 20 Nov: the public marketing pages are findable). The public pages
// are sent without noindex, each with its canonical address; every private or per-visitor answer, every JSON, asset
// and redirect keeps `x-robots-tag: noindex, nofollow`. /robots.txt and /sitemap.xml list only the public pages.
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { INDEXABLE_PATHS, ROBOTS_TXT, SITEMAP_URLS, SITEMAP_XML, canonicalUrl, isIndexable, onlyTracking } from "../src/lib/siteIndex.js";
import { OG_FILE, SITE_URL } from "../src/ui/meta.js";
import { pageResponse } from "../worker/src/core.js";
import { AGENT_LINKS } from "../src/lib/agentReadiness.js";
import { TRY_CANONICAL_LINK } from "../cloud/src/tryPage.js";

const BASE = "https://relay.example.test";
const pages = buildPages();
const get = (path: string) => pageResponse(new Request(`${BASE}${path}`), pages);

describe("the site's index", () => {
  it("serves every public page without noindex, with its canonical address", () => {
    for (const path of ["/", "/home", "/proof", "/verify", "/airwallex", "/alta", "/visa", "/claude", "/security", "/docs", "/books", "/status", "/runs", "/trace", "/airwallex/calls", "/agents/sourcing", "/business", "/one-pager", "/privacy"]) {
      const res = get(path)!;
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type"), path).toMatch(/^text\/html/);
      expect(res.headers.get("x-robots-tag"), path).toBeNull();
      // The canonical address, the page's Markdown twin (worker/src/core.ts markdownResponse), then the agent links.
      const md = new URL(canonicalUrl(path)).pathname;
      expect(res.headers.get("link"), path).toBe(`<${canonicalUrl(path)}>; rel="canonical", <${md}.md>; rel="alternate"; type="text/markdown", ${AGENT_LINKS}`);
    }
    // 21 Nov: /t0 is merged into /books and answers 301 there.
    expect(get("/t0")!.status).toBe(301);
    expect(get("/t0")!.headers.get("location")).toBe("/books");
    // Home's canonical is /home, as its own <link rel="canonical">.
    expect(get("/")!.headers.get("link")).toBe(`<${SITE_URL}/home>; rel="canonical", </home.md>; rel="alternate"; type="text/markdown", ${AGENT_LINKS}`);
    expect(pages.home).toContain(`<link rel="canonical" href="${SITE_URL}/home">`);
  });

  it("keeps noindex on every private or per-visitor page, the dashboard, the APIs, the assets, the redirects and the 404", () => {
    for (const path of ["/?dashboard", "/?recorded", "/approve/P-0001", "/enrol", "/policy", "/month", "/lab", "/film", "/replay", "/metal/report", "/offline", "/app",
      "/proof.json", "/receipt-sample.json", "/llms.txt", "/assets/inter.woff2", "/assets/logo-airwallex.png", "/assets/approve.js", "/favicon.ico",
      "/robots.txt", "/sitemap.xml", "/.well-known/security.txt", "/live", "/tour", "/mcp"]) {
      const res = get(path);
      expect(res, path).not.toBeNull();
      expect(res!.headers.get("x-robots-tag"), path).toBe("noindex, nofollow");
      expect(res!.headers.get("link"), path).toBeNull();
    }
    expect(isIndexable("/", "?dashboard")).toBe(false);
    expect(isIndexable("/try/sign")).toBe(false);
    expect(isIndexable("/approve/P-0001")).toBe(false);
  });

  it("a link with a tracking tag still opens Home, and any other query keeps the dashboard (24 Dec 2026)", async () => {
    // Refusals first: one name that is not a tracking tag, and the query may choose a page.
    for (const q of ["?dashboard", "?recorded", "?signin", "?autonomy", "?utm_source=x&dashboard", "?dashboard&fbclid=1", "?utm=x", "?gclidx=1", "?__proto__=1"]) {
      expect(onlyTracking(q), q).toBe(false);
      const r = get(`/${q}`)!;
      expect(r.headers.get("x-robots-tag"), q).toBe("noindex, nofollow");
      expect(await r.text(), q).not.toBe(pages.home);
    }
    for (const q of ["", "?utm_source=chatgpt.com", "?utm_source=a&utm_medium=b&utm_campaign=c", "?fbclid=x", "?gclid=1&ref=y", "?srsltid=1", "?mkt_tok=1"]) {
      expect(onlyTracking(q), q).toBe(true);
      const r = get(`/${q}`)!;
      expect(r.headers.get("x-robots-tag"), q).toBeNull();
      expect(r.headers.get("link"), q).toContain(`<${SITE_URL}/home>; rel="canonical"`);
      expect((await r.text()).includes(`<link rel="canonical" href="${SITE_URL}/home">`), q).toBe(true);
    }
  });

  it("lets a search engine show the logo and the link-preview picture, and no other file", () => {
    for (const p of ["/icon.png", `/assets/${OG_FILE}`]) { expect(get(p)!.status, p).toBe(200); expect(get(p)!.headers.get("x-robots-tag"), p).toBeNull(); }
    for (const p of ["/favicon.ico", "/favicon.svg", "/apple-touch-icon.png", "/assets/icon.png", "/assets/og.png", "/assets/logo-airwallex.png"]) { const r = get(p); if (r) expect(r.headers.get("x-robots-tag"), p).toBe("noindex, nofollow"); }
  });

  it("lists /watch, the published demo's page since 30 Nov (it was a \"Film coming\" poster with noindex until then)", () => {
    const res = get("/watch")!;
    expect(res.status).toBe(200);
    expect(isIndexable("/watch")).toBe(true);
    expect(res.headers.get("x-robots-tag")).toBeNull();
    expect(SITEMAP_URLS).toContain(`${SITE_URL}/watch`);
  });

  it("/business, /one-pager and /privacy are public pages in the sitemap (30 Nov audit)", () => {
    for (const p of ["/business", "/one-pager", "/privacy"]) expect(SITEMAP_URLS, p).toContain(`${SITE_URL}${p}`);
  });

  it("/try is not indexed (it goes to the demo on Home); the full demo names the site's own address as canonical", () => {
    expect(INDEXABLE_PATHS).toContain("/home");
    for (const p of ["/try", "/try/full"]) expect(INDEXABLE_PATHS).not.toContain(p);
    expect(TRY_CANONICAL_LINK).toBe(`<${SITE_URL}/try/full>; rel="canonical"`);
  });

  it("answers /robots.txt and /sitemap.xml: the public pages only, each canonical address once", async () => {
    const robots = get("/robots.txt")!;
    expect(robots.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await robots.text()).toBe(ROBOTS_TXT);
    // The content signals' explanation comes first (comments), then the group for every crawler.
    expect(ROBOTS_TXT.split("\n").find((l) => l && !l.startsWith("#"))).toBe("User-agent: *");
    expect(ROBOTS_TXT).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
    for (const p of ["/api/", "/approve/", "/enrol", "/policy", "/try/sign"]) expect(ROBOTS_TXT).toContain(`Disallow: ${p}\n`);
    for (const p of INDEXABLE_PATHS) expect(ROBOTS_TXT.split("\n").filter((l) => l.startsWith("Disallow: ")).some((l) => { const d = l.slice("Disallow: ".length); return d.endsWith("$") ? p === d.slice(0, -1) : p.startsWith(d); }), p).toBe(false);
    const map = get("/sitemap.xml")!;
    expect(map.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    const xml = await map.text();
    expect(xml).toBe(SITEMAP_XML);
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
    expect(locs).toEqual([...SITEMAP_URLS]);
    expect(new Set(locs).size).toBe(locs.length);
    expect(locs).toContain(`${SITE_URL}/home`);
    expect(locs).not.toContain(`${SITE_URL}/try`);
    expect(locs).not.toContain(`${SITE_URL}/`);
    for (const l of locs) expect(l).not.toMatch(/approve|enrol|policy|try\/sign|\/api\/|\?/);
  });
});
