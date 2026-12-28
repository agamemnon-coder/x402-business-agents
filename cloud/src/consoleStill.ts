// A page with nothing in it yet, and a list of rows, for every page of Purser Cloud's console (24 Dec 2026). One drawing,
// one sentence, one button: never a row of zeros, an empty table or a box in a box. The drawing is one thread that comes in
// from the left, makes the thing the page is about, and goes on (the same yarn as a payment's steps). Its lines are the
// page's ink, one solid part is the teal; it says nothing a screen reader needs, so it is hidden from one.
//
// Also the small seal: the drawing of a payment's own signature (src/ui/seal.ts, one formula), a few of its lines at 44 px,
// from the hash of the terms that were signed. No hash, no drawing.
//
// The script goes into the console at __UI__ after ./consoleShadow.ts and before the pages that use it; it needs el, pcEl
// and the seal. Nothing here sets a style attribute (strict CSP).

/** Each drawing's lines on 240 by 120: [ink, solid part]. The thread enters at 0,84 and leaves at 240,84. */
export const STILLS = {
  passport: ["M0 84H78M162 84h78M78 24h72a12 12 0 0 1 12 12v56a12 12 0 0 1-12 12H90a12 12 0 0 1-12-12zM92 24v80M112 86h34M112 93h22", "M129 38a16 19 0 1 0 .1 0zM122 66c1-10 5-17 14-21-1 9-5 16-14 21"],
  coin: ["M0 84h70c10 0 14-6 14-20a36 36 0 1 1 36 36M156 64c0 14 4 20 14 20h70M128 51a15 15 0 1 0 0 26M100 60h20M100 68h20", ""],
  incoming: ["M0 84h62V74h30l10 14h36l10-14h30v10h62M62 74l14-34h20M178 74l-14-34h-20", "M120 14v44M106 45l14 14 14-14"],
  seal: ["M0 84h74c8 0 8-8 9-14a37 37 0 1 1 74 0c1 6 1 14 9 14h74M95 64a25 25 0 1 1 50 0 25 25 0 1 1-50 0", "M108 64l8 8 16-17"],
  key: ["M0 84h60c14 0 14-22 30-22M116 62h64M168 62v14M180 62v10M180 62c20 0 16 22 34 22h26", "M103 44a18 18 0 1 0 .1 0zM103 56a6 6 0 1 0 .1 0"],
  book: ["M0 84h54V32c26-6 48-2 66 10 18-12 40-16 66-10v52h54M54 84c26-6 48-2 66 10 18-12 40-16 66-10M120 42v52", "M134 58c12-6 24-8 38-7M134 72c12-6 24-8 38-7"],
  people: ["M0 84h58c0-18 12-28 30-28s30 10 30 28h22c0-14 8-22 21-22s21 8 21 22h58M88 20a15 15 0 1 0 .1 0", "M161 34a11 11 0 1 0 .1 0"],
  broken: ["M0 84h70c14 0 14-30 30-34M240 84h-70c-14 0-14-30-30-34", "M100 50l6-12M140 50l-6-12M120 34V20"],
} as const;

export const STILL_JS = String.raw`
${/* --- A page with nothing in it yet, and the small seal (cloud/src/consoleStill.ts) ------------------------------------ */""}
const STILLS=` + JSON.stringify(STILLS) + String.raw`;
function stillArt(kind){const [a,b]=STILLS[kind]||STILLS.coin;return pcEl('svg',{class:'still-a',viewBox:'0 0 240 120','aria-hidden':'true',focusable:'false'},[pcEl('path',{class:'i',d:a}),b?pcEl('path',{class:'t',d:b}):null].filter(Boolean))}
${/* One drawing, one sentence, one button. bad: something failed, said by its words and the broken thread, never by colour alone. */""}
function still(kind,say,more,actions){return el('div','still empty',[stillArt(kind),el('h2','',say),more?el('p','',srvMark(more)):null,actions&&actions.length?el('div','st-a',actions):null])}
${/* The seal of the terms that were signed, small: a few lines of its own rings. */""}
function sealMini(sha){const h=PurserSeal.bytes(sha);if(!h)return el('span','seal-m none');
  const s=pcEl('svg',{class:'seal-m',viewBox:'-1.1 -1.1 2.2 2.2','aria-hidden':'true',focusable:'false'});
  for(const g of PurserSeal.rings(h,'a')){let d='';for(let i=0;i<g.lines;i+=g.lines>30?6:7){for(let k=0;k<=96;k++){const t=k/96*Math.PI*2,r=PurserSeal.radius(g,i,t);d+=(k?'L':'M')+(r*Math.cos(t)).toFixed(2)+' '+(r*Math.sin(t)).toFixed(2)}d+='Z'}s.append(pcEl('path',{d}))}
  return s}
`;

