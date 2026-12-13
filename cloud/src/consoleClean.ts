// Purser Cloud's console, cleaner (12 Dec 2026; the owner, with a screenshot of the Overview: "it is too much slop.
// Research and make it better: thin letters, movement, cluster the tabs together"; and: keep Purser's own colours, navy
// and light blue, never green or a new hue: "it is the level of detail and how clean it is, enterprise grade").
// docs/design/site-motion-direction.md is the direction for the whole site; this is that direction inside the console.
//
// One layer, last in the console's one stylesheet (cloud/src/console.ts), so every view's own rules stay and this
// decides how they look:
//   - thin type: headings and figures in a light weight, figures in tabular numbers;
//   - calm glass cards: one translucent navy surface, a hairline border, one radius, one gap; no washes, no coloured
//     bands, no glow;
//   - Purser's colours only: the decorative hues the views gave a tile, a chart, an agent or a monogram are the accent's
//     blues; amber (waits, test money) and rose (refused, stopped) keep their meaning, as do the partners' own marks;
//   - motion that is felt, not seen: a page fades in, cards rise in turn, a figure counts up once, the globe turns as
//     before; under prefers-reduced-motion nothing moves and everything is there at once.
// No markup of its own beyond a hidden copy of a counting figure's final words for a screen reader; no style attribute;
// nothing here reads or sends data.

