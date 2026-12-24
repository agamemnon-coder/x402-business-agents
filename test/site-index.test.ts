// Which pages search engines may index (the owner, 20 Nov: the public marketing pages are findable). The public pages
// are sent without noindex, each with its canonical address; every private or per-visitor answer, every JSON, asset
// and redirect keeps `x-robots-tag: noindex, nofollow`. /robots.txt and /sitemap.xml list only the public pages.
import { describe, expect, it } from "vitest";
import { markdownPath } from "../src/lib/acceptMarkdown.js";
import { buildPages } from "../src/relay/assets.js";
import { INDEXABLE_PATHS, ROBOTS_TXT, SITEMAP_URLS, SITEMAP_XML, canonicalUrl, isIndexable } from "../src/lib/siteIndex.js";
import { SITE_URL } from "../src/ui/meta.js";
import { pageResponse } from "../worker/src/core.js";
import { AGENT_LINKS } from "../src/lib/agentReadiness.js";
import { TRY_CANONICAL_LINK } from "../cloud/src/tryPage.js";

const BASE = "https://relay.example.test";
const pages = buildPages();
const get = (path: string) => pageResponse(new Request(`${BASE}${path}`), pages);

describe("the site's index", () => {
  it("serves every public page without noindex, with its canonical address", () => {
    for (const path of ["/", "/proof", "/verify", "/airwallex", "/alta", "/visa", "/claude", "/security", "/docs", "/books", "/status", "/runs", "/trace", "/airwallex/calls", "/agents/sourcing", "/business", "/one-pager", "/privacy"]) {
      const res = get(path)!;
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type"), path).toMatch(/^text\/html/);
      expect(res.headers.get("x-robots-tag"), path).toBeNull();
      // The canonical address, the page's Markdown twin (worker/src/core.ts markdownResponse), then the agent links.
      const md = new URL(canonicalUrl(path)).pathname;
      expect(res.headers.get("link"), path).toBe(`<${canonicalUrl(path)}>; rel="canonical", <${markdownPath(md)}>; rel="alternate"; type="text/markdown", ${AGENT_LINKS}`);
    }
    // 21 Nov: /t0 is merged into /books and answers 301 there.
    expect(get("/t0")!.status).toBe(301);
    expect(get("/t0")!.headers.get("location")).toBe("/books");
    // Home's canonical is "/", as its own <link rel="canonical">.
    expect(get("/")!.headers.get("link")).toBe(`<${SITE_URL}/>; rel="canonical", </home.md>; rel="alternate"; type="text/markdown", ${AGENT_LINKS}`);
    expect(pages.home).toContain(`<link rel="canonical" href="${SITE_URL}/">`);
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
    expect(INDEXABLE_PATHS).not.toContain("/home");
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
    for (const p of INDEXABLE_PATHS) expect(ROBOTS_TXT.split("\n").filter((l) => l.startsWith("Disallow: ")).some((l) => p.startsWith(l.slice("Disallow: ".length))), p).toBe(false);
    const map = get("/sitemap.xml")!;
    expect(map.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    const xml = await map.text();
    expect(xml).toBe(SITEMAP_XML);
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
    expect(locs).toEqual([...SITEMAP_URLS]);
    expect(new Set(locs).size).toBe(locs.length);
    expect(locs).toContain(`${SITE_URL}/`);
    expect(locs).not.toContain(`${SITE_URL}/try`);
    expect(locs).not.toContain(`${SITE_URL}/home`);
    for (const l of locs) expect(l).not.toMatch(/approve|enrol|policy|try\/sign|\/api\/|\?/);
  });
});

describe("Home has one address (24 Dec 2026)", () => {
  it.each([["/home", "/"], ["/home?ref=hn&utm_source=x", "/?ref=hn&utm_source=x"], ["/home?tour=1", "/?tour=1"], ["/home?dashboard&redirect=https://evil.example", "/"]])("%s answers 301 to %s", (from, to) => {
    expect([get(from)!.status, get(from)!.headers.get("location")]).toEqual([301, to]);
  });
  it("a link's own query keeps Home; any other query on / is the dashboard, as before", async () => {
    for (const q of ["", "?tour=1", "?utm_source=a&utm_medium=b", "?gclid=1"]) expect(await get(`/${q}`)!.text(), q).toContain('class="home"');
    for (const q of ["?dashboard", "?recorded", "?signin", "?tour=1&dashboard"]) expect(await get(`/${q}`)!.text(), q).not.toContain('class="home"');
  });
});
