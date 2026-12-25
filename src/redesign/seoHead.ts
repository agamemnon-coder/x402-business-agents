// Every public page's head for search and answer engines (21 Dec 2026, the owner: purseragent.com first when people or
// AI assistants search for Purser, its founder or its category, in English and Dutch). Applied once, when the bundle is
// built (src/relay/assets.ts), to each page of src/lib/siteIndex.ts INDEXABLE_PATHS:
//
//   <title>         the category first, the brand last (src/lib/seo.ts SEO_PAGES)
//   canonical       <link rel="canonical"> and og:url, the page's one address (also sent as a Link header by the Worker)
//   hreflang        a page in English and Dutch names both, and x-default (src/lib/seo.ts HREFLANG_GROUPS)
//   Markdown        <link rel="alternate" type="text/markdown"> to the page's Markdown (src/lib/htmlMarkdown.ts)
//   JSON-LD         one block: the Organization ("Purser", also "Purser AI" and "Purser Agent"), the WebSite, the
//                   SoftwareApplication (FinanceApplication), the page itself and its BreadcrumbList, joined by @id;
//                   the page's own nodes (an FAQ, /press's founder and awards, /for-agents' offer) kept and merged.
//
// Only the <head>'s tags change, never an inline <script> or <style>: the pages' CSP hashes stay valid (test/seo.test.ts
// recomputes them). The JSON-LD is a data block, never run and never hashed. Nothing here is a figure, a rating or a
// customer; the pages' own nodes carry what their records back.

import { canonicalUrl } from "../lib/siteIndex.js";
import { BRAND, BRAND_ALIASES, BRAND_DISAMBIGUATION, HOME_PATH, hreflangLinks, seoPage } from "../lib/seo.js";
import { SITE_URL } from "../ui/siteUrl.js";
import { markdownPath } from "../lib/acceptMarkdown.js";
import { contactPoints } from "./agentDiscovery.js";

const REPO = "https://github.com/agamemnon-coder/x402-business-agents";
const CTX = "https://schema.org";
type Node = Record<string, unknown>;

/** What Purser is, in the words the site's JSON-LD has used since 12 Dec (src/redesign/ui.ts webPageLd). */
export const SOFTWARE_DESCRIPTION = "Agentic banking for a company's money out: AI agents propose payments within the CFO's limits; above a limit the CFO signs the exact terms with a passkey (Face ID). Agent passports, Know Your Agent and agent-to-agent (A2A) checks. Beside the passkey, a second, post-quantum signature where the device can make one. Test money only.";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const ids = (site: string) => ({ org: `${site}/#organization`, website: `${site}/#website`, software: `${site}/#software` });

/**
 * Purser's own profiles elsewhere, which say who the organization is. Only one whose words are true: the LinkedIn page
 * still says "Finalist" and that nothing goes out without Face ID, so it waits until the owner has corrected it
 * (docs/growth/seo-geo.md, 24 Dec 2026).
 */
export const PROFILES: readonly string[] = [REPO];

export function organizationNode(site = SITE_URL): Node {
  return { "@context": CTX, "@type": "Organization", "@id": ids(site).org, name: BRAND, alternateName: [...BRAND_ALIASES], url: site,
    logo: { "@type": "ImageObject", url: `${site}/icon.png` }, sameAs: [...PROFILES], disambiguatingDescription: BRAND_DISAMBIGUATION,
    address: { "@type": "PostalAddress", addressCountry: "NL" }, contactPoint: contactPoints(site) };
}
export function websiteNode(site = SITE_URL): Node {
  return { "@context": CTX, "@type": "WebSite", "@id": ids(site).website, name: BRAND, alternateName: [...BRAND_ALIASES], url: site, inLanguage: ["en", "nl"], publisher: { "@id": ids(site).org } };
}
export function softwareNode(site = SITE_URL): Node {
  return { "@context": CTX, "@type": "SoftwareApplication", "@id": ids(site).software, name: BRAND, alternateName: [...BRAND_ALIASES], applicationCategory: "FinanceApplication",
    applicationSubCategory: "Accounts payable automation with AI agents", operatingSystem: "Web", url: `${site}${HOME_PATH}`, description: SOFTWARE_DESCRIPTION,
    disambiguatingDescription: BRAND_DISAMBIGUATION, publisher: { "@id": ids(site).org }, sameAs: [REPO], subjectOf: [`${site}/llms.txt`, `${site}/for-agents`],
    keywords: "agentic banking, AI agents, accounts payable, supplier invoices, CFO approval, passkey approval, Face ID, post-quantum, ML-DSA-65, Airwallex sandbox" };
}

/** The page's breadcrumb: Home, its parent if it has one, the page. None on Home. */
export function breadcrumbNode(path: string, site = SITE_URL): Node | null {
  const entry = seoPage(path);
  if (!entry || path === "/" || path === HOME_PATH) return null;
  const trail = [HOME_PATH, ...(entry.parent ? [entry.parent] : []), path];
  return { "@context": CTX, "@type": "BreadcrumbList", "@id": `${canonicalUrl(path)}#breadcrumb`,
    itemListElement: trail.map((p, i) => ({ "@type": "ListItem", position: i + 1, name: seoPage(p)?.name ?? p, item: `${site}${p}` })) };
}

