/**
 * Purser's design tokens and base components (21 Dec 2026, the owner after rejecting the busy look: "the product is the
 * page"). One calm system for the site, /pilot, the hands-on demo and Purser Cloud: flat neutral surfaces, grouped cards
 * with a 1 px line, rows with a label and a plain explanation on the left and the value or control on the right.
 *
 * The rules, so a page does not drift back:
 * - Colour has a job. --accent is what you can change or sign, nothing else. --warn is held or refused, always with an
 *   icon and words. Everything else is neutral. One solid button per screen (text colour on the ground's colour).
 * - Inter only, weights 400 and 600, headlines tight. Nothing under 14 px. Tabular figures on amounts only.
 * - No shadow, gradient, glow, blur, background art or hover lift. Motion only explains a change, 150 to 200 ms.
 * Both themes follow the reader's own setting; every text colour meets WCAG AA on the surfaces it sits on.
 *
 * - PREMIUM_TOKENS: the tokens (src/redesign/ui.ts TOKENS carries them to every page).
 * - PREMIUM_BASE_CSS: the components at the base of every page's style, so a page's own rules still refine them.
 * - PREMIUM_CSS: the last word on every page: the type's weights.
 * - CONSOLE_PREMIUM_CSS: Purser Cloud's console, after its own view styles.
 */

/**
 * The names older rules use (surface, sunken, border, faint, ok, bad, a partner's colour) are the same few colours. The
 * first four are written out, not var(): a page may define --line or --card from them.
 */
const DARK = String.raw`
  --bg:#17181a; --card:#212225; --raise:#2b2c30; --line:#313237; --text:#f3f3f5; --muted:#a5a8b0;
  --surface:#212225; --sunken:#2b2c30; --border:#313237; --faint:#a5a8b0;
  --accent:#62a8ff; --on-accent:#0b1220; --warn:#f0b35a; --warn-line:#5c4a2e; --track:#46484f;
  color-scheme:dark;`;

export const PREMIUM_TOKENS = String.raw`:root {
  --bg:#f6f6f7; --card:#ffffff; --raise:#f0f0f2; --line:#e3e3e7; --text:#17181b; --muted:#5d6068;
  --accent:#2469db; --on-accent:#ffffff; --warn:#8a5300; --warn-line:#e6d3b3; --track:#c9cad0;
  --surface:#ffffff; --sunken:#f0f0f2; --border:#e3e3e7; --faint:#5d6068; --glass:var(--card); --glass-line:var(--line);
  --accent-ink:var(--accent); --accent-soft:var(--raise); --ok:var(--text); --ok-soft:var(--raise); --bad:var(--warn); --bad-soft:var(--raise); --on-bad:var(--bg);
  --metal:var(--text); --metal-soft:var(--raise); --awx:var(--text); --awx-soft:var(--raise); --claude:var(--text); --claude-soft:var(--raise);
  --a-sourcing:var(--raise); --a-support:var(--raise); --a-treasury:var(--raise);
  --btn-bg:var(--text); --btn-ink:var(--bg); --btn-line:transparent; --shadow:none; --hi:none; --glow:transparent;
  --mk-bg:var(--text); --mk-ink:var(--bg); --mk-wm:var(--text);
  --mono:ui-monospace,"SF Mono",SFMono-Regular,"JetBrains Mono",Menlo,Consolas,monospace;
  --r-sm:12px; --r:18px; --r-lg:18px; --gut:18px;
  --s1:8px; --s2:16px; --s3:24px; --s4:40px; --s5:64px; --s6:96px;
  --ease:ease-out; --dur:.16s;
  color-scheme:light;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {${DARK}
} }
:root[data-theme="dark"] {${DARK}
}
`;

