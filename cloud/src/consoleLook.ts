// How Purser Cloud looks (21 Dec 2026, owner-directed; one design for the site, the pilot and the portal). A settings
// screen, not a poster: flat neutral surfaces, a side list left, grouped cards of rows right, a row = a label and one
// plain line on the left, its value or its control on the right. Dark and light, as the person's device asks.
//
//   colour   has a job: the accent is what you can sign or change, the site's red ink is held or refused (always with an icon and
//            words), everything else is neutral. One solid button on a screen: the text's colour on the ground's.
//   type     Inter for rows and words, two weights (400, 600); Mona Sans, the site's face, for headings and amounts; four
//            sizes (28, 18, 16, 14; the title 24 on a phone). Nothing under 14.
//   shape    cards of radius 18 with one line, no shadow, gradient, glow, blur or background art; buttons 44 px pills.
//   motion   only where something changed.
//
// The console's pages are some twenty modules with styles of their own, written over months. flatten() puts each of
// their declarations on this scale (a size, a weight, no decoration) as the page is made, once per isolate; CONSOLE_LOOK
// comes after them and sets the tokens and the shared parts. It replaced four layers that each repainted the last
// (consoleTheme.ts, consoleClean.ts, signInLook.ts, and the site's premium skin here).

/** A font size in px on the scale. */
const step = (px: number): string => (px < 15.6 ? "14px" : px < 17.6 ? "16px" : px < 23 ? "18px" : "var(--t1)");
/** The largest px a size may reach (a clamp's last value), or null when it is not written in px (em, a variable, inherit). */
const pxOf = (v: string): number | null => { const all = [...v.matchAll(/([\d.]+)px/g)].map((m) => Number(m[1])); return all.length ? all[all.length - 1]! : null; };
const weight = (w: string): string => (Number(w) >= 550 ? "600" : "400");

/** A partner's logo, a payment card's art, a QR code, a drawn page: these keep the colours they were made with. */
const KEEPS_COLOUR = /logo|\bqr\b|ovs-k|acard|bcard|\.pc-|dk-sw|visa|pdf|canvas|\.pages|awx-?mark|partner/i;
const LITERAL = /#[0-9a-f]{3,8}\b|rgba?\([^()]*\)/gi;
/** Lightness (0 to 1) and opacity of a colour as written. */
function shade(c: string): { l: number; a: number } {
  if (c.startsWith("#")) {
    const h = c.length < 6 ? [...c.slice(1)].map((x) => x + x).join("") : c.slice(1), n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
    return { l: (Math.max(n(0), n(2), n(4)) + Math.min(n(0), n(2), n(4))) / 2, a: h.length === 8 ? n(6) : 1 };
  }
  const v = (c.match(/[\d.]+/g) ?? []).map(Number), rgb = v.slice(0, 3).map((x) => x / 255);
  return { l: (Math.max(...rgb) + Math.min(...rgb)) / 2, a: v[3] ?? 1 };
}
/** A colour written out in one view's rule becomes the token for what it does there: a ground, a line, words. */
function toToken(prop: string, value: string): string {
  return value.replace(LITERAL, (c) => {
    const { l, a } = shade(c);
    if (a === 0) return "transparent";
    if (prop.startsWith("background")) return a > 0.2 && (l < 0.2 || l > 0.93) ? "var(--surface)" : "var(--sunken)";
    if (prop === "stroke") return "var(--muted)";
    if (prop === "color" || prop === "fill") return a < 0.75 ? "var(--muted)" : "var(--text)";
    return "var(--border)";
  });
}
const tokens = (css: string): string => css.replace(/([^{}]+)\{([^{}]*)\}/g, (all, sel: string, body: string) => KEEPS_COLOUR.test(sel) || !/#[0-9a-f]{3}|rgba?\(/i.test(body) ? all
  : `${sel}{${body.replace(/((?:^|[;\s])(?:background(?:-color)?|color|fill|stroke|border(?:-[a-z]+)*|outline(?:-color)?)):([^;]*)/gi, (_a, p: string, v: string) => `${p}:${toToken(p.trim().replace(/^;/, "").trim().toLowerCase(), v)}`)}}`);

