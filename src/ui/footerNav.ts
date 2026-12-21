// The site's footer navigation (21 Dec 2026, the owner: "a much richer footer, full with everything"): one multi-column
// list of every public page, the same on each page built by src/redesign/ui.ts `footer`. Only addresses the site serves
// (test/footer-nav.test.ts asks the Worker's router for each one and wants a 200), absolute so they work at any depth.
// Purser Cloud and the repository are the only links off the site. Not /watch: the replay stays out of every
// navigation (src/config/film.ts WATCH_IN_MENU, test/watch-out-of-menu.test.ts); the hands-on demo is "Try it". The binding legal pages (/terms, /dpa,
// /pilot-agreement, /service-levels, /nl/voorwaarden) are not listed here: they are served only once the Worker has
// PURSER_LEGAL_ENTITY, and then the Worker fills them into the Legal column's region (src/lib/legalEntity.ts
// "footlegal"). The public policies (acceptable use, responsible disclosure, cookies) are listed always (21 Dec 2026).
// A <nav> with a heading per column; no script.

import { legalRegion } from "../lib/legalEntity.js";
import { PURSER_CLOUD_URL } from "./more.js";

export const REPO_URL = "https://github.com/agamemnon-coder/x402-business-agents";

export interface FooterColumn { id: string; title: string; links: readonly [href: string, label: string][] }

export const FOOTER_COLUMNS: readonly FooterColumn[] = [
  { id: "product", title: "Product", links: [["/home", "Home"], ["/business", "For companies"], ["/try", "Try it"], [PURSER_CLOUD_URL, "Purser Cloud"], ["/books", "Books"]] },
  { id: "proof", title: "Proof and trust", links: [["/proof", "Proof"], ["/security", "Security"], ["/trust", "Trust"], ["/status", "Status"], ["/verify", "Verify a receipt"], ["/runs", "Runs"]] },
  { id: "partners", title: "Built on", links: [["/airwallex", "Airwallex"], ["/alta", "Alta"], ["/visa", "Visa"], ["/claude", "Claude"], ["/partners/airwallex", "For Airwallex"]] },
  { id: "developers", title: "Developers", links: [["/docs", "Docs"], ["/for-agents", "For AI agents"], ["/llms.txt", "llms.txt"], ["/.well-known/agent-card.json", "Agent card"], ["/.well-known/mcp.json", "MCP card"], [REPO_URL, "GitHub"]] },
  { id: "legal", title: "Legal", links: [["/legal", "Legal"], ["/privacy", "Privacy"], ["/subprocessors", "Subprocessors"], ["/retention", "Data retention"], ["/incidents", "Incidents"], ["/acceptable-use", "Acceptable use"], ["/responsible-disclosure", "Responsible disclosure"], ["/cookies", "Cookies"], ["/.well-known/security.txt", "security.txt"]] },
  { id: "company", title: "Company", links: [["/press", "Press"], ["/pilot-scope", "Pilot scope"], ["/business#pilot", "Contact"]] },
];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The columns as one <nav>; the Legal column ends with the region the Worker fills with /terms and /dpa once they are live. */
export function footerNavHtml(): string {
  const a = ([href, label]: readonly [string, string]) => {
    const out = /^https?:/.test(href);
    return `<li><a class="flink" href="${esc(href)}"${out ? ' target="_blank" rel="noopener"' : ""}>${esc(label)}${out ? " ↗" : ""}</a></li>`;
  };
  return `<nav class="fnav" aria-label="Footer">${FOOTER_COLUMNS.map((c) => `<div class="fcol"><h2 class="fh" id="f-${c.id}">${esc(c.title)}</h2><ul aria-labelledby="f-${c.id}">${c.links.map(a).join("")}${c.id === "legal" ? legalRegion("footlegal") : ""}</ul></div>`).join("")}</nav>`;
}

/** The footer navigation's style: columns that wrap to two on a phone (360 px), the page's own colour tokens in both themes. */
export const FOOTER_NAV_CSS = `footer.foot .fnav { flex-basis: 100%; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr)); gap: 20px 24px; padding: 22px 0 10px; margin: 8px 0 4px; border-top: 1px solid var(--border); }
footer.foot .fcol { min-width: 0; }
footer.foot .fh { margin: 0 0 6px; font-size: 13px; font-weight: 650; letter-spacing: .08em; text-transform: uppercase; color: var(--text); }
footer.foot .fnav ul { list-style: none; margin: 0; padding: 0; display: grid; }
footer.foot .fnav a.flink { min-height: 36px; overflow-wrap: anywhere; }
footer.foot .fnav a.flink:hover { color: var(--text); }
footer.foot .fbottom { flex-basis: 100%; margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 0 18px; padding-top: 6px; border-top: 1px solid var(--border); }
footer.foot .fbottom > span { display: inline-flex; align-items: center; min-height: 40px; }
@media (max-width: 400px) { footer.foot .fnav { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 14px; } }
@media (max-width: 430px) { footer.foot .fnav a.flink { min-height: 44px; } }`;
