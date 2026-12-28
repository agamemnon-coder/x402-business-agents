// How Purser Cloud looks (21 Dec 2026, the owner's choice of design; the site and the pilot share its paper, ink and type).
// A grouped menu on the left, a quiet line on top, white cards of rows on a light paper, real figures first.
//
//   colour   has a job: teal is on, paid or signed; red is a problem; cobalt and teal are the charts' two series; the seals
//            carry their own inks. Everything else is ink on paper. A colour never speaks alone: words stand beside it.
//   type     Mona Sans, the site's face, for everything; headings a little wider. Title 38 (31 on a phone), sections 18,
//            rows 16 and 14, a group's name 13.
//   shape    white cards of radius 14 with one line, buttons of radius 9 (ink, or an outline), no shadow and no decoration.
//   motion   only where something changed.
//
// The console's pages are some twenty modules with styles of their own, written over months. flatten() puts each of
// their declarations on this scale (a size, a weight, no decoration) as the page is made, once per isolate; CONSOLE_LOOK
// comes after them and sets the tokens and the shared parts. It replaced four layers that each repainted the last
// (consoleTheme.ts, consoleClean.ts, signInLook.ts, and the site's premium skin here).

import { FAMILY, OLDER } from "../../src/ui/family.js";

/** A font size in px on the scale. */
const step = (px: number): string => (px < 15.6 ? "14px" : px < 17.6 ? "16px" : px < 23 ? "18px" : "var(--t1)");
/** The largest px a size may reach (a clamp's last value), or null when it is not written in px (em, a variable, inherit). */
const pxOf = (v: string): number | null => { const all = [...v.matchAll(/([\d.]+)px/g)].map((m) => Number(m[1])); return all.length ? all[all.length - 1]! : null; };
const weight = (w: string): string => (Number(w) >= 550 ? "600" : "400");

