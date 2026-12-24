// Search and answer engines (21 Dec 2026, the owner: purseragent.com first when people or AI assistants search for
// Purser, its founder or its category, in English and Dutch). Every public page has a search title that leads with the
// category and ends with the brand, a description, one canonical address and og:url, and one JSON-LD block that parses
// and names the Organization, the WebSite, the SoftwareApplication, the page and its breadcrumb; Home and /nl name each
// other (hreflang); every sitemap URL answers 200; the IndexNow request is built right, with an injected fetch (no
// network); the head's changes leave every inline script and style, and so the CSP hashes, as they were.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { INDEXABLE_PATHS, LEGAL_GATED_PATHS, ROBOTS_TXT, SITEMAP_URLS, SITEMAP_XML, AI_CRAWLERS, canonicalUrl } from "../src/lib/siteIndex.js";
import { SITEMAP_LASTMOD } from "../src/lib/sitemapLastmod.gen.js";
import { BRAND_ALIASES, BRAND_DISAMBIGUATION, CATEGORY_PHRASES, CHECK_PATHS, HREFLANG_PATHS, NL_PATH, SEO_PAGES } from "../src/lib/seo.js";
import { INDEXNOW_ENDPOINT, INDEXNOW_KEY_DIR, INDEXNOW_KEY_SHAPE, indexNowMeaning, indexNowRequest, readIndexNowKey, submitIndexNow } from "../src/lib/indexNow.js";
import { withSeo } from "../src/redesign/seoHead.js";
import { AWARDS, AWARDS_RECORD } from "../src/redesign/awards.js";
import { CLAUDE_READS_NL, DUTCH_SUMMARY } from "../src/redesign/privacy.js";
import { NL_FAQ } from "../src/redesign/nl.js";
import { BUILT_BY } from "../src/redesign/press.js";
import { pageResponse } from "../worker/src/core.js";
import { SITE_URL } from "../src/ui/siteUrl.js";
import { TRY_TITLE, tryPage } from "../cloud/src/tryPage.js";
import { scriptBlocks } from "./support/scriptBlocks.js";

