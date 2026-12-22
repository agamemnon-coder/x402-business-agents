/**
 * Purser's design tokens and base components (21 Dec 2026, the owner after rejecting the busy look: "the product is the
 * page"). One calm system for Purser Cloud and the inside of /pilot (the public pages have their own look: ./siteLook.ts): flat neutral surfaces, grouped cards
 * with a 1 px line, rows with a label and a plain explanation on the left and the value or control on the right.
 *
 * The rules, so a page does not drift back:
 * - Colour has a job. --accent is what you can change or sign, nothing else. --warn is held or refused, always with an
 *   icon and words. Everything else is neutral. One solid button per screen (text colour on the ground's colour).
 * - Inter only, weights 400 and 600, headlines tight. Nothing under 14 px. Tabular figures on amounts only.
 * - No shadow, gradient, glow, blur, background art or hover lift. Motion only explains a change, 150 to 200 ms.
 * Both themes follow the reader's own setting; every text colour meets WCAG AA on the surfaces it sits on.
 *
 * - PREMIUM_TOKENS: the tokens (CONSOLE_TOKENS adds the typeface).
 * - LOOK_CSS: the last word: the type's weights.
 * - CONSOLE_PREMIUM_CSS: Purser Cloud's console, after its own view styles.
 */

import { versioned } from "./assetVersions.js";

/**
 * The names older rules use (surface, sunken, border, faint, ok, bad, a partner's colour) are the same few colours. The
 * first four are written out, not var(): a page may define --line or --card from them.
 */
const DARK = String.raw`
  --bg:#17181a; --card:#212225; --raise:#2b2c30; --line:#313237; --text:#f3f3f5; --muted:#a5a8b0;
  --surface:#212225; --sunken:#2b2c30; --border:#313237; --faint:#a5a8b0;
  --accent:#3fd0bf; --on-accent:#0b1220; --warn:#f0b35a; --warn-line:#5c4a2e; --track:#46484f;
  color-scheme:dark;`;

export const PREMIUM_TOKENS = String.raw`:root {
  --bg:#f6f6f7; --card:#ffffff; --raise:#f0f0f2; --line:#e3e3e7; --text:#17181b; --muted:#5d6068;
  --accent:#007f78; --on-accent:#ffffff; --warn:#8a5300; --warn-line:#e6d3b3; --track:#c9cad0;
  --surface:#ffffff; --sunken:#f0f0f2; --border:#e3e3e7; --faint:#5d6068; --glass:var(--card); --glass-line:var(--line);
  --accent-ink:var(--accent); --accent-soft:var(--raise); --ok:var(--text); --ok-soft:var(--raise); --bad:var(--warn); --bad-soft:var(--raise); --on-bad:var(--bg);
  --metal:var(--text); --metal-soft:var(--raise); --awx:var(--text); --awx-soft:var(--raise); --claude:var(--text); --claude-soft:var(--raise);
  --a-sourcing:var(--raise); --a-support:var(--raise); --a-treasury:var(--raise);
  --btn-bg:var(--text); --btn-ink:var(--bg); --btn-line:transparent; --shadow:none; --hi:none; --glow:transparent;
  --mk-bg:var(--text); --mk-ink:var(--bg); --mk-wm:var(--text);
  --font:Inter,system-ui,-apple-system,sans-serif;
  --mono:ui-monospace,"SF Mono",SFMono-Regular,"JetBrains Mono",Menlo,Consolas,monospace;
  --r-sm:12px; --r:18px; --r-lg:18px; --gut:18px;
  --s1:8px; --s2:16px; --s3:24px; --s4:40px; --s5:64px; --s6:96px;
  --ease:cubic-bezier(.2,.7,.2,1); --ease-2:cubic-bezier(.45,0,.2,1); --dur:.16s; --dur-2:.36s; --dur-3:.7s;
  color-scheme:light;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {${DARK}
} }
:root[data-theme="dark"] {${DARK}
}
`;

/** Purser Cloud's tokens with their typeface, Inter; the public pages have their own (./siteLook.ts). */
export const CONSOLE_TOKENS = `@font-face { font-family: Inter; src: url(assets/${versioned("inter.woff2")}) format("woff2"); font-weight: 100 900; font-display: swap; }
${PREMIUM_TOKENS}`;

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
