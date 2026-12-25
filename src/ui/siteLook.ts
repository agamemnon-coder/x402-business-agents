/**
 * The look of the public pages (21 Dec 2026, the owner: "make it different, impressive"): banknote security printing.
 * Paper, ink and four printing inks; Mona Sans, wide and heavy, for the headlines; the seal (./seal.ts) where a payment's
 * terms are meant; one full-bleed night band. Purser Cloud's console keeps its own calm look (./premium.ts).
 *
 * The rules, so a page does not drift:
 * - Two grounds, paper and night. Solid ink buttons with 12 px corners, 54 px high. No pill, glow, gradient, blur or
 *   shadow; no card but the product window on Home.
 * - The inks (teal, cobalt, violet, rose) are the seal's. In text they carry one meaning each: teal is paid by itself,
 *   cobalt is yours to decide, --bad is refused or held, always with the word.
 *   --ok is teal for small words on the ground and on the raised grey, a shade darker in light (AA; teal itself is 4.0:1 there).
 * - Nothing under 14 px. No tabular figures: in Mona Sans they bring slashed zeros.
 * Light is the design; the dark theme is the night ground with paper text and brighter inks. The older rules' names
 * (surface, sunken, accent, a partner's colour) are kept as the same few colours.
 */
import { versioned } from "./assetVersions.js";
import { FAMILY, OLDER } from "./family.js";

const { light: L, dark: D } = FAMILY, { light: A, dark: B } = OLDER.site;
const DARK = `
  --bg:${D.ground}; --card:${D.sheet}; --raise:${D.tint}; --line:${D.line}; --text:${D.ink}; --muted:${D.soft};
  --surface:${D.sheet}; --sunken:${D.tint}; --border:${D.line}; --faint:${D.soft};
  --teal:${D.teal}; --ok:${D.teal}; --cyan:${B.cyan}; --cobalt:${B.cobalt}; --violet:${D.s2}; --rose:${D.s1}; --bad:${D.red}; --bad-2:${B.bad2}; --bad-3:${B.bad3};
  --night:${B.night}; --end:${B.night}; --on-night:${D.ink}; --night-soft:${D.soft};
  --on-accent:${D.ground}; --on-bad:${D.ground}; --track:${B.track};
  color-scheme:dark;`;

export const SITE_TOKENS = `:root {
  --bg:${L.ground}; --card:${L.sheet}; --raise:${L.tint}; --line:${L.line}; --text:${L.ink}; --muted:${L.soft};
  --surface:${L.sheet}; --sunken:${L.tint}; --border:${L.line}; --faint:${L.soft}; --glass:var(--card); --glass-line:var(--line);
  --teal:${L.teal}; --cyan:${A.cyan}; --cobalt:${L.s3}; --violet:${L.s2}; --rose:${L.s1}; --bad:${L.red}; --bad-2:${A.bad2}; --bad-3:${A.bad3};
  --night:${A.night}; --end:${L.ink}; --on-night:${A.white}; --night-soft:${A.nightSoft};
  --accent:var(--ok); --on-accent:${A.white}; --warn:var(--bad); --warn-line:var(--line); --track:${A.track}; --on-bad:${A.white};
  --accent-ink:var(--accent); --accent-soft:var(--raise); --ok:${L.tealText}; --ok-soft:var(--raise); --bad-soft:var(--raise);
  --metal:var(--text); --metal-soft:var(--raise); --awx:var(--text); --awx-soft:var(--raise); --claude:var(--text); --claude-soft:var(--raise);
  --a-sourcing:var(--raise); --a-support:var(--raise); --a-treasury:var(--raise);
  --btn-bg:var(--text); --btn-ink:var(--bg); --btn-line:transparent; --shadow:none; --hi:none; --glow:transparent;
  --mk-bg:var(--text); --mk-ink:var(--bg); --mk-wm:var(--text);
  --font:"Mona Sans",system-ui,-apple-system,sans-serif;
  --mono:ui-monospace,"SF Mono",SFMono-Regular,"JetBrains Mono",Menlo,Consolas,monospace;
  --r-sm:12px; --r:16px; --r-lg:20px; --gut:20px;
  --s1:8px; --s2:16px; --s3:24px; --s4:40px; --s5:64px; --s6:96px;
  --ease:cubic-bezier(.2,.7,.2,1); --ease-2:cubic-bezier(.45,0,.2,1); --dur:.16s; --dur-2:.36s; --dur-3:.7s;
  color-scheme:light;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {${DARK}
} }
:root[data-theme="dark"] {${DARK}
}
`;

/** The typeface, self-hosted: weight 200 to 900, width 75 to 125 percent. `base` is "/" on a page below the root. */
export const siteFontFace = (base: "" | "/" = ""): string =>
  `@font-face { font-family: "Mona Sans"; src: url(${base}assets/${versioned("mona-sans.woff2")}) format("woff2"); font-weight: 200 900; font-stretch: 75% 125%; font-display: swap; }`;

