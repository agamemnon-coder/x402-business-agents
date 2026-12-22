// The one navigation every older (template) page carries, the same items as the redesign's header (src/redesign/ui.ts):
// the four pages, Start a pilot, and the phone's menu (src/ui/more.ts, one list for both). Put into each page by
// src/servers/dashboard.ts before the page's CSP hash is taken. Colours come from the page's own tokens, with fallbacks
// for pages that name them differently.

import { LOGIN_LABEL, LOGIN_URL, MENU_CSS, PILOT_LABEL, PILOT_PATH, menuHtml, menuItemOf, tabLinks } from "./more.js";

export type NavKey = "home" | "watch" | "try" | "proof" | "cloud" | "business" | "security" | "docs" | "overview" | "metal" | "dashboard" | "live" | "demo" | "month" | "lab" | "visa" | "airwallex" | "claude";

/** Which item a detail page sits under: the recorded runs and the dashboard are Proof's. */
const ITEM_OF: Partial<Record<NavKey, NavKey>> = { watch: "proof", live: "proof", demo: "proof", dashboard: "proof", month: "proof", lab: "proof" };

/** The navigation, with the current item marked. */
export function navHtml(current: NavKey | null, id?: string, cls?: string): string {
  const on = menuItemOf(current ? ITEM_OF[current] ?? current : null);
  return `<nav class="${cls ? `${cls} ` : ""}pnav"${id ? ` id="${id}"` : ""} aria-label="Main">${tabLinks().map((l) => `<a href="${l.href}" data-nav="${l.key}"${l.key === on ? ' class="on" aria-current="page"' : ""}>${l.label}</a>`).join("")}<a href="${LOGIN_URL}" data-nav="login">${LOGIN_LABEL}</a></nav><a class="pnav-pilot" href="${PILOT_PATH}">${PILOT_LABEL}</a>${menuHtml(on)}`;
}

/** The redesign's row (src/redesign/ui.ts), the same on every page; colours from the page's own tokens. */
export const NAV_CSS = `.pnav { display: flex !important; align-items: center; gap: 28px !important; flex-wrap: nowrap !important; margin-left: auto !important; background: none !important; border: 0 !important; padding: 0 !important; overflow: visible !important; -webkit-mask-image: none !important; mask-image: none !important; width: auto !important; }
.pnav > a { display: inline-flex !important; align-items: center; min-height: 44px; padding: 0 !important; text-decoration: none; color: var(--text, #17181b) !important; background: none !important; font: 560 16px/1.2 "Mona Sans", Inter, system-ui, sans-serif !important; white-space: nowrap; }
.pnav > a:hover, .pnav > a.on { color: var(--text, #17181b) !important; }
.pnav-pilot { display: inline-flex; align-items: center; flex: none; height: 46px; padding: 0 20px; border-radius: 12px; background: var(--text, #17181b); color: var(--bg, #fff) !important; text-decoration: none; font: 600 16px/1 Inter, system-ui, sans-serif; white-space: nowrap; }
${MENU_CSS}
@media (max-width: 860px) { header.top nav.pnav.pnav { display: none !important; } .pnav-pilot { margin-left: auto; } }`;

/** Purser's mark (a feather), the same on every page's brand. */
const MARK = '<span class="mark"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z"/><path d="M16 8 2 22"/><path d="M17.5 15H9M20.2 10.5h-6.7"/></svg></span>';

/** One header for every page (design review, 1 Nov): the same height, gutter, brand and order, whatever each page's own
 *  stylesheet said; it wins by selector weight (header.top), so each page keeps its own extra chips and buttons. */
export const TOP_CSS = `header.top { position: relative; z-index: 50; display: flex; align-items: center; flex-wrap: nowrap; gap: 12px 28px; min-height: 72px; height: auto; padding: 0 max(32px, calc((100% - 1200px) / 2 + 32px)) !important; background: var(--bg, var(--surface, #fff)); border: 0; }
header.top .brand { display: inline-flex; align-items: center; gap: 10px; min-height: 44px; font: 650 21px/1 "Mona Sans", Inter, system-ui, sans-serif; letter-spacing: 0; color: var(--text, #17181b); text-decoration: none; white-space: nowrap; }
header.top .brand .mark { width: 30px; height: 30px; border-radius: 9px; background: var(--text, #17181b); color: var(--bg, #fff); display: inline-grid; place-items: center; flex: none; }
header.top .brand .mark svg { width: 16px; height: 16px; }
@media (max-width: 860px) { header.top { min-height: 64px; padding: 0 18px !important; gap: 8px 12px; } }
@media (max-width: 560px) { header.top button.real { min-height: 44px; } header.top .pnav-pilot { display: none; } header.top > :last-child { margin-left: auto; } }`;

/** Replaces a page's own navigation with the shared one and adds its style (before the page's CSP hash is taken). */
export function withNav(page: string, current: NavKey | null): string {
  const nav = /<nav\b[^>]*>[\s\S]*?<\/nav>/;
  if (!nav.test(page)) throw new Error("the page has no navigation to replace");
  // The page's own id and class stay, so its layout rules (a row of its own on phones) still apply.
  const id = /<nav\b[^>]*\bid="([^"]+)"/.exec(page)?.[1];
  const cls = /<nav\b[^>]*\bclass="([^"]+)"/.exec(page)?.[1];
  return page.replace(nav, () => navHtml(current, id, cls))
    // The same mark in every brand: pages that drew a plain square get the feather.
    .replace(/(<a class="brand"[^>]*>)<i><\/i>/, (_m, a: string) => `${a}${MARK}`)
    .replace("</style>", () => `${NAV_CSS}\n${TOP_CSS}\n</style>`);
}
