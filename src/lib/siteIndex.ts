// Which of the site's pages search engines may index (the owner, 20 Nov: make the public marketing pages findable).
// Until then every answer carried `x-robots-tag: noindex, nofollow` (worker/src/core.ts COMMON_HEADERS, since the relay
// Worker of 29 Oct). Now the public pages below are sent without it, each with its canonical address in a Link header,
// and /robots.txt and /sitemap.xml list them. Everything else keeps noindex: the CFO's dashboard (/ with a query), the
// approval, enrolment and policy pages, /try/sign's test worlds, the installed app, every JSON, script, stylesheet,
// font and image, the redirects and the 404. test/site-index.test.ts holds both lists.

import { LEGAL_ROUTES } from "./legalEntity.js";
import { SITE_URL } from "../ui/siteUrl.js";
import { ABOUT_NL_PATH, ABOUT_PATH, hreflangAlternates } from "./seo.js";
import { SITEMAP_LASTMOD } from "./sitemapLastmod.gen.js";
import { ANSWER_PATHS } from "./answerPaths.js";

/** The Kit 11 agents, each with a public page at /agents/<id> (src/redesign/agents.ts). */
export const AGENT_PAGE_IDS = ["sourcing", "support", "treasury"] as const;

/**
 * The public pages, by path: Home (/ and /home), the four tabs' pages, the pages under "More" and the footer
 * (src/ui/more.ts), the partner pages, and the record pages they link (/runs, /trace, /verify, /status, /airwallex/calls,
 * /agents/<id>). /try is Purser Cloud's page passed on by the site (worker/src/tryEngine.ts); it sends no noindex.
 * /watch plays the published demo since 30 Nov (src/redesign/filmWatch.ts WATCH_VIDEO), so it is listed too; it was a
 * "Film coming" poster, kept out of the index, until then (30 Nov audit).
 */
export const INDEXABLE_PATHS: readonly string[] = [
  "/", "/home", "/watch", "/proof", "/verify", "/rob", "/runs", "/trace",
  "/security", "/docs", "/books", "/status",
  "/airwallex", "/airwallex/calls", "/alta", "/visa", "/claude",
  // 30 Nov audit: the pages under "More" added after 20 Nov (For companies, its printable sheet, Privacy), public too.
  "/business", "/one-pager", "/privacy",
  // 12 Dec 2026: the guide for AI assistants and buying agents (src/redesign/forAgents.ts).
  "/for-agents",
  // 13 Dec 2026 (the owner: easy for agents to find every public page): the partner page for Airwallex and the pilot's scope.
  "/partners/airwallex", "/pilot-scope", "/press",
  // 24 Dec 2026: who makes Purser and why, in English and Dutch (src/redesign/about.ts).
  ABOUT_PATH, ABOUT_NL_PATH,
  // 22 Dec 2026: every connection, each with how far it is (src/redesign/connectionsPage.ts).
  "/connections",
  // 24 Dec 2026: the questions people ask first, in English and Dutch (src/redesign/faqPage.ts).
  "/faq", "/nl/faq",
  // 24 Dec 2026: the bank's own check, by hand (src/redesign/bankCheck.ts).
  "/bank-check",
  // 24 Dec 2026: the fraud test with its mistakes (src/redesign/fraudTest.ts, docs/evals/series.json).
  "/fraud-test",
  "/nl/pers",
  // 16 Dec 2026: the buyer's privacy and security questions (src/redesign/trust.ts).
  "/trust",
  // 21 Dec 2026: the legal pages (src/redesign/legal.ts), each built from its compliance record, and the public policies
  // in English and Dutch (src/lib/legalEntity.ts LEGAL_ROUTES, those not gated).
  ...LEGAL_ROUTES.filter((r) => !r.gated).map((r) => r.path),
  // 21 Dec 2026 (the owner: found in English and Dutch): the Dutch landing page (src/redesign/nl.ts), Home's hreflang pair.
  "/nl",
  // 21 Dec 2026: the answer pages (src/redesign/answers.ts), each from docs/growth/answers/.
  ...ANSWER_PATHS,
  ...AGENT_PAGE_IDS.map((id) => `/agents/${id}`),
];
const INDEXABLE = new Set(INDEXABLE_PATHS);

/** Tags another site or a mail tool adds to a link (24 Dec 2026: "/?utm_source=…" opened the dashboard). They never choose a page. */
const TRACKING = /^(?:utm_[a-z_]+|gclid|gbraid|wbraid|dclid|gad_source|fbclid|msclkid|ttclid|twclid|li_fat_id|igshid|srsltid|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok|ref)$/i;
/** No query, or only such tags. One unknown name and the query may choose a page: false. */
export const onlyTracking = (search: string): boolean => [...new URLSearchParams(search).keys()].every((k) => TRACKING.test(k));

/**
 * May this answer be indexed? Only a public page's own path, and "/" only without a query of its own: "/?dashboard" and
 * the like are the CFO's dashboard (worker/src/core.ts pageResponse). Anything else (a phone page, a test world, an API, an asset) is not.
 */
