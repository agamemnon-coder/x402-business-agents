// The integrations band (Max, 21 Nov: "Logos of the companies you can integrate with, as a moving band, on the homepage
// (and on /docs), showing that you can work with them"). One row of marks, each on its own white tile in both themes, the
// file as it is on record (src/ui/logos/README.md, docs/evidence/logo-permissions.md): never filtered or recoloured. It
// drifts sideways on a loop; for a reader who prefers less motion it stands still and wraps. Every name here is a
// connection Purser Cloud's hub lists (cloud/src/connections.ts, docs/integrations/README.md), and the line under the
// band says that each one carries its own label there (live, sandbox, testnet, a format export or built): the band
// shows who Purser connects to, the hub how far each connection goes. Visa and T:0 stay as text (no mark on file for
// T:0; Visa's mark is shown nowhere on Purser's own art, the decision of 14 Nov, since 21 Nov on Connections too).
// 21 Nov (Max): only the connections with a recorded run stay in the band (Airwallex, Alta, Visa via Airi, Claude, T:0, Moneybird, Purser's MCP server); Visa and T:0 stay text.

import { BRAND_LOGOS } from "../../cloud/src/brandLogos.gen.js";
import { ASSET_VERSIONS, versioned, type VersionedAsset } from "../ui/assetVersions.js";
import { REPO_BLOB } from "./metalStory.js";
import { esc, icon } from "./ui.js";

/** One mark in the band: a file served at /assets/<file>, or a name as text (no mark on file, or text by decision). */
export interface BandItem { name: string; file?: string; /** A wordmark: it says the name itself, so no text beside it. */ wordmark?: boolean; w?: number; h?: number }

/** The brand files the band serves at /assets/brand-<key>.svg: the very drawings of Purser Cloud's Connections page. */
const BRAND_KEYS = ["chatgpt", "claude", "cursor", "vscode", "gemini", "mcp", "xero", "quickbooks", "exact", "moneybird", "odoo", "slack", "teams", "whatsapp", "gmail", "zapier", "make", "python", "typescript"] as const;
type BrandKey = (typeof BRAND_KEYS)[number];
const brandFile = (k: BrandKey) => `brand-${k}.svg`;

/**
 * The band's files, by the name the site serves them at: each the drawing in cloud/src/brandLogos.gen.ts (made by
 * npm run cloud:logos from src/ui/logos/brands/, a Simple Icons file drawn in its brand's colour), as SVG bytes. The
 * page's policy allows images from its own origin only (img-src 'self'), so no data URL.
 */
export function bandLogoFiles(): Record<string, { type: string; body: Buffer }> {
  return Object.fromEntries(BRAND_KEYS.map((k) => {
    const uri = BRAND_LOGOS[k]?.uri ?? "";
    const comma = uri.indexOf(",");
    if (!uri.startsWith("data:image/svg+xml,") || comma < 0) throw new Error(`integrations: no SVG drawing for ${k} in cloud/src/brandLogos.gen.ts`);
    return [brandFile(k), { type: "image/svg+xml", body: Buffer.from(decodeURIComponent(uri.slice(comma + 1)), "utf8") }];
  }));
}

const asset = (f: string) => `assets/${f in ASSET_VERSIONS ? versioned(f as VersionedAsset) : f}`;
/**
 * In the order a reader meets them: the rails, the model, the books, Purser's own MCP server and agent API.
 * 21 Nov (Max): only the connections with a recorded live or sandbox run; every other connection stays on the hub with
 * its label. Each mark is named there (nominative use, no endorsement implied); Visa and T:0 stay text.
 */
export const BAND: readonly BandItem[] = [
  { name: "Airwallex", file: "logo-airwallex.png", wordmark: true, w: 306, h: 42 },
  { name: "Alta (formerly Metal)", file: "logo-alta.svg", wordmark: true, w: 475, h: 250 },
  { name: "Visa · Airwallex Airi" },
  { name: "Claude", file: "logo-claude-slate.svg", wordmark: true, w: 184, h: 40 },
  { name: "T:0" },
  { name: "Moneybird", file: brandFile("moneybird") },
  { name: "Purser MCP server", file: brandFile("mcp") },
];
/** The hub of every connection, each with its label (docs/integrations/README.md). */
export const BAND_HUB = "docs/integrations/README.md";
// Review, 21 Nov: "Connects to (each labelled)", not "Works with" (no partnership read into a mark).
export const BAND_LABEL = "Connects to (each labelled)";
export const BAND_NOTE = "Each connection carries its label: live, sandbox, testnet, export or built.";
export const BAND_LINK = "See every connection";

// A logo with its name written beside it has empty alt (axe image-redundant-alt, 30 Nov); a wordmark keeps its name.
const item = (b: BandItem) => b.file
  ? `<li class="lb-i${b.wordmark ? " wm" : ""}"><img src="${asset(b.file)}" alt="${b.wordmark ? esc(b.name) : ""}"${b.w ? ` width="${b.w}" height="${b.h}"` : ' width="24" height="24"'} decoding="async">${b.wordmark ? "" : `<span>${esc(b.name)}</span>`}</li>`
  : `<li class="lb-i tx"><span>${esc(b.name)}</span></li>`;

/**
 * The band: the list once, as served (without script, or for a reader who prefers less motion, it stands still and
 * wraps). LOGO_BAND_JS adds a second copy, hidden from screen readers, so the loop has no seam, and only then it moves.
 * `note`: the line under it with the link to the hub.
 */
