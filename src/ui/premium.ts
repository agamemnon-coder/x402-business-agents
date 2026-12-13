/**
 * Purser's visual skin: the design system's one source (PR #469, built on in the design lane, 21 Nov: the owner's
 * concept "dark violet premium enterprise fintech"; 11 Dec 2026, the owner: navy with light blue, a network over a dotted earth). Styling only: no business logic, approval semantics, network calls
 * or financial figures. Dark first; the light theme is the same system on white. Every text colour meets WCAG AA on the
 * surfaces it sits on.
 *
 * - PREMIUM_TOKENS: colours (obsidian, charcoal, violet), radii, spacing, type, motion; light and dark. src/redesign/ui.ts
 *   TOKENS carries them to every page, /try and Purser Cloud's console (src/ui/payablesKit.ts).
 * - PREMIUM_BASE_CSS: the components at the base of every page's style (ground, type, eyebrow, buttons, fields, cards,
 *   very wide screens), where the site's own base rules stood, so a page's own rules still refine them.
 * - PREMIUM_CSS: the last word on every page (hover, focus, motion), as #469 placed it.
 * - HOME_PREMIUM_CSS and CONSOLE_PREMIUM_CSS: Home's sections and the console, after their own styles.
 * The header's own style stays in src/redesign/ui.ts HEADER_CSS, the one Purser Cloud's pages share byte for byte.
 */

const DARK = String.raw`
  --bg:#020814; --surface:#071226; --sunken:#0b1a33; --border:#172a4a;
  --text:#edf3ff; --muted:#a8b7d4; --faint:#8494b8;
  --accent:#7cc4ff; --accent-soft:#0f2647; --accent-ink:#4fa6ff;
  --ok:#6ea0ff; --ok-soft:#0f2647; --bad:#ff6b70; --bad-soft:#331a22; --on-bad:#1a0607;
  --metal:#a8c6ff; --metal-soft:#0f2647; --awx:#ff8a4c; --awx-soft:#33200f; --claude:#ef9a76; --claude-soft:#33221b;
  --a-sourcing:#60a5fa; --a-support:#b3d0ff; --a-treasury:#22d3ee;
  --net:#7cc4ff; --net-dim:rgba(124,196,255,.14);
  --shadow:0 10px 38px -18px rgba(0,0,0,.85),0 0 0 1px rgba(124,196,255,.05);
  --hi:inset 0 1px 0 rgba(255,255,255,.05); --glow:rgba(80,160,255,.42);
  --glass:rgba(7,18,38,.66); --glass-line:rgba(124,196,255,.14);
  --grad-text:linear-gradient(100deg,#f3f8ff 0%,#c6e2ff 45%,#7cc4ff 85%);
  --btn-bg:linear-gradient(112deg,#c3e2ff 0%,#8ccbff 60%,#5fb1ff 100%); --btn-ink:#04112a; --btn-line:#a6d6ff;
  --mk-bg:#ffffff; --mk-ink:#000000; --mk-wm:#ffffff; --mk-line:transparent;
  color-scheme:dark;`;

/**
 * Colour by meaning (13 Dec 2026, Max): blues for structure and identity; red for refusal and negative money; green only
 * for money's gain (cash up, in the black, inflow); amber only for built, not live (simulated, sandbox only, test money,
 * staged, not run here). Green and amber live only in these two marked blocks, the tokens here and their uses in
 * TONES_CSS, as Purser Cloud's console keeps them (cloud/src/consoleClean.ts); test/site-tones.test.ts holds them there.
 */
const TONE_TOKENS = String.raw`/* MONEY-TONES-START */
:root { --gain: #34d399; --gain-soft: color-mix(in srgb, var(--gain) 12%, transparent); }
:root[data-theme="light"] { --gain: #047857; }
/* MONEY-TONES-END */
/* BUILT-NOT-LIVE-START */
:root { --built: #f5a524; --built-ink: #fbbf5a; --built-soft: color-mix(in srgb, var(--built) 10%, transparent); }
:root[data-theme="light"] { --built-ink: #92400e; }
/* BUILT-NOT-LIVE-END */
`;

const INST_DARK = "--elec:#5996f9; --sky:#7cc4ff; --peri:#8b9dff; --ice:#a8c6ff; --hud-line:rgba(124,196,255,.16); --hud-tick:#a8c6ff;";

/** Where the two tones are used on the site's pages: amber on what is built, not live; green on a money gain. */
export const TONES_CSS = String.raw`/* BUILT-NOT-LIVE-START */
:root :is(.in-tag, .pn-tag, .pill.note, .pill.run, .chip.sim, .bl-tag, .is-built) { color: var(--built-ink); border: 1px solid color-mix(in srgb, var(--built) 42%, transparent); background: var(--built-soft); }
/* BUILT-NOT-LIVE-END */
/* MONEY-TONES-START */
:root .is-gain { color: var(--gain); }
/* MONEY-TONES-END */
`;

