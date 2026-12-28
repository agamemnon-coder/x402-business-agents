// The redesign's design system (design pass, 2 Nov): one set of tokens and components for every public page (agent
// card, rail card, proof card, number tile), in light and dark, base text 17 px. One inline <style> and one inline
// <script> per page, so the pages keep the dashboard's hash-based CSP. Icons are Lucide (src/ui/icons.ts) plus a few
// drawn here in the same style.

import { OPEN_CSS } from "./openLook.js";
import { ALTERNATE_LINKS, withContactPoints } from "./agentDiscovery.js";
import { SITE_BASE_CSS, SITE_LAST_CSS, SITE_TOKENS, siteFontFace } from "../ui/siteLook.js";
import { formerlyMetal } from "../ui/formerly.js";
import { MOTION_CSS } from "../ui/motion.js";
import { withTestnetNote } from "../ui/testnetNote.js";
import { ICONS, type Icon } from "../ui/icons.js";
import { NORTHWIND_LINE, SECOND_APPROVER, WORLD_SETUP } from "../config/brand.js";
import { COMMIT_SLOT, YEAR_SLOT } from "../ui/buildStamp.js";
import { canonicalUrl } from "../lib/siteIndex.js";
import { SITE_URL } from "../ui/siteUrl.js";
import { TAGLINE_LINE, previewTags } from "../ui/meta.js";
import { DEMO_LABEL, DEMO_PATH, LOGIN_LABEL, LOGIN_URL, MENU_CSS, headerWord, menuHtml, menuItemOf, tabLinks, type PageKey } from "../ui/more.js";
import { TOUR_CSS, TOUR_PAGES, tourJs } from "./tour.js";
import { ICON_VERSION } from "../ui/brand/mark.js";
import { ttDefaultJs } from "../ui/trustedTypes.js";
import { AGENT_ICON } from "../ui/agentMark.js";
import { INVITE_CSS, pilotInviteHtml } from "../ui/siteFlow.js";
import { FOOTER_NAV_CSS, FOOTER_NL, footerNavHtml, type FooterLang } from "../ui/footerNav.js";
import { legalRegion } from "../lib/legalEntity.js";
import { TRY_FULL_PATH } from "../lib/tryRedirect.js";