/** A partner's logo, a payment card's art, a QR code, a drawn page: these keep the colours they were made with. So does the dimming behind a window: a solid ground there hides the page. */
const KEEPS_COLOUR = /logo|\bqr\b|ovs-k|acard|\.pc-|dk-sw|visa|pdf|canvas|\.pages|awx-?mark|partner|::backdrop/i;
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
    // One face, and its own figures: asked for tabular ones it slashes the zeros.
    .replace(/(?<![\w-])Inter,\s*(?:system-ui|ui-sans-serif|-apple-system)[^;}!"]*/g, "var(--face)")
    .replace(/(?<=[;{\s])font-variant-numeric:\s*[^;}!]+/g, "font-variant-numeric: normal")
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
 * The colours under the portal's own names, from the family's one file (src/ui/family.ts): paper and ink by day, night by night. `ok` is what is on, paid or
 * signed; `warn` is what was refused, and reaches the page as --refused only (REFUSED below); `accent` is a link, a focus and the charts' first series (`c2` the second). Every pair of
 * words on a ground passes AA in both (test/console-look.test.ts).
 */
const paletteOf = <T extends "light" | "dark">(t: T) => {
  const f = FAMILY[t], o = OLDER.portal[t];
  return { bg: f.ground, surface: f.sheet, sunken: f.tint, border: f.line, edge: f.edge, text: f.ink, muted: f.soft, accent: f.tealText, "on-accent": o.onAccent, ok: f.tealText, warn: f.red, track: o.track, wash: o.wash, ser1: f.teal, ser2: f.soft };
};
export const PALETTE = { light: paletteOf("light"), dark: paletteOf("dark") };
const vars = (t: "light" | "dark"): string => `${Object.entries(PALETTE[t]).map(([k, v]) => `--${k === "warn" ? "refused" : k}: ${v};`).join(" ")} color-scheme: ${t};`;

/**
 * The one list of what is red: what was refused, or refuses everything (the emergency stop), a signature that does not
 * hold, and the button that refuses. What needs a person, is off, late, revoked or paused is ink with its icon: the
 * pages' own --warn and --bad are ink. A new red thing is a line here (test/console-look.test.ts).
 */
export const REFUSED = [
  ".st.blocked", ".st.rejected", ".tr-way.w-stop .tr-wi", ".tr-way.w-stop .num", ".pill.bad", ".vx-pill.bad", ".obadge.bad", ".rg-chip.bad", ".findings li.block", "a.row.s-blocked .why .ic", "a.row.s-rejected .why .ic", ".td-mark.bad", ".ev-list .no b",
  ".ps[data-state=\"refused\"] .ps-say", ".rows .re .bad", ".sn-no", ".dk-lines .dk-no", ".dk-do .note-bad", ".note-bad", ".btn.danger", ".tb.is-on", ".frzbar", ".stopbar p",
] as const;

/** The look: the last word in the console's one stylesheet. */
export const CONSOLE_LOOK = String.raw`
@font-face { font-family: "Mona Sans"; src: url(/assets/mona-sans.woff2) format("woff2"); font-weight: 200 900; font-stretch: 75% 125%; font-display: swap; }
${/* --- Tokens. Thrice :root, so the site's own dark and light blocks under it never win. ------------------------------ */""}
:root:root:root { ${vars("light")} --t1: 38px; --face: "Mona Sans", system-ui, sans-serif; --side: 248px; --top: 58px; --tabbar: 62px;
  ${/* The names the pages' own styles ask for, each one of the ones above. */""}
  --faint: var(--muted); --line: var(--border); --hair: var(--border); --canvas: var(--bg); --hover: var(--sunken); --card: var(--surface);
  --accent-ink: var(--accent); --accent-soft: var(--wash); --sky: var(--text); --tint: var(--text); --tint-2: var(--text); --ind: var(--muted);
  --ok-soft: color-mix(in srgb, var(--ok) 10%, var(--surface)); --gain: var(--ok); --gain-soft: var(--ok-soft); --metal: var(--text); --metal-soft: var(--sunken);
  --warn: var(--text); --bad: var(--text); --on-bad: var(--surface); --bad-soft: var(--sunken); --warn-soft: var(--sunken); --warn-bg: var(--sunken); --refused-soft: color-mix(in srgb, var(--refused) 9%, var(--surface));
  --built: var(--muted); --built-ink: var(--muted); --built-soft: var(--sunken); --claude: var(--text); --claude-soft: var(--sunken); --awx: var(--text); --awx-soft: var(--sunken);
  --btn-bg: var(--text); --btn-ink: var(--bg); --btn-line: transparent; --shadow: none; --lift: none; --hi: none; --glow: transparent; --grad: none; --hud-tick: transparent; --hud-line: var(--border);
  --cl-glass: var(--surface); --cl-glass-2: var(--surface); --cl-line: var(--border); --cl-line-hi: var(--border); --cl-r: 12px; --cl-gap: 16px; --cl-pad: 20px; --cl-ease: ease;
  --r: 12px; --r-sm: 10px; --r-lg: 12px;
  ${/* Charts: the two series, then ink in steps, each part named beside it. */""}
  --c0: var(--ser1); --c1: var(--ser2); --c2: color-mix(in srgb, var(--text) 62%, var(--surface)); --c3: color-mix(in srgb, var(--text) 40%, var(--surface)); --c4: color-mix(in srgb, var(--text) 22%, var(--surface)); --fin: var(--c0);
  --g0: var(--c0); --g1: var(--c1); --g2: var(--c2); --g3: var(--c3); --g4: var(--c1); --g5: var(--c2); --a-sourcing: var(--c0); --a-support: var(--c1); --a-treasury: var(--c2); }
@media (prefers-color-scheme: dark) { :root:root:root:not([data-theme="light"]) { ${vars("dark")} } } :root:root:root[data-theme="dark"] { ${vars("dark")} }
@media (max-width: 760px) { :root:root:root { --t1: 31px; } }

${/* --- Ground and type ------------------------------------------------------------------------------------------------- */""}
:root:root body, body.signed-in, body.signed-out { background: var(--bg); color: var(--text); font: 460 15px/1.45 var(--face); letter-spacing: 0; -webkit-font-smoothing: antialiased; }
:root :is(h1, h2, h3, h4, b, strong, th, summary, label), .signed-in #view :is(h2, h3, b, strong, th) { font-weight: 640 !important; }
:root body #view h1, .auth h1 { font-size: var(--t1); line-height: 1.08; margin: 0; text-wrap: balance; font-stretch: 110%; font-weight: 720 !important; letter-spacing: -.035em; } .auth h1 { font-size: 31px; letter-spacing: -.02em; }
.si-brand { font-weight: 700 !important; letter-spacing: -.02em; }
.signed-in #view { font-size: 15px; } .signed-in #view :is(h2, .dcard .dh h2, section > h2, .vx-card h2) { font-size: 18px; line-height: 1.35; font-weight: 680 !important; letter-spacing: -.015em; }
.signed-in #view h3 { font-size: 16px; }
:root body #view :is(.row-s .amt, .ovk-v, .dhead .amt, .tile .v, .kpi b, .pp-big b, .pp-num) { font-weight: 680 !important; }
.signed-in #view :is(td, th, p, li, dd, dt, small, label, .sub, .fine, .meta, code, summary) { line-height: 1.5; } .signed-in #view small { font-size: 14px; }
#view .head { margin: 0 0 26px; } #view .head .lede { margin: 8px 0 0; font-size: 17px; line-height: 1.45; color: var(--muted); max-width: 64ch; }
${/* Money: round zeros and an open decimal point. The face kerns "7.1" shut, and its tabular figures slash every zero. */""}
:root body :is(.num, .amt, td.num, input, table, .td-big, .big) { font-variant-numeric: normal; font-kerning: none; letter-spacing: 0; }
:where(a) { color: var(--text); } .signed-in #view :is(p, li, td, dd, .sub, .lede) > a:not(.btn) { color: var(--accent); }
.m { color: var(--muted); } .m.s, .s { font-size: 14px; }
:root :focus-visible { outline: 2px solid var(--accent) !important; outline-offset: 3px !important; }
.signed-in * { scrollbar-width: thin; scrollbar-color: var(--track) transparent; }

${/* --- Cards and rows -------------------------------------------------------------------------------------------------- */""}
.signed-in #view :is(.card, .dcard, .vx-card, .tile, .isc, a.ovk, .awov, .awcard, .cx-card, .rs, .pffb, .card.agent), .auth { background: var(--surface) !important; border: 1px solid var(--border) !important; border-radius: 14px !important; }
.signed-in #view :is(.card, .dcard) :is(.card, .dcard, .tile) { border-radius: 10px !important; }
${/* .rows: the settings screen's own shape. A row's first part takes the room, its value or control sits right. */""}
.rows { display: block; padding: 0 !important; overflow: hidden; }
.row-s { display: flex; align-items: center; gap: 8px 20px; padding: 13px 18px; min-height: 66px; } .row-s + .row-s, .rows > * + .row-s { border-top: 1px solid var(--border); }
.row-s > div:first-child { flex: 1 1 auto; min-width: 0; } .row-s b { display: block; overflow-wrap: anywhere; } .row-s .m { display: block; font-size: 14px; overflow-wrap: anywhere; }
a.row-s { color: inherit; text-decoration: none; } a.row-s:hover { background: var(--sunken); }
.row-s .amt { font-size: 17px; white-space: nowrap; } .row-s .st { justify-content: flex-end; min-width: 150px; font-size: 14px; }
.rows > p, .rows > [role="status"]:not(:empty) { padding: 12px 22px; margin: 0; border-top: 1px solid var(--border); }
.row-s b { font-size: 16px; } .lab { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin: 34px 0 11px; } .lab:first-child { margin-top: 0; } .lab > a { color: var(--muted); font-size: 14px; font-weight: 560; text-decoration: none; } .lab > a:hover { color: var(--text); }
@media (max-width: 760px) { .row-s { flex-wrap: wrap; padding: 14px 16px; } .row-s > div:first-child { flex: 1 1 55%; } .row-s > .btn { width: 100%; justify-content: center; } .row-s .st { width: 100%; justify-content: flex-start; min-width: 0; } }

${/* --- Buttons, fields, marks ------------------------------------------------------------------------------------------ */""}
:root body :is(.btn, a.btn) { height: 38px; min-height: 38px; padding: 0 15px; border-radius: 9px; border: 0; background: var(--surface); color: var(--text); font: 620 14.5px/1.2 var(--face); white-space: nowrap; transition: none; filter: none; text-decoration: none; box-shadow: inset 0 0 0 1px var(--track) !important; }
:root body .btn + .btn { margin-left: 0; } :is(.row2, .acts, .tools) { display: flex; flex-wrap: wrap; gap: 10px; } #print-checks { margin-top: 14px; }
:root body :is(.btn.primary, .btn.sign) { background: var(--text) !important; color: var(--bg) !important; box-shadow: none !important; }  :root body .btn.danger.solid { background: var(--refused) !important; color: var(--surface) !important; box-shadow: none !important; }
:root body .btn.big { height: 48px; min-height: 48px; border-radius: 11px; padding: 0 20px; font-size: 16px; } .btn.wide { width: 100%; justify-content: center; } :root body .btn.ghost { background: none; box-shadow: none !important; }
:root body .btn:hover:not(:disabled) { background: var(--sunken); } :root body :is(.btn.primary, .btn.sign):hover:not(:disabled) { background: color-mix(in srgb, var(--text) 88%, var(--bg)) !important; } :root body .btn.danger.solid:hover:not(:disabled) { background: color-mix(in srgb, var(--refused) 88%, var(--text)) !important; }
:root body .btn:disabled { opacity: .5; cursor: default; } :root body .btn :is(svg, .i) { width: 18px; height: 18px; }
@media (max-width: 760px) { :root body :is(.btn, a.btn):not(.big) { height: 44px; min-height: 44px; } }
.linkish { background: none; border: 0; padding: 0; color: var(--accent); font: inherit; cursor: pointer; text-decoration: none; }
:root body :is(input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"]), select, textarea) { min-height: 44px; padding: 0 14px; border-radius: 9px; border: 1px solid var(--edge); background: var(--surface); color: var(--text); font: 460 16px/1.4 var(--face); }
:root body textarea { padding: 12px 14px; } :root body select { padding-right: 34px; } input[type="checkbox"]:not(.set-sw) { -webkit-appearance: none; appearance: none; flex: none; display: inline-grid; place-items: center; width: 20px; height: 20px; margin: 0; border: 1.5px solid var(--muted); border-radius: 5px; background: var(--surface); vertical-align: -4px; cursor: pointer; }
input[type="checkbox"]:not(.set-sw)::before { content: ""; width: 12px; height: 12px; clip-path: polygon(14% 44%, 0 60%, 40% 98%, 100% 18%, 84% 6%, 38% 66%); } input[type="checkbox"]:not(.set-sw):checked { background: var(--text); border-color: var(--text); } input[type="checkbox"]:not(.set-sw):checked::before { background: var(--surface); }
input[type="checkbox"]:not(.set-sw):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; } input[type="checkbox"]:not(.set-sw):disabled { opacity: .5; cursor: default; } @media (forced-colors: active) { input[type="checkbox"]:not(.set-sw) { -webkit-appearance: auto; appearance: auto; } }
${/* Settings: the search, the list, the rows. */""}
 .signed-in #view .set-ngl { padding: 0 14px; color: var(--muted); }
:root .signed-in #view .set-sec > h2.set-sh { font-family: inherit; font-stretch: normal; font-size: 14px; font-weight: 400 !important; color: var(--muted); letter-spacing: 0; } .signed-in #view .set-row { padding: 16px 22px; min-height: 68px; } .signed-in #view .set-row.set-lead { background: none; } .signed-in #view .set-rt { font-size: 16px; font-weight: 600; } .signed-in #view .set-me .set-rc, .signed-in #view .set-me .sav { justify-self: start; } .signed-in #view .set-row.set-me .sav { display: grid; place-items: center; }
${/* A status is words, with an icon; only what is paid or on, and what was refused, have a colour. */""}
:root body :is(.pill, .st, .chip:not(button), .ov-st, .ovc, .obadge, .ovs-run, .ast, .rlabel, .rg-chip) { background: none; border: 0; padding: 0; border-radius: 0; color: var(--muted); font-size: 14px; font-weight: 400; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
:root body :is(.pill.ok, .st.paid, .st.ok, .ovc.ok, .ov-st.ok, .obadge.ok) { color: var(--ok); } :root body :is(.pill.warn, .st.needs_review, .st.needs_vendor, .ovc.warn, .ovc.bad, .ov-st.warn, .ov-st.bad, .st.held, .ast.paused, .ast.revoked, .w1) { color: var(--warn); }
.st .ic svg, .pill svg { width: 17px; height: 17px; }
:root body #view button.chip, .signed-in #view .chips button { height: 40px; padding: 0 14px; border-radius: 9px; border: 0; background: none; color: var(--muted); font: 530 14px/1 Inter, system-ui, sans-serif; } :root body #view button.chip[aria-pressed="true"] { background: var(--sunken); color: var(--text); font-weight: 600; }
:is(.note-info, .note-ok, .note-bad, .note-warn) { margin: 0; padding: 12px 16px; border: 0 !important; border-radius: 12px; background: var(--sunken) !important; color: var(--text) !important; font-size: 14px; line-height: 1.5; } .note-bad { background: var(--refused-soft) !important; }
:is(.av2, .sav, .av)[class] { background: var(--sunken) !important; color: var(--text) !important; } .signed-in #view .ovk-i, .signed-in #view .tile .l .ic { background: none !important; color: var(--muted) !important; }
.signed-in #view :is(table) { font-size: 14px; } .signed-in #view :is(th, .row.th, .trow.th, .ov-th) { background: none !important; color: var(--muted) !important; font-size: 14px; font-weight: 400 !important; }
.signed-in #view :is(.table, table) td { border-color: var(--border); } .signed-in #view tbody tr:hover { background: none; }
${/* Bars and meters: one ink on a quiet track. */""}
:is(.ac-bar, .rg-bar, .pp-cbar, .pp-bar, .meter, .strk, .isb) { background: var(--sunken) !important; } :is(.ac-bar > span, .rg-bar > span, .pp-cbar i, .pp-bar > span, .pp-day .rel, .meter > span, .sf, .isb > *) { background: var(--text) !important; }
.awskel i, .skel i { background: var(--sunken); }

${/* --- The frame: the menu, the line on top, the page ------------------------------------------------------------------- */""}
.signed-out :is(.appbar, .ctop, #foot, .btabs, #pask-fab, #pvoice-fab, .demo-ribbon, .sandboxbar, .stopbar, .subnav-wrap) { display: none !important; } .signed-in header.top { display: none; }
.abrand, .si-brand { color: var(--text); text-decoration: none; } .abrand .mk, .si-brand .mk { width: 32px; height: 32px; border-radius: 9px; background: var(--text); color: var(--bg); display: grid; place-items: center; flex: none; } .abrand .mk svg, .si-brand .mk svg { width: 19px; height: 19px; }
.signed-in :is(.appbar, .ctop, .btabs) { background: var(--surface); }
.signed-in .appbar .wrap { max-width: none; margin: 0; }
.cosw { position: relative; display: flex; align-items: center; gap: 10px; padding: 4px 0 12px 8px; } #co { flex: 1; min-width: 0; display: grid; border-radius: 8px; color: var(--text); text-decoration: none; } #co .cn { font-weight: 660; font-size: 15px; } #co .aw { display: block; font-size: 13px; font-weight: 460; color: var(--muted); } #co :is(.cn, .aw) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cosw #co { border: 0; padding: 0; background: none; box-shadow: none; } .cosw #co .aw { padding: 0; border: 0; } .cosw #co .aw::before, .apptabs .ng::before, .apptabs a::before { content: none !important; }
.co-more { flex: none; width: 24px; height: 36px; display: grid; place-items: center; border: 0; border-radius: 8px; background: none; color: var(--muted); cursor: pointer; } .co-more:hover, #co:hover .cn { color: var(--text); } .co-more:hover { background: var(--sunken); } :is(.co-more, .co-menu)[hidden] { display: none; }
.kbtn { display: flex; align-items: center; gap: 9px; width: 100%; height: 38px; flex: none; margin: 0 0 12px; padding: 0 10px; border: 1px solid var(--border); border-radius: 9px; background: var(--bg); color: var(--muted); font: 460 15px/1 var(--face); cursor: pointer; } .kbtn:hover { border-color: var(--track); color: var(--text); } .kbtn kbd { margin-left: auto; font: 560 12px/1 var(--face); }
.apptabs { display: flex; flex-direction: column; margin: 0; padding: 0; flex: 1 1 auto; min-height: 0; overflow-y: auto; } .apptabs .ng { padding: 12px 10px 5px; font-size: 13px; font-weight: 520; color: var(--muted); }
.apptabs a { position: relative; display: flex; align-items: center; gap: 11px; flex: none; height: 35px; padding: 0 10px; border-radius: 8px; color: var(--text); font-size: 14.5px; font-weight: 530; text-decoration: none; white-space: nowrap; } .apptabs a .ic { display: inline-flex; color: var(--muted); } .apptabs a .ic svg { width: 18px; height: 18px; } .apptabs a:hover { background: var(--sunken); } .apptabs a[aria-current] { background: var(--sunken); font-weight: 660; } .apptabs a[aria-current] .ic { color: var(--text); }
.apptabs a[data-n]::after { content: attr(data-n); margin-left: auto; min-width: 21px; padding: 1px 6px; border-radius: 7px; background: var(--text); color: var(--bg); font-size: 13px; font-weight: 660; line-height: 1.5; text-align: center; }
${/* A tab of another page stays out of the menu while that page is in it; the page's own tabs and the search have it. */""}
.apptabs a[hidden], .apptabs a[data-tab=connections]:not([hidden]) ~ a[data-under=connections], .apptabs a[data-tab=pilot]:not([hidden]) ~ a[data-under=pilot] { display: none; }
.rqp { display: block; flex: none; margin-top: 12px; padding: 12px; border-radius: 10px; background: var(--wash); color: var(--text); text-decoration: none; } .rqp[hidden] { display: none; } .rqp b { display: block; } .rqp span { display: block; margin-top: 2px; font-size: 13px; color: var(--muted); } .rqp:hover b { text-decoration: underline; text-underline-offset: 3px; }
.ctop { position: sticky; top: 0; z-index: 30; display: flex; align-items: center; gap: 6px; height: var(--top); padding: 0 24px 0 14px; border-bottom: 1px solid var(--border); }
.sbx { flex: none; width: 32px; height: 32px; display: grid; place-items: center; border: 0; border-radius: 8px; background: none; color: var(--muted); cursor: pointer; } .sbx:hover { background: var(--sunken); color: var(--text); }
#tabwhy { margin: 0; padding: 12px 28px; border-bottom: 1px solid var(--border); font-size: 16px; line-height: 1.45; color: var(--text); text-wrap: pretty; } #tabwhy[hidden] { display: none; } #main:has(> #tabwhy:not([hidden], .now)) #view :is(.head, .hu-top) .lede { display: none; } @media (max-width: 720px) { #tabwhy { padding: 11px 16px; font-size: 15px; } }
.crumbs { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; font-size: 14px; color: var(--muted); white-space: nowrap; } .crumbs a { color: var(--muted); text-decoration: none; } .crumbs a:hover { color: var(--text); text-decoration: underline; text-underline-offset: 3px; } .crumbs b { font-weight: 460 !important; overflow: hidden; text-overflow: ellipsis; }
.tb, #top-slot > button { display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 36px; padding: 0 12px; border: 0; border-radius: 8px; background: none; color: var(--text); font: 580 15px/1 var(--face); white-space: nowrap; cursor: pointer; } .tb:hover { background: var(--sunken); } .tb[hidden] { display: none; }  .tb-i { width: 36px; padding: 0; }
${/* Ask Purser is one field with its microphone; beside it three quiet buttons of one height: help, stop, the person. */""}
#top-slot { display: inline-flex; align-items: center; flex: none; height: 38px; margin-right: 6px; border: 1px solid var(--track); border-radius: 10px; background: var(--bg); overflow: hidden; } #top-slot:not(:has(> button:not([hidden]))) { display: none; } #top-slot:focus-within { overflow: visible; } #top-slot > button { position: static; width: auto; height: 36px; min-height: 0; margin: 0; border-radius: 9px; box-shadow: none !important; transform: none !important; } #top-slot > button[hidden] { display: none; }
#top-slot #pvoice-fab { order: 2; width: 38px; padding: 0; background: none !important; color: var(--muted) !important; } #top-slot #pvoice-fab:hover { background: var(--sunken) !important; color: var(--text) !important; } #top-slot #pvoice-fab svg { width: 17px; height: 17px; }
#top-slot #pask-fab { order: 1; padding: 0 10px 0 13px; background: none !important; color: var(--text) !important; border: 0 !important; } #top-slot #pask-fab:hover { background: var(--sunken) !important; } #top-slot #pask-fab::after, #top-slot #pask-fab > svg { display: none !important; } #top-slot #pask-fab .ask-ic { display: inline-flex; color: var(--accent); } #top-slot #pask-fab .ask-ic svg { width: 17px; height: 17px; } body > #pask-fab :is(.ask-ic, .ask-w) { display: none; }
.ctop .tb svg { display: block; flex: none; } #helpbtn, #stopbtn:not(.is-on) { color: var(--muted); } #helpbtn:hover, #stopbtn:not(.is-on):hover { color: var(--text); } #acctbtn { margin-left: 4px; } #acctbtn .sav { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 10px; background: var(--text); color: var(--bg); font-size: 13px; font-weight: 680; }
.tm-w { position: relative; flex: none; } .tmenu { position: absolute; z-index: 40; top: calc(100% + 8px); right: 0; min-width: 232px; display: grid; padding: 6px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); box-shadow: 0 18px 40px -22px rgba(7, 18, 29, .5); } .tmenu[hidden] { display: none; }
.tmenu > :is(a, button) { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 40px; padding: 0 12px; border: 0; border-radius: 8px; background: none; color: var(--text); font: 530 15px/1.2 var(--face); text-align: left; text-decoration: none; cursor: pointer; } .tmenu > :is(a, button):hover { background: var(--sunken); } .tmenu > [hidden] { display: none; } .tmenu svg { width: 16px; height: 16px; color: var(--muted); } .tmenu #out { flex-direction: row-reverse; justify-content: flex-end; }
.tmenu #who { display: flex; align-items: center; gap: 10px; padding: 8px 12px 10px; margin: 0 0 4px; border-bottom: 1px solid var(--border); font-size: 14px; } .tmenu #who:empty { display: none; } #who .sav { width: 34px; height: 34px; border-radius: 9px; display: grid; place-items: center; font-weight: 640; flex: none; } #who .wtx { display: grid; min-width: 0; } #who .ws { color: var(--muted); font-size: 13px; }
.signed-in :is(#subnav) { display: flex; gap: 4px; margin: 0 0 24px; padding: 0 0 10px; border-bottom: 1px solid var(--border); overflow-x: auto; scrollbar-width: none; } #subnav[hidden], .subnav-wrap:has(#subnav[hidden]) { display: none !important; }
#subnav a { flex: none; display: inline-flex; align-items: center; height: 36px; padding: 0 12px; border-radius: 8px; color: var(--muted); font-size: 14.5px; font-weight: 530; text-decoration: none; white-space: nowrap; } #subnav a:hover { color: var(--text); } #subnav a[aria-current] { background: var(--sunken); color: var(--text); font-weight: 660; }
:is(.demo-ribbon, .sandboxbar, .stopbar) { background: none; border: 0; font-size: 14px; color: var(--muted); } :is(.demo-ribbon, .sandboxbar, .stopbar)[hidden] { display: none !important; } :is(.demo-ribbon, .sandboxbar, .stopbar) p { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; margin: 0; padding: 9px 24px; border-bottom: 1px solid var(--border); } .demo-ribbon :is(.dr-full, .lw) { display: none; } .demo-ribbon a, .stopbar a { color: inherit; font-weight: 640; text-underline-offset: 3px; } .stopbar p { background: var(--refused-soft); } .stopbar svg { flex: none; }
.signed-in main { padding: 0; } .signed-in main > .wrap { max-width: 1080px; margin: 0 auto; padding: 0 32px; } .signed-in main > .subnav-wrap { padding-top: 28px; } .signed-in main > .subnav-wrap:not(:has(#subnav[hidden])) + #view { padding-top: 0; } .signed-in main > #view { padding-top: 44px; padding-bottom: 64px; } #foot { margin: 0; padding: 0 max(32px, calc((100vw - 1080px) / 2 + 32px)) 32px; font-size: 14px; color: var(--muted); border: 0; text-align: left; max-width: none; }
:is(.fbpanel, #pvoice, dialog, .co-menu) { background: var(--surface) !important; color: var(--text) !important; border: 1px solid var(--border) !important; border-radius: 14px !important; } .co-menu { position: absolute; z-index: 50; top: calc(100% - 4px); left: 0; width: 272px; max-width: calc(100vw - 32px); padding: 8px; box-shadow: 0 18px 40px -22px rgba(7, 18, 29, .5) !important; }
.btabs { display: none; }
@media (min-width: 1024px) {
  ${/* The menu's own ground runs down the whole page; what is in it stays in view. */""}
  body.signed-in { position: relative; } body.signed-in::before { content: ""; box-sizing: border-box; position: absolute; inset: 0 auto 0 0; width: var(--side); background: var(--surface); border-right: 1px solid var(--border); }
  .signed-in .appbar { position: fixed; z-index: 35; inset: 0 auto 0 0; width: var(--side); border: 0; border-right: 1px solid var(--border); } .signed-in .appbar .wrap { display: flex; flex-direction: column; height: 100%; padding: 14px 12px; }
  .signed-in main, .signed-in #foot { margin-left: var(--side); } .signed-in #foot { padding-inline: max(32px, calc((100vw - var(--side) - 1080px) / 2 + 32px)); } #subnav:not(.fam) { display: none !important; } .subnav-wrap:has(#subnav:not(.fam)) { display: none !important; } .signed-in main > .subnav-wrap:has(#subnav:not(.fam)) + #view { padding-top: 44px !important; }
  .signed-in .sandboxbar { display: none; } .sbmin .signed-in .sandboxbar { display: block; }
  .sbmin .signed-in { --side: 64px; } .sbmin :is(#co, .co-more, .kbtn .kt, .kbtn kbd, .apptabs a[data-n]::after, .rqp span) { display: none; } .sbmin .cosw { padding: 4px 4px 12px; } .sbmin .kbtn { justify-content: center; padding: 0; } .sbmin .apptabs .ng { height: 1px; margin: 9px 8px; padding: 0; background: var(--border); overflow: hidden; text-indent: -999px; } .sbmin .apptabs a { justify-content: center; padding: 0; gap: 0; font-size: 0; } .sbmin .apptabs a[data-n]::after { display: none; } .sbmin .rqp { display: none; }
}
${/* A lower screen: the menu's lines stand closer, so its last ones are never under the button at its foot. */""}
@media (min-width: 1024px) and (max-height: 940px) { .apptabs a { height: 32px; } .apptabs .ng { padding: 9px 10px 4px; } }
@media (min-width: 1024px) and (max-height: 800px) { .apptabs a { height: 28px; } .apptabs .ng { padding: 7px 10px 2px; } .rqp { margin-top: 8px; padding: 9px 12px; } .rqp span { display: none; } }
@media (max-width: 1023px) {
  .signed-in .appbar { display: none; } :root:root .signed-in { padding-bottom: calc(var(--tabbar) + env(safe-area-inset-bottom)); }
  .ctop { height: 60px; padding: 0 10px 0 16px; } .sbx, .ctop > .tm-w, .ctop > .tb { display: none; } .crumbs { font-size: 17px; } .crumbs :is(a, .cs):not(:last-child) { display: none; } .docv .bar2 .fn { white-space: normal; } :root:root body #view #pay .acts .btn { height: auto; padding-block: 10px; white-space: normal; } .crumbs b { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; color: var(--text); font-weight: 680 !important; line-height: 1.15; white-space: normal; } #top-slot { height: 46px; margin: 0; border-radius: 12px; } #top-slot > button { height: 44px; min-width: 44px; } #top-slot #pvoice-fab { width: 44px; }
  :is(.demo-ribbon, .sandboxbar, .stopbar) p { padding: 8px 16px; } .signed-in main > .wrap { padding: 0 16px; } .signed-in main > .subnav-wrap { padding-top: 12px; } #subnav { margin-bottom: 18px !important; } #subnav a { height: 44px; } .signed-in main > #view { padding-top: 26px; padding-bottom: 32px; } #foot { padding: 0 16px 24px; }
  .signed-in .btabs { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); position: fixed; z-index: 40; inset: auto 0 0; padding: 6px 6px calc(6px + env(safe-area-inset-bottom)); border-top: 1px solid var(--border); } .btabs a { display: grid; justify-items: center; align-content: center; gap: 3px; min-height: 50px; color: var(--muted); font-size: 12px; font-weight: 560; text-decoration: none; -webkit-tap-highlight-color: transparent; } .btabs a[aria-current] { color: var(--text); font-weight: 660; }
}
@media (max-width: 640px) { .ask-p { display: none; } } @media (max-width: 360px) { .ask-w { font-size: 0; } .crumbs :not(b) { display: none; } }
${/* Words for a screen reader only. */""}
:root:root .vh { position: absolute !important; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
${/* The search, the stop's dialog and More. */""}
dialog.kdlg { width: min(600px, calc(100vw - 32px)); margin: 12vh auto auto; padding: 0; overflow: hidden; } dialog::backdrop { background: rgba(7, 18, 29, .45); } .kq { display: flex; align-items: center; gap: 10px; padding: 0 16px; border-bottom: 1px solid var(--border); color: var(--muted); } :root body .kq input { flex: 1; border: 0; background: none; padding: 16px 0; outline: none !important; }
ul.kr { list-style: none; margin: 0; padding: 6px; max-height: min(56vh, 480px); overflow-y: auto; } ul.kr li { display: flex; align-items: center; gap: 11px; min-height: 40px; padding: 4px 10px; border-radius: 8px; font-size: 15px; cursor: pointer; } ul.kr li .ic { display: inline-flex; color: var(--muted); } ul.kr li[aria-selected=true], ul.kr li[role=option]:hover { background: var(--sunken); } ul.kr .k-m { min-width: 0; font-weight: 580; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } ul.kr small { color: var(--muted); font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } ul.kr .num { margin-left: auto; font-weight: 640; white-space: nowrap; } ul.kr :is(.k-h, .kn) { min-height: 0; padding: 12px 10px 4px; color: var(--muted); font-size: 13px; cursor: default; } ul.kr .kn { padding: 14px 10px; font-size: 14px; }
.stopdlg { width: min(560px, calc(100vw - 32px)); padding: 18px; } .stopdlg > .btn { position: absolute; top: 10px; right: 10px; width: 38px; padding: 0 !important; justify-content: center; } .stopdlg .card { border: 0 !important; border-radius: 0; padding: 4px 6px 6px !important; background: none; overflow: visible; }
.stopdlg .set-row { display: grid; justify-items: start; gap: 10px; } .stopdlg .set-row .set-rt { font-size: 18px; font-weight: 600; padding-right: 44px; } .stopdlg .set-row .set-rc { display: contents; } .stopdlg .set-row .set-rd { order: 1; margin: 0; } .stopdlg .set-row .set-rc > .btn { order: 2; margin-top: 8px; }
.mo-r { gap: 12px !important; width: 100%; border: 0; background: none; color: var(--text); font: inherit; text-align: left; min-height: 54px !important; flex-wrap: nowrap !important; cursor: pointer; } .mo-r b { flex: 1; } .mo-r .ic { display: inline-flex; color: var(--muted); } .mo-help .mo-r { font-size: 16px; font-weight: 640; justify-content: space-between; } .mo-help .mo-r .ic svg { width: 16px; height: 16px; } .mo-end { margin-top: 24px; }

${/* --- The way in ------------------------------------------------------------------------------------------------------- */""}
:root body.signed-out { display: block; } .signed-out main { min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 32px 18px; margin: 0; } .signed-out main > .wrap { width: 100%; max-width: none; padding: 0; margin: 0; }
.si-foot { text-align: center; } .si-law { display: flex; flex-wrap: wrap; justify-content: center; gap: 0 20px; margin: -16px 0 0; } .si-law a { display: inline-flex; align-items: center; min-height: 44px; font-size: 15px; } .si { display: grid; justify-items: center; gap: 24px; width: 100%; } .si-brand { display: inline-flex; align-items: center; gap: 10px; min-height: 44px; font-size: 18px; font-weight: 600; text-decoration: none; color: var(--text); } .si-foot { margin: 0; font-size: 14px; color: var(--muted); }
.signed-out .auth { width: 100%; max-width: 420px; margin: 0; padding: 32px; display: grid; gap: 12px; } .signed-out .auth.wide { max-width: 640px; } .signed-out .auth:is(.start, .platform) { max-width: 560px; }
.auth h1 { margin: 0 0 12px !important; } .signed-out .auth :is(p, .btn, .btn.primary.big, details, .or, .addr, .alt-row, label, input) { margin-top: 0; margin-bottom: 0; } .auth > p.m { margin: -4px 0 8px; } .auth .pv { width: 18px; height: 18px; display: inline-grid; } .auth .pv svg { width: 18px; height: 18px; } .auth .btn { gap: 10px; }
.auth .or { display: flex; align-items: center; gap: 12px; color: var(--muted); font-size: 14px; } .auth .or::before, .auth .or::after { content: ""; flex: 1; height: 1px; background: var(--border); }
.auth .si-st:empty { display: none; } .auth .si-st { display: grid; gap: 8px; } .auth .si-new { margin-top: 8px; font-size: 14px; color: var(--muted); } .auth .si-new :is(a, .linkish), .auth details a, .auth .consent a { color: var(--accent); font-weight: 400; } .auth .si-new :is(a, .linkish) { display: inline-flex; align-items: center; min-height: 24px; }
.auth details.lost { font-size: 14px; color: var(--muted); } .auth details.lost summary { min-height: 32px; display: flex; align-items: center; color: var(--muted); font-weight: 400 !important; cursor: pointer; } .auth details.lost:not([open]) summary::before { content: none; } .auth details.lost summary::after { content: "+"; margin-left: auto; } .auth details.lost[open] > summary::after { content: "–"; } .auth details.lost[open] { display: grid; gap: 10px; margin: 0; font-size: 14px; }
.auth .si-key { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 10px; } .auth .si-key label { grid-column: 1 / -1; font-size: 14px; } .auth .si-key .field { width: 100%; min-width: 0; height: 48px; } .auth .si-key .btn { min-width: 84px; justify-content: center; }
.auth .si-more { display: grid; gap: 16px; padding: 8px 0 4px; } .auth .si-more details.lost { border-top: 1px solid var(--border); padding-top: 10px; } .auth .si-more details.lost > p { margin: 10px 0 0; line-height: 1.5; }
.auth details .field { width: 100%; } .consent-n { display: block; margin: 6px 0 0; } .auth label.consent { display: flex; align-items: flex-start; gap: 10px; font-size: 14px; font-weight: 400 !important; color: var(--muted); line-height: 1.5; margin: 4px 0; } .auth label.consent input { flex: none; margin: 0; }
.auth .rows { border: 1px solid var(--border); border-radius: 10px; } .auth .row-s { flex-wrap: wrap; padding: 16px; } .auth .row-s > div:first-child { flex: 1 1 100%; } .auth .row-s .btn { height: 44px; min-height: 44px; font-size: 14px; border-radius: 9px; }
.auth .stage { display: grid; gap: 12px; } .auth .tm-chip { font-size: 14px; color: var(--muted); background: none; padding: 0; border: 0; } .auth .addr { display: flex; border: 0; background: none; } .auth .addr span { color: var(--text); align-self: center; padding-left: 10px; font-size: 14px; }
@media (max-width: 480px) { .signed-out main { place-items: start stretch; padding: 16px; } .signed-out .auth { padding: 24px 20px; } }
.signed-in .ro { margin: 0 0 20px; }

${/* --- The pilot's page: its steps as rows, its picture on the scale ------------------------------------------------------ */""}
.pp-trail { display: block; margin: 0; } .pp-trail::before, .pp-art { display: none !important; } .pp-trail li + li { border-top: 1px solid var(--border); }
.pp-tile { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; justify-items: start; align-items: center; gap: 0 14px; padding: 14px 0; text-align: left; border: 0; border-radius: 0; background: none; color: var(--text); height: auto; } .pp-tile:hover .pp-lab { text-decoration: underline; text-underline-offset: 3px; }
.pp-st { position: static; grid-row: 1 / span 2; width: 28px; height: 28px; border: 0; background: var(--sunken); color: var(--text); } .pp-lab { grid-column: 2; font-size: 16px; font-weight: 600; } .pp-sub { grid-column: 2; } .pp-num { grid-column: 3; grid-row: 1 / span 2; margin: 0; font-size: 18px; font-weight: 600; }
.pp-stepcard, .pp-checks, .pp-claude, .pp-drip, .pp-saved, .pp-where, .pp-flowcard, .pp-more { padding: 20px 22px !important; margin-bottom: 16px; } .signed-in #view :is(.pp-stepcard, .pp-checks, .pp-claude, .pp-drip, .pp-saved, .pp-where, .pp-flowcard) h2 { font-size: 18px !important; font-weight: 600 !important; color: var(--text) !important; }
.pp-flow :is(.pp-k, .pp-s) { font: 400 15px var(--face); fill: var(--muted); } .pp-flow .pp-v { font: 600 24px var(--face); fill: var(--text); } @media (max-width: 900px) { .pp-flowcard { display: none; } }
.pp-tiles .tile { border-radius: 0 !important; border-width: 0 0 0 1px !important; } .pp-tiles .tile .v { font-size: 18px !important; font-weight: 600 !important; color: var(--text) !important; } .pp-pace > .btn, .pp-assume .btn, .pp-links .btn { border-radius: 9px !important; border: 0 !important; background: var(--sunken) !important; color: var(--text) !important; } .pp-pace > .btn.primary { background: var(--text) !important; color: var(--bg) !important; } .pp-pace > select { border-radius: 10px !important; font-size: 16px !important; color: var(--text) !important; }
.pp-legal-t, .pp-more-t { border: 0; background: var(--sunken); color: var(--text); } .pp-more-ic, .pp-sign-ic, .pp-more-h .ic { border: 0; color: var(--text) !important; } .pp-checks table th :is(small, .sub) { display: block; }
${/* --- An invoice's page and the list ------------------------------------------------------------------------------------- */""}
.signed-in #view .updrop, .signed-in #view .drop { background: none; border: 1px dashed var(--track); border-radius: 14px; } .isum, .isbar { display: none !important; } .acn { background: var(--sunken) !important; color: var(--text) !important; } .signed-in #view table tr:nth-child(n) td { background: none; }
.signed-in #view details > summary { cursor: pointer; min-height: 32px; display: flex; align-items: center; gap: 6px; } .signed-in #view .card.panel, .signed-in #view .dcard { padding: 20px 22px; } .signed-in #view :is(.stack, .docs) { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-content: start; }

${/* A payment's page: its note beside what you can do with it, then what happened. */""}
.signed-in #view .dhead { display: block; margin: 0 0 24px; } .signed-in #view .dhead h1 { margin: 0; overflow-wrap: anywhere; } .signed-in #view .dhead .lede { margin: 6px 0 0; max-width: none; } .dhead .dst { color: var(--text); }
@media (min-width: 861px) { .signed-in #view .back { display: none; } }
.signed-note { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 16px; align-items: start; margin: 0 0 34px; } .sn-l { min-width: 0; } .purser-note { box-shadow: 0 0 0 1px var(--border), 0 22px 44px -26px rgba(11, 28, 44, .45); } .lift { box-shadow: 0 30px 50px -34px rgba(7, 18, 29, .5) !important; }
.sn-words { margin: 14px 2px 0; font-size: 15px; } .sn-words b { color: var(--text); font-weight: 600; } .signed-in #view .sn-r { margin: 0; padding: 18px; display: grid; gap: 9px; } .sn-r .btn { width: 100%; justify-content: center; } .sn-r p { margin: 5px 0 0; font-size: 15px; } .sn-r details { margin: 0; }
@media (max-width: 1000px) { .signed-note { grid-template-columns: minmax(0, 1fr); } }
.happened { margin: 0 0 34px; } .ev-list { list-style: none; margin: 0; padding: 4px 22px; } .ev-list li { display: grid; grid-template-columns: 62px minmax(0, 1fr); gap: 16px; padding: 14px 0; border-top: 1px solid var(--border); margin: 0; } .ev-list li:first-child { border-top: 0; } .ev-list time { color: var(--muted); font-size: 15px; line-height: 1.45; } .ev-list time span { white-space: nowrap; }
.ev-list li b { display: block; font-weight: 600; line-height: 1.45; } .ev-list li .m { display: block; font-size: 15px; }  .ev-none { padding: 18px 22px; margin: 0; }
.ps { display: flex; align-items: center; gap: 16px; margin: 0 0 14px; } .ps-art { position: relative; width: 88px; aspect-ratio: 1; flex: none; } .ps-w { min-width: 0; } .ps-say { display: block; font-weight: 600; } .signed-in #view .ps-keys { margin: 3px 0 0; font-size: 15px; } .ps-keys a { color: var(--text); font-weight: 600; } .ps:is([data-state=signed], [data-state=refused]) .ps-keys { display: none; }
.signbar { display: none; }
@media (max-width: 760px) { .signbar:not([hidden]) { position: fixed; z-index: 39; inset: auto 0 calc(var(--tabbar) + env(safe-area-inset-bottom)); display: flex; align-items: center; gap: 12px; padding: 10px 16px; border-top: 1px solid var(--border); background: var(--surface); } .sb-t { flex: 1; min-width: 0; display: grid; } .sb-t :is(b, span) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .sb-t b { font-size: 17px; } .sb-t .m { font-size: 14px; line-height: 1.3; white-space: normal !important; } .signbar .btn { flex: none; min-width: 104px; justify-content: center; } body:has(.signbar:not([hidden])) #foot { padding-bottom: 96px; } .waits.waits { display: none; } }
${/* On paper (27 Dec 2026: the books printed with the phone's menu, a skip link and closed folds through them): the page itself
   and nothing around it, by day whatever the screen has, a heading never alone at the foot of a sheet. */""}
@media print { :root:root:root:root { ${vars("light")} } body:not(.print-checks) > :not(main), main > :not(#view), .no-print { display: none !important; }
  :root:root :is(body.signed-in, .signed-in main, .signed-in #view) { display: block; margin: 0 !important; padding: 0 !important; max-width: none; background: var(--surface) !important; } .rec-fold > summary svg { display: none; } h2, summary { break-after: avoid; } tr, .bsc { break-inside: avoid; } select { border: 0 !important; padding: 0 !important; appearance: none; background: none !important; } .rec-fold > .card { border: 0 !important; padding: 0 !important; } }
.signed-in #view .st-n { background: var(--wash); color: var(--text); } .signed-in #view .startc { margin-top: 16px; }
 .frzbar span { flex: 1; min-width: 0; } 
.inv-rest .split2 { align-items: start; } .signed-in #view .split.inv :is(.stack, .docs) > .card { margin: 0; } .signed-in #view .pp-title { text-align: left; } .signed-in #view .proof .pill.warn { color: var(--muted) !important; } .proof .pill.warn .ic, .proof .pill.warn svg { display: none; } .td-c { display: flex; flex-direction: column; } .td-c > :last-child { margin-bottom: 0; }
.snote { padding: 20px 22px; } .snote p { margin: 0; overflow-wrap: anywhere; } .sn-top { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px 14px; } .sn-no { font-weight: 600; white-space: nowrap; } .snote .sn-amt { font-size: 28px; font-weight: 700; margin: 16px 0 4px; } .snote .sn-to { font-weight: 600; } .snote .sn-by { font-weight: 600; margin-top: 16px; } .snote .sn-sb { margin-top: 16px; }
.sn-fp { overflow-wrap: anywhere; white-space: normal !important; font-size: 14px; }
@media print { body.print-note * { visibility: hidden; } body.print-note .snote, body.print-note .snote * { visibility: visible; } body.print-note .snote { position: absolute; inset: 0 0 auto 0; } }
.ai-line { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 14px; font-size: 14px; color: var(--muted); } .ai-line .ic { flex: none; margin-top: 2px; } .ai-line svg { width: 17px; height: 17px; }

${/* --- What needs me now ----------------------------------------------------------------------------------------------- */""}
.td-page { max-width: 860px; margin-inline: auto; } .td-page > .td-h { margin-bottom: 34px; } .signed-in #view .td-h h1 { font-size: clamp(32px, 5vw, 52px); line-height: 1.04; letter-spacing: -.035em; } .td-h .lede { font-size: 18px; }
.td-sheet { position: relative; isolation: isolate; overflow: hidden; display: grid !important; grid-template-columns: minmax(0, 1fr) !important; gap: 0 !important; justify-items: start; padding: 30px 34px 32px; border-radius: 20px; border: 1px solid ${FAMILY.light.line}; background: ${FAMILY.light.sheet}; color: ${FAMILY.light.ink}; --accent: ${FAMILY.light.teal}; }
.td-wave { position: absolute; z-index: -1; inset: 0 0 0 auto; width: 70%; height: 100%; opacity: .72; } .td-sheet :is(p, h2) { margin: 0; letter-spacing: 0; } .td-l { font-size: 16px; font-weight: 600; color: ${FAMILY.light.soft}; } .td-who { margin-top: 18px; font-size: 22px; font-weight: 640; color: inherit; text-decoration: none; } a.td-who:hover { text-decoration: underline; text-underline-offset: 4px; }
.signed-in #view .td-amt { font-size: clamp(42px, 8vw, 68px); line-height: 1.1; font-weight: 740; letter-spacing: -.04em; } .td-y { max-width: 23em; margin-top: 6px !important; font-size: 17px; line-height: 1.45; color: ${FAMILY.light.ink2}; }
.td-go { margin-top: 24px; display: inline-flex; align-items: center; min-height: 52px; padding: 0 26px; border-radius: 12px; background: ${FAMILY.light.ink}; color: ${FAMILY.light.sheet}; font-size: 17px; font-weight: 640; text-decoration: none; } .td-go:hover { background: ${FAMILY.light.ink2}; color: ${FAMILY.light.sheet}; }
.td-stamp { margin-top: 22px; display: inline-flex; align-items: center; gap: 8px; padding: 8px 16px; border: 3px solid ${FAMILY.light.teal}; border-radius: 12px; color: ${FAMILY.light.tealText}; font-size: 20px; font-weight: 720; transform: rotate(-3deg); } .td-stamp svg { width: 22px; height: 22px; stroke-width: 3; } .td-stamp.sent { padding: 0; border: 0; color: ${FAMILY.light.soft}; font-size: 17px; font-weight: 600; transform: none; }
.td-list { margin-top: 18px; } .td-list:empty { display: none; } .td-list > .row-s { padding: 16px 0; } .td-list > .row-s + .row-s { border-top: 1px solid var(--border); } .td-all { display: inline-flex; align-items: center; min-height: 44px; font-weight: 600; }
.td-folds { margin-top: 30px; } .td-fold { border-top: 1px solid var(--border); } .td-fold:last-child { border-bottom: 1px solid var(--border); } .td-fold > summary { list-style: none; cursor: pointer; display: flex; align-items: center; justify-content: space-between; min-height: 60px; font-size: 17px; font-weight: 600; } .td-fold > summary::-webkit-details-marker { display: none; } .td-fold > summary::after { content: ""; width: 8px; height: 8px; border: solid var(--muted); border-width: 0 2px 2px 0; transform: rotate(45deg); } .td-fold[open] > summary::after { transform: rotate(-135deg); } .td-fold .td-list { margin: 0 0 14px; }
.td-page > #td-welcome { margin: 0 0 20px; } @media (max-width: 640px) { .td-sheet { padding: 24px 22px 26px; } .td-go { width: 100%; justify-content: center; } .td-wave { width: 100%; height: 52%; opacity: .34; } }
.td-page .td-list > .td-r { grid-template-columns: minmax(0, 1fr) auto auto; gap: 4px 26px; align-items: center; } .signed-in #view .td-list .td-do .btn { min-height: 44px; margin: 0; padding: 0 !important; border-color: transparent !important; background: none !important; box-shadow: none !important; color: var(--accent) !important; font-size: 16px; font-weight: 600; width: auto; } .signed-in #view .td-list .td-do .btn:hover { text-decoration: underline; text-underline-offset: 4px; }
.td-way { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 24px; padding: 18px 20px; border: 1px solid var(--accent); border-radius: 14px; background: var(--surface); } .td-way > div { flex: 1 1 220px; } .td-way b { font-size: 17px; font-weight: 600; } .td-way .m { display: block; }
.signed-in #view :is(.td-fold, .rg-fold, .td-rest) > summary { min-height: 60px; font-size: 17px; font-weight: 600 !important; letter-spacing: 0; justify-content: space-between; } .td-page > .td-rest { margin-top: 0; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); } .td-folds:has(+ .td-rest) .td-fold:last-child { border-bottom: 0; } .td-page > #news { margin: 22px 0 0; padding: 0; border: 0; background: none; } .signed-in #view :is(.td-h, .rg-head) h1 { margin-bottom: 12px; }
@media (max-width: 640px) { .td-page .td-list > .td-r { grid-template-columns: minmax(0, 1fr) auto; } .td-page .td-list .td-do { grid-column: 1 / -1; } }

.td-r { display: grid; grid-template-columns: 46px minmax(0, 1fr) auto 150px; gap: 16px; } .td-seal { width: 46px; height: 46px; display: block; } .td-mark { width: 46px; height: 46px; display: grid; place-items: center; border: 1px solid var(--border); border-radius: 50%; color: var(--muted); } .td-mark svg { width: 20px; height: 20px; } .td-mark.bad { border-color: currentColor; }
.td-m { display: block; min-width: 0; color: inherit; text-decoration: none; } .td-m b { font-size: 16px; } a.td-m:hover b { text-decoration: underline; text-underline-offset: 3px; } .td-r .amt { text-align: right; } .td-do { display: flex; justify-content: flex-end; } .td-do .st::before { content: none; } .td-do .st { min-width: 0; font-weight: 600; text-align: right; } .td-do .st.ok { color: var(--ok); } .td-first .td-mark { flex: none; } .td-first .row-s > div { flex: 1; }
.td-fig > :last-child:nth-child(odd) { grid-column: 1 / -1; } .dash .ov-row.ov-row > :only-child { grid-column: 1 / -1 !important; } .td-fig { display: grid; align-items: stretch; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin-top: 34px; } .signed-in #view .td-c { position: relative; padding: 20px; } .signed-in #view .td-c h2.k { margin: 0; font-size: 14px; font-weight: 520 !important; letter-spacing: 0; color: var(--muted); } :root body #view .td-big { margin: 2px 0 16px; font-size: 30px; line-height: 1.2; font-weight: 720; }
.td-svg { display: block; width: 100%; height: auto; overflow: visible; } .td-svg .gl { stroke: var(--border); stroke-width: 1; } .td-svg .ax { fill: var(--muted); font: 460 12.5px var(--face); } .td-svg .s1 { fill: var(--ser1); } .td-svg .s2 { fill: var(--ser2); } .td-svg .col { transition: opacity .12s; } .td-svg .col.dim { opacity: .45; }
.td-lg { display: flex; flex-wrap: wrap; gap: 6px 20px; margin: 12px 0 0; font-size: 14px; color: var(--muted); } .td-lg span::before { content: ""; display: inline-block; width: 11px; height: 11px; margin-right: 8px; border-radius: 3px; background: var(--ser1); vertical-align: -1px; } .td-lg .k2::before { background: var(--ser2); } .chtip .sw.k1 { background: var(--ser1); } .chtip .sw.k2 { background: var(--ser2); } .td-c .ctable { margin-top: 10px; }
.td-why { list-style: none; margin: 0 0 18px; padding: 0; display: grid; gap: 15px; } .td-why li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 7px 12px; font-size: 14.5px; } .td-bar { grid-column: 1 / -1; height: 7px; border-radius: 4px; background: var(--sunken); overflow: hidden; } .td-bar i { display: block; height: 100%; border-radius: 4px; background: var(--ser1); }
.td-rest { margin-top: 34px; } .td-rest > summary { min-height: 44px; display: flex; align-items: center; gap: 8px; font-size: 18px; font-weight: 680 !important; letter-spacing: -.015em; cursor: pointer; list-style: none; } .td-rest > summary::-webkit-details-marker { display: none; } .td-rest > summary::after { content: ""; width: 8px; height: 8px; margin-top: -4px; border: solid var(--muted); border-width: 0 2px 2px 0; transform: rotate(45deg); } .td-rest[open] > summary::after { margin-top: 4px; transform: rotate(225deg); } .td-rest > .dash { margin-top: 12px; }
:root:root body #view .st-open { margin: 0 0 12px; } .st-open .row-s > .ic { flex: none; align-self: flex-start; margin-top: 3px; } .st-open .row-s > .ic + div { flex: 1 1 auto; min-width: 0; } @media (max-width: 760px) { .st-open .row-s > .ic + div { flex-basis: calc(100% - 60px); } } .st-open + .lab { margin-top: 34px; } .st-do { flex: none; display: flex; align-items: center; justify-content: flex-end; gap: 14px; } .st-row > .st, .st-do > .st { font-weight: 600; min-width: 0; } :is(.st-row, .st-do) > .st::before { content: none !important; } :is(.st-row, .st-do) > .st.ok { color: var(--ok); } .st.held { color: var(--warn) !important; } .st-only { margin-top: 24px; } .st-rest > .sc { margin-top: 16px; }
${/* The invoices' list: every number whole, one status, a reason only where it adds one. */""}
@media (min-width: 861px) { .signed-in .card.list .row { grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) 92px minmax(104px, auto) 132px minmax(0, 1.5fr) 18px; gap: 14px; } } .signed-in .row .amt .c { margin: 0; color: inherit; font-weight: inherit; } .signed-in .row .no { overflow: visible; white-space: normal; overflow-wrap: anywhere; } .signed-in .row .no .idc { display: block; margin-top: 2px; padding: 0; background: none; border: 0; font: 460 13px/1.3 var(--face); color: var(--muted); } .signed-in .row .why { color: var(--muted); font-size: 14px; } .signed-in .row :is(.st, .stc) { white-space: normal; overflow: visible; } .signed-in #view .card.list { margin-bottom: 16px; } .signed-in #view .card + .card { margin-top: 16px; } .signed-in .chip[aria-pressed=true] b { color: inherit; }
@media (max-width: 860px) { .signed-in .row .why:empty { display: none; } .signed-in .row .no { text-align: right; padding: 0; } } @media (min-width: 761px) { .ilist-tools > .il-more { display: none; } } @media (max-width: 760px) { .ilist-tools { display: grid; grid-template-columns: minmax(0, 1fr) auto; margin: 0 0 14px; } .ilist-tools .field { width: 100%; min-width: 0; } .ilist-tools > :not(input[type=search], .il-more) { grid-column: 1 / -1; } .ilist:not(.il-open) > :is(.chipsbar, .bar), .ilist:not(.il-open) > .ilist-tools > :not(input[type=search], .il-more) { display: none; } .ilist > .chipsbar { margin: 0 0 14px; } .ilist:not(.il-open) > .ilist-tot > p.sub { display: none; } .signed-in #view .section.ilist { margin-top: 18px; } .signed-in .drop.eng .sub { display: none; } .signed-in #view .drop.eng { margin-top: 0; padding: 0; border: 0; } .drop.eng .btn { width: 100%; } .head .tools .btn { width: 100%; } } .signed-in .ilist-tools > .btn { height: 44px; min-height: 44px; } .signed-in input[type=checkbox] { accent-color: var(--text); width: 18px; height: 18px; }
.nb { white-space: nowrap; } .w1 { color: var(--warn); } .w1 .ic { display: inline-block; vertical-align: -3px; } .lab a { color: var(--muted); } .td-note { margin: 0 0 20px; }
.signed-in #view .td-fig > .card { margin: 0; }
@media (max-width: 640px) { .td-svg .ax { font-size: 21px; } }
@media (max-width: 900px) { .td-fig { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) { .td-r { grid-template-columns: 40px minmax(0, 1fr) auto; gap: 4px 12px; } .td-r > :is(.td-seal, .td-mark) { width: 40px; height: 40px; align-self: start; } .td-r > .td-do { grid-column: 2 / -1; justify-content: flex-start; } .td-do .btn { width: 100%; margin-top: 6px; justify-content: center; } .td-do .st { justify-content: flex-start; } .td-first .btn { width: 100%; } }

${/* --- One agent's panel (agentWallet.ts openDrawer): its card, a sentence, three lines, one button, one closed line -------- */""}
dialog.dk-drawer { width: min(484px, calc(100vw - 24px)); border-radius: 12px !important; } .dk-drawer .dk-dh { padding: 12px 14px 10px 32px; border: 0; } .dk-drawer .dk-dh h2 { font-size: 24px; letter-spacing: -.02em; } .dk-drawer.has-card .dk-dh h2 { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; } .dk-drawer.has-card .dk-dh .dk-x { margin-left: auto; } :root body .btn.dk-x { box-shadow: none !important; }
.dk-drawer .dk-db { padding: 6px 32px 28px; gap: 0; font-size: 16px; } .dk-drawer .dk-db > :is(.pcard, .nocard) { max-width: none; } .dk-drawer .dk-db > .dk-st { margin: 26px 0 0; font-size: 15px; } .dk-drawer .dk-st .dk-hon { color: var(--text); }
.dk-drawer .dk-job { margin: 12px 0 0; font-size: 26px; line-height: 1.2; font-weight: 660; letter-spacing: -.025em; text-wrap: balance; } .dk-drawer .nocard + .dk-job { margin-top: 26px; } .dk-drawer .dk-db > .lc-say { margin: 16px 0 0; font-size: 16px; }
.dk-lines { margin: 22px 0 0; } .dk-lines > div { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 4px 16px; padding: 13px 0; border-top: 1px solid var(--border); } .dk-lines dt { font-weight: 600; } .dk-lines dd { margin: 0; line-height: 1.45; overflow-wrap: anywhere; text-wrap: pretty; } .dk-lines dd > span { display: inline; } .dk-lines .dk-no { font-weight: 600; } .dk-lines time { white-space: nowrap; }
.dk-drawer .dk-do { display: grid; gap: 14px; margin: 12px 0 30px; } :root body .dk-drawer .dk-do > .btn { width: 100%; height: 52px; min-height: 52px; justify-content: center; border-radius: 12px; font-size: 17px; } .dk-do .cmsg:empty { display: none; } .dk-do .cact { display: grid; gap: 6px; } .dk-do .cact :is(p, ul) { margin: 0; } .dk-do .cmsg > p { padding: 0; background: none !important; font-size: 16px; }
.dk-drawer .rg-fold { border-bottom: 0; } .dk-drawer .rg-fb { gap: 28px; } .dk-drawer .rg-fb > * { border: 0 !important; padding: 0 !important; margin: 0; } .dk-drawer .rg-fb h3 { font-size: 18px; margin: 0 0 8px; } .dk-drawer .dk-nh { grid-template-columns: minmax(0, 1fr); } .dk-drawer .dk-nav { display: none; } .dk-drawer ul.outs li { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; } .dk-drawer ul.outs .otext { grid-column: 1 / -1; grid-row: 2; } .dk-drawer .dk-acts { gap: 10px; } .dk-drawer .dk-part > * { border: 0 !important; padding: 0 !important; margin-inline: 0; } .dk-part > h3 + * > h3:first-child, .dk-part > h3 + * > .th:first-child h3, .dk-part:has(> h3 + :empty), .dk-part > h3 + details > summary { display: none; } .dk-drawer .agrid { grid-template-columns: minmax(0, 1fr); margin: 0; } .dk-drawer .agrid h3, .dk-drawer .adec h3 { color: var(--text); } .dk-drawer .agrid h3 { font-size: 16px; } .dk-nchip { padding: 0; background: none; color: var(--muted); }
@media (max-width: 640px) { dialog.dk-drawer { width: 100vw; border-radius: 12px 12px 0 0 !important; } .dk-drawer .dk-db { padding: 4px 20px 24px; } .dk-drawer .dk-dh { padding: 10px 10px 8px 20px; } .dk-drawer .dk-job { font-size: 23px; } .dk-lines > div { grid-template-columns: 78px minmax(0, 1fr); gap: 4px 12px; } }

${/* --- What the pages' own layouts keep from the layers this replaced ------------------------------------------------------ */""}
.wg-size { display: inline-flex; padding: 2px; border-radius: 10px; background: var(--sunken); } .wg-size button { min-width: 32px; min-height: 32px; border: 0; border-radius: 10px; background: none; color: var(--muted); font: 400 14px/1 Inter, system-ui, sans-serif; cursor: pointer; } .wg-size button[aria-pressed="true"] { background: var(--surface); color: var(--text); }
.wg[data-size="s"] .dh p, .wg[data-size="s"] .ovk-s, .wg[data-size="s"] .fine, .wg[data-size="s"] .sub { display: none; } .wg[data-size="s"] .ov-tr:nth-child(n+4), .wg[data-size="s"] .ov-feed li:nth-child(n+4) { display: none; } .wg[data-size="l"].ov-row > * { grid-column: span 12 !important; }
.signed-in .empty.state { display: grid; justify-items: start; gap: 6px; padding: 24px 22px; text-align: left; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); } .signed-in .empty.state .st-i { color: var(--muted); } .signed-in .empty.state.bad .st-i { color: var(--warn); } .signed-in .empty.state .st-s { max-width: 60ch; color: var(--muted); font-size: 14px; } .signed-in .empty.state .st-a { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 8px; }
.signed-in .dash.ov2, .signed-in .ov-row { gap: 16px; } .rise { opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important; } .signed-in #view .dash.ov2 .as-d .as-dt, .signed-in #view .awov.down .awov-s { display: none; } .dash.ov2::before { display: none; }
.agp .vx-card { padding: 20px; display: grid; gap: 12px; } .agp .vx-card > h2 { margin: 0; } .agp .vx-card[hidden] { display: none; } .agp-list { display: grid; gap: 10px; } .agp-item { display: grid; gap: 6px; padding: 14px 16px; border: 1px solid var(--border); border-radius: 10px; } .agp-item.focus { border-color: var(--accent); } .agp-item .l { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; } .agp-item p, .agp-item dl.read { margin: 0; } .agp-item dd { min-width: 0; overflow-wrap: anywhere; unicode-bidi: isolate; } .agp-memo { white-space: pre-wrap; } .agp-empty { margin: 0; color: var(--muted); font-size: 14px; }
.agp .pfin { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); } .agp .vx-card > h3 { margin: 6px 0 0; } .agp-reg tr.agp-on td { background: var(--accent-soft); } .agp-reg td .sub, .agp-req td .sub { display: block; } .agp-acts { justify-content: flex-end; flex-wrap: nowrap; gap: 6px; }
.agp-a2h { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 10px 20px; } .agp-a2h :is(h2, p) { margin: 0; } .agp-a2h p { margin-top: 4px; max-width: 72ch; } .agp-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; } .agp-f { display: grid; gap: 6px; padding: 12px 14px; border-left: 1px solid var(--border); min-width: 0; align-content: start; } .agp-f:first-child { border-left: 0; } .agp-f .rg-bar { width: 100%; } .agp-ep { font-size: 14px; color: var(--muted); align-self: center; }
.agp-rcpt { display: grid; gap: 8px; padding: 12px 14px; margin-top: 6px; border: 1px solid var(--border); border-radius: 10px; min-width: 240px; } .agp-rcpt p { margin: 0; } .agp-dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 12px; margin: 0; font-size: 14px; } .agp-dl dt { color: var(--muted); } .agp-dl dd { margin: 0; min-width: 0; overflow-wrap: anywhere; } .agp-sig { display: block; }
@media (max-width: 760px) { .agp-f { border-left: 0; border-top: 1px solid var(--border); } .agp-f:first-child { border-top: 0; } }
@media (min-width: 900px) { .ilist-tools > select.field { flex: 0 1 180px; width: auto; min-width: 0; } .ilist-tools > .ilist-d { flex: 0 0 auto; } .ilist-tools > .btn { flex: none; } }
.signed-in .trow .rail .rc { display: block; max-width: 100%; padding: 0; background: none; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .signed-in .trow .rail .rc::before { display: inline-block; margin: 0 6px 0 0; }
.signed-in #view :is(code.vx-hash, code.idc, .mono, .table td.num, .vx table td.num) { white-space: nowrap; }
${/* The rest of the pages, in the same rows: cards side by side start on one line, and what follows a note or a button keeps its distance. */""}
.signed-in #view :is(.tiles, .kpis, .dgrid, .split, .split2, .ml-grid, .pp-grid, .tl-grid, .ss, .sc-top, .sc-side, .set-sec, .bcharts, .pay-acts) > .card { margin-top: 0; margin-bottom: 0; }
.signed-in #view :is(.note, .note-info, .note-warn, .note-bad, .note-ok) + :is(.note, .note-info, .note-warn, .note-bad, .note-ok, .card, .btn, .row2, .form-row, h2, h3) { margin-top: 12px; } .signed-in #view :is(.form-row, .scroll, .field) + :is(.note, .note-info, .note-warn, .note-bad, .row2, .btn) { margin-top: 12px; }
.signed-in #view .tile .c { margin: 0; color: inherit; font-weight: inherit; } .signed-in #view .tile .v { font-size: 22px; line-height: 1.25; } .signed-in #view .tile .l .ic { width: 16px; padding: 0; background: none; }
@media (min-width: 1024px) { .signed-in .trow { grid-template-columns: 104px minmax(0, 1.7fr) minmax(0, 1.2fr) minmax(110px, auto) 92px minmax(0, 1.1fr) 0; gap: 14px; } }
.vx-table :is(th, td) { font-size: 14px; vertical-align: top; } .vx-table td:has(> .vx-sub) { min-width: 128px; } .vx-table td.r .vx-sub { white-space: normal; } .vx-checks tbody th { width: 46%; } .vx-pill { white-space: normal; border-radius: 7px; }
.pp-flow .pp-node { fill: var(--surface); stroke: var(--border); stroke-width: 1.5; } .pp-flow .pp-node.key { stroke: var(--ok); animation: none; } .pp-flow .pp-core { fill: var(--text); } .pp-flow .pp-dot { fill: var(--text); filter: none; } .pp-flow .pp-edge, .pp-flow .pp-edge.held { stroke: var(--border); stroke-dasharray: none; } .pp-flow .pp-k { fill: var(--text) !important; font-weight: 500; } .pp-flow .pp-k.held { fill: var(--muted) !important; }
.pp-assume { align-items: end; } .pp-assume > .pill { order: 3; padding: 0 0 12px; } .pp-assume .btn { min-height: 44px; }
.pp-day .sch, .pp-key .sch { background: var(--border) !important; } .pp-day .rel, .pp-key .rel { background: var(--text) !important; }
.co-big { background: var(--text); color: var(--bg); border-radius: 14px; }
.rg-list { grid-template-columns: minmax(0, 1fr); } .ov-sb.on { background: var(--text); color: var(--bg); }
.gt-wrap { max-width: none; } .rg-tools { min-width: 0; } .rg-tools > .field { flex: 0 1 240px; min-width: 0; }
.signed-in #view .card > :is(h2, h3, p):first-child { margin-top: 0; } .signed-in #view .card > :last-child:is(p, .row2, .form-row) { margin-bottom: 0; }
.klegend i.sch { background: var(--border) !important; } .klegend i.rel { background: var(--text) !important; }
.prbooks { grid-template-columns: minmax(0, 1fr); } .prbooks > .th { min-width: 0; } .prbooks .rlabel { white-space: normal; } .tl-grid > *, .tl-sec > * { min-width: 0; } #view .rlabel { white-space: normal; } #view code { overflow-wrap: anywhere; }
@media (max-width: 1023px) { #view :is(.ml-seg, .rg-seg, .ov-seg, .cx-chips) button, #view .chip { min-height: 36px; } #view .gt-s { min-height: 36px; } }
.signed-in #view :is(.proof, .pay, .signed-note, .why, .ctable, .awx-card) details > summary, .signed-in #view details:is(.ctable, .chart-table) > summary { list-style: none; gap: 8px; color: var(--text); } .signed-in #view :is(.proof, .pay, .signed-note) details > summary::-webkit-details-marker { display: none; } .signed-in #view :is(.proof, .pay, .signed-note) details > summary::before { content: none; }
.signed-in #view :is(.proof, .pay, .signed-note) details > summary::after { content: ""; width: 7px; height: 7px; margin: -3px 0 0 2px; border: solid var(--muted); border-width: 0 2px 2px 0; transform: rotate(45deg); } .signed-in #view :is(.proof, .pay, .signed-note) details[open] > summary::after { margin-top: 4px; transform: rotate(225deg); }
.docv .pages > .wait, .proof .pages > .wait { margin: 0; padding: 18px 22px; min-height: 0; text-align: left; color: var(--muted); } .docv .pages { min-height: 0; } .docv .demo-day { margin: 0; padding: 14px 22px; }
#view .table :is(td, th) { overflow-wrap: break-word; } #view .table :is(td, th):first-child { min-width: 104px; } .books2 .table td.num, .books2 .table td.r { white-space: normal !important; }
#view .set-me .sav { place-items: center; justify-content: center; padding: 0; text-align: center; } #view .table td > a { white-space: nowrap; }
@media (max-width: 760px) { .vx-figs { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px 14px; } .vx-fig, .vx-fig:first-child { padding: 0; border: 0; } #view .tiles.pp-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } .vx-checks tbody th { min-width: 168px; } .vx-checks th .vx-sub { display: none; } .vx-seg button { min-height: 36px; } #view .table:not(.vx-checks) td { min-width: 72px; } }
${/* A phone: the people, the VAT and the journal read as rows, with nothing past the edge. */""}
@media (max-width: 760px) {
  .signed-in #view a.back { margin-bottom: 10px; } .ilist:not(.il-open) .selrow.th { display: none; } .signed-in dl.read dt { padding-bottom: 0; } .signed-in dl.read dt + dd { padding-top: 0; border-top: 0; }
  #view table.ppl thead { display: none; } #view table.ppl, #view table.ppl tbody { display: block; }
  #view table.ppl tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 12px; align-items: center; padding: 14px 0; border-bottom: 1px solid var(--border); } #view table.ppl tr:last-child { border-bottom: 0; }
  #view table.ppl td { display: block; min-width: 0 !important; padding: 0 !important; border: 0 !important; white-space: normal; } #view table.ppl td.pn { display: flex; align-items: center; gap: 10px; } #view table.ppl td.num { font-size: 14px; color: var(--muted); } #view table.ppl select { width: auto; min-width: 116px; } #view table.ppl td:nth-child(3) { grid-column: 1 / -1; }
  .head .tools { min-width: 0; max-width: 100%; } :root:root:root:root body .head .tools .btn { white-space: normal !important; height: auto !important; min-width: 0; max-width: 100%; padding-top: 8px; padding-bottom: 8px; }
  #view table.ppl td.acts { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; } #view table.ppl td.acts:empty { display: none; } #view table.ppl td.acts .btn { width: 100%; margin: 0; }
}
@media (max-width: 640px) {
  #view table.vat tr { padding: 12px 0 !important; } #view table.vat td { padding: 0 !important; min-width: 0 !important; border: 0 !important; } #view table.vat td:empty { display: none; }
  #view table.jt tr { background: none !important; } #view table.jt tr.en { padding-top: 14px; border-top: 1px solid var(--border); } #view table.jt tbody > tr.en:first-child { border-top: 0; padding-top: 0; } #view table.jt tr.ln { grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; padding: 4px 0; } #view table.jt tr:last-child { padding-bottom: 14px; }
  #view table.jt td { min-width: 0 !important; padding: 0 !important; border: 0 !important; } #view table.jt tr.ln td:empty { display: none; } #view table.jt tr.ln td.r { text-align: right; white-space: nowrap !important; }
}
${/* Connections (22 Dec 2026, the owner: "clean, like Cloudflare's dashboard"; cloud/src/connectionsView.ts): a search field,
   then rows in bordered lists of 12 px corners, each with its status in words; the rest of the catalogue folded under More. */""}
.signed-in #view .card.panel.connections { padding: 0 !important; border: 0 !important; background: none !important; box-shadow: none !important; outline: 0 !important; }
#view .connections .cx-find { margin: 0 0 22px; }
#view .connections input.cx-q { width: 100%; max-width: 440px; min-height: 44px; border-radius: 12px; }
#view .connections .cx-sec + .cx-sec { margin-top: 30px; }
#view .connections h2.cx-h { font-size: 24px; letter-spacing: -.01em; margin: 0 0 14px; }
${/* A group's name: clearly above a row's name (16), below the section's (24). */""}
#view .connections h3.cx-gh { font-size: 19px; font-weight: 600; color: var(--text); margin: 26px 0 10px; }
#view .connections h4.cx-gh { font-size: 17px; font-weight: 600; color: var(--text); margin: 20px 0 8px; }
#view .connections .cx-g:first-of-type > .cx-gh { margin-top: 4px; }
#view .connections p.cx-gn { margin: -4px 0 10px; font-size: 14px; }
#view .connections ul.cx-rows { list-style: none; margin: 0; padding: 0; border: 1px solid var(--border); border-radius: 12px; overflow: hidden; background: var(--surface); }
#view .connections li.cx-row { display: grid; grid-template-columns: 52px minmax(0, 1fr) 216px 172px; align-items: center; gap: 4px 10px; padding: 12px 16px; }
#view .connections li.cx-row + li.cx-row { border-top: 1px solid var(--border); }
#view .connections li.cx-row:hover { background: var(--sunken); }
#view .connections :is(li.cx-row, section, p.cx-none)[hidden] { display: none; }
${/* The marks stand in one column, each logo in its own proportions: a square one in a square, a wordmark on a plate wide enough to read it. */""}
#view .connections li.cx-row > .cx-mark { width: 44px; height: 44px; min-width: 0; border-radius: 10px; place-self: start; padding: 0; gap: 4px; overflow: hidden; }
#view .connections li.cx-row > .cx-mark:is(.n2, .n3) { width: 52px; padding: 0 4px; gap: 3px; }
#view .connections .cx-word { display: flex; width: fit-content; padding: 3px 6px; margin: 0 0 2px -6px; border-radius: 7px; background: ${FAMILY.light.sheet}; } #view .connections .cx-word img { width: auto; height: 13px; }
#view .connections li.cx-row > .cx-mark.cx-logos img { width: 22px; height: 22px; }
#view .connections li.cx-row > .cx-mark.cx-logos.n2 img { width: 19px; height: 19px; }
#view .connections li.cx-row > .cx-mark.cx-logos.n3 img { width: 13px; height: 13px; }
#view .connections li.cx-row > .cx-mark.cx-logos.wide img { width: 80px; height: 22px; }
#view .connections .cx-tx { display: block; min-width: 0; }
#view .connections .cx-tx > b { display: block; font-weight: 600; overflow-wrap: anywhere; }
#view .connections .cx-short { color: var(--muted); font-size: 14px; }
${/* "Details" stands on the short line; open, what it holds goes under it. */""}
#view .connections details.cx-d { display: inline; } #view .connections details.cx-d[open] { display: block; }
#view .connections details.cx-d > summary { display: inline; margin-left: 10px; font-size: 14px; color: var(--muted); cursor: pointer; list-style: none; text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--border); }
#view .connections details.cx-d > summary::-webkit-details-marker { display: none; }
#view .connections details.cx-d[open] > summary { color: var(--text); margin-left: 0; }
#view .connections details.cx-d p { margin: 8px 0 0; font-size: 14px; color: var(--muted); max-width: 72ch; }
#view .connections details.cx-d p b { color: var(--text); font-weight: 600; }
#view .connections .cx-sts { display: grid; justify-items: start; gap: 2px; }
#view .connections .cx-st { display: inline-flex; align-items: center; gap: 8px; font-size: 14px; color: var(--text); }
#view .connections .cx-st i { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
#view .connections .cx-st.s-connected i, #view .connections .cx-st.s-works i { background: var(--ok); }
#view .connections .cx-st.s-test i { background: var(--accent); }
#view .connections .cx-st.s-built i { background: transparent; box-shadow: inset 0 0 0 1.5px var(--muted); }
#view .connections .cx-st.s-planned i { background: transparent; box-shadow: inset 0 0 0 1.5px var(--border); }
#view .connections .cx-st.s-planned, #view .connections .cx-st.soft { color: var(--muted); }
#view .connections .cx-st.soft { font-size: 13px; }
#view .connections .cx-act { display: flex; justify-content: flex-end; }
#view .connections .cx-act .btn { min-height: 36px; padding: 6px 12px; border-radius: 12px; white-space: nowrap; font-size: 14px; }
#view .connections details.cx-fold { margin-top: 22px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
#view .connections details.cx-fold > summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; min-height: 52px; padding: 14px 16px; cursor: pointer; list-style: none; font-weight: 600; }
#view .connections details.cx-fold > summary::-webkit-details-marker { display: none; }
#view .connections details.cx-fold > summary::after { content: "+"; margin-left: auto; color: var(--muted); font-weight: 400; } #view .connections details.cx-fold[open] > summary::after { content: "\2212"; }
#view .connections details.cx-fold > summary .sub { font-weight: 400; font-size: 14px; color: var(--muted); }
#view .connections details.cx-fold[open] { padding: 0 16px 16px; } #view .connections details.cx-fold[open] > summary { padding: 14px 0; }
#view .connections details.cx-fold .cx-g.sub:first-of-type > .cx-gh { margin-top: 2px; }
#view .connections p.cx-hub { margin: 22px 0 0; font-size: 14px; }
#view .connections details.cx-other { margin-top: 10px; }
${/* A set-up card's closing note keeps the normal space from the fields above it. */""}
#view .card.panel > :is(p[class^="note-"]):last-child { margin-top: 16px; }
#view .connections .cx-st.s-unused i { background: transparent; box-shadow: inset 0 0 0 1.5px var(--muted); }
${/* A product's ways in, in its view: each with its own status and button. */""}
#view .connections ul.cx-ways { list-style: none; margin: 10px 0 0; padding: 0; display: grid; gap: 10px; }
#view .connections li.cx-way { border-top: 1px solid var(--border); padding-top: 10px; }
#view .connections .cx-wh { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; } #view .connections .cx-wh .cx-act { margin-left: auto; }
${/* A form's own view (#/connections/<form>): the way back on top. */""}
#view > a.cx-back { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; margin: 0 0 8px; color: var(--muted); text-decoration: none; font-size: 14px; }
#view > a.cx-back:hover { color: var(--text); }
${/* Purser's address for Claude is no secret and nothing refused: the plain card, not the one-time secret's. */""}
#view .card.claude .once:has(> code.cmd:only-of-type) { border: 1px solid var(--border); background: var(--surface); }
@media (max-width: 760px) {
  #view .connections li.cx-row { grid-template-columns: 58px minmax(0, 1fr); gap: 6px 12px; padding: 12px 14px; }
  #view .connections li.cx-row > .cx-mark { width: 40px; height: 40px; grid-row: span 3; }
  #view .connections .cx-sts, #view .connections .cx-act { grid-column: 2; }
  #view .connections .cx-act { justify-content: flex-start; } #view .connections .cx-act:empty { display: none; }
  #view .connections input.cx-q { max-width: none; }
}
${/* --- Red ------------------------------------------------------------------------------------------------------------- */""}
:root:root body :is(${REFUSED.join(", ")}) { color: var(--refused) !important; }
:root:root:root:root body .btn.danger.solid { color: var(--surface) !important; }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
`;