export const PREMIUM_TOKENS = String.raw`:root {
  --bg:#f7f6fb; --surface:#ffffff; --sunken:#f0f3f8; --border:#e1e6ef;
  --text:#0e0b1a; --muted:#57536b; --faint:#646078;
  /* 30 Nov audit: #246bdd on --accent-soft was 4.45:1 (axe: run pills, small links); one step darker reads 4.56:1. */
  --accent:#2469db; --accent-soft:#ebf3ff; --accent-ink:#246bdd;
  --ok:#1f5fcf; --ok-soft:#ebf3ff; --bad:#c5363c; --bad-soft:#fdecec; --on-bad:#ffffff;
  --metal:#2a5fb0; --metal-soft:#e8f0fc; --awx:#ad4a0c; --awx-soft:#fdf0e7; --claude:#a84d2b; --claude-soft:#fbefe9;
  --a-sourcing:#2563eb; --a-support:#2f78ee; --a-treasury:#0e7490;
  --shadow:0 1px 2px rgba(16,25,40,.05),0 14px 36px -16px rgba(23,49,91,.16);
  --hi:inset 0 1px 0 rgba(255,255,255,.9); --glow:rgba(36,107,221,.28);
  --glass:rgba(255,255,255,.74); --glass-line:rgba(14,11,26,.09);
  --grad:linear-gradient(135deg,#367ef1 0%,#246bdd 55%,#1e59b9 100%);
  --grad-text:linear-gradient(100deg,#367ef1,#5292fa 55%,#246bdd);
  --btn-bg:var(--grad); --btn-ink:#ffffff; --btn-line:transparent;
  /* The Purser mark: pure black and white (the owner: "monochrome, no violet at all"), the wordmark the same. */
  --mk-bg:#000000; --mk-ink:#ffffff; --mk-wm:#000000; --mk-line:transparent;
  --mono:ui-monospace,"SF Mono",SFMono-Regular,"JetBrains Mono",Menlo,Consolas,monospace;
  --r-sm:12px; --r:20px; --r-lg:28px; --gut:16px;
  --s1:8px; --s2:16px; --s3:24px; --s4:40px; --s5:64px; --s6:104px;
  --ease:cubic-bezier(.2,.7,.2,1); --dur:.2s;
  color-scheme:light;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {${DARK}
} }
:root[data-theme="dark"] {${DARK}
}
`;

/** The components, at the base of the site's style (src/redesign/ui.ts CSS). */
export const PREMIUM_BASE_CSS = String.raw`
body { margin: 0; background: radial-gradient(1200px 520px at 70% -220px, color-mix(in srgb, var(--accent) 12%, transparent), transparent 72%) no-repeat, var(--bg); color: var(--text); font: 400 17px/1.55 Inter, system-ui, -apple-system, sans-serif; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; text-rendering: optimizeLegibility; overflow-x: hidden; }
h1, h2, h3 { margin: 0; letter-spacing: -.025em; line-height: 1.08; text-wrap: balance; }
.h-hero { font-size: clamp(38px, 5.4vw, 64px); font-weight: 780; letter-spacing: -.04em; }
.h-sec { font-size: clamp(28px, 3.4vw, 40px); font-weight: 750; letter-spacing: -.03em; }
.lead { font-size: clamp(18px, 1.6vw, 21px); color: var(--muted); line-height: 1.5; margin: 0; }
.eyebrow { font: 600 14px/1.4 var(--mono); letter-spacing: .12em; text-transform: uppercase; color: var(--faint); margin: 0 0 10px; }
/* Buttons: the violet primary, glass secondaries; one height, one radius. */
.btn { display: inline-flex; align-items: center; gap: 8px; height: 48px; padding: 0 20px; border-radius: 999px; font: 650 16px/1 Inter, system-ui, sans-serif; text-decoration: none; border: 1px solid var(--glass-line); background: var(--glass); color: var(--text); cursor: pointer; white-space: nowrap; box-shadow: var(--hi); }
.btn.primary { background: var(--btn-bg); color: var(--btn-ink); border-color: var(--btn-line); box-shadow: inset 0 1px 0 rgba(255,255,255,.3), 0 10px 32px -12px var(--glow); }
.btn.primary:hover { box-shadow: inset 0 1px 0 rgba(255,255,255,.3), 0 14px 40px -12px var(--glow); }
/* Fields: one style, at low specificity so a page's own rules still win. */
:where(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]), select, textarea) { font: inherit; color: var(--text); background: var(--sunken); border: 1px solid var(--border); border-radius: var(--r-sm); }
:where(input, select, textarea):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.card { background: linear-gradient(180deg, color-mix(in srgb, var(--accent) 3%, var(--surface)), var(--surface)); border: 1px solid var(--border); border-radius: var(--r); box-shadow: var(--hi), var(--shadow); }
/* Very wide screens (the owner: "razor-sharp in 4K"): the whole page scales up as vectors, never a narrow column in a sea
   of black. Borders stay whole device pixels (browsers snap them); text and drawings are drawn afresh at the new size. */
@media (min-width: 2200px) { body { zoom: 1.25; } }
@media (min-width: 2800px) { body { zoom: 1.5; } }
@media (min-width: 3600px) { body { zoom: 2; } }
`;

