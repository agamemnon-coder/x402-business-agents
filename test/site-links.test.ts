// The public pages as a visitor and a search engine walk them (24 Dec 2026): every address a page names answers, also
// from a page served one or two levels down (the six answer pages' whole menu led to a 404); no public page is an
// orphan; a Dutch page has a Dutch header and footer; the pages in two languages name each other; and what the head
// says (the title, the questions in the JSON-LD) is what the page says. No network: the site's own router answers.
import { beforeAll, describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { INDEXABLE_PATHS, SITEMAP_URLS, SITEMAP_XML } from "../src/lib/siteIndex.js";
import { hreflangGroupOf, HREFLANG_GROUPS } from "../src/lib/seo.js";
import { absoluteLinks } from "../src/ui/absoluteLinks.js";
import { pageResponse, type Pages } from "../worker/src/core.js";
import { isTryEngineRequest } from "../worker/src/tryEngine.js";
import { SITE_URL } from "../src/ui/siteUrl.js";

const pages = buildPages() as unknown as Pages;
const get = (path: string) => pageResponse(new Request(`${SITE_URL}${path}`), pages);
const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const paths = SITEMAP_URLS.map((u) => new URL(u).pathname);
const html: Record<string, string> = {};
beforeAll(async () => { for (const p of paths) html[p] = await get(p)!.text(); });
/** What is read on the page: no script, no style, no tag. */
const seen = (h: string) => unesc(h.slice(h.indexOf("<body")).replace(/<(script|style)\b[\s\S]*?<\/\1\b[^>]*>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
/** Every address the page names: links, pictures, scripts, and the fonts in its style. */
const named = (h: string) => {
  const markup = h.replace(/<script\b[^>]*>[\s\S]*?<\/script\b[^>]*>/gi, (s) => /^<script[^>]*>/i.exec(s)![0]);
  return [...markup.matchAll(/\s(?:href|src)="([^"]*)"/g), ...h.matchAll(/url\((?!["']?data:)["']?([^"')]+)["']?\)/g)].map((m) => unesc(m[1]!)).filter((u) => !/^(data:|mailto:|tel:|#)/.test(u));
};

/** Answered by the Worker's entry (worker/src/index.ts) before or after the page router: Ask, the relay's /health, the hourly checks, the pilot form's sign-in. */
const ELSEWHERE = /^\/(?:ask|health|status\.json|auth\/pilot\/(?:google|microsoft|github)\/start)$/;

describe("every address a public page names", () => {
  it("answers something other than 404, resolved from the page's own address", () => {
    const dead: string[] = [];
    for (const p of paths) for (const u of new Set(named(html[p]!))) {
      const to = new URL(u, `${SITE_URL}${p}`);
      if (to.origin !== SITE_URL || isTryEngineRequest("GET", to.pathname) || ELSEWHERE.test(to.pathname)) continue;
      const res = get(to.pathname + to.search);
      if (!res || res.status >= 400) dead.push(`${p}: ${u} -> ${to.pathname}`);
    }
    expect(dead).toEqual([]);
  }, 60_000); // every link of every public page: past 5 seconds on a busy machine

  it("absoluteLinks leaves a full address, a fragment and data alone", () => {
    expect(absoluteLinks('<a href="home"><a href="#x"><a href="https://a.test/"><a href="mailto:a@b.test"><img src="data:x"><i>url(assets/a.woff2)</i>'))
      .toBe('<a href="/home"><a href="#x"><a href="https://a.test/"><a href="mailto:a@b.test"><img src="data:x"><i>url(/assets/a.woff2)</i>');
  });

  it("no public page is an orphan: each is linked in the body of another one", () => {
    const linked = new Set<string>();
    for (const p of paths) for (const m of html[p]!.slice(html[p]!.indexOf("<body")).matchAll(/<a\b[^>]*\shref="([^"#]+)/g)) {
      const to = new URL(unesc(m[1]!), `${SITE_URL}${p}`);
      if (to.origin === SITE_URL && to.pathname !== p) linked.add(to.pathname);
    }
    expect(paths.filter((p) => !linked.has(p))).toEqual([]);
  });
});

describe("a Dutch page", () => {
  const dutch = ["/nl", "/nl/antwoorden", "/answers/betaald-op-vals-rekeningnummer", "/answers/terugbelformulier-nieuw-rekeningnummer", "/answers/dubbele-factuur-voorkomen", "/answers/mag-ai-agent-facturen-betalen", "/nl/over-ons", "/nl/cookies", "/nl/aanvaardbaar-gebruik", "/nl/kwetsbaarheid-melden", "/answers/ai-agent-facturen-veilig-betalen", "/answers/leverancier-nieuw-rekeningnummer"];
  it("has its header, its menu and its footer in Dutch, and says Dutch in its root element", () => {
    for (const p of dutch) {
      const h = html[p]!, t = seen(h);
      expect({ p, root: /^<!doctype html>\s*<html lang="nl"/i.test(h) }).toEqual({ p, root: true });
      for (const w of ["Naar de inhoud", "Voor bedrijven", "Inloggen", "Probeer je facturen", "Alle pagina's", "Wat is echt?", "Purser is software, geen bank. Alleen testgeld", "Jouw gegevens"]) expect({ p, w, in: t.includes(w) }).toEqual({ p, w, in: true });
      for (const w of ["Skip to content", "For companies", "Log in", "Try your invoices", "All pages", "What's real?", "software, not a bank", "Your data", "Test money only", "formerly Metal"]) expect({ p, w, in: t.includes(w) }).toEqual({ p, w, in: false });
    }
  });
  it("an English page keeps the English ones", () => {
    for (const w of ["Skip to content", "For companies", "Log in", "All pages"]) expect(seen(html["/home"]!)).toContain(w);
  });
});

describe("pages in two languages", () => {
  it("name each other, themselves and x-default (the English one), in the head and in the sitemap; no other page names any", () => {
    for (const p of paths) {
      const g = hreflangGroupOf(p), head = html[p]!.slice(0, html[p]!.indexOf("</head>"));
      const got = Object.fromEntries([...head.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map((m) => [m[1], m[2]]));
      const want = g ? { en: `${SITE_URL}${g.en}`, nl: `${SITE_URL}${g.nl}`, "x-default": `${SITE_URL}${g.en}` } : {};
      expect({ p, got }).toEqual({ p, got: want });
      const entry = SITEMAP_XML.split("<url>").find((u) => u.includes(`<loc>${SITE_URL}${p}</loc>`))!;
      expect({ p, map: Object.fromEntries([...entry.matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]])) }).toEqual({ p, map: want });
    }
    expect(HREFLANG_GROUPS.map((g) => g.nl)).toEqual(expect.arrayContaining(["/nl", "/nl/antwoorden", "/answers/mag-ai-agent-facturen-betalen", "/nl/over-ons", "/nl/cookies", "/nl/aanvaardbaar-gebruik", "/nl/kwetsbaarheid-melden", "/answers/ai-agent-facturen-veilig-betalen", "/answers/leverancier-nieuw-rekeningnummer"]));
    expect(hreflangGroupOf("/proof")).toBeNull();
  });
});

describe("what the head says is what the page says", () => {
  it("every question and answer in a FAQPage stands on the page", () => {
    let n = 0;
    for (const p of paths) for (const m of html[p]!.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      for (const node of [JSON.parse(m[1]!)].flat() as { "@type": string; mainEntity?: { name: string; acceptedAnswer: { text: string } }[] }[]) {
        if (node["@type"] !== "FAQPage") continue;
        // The fold's own word stands between an answer's first sentence and the rest.
        const t = seen(html[p]!).replace(/ (More|Meer) /g, " ");
        for (const q of node.mainEntity!) { n++; expect({ p, q: q.name, on: t.includes(q.name.replace(/\s+/g, " ")), a: t.replace(/ ([.,;:)])/g, "$1").includes(q.acceptedAnswer.text.replace(/\s+/g, " ")) }).toEqual({ p, q: q.name, on: true, a: true }); }
      }
    }
    expect(n).toBeGreaterThan(10);
  });

  it("no title or description claims a partnership, unless it says there is none; none names a partner programme", () => {
    for (const p of paths) {
      const head = html[p]!.slice(0, html[p]!.indexOf("</head>"));
      const says = [/<title>([^<]*)/, /<meta name="description" content="([^"]*)/, /<meta property="og:title" content="([^"]*)/, /<meta property="og:description" content="([^"]*)/].map((r) => unesc(r.exec(head)?.[1] ?? ""));
      for (const s of says) expect({ p, s, claims: /partner/i.test(s.replace(/no partnership/gi, "")) }).toEqual({ p, s, claims: false });
    }
  });

  it("every description fits a search result (165 characters)", () => {
    const long = paths.map((p) => [p, unesc(/<meta name="description" content="([^"]*)/.exec(html[p]!)![1]!).length] as const).filter(([, n]) => n > 165);
    expect(long).toEqual([]);
  });

  it("every indexable path is in this list, by its canonical address", () => {
    expect(new Set(INDEXABLE_PATHS.map((p) => (p === "/" ? "/home" : p)))).toEqual(new Set(paths));
  });
});
