// The site's footer navigation: one quiet multi-column list of every public page, the same on each page built by
// src/redesign/ui.ts `footer`. Only addresses the site serves (test/footer-nav.test.ts asks the Worker's router for each
// one and wants a 200), absolute so they work at any depth. Not /watch: the replay stays out of every navigation
// (src/config/film.ts WATCH_IN_MENU). The binding legal pages (/terms, /dpa,
// /pilot-agreement, /service-levels, /nl/voorwaarden) are not listed here: they are served only once the Worker has
// PURSER_LEGAL_ENTITY, and then the Worker fills them into the Legal column's region (src/lib/legalEntity.ts
// "footlegal"). The public policies (acceptable use, responsible disclosure, cookies) are listed always (21 Dec 2026).
// A <nav> with a heading per column; no script.

import { legalRegion } from "../lib/legalEntity.js";
import { LOGIN_URL } from "./more.js";

export const REPO_URL = "https://github.com/agamemnon-coder/x402-business-agents";

export interface FooterColumn { id: string; title: string; links: readonly [href: string, label: string][] }

export const FOOTER_COLUMNS: readonly FooterColumn[] = [
  { id: "product", title: "Product", links: [["/home", "Home"], ["/business", "For companies"], ["/faq", "Questions"], [LOGIN_URL, "Purser Cloud"], ["/books", "Books"]] },
  { id: "proof", title: "Proof and trust", links: [["/proof", "Proof"], ["/security", "Security"], ["/trust", "Trust"], ["/status", "Status"], ["/security#not-finished", "What isn't finished"], ["/verify", "Verify a receipt"], ["/rob", "Try to rob Purser"], ["/bank-check", "The bank's check"], ["/fraud-test", "The fraud test"], ["/runs", "Runs"]] },
  { id: "partners", title: "Built on", links: [["/airwallex", "Airwallex"], ["/alta", "Alta"], ["/visa", "Visa"], ["/claude", "Claude"], ["/connections", "All connections"], ["/partners/airwallex", "For Airwallex"]] },
  { id: "developers", title: "Developers", links: [["/docs", "Docs"], ["/answers", "Answers"], ["/for-agents", "For AI agents"], ["/try/full", "The full demo"], ["/llms.txt", "llms.txt"], ["/.well-known/agent-card.json", "Agent card"], ["/.well-known/mcp.json", "MCP card"], [REPO_URL, "GitHub"]] },
  { id: "legal", title: "Legal", links: [["/legal", "Legal"], ["/privacy-statement", "Privacy statement"], ["/privacy", "Privacy in detail"], ["/ai", "How we use AI"], ["/disclaimer", "Disclaimer"], ["/subprocessors", "Subprocessors"], ["/retention", "Data retention"], ["/incidents", "Incidents"], ["/acceptable-use", "Acceptable use"], ["/responsible-disclosure", "Responsible disclosure"], ["/cookies", "Cookies"], ["/.well-known/security.txt", "security.txt"]] },
  { id: "company", title: "Company", links: [["/about", "About"], ["/press", "Press"], ["/pilot", "Try your invoices"], ["/pilot-scope", "Pilot scope"], ["/business#pilot", "Book a pilot"], ["/one-pager", "One-pager"], ["/nl", "Nederlands"]] },
];

/**
 * The same list in Dutch, for a page with a Dutch version (22 Dec 2026, /pilot): the titles by column, the labels by
 * address. A name stays a name and is not listed; test/footer-nav.test.ts wants every other label here.
 */