/** The look: the last word in the console's stylesheet. */
export const CLEAN_CSS = String.raw`
/* --- Tokens: Purser's navy and light blue only ----------------------------------------------------------------------- */
.signed-in {
  --cl-glass: color-mix(in srgb, var(--surface) 70%, transparent);
  --cl-glass-2: color-mix(in srgb, var(--surface) 86%, transparent);
  --cl-line: color-mix(in srgb, var(--accent) 13%, var(--border));
  --cl-line-hi: color-mix(in srgb, var(--accent) 34%, var(--border));
  --cl-r: 16px; --cl-gap: 16px; --cl-pad: 20px;
  --cl-ease: cubic-bezier(.2, .7, .2, 1);
  /* The views' decorative hues, as blues: tiles, charts, agents, monograms. */
  --ind: var(--accent); --sky: #b3d9ff;
  --g0: #7cc4ff; --g1: #4fa6ff; --g2: #b3d0ff; --g3: #5b8fd6; --g4: #9cc9f5; --g5: #8494b8;
  --m0: #aacbff; --m1: #7cc4ff; --m2: #9cc9f5; --m3: #b3d0ff; --m4: #8fb4e8; --m5: #a5b4fc; --m6: #6fa8e8; --m7: #c6dcf5;
  --c0: var(--accent); --c1: #4fa6ff; --c2: #b3d0ff; --c3: #5b6f99; --c4: #8494b8; --fin: var(--sky);
  --ok: #9fd3ff; --ok-soft: color-mix(in srgb, #9fd3ff 12%, transparent);
}
:root[data-theme="light"] .signed-in {
  --cl-glass: rgba(255, 255, 255, .78); --cl-glass-2: rgba(255, 255, 255, .92);
  --cl-line: color-mix(in srgb, var(--accent) 10%, var(--border)); --cl-line-hi: color-mix(in srgb, var(--accent) 30%, var(--border));
  --sky: #6f9fe0;
  --g0: #2469db; --g1: #3f7fe0; --g2: #6f9fe0; --g3: #1e4fa3; --g4: #5b8fd6; --g5: #64748b;
  --m0: #2469db; --m1: #1e59b9; --m2: #3f7fe0; --m3: #1e4fa3; --m4: #5b6f99; --m5: #4a5fc0; --m6: #2f6fb8; --m7: #475569;
  --c1: #5b8fd6; --c2: #9cbcf0; --c3: #1e3a6e; --c4: #8a94a8;
  --ok: #1f5fb8; --ok-soft: #e8f1fd;
}
body.signed-in { background:
  radial-gradient(70% 45% at 85% -12%, color-mix(in srgb, var(--accent) 9%, transparent), transparent 70%),
  radial-gradient(45% 35% at -5% 0%, color-mix(in srgb, var(--accent) 5%, transparent), transparent 70%),
  var(--bg); background-attachment: fixed; }

/* --- Thin type ------------------------------------------------------------------------------------------------------- */
.signed-in #view h1 { font-weight: 300 !important; font-size: clamp(28px, 2.3vw, 36px); line-height: 1.12; letter-spacing: -.035em; }
.signed-in #view :is(h2, h3) { font-weight: 450 !important; letter-spacing: -.012em; }
.signed-in #view .dcard .dh h2, .signed-in #view section > h2, .signed-in #view .vx-card h2 { font-size: 15px; }
.signed-in #view .head .eyebrow { font-size: 10.5px; font-weight: 500 !important; letter-spacing: .16em; color: color-mix(in srgb, var(--accent) 80%, var(--muted)); }
.signed-in #view .head .lede, .signed-in #view .dh p { color: var(--faint); font-weight: 400; }
.signed-in #view .head .lede { font-size: 14.5px; max-width: 72ch; }
.signed-in #view .dh p { font-size: 12.5px; }
.signed-in #view :is(.ovk-v, .vx-v, .isc > b, .kpi b, .ilist-tot b.num) { font-weight: 300 !important; font-variant-numeric: tabular-nums; letter-spacing: -.025em; }
.signed-in #view .ovk-v { font-size: clamp(24px, 2.1vw, 32px); }
.signed-in #view :is(.ovk-l, .isl, .vx-l) { font-weight: 450; letter-spacing: .01em; }
.signed-in #view :is(b, strong) { font-weight: 550; }
.signed-in #view .table th, .signed-in #view .ov-th { font-weight: 500; letter-spacing: .1em; }

/* --- Calm glass cards ------------------------------------------------------------------------------------------------ */
.signed-in #view :is(.card, .dcard, .vx-card) { background: var(--cl-glass); border: 1px solid var(--cl-line); border-radius: var(--cl-r);
  box-shadow: 0 1px 0 color-mix(in srgb, #fff 4%, transparent) inset; -webkit-backdrop-filter: blur(14px) saturate(1.15); backdrop-filter: blur(14px) saturate(1.15);
  transition: border-color .2s var(--cl-ease), transform .2s var(--cl-ease); }
:root[data-theme="light"] .signed-in #view :is(.card, .dcard, .vx-card) { box-shadow: 0 1px 2px rgba(16, 25, 40, .04); }
.signed-in #view :is(a.card, a.ovk, button.isc):hover { border-color: var(--cl-line-hi); }
/* No washes, bands or glows on the Overview's tiles and cards, the invoices' summary or the tiles elsewhere. */
.signed-in #view :is(a.ovk, .ov-k a.ovk, .dash.ov2 section.dcard, .dash.bcharts section.dcard, .ov-appr, .awov, .tile, .isc) { background-image: none !important; box-shadow: none !important; }
.signed-in #view :is(a.ovk, .isc) { background: var(--cl-glass) !important; border-color: var(--cl-line) !important; }
.signed-in #view a.ovk { --kc: var(--accent); }
.signed-in #view .ovk-i, .signed-in #view a.ovk.hot .ovk-i { background: transparent !important; color: var(--accent) !important; box-shadow: inset 0 0 0 1px var(--cl-line) !important; }
.signed-in #view a.ovk svg.ovspark { opacity: .55; }
.signed-in #view a.ovk svg.ovspark polyline { stroke: var(--accent); stroke-width: 1.5; }
.signed-in #view a.ovk svg.ovspark stop { stop-color: var(--accent); }
.signed-in #view .ovk-s.pos, .signed-in #view .ovk-s.neg { background: transparent; box-shadow: none; padding: 0; color: var(--faint); font-weight: 450; }
.signed-in #view .ovk-s.pos::before, .signed-in #view .ovk-s.neg::before { display: none; }
.signed-in #view .ov-ai { background: transparent !important; color: var(--accent) !important; box-shadow: inset 0 0 0 1px var(--cl-line-hi) !important; }
.signed-in #view .ov-aw { background: var(--cl-glass-2); box-shadow: none; border-color: var(--cl-line-hi); }
.signed-in #view .isc { box-shadow: none !important; }
.signed-in #view .isc .isl i { box-shadow: none; }
.signed-in #view .isb { height: 3px; border-radius: 3px; opacity: .85; }
.signed-in #view .astrip a.as-row[class*=" g"] { background-image: none; box-shadow: inset 2px 0 var(--ag); }
.signed-in #view .ov-feed .ov-fi { background: transparent !important; box-shadow: inset 0 0 0 1px var(--cl-line); }
.signed-in #view .dk-meta[class*=" g"] { background: var(--cl-glass-2); box-shadow: none; border-color: var(--cl-line); }
/* Pills: quiet, a hairline in their own colour. */
.signed-in #view :is(.pill, .ovc, .ov-st, .obadge, .ovs-run) { font-weight: 500 !important; }
.signed-in #view :is(.ovc.ok) { background: transparent; }
/* Inputs and buttons: the same hairline. */
.signed-in #view :is(input:not([type=checkbox]):not([type=radio]), select, textarea) { background: var(--cl-glass-2); border-color: var(--cl-line); }
.signed-in #view .btn:not(.primary):not(.linkbtn) { background: var(--cl-glass-2); border-color: var(--cl-line); box-shadow: none; }
.signed-in #view .btn { font-weight: 500 !important; }

/* The agents' marks: the accent's blue where a view had its own green. */
.signed-in #view .as-av, .signed-in #view .as-av[class*=" h"] { background: transparent; color: var(--accent); box-shadow: inset 0 0 0 1px var(--cl-line-hi); }
@media (max-width: 760px) { .signed-in #view .ovk-v { font-size: 19px; } }

/* Far less text on the Overview: no line cut off with an ellipsis. An agent's row keeps its outcome, its newest
   decision's words are on its record, one tap away. */
.signed-in #view .dash.ov2 .as-d .as-dt { display: none; }

/* The live Airwallex card, unavailable: its one line says so; the explanation of live figures it has none of goes. */
.signed-in #view .awov.down .awov-s { display: none; }

/* --- One rhythm ------------------------------------------------------------------------------------------------------ */
.signed-in .dash.ov2, .signed-in .ov-row { gap: var(--cl-gap); }
.signed-in #view .head { margin-bottom: 22px; }
.signed-in #view .dcard { padding: var(--cl-pad); }
.signed-in #view .wg-bar { opacity: .8; }
.signed-in #view .wg-note { font-size: 12px; color: var(--faint); }

/* --- The menu: quiet, one accent for the page you are on -------------------------------------------------------------- */
.signed-in .appbar { background: color-mix(in srgb, var(--bg) 82%, transparent); border-color: var(--cl-line); }
.signed-in #tabs a { font-weight: 400 !important; }
.signed-in #tabs a[aria-current="page"] { font-weight: 500 !important; }
.signed-in .appbar nav.apptabs a[aria-current="page"] { background: color-mix(in srgb, var(--accent) 11%, transparent) !important; box-shadow: none !important; }
.signed-in .appbar nav.apptabs a[aria-current="page"]::before { width: 2px; }
.signed-in .appbar nav.apptabs a .ic { color: var(--faint) !important; }
.signed-in .appbar nav.apptabs a[aria-current="page"] .ic { color: var(--accent) !important; }
.signed-in .apptabs .ng { font-weight: 500 !important; font-size: 10.5px !important; letter-spacing: .16em !important; color: var(--faint) !important; margin-top: 18px !important; }
.signed-in .apptabs .ng:not(.sep)::before { display: none !important; }
.signed-in #tabs a[data-n]::after { background: color-mix(in srgb, var(--accent) 18%, transparent) !important; color: var(--accent) !important; font-weight: 500; }


/* --- Agent passports (#/passports) ----------------------------------------------------------------------------------- */
.agp .vx-card { padding: var(--cl-pad); display: grid; gap: 12px; }
.agp .vx-card > h2 { margin: 0; } .agp .vx-card[hidden] { display: none; }
.agp-list { display: grid; gap: 10px; }
.agp-item { display: grid; gap: 6px; padding: 14px 16px; border: 1px solid var(--cl-line); border-radius: 12px; background: var(--cl-glass-2); }
.agp-item.focus { border-color: var(--cl-line-hi); }
.agp-item .l { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.agp-item .l .ic { color: var(--accent); }
.agp-item p { margin: 0; }
.agp-empty { margin: 0; color: var(--faint); font-size: 13.5px; }
.agp .pfin { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); }
/* 13 Dec 2026: the register as one table, each passport's A2A activity beneath it. */
.agp .vx-card > h3 { margin: 6px 0 0; font-size: 13px; color: var(--muted); font-weight: 500 !important; letter-spacing: .02em; }
.agp-reg tr.agp-on td { background: color-mix(in srgb, var(--accent) 7%, transparent); }
.agp-reg td .sub, .agp-req td .sub { display: block; }
.agp-acts { justify-content: flex-end; flex-wrap: nowrap; gap: 6px; }
.agp-a2h { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 10px 20px; }
.agp-a2h h2, .agp-a2h p { margin: 0; } .agp-a2h p { margin-top: 4px; max-width: 72ch; }
.agp-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 0; border: 1px solid var(--cl-line); border-radius: 12px; overflow: hidden; }
.agp-f { display: grid; gap: 6px; padding: 12px 14px; border-left: 1px solid var(--cl-line); min-width: 0; align-content: start; }
.agp-f:first-child { border-left: 0; } .agp-f .rg-bar { width: 100%; }
.agp-ep { font-size: 12.5px; color: var(--faint); align-self: center; }
.agp-rcpt { display: grid; gap: 8px; padding: 12px 14px; margin-top: 6px; border: 1px solid var(--cl-line-hi); border-radius: 12px; background: var(--cl-glass-2); min-width: 240px; }
.agp-rcpt p { margin: 0; } .agp-rcpt .fine.bad { color: var(--bad); } .agp-rcpt .fine .ic { color: var(--accent); }
.agp-dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 12px; margin: 0; font-size: 12.5px; }
.agp-dl dt { color: var(--faint); } .agp-dl dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.agp-sig { display: block; }
@media (max-width: 760px) { .agp-f { border-left: 0; border-top: 1px solid var(--cl-line); } .agp-f:first-child { border-top: 0; } }

/* --- Invoices: the search and filters on one line where there is room ------------------------------------------------- */
@media (min-width: 900px) {
  .ilist-tools { flex-wrap: nowrap; }
  .ilist-tools > select.field { flex: 0 1 190px; width: auto; min-width: 0; }
  .ilist-tools > .ilist-d { flex: 0 0 auto; } .ilist-tools > .btn { flex: none; }
}

/* --- 13 Dec 2026, the enterprise pass (Max: "the colours feel monotone"; Purser's family, never a rainbow) ----------
   A wider blue spectrum on the navy: electric #5996f9, sky #7cc4ff, periwinkle #8b9dff, ice #a8c6ff, and white. Each
   menu group has its own tint for its icons and its page's focal figure (Money electric, Agents periwinkle, Rails sky,
   Security ice); a status says itself in a tone: done or active electric, waiting periwinkle with a dashed ring (not
   yet), off slate, refused rose. Charts use two or three of the tones. The partners' own marks keep theirs. */
.signed-in { --tint: #5996f9; --tint-2: #7cc4ff;
  --ok: #6ea0ff; --ok-soft: color-mix(in srgb, #5996f9 16%, transparent);
  --warn: #8b9dff; --warn-soft: color-mix(in srgb, #8b9dff 12%, transparent);
  --sky: #7cc4ff; --c0: #5996f9; --c1: #7cc4ff; --c2: #8b9dff; --c3: #a8c6ff; --c4: #64748b;
  --g0: #5996f9; --g1: #7cc4ff; --g2: #8b9dff; --g3: #a8c6ff; --g4: #6ea0ff; --g5: #64748b; }
:root[data-theme="light"] .signed-in { --warn: #4a5fc0; --warn-soft: #eceffd; --ok: #1f5fb8; }
body.signed-in:has(#tabs a[aria-current]:is([data-tab=agents], [data-tab=passports], [data-tab=tokenisation])) { --tint: #8b9dff; --tint-2: #a8c6ff; }
body.signed-in:has(#tabs a[aria-current]:is([data-tab=airwallex], [data-tab=claude], [data-tab=connections])) { --tint: #7cc4ff; --tint-2: #a8c6ff; }
body.signed-in:has(#tabs a[aria-current]:is([data-tab=security], [data-tab=register], [data-tab=pq], [data-tab=settings], [data-tab=shadow])) { --tint: #a8c6ff; --tint-2: #8b9dff; }
.signed-in #tabs a:is([data-tab=invoices], [data-tab=suppliers], [data-tab=receivables], [data-tab=cash], [data-tab=transactions], [data-tab=books]) .ic { color: #5996f9 !important; }
.signed-in #tabs a:is([data-tab=agents], [data-tab=passports], [data-tab=tokenisation]) .ic, .signed-in #btabs a[data-group=agents] svg { color: #8b9dff !important; }
.signed-in #tabs a:is([data-tab=airwallex], [data-tab=claude], [data-tab=connections]) .ic, .signed-in #btabs a[data-group=rails] svg { color: #7cc4ff !important; }
.signed-in #tabs a:is([data-tab=security], [data-tab=register], [data-tab=pq], [data-tab=settings]) .ic, .signed-in #btabs a[data-group=security] svg { color: #a8c6ff !important; }
.signed-in #btabs a[data-group=money] svg { color: #5996f9 !important; }
.signed-in #view .pill.warn, .signed-in #view .obadge.wait { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--warn) 45%, transparent); border: 1px dashed color-mix(in srgb, var(--warn) 60%, transparent); }
.signed-in #view .rg-chip.ok i { background: #5996f9; box-shadow: 0 0 0 3px color-mix(in srgb, #5996f9 25%, transparent), 0 0 8px #5996f9; }
.signed-in #view .rg-chip.off i, .signed-in #view .rg-chip.none i { background: #64748b; box-shadow: none; }
.signed-in #view .tile { --kc: var(--tint); } .signed-in #view .tile.alert { --kc: var(--bad); }
.signed-in .r2 { stroke: #8b9dff; } .signed-in .rlegend li i.r2, .signed-in .chtip .sw.r2, .signed-in .feed .f-wait .fd { background: #8b9dff; }
/* Transactions: the rail as one calm line (its mark, its name, the proof id under it), not a wrapped coloured chip. */
.signed-in .trow .rail .rc { display: inline-flex; align-items: center; gap: 6px; padding: 0; background: none; box-shadow: none; color: var(--text); font-weight: 450; white-space: nowrap; line-height: 1.4; }
.signed-in .trow .rail .rc::before { margin: 0; }
/* Ids and hashes in one mono line; dates and amounts never break. */
.signed-in #view :is(code.vx-hash, code.idc, .mono) { white-space: nowrap; }
.signed-in #view .table td.num, .signed-in #view .vx table td.num { white-space: nowrap; }
.signed-in .trow .rail .rc { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.signed-in .trow .rail .rc::before { display: inline-block; margin-right: 6px; }
/* --- Money's own two colours (13 Dec 2026, Max: "green when positive, in the black; red when negative, in debt"): only
   for gain and loss in money figures and charts (inflow, a rise, a surplus; overdue, a shortfall, a loss). Everything
   else stays in the blue family. test/console-clean.test.ts holds green to these selectors. MONEY-TONES-START */
.signed-in { --gain: #34d399; --gain-soft: color-mix(in srgb, var(--gain) 14%, transparent); }
.signed-in #view .trow .amt.in { color: color-mix(in srgb, var(--gain) 82%, var(--text)); }
.signed-in #view .ovk-s.pos, .signed-in #view .kpi.pos b { color: color-mix(in srgb, var(--gain) 85%, var(--text)) !important; }
.signed-in #view .ovk-s.neg, .signed-in #view .kpi.neg b { color: color-mix(in srgb, var(--bad) 85%, var(--text)) !important; }
.signed-in svg.chart.mlfc .b.low, .signed-in .klegend i.low, .signed-in .chtip .sw.low { fill: color-mix(in srgb, var(--bad) 70%, transparent); background: color-mix(in srgb, var(--bad) 70%, transparent); }
.signed-in .ml-aged .seg span.s1, .signed-in .ml-aged .legend i.s1, .signed-in .ml-agec .chtip .sw.s1 { background: color-mix(in srgb, var(--bad) 55%, transparent); }
.signed-in .ml-aged .seg span.s2, .signed-in .ml-aged .legend i.s2, .signed-in .ml-agec .chtip .sw.s2 { background: var(--bad); }
/* MONEY-TONES-END */
/* --- Built, not live (13 Dec 2026, Max: orange for "built, not live": simulated, sandbox only, not run here, staged,
   off by default). Calm, one tone, only on those states; test/console-clean.test.ts holds it to these selectors.
   BUILT-NOT-LIVE-START */
.signed-in { --built: #f5a524; --built-soft: color-mix(in srgb, var(--built) 12%, transparent); }
.signed-in #view .rg-chip.off { color: color-mix(in srgb, var(--built) 80%, var(--text)); }
.signed-in #view .rg-chip.off i { background: var(--built); box-shadow: 0 0 0 3px var(--built-soft); }
.signed-in .dk-st .dk-hon, .signed-in #view .dk-hon { color: color-mix(in srgb, var(--built) 80%, var(--text)); }
.signed-in .co .aw.demo i, .signed-in .co .aw.created i, .signed-in .co .aw.pending i, .signed-in .demo-ribbon .dr > .ic, .signed-in .sandboxbar .ic { color: var(--built); background: var(--built); }
.signed-in .demo-ribbon .dr > .ic { background: none; }
body.signed-in:has(#tabs a[aria-current][data-tab=shadow]), body.signed-in:has(#tabs a[aria-current][data-tab=sandbox]) { --tint: var(--built); --tint-2: color-mix(in srgb, var(--built) 60%, #ffffff); }
/* BUILT-NOT-LIVE-END */

/* Colour and life inside Purser's palette (13 Dec 2026, Max: "very colourless … it needs to be enterprise grade"): the
   page's focal figure, its first, is lit: an electric-blue edge, a soft glow under it and its figure in the blues'
   gradient. Everything else stays calm glass, so the eye lands once. */
.signed-in #view :is(.tiles > .tile:first-child, .vx-figs > .vx-fig:first-child, .rg-figs > .rg-fig:first-child) { position: relative; }
.signed-in #view :is(.tiles > .tile:first-child, .ov-k > a.ovk:first-child) {
  border-color: color-mix(in srgb, var(--tint) 60%, transparent) !important;
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--tint) 20%, transparent), 0 24px 60px -26px color-mix(in srgb, var(--tint) 80%, transparent), inset 0 1px 0 color-mix(in srgb, var(--tint-2) 40%, transparent) !important;
  background: radial-gradient(120% 90% at 0% 0%, color-mix(in srgb, var(--tint) 26%, transparent), transparent 60%), radial-gradient(80% 80% at 100% 100%, color-mix(in srgb, var(--tint-2) 10%, transparent), transparent 70%), var(--cl-glass) !important; }
.signed-in #view :is(.tiles > .tile:first-child .v, .ov-k > a.ovk:first-child .ovk-v, .vx-figs > .vx-fig:first-child .vx-v, .rg-figs > .rg-fig:first-child .rg-fv) {
  background: linear-gradient(90deg, var(--tint-2), var(--tint)); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; }
.signed-in #view :is(.vx-figs > .vx-fig:first-child, .rg-figs > .rg-fig:first-child)::before { content: ""; position: absolute; left: 0; right: 0; top: -1px; height: 2px; background: linear-gradient(90deg, var(--tint), var(--tint-2), transparent); border-radius: 2px; box-shadow: 0 0 12px var(--tint); }
/* The tiles' icons as small electric squares; meters and bars in the blues' gradient. */
.signed-in #view .tile .l .ic { color: var(--tint-2); background: color-mix(in srgb, var(--tint) 22%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tint) 40%, transparent); }
.signed-in #view .btn.primary { box-shadow: 0 12px 30px -14px #5996f9, inset 0 1px 0 rgba(255, 255, 255, .25); }
/* Empty states: one calm box, an icon, a line; never an error colour for "nothing here yet". */
.signed-in #view .empty.state.info { border: 1px dashed var(--cl-line-hi); background: transparent; border-radius: 12px; }

/* --- Motion: a page fades in, cards rise in turn; nothing moves under reduced motion -------------------------------- */
@media (prefers-reduced-motion: no-preference) {
  #view.cl-in { animation: clIn .38s var(--cl-ease) both; }
  @keyframes clIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
  .ov-row > .rise:nth-child(2) { transition-delay: .06s; } .ov-row > .rise:nth-child(3) { transition-delay: .12s; } .ov-row > .rise:nth-child(4) { transition-delay: .18s; }
  .signed-in #view :is(a.card, a.ovk):hover { transform: translateY(-1px); }
}
@media (prefers-reduced-motion: reduce) { #view.cl-in { animation: none; } .signed-in #view :is(.card, .dcard, .vx-card) { transition: none; } }
.cl-vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`;