/** One stylesheet's decoration removed, its type on the scale and its own colours made tokens: declarations only, never a selector or a layout. */
export function flatten(css: string): string {
  return tokens(css
    .replace(/(?<=[;{\s])font-size:\s*([^;}!]+)/g, (all, v: string) => { const px = pxOf(v); return px === null || px === 0 ? all : `font-size: ${step(px)}`; })
    // The shorthand: "font: 650 12px/1 Inter, ..." (an icon font or `inherit` has no px and stays).
    .replace(/(?<=[;{\s])font:\s*((?:italic\s+)?)(\d{3})?\s*([\d.]+)px/g, (_a, it: string, w: string | undefined, px: string) => `font: ${it}${w ? weight(w) : "400"} ${Number(px) < 15.6 ? "14px" : Number(px) < 17.6 ? "16px" : Number(px) < 23 ? "18px" : "28px"}`)
    .replace(/(?<=[;{\s])font-weight:\s*(\d{3})/g, (_a, w: string) => `font-weight: ${weight(w)}`)
    .replace(/(?<=[;{\s])letter-spacing:\s*[^;}!]+/g, "letter-spacing: 0")
    .replace(/(?<=[;{\s])text-transform:\s*uppercase/g, "text-transform: none")
    .replace(/(?<=[;{\s])text-shadow:\s*[^;}!]+/g, "text-shadow: none")
    .replace(/(?<=[;{\s])box-shadow:\s*[^;}!]+/g, "box-shadow: none")
    .replace(/(?<=[;{\s])(-webkit-)?backdrop-filter:\s*[^;}!]+/g, "$1backdrop-filter: none")
    .replace(/(?<=[;{\s])(-webkit-)?background-clip:\s*text/g, "$1background-clip: border-box")
    .replace(/(?<=[;{\s])-webkit-text-fill-color:\s*transparent/g, "-webkit-text-fill-color: currentcolor")
    .replace(/(?<=[;{\s])(background|background-image|-webkit-mask-image|mask-image):[^;{}]*gradient\([^;{}]*/g, (_a, p: string) => `${p}: none${/!important/.test(_a) ? " !important" : ""}`)
    .replace(/(?<=[;{\s])transform:\s*translateY\(-[123]px\)/g, "transform: none"));
}

/**
 * The colours, all of them, in one place: the public site's paper, ink and lines (its light design), and its night. The
 * accent is the site's cobalt, only on what can be signed or changed; `warn` is its ink for refused, on what is held or
 * refused. Every pair of words on a ground passes AA in both (test/console-look.test.ts).
 */
export const PALETTE = {
  light: { bg: "#eef3f4", surface: "#ffffff", sunken: "#e3ebed", border: "#c5d1d6", text: "#0b1c2c", muted: "#46596a", accent: "#1f3fd6", "on-accent": "#ffffff", warn: "#bd2d08", track: "#a4b4bc" },
  dark: { bg: "#0a1826", surface: "#11243a", sunken: "#1b3350", border: "#27405c", text: "#eef3f4", muted: "#a9bccb", accent: "#8fa8ff", "on-accent": "#0a1826", warn: "#ff9470", track: "#4a627c" },
} as const;
const vars = (t: "light" | "dark"): string => `${Object.entries(PALETTE[t]).map(([k, v]) => `--${k}: ${v};`).join(" ")} color-scheme: ${t};`;

/** The look: the last word in the console's one stylesheet. */
export const CONSOLE_LOOK = String.raw`
@font-face { font-family: "Mona Sans"; src: url(/assets/mona-sans.woff2) format("woff2"); font-weight: 200 900; font-stretch: 75% 125%; font-display: swap; }
/* --- Tokens. Thrice :root, so the site's own dark and light blocks under it never win. ------------------------------ */
:root:root:root { ${vars("light")} --t1: 28px; --display: "Mona Sans", Inter, system-ui, sans-serif; --side: 264px;
  /* The names the pages' own styles ask for, each one of the ten above. */
  --faint: var(--muted); --line: var(--border); --hair: var(--border); --canvas: var(--bg); --hover: var(--sunken); --card: var(--surface);
  --accent-ink: var(--accent); --accent-soft: color-mix(in srgb, var(--accent) 12%, var(--surface)); --sky: var(--text); --tint: var(--text); --tint-2: var(--text); --ind: var(--muted);
  --ok: var(--text); --ok-soft: var(--sunken); --gain: var(--text); --gain-soft: var(--sunken); --metal: var(--text); --metal-soft: var(--sunken);
  --bad: var(--warn); --bad-soft: color-mix(in srgb, var(--warn) 12%, var(--surface)); --on-bad: var(--surface); --warn-soft: var(--bad-soft); --warn-bg: var(--bad-soft);
  --built: var(--muted); --built-ink: var(--muted); --built-soft: var(--sunken); --claude: var(--text); --claude-soft: var(--sunken); --awx: var(--text); --awx-soft: var(--sunken);
  --btn-bg: var(--text); --btn-ink: var(--bg); --btn-line: transparent; --shadow: none; --lift: none; --hi: none; --glow: transparent; --grad: none; --hud-tick: transparent; --hud-line: var(--border);
  --cl-glass: var(--surface); --cl-glass-2: var(--surface); --cl-line: var(--border); --cl-line-hi: var(--border); --cl-r: 18px; --cl-gap: 16px; --cl-pad: 20px; --cl-ease: ease;
  --r: 18px; --r-sm: 12px; --r-lg: 18px;
  /* Charts: one ink in steps, each part named beside it. */
  --c0: var(--text); --c1: color-mix(in srgb, var(--text) 62%, var(--surface)); --c2: color-mix(in srgb, var(--text) 40%, var(--surface)); --c3: color-mix(in srgb, var(--text) 25%, var(--surface)); --c4: color-mix(in srgb, var(--text) 14%, var(--surface)); --fin: var(--c1);
  --g0: var(--c0); --g1: var(--c1); --g2: var(--c2); --g3: var(--c3); --g4: var(--c1); --g5: var(--c2); --a-sourcing: var(--c0); --a-support: var(--c1); --a-treasury: var(--c2); }
@media (prefers-color-scheme: dark) { :root:root:root { ${vars("dark")} } }
@media (max-width: 760px) { :root:root:root { --t1: 24px; } }

/* --- Ground and type ------------------------------------------------------------------------------------------------- */
:root:root body, body.signed-in, body.signed-out { background: var(--bg); color: var(--text); font: 400 16px/1.5 Inter, system-ui, sans-serif; letter-spacing: 0; }
:root :is(h1, h2, h3, h4, b, strong, th, summary, label), .signed-in #view :is(h2, h3, b, strong, th) { font-weight: 600 !important; }
:root body #view h1, .auth h1 { font-size: var(--t1); font-weight: 600 !important; line-height: 1.15; margin: 0; text-wrap: balance; }
/* The site's display face, for headings and amounts only (no tabular figures on it: they bring slashed zeros). */
:root body :is(#view h1, .auth h1, .si-brand, .abn) { font-family: var(--display); font-stretch: 112%; font-weight: 700 !important; letter-spacing: -.035em; } .signed-in #view :is(h2, .dcard .dh h2, .vx-card h2) { font-family: var(--display); font-stretch: 108%; font-weight: 650 !important; letter-spacing: -.02em; }
:root body #view :is(.row-s .amt, .ovk-v, .dhead .amt, .tile .v, .kpi b, .pp-big b, .pp-num) { font-family: var(--display); font-variant-numeric: normal; font-weight: 650 !important; letter-spacing: -.02em; }
.signed-in #view { font-size: 16px; } .signed-in #view :is(h2, .dcard .dh h2, section > h2, .vx-card h2) { font-size: 18px; line-height: 1.35; }
.signed-in #view h3 { font-size: 16px; }
.signed-in #view :is(td, th, p, li, dd, dt, small, label, .sub, .fine, .meta, code, summary) { line-height: 1.5; } .signed-in #view small { font-size: 14px; }
#view > .head { margin: 0 0 24px; } #view > .head .eyebrow { display: none; } #view > .head .lede { margin: 4px 0 0; font-size: 16px; color: var(--muted); max-width: 64ch; }
:is(.num, td.num) { font-variant-numeric: tabular-nums; }
:where(a) { color: var(--text); } .signed-in #view :is(p, li, td, dd, .sub, .lede) > a:not(.btn) { color: var(--accent); }
.m { color: var(--muted); } .m.s, .s { font-size: 14px; }
:root :focus-visible { outline: 2px solid var(--accent) !important; outline-offset: 3px !important; }
.signed-in * { scrollbar-width: thin; scrollbar-color: var(--track) transparent; }

/* --- Cards and rows -------------------------------------------------------------------------------------------------- */
.signed-in #view :is(.card, .dcard, .vx-card, .tile, .isc, a.ovk, .awov, .awcard, .cx-card, .rs, .pffb, .card.agent), .auth { background: var(--surface) !important; border: 1px solid var(--border) !important; border-radius: 18px !important; }
.signed-in #view :is(.card, .dcard) :is(.card, .dcard, .tile) { border-radius: 12px !important; }
/* .rows: the settings screen's own shape. A row's first part takes the room, its value or control sits right. */
.rows { display: block; padding: 0 !important; overflow: hidden; }
.row-s { display: flex; align-items: center; gap: 8px 20px; padding: 16px 22px; min-height: 72px; } .row-s + .row-s, .rows > * + .row-s { border-top: 1px solid var(--border); }
.row-s > div:first-child { flex: 1 1 auto; min-width: 0; } .row-s b { display: block; overflow-wrap: anywhere; } .row-s .m { display: block; font-size: 14px; overflow-wrap: anywhere; }
a.row-s { color: inherit; text-decoration: none; } a.row-s:hover { background: var(--sunken); }
.row-s .amt { font-weight: 600; white-space: nowrap; } .row-s .st { justify-content: flex-end; min-width: 150px; font-size: 14px; }
.rows > p, .rows > [role="status"]:not(:empty) { padding: 12px 22px; margin: 0; border-top: 1px solid var(--border); }
.lab { display: flex; justify-content: space-between; gap: 12px; margin: 28px 4px 8px; font-size: 14px; color: var(--muted); } :root body.signed-in #view .lab h2 { font-family: inherit; font-stretch: normal; font-size: 14px; font-weight: 400 !important; margin: 0; letter-spacing: 0; color: var(--muted); } .lab:first-child { margin-top: 0; }
@media (max-width: 760px) { .row-s { flex-wrap: wrap; padding: 14px 16px; } .row-s > div:first-child { flex: 1 1 55%; } .row-s > .btn { width: 100%; justify-content: center; } .row-s .st { width: 100%; justify-content: flex-start; min-width: 0; } }

/* --- Buttons, fields, marks ------------------------------------------------------------------------------------------ */
:root body :is(.btn, a.btn) { height: 44px; min-height: 44px; padding: 0 18px; border-radius: 22px; border: 0; background: var(--sunken); color: var(--text); font: 600 14px/1.2 Inter, system-ui, sans-serif; white-space: nowrap; transition: none; filter: none; }
:root body .btn + .btn { margin-left: 0; } :is(.row2, .acts, .tools) { display: flex; flex-wrap: wrap; gap: 10px; }
:root body .btn.primary { background: var(--text) !important; color: var(--bg) !important; } :root body .btn.sign { background: var(--accent) !important; color: var(--on-accent) !important; } :root body .btn.danger { color: var(--text); }
:root body .btn.big { height: 52px; min-height: 52px; border-radius: 26px; padding: 0 24px; font-size: 16px; } .btn.wide { width: 100%; justify-content: center; }
:root body .btn:hover:not(:disabled) { background: color-mix(in srgb, var(--text) 12%, var(--sunken)); } :root body .btn.primary:hover:not(:disabled) { background: color-mix(in srgb, var(--text) 88%, var(--bg)) !important; } :root body .btn.sign:hover:not(:disabled) { background: color-mix(in srgb, var(--accent) 88%, var(--text)) !important; }
:root body .btn:disabled { opacity: .5; cursor: default; } :root body .btn :is(svg, .i) { width: 18px; height: 18px; }
.linkish { background: none; border: 0; padding: 0; color: var(--accent); font: inherit; cursor: pointer; text-decoration: none; }
:root body :is(input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"]), select, textarea) { min-height: 44px; padding: 0 14px; border-radius: 12px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font: 400 16px/1.4 Inter, system-ui, sans-serif; }
:root body textarea { padding: 12px 14px; } :root body select { padding-right: 34px; } input[type="checkbox"] { accent-color: var(--accent); width: 20px; height: 20px; }
/* Settings: the search, the list, the rows. */
.signed-in #view .set-nb { min-height: 44px; padding: 0 14px; border-radius: 12px; color: var(--muted); } .signed-in #view .set-nb .ic, .signed-in #view .set-nb[aria-current="true"] .ic { color: inherit; } .signed-in #view .set-nb[aria-current="true"] { background: var(--sunken); color: var(--text); font-weight: 600; } .signed-in #view .set-ngl { padding: 0 14px; color: var(--muted); }
:root .signed-in #view .set-sec > h2.set-sh { font-family: inherit; font-stretch: normal; font-size: 14px; font-weight: 400 !important; color: var(--muted); letter-spacing: 0; } .signed-in #view .set-row { padding: 16px 22px; min-height: 68px; } .signed-in #view .set-row.set-lead { background: none; } .signed-in #view .set-rt { font-size: 16px; font-weight: 600; } .signed-in #view .set-me .set-rc, .signed-in #view .set-me .sav { justify-self: start; } .signed-in #view .set-row.set-me .sav { display: grid; place-items: center; }
/* A status is words, with an icon; only held and refused have a colour. */
:root body :is(.pill, .st, .chip:not(button), .ov-st, .ovc, .obadge, .ovs-run, .ast, .rlabel, .rg-chip) { background: none; border: 0; padding: 0; border-radius: 0; color: var(--muted); font-size: 14px; font-weight: 400; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
:root body :is(.pill.bad, .pill.warn, .st.blocked, .st.needs_review, .st.needs_vendor, .ovc.warn, .ovc.bad, .ov-st.warn, .ov-st.bad, .st.held, .ast.paused, .ast.revoked, .w1) { color: var(--warn); }
.st .ic svg, .pill svg { width: 17px; height: 17px; }
:root body #view button.chip, .signed-in #view .chips button { height: 40px; padding: 0 16px; border-radius: 20px; border: 0; background: none; color: var(--muted); font: 400 14px/1 Inter, system-ui, sans-serif; } :root body #view button.chip[aria-pressed="true"] { background: var(--sunken); color: var(--text); font-weight: 600; }
:is(.note-info, .note-ok, .note-bad, .note-warn) { margin: 0; padding: 12px 16px; border: 0 !important; border-radius: 12px; background: var(--sunken) !important; color: var(--text) !important; font-size: 14px; line-height: 1.5; } .note-bad { color: var(--warn) !important; background: var(--warn-soft) !important; }
:is(.av2, .sav, .av)[class] { background: var(--sunken) !important; color: var(--text) !important; } .signed-in #view .ovk-i, .signed-in #view .tile .l .ic { background: none !important; color: var(--muted) !important; }
.signed-in #view :is(table) { font-size: 14px; } .signed-in #view :is(th, .row.th, .trow.th, .ov-th) { background: none !important; color: var(--muted) !important; font-size: 14px; font-weight: 400 !important; }
.signed-in #view :is(.table, table) td { border-color: var(--border); } .signed-in #view tbody tr:hover { background: none; }
/* Bars and meters: one ink on a quiet track. */
:is(.ac-bar, .rg-bar, .pp-cbar, .pp-bar, .meter, .strk, .isb) { background: var(--sunken) !important; } :is(.ac-bar > span, .rg-bar > span, .pp-cbar i, .pp-bar > span, .pp-day .rel, .meter > span, .sf, .isb > *) { background: var(--text) !important; }
.awskel i, .skel i { background: var(--sunken); }

/* --- The frame: a side list, a quiet top line, the page ---------------------------------------------------------------- */
.signed-out .appbar, .signed-out #foot, .signed-out .btabs, .signed-out #pask-fab, .signed-out #pvoice-fab { display: none !important; }
.abrand .mk, .si-brand .mk { width: 30px; height: 30px; border-radius: 9px; background: var(--text); color: var(--bg); display: grid; place-items: center; flex: none; } .abrand .mk svg, .si-brand .mk svg { width: 19px; height: 19px; }
.signed-in :is(.appbar, .ctop) { background: var(--bg); border-color: var(--border); }
#top-slot { display: none; }
@media (min-width: 1024px) {
  .signed-in { --top: 72px; } .signed-in .appbar { border-right: 0; padding: 8px 8px 8px 16px; } .signed-in .abrand { height: 48px; font-size: 18px; padding: 0 10px; gap: 10px; } .abn span { color: var(--muted); font-weight: 400; }
  .signed-in .appbar nav.apptabs { margin-top: 12px; gap: 2px; } .signed-in .appbar nav.apptabs a { height: 44px; padding: 0 14px; gap: 12px; border-radius: 12px; font-size: 16px; font-weight: 400; color: var(--muted); }
  .signed-in .appbar nav.apptabs a .ic, .signed-in .appbar nav.apptabs a[aria-current="page"] .ic { color: inherit; } .signed-in .appbar nav.apptabs a[aria-current="page"] { background: var(--sunken) !important; color: var(--text); font-weight: 600; } .signed-in .appbar nav.apptabs a::before { display: none !important; }
  .signed-in .apptabs .ng:not(.sep) { display: block; margin: 18px 14px 4px; padding: 0; font-size: 14px; font-weight: 400; color: var(--muted); } .signed-in .apptabs .ng::before { display: none; } .signed-in .apptabs .ng[hidden] { display: none; }
  .signed-in #tabs a[data-n]::after { background: none; color: var(--muted); padding: 0; font-weight: 400; }
  .signed-in .appbar #co { align-items: center; } .signed-in .appbar #co .av { grid-row: 1; } .signed-in .appbar #co:has(.aw:not(:empty)) .av { grid-row: 1 / span 2; }
  .signed-in .appbar .cosw { margin-top: 4px; border: 0; background: none; border-radius: 12px; } .signed-in .appbar .cosw:hover { background: var(--sunken); } .signed-in .appbar .co-more { border: 0; } .signed-in .appbar #co { padding: 8px 10px; font-size: 14px; } .signed-in .appbar #co .av { width: 30px; height: 30px; border-radius: 9px; }
  .signed-in .appbar #who, .signed-in .appbar #out { border: 0; font-size: 14px; }
  .signed-in .ctop { border: 0; padding: 0 40px; gap: 8px; } .signed-in .ctop .crumbs { visibility: hidden; } .signed-in main > .wrap { max-width: 1120px; margin: 0; padding: 0 40px; } .signed-in #view { padding-top: 8px; padding-bottom: 88px; }
  .signed-in .kbtn { height: 44px; padding: 0 16px; border: 0; border-radius: 22px; background: var(--sunken); color: var(--muted); font-size: 14px; font-weight: 400; } .kbtn .kt { min-width: 0; } .kbtn kbd { background: none; padding: 0; font: 400 14px/1 Inter, system-ui, sans-serif; }
  #top-slot { display: inline-flex; gap: 8px; align-items: center; }
  #top-slot :is(#pask-fab, #pvoice-fab, #fbfab) { position: static; width: auto; height: 44px; min-width: 44px; padding: 0 13px; border: 0; border-radius: 22px; background: var(--sunken); color: var(--text); font: 600 14px/1 Inter, system-ui, sans-serif; display: inline-flex; align-items: center; gap: 8px; transform: none; }
  #top-slot :is(#pask-fab, #pvoice-fab, #fbfab) { box-shadow: none !important; background: var(--sunken) !important; border: 0 !important; color: var(--text) !important; } #top-slot [hidden] { display: none !important; } #top-slot #pask-fab::after { display: none; } #top-slot :is(#pask-fab, #pvoice-fab) svg { width: 18px; height: 18px; } #top-slot #pask-fab > svg { display: none; } #top-slot #pask-fab .ask-ic { display: inline-grid; } #top-slot #fbfab .ic { color: inherit; }
}
@media (max-width: 1023px) {
  .signed-in .appbar .wrap { height: 64px; padding: 0 16px; } .signed-in main { padding-top: 8px; } .signed-in #view { padding-bottom: 40px; }
  .signed-in .btabs { background: var(--bg); border-color: var(--border); } .btabs a { color: var(--muted); font-size: 14px; font-weight: 400; } .btabs a[aria-current="page"] { color: var(--text); font-weight: 600; }
  .signed-in #subnav { background: none; padding: 0; gap: 4px; margin-bottom: 20px; } #subnav a { height: 44px; padding: 0 14px; border-radius: 12px; font-size: 14px; font-weight: 400; } #subnav a[aria-current="page"] { background: var(--sunken); font-weight: 600; } #subnav a .ic { display: none; }
  .appbar :is(#pask-fab, #pvoice-fab) { width: 44px !important; height: 44px !important; color: var(--text) !important; background: none !important; }
  .appbar #fbfab { position: static; width: 44px; height: 44px; padding: 0; justify-content: center; border: 0; background: none; } .appbar #fbfab span:not(.ic) { display: none; } .appbar #fbfab .ic svg { width: 20px; height: 20px; }
  .signed-in .who-am-i #co { border: 0; background: none; padding: 0 4px; font-size: 14px; } .signed-in #ask-slot { gap: 0; }
}
.fbfab { background: var(--sunken); color: var(--text); border: 1px solid var(--border); } .fbfab .ic { color: inherit; } .fbpanel, #pvoice, dialog, .co-menu { background: var(--surface) !important; color: var(--text) !important; border: 1px solid var(--border) !important; border-radius: 18px !important; }
/* The test-money line sits on the page's top line; it says so on every page and takes no room of its own. */
@media (min-width: 1024px) { .signed-in .sandboxbar { position: sticky; top: 0; z-index: 21; height: 0; padding: 0; } .signed-in .sandboxbar .wrap { padding: 0 40px; } .signed-in .sandboxbar p { padding: 26px 0 0; width: max-content; } }
.sandboxbar, .stopbar { background: none; border: 0; color: var(--muted); font-size: 14px; } .sandboxbar .wrap, .stopbar .wrap { max-width: 1120px; margin: 0; } .sandboxbar p, .stopbar p { margin: 0; padding: 10px 0 0; } .sandboxbar .ic, .sandboxbar svg { color: inherit; } .sandboxbar a { color: var(--muted); } .sandboxbar b { border: 0; padding: 0; font-weight: 400; } .stopbar { color: var(--warn); }
#sandboxbar :is(a, .ic, svg, b) { display: none; } #foot { font-size: 14px; color: var(--muted); border: 0; }

/* --- The way in ------------------------------------------------------------------------------------------------------- */
:root body.signed-out { display: block; } .signed-out main { min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 32px 18px; margin: 0; } .signed-out main > .wrap { width: 100%; max-width: none; padding: 0; margin: 0; } .signed-out :is(.ctop, .subnav-wrap) { display: none; }
.si { display: grid; justify-items: center; gap: 24px; width: 100%; } .si-brand { display: inline-flex; align-items: center; gap: 10px; min-height: 44px; font-size: 18px; font-weight: 600; text-decoration: none; color: var(--text); } .si-foot { margin: 0; font-size: 14px; color: var(--muted); }
.signed-out .auth { width: 100%; max-width: 420px; margin: 0; padding: 32px; display: grid; gap: 12px; } .signed-out .auth.wide { max-width: 640px; } .signed-out .auth:is(.start, .platform) { max-width: 560px; }
.auth h1 { margin: 0 0 12px !important; } .signed-out .auth :is(p, .btn, .btn.primary.big, details, .or, .addr, .alt-row, label, input) { margin-top: 0; margin-bottom: 0; } .auth > p.m { margin: -4px 0 8px; } .auth .pv { width: 18px; height: 18px; display: inline-grid; } .auth .pv svg { width: 18px; height: 18px; } .auth .btn { gap: 10px; }
.auth .or { display: flex; align-items: center; gap: 12px; color: var(--muted); font-size: 14px; } .auth .or::before, .auth .or::after { content: ""; flex: 1; height: 1px; background: var(--border); }
.auth .si-st:empty { display: none; } .auth .si-st { display: grid; gap: 8px; } .auth .si-new { margin-top: 8px; font-size: 14px; color: var(--muted); } .auth .si-new :is(a, .linkish), .auth details a, .auth .consent a { color: var(--accent); font-weight: 400; } .auth .si-new :is(a, .linkish) { display: inline-flex; align-items: center; min-height: 24px; }
.auth details.lost { font-size: 14px; color: var(--muted); } .auth details.lost summary { min-height: 32px; display: flex; align-items: center; color: var(--muted); font-weight: 400 !important; cursor: pointer; } .auth details.lost:not([open]) summary::before { content: none; } .auth details.lost summary::after { content: "+"; margin-left: auto; } .auth details.lost[open] summary::after { content: "–"; } .auth details.lost[open] { display: grid; gap: 10px; margin: 0; font-size: 14px; }
.auth details .field { width: 100%; } .auth label.consent { display: flex; align-items: flex-start; gap: 10px; font-size: 14px; font-weight: 400 !important; color: var(--muted); line-height: 1.5; margin: 4px 0; } .auth label.consent input { flex: none; margin: 0; }
.auth .rows { border: 1px solid var(--border); border-radius: 12px; } .auth .row-s { flex-wrap: wrap; padding: 16px; } .auth .row-s > div:first-child { flex: 1 1 100%; } .auth .row-s .btn { height: 44px; min-height: 44px; font-size: 14px; border-radius: 22px; }
.auth .stage { display: grid; gap: 12px; } .auth .tm-chip { font-size: 14px; color: var(--muted); background: none; padding: 0; border: 0; } .auth .addr { display: flex; border: 0; background: none; } .auth .addr span { color: var(--text); align-self: center; padding-left: 10px; font-size: 14px; }
@media (max-width: 480px) { .signed-out main { place-items: start stretch; padding: 16px; } .signed-out .auth { padding: 24px 20px; } }
.signed-in .ro { margin: 0 0 20px; }

/* --- The pilot's page: its steps as rows, its picture on the scale ------------------------------------------------------ */
.pp-trail { display: block; margin: 0; } .pp-trail::before, .pp-art { display: none !important; } .pp-trail li + li { border-top: 1px solid var(--border); }
.pp-tile { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; justify-items: start; align-items: center; gap: 0 14px; padding: 14px 0; text-align: left; border: 0; border-radius: 0; background: none; color: var(--text); height: auto; } .pp-tile:hover .pp-lab { text-decoration: underline; text-underline-offset: 3px; }
.pp-st { position: static; grid-row: 1 / span 2; width: 28px; height: 28px; border: 0; background: var(--sunken); color: var(--text); } .pp-lab { grid-column: 2; font-size: 16px; font-weight: 600; } .pp-sub { grid-column: 2; } .pp-num { grid-column: 3; grid-row: 1 / span 2; margin: 0; font-size: 18px; font-weight: 600; }
.pp-stepcard, .pp-checks, .pp-claude, .pp-drip, .pp-saved, .pp-where, .pp-flowcard, .pp-more { padding: 20px 22px !important; margin-bottom: 16px; } .signed-in #view :is(.pp-stepcard, .pp-checks, .pp-claude, .pp-drip, .pp-saved, .pp-where, .pp-flowcard) h2 { font-size: 18px !important; font-weight: 600 !important; color: var(--text) !important; }
.pp-flow :is(.pp-k, .pp-s) { font: 400 15px Inter, system-ui, sans-serif; fill: var(--muted); } .pp-flow .pp-v { font: 600 24px Inter, system-ui, sans-serif; fill: var(--text); } @media (max-width: 900px) { .pp-flowcard { display: none; } }
.pp-tiles .tile { border-radius: 0 !important; border-width: 0 0 0 1px !important; } .pp-tiles .tile .v { font-size: 18px !important; font-weight: 600 !important; color: var(--text) !important; } .pp-pace > .btn, .pp-assume .btn, .pp-links .btn { border-radius: 22px !important; border: 0 !important; background: var(--sunken) !important; color: var(--text) !important; } .pp-pace > .btn.primary { background: var(--text) !important; color: var(--bg) !important; } .pp-pace > select { border-radius: 12px !important; font-size: 16px !important; color: var(--text) !important; }
.pp-legal-t, .pp-more-t { border: 0; background: var(--sunken); color: var(--text); } .pp-more-ic, .pp-sign-ic, .pp-more-h .ic { border: 0; color: var(--text) !important; } .pp-checks table th :is(small, .sub) { display: block; }
/* --- An invoice's page and the list ------------------------------------------------------------------------------------- */
.signed-in #view .updrop, .signed-in #view .drop { background: none; border: 1px dashed var(--track); border-radius: 18px; } .isum, .isbar { display: none !important; } .acn { background: var(--sunken) !important; color: var(--text) !important; } .signed-in #view table tr:nth-child(n) td { background: none; }
.signed-in #view details > summary { cursor: pointer; min-height: 32px; display: flex; align-items: center; gap: 6px; } .signed-in #view .card.panel, .signed-in #view .dcard { padding: 20px 22px; } .signed-in #view .stack, .signed-in #view .docs { display: grid; gap: 16px; align-content: start; }

/* The signed payment's note, plain until the site's drawing fills its slot; printed alone. */
.snote { border: 1px solid var(--border); border-radius: 12px; padding: 20px 22px; } .snote p { margin: 0; overflow-wrap: anywhere; } .sn-top { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px 14px; } .sn-no { color: var(--warn); font-weight: 600; white-space: nowrap; }
:root body #view .snote .sn-amt { font-family: var(--display); font-stretch: 112%; font-weight: 700; font-size: 28px; line-height: 1.2; letter-spacing: -.035em; margin: 16px 0 4px; } .snote .sn-to { font-weight: 600; } .snote .sn-by { font-weight: 600; margin-top: 16px; } .snote .sn-sb { margin-top: 16px; }
.signed-note .acts { margin: 14px 0 0; } .sn-fp { overflow-wrap: anywhere; white-space: normal !important; font-size: 14px; }
@media print { body.print-note * { visibility: hidden; } body.print-note [data-slot="signed-note"], body.print-note [data-slot="signed-note"] * { visibility: visible; } body.print-note [data-slot="signed-note"] { position: absolute; inset: 0 0 auto 0; } }
.ai-line { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 14px; font-size: 14px; color: var(--muted); } .ai-line .ic { flex: none; margin-top: 2px; } .ai-line svg { width: 17px; height: 17px; }

/* --- What needs me now ----------------------------------------------------------------------------------------------- */
.td-m { display: block; color: inherit; text-decoration: none; } .td-m:hover b { text-decoration: underline; text-underline-offset: 3px; } .td-r .st { width: 178px; } .st.held { color: var(--warn) !important; } .td-r .btn.sign { min-width: 104px; justify-content: center; } .w1 { color: var(--warn); } .w1 .ic { display: inline-block; vertical-align: -3px; }
.lab a { color: var(--muted); } .td-note { margin: 0 0 20px; }
@media (max-width: 760px) { .td-r { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px 12px; } .td-r > div:first-child { grid-row: 1 / span 2; } .td-r .amt { text-align: right; } .td-r .st { width: auto; justify-content: flex-end; } .td-r .btn.sign { width: auto; justify-self: end; } }
.signed-in:has(#view .td-lede) .sandboxbar { display: none; }

/* --- What the pages' own layouts keep from the layers this replaced ------------------------------------------------------ */
.wg-size { display: inline-flex; padding: 2px; border-radius: 12px; background: var(--sunken); } .wg-size button { min-width: 32px; min-height: 32px; border: 0; border-radius: 10px; background: none; color: var(--muted); font: 400 14px/1 Inter, system-ui, sans-serif; cursor: pointer; } .wg-size button[aria-pressed="true"] { background: var(--surface); color: var(--text); }
.wg[data-size="s"] .dh p, .wg[data-size="s"] .ovk-s, .wg[data-size="s"] .fine, .wg[data-size="s"] .sub { display: none; } .wg[data-size="s"] .ov-tr:nth-child(n+4), .wg[data-size="s"] .ov-feed li:nth-child(n+4) { display: none; } .wg[data-size="l"].ov-row > * { grid-column: span 12 !important; }
.signed-in .empty.state { display: grid; justify-items: start; gap: 6px; padding: 24px 22px; text-align: left; border: 1px solid var(--border); border-radius: 18px; background: var(--surface); } .signed-in .empty.state .st-i { color: var(--muted); } .signed-in .empty.state.bad .st-i { color: var(--warn); } .signed-in .empty.state .st-s { max-width: 60ch; color: var(--muted); font-size: 14px; } .signed-in .empty.state .st-a { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 8px; }
.signed-in .dash.ov2, .signed-in .ov-row { gap: 16px; } .rise { opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important; } .signed-in #view .dash.ov2 .as-d .as-dt, .signed-in #view .awov.down .awov-s { display: none; } .dash.ov2::before { display: none; }
.agp .vx-card { padding: 20px; display: grid; gap: 12px; } .agp .vx-card > h2 { margin: 0; } .agp .vx-card[hidden] { display: none; } .agp-list { display: grid; gap: 10px; } .agp-item { display: grid; gap: 6px; padding: 14px 16px; border: 1px solid var(--border); border-radius: 12px; } .agp-item.focus { border-color: var(--accent); } .agp-item .l { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; } .agp-item p { margin: 0; } .agp-empty { margin: 0; color: var(--muted); font-size: 14px; }
.agp .pfin { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); } .agp .vx-card > h3 { margin: 6px 0 0; } .agp-reg tr.agp-on td { background: var(--accent-soft); } .agp-reg td .sub, .agp-req td .sub { display: block; } .agp-acts { justify-content: flex-end; flex-wrap: nowrap; gap: 6px; }
.agp-a2h { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 10px 20px; } .agp-a2h :is(h2, p) { margin: 0; } .agp-a2h p { margin-top: 4px; max-width: 72ch; } .agp-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; } .agp-f { display: grid; gap: 6px; padding: 12px 14px; border-left: 1px solid var(--border); min-width: 0; align-content: start; } .agp-f:first-child { border-left: 0; } .agp-f .rg-bar { width: 100%; } .agp-ep { font-size: 14px; color: var(--muted); align-self: center; }
.agp-rcpt { display: grid; gap: 8px; padding: 12px 14px; margin-top: 6px; border: 1px solid var(--border); border-radius: 12px; min-width: 240px; } .agp-rcpt p { margin: 0; } .agp-dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 12px; margin: 0; font-size: 14px; } .agp-dl dt { color: var(--muted); } .agp-dl dd { margin: 0; min-width: 0; overflow-wrap: anywhere; } .agp-sig { display: block; }
@media (max-width: 760px) { .agp-f { border-left: 0; border-top: 1px solid var(--border); } .agp-f:first-child { border-top: 0; } }
@media (min-width: 900px) { .ilist-tools { flex-wrap: nowrap; } .ilist-tools > select.field { flex: 0 1 190px; width: auto; min-width: 0; } .ilist-tools > .ilist-d { flex: 0 0 auto; } .ilist-tools > .btn { flex: none; } }
.signed-in .trow .rail .rc { display: block; max-width: 100%; padding: 0; background: none; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .signed-in .trow .rail .rc::before { display: inline-block; margin: 0 6px 0 0; }
.signed-in #view :is(code.vx-hash, code.idc, .mono, .table td.num, .vx table td.num) { white-space: nowrap; }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
`;