/** The last word on every page of the site (after the page's own style), as #469 placed it. */

/**
 * 11 Dec 2026 (Max: "a tight typeface, thin, not bold"; the format of a black page with a teal network): the last layer on
 * every page of the site and of Purser Cloud. Type light and tight, figures light, corners a little sharper, hairlines
 * in the accent. Weights only and colours; no layout, no words.
 */
export const LOOK_CSS = String.raw`
:root { --r-sm:10px; --r:14px; --r-lg:18px; }
body { font-weight:400; letter-spacing:-.006em; -webkit-font-smoothing:antialiased; }
:root :is(h1, h2, h3, h4, .h-sec) { font-weight:460 !important; letter-spacing:-.028em; }
:root :is(.h-hero, .e-hero h1, .signed-in #view h1) { font-weight:380 !important; letter-spacing:-.04em; }
:root :is(.btn, nav.tabs > a, nav.tabs summary, .pill, .eyebrow, .wf-k) { font-weight:500 !important; }
:root :is(ul.hstats b, .kpi b, .num, .wf-amt, .arch-cm b) { font-weight:400 !important; letter-spacing:-.03em; }
:root :is(b, strong, th, label, summary) { font-weight:560; }
.eyebrow { letter-spacing:.2em; }
/* 13 Dec 2026 (Max: "a finance security layer"): every figure in tabular numerals; the micro-labels mono, small caps. */
/* (On figures only: Inter's tabular forms widen the hyphen too, so running text keeps its own.) */
:root :is(.kpi b, table td, dd, .num, .hstats b, .bign b, .kv, .pn-amt, .rb-t) { font-variant-numeric: tabular-nums; }
:root :is(.eyebrow:not(.cloud), .pn-k, .st-n, .mp-n, .wf-k) { font-family: var(--mono); font-size: 11.5px; letter-spacing: .18em; text-transform: uppercase; }
:root[data-theme="dark"] body { background:
  radial-gradient(60% 45% at 85% 10%, rgba(124,196,255,.07), transparent 70%),
  radial-gradient(40% 35% at 0% 100%, rgba(124,196,255,.05), transparent 70%), var(--bg); }
:root[data-theme="dark"] :is(.card, .dcard, .tile, .wf, .wf-s, .wf-inv) { border-color:color-mix(in srgb, var(--accent) 14%, var(--border)); }
:root[data-theme="dark"] .btn.primary { box-shadow:0 0 0 1px color-mix(in srgb, var(--accent) 40%, transparent), 0 10px 30px -12px var(--glow); }
`;

/**
 * The instrument's tokens (13 Dec 2026, Max: "a finance security layer"): Purser's named blues, the HUD's hairline and
 * corner ticks. In the page's last style, not in PREMIUM_TOKENS, so the site's shared base style (and the header that
 * Purser Cloud shares byte for byte, test/site-header-shared.test.ts) stays as it was.
 */
const INSTRUMENT_TOKENS = String.raw`:root {
  --elec:#2f6fe0; --sky:#1d6fbf; --peri:#4b5bd0; --ice:#2f5fae; --hud-line:rgba(36,105,219,.18); --hud-tick:#2469db;
  /* A HUD frame's four corner ticks (src/redesign/instrument.ts), as one background for a frame's ::before. */
  --hud-corners:linear-gradient(var(--hud-tick),var(--hud-tick)) 0 0/12px 1px no-repeat,linear-gradient(var(--hud-tick),var(--hud-tick)) 0 0/1px 12px no-repeat,linear-gradient(var(--hud-tick),var(--hud-tick)) 100% 0/12px 1px no-repeat,linear-gradient(var(--hud-tick),var(--hud-tick)) 100% 0/1px 12px no-repeat,linear-gradient(var(--hud-tick),var(--hud-tick)) 0 100%/12px 1px no-repeat,linear-gradient(var(--hud-tick),var(--hud-tick)) 0 100%/1px 12px no-repeat,linear-gradient(var(--hud-tick),var(--hud-tick)) 100% 100%/12px 1px no-repeat,linear-gradient(var(--hud-tick),var(--hud-tick)) 100% 100%/1px 12px no-repeat;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${INST_DARK} } }
:root[data-theme="dark"] { ${INST_DARK} }
${TONE_TOKENS}`;