const pages = buildPages();
const get = (path: string) => pageResponse(new Request(`${SITE_URL}${path}`), pages)!;
const html = async (path: string) => { const r = get(path); expect(r.status, path).toBe(200); return r.text(); };
const headOf = (h: string) => /<head>[\s\S]*?<\/head>/i.exec(h)![0];
type Node = Record<string, unknown>;
const ldOf = (h: string): Node[] => [...headOf(h).matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].flatMap((m) => { const v = JSON.parse(m[1]!) as unknown; return (Array.isArray(v) ? v : [v]) as Node[]; });
const one = (nodes: Node[], type: string) => { const f = nodes.filter((n) => n["@type"] === type); expect(f, type).toHaveLength(1); return f[0]!; };
const attr = (h: string, re: RegExp) => [...headOf(h).matchAll(re)].map((m) => m[1]!);
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("every public page's head", () => {
  it("has an entry in the search table for every indexable path, and no entry for a page that is not one", () => {
    // /terms and /dpa are indexable only while a legal entity is set (src/lib/siteIndex.ts LEGAL_GATED_PATHS).
    expect(Object.keys(SEO_PAGES).sort()).toEqual([...INDEXABLE_PATHS, ...LEGAL_GATED_PATHS].sort());
    for (const [path, p] of Object.entries(SEO_PAGES)) for (const f of p.sources) expect({ path, f, exists: existsSync(new URL(`../${f}`, import.meta.url)) }).toEqual({ path, f, exists: true });
  });

  it("has a title (category first, the brand last), a description, one canonical and one og:url, all its own", async () => {
    const titles = new Map<string, string>(), descs = new Map<string, string>();
    for (const path of INDEXABLE_PATHS) {
      const h = await html(path), url = canonicalUrl(path);
      const title = attr(h, /<title>([^<]+)<\/title>/g), desc = attr(h, /<meta name="description" content="([^"]+)">/g);
      expect({ path, titles: title.length, descs: desc.length }).toEqual({ path, titles: 1, descs: 1 });
      expect({ path, title: title[0] }).toEqual({ path, title: SEO_PAGES[path]!.title.replace(/&/g, "&amp;") });
      expect({ path, ends: / · Purser( AI)?$/.test(title[0]!), leadsWithBrand: /^Purser\b/.test(title[0]!) }).toEqual({ path, ends: true, leadsWithBrand: false });
      expect({ path, long: desc[0]!.length >= 50 }).toEqual({ path, long: true });
      expect({ path, canonical: attr(h, /<link rel="canonical" href="([^"]+)">/g), ogUrl: attr(h, /<meta property="og:url" content="([^"]+)">/g) }).toEqual({ path, canonical: [url], ogUrl: [url] });
      expect({ path, h1: (h.match(/<h1[\s>]/g) ?? []).length >= 1 }).toEqual({ path, h1: true });
      // One title and one description per address ("/" and "/home" are one page).
      const seen = titles.get(title[0]!);
      if (seen) expect(canonicalUrl(seen)).toBe(url); else titles.set(title[0]!, path);
      const seenD = descs.get(desc[0]!);
      if (seenD) expect(canonicalUrl(seenD)).toBe(url); else descs.set(desc[0]!, path);
    }
  });

  it("carries one JSON-LD block that parses: Organization, WebSite, SoftwareApplication, the page and its breadcrumb, joined by @id", async () => {
    for (const path of INDEXABLE_PATHS) {
      const h = await html(path), url = canonicalUrl(path);
      expect({ path, blocks: (headOf(h).match(/application\/ld\+json/g) ?? []).length }).toEqual({ path, blocks: 1 });
      const ld = ldOf(h);
      for (const n of ld) expect({ path, ctx: n["@context"] }).toEqual({ path, ctx: "https://schema.org" });
      const org = one(ld, "Organization"), site = one(ld, "WebSite"), app = one(ld, "SoftwareApplication"), wp = one(ld, "WebPage");
      expect(org).toMatchObject({ "@id": `${SITE_URL}/#organization`, name: "Purser", alternateName: ["Purser AI", "Purser Agent"], url: SITE_URL, disambiguatingDescription: BRAND_DISAMBIGUATION });
      expect((org.logo as Node).url).toBe(`${SITE_URL}/icon.png`);
      // sameAs: only addresses the repository already names (the code on GitHub).
      expect(org.sameAs).toEqual(["https://github.com/agamemnon-coder/x402-business-agents"]);
      expect(site).toMatchObject({ "@id": `${SITE_URL}/#website`, url: SITE_URL, publisher: { "@id": org["@id"] } });
      expect(app).toMatchObject({ "@id": `${SITE_URL}/#software`, name: "Purser", applicationCategory: "FinanceApplication", operatingSystem: "Web" });
      expect(wp).toMatchObject({ "@id": `${url}#webpage`, url, isPartOf: { "@id": site["@id"] }, about: { "@id": app["@id"] }, publisher: { "@id": org["@id"] } });
      expect({ path, name: wp.name, description: typeof wp.description === "string" && (wp.description as string).length > 0 }).toEqual({ path, name: SEO_PAGES[path]!.title, description: true });
      const crumbs = ld.filter((n) => n["@type"] === "BreadcrumbList");
      if (path === "/" || path === "/home") { expect(crumbs).toEqual([]); continue; }
      const c = one(ld, "BreadcrumbList");
      expect(wp.breadcrumb).toEqual({ "@id": c["@id"] });
      const items = c.itemListElement as { position: number; name: string; item: string }[];
      expect(items[0]).toMatchObject({ position: 1, name: "Home", item: `${SITE_URL}/` });
      expect(items.at(-1)).toMatchObject({ position: items.length, name: SEO_PAGES[path]!.name, item: url });
      for (const it of items) expect(INDEXABLE_PATHS.map(canonicalUrl), `${path}: ${it.item}`).toContain(it.item);
    }
  });

  it("claims nothing on the main pages: no rating, review, price or award outside /press, /for-agents' free pilot offer apart", async () => {
    for (const path of INDEXABLE_PATHS) {
      const ld = ldOf(await html(path)), keys = JSON.stringify(ld.map((n) => Object.keys(n)));
      expect({ path, rating: /aggregateRating|"review"/.test(keys) }).toEqual({ path, rating: false });
      if (path !== "/press") expect({ path, award: /"award"/.test(keys) }).toEqual({ path, award: false });
      const offers = ld.flatMap((n) => (n.offers ? [n.offers as Node] : []));
      if (path === "/for-agents") expect(offers).toEqual([{ "@type": "Offer", price: "0", priceCurrency: "EUR", description: "Free sandbox pilot, test money only" }]);
      // The free invoice check costs nothing and needs no account: its app's own offer says so.
      else if (CHECK_PATHS.en === path || CHECK_PATHS.nl === path) expect(offers).toEqual([{ "@type": "Offer", price: "0", priceCurrency: "EUR" }]);
      else expect({ path, offers }).toEqual({ path, offers: [] });
    }
  });

  it("names the founder and the awards on /press only, each from the committed record", async () => {
    const ld = ldOf(await html("/press"));
    const org = one(ld, "Organization"), person = one(ld, "Person");
    expect(person).toMatchObject({ name: BUILT_BY.name, affiliation: { name: BUILT_BY.school } });
    expect(org.founder).toEqual({ "@id": person["@id"] });
    const year = AWARDS.source.published.slice(0, 4);
    expect(org.award).toEqual(AWARDS.awards.map((a) => `${a}, ${AWARDS.event} ${year}`));
    expect(org.subjectOf).toMatchObject({ url: AWARDS.source.url, headline: AWARDS.source.title, datePublished: AWARDS.source.published });
    expect(JSON.parse(read(AWARDS_RECORD)).awards).toEqual(AWARDS.awards);
    // The press page says the same name in its facts.
    expect(await html("/press")).toContain(`Built by ${BUILT_BY.name}`);
    for (const path of INDEXABLE_PATHS.filter((p) => p !== "/press")) expect({ path, person: ldOf(await html(path)).some((n) => n["@type"] === "Person") }).toEqual({ path, person: false });
  });

  it("keeps every inline script and style as the CSP hashes them (only tags in the head changed)", () => {
    const csp = pages.csp as Record<string, string>;
    const served: [string, string, string][] = [["home", pages.home!, csp.home!], ["nl", pages.nl!, csp.nl!], ["press", pages.press!, csp.press!], ["business", pages.business!, csp.business!], ["for-agents", pages.agentGuide!.page, pages.agentGuide!.csp], ["proof", pages.proof!, csp.proof!], ["try", pages.try, csp.try!]];
    const hash = (s: string) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;
    for (const [name, h, policy] of served) {
      // Home's motion is a file of the site's own (21 Dec 2026), named in the policy by its hash (test/motion-seal.test.ts).
      const scripts = scriptBlocks(h).filter((b) => !b.startsWith('<script type="application/json"') && !b.startsWith('<script src="/assets/'));
      for (const b of scripts) expect({ name, inCsp: policy.includes(hash(b.slice(b.indexOf(">") + 1, b.lastIndexOf("</script")))) }).toEqual({ name, inCsp: true });
      const style = /<style>([\s\S]*?)<\/style>/.exec(h)![1]!;
      expect({ name, styleInCsp: policy.includes(hash(style)) }).toEqual({ name, styleInCsp: true });
    }
  });

  it("refuses a path that is not a public page, and is idempotent on one that is", () => {
    expect(() => withSeo(pages.home!, "/approve/P-0001")).toThrow(/not a public page/);
    expect(withSeo(pages.home!, "/")).toBe(pages.home);
    expect(withSeo(pages.press!, "/press")).toBe(pages.press);
    expect(withSeo(pages.agents!.sourcing!.page, "/agents/sourcing")).toBe(pages.agents!.sourcing!.page);
  });
});