const EXTRA: Record<string, Icon> = {
  // 13 Dec 2026 (the owner: "the robot pictogram looks ugly"): Purser's own four-point agent mark (src/ui/agentMark.ts).
  agent: AGENT_ICON,
  // /privacy (21 Nov): where data lives, erasure, leaving, the company.
  globe: [["circle", { cx: "12", cy: "12", r: "10" }], ["path", { d: "M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" }], ["path", { d: "M2 12h20" }]],
  "trash-2": [["path", { d: "M3 6h18" }], ["path", { d: "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" }], ["path", { d: "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" }], ["line", { x1: "10", x2: "10", y1: "11", y2: "17" }], ["line", { x1: "14", x2: "14", y1: "11", y2: "17" }]],
  "log-out": [["path", { d: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" }], ["polyline", { points: "16 17 21 12 16 7" }], ["line", { x1: "21", x2: "9", y1: "12", y2: "12" }]],
  "building-2": [["path", { d: "M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z" }], ["path", { d: "M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" }], ["path", { d: "M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2" }], ["path", { d: "M10 6h4" }], ["path", { d: "M10 10h4" }], ["path", { d: "M10 14h4" }], ["path", { d: "M10 18h4" }]],
  copy: [["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2" }], ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" }]],
  "trending-up": [["polyline", { points: "22 7 13.5 15.5 8.5 10.5 2 17" }], ["polyline", { points: "16 7 22 7 22 13" }]],
  mail: [["rect", { width: "20", height: "16", x: "2", y: "4", rx: "2" }], ["path", { d: "m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" }]],
  coins: [["circle", { cx: "8", cy: "8", r: "6" }], ["path", { d: "M18.09 10.37A6 6 0 1 1 10.34 18" }], ["path", { d: "M7 6h1v4" }]],
  pause: [["rect", { x: "14", y: "4", width: "4", height: "16", rx: "1" }], ["rect", { x: "6", y: "4", width: "4", height: "16", rx: "1" }]],
  package: [["path", { d: "M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z" }], ["path", { d: "M12 22V12" }], ["path", { d: "m3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7" }]],
  rocket: [["path", { d: "M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z" }], ["path", { d: "m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z" }], ["path", { d: "M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0" }], ["path", { d: "M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5" }]],
  route: [["circle", { cx: "6", cy: "19", r: "3" }], ["path", { d: "M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" }], ["circle", { cx: "18", cy: "5", r: "3" }]],
  headphones: [["path", { d: "M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3" }]],
  "rotate-ccw": [["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" }], ["path", { d: "M3 3v5h5" }]],
  download: [["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }], ["polyline", { points: "7 10 12 15 17 10" }], ["line", { x1: "12", x2: "12", y1: "15", y2: "3" }]],
  folder: [["path", { d: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" }]],
  "file-text": [["path", { d: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" }], ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4" }], ["path", { d: "M10 9H8" }], ["path", { d: "M16 13H8" }], ["path", { d: "M16 17H8" }]],
};

const attr = (a: Record<string, string>) => Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(" ");
/** An inline icon, drawn with currentColor. */
export function icon(name: string, size = 20): string {
  const shapes = ICONS[name] ?? EXTRA[name];
  if (!shapes) throw new Error(`no icon ${name}`);
  return `<svg class="i" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes.map(([s, a]) => `<${s} ${attr(a)}/>`).join("")}</svg>`;
}
/** The icons a page's script draws, by name, as markup strings (built here, never from data). */
export const iconSet = (names: string[]) => Object.fromEntries(names.map((n) => [n, icon(n, 16)]));

/**
 * A count of a whole, in words: the number alone ("3"; two: "Both") when every one, else "3 of 4" (standing rule, 13 Nov:
 * no N/N fraction on a page; a real partial count stays; 2 Dec: no "All 3" headline, the label says what each counts).
 * `lower` for the middle of a sentence: "all 3", "both".
 */
export const countOf = (n: number, of: number, lower = false): string => {
  if (n !== of) return `${n} of ${of}`;
  if (lower) return of === 2 ? "both" : `all ${of}`;
  return of === 2 ? "Both" : String(of);
};
/** A recorded "N of M" in words (countOf); any other text as it is. */
export const countWords = (s: string, lower = false): string => { const m = /^(\d+) of (\d+)$/.exec(s.trim()); return m ? countOf(Number(m[1]), Number(m[2]), lower) : s; };
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * The hands-on demo: the full demo (cloud/src/tryPage.ts), where a visitor signs with a passkey (23 Dec 2026). Home's
 * first screen only plays an example of it (src/redesign/homeDemo.ts). /try answers with a redirect to it.
 */
export const TRY_URL = TRY_FULL_PATH;
export const TRY_FULL_URL = TRY_FULL_PATH;

/** The design tokens, light and dark: the same on every page. */
export const TOKENS = `${siteFontFace()}
${SITE_TOKENS}`;

/**
 * The header's style: part of CSS below, byte for byte, and exported on its own (12 Nov) so Purser Cloud's pages
 * (cloud/src/siteHeader.ts) draw the very same header. It leans on the page for `.wrap`, `.i`, `a` and --gut;
 * siteHeader.ts gives those to the header alone.
 */
export const HEADER_CSS = `/* Header: the brand, three pages, Log in, Try the demo; on a phone the brand and a menu that holds the rest. */
/* "Skip to content" (30 Nov audit): the first focusable element, out of sight until the keyboard reaches it. */
a.skip { position: absolute; left: 12px; top: 14px; z-index: 50; display: inline-flex; align-items: center; min-height: 44px; padding: 10px 18px; border-radius: 12px; background: var(--text); color: var(--bg); font-weight: 640; font-size: 16px; text-decoration: none; }
a.skip:not(:focus) { width: 1px; height: 1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
header.top { position: relative; z-index: 40; background: none; border: 0; }
header.top .wrap { display: flex; flex-wrap: wrap; align-items: center; gap: 0 30px; min-height: 88px; }
.brand { display: inline-flex; align-items: center; gap: 11px; min-height: 44px; margin-right: auto; font-weight: 740; font-stretch: 112%; font-size: 21px; letter-spacing: -.03em; text-decoration: none; }
.brand .mk { width: 34px; height: 34px; border-radius: 10px; background: var(--mk-bg, var(--text)); color: var(--mk-ink, var(--bg)); display: grid; place-items: center; }
.brand .nm { color: var(--mk-wm, var(--text)); }
nav.tabs { display: flex; align-items: center; gap: 30px; }
nav.tabs > a { display: inline-flex; align-items: center; min-height: 44px; font-size: 16px; line-height: 1.2; font-weight: 560; color: var(--text); text-decoration: none; white-space: nowrap; }
nav.tabs > a:hover, nav.tabs > a.on { text-decoration: underline; text-decoration-thickness: 1.5px; text-underline-offset: 6px; }
a.hdr-pilot { display: inline-flex; align-items: center; flex: none; height: 46px; padding: 0 20px; border-radius: 12px; background: var(--text); color: var(--bg); font-weight: 640; font-size: 16px; text-decoration: none; white-space: nowrap; }
${MENU_CSS}
@media (max-width: 860px) { header.top .wrap { min-height: 72px; gap: 10px; } nav.tabs, a.hdr-pilot { display: none; } }`;

export const CSS = `${TOKENS}
@media (min-width: 821px) { :root { --gut: 40px; } }
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
${SITE_BASE_CSS}
a { color: inherit; }
/* Words for screen readers and search engines only (a link's full name, a section's heading), not shown. */
.vh { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
.i { flex: none; vertical-align: -3px; }
.wrap { max-width: 1320px; margin: 0 auto; padding: 0 var(--gut); }
${HEADER_CSS}
.pill.run { white-space: normal; }
/* Agent avatar. */
.av { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; color: var(--text); background: var(--raise); flex: none; }
.av .i { width: 22px; height: 22px; }
/* The stage: three agents, two rails, the CFO's phone, all showing the same step. Text at least 14 px (1080p video). */
.stage { position: relative; padding: 18px; display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr) 132px; grid-template-areas: "world world" "agents agents" "bubble bubble" "rails phone"; overflow: hidden; }
.st-world { grid-area: world; display: flex; align-items: flex-start; gap: 8px; min-height: 34px; font-size: 16px; font-weight: 600; color: var(--muted); min-width: 0; }
.st-world .tag { flex: none; }
.st-world .txt { min-width: 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; padding-top: 2px; }
.st-agents { grid-area: agents; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.ag { display: flex; flex-direction: column; align-items: center; gap: 6px; text-align: center; padding: 10px 4px; border-radius: 16px; transition: background var(--dur-2) var(--ease), transform var(--dur-2) var(--ease); }
.ag .nm { font-weight: 600; font-size: 16px; line-height: 1.2; }
.ag.on { background: var(--sunken); transform: translateY(-2px); }
/* The agents not speaking step back: the avatar fades, the words turn grey but stay readable (contrast 4.5:1 or more). */
.stage.focus .ag:not(.on) .av { opacity: .45; }
.stage.focus .ag:not(.on) .nm { color: var(--muted); }
.stage.focus .ag:not(.on) .model { color: var(--muted); background: var(--sunken); }
.st-bubble { grid-area: bubble; position: relative; min-height: 104px; background: var(--sunken); border-radius: 16px; padding: 12px 14px; font-size: 16px; line-height: 1.45; --cx: 50%; }
.st-bubble::before { content: ""; position: absolute; top: -8px; right: calc(100% - 8px); width: 100%; height: 8px; background: var(--sunken); clip-path: polygon(calc(100% - 8px) 0, 100% 100%, calc(100% - 16px) 100%); transform: translateX(var(--cx)); transition: transform var(--dur-2) var(--ease), opacity var(--dur) var(--ease); }
.st-bubble.noone::before { opacity: 0; }
.st-bubble .who { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 14px; font-weight: 600; color: var(--muted); margin-bottom: 4px; }
.st-bubble .say { margin: 0; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.st-bubble.quote .say::before { content: "“"; } .st-bubble.quote .say::after { content: "”"; }
.st-bubble.idle { color: var(--faint); }
.dots { display: inline-flex; gap: 4px; } .dots i { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); } .dots i:nth-child(2) { animation-delay: .15s; } .dots i:nth-child(3) { animation-delay: .3s; }
@keyframes blink { 0%, 100% { opacity: .25; } 50% { opacity: 1; } }
.st-rails { grid-area: rails; display: grid; gap: 14px; align-content: center; min-width: 0; }
/* The lane not in play turns grey instead of fading, so its words and coin stay readable. */
.lane { display: grid; gap: 6px; }
.lane.past .ln, .lane.past.metal .ln, .lane.past.awx .ln { color: var(--muted); }
.lane.past .verdict { background: var(--sunken); color: var(--muted); }
.lane.past.metal .track, .lane.past.awx .track { background: var(--sunken); }
.lane.past.metal .coin, .lane.past.awx .coin { background: var(--muted); }
.lane .ln { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; font-size: 16px; font-weight: 600; min-height: 26px; min-width: 0; }
/* The rail's line in full, on its own row under the name and the result (never cut off). */
.lane .ln small { order: 3; flex-basis: 100%; font-weight: 400; color: var(--faint); font-size: 14px; white-space: normal; }
.lane.metal .ln { color: var(--metal); } .lane.awx .ln { color: var(--awx); }
.lane .verdict { margin-left: auto; flex: none; max-width: 70%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-decoration: none; }
.lane .verdict:empty { display: none; }
.track { position: relative; height: 40px; border-radius: 999px; background: var(--sunken); }
.track::before { content: ""; position: absolute; left: 14px; right: 14px; top: 50%; height: 2px; margin-top: -1px; background-image: var(--line); background-size: 10px 2px; }
.lane.metal .track { background: var(--metal-soft); } .lane.awx .track { background: var(--awx-soft); }
.coin { position: absolute; top: 6px; left: 6px; height: 28px; min-width: 28px; padding: 0 11px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; font: 600 14px/1 var(--font); color: var(--text); white-space: nowrap; }
.lane.metal .coin { background: var(--metal); } .lane.awx .coin { background: var(--awx); }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .lane .coin { color: #06121a; } }
:root[data-theme="dark"] .lane .coin { color: #06121a; }
.coin.bad { background: var(--bad) !important; color: var(--on-bad) !important; }
.lane.past .coin.bad { background: var(--bad-soft) !important; color: var(--bad) !important; }
.coin.ghost { background: var(--surface) !important; color: var(--muted) !important; }
.wall { position: absolute; top: -5px; bottom: -5px; left: 58%; width: 5px; border-radius: 4px; background: var(--bad); opacity: 0; transition: opacity var(--dur) var(--ease); }
.wall.on { opacity: 1; }
/* One pill style everywhere: rounded, 14 px, a soft ground and its own colour. */
.pill, .model, .tool, .verdict, .tag, .sig { display: inline-flex; align-items: center; gap: 5px; font: 600 14px/1.35 var(--font); padding: 3px 10px; border-radius: 999px; background: var(--sunken); color: var(--muted); white-space: nowrap; }
.model { color: var(--claude); background: var(--claude-soft); }
.tool { background: var(--surface); border: 1px solid var(--border); padding: 2px 9px; }
/* D2: the Claude call behind a decision, from its trace. */
.call { display: inline-flex; align-items: center; gap: 5px; font: 600 14px/1.35 var(--font); color: var(--claude); background: var(--claude-soft); border-radius: 8px; padding: 3px 9px; white-space: normal; font-variant-numeric: tabular-nums; }
.tag { text-transform: none; color: var(--faint); }
.verdict.ok { background: var(--ok-soft); color: var(--ok); } .verdict.bad { background: var(--bad-soft); color: var(--bad); } .verdict.next { background: var(--surface); color: var(--faint); }
a.verdict:hover { text-decoration: underline; }
.st-world.shield .tag { background: var(--ok-soft); color: var(--ok); }
/* The CFO's phone: a light frame that lights only for its own step. */
.st-phone { grid-area: phone; align-self: end; justify-self: end; width: 128px; min-height: 212px; border-radius: 26px; border: 2px solid var(--border); background: var(--surface); position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; text-align: center; padding: 20px 8px 12px; transition: border-color var(--dur-2) var(--ease), background var(--dur-2) var(--ease); }
.st-phone::before { content: ""; position: absolute; top: 8px; width: 30px; height: 5px; border-radius: 5px; background: var(--border); }
.st-phone .fid { color: var(--faint); transition: color var(--dur-2) var(--ease); }
.st-phone b { font-size: 16px; line-height: 1.2; }
.st-phone small { font-size: 14px; color: var(--muted); line-height: 1.25; }
.st-phone .sig { display: none; background: var(--accent-soft); color: var(--accent); white-space: normal; text-align: center; justify-content: center; }
.st-phone .sig.on { display: inline-flex; }
.st-phone .who2 { display: none; font-size: 14px; color: var(--faint); line-height: 1.25; }
.st-phone .who2.on { display: block; }
.st-phone.lit { border-color: var(--accent); background: color-mix(in srgb, var(--accent-soft) 55%, var(--surface)); }
.st-phone.lit .fid { color: var(--accent); }
.st-phone.lit.no { border-color: var(--bad); } .st-phone.lit.no .fid { color: var(--bad); }
@media (max-width: 640px) {
  .stage { padding: 14px; gap: 12px; grid-template-columns: minmax(0, 1fr); grid-template-areas: "world" "agents" "bubble" "rails" "phone"; }
  .st-phone { width: 100%; min-height: 0; flex-direction: row; flex-wrap: wrap; justify-content: flex-start; align-items: center; gap: 6px 10px; padding: 10px 14px; border-radius: 16px; text-align: left; }
  .st-phone::before { display: none; }
  .ag { padding: 8px 2px; } .ag .nm { font-size: 14px; } .av { width: 40px; height: 40px; }
  .st-bubble { font-size: 16px; min-height: 112px; }
  /* The rail's result on its own line under the name, in full (the Metal lane was cut off at 390 px). */
  .lane .verdict { order: 4; margin-left: 0; max-width: 100%; white-space: normal; overflow: visible; }
}
/* Number tile. */
.tile { display: flex; flex-direction: column; gap: 4px; padding: 22px; text-decoration: none; transition: transform var(--dur) var(--ease), border-color var(--dur) var(--ease); }
.tile:hover { border-color: var(--accent); }
.tile .v { font-size: 28px; font-weight: 600; letter-spacing: -.03em; font-variant-numeric: tabular-nums; line-height: 1.05; }
.tile .l { color: var(--text); font-size: 16px; font-weight: 600; line-height: 1.3; }
.tile .x { color: var(--muted); font-size: 16px; line-height: 1.45; margin: 4px 0 0; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.tile .parts { display: block; font-size: 16px; font-weight: 600; color: var(--muted); margin-top: 2px; line-height: 1.4; }
.tile .parts b { color: var(--text); }
.septest { margin: 10px 0 0; font-size: 14px; line-height: 1.4; color: var(--muted); border-left: 3px solid var(--border); padding: 2px 0 2px 10px; }
.septest b { color: var(--text); font-weight: 600; }
.tile .note { display: block; font-size: 14px; font-weight: 400; color: var(--muted); margin-top: 4px; line-height: 1.35; }
.tile .go { margin-top: auto; padding-top: 10px; font-size: 16px; font-weight: 600; color: var(--accent); display: inline-flex; align-items: center; gap: 4px; }
/* Record and source links (a.pf on every page, the footer's .flink elsewhere): at least 24 px tall to tap (review, 13 Nov). */
a.pf, a.flink { display: inline-flex; align-items: center; min-height: 24px; vertical-align: middle; }
@media (max-width: 860px) { footer a.flink { min-height: 44px; } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }`;

/**
 * What the partners' names and marks mean (review, 13 Nov: "Works with" showed marks with no such note): in every page's
 * "What's real?", and in short beside the marks on Home (src/redesign/home.ts NO_ENDORSEMENT).
 */
export const MARKS_NOTE = "Partner names and marks only say which services Purser uses; no endorsement implied.";
const MARKS_NOTE_NL = "Namen en merken van anderen zeggen alleen welke diensten Purser gebruikt, niet dat zij Purser aanbevelen.";

/** The one tagline (jury QA, 6 Nov, Q8: was "Agents spend. Limits hold." in og:title): Home's heading, the film's line. */
export const HEADLINE = TAGLINE_LINE;

/**
 * Where the header's links point when it is drawn on another origin (12 Nov: Purser Cloud's /try and console): every
 * link absolute on `base` (the site's origin), except the keys in `here` (a tab's key, or a "More" key such as "cloud"),
 * which point to that address on the page's own origin.
 */
export interface HeaderLinks { base: string; here: Readonly<Record<string, string>> }

/** The header. `current` is the page's own key; menuItemOf (src/ui/more.ts) says which item it marks. */
export function header(current: PageKey | null, links?: HeaderLinks, /** The page's own language: a Dutch page has its header in Dutch. */ lang: "en" | "nl" = "en"): string {
  const w = (s: string) => headerWord(s, lang);
  const item = menuItemOf(current);
  // Without `links` every href is the site's own (test/site-header-shared.test.ts holds the output byte for byte).
  const to = (key: string, href: string) => (links ? links.here[key] ?? new URL(href, `${links.base}/`).href : href);
  // "Skip to content" (30 Nov audit): first in the header, to the page's <main id="main"> (page() gives the site's pages
  // that id; Purser Cloud's pages carry it themselves). A same-page link, never rewritten by `links`.
  return `<header class="top"><a class="skip" href="#main">${w("Skip to content")}</a><div class="wrap"><a class="brand" href="${to("brand", "home")}" aria-label="Purser, home"><span class="mk">${icon("feather", 20)}</span><span class="nm">Purser</span></a>
<nav class="tabs" aria-label="${w("Main")}">${tabLinks().map((l) => `<a href="${to(l.key, l.href)}"${l.key === item ? ' class="on" aria-current="page"' : ""}>${w(l.label)}</a>`).join("")}<a class="login" href="${to("login", LOGIN_URL)}">${w(LOGIN_LABEL)}</a></nav><a class="hdr-pilot" href="${to("try", DEMO_PATH)}">${w(DEMO_LABEL)}</a>${menuHtml(current, to, lang)}</div></header>`;
}

/** What is real in the main run, the run the public pages play: test money, sandbox, what is simulated, the world set-up, the second approver. */
export const MAIN_RUN_REAL = [
  `Northwind Outdoor is ${NORTHWIND_LINE}: the example company.`,
  "Real Claude decisions, real Alta testnet and Airwallex sandbox calls. Test money only.",
  // The full list behind Home's one caveat line (jury review, 6 Nov, #7: CAVEAT_LINE).
  "Simulated: the customer and its agent, the supplier, the merchants' charges, the settlement (Purser moves the SWIFT transfer to SENT, then PAID, through the sandbox's simulation API) and the second approver.",
  WORLD_SETUP,
  SECOND_APPROVER,
];
/**
 * "What's real?", opened from the footer: the main run's lines on the pages that play it, or a page's own (final review,
 * 4 Nov: /try/sign, which calls no Airwallex, Alta or Claude, carried the main run's), then the page's source. After it,
 * the product pages under "More" (pricing, security, docs, status; src/ui/more.ts), then a page's own extra links.
 */
/**
 * The "Built on" list in every page's footer (review, 12 Nov: one footer everywhere). src/redesign/partners.ts registers
 * it (its figures come from the run records, which ui.ts does not read); a page may still pass its own.
 */
let builtOnDefault: (() => string) | null = null;
export const setBuiltOn = (f: () => string) => { builtOnDefault = f; };
/** The footer's "Contact" (30 Nov, the owner): the pilot's form on /business, in place of a personal e-mail address. */
export const CONTACT_PATH = "/business#pilot";
/** The footer's one row; every other page is under "All pages" (src/ui/footerNav.ts). */
const FOOT_LINKS: readonly (readonly [string, string])[] = [["/security#not-finished", "What isn't finished"], ["/proof", "Proof"], ["/for-agents", "For AI agents"], ["/legal", "Legal"], ["/status", "Status"], [CONTACT_PATH, "Contact"]];
/**
 * What happens to a visitor's data, on every page, one click away and without a script (27 Dec 2026, the owner: "make it
 * clickable that your data is used"). Each line is a line of the privacy statement (docs/compliance/templates).
 */
function yourDataHtml(nl: boolean): string {
  const w = nl ? { h: "Jouw gegevens", li: ["Kijk je alleen rond? Dan bewaren we niets over jou. Geen trackingcookies, geen script van een ander bedrijf.", "Vraag je iets aan of log je in? Dan bewaren we wat je zelf invult, om je te antwoorden.", "Geef je facturen? Dan leest Claude ze, in de Verenigde Staten. Je kunt dat uitzetten.", "Je mag alles inzien en laten wissen. In de privacyverklaring staat hoe."],
    a: [["/nl/privacy", "Privacyverklaring"], ["/nl/cookies", "Cookies en tellen"], ["/nl/ai", "Hoe wij AI gebruiken"], ["/subprocessors", "Wie krijgt wat"]] }
    : { h: "Your data", li: ["Only looking around? Then we keep nothing about you. No tracking cookies, no script of another company.", "Ask us something or sign in? Then we keep what you fill in, to answer you.", "Give us invoices? Then Claude reads them, in the United States. You can switch that off.", "You may see everything and have it erased. The privacy statement says how."],
    a: [["/privacy-statement", "Privacy statement"], ["/cookies", "Cookies and counting"], ["/ai", "How we use AI"], ["/subprocessors", "Who gets what"]] };
  return `<details class="real" id="your-data"><summary>${w.h}</summary><div class="pop"><ul>${w.li.map((x) => `<li>${esc(x)}</li>`).join("")}</ul><p class="yd">${w.a.map(([href, label]) => `<a class="flink" href="${href}">${esc(label!)}</a>`).join("")}</p></div></details>`;
}
/** The slot the Worker fills with "Running commit <sha>" (src/ui/buildStamp.ts); empty on a local copy. */
export const FOOTER_COMMIT = COMMIT_SLOT;
export function footer(source: string, real: string[] = MAIN_RUN_REAL, links: [string, string][] = [], builtOn = builtOnDefault?.() ?? "", says: string | undefined = undefined, lang: FooterLang = "en"): string {
  const nl = lang === "nl";
  says ??= nl ? "Purser is software, geen bank. Alleen testgeld." : "Purser is software, not a bank. Test money only.";
  return `<footer class="foot"><div class="wrap"><div class="frow"><span>${esc(says)}</span>${legalRegion("footer")}${FOOT_LINKS.map(([href, label]) => `<a class="flink" href="${href}">${(nl && href !== CONTACT_PATH && FOOTER_NL[href]) || label}</a>`).join("")}</div>
${yourDataHtml(nl)}
<details class="real" id="all-pages"><summary>${nl ? "Alle pagina's" : "All pages"}</summary>${footerNavHtml(lang)}</details>
<details class="real" id="real"><summary>${nl ? "Wat is echt?" : "What's real?"}</summary><div class="pop"><ul>
${real.map((line) => `<li>${esc(line)}</li>`).join("\n")}
<li>${esc(nl ? MARKS_NOTE_NL : MARKS_NOTE)}</li>
<li${nl ? ' lang="en"' : ""}>${esc(source)}</li></ul>${links.length ? `<p>${links.map(([href, label]) => `<a class="flink" href="${esc(href)}">${esc(label)}</a>`).join(" ")}</p>` : ""}${nl && builtOn ? `<div lang="en">${builtOn}</div>` : builtOn}</div></details>
<p class="fbottom"><span>© ${YEAR_SLOT}Purser</span>${FOOTER_COMMIT}</p></div></footer>`;
}

/** Each agent's avatar: an icon for its job (Sourcing buys, Support answers, Treasury holds the money). */
export const AVATAR: Record<string, string> = { sourcing: "package", support: "headphones", treasury: "landmark" };
export const avatarHtml = (id: string, size = 22) => `<span class="av ${esc(id)}" aria-hidden="true">${icon(AVATAR[id] ?? "agent", size)}</span>`;

/** The stage's markup; the script below plays events on it. */
export function stageHtml(agents: { id: string; short: string; family: string }[], start: string): string {
  return `<div class="stage card" data-stage role="group" aria-label="The agents at work, replayed from the recorded run">
<div class="st-world" aria-live="polite"><span class="tag">World</span><span class="txt">${esc(start)}</span></div>
<div class="st-agents">${agents.map((a) => `<div class="ag" data-agent="${esc(a.id)}">${avatarHtml(a.id)}<span class="nm">${esc(a.short)}</span><span class="model">${esc(a.family)}</span></div>`).join("")}</div>
<div class="st-bubble idle noone" aria-live="polite"><div class="who"></div><p class="say">The agents wait for the world to change.</p></div>
<div class="st-rails">
  <div class="lane metal"><div class="ln">Alta <small>stablecoin per query · x402</small><span class="verdict"></span></div><div class="track"><i class="wall"></i></div></div>
  <div class="lane awx"><div class="ln">Airwallex <small>card · FX · SWIFT</small><span class="verdict"></span></div><div class="track"><i class="wall"></i></div></div>
</div>
<div class="st-phone" role="img" aria-label="The CFO's phone">${icon("scan-face", 30).replace('class="i"', 'class="i fid"')}<b>CFO</b><small>Face ID</small><span class="sig"></span><span class="who2"></span></div>
</div>`;
}

/**
 * The stage player of the replay at /watch (the whole run with controls). Every part of the stage shows the same step:
 * the message, the lane of the money and the phone. It reads the run from the page's data block and sets only
 * textContent and attributes, so nothing from the record becomes markup. It shows no tool names and no proposal
 * numbers: those are in the page's fold, with every step.
 */
export const STAGE_JS = `
function Stage(root, run) {
  var q = function (s) { return root.querySelector(s); };
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var names = {}; run.agents.forEach(function (a, i) { names[a.id] = { short: a.short, family: a.family, i: i }; });
  var world = q(".st-world"), bubble = q(".st-bubble"), phone = q(".st-phone");
  var lanes = { metal: q(".lane.metal"), airwallex: q(".lane.awx") };
  var timers = [];
  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
  function clear() { timers.forEach(clearTimeout); timers = []; }
  function first(t, n) { var s = String(t).replace(/\\s+/g, " ").trim().split(/(?<=[.!?])\\s+(?=[A-Z"(])/); return s.slice(0, n).join(" "); }
  function setWorld(text, shield) { world.classList.toggle("shield", !!shield); world.querySelector(".tag").textContent = shield ? "Blocked" : "World"; world.querySelector(".txt").textContent = text; }
  function focus(agent) {
    root.classList.toggle("focus", !!agent);
    root.querySelectorAll(".ag").forEach(function (el) { el.classList.toggle("on", el.getAttribute("data-agent") === agent); });
    bubble.classList.toggle("noone", !(agent && names[agent]));
    if (agent && names[agent]) bubble.style.setProperty("--cx", (names[agent].i * 2 + 1) / 6 * 100 + "%");
  }
  // Several payments of one amount say so, and their total (jury review, 7 Nov, #24): "3 × 0.05 test USD (0.15)".
  function amount(ev) {
    if (!ev.amount) return "";
    var one = ev.unit === "EUR" ? "EUR " + ev.amount : ev.unit === "USD" ? "USD " + ev.amount : ev.amount + " test USD";
    return ev.count > 1 ? ev.count + " × " + one + " (" + (Math.round(parseFloat(ev.amount) * 100) * ev.count / 100).toFixed(2) + ")" : one;
  }
  /** What happened to a payment, in plain words; the raw code goes into the tooltip. */
  function result(ev) {
    var r = ev.refused;
    if (!r) return ev.dir === "in" ? "received" : /refund/i.test(ev.what) ? "refunded" : "paid";
    if (r.by === "recorded") return "refused before signing, and recorded on chain";
    if (r.by === "metal") return "refused by Alta: " + r.reason;
    if (r.by === "airwallex-sandbox") return (ev.earlier ? "earlier attempt, nothing paid: " : "not paid: ") + "Airwallex's sandbox could not price the fee (not a limit)";
    if (r.by === "airwallex") return "declined by Airwallex: " + r.reason;
    return "refused before signing";
  }
  function verdictText(ev) {
    var r = ev.refused;
    if (!r) return "✓ " + result(ev);
    if (r.by === "recorded") return "✕ Refused · recorded on chain" + (ev.proof && ev.proof.href ? " ↗" : "");
    if (r.by === "metal") return "✕ Refused by Alta" + (ev.proof && ev.proof.href ? " · on chain ↗" : "");
    if (r.by === "airwallex-sandbox") return ev.earlier ? "✕ Earlier attempt · nothing paid" : "✕ Not paid · fee not priced";
    if (r.by === "airwallex") return "✕ Declined by Airwallex";
    return "✕ Refused before signing";
  }
  function tooltip(ev) {
    var r = ev.refused;
    if (!r) return ev.proof && ev.proof.label || "";
    return (r.by === "recorded" ? "Purser refused it before signing; Alta recorded the same refusal on chain" : r.reason) + (r.code ? " (" + r.code + ")" : "");
  }
  function speak(ev, sentences, instant) {
    focus(ev.agent);
    var who = bubble.querySelector(".who"), say = bubble.querySelector(".say");
    who.textContent = "";
    var n = names[ev.agent] || { short: ev.agent };
    var b = document.createElement("span"); b.textContent = n.short + (ev.k === "msg" ? " · message" : ev.by === "claude" ? " · decided by Claude" : " · fallback (code)"); who.appendChild(b);
    if (ev.badge) { var k = document.createElement("span"); k.className = "call"; k.textContent = ev.badge; k.title = ev.tip || ""; who.appendChild(k); }
    bubble.classList.remove("idle"); bubble.classList.add("quote");
    var text = first(ev.text, sentences);
    if (instant || reduce) { say.textContent = text; return; }
    say.textContent = ""; var d = document.createElement("span"); d.className = "dots"; d.appendChild(document.createElement("i")); d.appendChild(document.createElement("i")); d.appendChild(document.createElement("i")); say.appendChild(d);
    later(function () { say.textContent = text; }, 650);
  }
  /** The same step, said in the bubble when no agent speaks: what moved, who signed, what changed. */
  function caption(label, text, agent) {
    focus(agent || null);
    bubble.classList.remove("idle", "quote");
    var who = bubble.querySelector(".who"); who.textContent = "";
    var b = document.createElement("span"); b.textContent = label; who.appendChild(b);
    bubble.querySelector(".say").textContent = text;
  }
  function setVerdict(lane, ev, cls, href, title, text) {
    var old = lane.querySelector(".verdict"), v = document.createElement(href ? "a" : "span");
    v.className = "verdict" + (cls ? " " + cls : "");
    if (href) { v.href = href; v.target = "_blank"; v.rel = "noopener"; }
    if (title) v.title = title;
    v.textContent = text || "";
    old.replaceWith(v);
  }
  function move(ev, instant, ghost) {
    var lane = lanes[ev.rail || "metal"]; if (!lane) return;
    var track = lane.querySelector(".track"), wall = lane.querySelector(".wall");
    track.querySelectorAll(".coin").forEach(function (c) { c.remove(); });
    wall.classList.remove("on"); setVerdict(lane, null, "", null, "", "");
    var coin = document.createElement("span"); coin.className = "coin" + (ghost ? " ghost" : ""); coin.textContent = ev.label;
    track.appendChild(coin);
    var w = Math.max(0, track.clientWidth - coin.offsetWidth - 12);
    var stop = ev.refused ? Math.max(0, track.clientWidth * 0.58 - coin.offsetWidth - 8) : w;
    var from = ev.dir === "in" ? w : 0, to = ev.dir === "in" ? 0 : stop;
    function done() {
      coin.style.transform = "translateX(" + to + "px)";
      if (ghost) { setVerdict(lane, ev, "next", null, "", "later in this run"); return; }
      if (ev.k === "mandate") { setVerdict(lane, ev, "ok", ev.proof.href, "The new mandate, bound on chain", "✓ Replaced on chain ↗"); return; }
      if (ev.refused) { wall.classList.add("on"); coin.classList.add("bad"); }
      setVerdict(lane, ev, ev.refused ? "bad" : "ok", ev.refused && ev.proof && ev.proof.href ? ev.proof.href : null, tooltip(ev), verdictText(ev));
    }
    if (instant || ghost || reduce || !coin.animate) { done(); return; }
    var a = coin.animate([{ transform: "translateX(" + from + "px)" }, { transform: "translateX(" + to + "px)" }], { duration: 1150, easing: "cubic-bezier(.45,0,.2,1)", fill: "forwards" });
    a.onfinish = done;
  }
  function lanesFor(ev) {
    var active = ev.k === "money" ? ev.rail : ev.k === "mandate" ? "metal" : null;
    ["metal", "airwallex"].forEach(function (k) { lanes[k].classList.toggle("past", k !== active); });
  }
  function setPhone(head, sub, sig, who2) {
    phone.querySelector("b").textContent = head; phone.querySelector("small").textContent = sub;
    var s = phone.querySelector(".sig"); s.textContent = sig || ""; s.classList.toggle("on", !!sig);
    var w = phone.querySelector(".who2"); w.textContent = who2 || ""; w.classList.toggle("on", !!who2);
  }
  function phoneIdle() { phone.classList.remove("lit", "no"); setPhone("CFO", "Face ID", "", ""); }
  function face(ev) {
    var n = ev.signers.length, rej = ev.status === "REJECTED", sub = ev.title;
    phone.classList.add("lit"); phone.classList.toggle("no", rej);
    if (ev.status === "COSIGNED") {
      setPhone("Signed", sub, "1 of 2 signatures", "waiting for the second approver");
      caption("CFO · Face ID", ev.signers[0] + " signed " + ev.title.toLowerCase() + " with Face ID: 1 of 2 signatures. It waits for the second approver.");
    } else if (n > 1) {
      setPhone(rej ? "Rejected" : "Approved", sub, n + " of " + n + " signatures", "second approver: labelled test passkey");
      caption("CFO · Face ID", (rej ? "Rejected" : "Approved") + " by " + ev.signers.join(" and ") + ": " + n + " of " + n + " signatures. The second approver is a labelled test passkey in this demo.");
    } else {
      setPhone(rej ? "Rejected" : "Approved", sub, "", "");
      caption("CFO · Face ID", ev.signers.join(" and ") + (rej ? " rejected " : " approved ") + ev.title.toLowerCase() + " with Face ID.");
    }
  }
  function show(ev, opts) {
    var instant = opts && opts.instant, sentences = (opts && opts.sentences) || 1;
    if (ev.k !== "face") phoneIdle();
    lanesFor(ev);
    if (ev.k === "world") { setWorld(ev.text); caption("The world changes", ev.text, null); return 2600; }
    if (ev.k === "shield") { setWorld(ev.text, true); caption("Blocked", ev.text, null); return 2400; }
    if (ev.k === "say" || ev.k === "msg") { speak(ev, sentences, instant); return Math.min(6500, 2600 + first(ev.text, sentences).length * 22); }
    if (ev.k === "money") {
      var rail = (ev.rail === "metal" ? "Alta · " + ev.via : "Airwallex · " + ev.via) + (ev.run ? " · " + ev.run : "");
      caption(rail, (amount(ev) ? amount(ev) + " · " : "") + ev.what + ": " + result(ev).replace(/[.]$/, "") + ".", ev.agent);
      move(ev, instant); return ev.refused ? 3200 : 2200;
    }
    if (ev.k === "mandate") {
      caption("Alta · new mandate", "Mandate replaced on chain: " + (names[ev.agent] ? names[ev.agent].short : ev.agent) + " agent, cap " + ev.cap + ", budget " + ev.budget + ".", ev.agent);
      move({ k: "mandate", rail: "metal", dir: "out", label: (names[ev.agent] ? names[ev.agent].short : ev.agent) + " cap " + ev.cap, refused: null, proof: ev.proof, what: "" }, instant);
      return 2400;
    }
    if (ev.k === "face") { face(ev); return 3000; }
    if (ev.k === "routine") { caption("Routine checks", ev.text + ".", null); return 1800; }
    return 1000;
  }
  /** Never an empty rail: each lane shows its latest movement before this point, or else the next one, marked as later. */
  function prime(events, at) {
    ["metal", "airwallex"].forEach(function (rail) {
      var past = null, next = null;
      for (var i = 0; i < events.length; i++) { var e = events[i]; if (e.k !== "money" || e.rail !== rail) continue; if (i < at) past = e; else if (!next) next = e; }
      if (past) move(past, true); else if (next) move(next, true, true);
      lanes[rail].classList.add("past");
    });
  }
  function reset() { clear(); focus(null); phoneIdle(); setWorld(world.getAttribute("data-start")); bubble.classList.add("idle"); bubble.classList.remove("quote"); bubble.querySelector(".who").textContent = ""; bubble.querySelector(".say").textContent = "The agents wait for the world to change."; }
  world.setAttribute("data-start", world.querySelector(".txt").textContent);
  return { show: show, reset: reset, clear: clear, prime: prime, reduce: reduce };
}`;

/** An older page in the redesign's look: its tokens, base text 17 px, small text at least 14 px (before its CSP hash). */
export function restyle(html: string): string {
  return html.replace("</style>", () => `${TOKENS}
body { font-size: 16px; }
.lead { font-size: 18px !important; }
.chip, .count, .meta, .step span.d, .node small, .by, .examples button, .flow h2, .kicker { font-size: 14px !important; }
.step b, .node b { font-size: 16px !important; }
main { max-width: 1200px !important; padding: 28px max(16px, min(32px, 4vw)) 64px !important; }
.step:not(.show) { display: none !important; }
.worlds { margin-top: 40px !important; padding-top: 28px !important; }
button.run { background: var(--text) !important; color: var(--bg) !important; }
.kicker { color: var(--muted) !important; }
</style>`);
}

/**
 * Opens the fold a link points into (D: /proof's "Policy and card side by side" → /airwallex#controls). When the page is
 * opened, or its #hash changes, to an element that is a <details> or sits inside one, every closed <details> around it
 * opens and the element is scrolled to. No browser does this for a <details> itself, and not all of them for what is
 * inside one, so it is a few lines of script, hashed into the page's CSP like every inline script here.
 */
export const OPEN_TARGET_JS = `(function () {
  function openTarget() {
    var id; try { id = decodeURIComponent(location.hash.slice(1)); } catch (e) { return; }
    var t = id && document.getElementById(id);
    if (!t) return;
    var opened = false;
    for (var d = t.closest("details"); d; d = d.parentElement && d.parentElement.closest("details")) if (!d.open) { d.open = true; opened = true; }
    if (opened) t.scrollIntoView({ block: "start" });
  }
  openTarget();
  window.addEventListener("hashchange", openTarget);
})();`;

/** A page around a body: one style, one script, the run's data in a data block ("<" escaped). */
/** Every <title> is branded "Purser · <Page>" (review, 12 Nov); a title that already starts with Purser stays. */
/** The page's first <main> gets id="main", the header's skip link's target, unless it has an id of its own. */
export const withMainId = (body: string): string => body.replace(/<main\b(?![^>]*\sid=)/, '<main id="main"');
export const pageTitle = (t: string) => (/^Purser\b/.test(t) ? t : `Purser · ${t}`);
/** A page's structured data (schema.org JSON-LD): what the page is, never a rating, a price or a customer. */
export type JsonLd = Record<string, unknown> | Record<string, unknown>[];
export function webPageLd(o: { title: string; description: string; url?: string }): JsonLd {
  // 12 Dec (GEO: "AI-proof everywhere"): each page says what it is about, Purser the software, and who publishes it, with
  // the code and the plain-text guides an answer engine can quote. No rating, price, customer or award.
  return { "@context": "https://schema.org", "@type": "WebPage", name: pageTitle(o.title), description: o.description, ...(o.url ? { url: o.url } : {}),
    isPartOf: { "@type": "WebSite", name: "Purser", url: SITE_URL },
    about: { "@type": "SoftwareApplication", name: "Purser", applicationCategory: "FinanceApplication", operatingSystem: "Web",
      description: "Software that pays a company's supplier invoices: AI agents propose payments within the CFO's limits; above a limit the CFO signs the exact terms with a passkey (Face ID). Agent passports, Know Your Agent and agent-to-agent (A2A) checks. Beside the passkey, a second, post-quantum signature where the device can make one. Test money only.",
      url: SITE_URL, sameAs: ["https://github.com/agamemnon-coder/x402-business-agents"], subjectOf: [`${SITE_URL}/llms.txt`, `${SITE_URL}/for-agents`] },
    publisher: { "@type": "Organization", name: "Purser", url: SITE_URL, sameAs: ["https://github.com/agamemnon-coder/x402-business-agents"] } };
}
/** The JSON-LD block: a data block (not a script: no CSP hash), "<" escaped so nothing in it closes the tag. */
export const jsonLdBlock = (ld: JsonLd) => `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`;
export function page(o: { title: string; description: string; /** The page's one canonical address (Home, served at / and /home). */ canonical?: string;
  /** The page's own path (e.g. "/proof"): its og:url and its JSON-LD url, from its canonical address. */ path?: string;
  /** The link preview's own title and words (30 Nov, the owner): default, the page's title and description. */ og?: { title?: string; description?: string };
  /** The page's JSON-LD (default: a WebPage). */ jsonLd?: JsonLd; tab: PageKey | null; css: string; body: string; data?: unknown; js?: string; stage?: boolean; source: string; real?: string[]; links?: [string, string][]; /** The partner pages' "Built on" strip (src/redesign/partners.ts builtOnHtml). */ builtOn?: string; /** The footer's first words in place of the site's (/business: its honesty line). */ footerSays?: string;
  /** The way on as the band between the page and its footer (src/ui/siteFlow.ts): its link; Home's with the seal's detail in it. */ invite?: string; inviteSeal?: boolean; inviteHead?: string;
  /** The exact same-origin paths the page's script may start as a worker (Trusted Types, src/ui/trustedTypes.ts). */ workers?: readonly string[];
  /** Script files of this site's own, after the page's script; the page's policy must allow each by its hash (src/ui/sealMotion.ts). */ scripts?: string;
  /** The page's language (21 Dec 2026: /nl is Dutch); default English. */ lang?: "en" | "nl" }): string {
  // The judge tour (21 Nov, src/redesign/tour.ts): its bar's style and script on Home and on each stop of the tour that
  // is a page of the site, inside the page's one <style> and one <script>, so the page's CSP hashes cover them. The bar
  // shows only while a tour runs; a page that had no script gets one with the bar's alone (no stage).
  const tour = !!o.tab && TOUR_PAGES.has(o.tab);
  const js = tour ? `${o.js ?? ""}\n${tourJs()}` : o.js;
  const stage = o.js === undefined ? false : o.stage;
  const url = o.canonical ?? (o.path ? canonicalUrl(o.path) : undefined);
  const script = js === undefined ? "" : `${o.data === undefined ? "" : `<script type="application/json" id="run-data">${JSON.stringify(o.data).replace(/</g, "\\u003c")}</script>\n`}<script>${ttDefaultJs(o.workers ?? [])}${stage === false ? "" : STAGE_JS}
${js}</script>${o.scripts ? `\n${o.scripts}` : ""}`;
  return formerlyMetal(`<!doctype html>
<html lang="${o.lang ?? "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${esc(o.description)}">
${url ? `<link rel="canonical" href="${esc(url)}">\n` : ""}<meta name="theme-color" media="(prefers-color-scheme: light)" content="#eef3f4">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#07121d">
${previewTags({ title: o.og?.title ?? pageTitle(o.title), description: o.og?.description ?? o.description, ...(url ? { url } : {}) }).join("\n")}
${jsonLdBlock(withContactPoints(o.jsonLd ?? webPageLd({ title: o.title, description: o.description, ...(url ? { url } : {}) })))}
${ALTERNATE_LINKS}
<link rel="icon" href="assets/favicon.svg?v=${ICON_VERSION}" type="image/svg+xml">
<link rel="apple-touch-icon" href="assets/apple-touch-icon.png?v=${ICON_VERSION}">
<title>${esc(pageTitle(o.title))}</title>
<style>${CSS}
${FOOTER_NAV_CSS}
${MOTION_CSS}
${o.css}${tour ? TOUR_CSS : ""}
${SITE_LAST_CSS}${OPEN_CSS}${o.invite ? INVITE_CSS : ""}</style>
</head>
<body>
${header(o.tab, undefined, o.lang)}
${withTestnetNote(withMainId(o.body), `${o.js ?? ""}${o.data === undefined ? "" : JSON.stringify(o.data)}`)}
${o.invite ? `${pilotInviteHtml(o.invite, o.inviteSeal, o.inviteHead)}\n` : ""}${footer(o.source, o.real, o.links, o.builtOn, o.footerSays, o.lang)}
${script}
</body>
</html>`);
}

/**
 * A block with its records (data-rec, the convention of docs/claims.md): the files its figures are read from, set on the
 * block's first element (no wrapper, so no layout changes). A block whose first element names its records already, or
 * an empty block, is returned as it is. test/proof-trace.test.ts holds every figure on /proof to such a record.
 */
export function withRec(html: string, files: readonly (string | null | undefined)[]): string {
  const recs = [...new Set(files.filter((f): f is string => !!f))];
  const a = html.indexOf("<");
  if (a < 0 || !recs.length) return html;
  let b = a + 1, q = "";
  for (; b < html.length; b++) { const c = html[b]!; if (q) { if (c === q) q = ""; } else if (c === '"' || c === "'") q = c; else if (c === ">") break; }
  const tag = html.slice(a, b);
  if (b >= html.length || tag.includes(" data-rec=")) return html;
  const at = tag.endsWith("/") ? b - 1 : b;
  return `${html.slice(0, at)} data-rec="${esc(recs.join(" "))}"${html.slice(at)}`;
}