export const PREMIUM_CSS = String.raw`${INSTRUMENT_TOKENS}${TONES_CSS}
nav.tabs > a, nav.tabs summary { transition:background .2s ease,color .2s ease; }
nav.tabs > a:hover, nav.tabs summary:hover { color:var(--text); }
.btn { transition:transform .2s ease,border-color .2s ease,box-shadow .2s ease,background .2s ease; }
.btn:hover { transform:translateY(-2px); border-color:color-mix(in srgb,var(--accent) 50%,var(--border)); }
.card { transition:border-color .2s ease,box-shadow .2s ease; }
.card:hover { border-color:color-mix(in srgb,var(--accent) 24%,var(--border)); }
:where(.card,.pc,details.fold,a,button,input,textarea,select):focus-visible { outline:2px solid var(--accent); outline-offset:3px; }
@media(prefers-reduced-motion:reduce) { .btn,.card,nav.tabs > a,nav.tabs summary { transition:none!important; } .btn:hover {transform:none;} }
${LOOK_CSS}`;

/** Home's sections after its own style (src/redesign/home.ts): the start part's light, its cards' violet edge. */
export const HOME_PREMIUM_CSS = String.raw`
main.ent .e-hero .show > * {border-color:color-mix(in srgb,var(--accent) 26%,var(--border));}
main.ent .e-hero .btn.big {min-height:54px;}
main.ent section.e-start {background:linear-gradient(180deg,color-mix(in srgb,var(--accent) 7%,transparent),transparent 65%);}
main.ent .e-start .card {border-color:color-mix(in srgb,var(--accent) 18%,var(--border));}
`;

/**
 * Purser Cloud's console, after all its own view styles (cloud/src/console.ts). No change to data or permissions, and
 * no markup: cards on one surface with a lit edge, the KPI figures large, chart lines, bars and rings that glow in their
 * colour, the sidebar's current page lit, a faint still field of points at the top. Calm on purpose (the owner: purple
 * effects must not dominate financial screens): nothing here moves.
 */
export const CONSOLE_PREMIUM_CSS = String.raw`
/* 26 Nov (Max: "enterprise grade"): inside the console one calm surface, hairline borders, no glow; the sign-in keeps its own. */
.signed-in main { position:relative; min-height:80vh; overflow-x:clip; background: transparent; }
.signed-in main > .wrap {position:relative;z-index:1;}
.abrand .mk { background:var(--mk-bg); color:var(--mk-ink); border:0; box-shadow:none; }
.signed-out .card, .auth { border-radius:16px; border-color:color-mix(in srgb,var(--accent) 13%,var(--border)); background:linear-gradient(180deg,color-mix(in srgb,var(--accent) 4%,color-mix(in srgb,var(--surface) 90%,transparent)),color-mix(in srgb,var(--surface) 92%,transparent)); box-shadow:var(--hi),0 1px 2px rgba(16,24,40,.05),0 22px 44px -34px rgba(0,0,0,.55); }
.signed-in .card { border-radius:12px; border:1px solid var(--line); background:var(--surface); box-shadow:0 1px 2px rgba(16,24,40,.04); }
.auth .btn.primary {background:var(--btn-bg);border-color:var(--btn-line);color:var(--btn-ink);box-shadow:0 7px 26px var(--glow);}
.kpi { padding:16px 18px; gap:6px; }
.kpi b { font-size:clamp(20px,1.8vw,26px); font-weight:680; letter-spacing:-.025em; line-height:1.15; }
@media (max-width:520px) { .kpi { padding:14px; } .kpi b { font-size:20px; } }
.dcard .dh h2 { font-size:14.5px; font-weight:650; letter-spacing:-.01em; }
/* Charts: thin lines, the grid steps back. */
svg.chart .grid { stroke:color-mix(in srgb,var(--border) 70%,transparent); }
svg.chart .line { stroke-width:2; }
svg.ring .seg.c0 { color:var(--c0); } svg.ring .seg.c1 { color:var(--c1); } svg.ring .seg.c2 { color:var(--c2); } svg.ring .seg.c3 { color:var(--c3); } svg.ring .seg.c4 { color:var(--c4); }
.sbars .strk { height:6px; }
.signed-out .auth {border-color:color-mix(in srgb,var(--accent) 28%,var(--border));box-shadow:0 35px 95px -45px var(--glow);}
body:has(#demo:not([hidden])) .appbar #who .we { display:none; }
.signed-out main {background:radial-gradient(ellipse 50% 65% at 20% 44%,color-mix(in srgb,var(--accent) 12%,transparent),transparent 80%),var(--bg);}
@media print {.card, .auth { box-shadow:none; }}
`;
