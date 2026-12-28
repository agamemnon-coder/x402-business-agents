// The agents' payment cards as art (23 Nov, the owner: "give it logos instead of pictograms… cards that you can connect
// with your phone, and the designs like the one I was going to have in Apple Wallet, and give different ones to each, and
// also customizable for companies"). One card per agent, credit-card shaped. Since 24 Dec 2026 the white card of the site's
// Visa scene (the owner chose it): flat paper, a ribbon of fine coloured lines as on a banknote, no chip, and in ink the agent's
// name, its last four (never more) and Visa in text only (review, 21 Nov: no Visa mark). Its status and honesty label
// stand under it, its limits on its back.
//
// Shared by the console's Agents page (cloud/src/agentWallet.ts draws it with el()) and the phone's read-only card view
// (cloud/src/agentPhoneCard.ts draws it on the server, every value escaped). The design is cosmetic only: a preset per
// agent, the company's colour, its initials or a small logo. Nothing here touches money.

import { ICONS } from "../../src/ui/icons.js";

/** The designed presets a company picks from, per agent. "brand" is painted in the company's own colour. */
export const CARD_PRESETS = ["aurora", "lagoon", "midnight", "ember", "graphite", "rose", "citrus", "sky", "bullion", "brand"] as const;
export type CardPreset = (typeof CARD_PRESETS)[number];
export const PRESET_NAMES: Record<CardPreset, { en: string; nl: string }> = {
  aurora: { en: "Aurora", nl: "Aurora" }, lagoon: { en: "Lagoon", nl: "Lagune" }, midnight: { en: "Midnight", nl: "Middernacht" },
  ember: { en: "Ember", nl: "Gloed" }, graphite: { en: "Graphite", nl: "Grafiet" }, rose: { en: "Rose", nl: "Roos" },
  citrus: { en: "Citrus", nl: "Citrus" }, sky: { en: "Sky", nl: "Lucht" }, bullion: { en: "Bullion", nl: "Goud" }, brand: { en: "Company colour", nl: "Bedrijfskleur" },
};
/** Each design's inks along the ribbon (drawn by cloud/src/cardArtBuild.ts): the ribbon's shape is the agent's, its inks are
 *  the design's; aurora holds Purser's four (src/ui/railScenes.ts, on paper). "brand" is one ink, the company's colour. */
export const CARD_INKS: Readonly<Record<string, readonly string[]>> = {
  aurora: ["#1f3fd6", "#7429cf", "#cc1f73", "#007f78"], lagoon: ["#007f78", "#0b76a8", "#1f3fd6"], midnight: ["#15308f", "#1f3fd6", "#7429cf"],
  ember: ["#b4450f", "#cc1f73", "#7429cf"], graphite: ["#46596a", "#0b1c2c", "#5b7183"], rose: ["#cc1f73", "#a3278f", "#7429cf"],
  citrus: ["#4d7c0f", "#0f7a4a", "#007f78"], sky: ["#0b76a8", "#1f3fd6", "#0b76a8"], bullion: ["#8a6414", "#b4450f", "#8a6414"],
};
/** Each agent its own design until the company picks another (cloud/src/agentRoster.ts ids). */
export const DEFAULT_STYLE: Record<string, CardPreset> = {
  sourcing: "aurora", checker: "graphite", payer: "ember", treasury: "midnight", support: "lagoon",
  dispute_desk: "rose", x402_desk: "citrus", controller: "sky", books: "bullion",
};
/** The agents whose money moves on chain under an Alta mandate (the roster's own words say so). */
export const ALTA_AGENTS = ["sourcing", "x402_desk"] as const;

/** The company's card design, as stored and as sent. */
export interface CardDesign { v: 1; color: string | null; initials: string | null; logo: string | null; styles: Record<string, CardPreset> }
export const EMPTY_DESIGN: CardDesign = { v: 1, color: null, initials: null, logo: null, styles: {} };