/** After the look (./consoleLook.ts), like the seal's own style: nothing here is flattened. */
export const STILL_CSS = `
.still { display: grid; justify-items: center; text-align: center; gap: 0; padding: 48px 20px 64px; border: 0; background: none; }
.still-a { width: min(300px, 80%); height: auto; margin: 0 0 22px; } .still-a path { fill: none; stroke: var(--text); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; } .still-a path.t { stroke: var(--accent); stroke-width: 2.6; }
.signed-in #view .still.empty > h2 { margin: 0; color: var(--text); font-size: 24px; line-height: 1.25; max-width: 24ch; text-wrap: balance; } .still p { margin: 10px 0 0; max-width: 46ch; font-size: 17px; line-height: 1.5; color: var(--muted); text-wrap: pretty; }
.still .st-a { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; margin-top: 22px; }
.seal-m { width: 44px; height: 44px; flex: none; display: block; } .seal-m path { fill: none; stroke: var(--accent); stroke-width: .022; } .seal-m.none { border-radius: 50%; border: 1px dashed var(--border); box-sizing: border-box; }
${/* A list on the ground: what it is, then one word, then the figure; the rest folds out of the row. */ ""}
.rows { list-style: none; margin: 0 0 28px; padding: 0; border-top: 1px solid var(--border); }
.rows > li { border-bottom: 1px solid var(--border); }
.signed-in #view .rows details > summary { display: grid; grid-template-columns: 44px minmax(0, 1fr) auto 20px; gap: 4px 16px; align-items: center; padding: 12px 0; cursor: pointer; list-style: none; min-height: 44px; } .rows summary::-webkit-details-marker { display: none; }
.rows summary > .ic:last-child svg { width: 18px; height: 18px; color: var(--muted); transition: transform .18s; } .rows details[open] summary > .ic:last-child svg { transform: rotate(180deg); }
.rows summary:hover b { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 3px; }
.rows .rw { display: grid; gap: 2px; min-width: 0; } .rows .rw b { font-size: 17px; font-weight: 600; overflow-wrap: anywhere; hyphens: auto; } .rows .rw span { font-size: 15px; color: var(--muted); overflow-wrap: anywhere; }
.rows .re { display: grid; gap: 2px; justify-items: end; text-align: right; font-size: 15px; } .rows .re b { font-size: 17px; font-weight: 600; font-variant-numeric: normal; white-space: nowrap; }
.rows .ok { color: var(--ok); } .rows .bad { color: var(--bad); } .rows .quiet { color: var(--muted); }
.rows dl { display: grid; grid-template-columns: minmax(120px, max-content) minmax(0, 1fr); gap: 8px 20px; margin: 0; padding: 4px 0 20px 60px; font-size: 15px; } .rows dt { color: var(--muted); } .rows dd { margin: 0; overflow-wrap: anywhere; } .rows dd code { font-size: 14px; background: none; border: 0; padding: 0; }
.pq-two { width: 44px; height: 28px; display: block; flex: none; } .pq-two circle { fill: none; stroke-width: 2.6; stroke: var(--text); } .pq-two .b { stroke: var(--accent); } .pq-two .part { stroke-dasharray: 4 4; } .pq-two .no { stroke: var(--border); stroke-width: 1.6; stroke-dasharray: 2 4; }
.pq-key { display: flex; flex-wrap: wrap; gap: 10px 32px; margin: 0 0 20px; font-size: 15px; color: var(--muted); } .pq-key > span { display: inline-flex; align-items: center; gap: 10px; }
.signed-in #view .flat { background: none; border: 0; border-top: 1px solid var(--border); border-radius: 0; padding: 22px 0 8px; margin: 28px 0 0; box-shadow: none; min-width: 0; } .signed-in #view .flat > h2, .signed-in #view .flat > .dh h2 { font-size: 24px; margin: 0 0 6px; } .signed-in #view .flat > .rows { border-top: 0; margin-bottom: 0; }
.signed-in #view .flat :is(.tl-cmp, .tl-nc ul, .tl-tkd, .tl-tk code) { font-size: 15px; } .signed-in #view .flat :is(.tl-ck, .tl-ch b, .tl-nc h3) { font-size: 15px; }
.signed-in #view .flat .tl-tks { grid-template-columns: minmax(0, 1fr); gap: 0; } .signed-in #view .flat .tl-tk { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) minmax(0, 1fr); gap: 4px 24px; align-items: start; padding: 14px 0; background: none; border: 0; border-bottom: 1px solid var(--border); border-radius: 0; color: var(--text); } .flat .tl-tk code { grid-column: 1; grid-row: 2; background: none; border: 0; padding: 0; color: var(--muted); } .signed-in #view .flat .tl-tkk { font-size: 17px; font-weight: 600; letter-spacing: 0; text-transform: none; opacity: 1; } .signed-in #view .flat .tl-tk .tl-tkd { grid-row: span 2; color: var(--text); } .flat .tl-tk > :last-child { grid-row: span 2; font-size: 15px; justify-self: end; justify-content: flex-end; text-align: right; }
@media (max-width: 760px) { .signed-in #view .flat .tl-tk { grid-template-columns: minmax(0, 1fr); } .flat .tl-tk > * { grid-column: 1 !important; grid-row: auto !important; } .flat .tl-tk > :last-child { justify-self: start; justify-content: flex-start; text-align: left; } }
.rows-h { margin: 28px 0 10px !important; }
[hidden].tiles, .form-row[hidden] { display: none !important; } .signed-in #view .card.list.bare { background: none !important; border: 0 !important; }
${/* Figures on the ground: a name, the figure, one line; no box round each. */ ""}
.signed-in #view .tiles.ml-tiles, .signed-in #view .tiles.figs { display: flex; flex-wrap: wrap; gap: 20px 48px; margin: 4px 0 32px; }
.signed-in #view :is(.tiles.ml-tiles, .tiles.figs) > .tile { background: none !important; border: 0 !important; border-radius: 0 !important; padding: 0 !important; margin: 0; min-width: 0; max-width: 300px; flex: 0 1 auto; } .signed-in #view :is(.tiles.ml-tiles, .tiles.figs) .tile .l { font-size: 15px; color: var(--muted); } .signed-in #view :is(.tiles.ml-tiles, .tiles.figs) .tile .l .ic { display: none; } .signed-in #view :is(.tiles.ml-tiles, .tiles.figs) .tile .v { font-size: 30px; line-height: 1.2; } .signed-in #view :is(.tiles.ml-tiles, .tiles.figs) .tile .x { font-size: 15px; }
${/* The company's own four figures, whole at any width (never cut off with dots). */ ""}
.signed-in #view .kpis.co-figs { display: flex; flex-wrap: wrap; gap: 20px 48px; margin: 4px 0 8px; } .signed-in #view .co-figs > .kpi { padding: 0; background: none; border: 0; box-shadow: none; text-decoration: none; color: var(--text); max-width: 260px; gap: 4px; } .signed-in #view .co-figs .kpi b { font-size: 30px; line-height: 1.2; overflow: visible; } .signed-in #view .co-figs :is(.kl, .ks) { font-size: 15px; font-weight: 400; color: var(--muted); } .co-figs .kpi:hover .kl { text-decoration: underline; text-underline-offset: 3px; }
${/* Books and Your pilot: the parts stand on the ground, a line between them; a balance per currency has no box of its own. */ ""}
.signed-in #view :is(.bcharts, .pp-grid) .dcard, html body .signed-in #view#view > :is(.pp-saved, .pp-checks, .pp-where, .pp-flowcard) { background: none !important; border: 0 !important; border-top: 1px solid var(--border) !important; border-radius: 0 !important; box-shadow: none !important; padding: 20px 0 12px !important; }
.signed-in #view :is(.bcharts .dgrid, .pp-grid, .split2.books2) { gap: 28px 48px; } .signed-in #view .split2.books2 > .flat { margin-top: 0; } .signed-in #view .bsc { border: 0; padding: 0; gap: 8px; font-size: 15px; } .signed-in #view .bsheet { gap: 20px 40px; margin-top: 16px; } .signed-in #view .chnone { font-size: 17px; margin: 0 0 28px; }
.cb-add { margin-top: 16px; } .signed-in #view .cb-add > summary { width: fit-content; font-weight: 600; font-size: 15px; cursor: pointer; min-height: 44px; padding: 0 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); box-sizing: border-box; } .cb-add[open] > summary { margin-bottom: 14px; } .signed-in #view .flat p.sub { font-size: 15px; max-width: 66ch; }
${/* Payments: what it was for is read whole, on a second line if it must; an icon beside words never shrinks. */ ""}
.signed-in #view .trow > .what .wt .sub { display: block; white-space: normal; overflow: visible; text-wrap: balance; } .signed-in #view .trow .pill::before, .signed-in #view .trow .pill > .ic { flex: none; }
${/* Settings: a part's name is a heading a person can read from a phone, not a grey label. */ ""}
:root .signed-in #view h2.set-og { margin: 0 0 10px; font-size: 18px; font-weight: 600; letter-spacing: 0; text-transform: none; color: var(--text); }
${/* A row of Settings is a place to go, not a word in a sentence: ink, no line under it. */ ""}
:root .signed-in #view li > a.set-or, :root .signed-in #view .set-wrap a.set-back { color: var(--text); text-decoration: none; }
:root .signed-in #view .set-sec:is(:focus, :focus-visible) { outline: none !important; }
@media (max-width: 640px) { :root .signed-in #view .set-or { grid-template-columns: 22px minmax(0, 1fr) 16px; } :root .signed-in #view .set-or > .set-on { grid-column: 2; grid-row: 2; text-align: left; max-width: none; color: var(--text); } :root .signed-in #view .set-or > .set-on:empty { display: none; } :root .signed-in #view .set-or > .ic:last-child { grid-column: 3; grid-row: 1; } }
${/* People: a person on one line, what can be done with them on the next; nothing cut off. */ ""}
@media (min-width: 641px) {
  :root .signed-in #view table.ppl, :root .signed-in #view table.ppl tbody { display: block; } :root .signed-in #view table.ppl thead { display: block; } :root .signed-in #view table.ppl th { display: block; padding: 0; border: 0; } :root .signed-in #view table.ppl th:last-child { display: none; } :root .signed-in #view table.ppl thead tr { padding: 4px 0 8px; }
  :root .signed-in #view table.ppl tr { display: grid; grid-template-columns: minmax(0, 1fr) 150px 176px 84px; gap: 12px 20px; align-items: center; padding: 16px 0; border-bottom: 1px solid var(--border); }
  :root .signed-in #view table.ppl td { display: block; padding: 0; border: 0; } :root .signed-in #view table.ppl td.pn { display: flex; align-items: center; gap: 10px; } :root .signed-in #view table.ppl select { width: 100%; }
  :root .signed-in #view table.ppl td.acts { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 8px; } :root .signed-in #view table.ppl td.acts:empty { display: none; } :root .signed-in #view table.ppl td.acts .btn { margin: 0; }
}
${/* One part of Settings open: the part is the title; the page's own name stays for a screen reader. */ ""}
:root .signed-in #view:has(.set-wrap[data-mode="one"]) > .head .lede { display: none; } :root .signed-in #view:has(.set-wrap[data-mode="one"]) > .head { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); }
:root .signed-in #view .set-wrap[data-mode="one"] .set-sec > h2.set-sh { margin: 4px 0 6px; font-size: 28px; line-height: 1.2; }
:root .signed-in #view .set-sec > h2.set-sh { margin: 12px 0 0; font-size: 18px; font-weight: 600 !important; letter-spacing: 0; text-transform: none; color: var(--text); }
.signed-in #view .tl-grid { gap: 0 48px; }
${/* Cash: each currency's balance is its own choice; the one that is open is underlined. */ ""}
.signed-in #view .ml-seg.ml-cur { display: flex; flex-wrap: wrap; gap: 12px 40px; padding: 0; margin: 8px 0 32px; background: none; border: 0; }
.signed-in #view .ml-cur button { display: grid; justify-items: start; gap: 4px; padding: 0 0 12px; border: 0; border-bottom: 3px solid var(--border); border-radius: 0; background: none; color: var(--text); font: inherit; text-align: left; min-width: 180px; box-shadow: none; } .signed-in #view .ml-cur button[aria-pressed="true"] { border-bottom-color: var(--text); } .signed-in #view .ml-cur button:hover { border-bottom-color: var(--muted); } .signed-in #view .ml-cur button[aria-pressed="true"]:hover { border-bottom-color: var(--text); }
.ml-cur .l, .ml-cur .x { font-size: 15px; font-weight: 400; color: var(--muted); } .ml-cur b { font-size: 30px; line-height: 1.2; font-weight: 600; } .ml-cur .x.low { color: var(--accent); font-weight: 600; }
.ml-fc { margin: 0 0 24px; position: relative; } .ml-says { font-size: 17px; line-height: 1.5; max-width: 62ch; margin: 14px 0 6px; } .ml-none .ctable { margin-top: 26px; text-align: left; max-width: 520px; } .ml-none .ctable summary { justify-content: center; }
.signed-in #view .ml-tags { margin: 0 0 22px; } .ml-fx { margin: 0 0 26px; }
${/* Words a person has to read are ink, not grey: the line under a title, under a row, in a card. */ ""}
.signed-in #view :is(.lede, .sub, .fine, .vx-l, .vx-s, .vx-fine, .rec-sub, .set-rd, .set-os, .set-on, .cx-short, .cx-gn, .rw span, .tl-d, .tl-label, .tfl) { color: var(--text); font-size: max(14px, .9em); } .signed-in #view .rows .rw span { color: var(--text); }
${/* A part's first card holds the focus for a screen reader; it is alone under its name, so no ring round it. */ ""}
:root .signed-in #view .set-sec > .card:is(:focus, :focus-visible):not(.flash) { outline: none !important; box-shadow: none; }
${/* Settings, Records: what is said beside a setting is a sentence, not a box; only a warning or a refusal keeps one. */ ""}
.signed-in #view :is(.set-sec, .rec-body) :is(.note, .note-info):not(.bad, .warn, .ok) { background: none; border: 0; padding: 0; }
${/* A door: one line to open, a hairline round it. */ ""}
.signed-in #view :is(.rec-fold, .tl-door) { border-top: 1px solid var(--border); } .signed-in #view :is(.rec-fold, .tl-door):last-child { border-bottom: 1px solid var(--border); }
.signed-in #view :is(.rec-fold, .tl-door) > summary { display: grid; grid-template-columns: minmax(0, 1fr) 18px; gap: 16px; align-items: center; min-height: 64px; cursor: pointer; list-style: none; } :is(.rec-fold, .tl-door) > summary::-webkit-details-marker { display: none; }
:root .signed-in #view :not(.rec-fold) + .rec-fold { margin-top: 32px; } :root .signed-in #view .rec-fold + :not(.rec-fold) { margin-top: 32px; } .signed-in #view .rows.ml-ar summary { grid-template-columns: minmax(0, 1fr) auto 18px; }
.signed-in #view .rec-fold > summary .rec-h { margin: 0; } :is(.rec-fold, .tl-door)[open] > summary > .ic svg { transform: rotate(180deg); } .signed-in #view :is(.rec-fold, .tl-door)[open] { padding-bottom: 24px; }
.signed-in #view .tl-door > summary b { font-size: 17px; font-weight: 600; display: block; } .signed-in #view .tl-doors { margin-top: 40px; }
${/* Connections: the groups are doors on the ground, each showing the logos behind it. */ ""}
:root .signed-in #view .connections .cx-door { margin: 0; border: 0; border-top: 1px solid var(--border); border-radius: 0; background: none; padding: 0; } :root .signed-in #view .connections .cx-add > :last-child { border-bottom: 1px solid var(--border); }
:root .signed-in #view .connections .cx-door > summary { flex-wrap: nowrap; align-items: center; min-height: 72px; padding: 0; } :root .signed-in #view .connections .cx-door[open] { padding: 0 0 24px; } :root .signed-in #view .connections .cx-door > summary .cx-gh { margin: 0; font-size: 18px; }
.signed-in #view .cx-peek { display: flex; gap: 8px; margin-left: auto; align-items: center; } .signed-in #view .cx-peek img { width: 30px; height: 30px; padding: 4px; border-radius: 8px; background: #fff; object-fit: contain; } .signed-in #view .cx-peek img.k-airwallex { width: auto; height: 30px; padding: 8px; } :root .signed-in #view .connections .cx-door > summary::after { margin-left: 4px; width: 16px; text-align: center; }
${/* Tokenisation: the card, the sentence, four steps. */ ""}
.signed-in #view .tl-hero { background: none; border: 0; padding: 0; } .signed-in #view .tl-why { display: block; background: none; padding: 0; margin: 0 0 28px; font-size: 22px; line-height: 1.35; font-weight: 600; max-width: 24ch; }
.signed-in #view .tl-stop b { font-size: 15px; } .signed-in #view .tl-steps { display: grid; grid-template-columns: minmax(120px, max-content) minmax(0, 1fr); gap: 10px 24px; margin: 0; } .signed-in #view .tl-steps dd { margin: 0; display: flex; flex-wrap: wrap; gap: 2px 12px; } .signed-in #view .tl-steps dt { font-weight: 600; } .signed-in #view .tl-steps :is(code, time) { font-size: 14px; }
@media (max-width: 640px) { .signed-in #view .rows.tx summary { grid-template-columns: minmax(0, 1fr) auto 18px; } .signed-in #view .rows.tx summary > .av2 { display: none; } .signed-in #view .rows.tx .re { max-width: 128px; } .signed-in #view .rows.tx .look { text-align: right; } .signed-in #view .rows.tx .look .ic { display: none; } }
${/* Payments: one line per payment; what needs a look says so, the rest is quiet. */ ""}
.signed-in #view .tx-all { font-size: 17px; margin: 0 0 20px; } .signed-in #view .rows.tx > li.tc-on { background: var(--sunken); }
.signed-in #view .rows .look { display: inline-flex; gap: 6px; align-items: center; font-weight: 600; color: var(--text); } .signed-in #view .rows .look .ic { display: inline-flex; } .signed-in #view .rows .look svg { width: 16px; height: 16px; }
.signed-in #view .rows.tx b.not { text-decoration: line-through; text-decoration-thickness: 1px; }
.signed-in #view .tx-filter { margin: 0 0 18px; } .signed-in #view .tx-filter > summary { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; cursor: pointer; font-weight: 600; font-size: 15px; list-style: none; } .tx-filter > summary::-webkit-details-marker { display: none; } .signed-in #view .tx-filter > .form-row { margin-top: 8px; }
@media (max-width: 640px) { .signed-in #view .ml-seg.ml-cur { display: grid; gap: 14px; } .signed-in #view .ml-cur button { min-width: 0; } .signed-in #view .rows details > summary { gap: 4px 12px; } .rows dl { padding-left: 0; grid-template-columns: minmax(0, 1fr); gap: 2px; } .rows dd { margin-bottom: 8px; } .still { padding: 28px 0 44px; } .signed-in #view .still.empty > h2 { font-size: 21px; } }
@media (prefers-reduced-motion: reduce) { .rows summary > .ic svg { transition: none; } }
`;