describe("Home and /nl: language alternates", () => {
  it("each names en, nl and x-default, and the pairs are reciprocal", async () => {
    const alts = new Map<string, Map<string, string>>();
    for (const path of HREFLANG_PATHS) {
      const h = await html(path);
      alts.set(canonicalUrl(path), new Map([...headOf(h).matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map((m) => [m[1]!, m[2]!])));
    }
    for (const [url, a] of alts) {
      expect([...a.keys()].sort(), url).toEqual(["en", "nl", "x-default"]);
      // The page itself is among its alternates, and every alternate names this page back.
      expect([...a.values()], url).toContain(url);
      for (const target of a.values()) expect([...alts.get(target)!.values()], `${target} names ${url}`).toContain(url);
    }
    expect(alts.get(`${SITE_URL}/`)!.get("nl")).toBe(`${SITE_URL}${NL_PATH}`);
    expect(alts.get(`${SITE_URL}${NL_PATH}`)!.get("en")).toBe(`${SITE_URL}/`);
    // No other page carries hreflang (a one-sided alternate is an error to a search engine).
    for (const path of INDEXABLE_PATHS.filter((p) => !HREFLANG_PATHS.has(p))) expect({ path, hreflang: /hreflang=/.test(headOf(await html(path))) }).toEqual({ path, hreflang: false });
  });

  it("/nl is Dutch: lang=\"nl\", its FAQ on the page and in its FAQPage, the awards from the record, test money said", async () => {
    const h = await html(NL_PATH);
    expect(h).toMatch(/^<!doctype html>\n<html lang="nl"/);
    const faq = one(ldOf(h), "FAQPage");
    expect((faq.mainEntity as { name: string }[]).map((q) => q.name)).toEqual(NL_FAQ.map(([q]) => q));
    for (const [q] of NL_FAQ) expect(h).toContain(`<h3>${q}</h3>`);
    // (The site writes the first "Alta" of a page as "Alta (formerly Metal)", src/ui/formerly.ts.)
    for (const a of AWARDS.awards) expect(h.replace("Alta (formerly Metal)", "Alta")).toContain(a);
    expect(h).toContain("Alleen testgeld");
    expect(h).toContain("niet de scheepsofficier");
  });
});

describe("/sitemap.xml and /robots.txt", () => {
  it("every sitemap URL answers 200 from the site's renderer, with a lastmod, and /nl is listed", async () => {
    expect(SITEMAP_URLS).toContain(`${SITE_URL}${NL_PATH}`);
    for (const u of SITEMAP_URLS) {
      const r = get(new URL(u).pathname);
      expect({ u, status: r.status, html: (r.headers.get("content-type") ?? "").startsWith("text/html") }).toEqual({ u, status: 200, html: true });
      expect({ u, lastmod: /^\d{4}-\d{2}-\d{2}$/.test(SITEMAP_LASTMOD[u] ?? "") }).toEqual({ u, lastmod: true });
      expect(SITEMAP_LASTMOD[u]! >= "2026-10-01").toBe(true);
      expect(SITEMAP_XML).toContain(`<loc>${u}</loc><lastmod>${SITEMAP_LASTMOD[u]}</lastmod>`);
    }
    expect(Object.keys(SITEMAP_LASTMOD).sort()).toEqual([...SITEMAP_URLS].sort());
  });

  it("names Home's and /nl's language alternates in the sitemap too", () => {
    expect(SITEMAP_XML).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    for (const u of [`${SITE_URL}/`, `${SITE_URL}${NL_PATH}`]) {
      const entry = new RegExp(`<url><loc>${u}</loc>[\\s\\S]*?</url>`).exec(SITEMAP_XML)![0];
      for (const [lang, to] of [["en", "/"], ["nl", NL_PATH], ["x-default", "/"]]) expect(entry).toContain(`<xhtml:link rel="alternate" hreflang="${lang}" href="${SITE_URL}${to}"/>`);
    }
    expect((SITEMAP_XML.match(/<xhtml:link/g) ?? []).length).toBe(12);
  });

  it("keeps the AI crawlers welcome, and /nl and the IndexNow key file are not disallowed", () => {
    for (const ua of ["GPTBot", "OAI-SearchBot", "ClaudeBot", "PerplexityBot", "Google-Extended"]) expect(AI_CRAWLERS).toContain(ua);
    for (const ua of AI_CRAWLERS) expect(ROBOTS_TXT).toContain(`User-agent: ${ua}\n`);
    const disallowed = ROBOTS_TXT.split("\n").filter((l) => l.startsWith("Disallow: ")).map((l) => l.slice(10));
    for (const p of [NL_PATH, `/${readIndexNowKey()}.txt`]) expect(disallowed.some((d) => p.startsWith(d)), p).toBe(false);
  });
});

describe("IndexNow", () => {
  const key = readIndexNowKey();

  it("has one committed key file, public by design: its name and its one line are the key, served at /<key>.txt", async () => {
    expect(key).toMatch(INDEXNOW_KEY_SHAPE);
    const files = readdirSync(new URL(`../${INDEXNOW_KEY_DIR}/`, import.meta.url)).filter((f) => /^[0-9a-f]{32}\.txt$/.test(f));
    expect(files).toEqual([`${key}.txt`]);
    const r = get(`/${key}.txt`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await r.text()).toBe(key);
    // Another key's file is not answered.
    expect(pageResponse(new Request(`${SITE_URL}/${"0".repeat(32)}.txt`), pages)).toBeNull();
    // The source says the key is public, not a secret.
    expect(read("src/lib/indexNow.ts")).toMatch(/PUBLIC BY DESIGN, NOT A SECRET/);
  });

  it("builds the request IndexNow documents: a JSON POST of the host, the key, its location and the sitemap's URLs", () => {
    const req = indexNowRequest(SITEMAP_URLS, key);
    expect(req.url).toBe(INDEXNOW_ENDPOINT);
    expect(req.url).toBe("https://api.indexnow.org/indexnow");
    expect(req.init.method).toBe("POST");
    expect(req.init.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(JSON.parse(req.init.body)).toEqual({ host: "purseragent.com", key, keyLocation: `${SITE_URL}/${key}.txt`, urlList: [...SITEMAP_URLS] });
  });

  it("refuses what IndexNow would refuse: no URLs, a URL on another host, a key of the wrong shape", () => {
    expect(() => indexNowRequest([], key)).toThrow(/no URLs/);
    expect(() => indexNowRequest([`${SITE_URL}/`, "https://example.com/x"], key)).toThrow(/not on purseragent\.com/);
    expect(() => indexNowRequest([`${SITE_URL}/`], "not-a-key")).toThrow(/32 hex/);
  });

  it("submits with the injected fetch, once, and reads the answer (no network)", async () => {
    const calls: [string, RequestInit][] = [];
    const ok = await submitIndexNow(SITEMAP_URLS, key, async (url, init) => { calls.push([url, init]); return { status: 202 }; });
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe(INDEXNOW_ENDPOINT);
    expect(JSON.parse(calls[0]![1].body as string).urlList).toEqual([...SITEMAP_URLS]);
    expect(ok).toEqual({ status: 202, ok: true, meaning: indexNowMeaning(202), submitted: SITEMAP_URLS.length });
    const bad = await submitIndexNow([`${SITE_URL}/`], key, async () => ({ status: 403 }));
    expect(bad.ok).toBe(false);
    expect(bad.meaning).toMatch(/key is not valid/);
  });
});

describe("llms.txt and /facts.json", () => {
  it("llms.txt says who Purser is: the disambiguation, the other names, the category words in English and Dutch, /nl and /press", () => {
    const t = read("llms.txt");
    expect(t).toContain(`- ${BRAND_DISAMBIGUATION}`);
    for (const a of BRAND_ALIASES) expect(t).toContain(a);
    for (const p of [...CATEGORY_PHRASES.en, ...CATEGORY_PHRASES.nl]) expect({ p, in: t.includes(p) }).toEqual({ p, in: true });
    expect(t).toContain(`${SITE_URL}${NL_PATH}`);
    expect(t).toContain(`${SITE_URL}/press`);
    const line = t.split("\n").find((l) => l.startsWith("- Awards: "))!;
    for (const a of AWARDS.awards) expect(line).toContain(a);
    expect(line).toContain(AWARDS_RECORD);
  });

  it("/facts.json carries the brand, the category words and the awards, each award fact tied to its record", async () => {
    const f = JSON.parse(await get("/facts.json").text()) as { about: { name: string; alternate_names: string[]; disambiguation: string; categories: { en: string[]; nl: string[] }; pages: Record<string, string> }; facts: { id: string; value: unknown; record: string }[] };
    expect(f.about).toMatchObject({ name: "Purser", alternate_names: [...BRAND_ALIASES], disambiguation: BRAND_DISAMBIGUATION, categories: { en: [...CATEGORY_PHRASES.en], nl: [...CATEGORY_PHRASES.nl] } });
    expect(f.about.pages.dutch).toBe(`${SITE_URL}${NL_PATH}`);
    expect(f.facts.find((x) => x.id === "awards")).toMatchObject({ record: AWARDS_RECORD });
    expect(f.facts.find((x) => x.id === "award-prize-usd")).toMatchObject({ value: AWARDS.prize_usd, record: AWARDS_RECORD });
  });
});

describe("/try/full on Purser Cloud", () => {
  it("carries the same search title, its canonical on the site, and no JSON-LD of its own (Home carries the site's)", () => {
    const t = tryPage("bm9uY2U=", { origin: "https://x.test", rpId: "x.test" });
    expect(t).toContain(`<title>${TRY_TITLE}</title>`);
    expect(SEO_PAGES["/try"]).toBeUndefined(); // 21 Dec 2026: /try leads to Home's demo
    expect(t).toContain(`<link rel="canonical" href="${SITE_URL}/try/full">`);
    expect(ldOf(t)).toEqual([]);
  });
});

describe("/nl says what the English pages say (24 Dec 2026)", () => {
  const nl = buildPages().nl!, answer = (q: RegExp) => NL_FAQ.find(([x]) => q.test(x))![1];
  it("names Claude in the United States beside the EU, in /privacy's own words", () => {
    expect(DUTCH_SUMMARY).toContain(CLAUDE_READS_NL); expect(answer(/gegevens/)).toMatch(/^In de EU:/); expect(answer(/gegevens/)).toContain(CLAUDE_READS_NL);
  });
  it("says the price, the language of the form, the packages and the bank file; no bank or package without a record", () => {
    expect(answer(/kost/)).toBe("De pilot is gratis; de prijs daarna spreken we per bedrijf af."); expect(nl).toContain("Het formulier is in het Engels.");
    expect(answer(/boekhoudpakket/)).toMatch(/Exact Online en Xero.*nog niet live geprobeerd.*Moneybird/); expect(answer(/eigen bank/)).toContain("Nog geen bank heeft zo'n bestand van Purser ontvangen.");
    expect(nl).not.toMatch(/e-Boekhouden|Twinfield|\bING\b|Rabobank|ABN AMRO/);
  });
});