const HEX = /^#[0-9a-f]{6}$/i;
const INITIALS = /^[A-Z0-9]{1,3}$/;
/** A logo as a data URL: PNG, JPEG or WebP only (never SVG), base64, at most LOGO_MAX bytes decoded. */
export const LOGO_MAX = 48 * 1024;
const LOGO = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const MAGIC: Record<string, (b: string) => boolean> = {
  png: (b) => b.startsWith("\x89PNG\r\n\x1a\n"), jpeg: (b) => b.startsWith("\xff\xd8\xff"), webp: (b) => b.startsWith("RIFF") && b.slice(8, 12) === "WEBP",
};
export function validLogo(s: unknown): string | null {
  if (typeof s !== "string" || s.length > Math.ceil((LOGO_MAX * 4) / 3) + 40) return null;
  const m = LOGO.exec(s);
  if (!m) return null;
  let head: string;
  try { head = atob(m[2]!.slice(0, 24)); } catch { return null; }
  const bytes = Math.floor((m[2]!.length * 3) / 4) - (m[2]!.endsWith("==") ? 2 : m[2]!.endsWith("=") ? 1 : 0);
  return bytes <= LOGO_MAX && MAGIC[m[1]!]!(head) ? s : null;
}
/** A design from anything (a stored row, a request): what is not valid is dropped, never kept. */
export function cleanDesign(x: unknown): CardDesign {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const styles: Record<string, CardPreset> = {};
  if (o.styles && typeof o.styles === "object") {
    for (const [k, v] of Object.entries(o.styles as Record<string, unknown>).slice(0, 40)) {
      if (/^[a-z0-9_]{1,40}$/.test(k) && typeof v === "string" && (CARD_PRESETS as readonly string[]).includes(v)) styles[k] = v as CardPreset;
    }
  }
  return {
    v: 1,
    color: typeof o.color === "string" && HEX.test(o.color) ? o.color.toLowerCase() : null,
    initials: typeof o.initials === "string" && INITIALS.test(o.initials) ? o.initials : null,
    logo: validLogo(o.logo),
    styles,
  };
}
/** The company's mark until it sets its own: its name's first letter, as the console's company chip shows it. */
export function initialsOf(name: string): string {
  const m = /[A-Za-z0-9]/.exec(name);
  return (m ? m[0]! : "P").toUpperCase();
}
/** A colour light enough that the card's words go dark on it. */
export function isLight(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255) > 0.45;
}
export const styleOf = (d: CardDesign, agent: string): CardPreset => d.styles[agent] ?? DEFAULT_STYLE[agent] ?? "graphite";
/** "claude-haiku-5-5" → "Haiku 5.5". */
export const modelShort = (m: string): string => m.replace(/^claude-([a-z]+)-(\d+)-(\d+).*$/, (_, n: string, a: string, b: string) => `${n.charAt(0).toUpperCase()}${n.slice(1)} ${a}.${b}`);

/** Purser's mark, the feather (src/ui/icons.ts, as the console's header draws it): on every card until the company sets
 * its own initials or logo (21 Nov, Max: "blue with gold and the Purser logo, sleek"). Paths only, drawn as DOM or SVG. */
export const FEATHER_D: readonly string[] = (ICONS.feather ?? []).map(([, a]) => a.d).filter((d): d is string => typeof d === "string");
export const FEATHER_SVG = `<svg class="ac-pf" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${FEATHER_D.map((d) => `<path d="${d}"/>`).join("")}</svg>`;

/** The card's look (24 Dec 2026, the owner: "for the cards use this one"): white paper and one engraved ribbon. The
 * ribbon's shape is the agent's (Sourcing's, Treasury's, Support's, and one for any other); its inks are the design's
 * (CARD_INKS). Top right stands Purser, or the company's own initials or logo; VISA in text only (review, 21 Nov: no Visa
 * mark). Every shape is drawn once per page (CARD_ART_DEFS, made by cloud/src/cardArtBuild.ts, no randomness) and a card is
 * a few <use> of them and its own words. The honesty label stays under the card, never on it. A frozen card goes grey. An
 * agent with no card gets an empty place, never a drawn card. */