/** The components, at the base of the site's style (src/redesign/ui.ts CSS). */
export const PREMIUM_BASE_CSS = String.raw`
body { margin: 0; background: var(--bg); color: var(--text); font: 400 16px/1.5 Inter, system-ui, -apple-system, sans-serif; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; overflow-x: hidden; }
h1, h2, h3 { margin: 0; letter-spacing: -.02em; line-height: 1.2; text-wrap: balance; }
h1, .h-hero { font-size: 40px; line-height: 1.06; letter-spacing: -.03em; }
h2, .h-sec { font-size: 24px; }
h3 { font-size: 16px; line-height: 1.4; letter-spacing: 0; }
@media (min-width: 760px) { h1, .h-hero { font-size: 60px; } h2, .h-sec { font-size: 28px; } }
.lead { font-size: 18px; color: var(--muted); line-height: 1.5; margin: 0; }
.eyebrow { font-size: 14px; line-height: 1.5; color: var(--muted); margin: 0 0 8px; }
/* Buttons: a neutral pill; the one solid button is the text's colour on the ground's colour. */
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 44px; padding: 0 18px; border-radius: 22px; font: 600 16px/1 Inter, system-ui, sans-serif; text-decoration: none; border: 0; background: var(--raise); color: var(--text); cursor: pointer; white-space: nowrap; }
.btn.big { height: 52px; padding: 0 24px; border-radius: 26px; }
.btn.primary { background: var(--btn-bg); color: var(--btn-ink); }
.btn.accent { background: var(--accent); color: var(--on-accent); }
.btn:disabled { opacity: .6; cursor: default; }
/* Fields: one style, at low specificity so a page's own rules still win. */
:where(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]), select, textarea) { font: inherit; color: var(--text); background: var(--card); border: 1px solid var(--line); border-radius: var(--r-sm); }
.card { background: var(--card); border: 1px solid var(--line); border-radius: var(--r); }
/* Rows: a label and a plain explanation on the left, the value or the control on the right. */
.rows > .row { display: flex; align-items: center; gap: 20px; min-height: 76px; padding: 18px 22px; }
.rows > * + * { border-top: 1px solid var(--line); }
.row > .t { flex: 1; min-width: 0; }
.row .t b { display: block; font-weight: 600; }
.row .t span { display: block; font-size: 14px; color: var(--muted); }
.row .amt { font-weight: 600; font-size: 18px; font-variant-numeric: tabular-nums; white-space: nowrap; }
@media (max-width: 760px) { .rows > .row { gap: 8px 12px; padding: 16px; flex-wrap: wrap; } }
/* Very wide screens (the owner: "razor-sharp in 4K"): the whole page scales up as vectors. */
@media (min-width: 2200px) { body { zoom: 1.25; } }
@media (min-width: 2800px) { body { zoom: 1.5; } }
@media (min-width: 3600px) { body { zoom: 2; } }
`;

/**
 * The type's last word on every page of the site and of Purser Cloud: two weights, one family, and the tags that say
 * what is test money or simulated in plain neutral words.
 */
export const LOOK_CSS = String.raw`
:root :is(h1, h2, h3, h4, b, strong, th, summary, .h-hero, .h-sec, .btn) { font-weight: 600 !important; }
:root main h1 { font-size: 40px; line-height: 1.06; letter-spacing: -.03em; }
@media (min-width: 760px) { :root main:not(.pp) h1 { font-size: 60px; } }
:root main h2 { letter-spacing: -.02em; }
/* A link inside a sentence says so with a line, not with the accent. */
:root main :is(p, dd, td, figcaption, blockquote) > a:not([class]), :root main a.pf { text-decoration-line: underline; text-decoration-thickness: 1px; text-underline-offset: 3px; }
:root :is(.eyebrow, .pill, .tag) { font-family: Inter, system-ui, sans-serif; font-weight: 400; letter-spacing: 0; text-transform: none; }
`;

export const PREMIUM_CSS = String.raw`
:where(.card,.pc,details.fold,a,button,input,textarea,select,summary):focus-visible { outline:2px solid var(--accent); outline-offset:3px; }
${LOOK_CSS}`;

/** Purser Cloud's console, after all its own view styles (cloud/src/console.ts). No change to data or permissions. */
export const CONSOLE_PREMIUM_CSS = String.raw`
.signed-in main { position:relative; min-height:80vh; overflow-x:clip; }
.signed-out .card, .auth, .signed-in .card { border-radius:var(--r); border:1px solid var(--line); background:var(--card); }
.kpi { padding:18px 22px; gap:6px; }
.kpi b { font-size:clamp(20px,1.8vw,26px); letter-spacing:-.02em; line-height:1.15; font-variant-numeric:tabular-nums; }
@media (max-width:520px) { .kpi { padding:16px; } .kpi b { font-size:20px; } }
.dcard .dh h2 { font-size:16px; letter-spacing:0; }
svg.chart .line { stroke-width:2; }
svg.ring .seg.c0 { color:var(--c0); } svg.ring .seg.c1 { color:var(--c1); } svg.ring .seg.c2 { color:var(--c2); } svg.ring .seg.c3 { color:var(--c3); } svg.ring .seg.c4 { color:var(--c4); }
.sbars .strk { height:6px; }
body:has(#demo:not([hidden])) .appbar #who .we { display:none; }
`;