export function logoBandHtml(o: { note?: boolean; label?: string } = {}): string {
  return `<div class="lband" role="group" aria-label="${esc(o.label ?? BAND_LABEL)}">
  <p class="lb-h">${esc(o.label ?? BAND_LABEL)}</p>
  <div class="lb-view"><div class="lb-track"><ul class="lb-row">${BAND.map(item).join("")}</ul></div></div>
  ${o.note === false ? "" : `<p class="lb-note">${esc(BAND_NOTE)} <a href="${esc(`${REPO_BLOB}${BAND_HUB}`)}" target="_blank" rel="noopener">${esc(BAND_LINK)}${icon("external-link", 14)}</a></p>`}
</div>`;
}

/**
 * "Works with", along the foot of Home's first screen (23 Dec 2026, the owner: "something that says works with and then the
 * logos and names"; one name at a time until 25 Dec, which left the line thin). Now every name at once, on one quiet line that
 * stands still. No tile and no wordmarks: each name in the page's own type, with its small mark before it where the drawing on
 * record can stand on the page itself; Airwallex and Alta (wordmarks only), ChatGPT and Visa (the decision of 14 November) are
 * their names. A mark that is all black (`mono`) is white on the dark page. "Every AI that speaks MCP" (23 Dec): Purser speaks
 * the open protocol, so every AI app that does can ask it. The apps named are the ones with a setup of their own
 * (docs/connect-claude.md); how far each one is stands on the page the line opens.
 */
export const WORKS_WITH: readonly (BandItem & { /** All black: white on the dark page. */ mono?: boolean; /** Shorter for the eye; a screen reader hears the whole name. */ shown?: string })[] = [
  { name: "Claude", file: brandFile("claude") },
  { name: "ChatGPT" },
  { name: "Gemini", file: brandFile("gemini") },
  { name: "Cursor", file: brandFile("cursor"), mono: true },
  { name: "VS Code", file: brandFile("vscode") },
  { name: "Every AI that speaks MCP", file: brandFile("mcp"), mono: true, shown: "Any AI with MCP" },
  { name: "Airwallex" },
  { name: "Alta (formerly Metal)", shown: "Alta" },
  { name: "Visa cards" },
  { name: "Moneybird", file: brandFile("moneybird") },
];
/** The whole line is one link, to how far each connection is. */
export function worksWithHtml(href: string): string {
  const hid = (s: string) => `<span class="ww-all">${esc(s)}</span>`, last = WORKS_WITH.length - 1;
  const one = (b: (typeof WORKS_WITH)[number], i: number) => `<span class="ww-i">${b.file ? `<img src="${asset(b.file)}" alt="" width="18" height="18"${b.mono ? ` class="mono"` : ""} decoding="async">` : ""}${b.shown ? `<span aria-hidden="true">${esc(b.shown)}</span>${hid(b.name)}` : esc(b.name)}${hid(i === last ? "." : ",")}</span>`;
  return `<p class="ww"><a class="ww-a" href="${esc(href)}"><span class="ww-h">Works with</span> ${WORKS_WITH.map(one).join(" ")}</a></p>`;
}
export const WORKS_WITH_CSS = `
.ww { margin: 0; font-size: 17px; } .ww-a.ww-a { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 16px; min-height: 60px; color: var(--text); text-decoration: none; border-radius: 6px; } .ww-a:focus-visible { outline: 3px solid var(--text); outline-offset: 3px; } .ww-a:hover .ww-h { text-decoration: underline; text-underline-offset: 4px; }
.ww-h { font-weight: 640; } .ww-all { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.ww-i { position: relative; display: inline-flex; align-items: center; gap: 8px; font-weight: 500; white-space: nowrap; } .ww-i img { width: 18px; height: 18px; object-fit: contain; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .ww-i img.mono { filter: invert(1); } }
:root[data-theme="dark"] .ww-i img.mono { filter: invert(1); }
/* Where the line does not fit, the names follow each other from the left. */
@media (max-width: 1240px) { .ww-a.ww-a { justify-content: flex-start; gap: 0 26px; } .ww-i { min-height: 36px; } }
@media (max-width: 820px) { .ww-a.ww-a { gap: 0 20px; } .ww-i { min-height: 34px; } .ww-h { flex-basis: 100%; margin-bottom: 4px; } }
`;

export const LOGO_BAND_CSS = `
/* The integrations band: white tiles in both themes (each mark as on file), one still list, wrapped and centred. */
.lband { margin: 0; min-width: 0; max-width: 100%; }
.lband .lb-h { margin: 0 0 14px; text-align: center; font-size: 14px; font-weight: 600; color: var(--faint); }
.lb-view { position: relative; overflow: hidden; }
.lb-track { display: flex; width: max-content; }
.lb-row { list-style: none; margin: 0; padding: 0 6px; display: flex; gap: 12px; flex: none; }
.lb-i { flex: none; display: inline-flex; align-items: center; gap: 9px; height: 52px; padding: 0 18px; border-radius: 14px; background: #ffffff; border: 1px solid #e4e7ec; color: #111827; font-size: 16px; font-weight: 600; letter-spacing: -.01em; white-space: nowrap; }
.lb-i img { display: block; height: 22px; width: auto; }
.lb-i.wm img { height: 20px; } .lb-i.wm img[src*="alta"] { height: 26px; }
.lb-i.tx { font-size: 16px; font-weight: 600; }
.lb-note { margin: 16px 0 0; text-align: center; font-size: 14px; color: var(--muted); }
.lb-note a { color: var(--text); font-weight: 600; text-decoration: none; display: inline-flex; align-items: center; gap: 5px; min-height: 44px; }
.lb-note a:hover { text-decoration: underline; }
.lb-track { width: auto; } .lb-row { flex-wrap: wrap; justify-content: center; row-gap: 10px; }

@media (max-width: 640px) { .lb-i { height: 44px; padding: 0 14px; font-size: 14px; border-radius: 12px; } .lb-i img { height: 19px; } .lb-i.wm img { height: 17px; } .lb-row { gap: 10px; } }
`;