export { CARD_ART_DEFS } from "./agentCardArt.gen.js";
/** Each agent's ribbon; any other agent the common one. */
export const RELIEF: Readonly<Record<string, "leaves" | "sea" | "night">> = { sourcing: "leaves", treasury: "sea", support: "night" };
export const reliefOf = (agent: string): string => RELIEF[agent] ?? "lines";
/** A long name gets smaller letters, so that it never runs into the mark at the right. */
export const nameSize = (n: string): number => Math.min(22, Math.round(2500 / Math.max(1, n.length)) / 5);
const FONT = "Mona Sans,Inter,Helvetica Neue,Arial,sans-serif";
/** The card's art as markup (the phone's page and the site; the console draws the same with DOM nodes): every value escaped
 *  by the caller's esc. mark: the company's logo (a data URL, checked by validLogo) or initials, else Purser's name.
 *  frozen: grey over the art. net: what stands where the network does, VISA in letters unless the caller says other. month: its limit a month, as
 *  the console's card says it. */
export function cardSvg(o: { agent: string; name: string; last4: string; logo: string | null; initials: string | null; frozen?: boolean; net?: string; style?: CardPreset; month?: { amount: string; words: string } | null }, esc: (s: string) => string): string {
  const rel = reliefOf(o.agent);
  const style = o.style ?? DEFAULT_STYLE[o.agent] ?? "graphite";
  const mark = o.logo ? `<image class="ac-mark" href="${esc(o.logo)}" x="296" y="24" width="100" height="36" preserveAspectRatio="xMaxYMid meet"/>`
    : o.initials ? `<text class="ac-mark" x="396" y="50" text-anchor="end" font-family="${FONT}" font-weight="650" font-size="20" fill="#0b1c2c">${esc(o.initials)}</text>`
      : `<use class="ac-pf" href="#pc-word"/>`;
  return `<svg class="ac-art" viewBox="0 0 428 270" aria-hidden="true" focusable="false"><use href="#pc-ground"/>`
    + `<use class="ac-rel" href="#pc-rel-${rel}" stroke="url(#pc-i-${style})"/>`
    + (o.frozen ? `<use class="ac-frost" href="#pc-frost"/>` : "") + mark
    + `<text class="ac-name" x="32" y="50" font-family="${FONT}" font-weight="680" font-size="${nameSize(o.name)}" fill="#0b1c2c" text-rendering="geometricPrecision">${esc(o.name)}</text>`
    + (o.month ? `<text class="ac-amt" x="30" y="200" font-family="${FONT}" font-weight="720" font-size="36" letter-spacing="-1" fill="#0b1c2c">${esc(o.month.amount)}<tspan font-size="17" font-weight="560" letter-spacing="0" fill="#46596a" dx="8">${esc(o.month.words)}</tspan></text>` : "")
    + `<text class="ac-num" x="32" y="236" font-family="${FONT}" font-weight="620" font-size="20" letter-spacing=".6" fill="#0b1c2c">•••• ${esc(o.last4)}</text>`
    + (o.net ? `<text class="ac-net txt" x="396" y="236" text-anchor="end" font-family="${FONT}" font-weight="560" font-size="17" fill="#46596a">${esc(o.net)}</text>`
      : `<text class="ac-net txt" x="396" y="236" text-anchor="end" transform="skewX(-10)" transform-origin="396 236" font-family="Arial Black,${FONT}" font-weight="900" font-size="22" letter-spacing=".4" fill="#0b1c2c">VISA</text>`)
    + `<use href="#pc-frame"/></svg>`;
}
/** The back as markup: what the card may do, as words on the same paper. */
export function cardBackHtml(title: string, facts: readonly (readonly [string, string])[], foot: string, esc: (s: string) => string): string {
  return `<span class="pcbk"><svg class="ac-art" viewBox="0 0 428 270" aria-hidden="true" focusable="false"><use href="#pc-back"/></svg><span class="pcbk-b"><span class="pcbk-h">${esc(title)}</span>`
    + facts.map(([k, v]) => `<span class="pcbk-r"><span>${esc(k)}</span><b>${esc(v)}</b></span>`).join("") + `<span class="pcbk-f">${esc(foot)}</span></span></span>`;
}
/** A card that turns over without a script (the phone's page, the site): a checkbox and its label; the back's words are
 *  the checkbox's description, so a screen reader has them without turning anything. id: one per page. */