const typeOf = (n: Node) => n["@type"];
/** The canonical node, with what the page's own node of the same type adds (keys the canonical node does not have). */
const merged = (base: Node, own: Node[]) => own.reduce<Node>((acc, n) => ({ ...Object.fromEntries(Object.entries(n).filter(([k]) => !(k in acc) && k !== "@context")), ...acc }), base);

/** The page's JSON-LD: the four shared nodes joined by @id, the page's own nodes kept, the breadcrumb. */
export function seoGraph(path: string, own: Node[], o: { title: string; description: string; lang: string }, site = SITE_URL): Node[] {
  const url = canonicalUrl(path), id = ids(site);
  const of = (t: string) => own.filter((n) => typeOf(n) === t);
  const aboutPage = of("AboutPage")[0]; // /about says it is one: the same page node, with the organization as its subject
  const crumb = breadcrumbNode(path, site), changed = of("WebPage")[0]?.dateModified; // only a page that names the day its own words changed (the answers)
  const webPage: Node = { "@context": CTX, "@type": aboutPage ? "AboutPage" : "WebPage", "@id": `${url}#webpage`, url, name: o.title, description: o.description, inLanguage: o.lang, ...(changed ? { dateModified: changed } : {}),
    isPartOf: { "@id": id.website }, about: { "@id": id.software }, publisher: { "@id": id.org }, ...(aboutPage ? { mainEntity: { "@id": id.org } } : {}), ...(crumb ? { breadcrumb: { "@id": crumb["@id"] } } : {}) };
  const rest = own.filter((n) => !["Organization", "WebSite", "SoftwareApplication", "WebPage", "AboutPage", "BreadcrumbList"].includes(String(typeOf(n))))
    .map((n) => ({ "@context": CTX, ...n, ...(typeOf(n) === "FAQPage" ? { "@id": n["@id"] ?? `${url}#faq`, url, inLanguage: n.inLanguage ?? o.lang } : {}) }));
  return [merged(organizationNode(site), of("Organization")), websiteNode(site), merged(softwareNode(site), of("SoftwareApplication")), webPage, ...rest, ...(crumb ? [crumb] : [])];
}

const LD = /<script type="application\/ld\+json">([\s\S]*?)<\/script>\n?/g;
const block = (nodes: Node[]) => `<script type="application/ld+json">${JSON.stringify(nodes).replace(/</g, "\\u003c")}</script>`;

/** A public page's head, made right for search: see the top of this file. Throws for a path that is not a public page. */
export function withSeo(html: string, path: string, site = SITE_URL): string {
  const entry = seoPage(path);
  if (!entry) throw new Error(`${path} is not a public page (src/lib/seo.ts SEO_PAGES)`);
  const m = /<head>[\s\S]*?<\/head>/i.exec(html);
  if (!m) throw new Error(`${path}: the page has no <head>`);
  const url = canonicalUrl(path);
  let head = m[0];
  // The title: the search title, in place of the page's own.
  head = /<title>[^<]*<\/title>/.test(head) ? head.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(entry.title)}</title>`) : head.replace("</head>", () => `<title>${esc(entry.title)}</title>\n</head>`);
  // The description: the page's own, unless the table gives a clearer one (Home).
  if (entry.description) head = head.replace(/<meta name="description" content="[^"]*">/, () => `<meta name="description" content="${esc(entry.description!)}">`);
  const description = (/<meta name="description" content="([^"]*)">/.exec(head)?.[1] ?? "").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  // The canonical address and og:url: exactly one each, the page's own.
  const canon = `<link rel="canonical" href="${esc(url)}">`;
  head = /<link rel="canonical" href="[^"]*">/.test(head) ? head.replace(/<link rel="canonical" href="[^"]*">/, () => canon) : head.replace(/(<meta name="description" content="[^"]*">)/, (d) => `${d}\n${canon}`);
  const ogUrl = `<meta property="og:url" content="${esc(url)}">`;
  if (/<meta property="og:url" content="[^"]*">/.test(head)) head = head.replace(/<meta property="og:url" content="[^"]*">/, () => ogUrl);
  else if (/<meta property="og:description" content="[^"]*">/.test(head)) head = head.replace(/(<meta property="og:description" content="[^"]*">)/, (d) => `${d}\n${ogUrl}`);
  // hreflang: a page in two languages names both, and x-default (the English one).
  const alts = hreflangLinks(path, site);
  if (alts && !/hreflang=/.test(head)) head = head.replace(canon, () => `${canon}\n${alts}`);
  // The page's Markdown, for an agent (the Worker also answers the page's own address with it to Accept: text/markdown).
  if (!/type="text\/markdown"/.test(head)) head = head.replace(canon, () => `${canon}\n<link rel="alternate" type="text/markdown" href="${esc(`${site}${markdownPath(path)}`)}" title="This page in Markdown">`);
  // JSON-LD: the page's own nodes into the one graph.
  const own: Node[] = [...head.matchAll(LD)].flatMap((x) => { const v = JSON.parse(x[1]!) as unknown; return (Array.isArray(v) ? v : [v]) as Node[]; });
  const lang = /<html lang="([^"]+)"/.exec(html)?.[1] ?? entry.lang ?? "en";
  const graph = block(seoGraph(path, own, { title: entry.title, description, lang }, site));
  let placed = false;
  head = head.replace(LD, () => (placed ? "" : ((placed = true), `${graph}\n`)));
  if (!placed) head = head.replace(/(<title>[^<]*<\/title>)/, (t) => `${graph}\n${t}`);
  return html.slice(0, m.index) + head + html.slice(m.index + m[0].length);
}
