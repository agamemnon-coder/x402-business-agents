// /press (15 Dec 2026, the owner: "build the 3× winner line and /press"): everything a journalist needs on one page,
// in the site kit's look. The award, its figures and the quotes come from the committed record of Airwallex's
// announcement (./awards.ts, docs/evidence/airwallex-hackathon-2026.json); the honesty line says test money and no
// customers, as the rest of the site does. One script since 20 Dec 2026: the network ground behind the header
// (./netGround.ts, src/ui/netGlobe.ts); the rest of the page only links.
import { esc, icon, page } from "./ui.js";
import { KIT_CSS, headHtml, heroHtml } from "./siteKit.js";
import { NET_GROUND_CSS, NET_GROUND_JS, netGroundHtml } from "./netGround.js";
import { AWARDS, AWARDS_RECORD, LEAD_QUOTE, PRESS_PATH, prizeText } from "./awards.js";
import { SITE_URL } from "../ui/siteUrl.js";

/** Where the press writes: an address on Purser's own domain, routed to the founder (Cloudflare Email Routing). */
export const PRESS_EMAIL = "press@purseragent.com";
const REPO = "https://github.com/agamemnon-coder/x402-business-agents";
/** Who built Purser, as the page's facts say it (the only page that names a person). */
export const BUILT_BY = { name: "Max Geurtsen", line: "an International Business student at Rotterdam Business School, the Netherlands", school: "Rotterdam Business School" } as const;

/**
 * /press's own JSON-LD (21 Dec 2026, search: the founder and the awards findable): the person who built Purser, as the
 * facts below name him, and the awards, each tied to Airwallex's announcement (the committed record's source). The site's
 * shared nodes (src/redesign/seoHead.ts) take the founder and the awards into Purser's Organization on this page only.
 */
export function pressJsonLd(site = SITE_URL): Record<string, unknown>[] {
  const a = AWARDS, founder = `${site}${PRESS_PATH}#founder`, year = a.source.published.slice(0, 4);
  return [
    { "@context": "https://schema.org", "@type": "Organization", founder: { "@id": founder }, award: a.awards.map((x) => `${x}, ${a.event} ${year}`),
      subjectOf: { "@type": "BlogPosting", headline: a.source.title, url: a.source.url, datePublished: a.source.published, publisher: { "@type": "Organization", name: "Airwallex" } } },
    { "@context": "https://schema.org", "@type": "Person", "@id": founder, name: BUILT_BY.name, description: `Built Purser; ${BUILT_BY.line}.`,
      affiliation: { "@type": "EducationalOrganization", name: BUILT_BY.school }, worksFor: { "@id": `${site}/#organization` } },
  ];
}

const CSS = `${KIT_CSS}${NET_GROUND_CSS}
main.sk.pr-press { padding-bottom: 72px; }
.pr-press > .wrap > .pp-sec:first-child { margin-top: 8px; }
.pp-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; margin: 0; }
.pp-facts > div { padding: 18px 20px; border-radius: 18px; }
.pp-facts dt { color: var(--muted); font-size: 13px; letter-spacing: .04em; text-transform: uppercase; margin: 0 0 6px; }
.pp-facts dd { margin: 0; font-size: 17px; line-height: 1.45; }
.pp-sec { margin-top: 56px; }
.pp-quote { margin: 0; padding: 22px 24px; border-radius: 18px; border-left: 3px solid var(--sk-blue); }
.pp-quote p { margin: 0 0 10px; font-size: 18px; line-height: 1.55; }
.pp-quote footer { color: var(--muted); font-size: 14px; }
.pp-quote + .pp-quote { margin-top: 14px; }
.pp-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.pp-list li { display: flex; gap: 12px; align-items: center; padding: 14px 16px; border-radius: 14px; }
.pp-list .i { color: var(--sk-pale); flex: none; }
.pp-honest { margin-top: 28px; color: var(--muted); font-size: 14.5px; }
`;

export function pressPage(): string {
  const a = AWARDS;
  const facts: [string, string][] = [
    ["Awards", a.awards.join(", ")],
    ["Prize", `${prizeText()} across ${a.awards.length} of the ${a.award_categories} award categories, the most of the ${a.winning_teams} winning teams`],
    ["Event", `${a.event}, announced by Airwallex on ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(a.source.published))}; ${a.build_phase_teams} teams built in its final phase`],
    ["Judges", `From ${a.judges_from.join(", ")}`],
    ["What Purser does", "AI agents pay a company's supplier invoices within the CFO's limits; above a limit, the CFO signs the exact terms with Face ID, and one cent changed afterwards means nothing is paid"],
    ["Who", `Built by ${BUILT_BY.name}, ${BUILT_BY.line}`],
  ];
  const quotes = [LEAD_QUOTE, ...a.quotes.filter((q) => q.startsWith("Purser,") || q.startsWith("Purser used"))];
  const links: [string, string, string][] = [
    ["external-link", a.source.url, "Airwallex's announcement of the winners"],
    ["play", `${SITE_URL}/try`, "Try Purser yourself, with test money"],
    ["file-check", `${SITE_URL}/proof`, "The proof: every figure with its record"],
    ["database", REPO, "The code, open on GitHub"],
    ["feather", `${REPO}/tree/main/docs/assets/brand`, "Logo and brand files"],
  ];
  const hero = heroHtml({ eyebrow: "Press", h1: `Purser won ${a.awards.length} awards at the ${a.event}.`, lead: `${a.awards.join(", ")}: ${prizeText()}, the most of the ${a.winning_teams} winning teams.`, actions: [{ href: `mailto:${PRESS_EMAIL}`, label: PRESS_EMAIL, primary: true, icon: "mail" }, { href: a.source.url, label: "The announcement", icon: "external-link" }] });
  const body = `<main class="sk pr-press">${netGroundHtml(hero, "Press")}<div class="wrap">
<section class="pp-sec" aria-labelledby="pp-facts">${headHtml("Facts", "In short", "", "pp-facts")}
<dl class="pp-facts">${facts.map(([k, v]) => `<div class="sk-card"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl></section>
<section class="pp-sec" aria-labelledby="pp-said">${headHtml("Airwallex wrote", "In the announcement", "", "pp-said")}
${quotes.map((q) => `<blockquote class="pp-quote sk-card" cite="${esc(a.source.url)}"><p>${esc(q)}</p><footer>${esc(a.source.author)}</footer></blockquote>`).join("\n")}</section>
<section class="pp-sec" aria-labelledby="pp-links">${headHtml("Material", "Links and files", "", "pp-links")}
<ul class="pp-list">${links.map(([i, href, label]) => `<li class="sk-card">${icon(i, 18)}<a href="${esc(href)}">${esc(label)}</a></li>`).join("")}</ul>
<p class="pp-honest">${esc("Test money only: Purser runs in sandboxes and on a testnet, and has no customers yet. The first 30-day pilots with companies are open now.")} <a href="/business#pilot">${esc("Request a pilot")}</a></p></section>
</div></main>`;
  return page({
    title: "Press", path: PRESS_PATH, tab: null, css: CSS, body, js: NET_GROUND_JS, stage: false, flow: { invite: false }, jsonLd: [{ "@context": "https://schema.org", "@type": "WebPage" }, ...pressJsonLd()],
    description: `Purser won ${a.awards.join(", ")} at the ${a.event} (${prizeText()}). Facts, quotes, links and the press contact.`,
    source: `Source: ${AWARDS_RECORD} (Airwallex's announcement, quoted), src/redesign/press.ts.`,
    real: ["Real: the awards and figures as Airwallex announced them on 15 December 2026. Test money only; no customers yet."],
  });
}
