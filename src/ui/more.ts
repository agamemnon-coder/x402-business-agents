// The site's pages, for its navigation (21 Dec 2026, the owner's new design: "For companies, Security, Proof, Docs, Start a
// pilot"; a real menu on phones). One list for both navigations (src/redesign/ui.ts `header`, src/ui/nav.ts `navHtml`), so
// the two cannot drift apart. The menu is a <details> element: it opens and closes without any script.

export type MoreKey = "cloud" | "agents" | "proof" | "negotiate" | "pricing" | "security" | "docs" | "books" | "privacy" | "business" | "status" | "airwallex" | "metal" | "visa" | "claude" | "t0";

export interface MoreLink {
  key: MoreKey;
  label: string;
  /** Relative, like every link on the pages; a page one level down makes its links absolute itself. */
  href: string;
  group: "product" | "partner";
  /** Shown in the header's row. */
  tab?: true;
  /**
   * false: this page is not in the site yet, so no menu and no footer links to it. A link to an address the site does
   * not serve fails test/site-v4.test.ts (every internal link answers) and, the other way round, a served page that the
   * menu leaves out fails the same test. Remove the flag in the commit that registers the page.
   */
  built?: false;
}



/** Purser Cloud's demo deployment (12 Nov; its own database, so no company or passkey of the portal, LOGIN_URL, exists there), its MCP address for Claude, and the demo company's public, read-only
 * connector token (cloud/src/auth.ts DEMO_CONNECTOR_TOKEN; test/cloud-claude.test.ts keeps the two the same). */
export const PURSER_CLOUD_URL = "https://purser-try.max-31b.workers.dev/";
export const PURSER_CLOUD_MCP = `${PURSER_CLOUD_URL}mcp`;
export const DEMO_CONNECTOR_TOKEN = "purser-demo-read-only";

/**
 * Every page the navigation knows, in its order. The header shows three (`tab`): For companies, Security, Docs, then Log in
 * and the one button, Try the demo (24 Dec 2026; the design is of 21 Dec). The rest is one tap away: in the phone's menu and
 * in the footer. Partner names as text, never a logo. Purser Cloud is not listed beside Log in: they are one door (24 Dec 2026).
 */
export const MORE_LINKS: readonly MoreLink[] = [
  { key: "business", label: "For companies", href: "business", group: "product", tab: true },
  { key: "security", label: "Security", href: "security", group: "product", tab: true },
  { key: "docs", label: "Docs", href: "docs", group: "product", tab: true },
  { key: "proof", label: "Proof", href: "proof", group: "product" },
  { key: "agents", label: "For AI agents", href: "for-agents", group: "product" },
  { key: "books", label: "Books", href: "books", group: "product" },
  { key: "privacy", label: "Privacy", href: "privacy", group: "product" },
  { key: "airwallex", label: "Airwallex", href: "airwallex", group: "partner" },
  { key: "metal", label: "Alta", href: "alta", group: "partner" },
  { key: "visa", label: "Visa", href: "visa", group: "partner" },
];

/** The pages of the menu that are not in the header's row: the phone's menu lists them after the row's own four. */
export const moreLinks = (): MoreLink[] => MORE_LINKS.filter((l) => l.built !== false && !l.tab);
export const tabLinks = (): MoreLink[] => MORE_LINKS.filter((l) => l.built !== false && l.tab);

/** A page's own key, as it tells the navigation where it is. */
export type PageKey = "home" | "watch" | "try" | "runs" | MoreKey;
/** The header item a page marks: its own, when it is one of the four; no other page marks anything. */
export const menuItemOf = (page: string | null): MoreKey | null => MORE_LINKS.find((l) => l.key === page && l.tab)?.key ?? null;

/**
 * The trial at /pilot, on the visitor's own invoices. Two words kept apart: the trial there
 * is seven days in the sandbox; "a pilot" is 30 days under a written agreement, and is booked on /business.
 */
export const PILOT_PATH = "/pilot";
const PILOT_LABEL = "Try your invoices";
/** The header's one button and every page's way on (24 Dec 2026, the owner): the working demo, no account needed. The trial above stays in the footer. */
export const DEMO_PATH = "/try/full";
export const DEMO_LABEL = "Try the demo";
export const MENU_LABEL = "Menu";
/** Purser Cloud's sign-in (21 Dec 2026, the owner: "Log in" beside the pilot). */
export const LOGIN_URL = "https://app.purseragent.com/";
/**
 * Where Purser Cloud runs, in one statement for every page, document and agent file (12 Nov, jury check; 22 Dec 2026:
 * app.purseragent.com is public since 16 December). test/claims-true.test.ts holds each place to it.
 */