export function turnCardHtml(o: { id: string; front: string; back: string; label: string; facts: readonly (readonly [string, string])[] }, esc: (s: string) => string): string {
  return `<div class="pcard"><input class="pcard-c" type="checkbox" id="${o.id}" aria-label="${esc(o.label)}" aria-describedby="${o.id}-d"><label class="pcard-b" for="${o.id}"><span class="pcard-in" aria-hidden="true">${o.front}${o.back}</span></label>`
    + `<span class="pcard-sr" id="${o.id}-d">${esc(o.facts.map(([k, v]) => `${k}: ${v}.`).join(" "))}</span></div>`;
}
/** Where a card would be, when there is none: an empty place in a card's shape, never a card. */
export const noCardHtml = (words: string, esc: (s: string) => string): string => `<div class="nocard">${FEATHER_SVG}<span>${esc(words)}</span></div>`;
export const CARD_ART_CSS = `
.pc-defs { position: absolute; width: 0; height: 0; overflow: hidden; }
${/* The company's own colour as the ribbon's one ink. */""}
.acard.p-brand .ac-rel { stroke: var(--brand); }
.acard { --brand: #007f78;
  position: relative; isolation: isolate; overflow: hidden; display: block; width: 100%; max-width: 420px; aspect-ratio: 1.586; border-radius: 4.2%/6.7%; background: #fff; color: #0b1c2c; }
.acard .ac-art, .pcbk .ac-art { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
${/* A place for a card that does not exist yet: a dashed outline in a card's shape, never a card. */""}
.nocard { display: grid; place-content: center; justify-items: center; gap: 10px; box-sizing: border-box; width: 100%; max-width: 420px; aspect-ratio: 1.586; padding: 16px; border: 1.5px dashed currentColor; border-radius: 4.2%/6.7%; color: var(--muted, #9ca3af); text-align: center; font-size: 15px; line-height: 1.4; }
.nocard svg { width: 30px; height: 30px; stroke-width: 1.2; opacity: .75; }
@media (prefers-reduced-motion: reduce) { .acard, .acard .ac-bar > span { transition: none; } .acard { transform: none; } }
`;
/** The card as an object: it leans to the pointer and turns to its back; no light on it and no shadow under it. It goes
 *  on the page after the console's look (cloud/src/consoleLook.ts). */
export const CARD_LIVE_CSS = `
.pcard { position: relative; width: 100%; max-width: 420px; container-type: inline-size; perspective: 1200px; }
.pcard-b { display: block; width: 100%; margin: 0; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; border-radius: 4.2%/6.7%; -webkit-tap-highlight-color: transparent; }
.pcard-c { position: absolute; width: 1px; height: 1px; margin: 0; opacity: 0; }
.pcard-b:focus-visible, .pcard-c:focus-visible + .pcard-b { outline: 3px solid var(--accent, #3fd0bf); outline-offset: 4px; }
.pcard-in { display: grid; transform-style: preserve-3d; transform: rotateX(var(--rx, 0deg)) rotateY(calc(var(--turn, 0deg) + var(--ry, 0deg))); transition: transform .6s cubic-bezier(.3,.7,.2,1); }
.pcard.lit .pcard-in { transition-duration: .12s; } .pcard.lit.turning .pcard-in { transition-duration: .6s; }
.pcard-b[aria-pressed="true"] .pcard-in, .pcard-c:checked + .pcard-b .pcard-in { --turn: 180deg; }
.pcard .acard, .pcbk { grid-area: 1 / 1; -webkit-backface-visibility: hidden; backface-visibility: hidden; }
.pcbk { position: relative; isolation: isolate; overflow: hidden; display: block; width: 100%; max-width: 420px; aspect-ratio: 1.586; border-radius: 4.2%/6.7%; background: #fff; color: #0b1c2c; transform: rotateY(180deg); }
.pcbk-b { position: absolute; inset: 25% 8% 7%; display: flex; flex-direction: column; gap: 1.6cqw; font-size: clamp(12px, 4cqw, 16px); line-height: 1.25; }
.pcbk-h { font-weight: 650; } .pcbk-r { display: flex; justify-content: space-between; gap: 12px; } .pcbk-r > span { flex: none; color: #46596a; } .pcbk-r b { min-width: 0; font-weight: 600; text-align: right; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.pcbk-f { margin-top: auto; color: #46596a; }
.pcard-sr { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (prefers-reduced-motion: reduce) { .pcard-in, .pcard.lit .pcard-in, .pcard.lit.turning .pcard-in { transition: none; } }
@media (forced-colors: active) { .acard, .pcbk, .nocard { border: 1px solid CanvasText; } }
`;