const NL_TITLES: Readonly<Record<string, string>> = { product: "Product", proof: "Bewijs en vertrouwen", partners: "Gebouwd op", developers: "Ontwikkelaars", legal: "Juridisch", company: "Bedrijf" };
export const FOOTER_NL: Readonly<Record<string, string>> = {
  "/home": "Start", "/business": "Voor bedrijven", "/faq": "Vragen", "/books": "Boeken", "/proof": "Bewijs", "/security": "Beveiliging", "/trust": "Vertrouwen", "/status": "Status", "/security#not-finished": "Wat nog niet af is",
  "/verify": "Controleer een bon", "/rob": "Probeer Purser te beroven", "/bank-check": "De controle van de bank", "/fraud-test": "De fraudetest", "/runs": "Runs", "/connections": "Alle koppelingen", "/partners/airwallex": "Voor Airwallex", "/docs": "Documentatie", "/answers": "Antwoorden", "/for-agents": "Voor AI-agents", "/try/full": "De volledige demo",
  "/legal": "Juridisch", "/privacy-statement": "Privacyverklaring", "/privacy": "Privacy in detail", "/ai": "Hoe wij AI gebruiken", "/disclaimer": "Disclaimer", "/subprocessors": "Subverwerkers", "/retention": "Bewaartermijnen", "/incidents": "Incidenten", "/acceptable-use": "Toegestaan gebruik", "/responsible-disclosure": "Kwetsbaarheid melden",
  "/cookies": "Cookies", "/about": "Over ons", "/press": "Pers", "/pilot": "Probeer je facturen", "/pilot-scope": "Wat de pilot omvat", "/business#pilot": "Vraag een pilot aan", "/one-pager": "Eén pagina", "/nl": "Nederlands",
};
/** The pages with a Dutch version of their own: the Dutch footer leads there (24 Dec 2026). */
export const FOOTER_NL_PAGES: Readonly<Record<string, string>> = { "/about": "/nl/over-ons", "/answers": "/nl/antwoorden", "/privacy-statement": "/nl/privacy", "/ai": "/nl/ai", "/disclaimer": "/nl/disclaimer", "/cookies": "/nl/cookies", "/acceptable-use": "/nl/aanvaardbaar-gebruik", "/responsible-disclosure": "/nl/kwetsbaarheid-melden" };
export type FooterLang = "en" | "nl";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The columns as one <nav>; the Legal column ends with the region the Worker fills with /terms and /dpa once they are live. */
export function footerNavHtml(lang: FooterLang = "en"): string {
  const nl = lang === "nl";
  const a = ([href, english]: readonly [string, string]) => {
    const label = (nl && FOOTER_NL[href]) || english;
    const out = /^https?:/.test(href);
    return `<li><a class="flink" href="${esc((nl && FOOTER_NL_PAGES[href]) || href)}"${href === "/nl" ? ' hreflang="nl" lang="nl"' : ""}${out ? ' target="_blank" rel="noopener"' : ""}>${esc(label)}${out ? " ↗" : ""}</a></li>`;
  };
  return `<nav class="fnav" aria-label="${nl ? "Voettekst" : "Footer"}">${FOOTER_COLUMNS.map((c) => `<div class="fcol"><h2 class="fh" id="f-${c.id}">${esc((nl && NL_TITLES[c.id]) || c.title)}</h2><ul aria-labelledby="f-${c.id}">${c.links.map(a).join("")}${c.id === "legal" ? legalRegion("footlegal") : ""}</ul></div>`).join("")}</nav>`;
}

/** The footer's style: one quiet row, the full list of pages and "What's real?" folded, the page's own tokens in both themes. */
export const FOOTER_NAV_CSS = `footer.foot { padding: 34px 0 46px; color: var(--muted); font-size: 15px; }
footer.foot .wrap { display: grid; gap: 4px; }
footer.foot a { color: inherit; text-decoration: none; }
footer.foot a:hover { color: var(--text); text-decoration: underline; text-underline-offset: 4px; }
.tnote { margin-top: 40px; margin-bottom: 40px; color: var(--muted); font-size: 14px; }
footer.foot .frow, footer.foot .fbottom { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 0 26px; }
footer.foot .frow > :first-child { margin-right: auto; }
footer.foot .frow > *, footer.foot .fbottom > * { display: inline-flex; align-items: center; min-height: 44px; }
footer.foot .fnav { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); gap: 28px 24px; padding: 12px 0 24px; }
footer.foot .fcol { min-width: 0; }
:root footer.foot .fh { margin: 0 0 4px; font-size: 15px; line-height: 1.5; letter-spacing: 0; font-stretch: 100%; color: var(--text); }
footer.foot .fnav ul { list-style: none; margin: 0; padding: 0; display: grid; }
footer.foot .fnav a.flink { display: inline-flex; align-items: center; min-height: 34px; overflow-wrap: anywhere; }
footer.foot code { font-size: 14px; margin-left: .35em; }
details.real > summary { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; cursor: pointer; list-style: none; color: var(--text); }
details.real > summary::-webkit-details-marker { display: none; }
details.real > summary::after { content: ""; width: 7px; height: 7px; margin-left: 4px; border: solid currentColor; border-width: 0 2px 2px 0; transform: translateY(-2px) rotate(45deg); }
details.real[open] > summary::after { transform: translateY(2px) rotate(225deg); }
details.real .pop { margin: 4px 0 16px; max-width: 72ch; }
details.real .yd { display: flex; flex-wrap: wrap; gap: 0 24px; margin: 8px 0 0; } details.real .yd a { display: inline-flex; align-items: center; min-height: 44px; color: var(--text); text-decoration: underline; text-underline-offset: 4px; }
details.real .pop ul { margin: 0; padding-left: 18px; display: grid; gap: 6px; }
@media (max-width: 820px) { footer.foot .frow > :first-child { flex-basis: 100%; } footer.foot .fnav { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px 16px; } footer.foot .fnav a.flink { min-height: 44px; } }`;