/**
 * A checkbox in the site's own colours, light and dark: the browser's dark box is a brown grey beside this ink (22 Dec
 * 2026). `paper` is the token the tick is drawn in. The console draws the same (cloud/src/consoleLook.ts).
 */
export const tickCss = (selector: string, paper: string): string => `${selector} { appearance: none; -webkit-appearance: none; position: relative; display: inline-grid; place-content: center; width: 20px; height: 20px; margin: 0; border: 1.5px solid var(--muted); border-radius: 6px; background: transparent; cursor: pointer; }
${selector}:checked { background: var(--accent); border-color: var(--accent); }
${selector}:checked::after { content: ""; width: 6px; height: 11px; margin-top: -3px; border: solid var(${paper}); border-width: 0 2px 2px 0; transform: rotate(45deg); }
@media (forced-colors: active) { ${selector} { appearance: auto; -webkit-appearance: auto; } }`;

/** The components, at the base of every public page's style (src/redesign/ui.ts CSS). */
export const SITE_BASE_CSS = String.raw`
body { margin: 0; background: var(--bg); color: var(--text); font: 450 18px/1.5 var(--font); -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; overflow-x: clip; }
h1, h2, h3 { margin: 0; text-wrap: balance; overflow-wrap: break-word; }
h1, h2, .h-hero, .h-sec { font-stretch: 112%; font-weight: 720; letter-spacing: -.045em; line-height: .98; }
h1, .h-hero { font-size: 50px; }
h2, .h-sec { font-size: 36px; }
h3 { font-size: 21px; line-height: 1.3; letter-spacing: -.02em; }
@media (min-width: 821px) { h1, .h-hero { font-size: 76px; } h2, .h-sec { font-size: 50px; } }
.lead { font-size: 21px; color: var(--muted); line-height: 1.45; margin: 0; }
.eyebrow { font-size: 15px; line-height: 1.5; color: var(--muted); margin: 0 0 8px; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 9px; height: 54px; padding: 0 26px; border-radius: 12px; font: 640 17px/1 var(--font); text-decoration: none; border: 0; background: none; color: var(--text); box-shadow: inset 0 0 0 1.5px currentColor; cursor: pointer; white-space: nowrap; }
.btn.primary, .btn.accent { background: var(--btn-bg); color: var(--btn-ink); box-shadow: none; }
.btn.sm { height: 46px; padding: 0 20px; font-size: 16px; }
.btn:disabled { opacity: .55; cursor: default; }
@media (forced-colors: active) { .btn { border: 1px solid ButtonText; } }
:where(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]), select, textarea) { font: inherit; color: var(--text); background: var(--card); border: 1.5px solid var(--muted); border-radius: var(--r-sm); }
.card { background: none; border: 1px solid var(--line); border-radius: var(--r); }
.rows > .row { display: flex; align-items: center; gap: 20px; min-height: 76px; padding: 20px 0; }
.rows > * + * { border-top: 1px solid var(--line); }
.row > .t { flex: 1; min-width: 0; }
.row .t b { display: block; }
.row .t span { display: block; font-size: 17px; color: var(--muted); }
.row .amt { font-weight: 680; font-size: 19px; white-space: nowrap; }
@media (max-width: 820px) { .lead { font-size: 18px; } .rows > .row { gap: 8px 12px; flex-wrap: wrap; } }
/* Very wide screens (the owner: "razor-sharp in 4K"): the whole page scales up as vectors. */
@media (min-width: 2200px) { body { zoom: 1.25; } }
@media (min-width: 2800px) { body { zoom: 1.5; } }
@media (min-width: 3600px) { body { zoom: 2; } }
`;

/** The last word on every public page: the type, the focus ring, the figures. */
export const SITE_LAST_CSS = String.raw`
:where(.card,.pc,details.fold,a,button,input,textarea,select,summary):focus-visible { outline: 3px solid var(--accent); outline-offset: 3px; }
:root :is(h1, h2, .h-hero, .h-sec) { font-weight: 720 !important; font-stretch: 112%; letter-spacing: -.045em; }
:root :is(h3, h4) { font-weight: 700 !important; }
:root :is(b, strong, th, summary, .btn) { font-weight: 640 !important; }
:root body, :root body * { font-variant-numeric: normal !important; }
/* A link inside a sentence says so with a line. */
:root main :is(p, dd, td, figcaption, blockquote) > a:not([class]), :root main a.pf { text-decoration-line: underline; text-decoration-thickness: 1px; text-underline-offset: 3px; }
:root :is(.eyebrow, .pill, .tag) { font-family: var(--font); font-weight: 450; letter-spacing: 0; text-transform: none; }
`;