/** The motion: a page fades in when it is drawn, and a figure counts up the first time it is shown. */
export const CLEAN_JS = String.raw`
// --- The console, cleaner (cloud/src/consoleClean.ts): a page fades in, a figure counts up once -----------------------
const CL_CALM=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
// A page fades in when the view's first child changes (a new page drawn), never on its own updates.
{const v=document.getElementById('view');let first=null;
  if(v)new MutationObserver(()=>{const f=v.firstElementChild;if(!f||f===first)return;first=f;if(CL_CALM())return;v.classList.remove('cl-in');void v.offsetWidth;v.classList.add('cl-in')}).observe(v,{childList:true})}
// A figure counts up the first time its words are shown on this page load (an amount with its currency, or a count of 10
// or more), in the page's own number format; a screen reader reads the final figure, once. Under reduced motion it is
// shown as it is.
const CL_SEEN=new Set();
function clParse(s){const m=/^(\D*?)(\d[\d.,\u00a0]*\d|\d)(\D*)$/.exec(s);if(!m)return null;
  const raw=m[2];const dm=/[.,](\d{1,2})$/.exec(raw);const dec=dm&&!(raw.length>4&&/^\d{1,3}([.,]\d{3})+$/.test(raw))?dm[1].length:0;
  const digits=raw.replace(/\D/g,'');const v=Number(digits);if(!Number.isFinite(v))return null;return {pre:m[1],post:m[3],v,dec}}
function clCount(node){const fin=node.textContent||'';if(CL_SEEN.has(fin))return;CL_SEEN.add(fin);if(CL_CALM())return;
  const p=clParse(fin.trim());if(!p||(p.dec===0&&p.v<10))return;
  const fmt=new Intl.NumberFormat(NL?'nl-NL':'en-GB',{minimumFractionDigits:p.dec,maximumFractionDigits:p.dec});
  const vh=el('span','cl-vh',fin);node.setAttribute('aria-hidden','true');node.after(vh);
  const t0=performance.now(),D=720;
  const step=(now)=>{const k=Math.min(1,(now-t0)/D),e=1-Math.pow(1-k,3);
    if(k>=1||!node.isConnected){node.textContent=fin;node.removeAttribute('aria-hidden');vh.remove();return}
    node.textContent=p.pre+fmt.format(Math.round(p.v*e)/Math.pow(10,p.dec))+p.post;requestAnimationFrame(step)};
  requestAnimationFrame(step)}
// Watched as the view is drawn: each figure counts when it first comes into sight.
{const v=document.getElementById('view');
  const io='IntersectionObserver' in window?new IntersectionObserver((es)=>{for(const e of es)if(e.isIntersecting){io.unobserve(e.target);clCount(e.target)}},{threshold:.4}):null;
  const scan=()=>{if(!io)return;for(const n of v.querySelectorAll('.ovk-v:not([data-cl]),.vx-v:not([data-cl])')){n.dataset.cl='1';io.observe(n)}};
  if(v)new MutationObserver(scan).observe(v,{childList:true,subtree:true})}
`;
