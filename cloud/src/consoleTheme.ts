// Purser Cloud's theme, v3 (11 Dec 2026; Max: "the full Cloud redesign: tight, beautiful, enterprise grade; look at the
// others"). One layer over every page of the console, last in its stylesheet (cloud/src/console.ts), so the views' own
// rules stay as they are and this decides how they look: a soft canvas with white (or deep) cards floating on it, a
// frosted sidebar, large tight headings, tables with a lit row under the pointer and a sticky head, quiet pills with a
// hairline, buttons with depth, inputs with a clear focus ring. Colours come from the console's own tokens (--accent,
// --ok, --bad, ...), so dark mode and the company's colour follow. Motion is short and stops under reduced motion.
export const THEME_CSS = `
.signed-in { --canvas: color-mix(in srgb, var(--bg) 92%, var(--accent) 3%); --hair: color-mix(in srgb, var(--border) 80%, transparent); --lift: 0 1px 1px rgba(11, 16, 32, .04), 0 12px 32px -16px rgba(11, 16, 32, .22); }
body.signed-in { background:
  radial-gradient(60% 40% at 20% -10%, color-mix(in srgb, var(--accent) 10%, transparent), transparent 70%),
  radial-gradient(40% 30% at 100% 0%, color-mix(in srgb, #8b5cf6 7%, transparent), transparent 70%),
  var(--canvas); background-attachment: fixed; }
/* The sidebar: frosted, a hairline, groups as small caps, items as soft pills. */
.signed-in .appbar { background: color-mix(in srgb, var(--surface) 72%, transparent); -webkit-backdrop-filter: saturate(1.8) blur(18px); backdrop-filter: saturate(1.8) blur(18px); border-color: var(--hair); }
.signed-in .apptabs .ng { font-size: 11px; letter-spacing: .09em; font-weight: 700; color: color-mix(in srgb, var(--muted) 85%, transparent); }
.signed-in #tabs a { border-radius: 11px; font-weight: 560; color: color-mix(in srgb, var(--text) 82%, var(--muted)); }
.signed-in #tabs a:hover { background: color-mix(in srgb, var(--text) 5%, transparent); color: var(--text); }
.signed-in #tabs a[aria-current="page"] { color: var(--text); font-weight: 650; }
/* Headings: large and tight, an eyebrow in the accent. */
.signed-in #view h1 { font-size: clamp(28px, 2.4vw, 38px); line-height: 1.1; letter-spacing: -.035em; font-weight: 780; }
.signed-in .head .eyebrow { color: var(--accent); font-weight: 700; letter-spacing: .08em; text-transform: uppercase; font-size: 11.5px; }
.signed-in .head .lede { color: var(--muted); font-size: 15.5px; }
/* Cards float on the canvas. */
.signed-in .card, .signed-in .dcard, .signed-in .tile { background: var(--surface); border: 1px solid var(--hair); border-radius: 18px; box-shadow: var(--lift); }
/* Tables: a rounded head that stays, rows lit under the pointer, figures in tabular numbers. */
.signed-in .table { border-collapse: separate; border-spacing: 0; }
.signed-in .table th { position: sticky; top: 0; z-index: 1; background: color-mix(in srgb, var(--sunken) 92%, transparent); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); font-size: 11.5px; letter-spacing: .07em; border-bottom: 1px solid var(--hair); }
.signed-in .table th:first-child { border-top-left-radius: 12px; } .signed-in .table th:last-child { border-top-right-radius: 12px; }
.signed-in .table td { border-top: 1px solid var(--hair); }
.signed-in .table tbody tr { transition: background-color .15s ease; }
.signed-in .table tbody tr:hover { background: color-mix(in srgb, var(--accent) 5%, transparent); }
.signed-in .table td.r { font-variant-numeric: tabular-nums; font-weight: 600; }
/* Pills: quiet, with a hairline in their own colour. */
.signed-in .pill { padding: 4px 10px; font-size: 12px; font-weight: 650; box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 18%, transparent); }
/* Buttons with depth; the main one carries the accent's gradient. */
.signed-in .btn { border-radius: 12px; transition: box-shadow .2s ease, background-color .2s ease, border-color .2s ease; }
.signed-in .btn:not(.primary):not(.linkbtn):hover { border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); box-shadow: 0 6px 16px -10px color-mix(in srgb, var(--accent) 40%, transparent); }
.signed-in .btn.primary { background: linear-gradient(180deg, color-mix(in srgb, var(--accent) 88%, #fff), var(--accent)); box-shadow: 0 1px 0 color-mix(in srgb, #fff 30%, transparent) inset, 0 8px 20px -10px color-mix(in srgb, var(--accent) 70%, transparent); }
.signed-in .btn.primary:hover { box-shadow: 0 1px 0 color-mix(in srgb, #fff 30%, transparent) inset, 0 12px 26px -10px color-mix(in srgb, var(--accent) 80%, transparent); }
/* Inputs: a clear focus ring in the accent. */
.signed-in input:not([type=checkbox]):not([type=radio]), .signed-in select, .signed-in textarea { border-radius: 12px; border-color: var(--hair); transition: border-color .15s ease, box-shadow .15s ease; }
.signed-in input:focus-visible, .signed-in select:focus-visible, .signed-in textarea:focus-visible { outline: none; border-color: var(--accent); box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 18%, transparent); }
/* Thin scrollbars that match. */
.signed-in * { scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--muted) 35%, transparent) transparent; }
/* Widget sizes (consoleOverviewPlus.ts wgMount): S keeps the figures and drops the explanations; L gives the widget the
   page's width, its parts one above the other. */
.wg[data-size="s"] .dh p, .wg[data-size="s"] .ovk-s, .wg[data-size="s"] .fine, .wg[data-size="s"] .sub { display: none; }
.wg[data-size="s"] .ov-tr:nth-child(n+4), .wg[data-size="s"] .ov-feed li:nth-child(n+4) { display: none; }
.wg[data-size="l"].ov-row > * { grid-column: span 12 !important; }
.wg-size { display: inline-flex; padding: 2px; border-radius: 10px; background: var(--sunken); border: 1px solid var(--hair); }
.wg-size button { min-width: 30px; min-height: 28px; border: 0; border-radius: 8px; background: transparent; color: var(--muted); font: 650 12px/1 Inter, system-ui, sans-serif; cursor: pointer; }
.wg-size button[aria-pressed="true"] { background: var(--surface); color: var(--text); box-shadow: 0 1px 2px rgba(11, 16, 32, .12); }
@media (prefers-reduced-motion: reduce) { .signed-in .table tbody tr, .signed-in .btn, .signed-in input, .signed-in select, .signed-in textarea { transition: none; } }
/* 11 Dec 2026 (X-591-101): empty and error states, one shape: an icon in a soft ring, the title, one line, the way on. */
.signed-in .empty.state { display: grid; justify-items: center; gap: 8px; padding: 40px 20px; text-align: center; border: 1px dashed var(--hair); border-radius: 18px; background: color-mix(in srgb, var(--surface) 60%, transparent); }
.signed-in .empty.state .st-i { display: grid; place-items: center; width: 48px; height: 48px; border-radius: 14px; color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 24%, transparent); }
.signed-in .empty.state .st-i svg { width: 22px; height: 22px; }
.signed-in .empty.state.bad .st-i { color: var(--bad); background: color-mix(in srgb, var(--bad) 10%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--bad) 28%, transparent); }
.signed-in .empty.state b { font-size: 16px; } .signed-in .empty.state .st-s { max-width: 38em; color: var(--muted); font-size: 14px; }
.signed-in .empty.state .st-a { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; margin-top: 8px; }
`;