export const CLOUD_RUNS_LINE = "Purser Cloud runs at app.purseragent.com for pilots, on test money, with no real-money rail.";
export const CLOUD_PREVIEW_LINE = `${CLOUD_RUNS_LINE} Its hands-on demo runs at purser-try.max-31b.workers.dev/try: test companies, test money on a simulated bank. No customer uses it yet.`;
export const LOGIN_LABEL = "Log in";

/** The header's own words on a page drawn in Dutch; "Purser", the partners' names and Purser Cloud stay as they are. */
const HEADER_NL: Readonly<Record<string, string>> = {
  "For companies": "Voor bedrijven", Security: "Beveiliging", Docs: "Documentatie", Proof: "Bewijs", "For AI agents": "Voor AI-agents", Books: "Boeken",
  [PILOT_LABEL]: "Probeer je facturen", [DEMO_LABEL]: "Probeer de demo", [LOGIN_LABEL]: "Inloggen", "Skip to content": "Naar de inhoud", "Purser, home": "Purser, home", Main: "Hoofdmenu",
};
/** A word of the header in the page's language: English is the word itself, so an English page is what it was. */
export const headerWord = (word: string, lang: "en" | "nl" = "en"): string => (lang === "nl" ? HEADER_NL[word] ?? word : word);

/**
 * The phone's menu, the same markup in both navigations: a <details>, so it opens and closes without any script, by
 * touch, mouse or keyboard. Home and the header's four first, then the other pages. The list scrolls when it is taller
 * than the screen; tabindex="-1" keeps that scrolling box out of the Tab order (Firefox gives a scrollable box a stop of
 * its own, so Tab from the open menu landed on the box, not on Home: CI, 22 Dec 2026), while its links stay in it.
 */
export function menuHtml(current: string | null = null, /** A link's address on another origin (src/redesign/ui.ts HeaderLinks); its own href without. */ hrefOf: (key: string, href: string) => string = (_k, h) => h, lang: "en" | "nl" = "en"): string {
  const a = (key: string, href: string, label: string) => `<a href="${hrefOf(key, href)}"${key === current ? ' aria-current="page"' : ""}>${headerWord(label, lang)}</a>`;
  return `<details class="pmore"><summary>${MENU_LABEL}</summary><div class="pmenu" tabindex="-1">${a("home", "home", "Home")}${tabLinks().map((l) => a(l.key, l.href, l.label)).join("")}<hr>${moreLinks().map((l) => a(l.key, l.href, l.label)).join("")}<hr>${a("login", LOGIN_URL, LOGIN_LABEL)}${a("try", DEMO_PATH, DEMO_LABEL)}</div></details>`;
}

/** The menu's style, shared by both navigations; drawn on phones and narrow tablets only (the row has everything else). */
export const MENU_CSS = `.pmore { display: none; position: relative; flex: none; margin: 0; }
.pmore > summary { list-style: none; display: inline-flex; align-items: center; justify-content: center; height: 46px; padding: 0 20px; border-radius: 12px; box-shadow: inset 0 0 0 1.5px currentColor; color: var(--text, #17181b); font: 640 16px/1 var(--font, system-ui, sans-serif); cursor: pointer; }
.pmore > summary::-webkit-details-marker { display: none; }
.pmore > summary:focus-visible, .pmenu a:focus-visible { outline: 3px solid var(--text, #17181b); outline-offset: 2px; }
.pmenu { position: absolute; right: 0; top: calc(100% + 10px); z-index: 60; width: min(320px, calc(100vw - 40px)); max-height: calc(100vh - 90px); overflow: auto; padding: 10px; border-radius: 16px; background: var(--card, var(--surface, #fff)); border: 1.5px solid var(--text, #17181b); }
.pmenu a { display: flex !important; align-items: center; min-height: 46px; padding: 0 14px !important; border-radius: 10px !important; text-decoration: none !important; font: 560 17px/1.3 var(--font, system-ui, sans-serif) !important; color: var(--text, #17181b) !important; background: none; }
.pmenu a:hover, .pmenu a[aria-current="page"] { background: var(--raise, rgba(127,127,127,.12)); }
.pmenu hr { width: auto; height: 0; margin: 8px 14px; border: 0; border-top: 1px solid var(--line, var(--border, rgba(127,127,127,.25))); }
@media (max-width: 860px) { .pmore { display: block; } }`;