export function isIndexable(path: string, search = ""): boolean {
  if (!INDEXABLE.has(path)) return false;
  return path !== "/" || onlyTracking(search);
}

/** A public page's one canonical address: Home's is /home (as its <link rel="canonical">, src/redesign/home.ts). */
export function canonicalUrl(path: string): string {
  return `${SITE_URL}${path === "/" ? "/home" : path}`;
}

/**
 * The binding legal pages (src/redesign/legal.ts): public only while the site's Worker has PURSER_LEGAL_ENTITY
 * (src/lib/legalEntity.ts). Without it they answer 404 and are in no list; with it they are indexed and in the sitemap.
 */
export const LEGAL_GATED_PATHS: readonly string[] = LEGAL_ROUTES.filter((r) => r.gated).map((r) => r.path);

/** The pages /sitemap.xml lists: each canonical address once (/ and /home are one page). */
export const SITEMAP_URLS: readonly string[] = [...new Set(INDEXABLE_PATHS.map(canonicalUrl))];

/**
 * /sitemap.xml (sitemaps.org 0.9): the canonical addresses, each with its <lastmod> (the day its renderer last changed,
 * src/lib/sitemapLastmod.gen.ts, `npm run seo:lastmod`) and, for a page in two languages (src/lib/seo.ts HREFLANG_GROUPS), its language alternates (hreflang, as
 * Google reads them in a sitemap: xhtml:link, each page naming every alternate including itself); the binding legal
 * pages (/terms, /dpa) only while they are live.
 */
const alternates = (u: string) => hreflangAlternates(u.slice(SITE_URL.length)).map((h) => `\n    <xhtml:link rel="alternate" hreflang="${h.lang}" href="${SITE_URL}${h.path}"/>`).join("");
export function sitemapXml(legalLive = false): string {
  const urls = legalLive ? [...SITEMAP_URLS, ...LEGAL_GATED_PATHS.map(canonicalUrl)] : SITEMAP_URLS;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urls.map((u) => `  <url><loc>${u}</loc>${SITEMAP_LASTMOD[u] ? `<lastmod>${SITEMAP_LASTMOD[u]}</lastmod>` : ""}${alternates(u)}</url>`),
    "</urlset>",
    "",
  ].join("\n");
}
export const SITEMAP_XML = sitemapXml();

/**
 * The paths no crawler should fetch (RFC 9309): the APIs and webhooks, the CFO's phone pages, /try/sign's test worlds,
 * the installed app, the operators' tools (/tools/admin-key), and the old addresses that only redirect. noindex on each answer stays the real guard.
 */
export const ROBOTS_DISALLOW: readonly string[] = ["/api/", "/hooks/", "/v1/", "/approve/", "/enrol", "/policy", "/try/sign", "/try/verify", "/app$", "/offline", "/go$", "/tools/"];

/**
 * The AI crawlers named in /robots.txt (12 Dec 2026, the owner: half of the traffic is bots; welcome them to the public
 * pages). Each gets the same rules as every crawler: a named group replaces "*" for that crawler (RFC 9309, 2.2.1), so
 * the private paths are disallowed in each group again.
 */
export const AI_CRAWLERS: readonly string[] = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-User", "Claude-SearchBot", "PerplexityBot", "Perplexity-User", "Google-Extended", "Applebot-Extended", "CCBot", "Amazonbot", "meta-externalagent", "DuckAssistBot", "MistralAI-User"];

/**
 * Content Signals (contentsignals.org, Cloudflare; read by its Agent Readiness scan): what crawlers may do with the
 * public pages once fetched, one line in each user-agent group. The owner, 21 Dec 2026: maximum visibility in search
 * and in AI answers, so search=yes and ai-input=yes; ai-train=yes is the owner's choice too.
 */
export const CONTENT_SIGNAL = "Content-Signal: search=yes, ai-input=yes, ai-train=yes";

/** /robots.txt: the content signals, every crawler, then the AI crawlers by name, each with the private paths disallowed; the sitemap named. */
export const ROBOTS_TXT = [
  "# Content Signals (https://contentsignals.org/): search = building a search index and showing links and snippets;",
  "# ai-input = using the content as input to an AI model's answer (grounding, retrieval); ai-train = training or fine-tuning AI models.",
  "# yes allows that use of the public pages. ai-train=yes is the site owner's choice: Purser's public pages may be used to train AI models.",
  "",
  "User-agent: *",
  CONTENT_SIGNAL,
  ...ROBOTS_DISALLOW.map((p) => `Disallow: ${p}`),
  "Allow: /",
  "",
  "# AI assistants and agents: welcome to the public pages. Start at /for-agents, /llms.txt and /facts.json; the agent card is /.well-known/agent-card.json, the MCP card /.well-known/mcp.json, the API catalog /.well-known/api-catalog, how to authenticate /auth.md.",
  ...AI_CRAWLERS.map((ua) => `User-agent: ${ua}`),
  CONTENT_SIGNAL,
  ...ROBOTS_DISALLOW.map((p) => `Disallow: ${p}`),
  "Allow: /",
  "",
  `Sitemap: ${SITE_URL}/sitemap.xml`,
  "",
].join("\n");
