// The agents' payment cards as art (23 Nov, the owner: "give it logos instead of pictograms… cards that you can connect
// with your phone, and the designs like the one I was going to have in Apple Wallet, and give different ones to each, and
// also customizable for companies"). One card per agent, credit-card shaped. Since 27 Nov the Obsidian build (Max chose it), since
// 24 Dec in the site's own night: the agent's own relief under one band of light, a silver medallion with the engraved pen, the
// chip, the agent's name and the last four (never more) in silver and Visa in text only (review, 21 Nov: no Visa mark);
// its status, spend and honesty label sit under it, its limits on its back, and the marks for what it runs on are in its Details.
//
// Shared by the console's Agents page (cloud/src/agentWallet.ts draws it with el()) and the phone's read-only card view
// (cloud/src/agentPhoneCard.ts draws it on the server, every value escaped). The design is cosmetic only: a preset per
// agent, the company's colour, its initials or a small logo. Nothing here touches money.

import { FAMILY } from "../../src/ui/family.js";
import { ICONS } from "../../src/ui/icons.js";

/** The designed presets a company picks from, per agent. "brand" is painted in the company's own colour. */
export const CARD_PRESETS = ["aurora", "lagoon", "midnight", "ember", "graphite", "rose", "citrus", "sky", "bullion", "brand"] as const;
export type CardPreset = (typeof CARD_PRESETS)[number];
export const PRESET_NAMES: Record<CardPreset, { en: string; nl: string }> = {
  aurora: { en: "Aurora", nl: "Aurora" }, lagoon: { en: "Lagoon", nl: "Lagune" }, midnight: { en: "Midnight", nl: "Middernacht" },
  ember: { en: "Ember", nl: "Gloed" }, graphite: { en: "Graphite", nl: "Grafiet" }, rose: { en: "Rose", nl: "Roos" },
  citrus: { en: "Citrus", nl: "Citrus" }, sky: { en: "Sky", nl: "Lucht" }, bullion: { en: "Bullion", nl: "Goud" }, brand: { en: "Company colour", nl: "Bedrijfskleur" },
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

/** The card's look: the Obsidian build (27 Nov: "darker and sleeker") in the theme of the site and the portal (24 Dec,
 * the owner: "make the card theme like the one we have now"). Night blue, with the seal's thin guilloche in the ground.
 * Each agent's own relief (Sourcing's leaves, Treasury's sea, Support's night sky; a guilloche rosette for any other),
 * faint over the whole card and brighter where one diagonal band of light crosses it. A silver medallion at the centre
 * holds the homepage's pen, engraved (or the company's own initials or logo); bright metal only there, on
 * the small flat chip and the tracked wordmark; the agent's name and the last four in silver, VISA in text only
 * (review, 21 Nov: no Visa mark). Every shape is drawn once per page (CARD_ART_DEFS, generated with fixed seeds by
 * cloud/src/cardArtBuild.ts) and a card is a few <use> of them and its own words. The status, the month against its
 * limit and the honesty label stay under the card, never on it. A preset is the agent's accent: a faint tint in the
 * medallion. A frozen card has frost over its metal. An agent with no card gets an empty place, never a drawn card. */
export { CARD_ART_DEFS } from "./agentCardArt.gen.js";
/** Each agent's relief; any other agent the engraved line field. */
export const RELIEF: Readonly<Record<string, "leaves" | "sea" | "night">> = { sourcing: "leaves", treasury: "sea", support: "night" };
export const reliefOf = (agent: string): string => RELIEF[agent] ?? "lines";
const FONT = "Mona Sans,Inter,Helvetica Neue,Arial,sans-serif";
/** The card's art as markup (the phone's page and the site; the console draws the same with DOM nodes): every value escaped
 *  by the caller's esc. mark: the company's logo (a data URL, checked by validLogo) or initials, else Purser's pen.
 *  frozen: frost over the metal. net: what stands where the network does, VISA in letters unless the caller says other. */
export function cardSvg(o: { agent: string; name: string; last4: string; logo: string | null; initials: string | null; frozen?: boolean; net?: string }, esc: (s: string) => string): string {
  const rel = reliefOf(o.agent);
  const mark = o.logo ? `<image class="ac-mark" href="${esc(o.logo)}" x="182" y="88" width="64" height="80" preserveAspectRatio="xMidYMid meet" clip-path="url(#pc-mo)"/>`
    : o.initials ? `<text class="ac-mark" x="214" y="136" text-anchor="middle" font-family="${FONT}" font-weight="600" font-size="22" letter-spacing="2" fill="url(#pc-ch)">${esc(o.initials)}</text>`
      : `<use class="ac-pf" href="#pc-quill"/>`;
  return `<svg class="ac-art" viewBox="0 0 428 270" aria-hidden="true" focusable="false"><use href="#pc-ground"/>`
    + `<g mask="url(#pc-fade)"><use href="#pc-rel-${rel}" opacity=".2"/><g mask="url(#pc-band)"><use href="#pc-rel-${rel}" opacity=".75"/></g></g>`
    + `<use href="#pc-medal"/>${mark}<use href="#pc-frame"/><use href="#pc-word"/><use href="#pc-chip" x="34" y="110"/>`
    + (o.frozen ? `<use class="ac-frost" href="#pc-frost"/>` : "")
    + `<text class="ac-num" x="34" y="212" font-family="${FONT}" font-weight="500" font-size="15" letter-spacing="2.4" fill="url(#pc-pw)">•••• ${esc(o.last4)}</text>`
    + `<text class="ac-name" x="34" y="234" font-family="${FONT}" font-weight="600" font-size="9" letter-spacing="1.8" fill="url(#pc-pw)">${esc(o.name.toUpperCase())}</text>`
    + (o.net ? `<text class="ac-net txt" x="394" y="234" text-anchor="end" font-family="${FONT}" font-weight="600" font-size="9" letter-spacing="1.6" fill="url(#pc-vs)">${esc(o.net.toUpperCase())}</text>`
      : `<text class="ac-net txt" x="394" y="234" text-anchor="end" transform="skewX(-10)" transform-origin="394 234" font-family="Arial Black,${FONT}" font-weight="900" font-size="17" letter-spacing=".6" fill="url(#pc-vs)">VISA</text>`)
    + `<use href="#pc-sheen"/></svg>`;
}
/** The back as markup: what the card may do, as words on the same metal. */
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
.pc-tint { fill: var(--acc, #000); fill-opacity: .1; }
.acard { --brand: #007f78; --acc: #8fa3c8;
  position: relative; isolation: isolate; overflow: hidden; display: block; width: 100%; max-width: 420px; aspect-ratio: 1.586; border-radius: 4.2%/6.7%; background: ${FAMILY.dark.ground}; color: #e8ecf5; }
.acard .ac-art, .pcbk .ac-art { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.acard.p-aurora { --acc: #8fa4c7; }
.acard.p-lagoon { --acc: #7fb5ad; }
.acard.p-midnight { --acc: #8fa3c8; }
.acard.p-ember { --acc: #c49a7a; }
.acard.p-graphite { --acc: #a3a8b0; }
.acard.p-rose { --acc: #c48f9b; }
.acard.p-citrus { --acc: #a9b87f; }
.acard.p-sky { --acc: #86aecb; }
.acard.p-bullion { --acc: #c9b27a; }
.acard.p-brand { --acc: var(--brand); }
${/* A place for a card that does not exist yet: a dashed outline in a card's shape, never a card. */ ""}
.nocard { display: grid; place-content: center; justify-items: center; gap: 10px; box-sizing: border-box; width: 100%; max-width: 420px; aspect-ratio: 1.586; padding: 16px; border: 1.5px dashed currentColor; border-radius: 4.2%/6.7%; color: var(--muted, #9ca3af); text-align: center; font-size: 15px; line-height: 1.4; }
.nocard svg { width: 30px; height: 30px; stroke-width: 1.2; opacity: .75; }
@media (prefers-reduced-motion: reduce) { .acard, .acard .ac-bar > span { transition: none; } .acard { transform: none; } }
`;
/** The card as an object: its shadow, the light that falls over it where the pointer is, and the turn to its back. Kept
 *  apart from CARD_ART_CSS because the console's look (cloud/src/consoleLook.ts flatten) takes light and shadow out of
 *  every view: this is a drawing's, and goes on the page after the look. */
export const CARD_LIVE_CSS = `
.pcard { position: relative; width: 100%; max-width: 420px; container-type: inline-size; perspective: 1200px; }
.pcard-b { display: block; width: 100%; margin: 0; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; border-radius: 4.2%/6.7%; -webkit-tap-highlight-color: transparent; }
.pcard-c { position: absolute; width: 1px; height: 1px; margin: 0; opacity: 0; }
.pcard-b:focus-visible, .pcard-c:focus-visible + .pcard-b { outline: 3px solid var(--accent, #3fd0bf); outline-offset: 4px; }
.pcard-in { display: grid; transform-style: preserve-3d; transform: rotateX(var(--rx, 0deg)) rotateY(calc(var(--turn, 0deg) + var(--ry, 0deg))); transition: transform .6s cubic-bezier(.3,.7,.2,1); }
.pcard.lit .pcard-in { transition-duration: .12s; } .pcard.lit.turning .pcard-in { transition-duration: .6s; }
.pcard-b[aria-pressed="true"] .pcard-in, .pcard-c:checked + .pcard-b .pcard-in { --turn: 180deg; }
.pcard .acard, .pcbk { grid-area: 1 / 1; -webkit-backface-visibility: hidden; backface-visibility: hidden; box-shadow: 0 1px 2px rgba(0,0,0,.35), 0 18px 30px -18px rgba(0,0,0,.7), inset 0 0 0 .5px rgba(214,232,240,.34); }
.pcbk { position: relative; isolation: isolate; overflow: hidden; display: block; width: 100%; max-width: 420px; aspect-ratio: 1.586; border-radius: 4.2%/6.7%; background: ${FAMILY.dark.ground}; color: #e8e9ec; transform: rotateY(180deg); }
.pcbk-b { position: absolute; inset: 25% 8% 7%; display: flex; flex-direction: column; gap: 1.6cqw; font-size: clamp(12px, 4cqw, 16px); line-height: 1.25; }
.pcbk-h { font-weight: 600; color: ${FAMILY.dark.ink}; } .pcbk-r { display: flex; justify-content: space-between; gap: 12px; } .pcbk-r > span { flex: none; color: ${FAMILY.dark.soft}; } .pcbk-r b { min-width: 0; font-weight: 600; text-align: right; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.pcbk-f { margin-top: auto; color: ${FAMILY.dark.soft}; }
${/* The light: a soft pool where the pointer is, a breath of teal at its edge; from the upper left while the card has the focus. */ ""}
.ac-shine { position: absolute; inset: 0; pointer-events: none; opacity: 0; transition: opacity .35s; background: radial-gradient(58cqw 46cqw at var(--mx, 24%) var(--my, 12%), rgba(255,255,255,.3), rgba(63,208,191,.13) 42%, transparent 72%); mix-blend-mode: screen; }
.pcard.lit .ac-shine, .pcard-b:focus-visible .ac-shine, .pcard-c:focus-visible + .pcard-b .ac-shine { opacity: 1; }
.pcard-sr { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (prefers-reduced-motion: reduce) { .pcard-in, .pcard.lit .pcard-in, .pcard.lit.turning .pcard-in, .ac-shine { transition: none; } }
@media print { .pcard .acard, .pcbk { box-shadow: none; } .ac-shine { display: none; } }
@media (forced-colors: active) { .acard, .pcbk, .nocard { border: 1px solid CanvasText; } }
`;
