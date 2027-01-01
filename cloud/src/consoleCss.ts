// The console's own styles, apart from each view's (those stand beside their scripts). ./console.ts joins them all in one
// sheet, in the order that decides which rule wins: EXTRA_CSS early, CLOUD_CSS and ONBOARD_CSS later.

/** What the pages of ./console.ts and its parts need beside the shared kit (src/ui/payablesKit.ts). */
export const EXTRA_CSS = `
${/* Search, sort and filters on Invoices (12 Dec 2026): the same calm. */""}
.ilist-tools { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px; margin: 0 0 10px; }
.ilist-tools input[type=search] { flex: 1 1 220px; min-width: 0; }
.ilist-tools .field { font-weight: 400; } .ilist-d { display: grid; gap: 2px; } .ilist-d .sub { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; }
.ilist-tot { margin: 0 0 12px; } .ilist-tot p { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 16px; margin: 4px 0; }
.ilist-tot b.num { font-weight: 300; font-size: 17px; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
.ilist-cv { color: var(--muted); font-weight: 300; padding-left: 10px; border-left: 1px solid var(--border); }
${/* Pay selected on Invoices (12 Dec 2026): calm, as the pilot page: hairlines, light weights, no coloured fills. */""}
.card.list.selectable > .selrow { display: grid; grid-template-columns: 36px minmax(0, 1fr); align-items: center; border-top: 1px solid var(--border); }
.card.list.selectable > .selrow:first-child { border-top: 0; }
.card.list.selectable > .selrow > .row { border-top: 0; }
.card.list.selectable > .selrow.th { position: sticky; top: var(--top, 0); z-index: 3; background: color-mix(in srgb, var(--sunken) 70%, var(--surface)); }
.selcb { display: flex; justify-content: center; } 
.selbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 0 0 12px; padding: 10px 14px; border: 1px solid var(--border); border-radius: 10px; }
.selbar .sub { font-weight: 400; letter-spacing: .01em; margin-right: auto; }
${/* 12 Dec 2026: hidden means hidden (its display: flex showed an empty bar above every company's invoices). */""}
.selbar[hidden] { display: none; }
.signed-in #view :is(.selpanel, .awx) dl.read dd.mono { white-space: normal; word-break: break-all; min-width: 0; }
.selpanel { margin-bottom: 20px; } .selpanel h2 { font-weight: 400; font-size: 13px; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
.seltbl td.num { font-variant-numeric: tabular-nums; font-weight: 300; white-space: nowrap; } .seltbl .pill { font-weight: 400; }
.pdfframe { display: block; flex: none; width: 100%; max-width: 820px; height: 600px; border: 0; background: #fff; border-radius: 6px; box-shadow: 0 1px 2px rgba(16,24,40,.08), 0 8px 24px -8px rgba(16,24,40,.18); }
.idps { display: grid; gap: 8px; margin-top: 10px; }
ul.plain { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 6px; }
ul.plain li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.offboarding .btn { height: auto; min-height: 40px; padding: 9px 16px; line-height: 1.3; white-space: normal; text-align: left; max-width: 100%; }
.offboarding p { overflow-wrap: anywhere; }
.appbar { border-bottom: 1px solid color-mix(in srgb, var(--border) 70%, transparent); background: color-mix(in srgb, var(--bg) 84%, transparent); }
@media (min-width: 901px) { .appbar { position: sticky; top: 64px; z-index: 30; backdrop-filter: saturate(1.4) blur(14px); -webkit-backdrop-filter: saturate(1.4) blur(14px); } }
.appbar .wrap { display: flex; align-items: center; gap: 12px; }
.who-am-i { display: none; align-items: center; gap: 8px; color: var(--muted); font-size: 13px; white-space: nowrap; }
.who-am-i { min-width: 0; flex: 1 1 auto; justify-content: flex-end; }
.who-am-i #who { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.who-am-i #who .wn { color: var(--text); font-weight: 600; }
.who-am-i #who .we { display: none; }
@media (min-width: 1500px) { .who-am-i #who .we { display: inline; } }
.signed-in .who-am-i { display: inline-flex; }
.who-am-i button { border: 0; background: none; color: var(--muted); cursor: pointer; padding: 6px; border-radius: 8px; display: inline-flex; }
.who-am-i button:hover { color: var(--text); background: var(--sunken); }
.signed-out .who-am-i { display: none; }
.signed-out .appbar .wrap { height: 44px; padding-top: 0; align-content: center; }
.appbar .test { margin-left: 12px; padding: 5px 9px; font-size: 12px; background: var(--warn-soft); border: 1px solid color-mix(in srgb, var(--warn) 30%, var(--surface)); }
@media (max-width: 640px) { .appbar .test .tl { display: none; } }
label.check { display: flex; gap: 8px; align-items: flex-start; margin: 12px 0; font-size: 14px; line-height: 1.45; }
label.check input { margin-top: 3px; } .form-row label.check { display: flex; font-weight: 460; }
.appbar .spacer { margin-left: auto; }
.auth { max-width: 460px; margin: 7vh auto 40px; padding: 28px; }
.auth h1 { font-size: 26px; letter-spacing: -.02em; margin: 0 0 6px; }
.auth p { color: var(--muted); margin: 0 0 18px; }
.auth label { display: block; font-weight: 650; font-size: 14px; margin: 14px 0 6px; }
.field { width: 100%; font: inherit; padding: 11px 13px; border-radius: 12px; border: 1px solid var(--border); background: var(--surface); color: var(--text); }
.field:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
.addr { display: flex; align-items: center; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); overflow: hidden; }
.addr .field { border: 0; border-radius: 0; min-width: 0; }
.addr span { padding: 0 12px; color: var(--text); font-size: 14px; white-space: nowrap; }
.auth .btn.primary { width: 100%; justify-content: center; margin-top: 18px; }
.auth .alt { margin-top: 14px; font-size: 14px; text-align: center; }
.note-ok, .note-bad, .note-info { padding: 10px 13px; border-radius: 12px; font-size: 14px; font-weight: 550; margin: 12px 0 0; }
.note-ok { background: var(--ok-soft); color: var(--ok); }
.note-bad { background: var(--bad-soft); color: var(--bad); }
.note-info { background: var(--sunken); color: var(--muted); }
.auth .inbox { margin: 0 0 12px; }
.auth .btn + .btn, .auth .note-ok + .btn { margin-left: 8px; }
.auth p + .btn, .auth .once + p { margin-top: 12px; }
.cmd { display: block; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; line-height: 1.55; background: var(--sunken); padding: 12px 14px; border-radius: 12px; white-space: pre-wrap; overflow-wrap: anywhere; margin: 10px 0 0; }
.waits { margin-top: 22px; }
.form-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: end; margin-top: 12px; }
.form-row > div { flex: 1 1 180px; min-width: 0; }
.form-row label { display: block; font-size: 13px; font-weight: 650; color: var(--muted); margin-bottom: 5px; }
.table { width: 100%; border-collapse: collapse; font-size: 14px; }
.table th { text-align: left; color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .05em; font-weight: 650; padding: 10px 14px; background: var(--sunken); }
.table td { padding: 11px 14px; border-top: 1px solid var(--border); vertical-align: top; overflow-wrap: anywhere; }
.table td.r, .table th.r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.scroll { overflow-x: auto; }
.pill { display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 12.5px; font-weight: 650; background: var(--sunken); color: var(--muted); white-space: nowrap; }
.table td.r.acts { white-space: normal; text-align: right; }
.table td.r.acts .btn { margin: 2px 0; }
.panel h2.sub-h { margin-top: 22px; }
:is(.panel, .xs) > .row2 { margin-top: 14px; }
.pill.ok { background: var(--ok-soft); color: var(--ok); } .pill.bad { background: var(--bad-soft); color: var(--bad); } .pill.warn { background: var(--warn-soft); color: var(--warn); }
.split2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; margin-top: 16px; }
@media (max-width: 900px) { .split2 { grid-template-columns: minmax(0, 1fr); } }
.panel h2 { margin: 0 0 12px; font-size: 17px; }
.findings { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.findings li { display: flex; gap: 10px; align-items: flex-start; font-size: 14px; }
.findings li .ic { flex: none; margin-top: 2px; }
.findings li.block { color: var(--bad); } .findings li.review, .findings li.wait { color: var(--warn); } .findings li.ok { color: var(--ok); }
.timeline { list-style: none; margin: 0; padding: 0 0 0 4px; display: grid; gap: 12px; }
.timeline li { padding-left: 16px; border-left: 2px solid var(--border); font-size: 14px; }
.timeline li b { display: block; }
.timeline li span { color: var(--muted); }
.once { border: 1px dashed var(--warn); background: var(--warn-soft); color: var(--text); padding: 12px 14px; border-radius: 12px; margin-top: 12px; font-size: 14px; }
.once code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; overflow-wrap: anywhere; }
.once.invite { display: flex; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.once.invite > div { flex: 1 1 220px; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.once.invite p { margin: 0; }
.once.invite .row2 { display: flex; gap: 8px; }
img.qr { width: 180px; height: 180px; background: #fff; border-radius: 8px; padding: 6px; flex: none; }
.docv .bar2 .btn { margin-left: auto; }
.expired { max-width: 460px; margin: 10vh auto; text-align: center; }

.co { display: inline-flex; align-items: center; gap: 8px; min-width: 0; max-width: 460px; flex: 0 1 auto; padding: 3px 11px 3px 3px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface); text-decoration: none; color: var(--text); font: 600 13px/1.2 Inter, system-ui, sans-serif; }
.co:empty { display: none; }
.co:hover { border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); }
.co .av { flex: none; width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; background: var(--accent); color: #fff; font-weight: 700; font-size: 12px; }
.co .cn { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.co .aw { flex: none; display: inline-flex; align-items: center; gap: 5px; color: var(--muted); font-weight: 600; font-size: 12px; white-space: nowrap; padding-left: 8px; border-left: 1px solid var(--border); }
.co .aw i { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); }
.co .aw.active i { background: var(--ok); box-shadow: 0 0 0 3px var(--ok-soft); }
.co .aw.demo i { background: var(--warn); }
.co .aw.created i, .co .aw.pending i, .co .aw.action_required i, .co .aw.opening i { background: var(--warn); }
.co .aw.refused i, .co .aw.closed i, .co .aw.dormant i { background: var(--bad); }
.who-am-i { gap: 10px; }
.btn[hidden] { display: none; }
@media (max-width: 1499px) { .co .awl { display: none; } }
@media (max-width: 1499px) { .who-am-i #who { display: none; } }
code.idc { font: 500 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--sunken); color: var(--muted); padding: 1px 6px; border-radius: 6px; white-space: nowrap; }
@media (min-width: 861px) { .row { grid-template-columns: minmax(0, 2fr) minmax(0, 1.3fr) 104px 138px 248px minmax(0, 2fr) 18px; } .row .st { white-space: nowrap; } }
.tile { transition: border-color .15s; }
.card.list { border-radius: var(--r); }
.pft td .sub { display: block; color: var(--muted); font-size: 12.5px; margin-top: 3px; }
.pft td .pill + .sub { margin-top: 5px; }
@media (max-width: 900px) { .co .aw .aww { display: none; } .co .aw { padding-left: 6px; } }
@media (max-width: 640px) { .co { max-width: 50vw; padding-left: 10px; } .co .av { display: none; } .tiles.pf .tile:last-child { grid-column: auto; } }
@media (max-width: 419px) { .co .cn .cx { display: none; } .co { max-width: 62vw; } }
.trow > .rail { white-space: normal; overflow-wrap: anywhere; line-height: 1.35; }
@media (max-width: 640px) {
  .pfl .scroll { overflow: visible; }
  .pft thead { display: none; }
  .pft, .pft tbody { display: block; }
  .pft tr { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 16px; border-top: 1px solid var(--border); }
  .pft tr:first-child { border-top: 0; }
  .pft td, .pft td.r { border: 0; padding: 0; text-align: left; white-space: normal; overflow-wrap: normal; }
  .pft td[data-l] { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
  .pft td[data-l]::before { content: attr(data-l); color: var(--muted); font-size: 12px; font-weight: 650; text-transform: uppercase; letter-spacing: .04em; min-width: 9em; }
  .pft td[data-l] .sub { display: inline; margin: 0; }
  .pft td.pay[data-l] .pv { display: inline-flex; gap: 8px; align-items: baseline; }
  .pft td.pay[data-l] .meter { flex-basis: 100%; max-width: none; margin-top: 2px; }
  .trow > .what { white-space: normal; overflow-wrap: anywhere; }
}
.tile .l { align-items: flex-start; } .tile .l .ic { margin-top: 1px; }

.appbar .wrap { height: 48px; }
.av2 { flex: none; width: 28px; height: 28px; border-radius: 50%; display: inline-grid; place-items: center; background: var(--accent-soft); color: var(--accent); font: 700 11px/1 Inter, system-ui, sans-serif; letter-spacing: .02em; }
.row > .sup { display: flex; align-items: center; gap: 10px; }
.row .sup .sn { min-width: 0; }
.row > .why { display: flex; align-items: center; gap: 6px; }
.row > .why .ic { flex: none; display: inline-flex; color: var(--faint); }
.trow > .what { display: flex; align-items: center; gap: 10px; }
.trow > .what .wt { min-width: 0; }
.seg { display: flex; gap: 2px; height: 10px; border-radius: 999px; overflow: hidden; background: var(--sunken); }
.seg span { height: 100%; }
.seg.empty { opacity: .6; }
.s0 { background: var(--accent); } .s1 { background: color-mix(in srgb, var(--accent) 64%, var(--surface)); } .s2 { background: color-mix(in srgb, var(--accent) 38%, var(--surface)); } .s3 { background: color-mix(in srgb, var(--accent) 18%, var(--surface)); }
ul.legend { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 13px; }
ul.legend li { display: inline-flex; align-items: center; gap: 6px; }
ul.legend li i { width: 10px; height: 10px; border-radius: 3px; }
ul.legend li span { color: var(--muted); }
ul.legend li.zero { opacity: .55; }
.meter { display: block; width: 100%; max-width: 220px; height: 6px; border-radius: 999px; background: var(--sunken); overflow: hidden; margin-top: 6px; }
.meter > span { display: block; height: 100%; background: var(--accent); border-radius: 999px; }
@media (max-width: 900px) { .ovtop { grid-template-columns: minmax(0, 1fr); } }
.panel.due h2 { margin: 0 0 12px; }
p.fine { color: var(--muted); font-size: 12.5px; margin: 8px 0 0; }
details.about-sign > :is(p, ul) { margin: 8px 0 0; font-size: 15px; line-height: 1.5; color: var(--muted); } details.about-sign ul { padding-left: 18px; } details.about-sign li + li { margin-top: 4px; }
details.about-sign h3 { margin: 18px 0 0; font-size: 15px; }
.waits { margin-top: 18px; }
.inbox { margin: 14px 0 0; }
.mailpops { position: fixed; top: 76px; right: max(16px, env(safe-area-inset-right)); z-index: 60; display: grid; gap: 10px; width: min(360px, calc(100vw - 32px)); }
.mailpop { display: grid; grid-template-columns: 40px 1fr 20px; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 14px; background: #0e1830; border: 1px solid rgba(240, 179, 84, .55); color: #e8edf6; text-decoration: none; box-shadow: 0 12px 32px rgba(0, 0, 0, .45); animation: mpIn .45s cubic-bezier(.2, .8, .2, 1); }
.mailpop .mp-ic { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 12px; background: rgba(240, 179, 84, .14); color: #f0b354; animation: mpRing 1.6s ease-in-out 2; }
.mailpop .mp-t { display: grid; gap: 2px; } .mailpop .mp-t .sub { color: rgba(214, 222, 236, .7); font-size: 12.5px; }
@keyframes mpIn { from { opacity: 0; transform: translateY(-10px) scale(.98); } to { opacity: 1; transform: none; } }
@keyframes mpRing { 0%, 100% { transform: none; } 20% { transform: rotate(-12deg); } 40% { transform: rotate(10deg); } 60% { transform: rotate(-6deg); } }
@media (prefers-reduced-motion: reduce) { .mailpop, .mailpop .mp-ic { animation: none; } }
.tile.quiet .v { color: var(--muted); font-size: clamp(18px, 1.8vw, 22px); }
.tiles.pf { grid-template-columns: minmax(0, 1fr) minmax(0, 1.9fr) minmax(0, 1.1fr) minmax(0, 1fr); }
@media (max-width: 900px) { .tiles.pf { grid-template-columns: repeat(2, minmax(0, 1fr)); } .tiles.pf .tile.wide { grid-column: 1 / -1; } }
.pfgate { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
.pfin { display: flex; gap: 8px; align-items: center; }
.pfin .field { width: 260px; padding: 9px 12px; }
.pfin .btn { white-space: nowrap; }
.pfchip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface); font-size: 13px; font-weight: 600; color: var(--ok); }
.pfchip .dot { color: var(--faint); }
.pfnew { padding: 18px 22px; display: grid; gap: 12px; } .pfnew .l { display: flex; align-items: center; gap: 8px; font-weight: 600; } .pfnew .pfin { flex-wrap: wrap; } .pfnew .pfin .field { flex: 1 1 200px; width: auto; }
.pfnew code.idc { overflow-wrap: anywhere; word-break: break-all; } .pfnew p { margin: 0; } .pfnew .row2 { flex-wrap: wrap; }
.pfpk { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; margin: 26px 0 0; padding: 20px 24px; border: 1px solid var(--border); border-radius: 22px; background: color-mix(in srgb, var(--surface) 72%, transparent); }
.pfpk-pic { flex: 0 0 auto; display: grid; place-items: center; width: 52px; height: 52px; border-radius: 50%; border: 1px solid var(--border); color: var(--accent); }
.pfpk-pic .ic svg { width: 24px; height: 24px; }
.pfpk-t { flex: 1 1 240px; } .pfpk-t h3 { margin: 0 0 2px; font-size: 18px; font-weight: 600; } .pfpk-t p { margin: 0; color: var(--muted); font-size: 14px; }
.pfpk-a { display: flex; align-items: center; gap: 16px; }
button.linkish { border: 0; background: none; padding: 0; font: inherit; color: var(--accent); cursor: pointer; }
.pft td.pco { display: flex; align-items: center; gap: 10px; }
.pft td.pay .pv { display: block; }
.table.vat th.sh, .table.vat td.sh { width: 22%; }
.table.vat td:first-child { min-width: 10em; }
.table.vat td.sh .meter { margin-top: 7px; max-width: none; }
.table.vat tr.tot td { background: color-mix(in srgb, var(--sunken) 55%, var(--surface)); }
.table tr.ln td { padding-top: 3px; padding-bottom: 3px; border-top: 0; font-size: 13.5px; color: var(--muted); }
.table tr.ln:last-child td, .table tr.ln + tr.en td { }
.table tr.en td { padding-top: 12px; padding-bottom: 4px; }
.table tr.ln td.r { color: var(--text); font-variant-numeric: tabular-nums; }
.table td.pn { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
@media (max-width: 640px) {
  .pfgate { align-items: stretch; width: 100%; } .pfin { flex-wrap: wrap; } .pfin .field { width: 100%; flex: 1 1 100%; }
  .table.vat th.sh, .table.vat td.sh { display: none; }
}
@media (max-width: 900px) {
  .appbar .wrap { height: auto; flex-wrap: wrap; row-gap: 0; padding-top: 8px; }
  .who-am-i #who { max-width: 46vw; overflow: hidden; text-overflow: ellipsis; }
}
@media (max-width: 640px) {
  .who-am-i #who { max-width: 52vw; }
  .who-am-i #who .wc { display: none; }
  .auth { margin-top: 3vh; padding: 20px; }
}
.drop.eng { position: relative; margin-top: 18px; padding: 12px 14px; }
.drop.eng .ic { width: 36px; height: 36px; border-radius: 10px; }
.work { margin-top: 14px; }
.work h2 { margin-bottom: 10px; }
.work ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.work li { display: grid; grid-template-columns: 4.6em minmax(0, 8.5em) minmax(0, 1fr); gap: 2px 12px; align-items: baseline; font-size: 14px; }
.work li time { color: var(--muted); font-size: 12.5px; font-variant-numeric: tabular-nums; }
.work li b { font-weight: 650; overflow-wrap: anywhere; }
.work li b.claude { color: var(--accent); }
.work .we { color: var(--muted); font-size: 14px; margin: 0; }
.work details { margin-top: 10px; }
.work summary { cursor: pointer; color: var(--muted); font-size: 13px; font-weight: 600; }
.work details ol { margin-top: 8px; }
@media (max-width: 860px) { .drop.eng > .ic { display: none; } .drop.eng { gap: 10px; } }
@media (max-width: 640px) { .work li { display: block; line-height: 1.45; } .work li time, .work li b { margin-right: 8px; } }
.note-warn { padding: 10px 13px; border-radius: 12px; font-size: 14px; font-weight: 550; margin: 12px 0 0; background: var(--warn-soft); color: var(--warn); }
.pay p.lead { margin: 0; font-size: 14px; }
.pay p { overflow-wrap: anywhere; }
.pay dl.read { margin-top: 14px; }
.pay .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.pay details { margin-top: 12px; } .pay > details + [class^=note-], .pay > .acts + [role=status]:not(:empty) { margin-top: 14px; }
.pay summary { cursor: pointer; color: var(--muted); font-size: 13px; font-weight: 600; }
.pay details dl.read { margin-top: 10px; }
.stack > .work { margin-top: 0; }
.proof .pb { padding: 14px 0 0; margin-top: 14px; border-top: 1px solid var(--border); }
.proof .pb:first-of-type { padding-top: 0; margin-top: 0; border-top: 0; }
.proof p.pr { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; margin: 0; font-size: 14px; }
.proof p.pr > .ic { flex: none; color: var(--ok); }
.proof .pb.wait p.pr > .ic { color: var(--faint); }
.proof p.pr > b { font-weight: 650; }
.proof p.wt { margin: 6px 0 0; color: var(--muted); font-size: 14px; }
.proof details, .archive details { margin-top: 10px; }
.proof summary, .archive summary { cursor: pointer; color: var(--muted); font-size: 13px; font-weight: 600; }
.proof details dl.read, .proof details .table { margin-top: 10px; }
.proof .table th, .proof .table td { padding: 6px 8px; }
.proof .table tr.en td { padding-top: 10px; font-size: 13px; color: var(--muted); }
ul.files { list-style: none; margin: 10px 0 0; padding: 0; display: grid; gap: 8px; }
ul.files li { min-width: 0; font-size: 14px; }
ul.files button.linkish { text-align: left; font-weight: 600; overflow-wrap: anywhere; }
ul.files button.linkish[aria-pressed="true"] { color: var(--text); }
ul.files .fd { display: block; color: var(--muted); font-size: 12.5px; overflow-wrap: anywhere; margin-top: 2px; }
.pages:focus-visible { outline-offset: -3px; }
.proof .pages { margin-top: 12px; }
.proof .pages:empty { display: none; }
.proof a.arch { margin-left: auto; font-size: 14px; font-weight: 600; color: var(--accent); text-decoration: none; white-space: nowrap; }
.proof .pb.wait a.arch { display: inline-block; margin: 8px 0 0; }
.archive details { margin: 4px 0 0 0; }
.archive details details { margin-left: 14px; }
.archive summary { color: var(--text); font-size: 14px; }
.archive ul.files { margin: 6px 0 4px 14px; }
.split.inv { reading-flow: grid-order; } .split.inv > .stack { order: 1; }
@media (max-width: 980px) { .split.inv > .stack { order: -1; } }

.auth { max-width: 480px; margin: 9vh auto 48px; padding: 40px 40px 36px; border-radius: 22px; }
.auth h1 { font-size: 28px; line-height: 1.2; margin: 0 0 10px; }
.auth p { line-height: 1.6; margin: 0 0 22px; }
.auth label { font-weight: 600; margin: 18px 0 8px; }
.auth .btn.primary { margin-top: 24px; }
.auth p.hint { font-size: 13px; color: var(--muted); margin: 8px 2px 0; line-height: 1.5; }
.auth .alt { margin: 18px 0 0; color: var(--muted); }
.auth .alt a { color: var(--accent); font-weight: 600; text-decoration: none; }
.auth .alt a:hover { text-decoration: underline; }
.auth .note-ok, .auth .note-bad, .auth .note-info { font-weight: 500; line-height: 1.5; margin: 12px 0 0; }
.auth .stage > .note-ok:first-child { margin: 0 0 4px; }
.auth .stage > p { margin: 16px 0 0; }
ol.stepper { list-style: none; margin: 4px 0 0; padding: 0; display: grid; grid-template-columns: auto auto auto; justify-content: space-between; gap: 8px; counter-reset: none; }
ol.stepper li { position: relative; display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--muted); font-size: 13.5px; font-weight: 600; }
ol.stepper li .n { flex: none; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; line-height: 1; background: var(--sunken); color: var(--muted); font-size: 12.5px; font-weight: 700; }
ol.stepper li .sl { white-space: nowrap; }
ol.stepper li.now { color: var(--text); }
ol.stepper li.now .n { background: var(--accent); color: #fff; box-shadow: 0 0 0 4px var(--accent-soft); }
ol.stepper li.done .n { background: var(--ok-soft); color: var(--ok); }
ol.stepper li.done .n .ic { display: inline-flex; }
.auth p.stepsub { margin: 14px 0 6px; padding-top: 14px; border-top: 1px solid var(--border); font-size: 14px; }
.addr:focus-within { outline: 2px solid var(--accent); outline-offset: 1px; }
.addr .field:focus { outline: none; }
.auth .stage { animation: rise .28s ease-out both; }
@keyframes rise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .auth .stage { animation: none; } }
@media (max-width: 640px) { .auth { margin-top: 4vh; padding: 28px 22px 24px; } .auth h1 { font-size: 24px; } }
.hero, .trust { display: none; }
.signed-out .hero { display: grid; flex: 1 0 auto; min-height: 34vh; min-height: 34svh; padding: 16px 12px 44px; }
.signed-out #foot, .signed-out .foot-awx { display: none; }
.awx-app { display: none; }
@media (max-width: 759px) { body .awx-row { display: none; } .signed-out .awx-app { display: inline-flex; } }
.signed-out { display: flex; flex-direction: column; min-height: 100vh; min-height: 100svh; }
.signed-out main { position: relative; z-index: 1; margin-top: -28px; padding: 0; }
.signed-out .auth { margin: 0 auto; border-radius: 16px; }
.signed-out .trust { display: grid; gap: 2px; margin: auto 0 0; padding: 10px var(--gut, 16px) 12px; text-align: center; color: var(--faint); font-size: 12.5px; line-height: 1.4; }
.signed-out > #pask-space { display: none; }
@media (min-width: 1024px) {
  .signed-out { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: auto auto 1fr auto auto 1fr; }
  .signed-out header.top { grid-column: 1 / -1; grid-row: 1; }
  .signed-out .appbar { grid-column: 1 / -1; grid-row: 2; }
  .signed-out .hero { grid-column: 1; grid-row: 3 / -1; min-height: 0; padding: 40px 48px; }
  .signed-out main { grid-column: 2; grid-row: 4; margin: 0; padding: 0 40px; }
  .signed-out .auth { max-width: 460px; }
  .signed-out .trust { grid-column: 2; grid-row: 5; margin: 0; padding: 18px 40px 0; }
}
#view > .panel + .panel, #view > .panel + .split2, #view > .split2 + .panel, #view > .note-info + .panel { margin-top: 16px; }
#view > .head + .panel { margin-top: 4px; }
@keyframes cxflash { from { box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 45%, transparent); } to { box-shadow: var(--shadow); } }
.flash { animation: cxflash 1.6s ease-out; }
@media (prefers-reduced-motion: reduce) { .flash { animation: none; outline: 2px solid var(--accent); outline-offset: 2px; } }
@media (min-width: 901px) and (max-width: 1599px) { .co .aw .aww { display: none; } .co .aw { padding-left: 6px; } }
.connections h2.sub-h, #view > .panel[id] { scroll-margin-top: 16px; }
@media (min-width: 901px) { .connections h2.sub-h, #view > .panel[id] { scroll-margin-top: 124px; } }
.cx-mark { flex: none; width: 40px; height: 40px; border-radius: 10px; display: grid; place-items: center; font-weight: 750; font-size: 12.5px; letter-spacing: -.01em; background: var(--sunken); color: var(--text); border: 1px solid color-mix(in srgb, var(--border) 70%, transparent); }
.cx-mark.cx-logos { display: flex; align-items: center; justify-content: center; gap: 4px; padding: 0 7px; background: #fff; border-color: rgba(16,24,40,.10); }
.cx-logos img { display: block; width: 24px; height: 24px; object-fit: contain; }
.cx-logos.n2 { width: 56px; } .cx-logos.n2 img { width: 19px; height: 19px; }
.cx-logos.n3 { width: 72px; } .cx-logos.n3 img { width: 17px; height: 17px; }
.cx-logos.wide { width: 84px; padding: 0 9px; } .cx-logos.wide img { width: 100%; height: 24px; }
.cx-logos img.k-visa { width: 60px; height: 38px; object-fit: cover; }
.cx-mark.ic-mark { background: var(--accent-soft); color: var(--accent); border-color: transparent; }
.cx-mark.cx-letters { background: var(--sunken); color: var(--muted); }
.connections h2.sub-h { font-size: 15px; letter-spacing: -.005em; margin: 22px 0 10px; padding-top: 14px; border-top: 1px solid var(--border); }
.cx-mark.g-rails { background: var(--awx-soft); color: var(--awx); } .cx-mark.g-ai { background: var(--claude-soft); color: var(--claude); }
.cx-mark.g-api, .cx-mark.g-no_code { background: var(--accent-soft); color: var(--accent); } .cx-mark.g-accounting { background: var(--ok-soft); color: var(--ok); }
.pill.tmoney { background: var(--accent-soft); color: var(--accent); } .pill.plan { background: transparent; border: 1px dashed var(--border); color: var(--muted); }
.cx-needs { margin: 0; font-size: 12.5px; line-height: 1.45; color: var(--muted); }
.cx-needs b { color: var(--text); font-weight: 650; }
.startc { padding: 18px 20px; margin: 16px 0; }
.startc .dh h2 { margin: 0; font-size: 17px; } .startc .dh p { margin: 2px 0 0; }
.st-steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)); gap: 10px; margin-top: 14px; }
a.st-step { display: flex; align-items: center; gap: 10px; padding: 12px; border: 1px solid var(--border); border-radius: 12px; text-decoration: none; color: var(--text); min-width: 0; }
a.st-step:hover { border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); background: color-mix(in srgb, var(--accent-soft) 40%, transparent); }
.st-n { flex: none; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 750; background: var(--accent); color: #fff; }
.st-ic { flex: none; color: var(--accent); display: inline-flex; }
.st-b { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; } .st-b b { font-size: 14px; } .st-b .sub { font-size: 12.5px; line-height: 1.35; overflow-wrap: anywhere; }
.awpill.down { background: var(--sunken); color: var(--muted); } .awpill.down i { background: var(--faint); } .awpill.down i::after { display: none; }
.awov:has(.awpill.down) { border-color: var(--border); }
`;

/**
 * Purser Cloud's own look (13 Nov, owner: "white and enterprise, clearly not the /try demo"): white surfaces with
 * hairline borders in light; since 15 Nov (live measurement) it follows a dark colour scheme as /try does (the shared
 * tokens' dark block, :root:not([data-theme="light"]), wins over the light values below), a neutral
 * page, calmer type and spacing, square-ish corners. Last in the one style, so it settles what the shared kit leaves.
 */
export const CLOUD_CSS = `
.skel { display: grid; gap: 14px; padding-top: 4px; } .skel[hidden] { display: none; }
.cbrow { border-top: 1px solid var(--border); padding: 14px 0 4px; display: grid; gap: 8px; } .cbrow:first-of-type { border-top: 0; }
.cbrow h3 { margin: 0; font-size: 15px; } .cbout { border: 1px solid var(--border); border-radius: 8px; padding: 8px 12px; margin: 0; display: grid; gap: 6px; }
.cbout legend { color: var(--muted); font-size: 13px; padding: 0 4px; } .cbout .radio { display: flex; gap: 8px; align-items: center; }
.cbdone, .cbcontacts { list-style: none; padding: 0; margin: 0; display: grid; gap: 6px; } .form2 { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); }
.skel .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.skel i { display: block; border-radius: 10px; background: var(--sunken); }
.skel .sk-h { height: 30px; width: 40%; } .skel .sk-l { height: 16px; width: 65%; } .skel .sk-b { height: 220px; }
.skel .sk-cards { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); } .skel .sk-cards i { height: 96px; }
@media (prefers-reduced-motion: no-preference) { .skel i { animation: skp 1.4s ease-in-out infinite; } }
@keyframes skp { 50% { opacity: .55; } }
:root { --bg: #ffffff; --surface: #ffffff; --sunken: #f4f5f7; --border: #e4e7ec; --muted: #5b6472; --faint: #667085; --r: 12px; }
body { background: var(--bg); font-size: 15px; letter-spacing: -.005em; }
header.top, .appbar { background: var(--surface); border-bottom: 1px solid var(--border); backdrop-filter: none; -webkit-backdrop-filter: none; }
.appbar .wrap { min-height: 52px; }
main { padding: 32px 0 72px; }
#view h1 { font-size: 28px; font-weight: 700; letter-spacing: -.02em; margin-bottom: 4px; }
#view h2 { font-weight: 650; letter-spacing: -.01em; }
.card, .auth { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); box-shadow: 0 1px 2px rgba(16, 24, 40, .04); }
table thead th, .tbl thead th { background: var(--sunken); color: var(--muted); font-weight: 600; letter-spacing: .02em; }
#foot { color: var(--faint); border-top: 1px solid var(--border); padding-top: 18px; }
.foot-awx { margin-top: 0; padding-bottom: 28px; }
.signed-out { background: var(--bg); }
.signed-out .hero { background: var(--sunken); border-right: 1px solid var(--border); align-content: center; justify-items: center; }
.side { max-width: 420px; margin: 0 auto; padding: 8px 4px; }
.side h2 { margin: 0; font-size: 28px; font-weight: 700; letter-spacing: -.02em; color: var(--text); }
.side p { margin: 8px 0 20px; color: var(--muted); font-size: 16px; line-height: 1.5; }
.side ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
.side li { display: flex; gap: 10px; align-items: flex-start; color: var(--text); font-size: 15px; line-height: 1.45; }
.side li .i { color: var(--accent); margin-top: 1px; }
.signed-out main { margin-top: 0; padding: 24px 0; }
.signed-out .auth { box-shadow: 0 1px 2px rgba(16, 24, 40, .04), 0 12px 32px -16px rgba(16, 24, 40, .12); }
.auth h1 { font-weight: 700; }
@media (max-width: 1023px) { .signed-out .hero { flex: none; min-height: 0; padding: 20px; border-right: 0; border-bottom: 1px solid var(--border); justify-items: start; } .side { margin: 0; } .side h2 { font-size: 22px; } .side p { margin: 4px 0 0; font-size: 15px; } }
@media (max-width: 640px) { .side ul, .side p { display: none; } .auth .guest { margin-top: 14px; } .auth .guest .gsub { font-size: 12.5px; }
  .auth p.what { font-size: 14.5px; line-height: 1.45; margin-bottom: 12px; } .card.auth { padding-top: 20px; padding-bottom: 18px; } .auth h1 { margin-bottom: 6px; } }
.auth .guest { margin-top: 18px; display: grid; gap: 8px; }
.auth .guest .or { display: flex; align-items: center; gap: 12px; color: var(--faint); font-size: 13px; }
.auth .guest .or::before, .auth .guest .or::after { content: ""; flex: 1; height: 1px; background: var(--border); }
.btn.ghost { background: var(--surface); border-color: var(--border); width: 100%; }
.btn.ghost:hover { border-color: var(--text); }
.auth .guest .gsub { margin: 0; font-size: 13px; color: var(--muted); text-align: center; }
.claude ol.steps { margin: 12px 0 4px; padding-left: 22px; color: var(--text); font-size: 14px; }
.w5 { margin: 14px 0 16px; padding: 14px 18px; border: 1px solid var(--border); border-radius: 14px; } .w5 h3 { margin: 0 0 6px; font-size: 15px; }
.w5 ol.steps { margin: 6px 0 0; padding-left: 20px; font-size: 14px; line-height: 1.5; } .w5 ol.steps li { margin: 6px 0; } .w5 ol.steps a { text-decoration: none; font-weight: 600; }
.claude ol.steps li { margin: 6px 0; }
.claude .once.url, .claude .once { display: flex; flex-direction: column; gap: 8px; }
.claude .once b { font-size: 13px; }
.claude code.cmd { display: block; white-space: pre-wrap; overflow-wrap: anywhere; }
.claude ul.tokens li { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; padding: 10px 0; border-bottom: 1px solid var(--line, #e5e7eb); }
.claude ul.tokens li .btn { margin-left: auto; }
.claude p.others { margin-top: 10px; } .claude p.others a { display: inline-block; padding: 12px 0; font-weight: 600; }
.signed-out .demo-ribbon { display: none; }
.stopbar { background: var(--bad); color: #fff; font-size: 14px; font-weight: 600; }
.stopbar[hidden], .signed-out .stopbar { display: none; }
.stopbar p { display: flex; align-items: center; gap: 10px; margin: 0; min-height: 44px; padding: 6px 0; line-height: 1.4; }
.stopbar span { flex: 1; } .stopbar a { color: #fff; font-weight: 700; white-space: nowrap; display: inline-flex; align-items: center; min-height: 44px; }
.sandboxbar { background: transparent; color: rgba(222, 226, 236, .62); font-size: 11.5px; font-weight: 400; letter-spacing: .04em; border-bottom: 1px solid rgba(186, 198, 220, .1); }
.sandboxbar svg { width: 12px; height: 12px; color: rgba(240, 179, 84, .8); }
.sandboxbar[hidden], .signed-out .sandboxbar { display: none; }
.sandboxbar p { display: flex; align-items: center; gap: 10px; margin: 0; min-height: 26px; padding: 3px 0; line-height: 1.3; }
.sandboxbar a { color: rgba(222, 226, 236, .75); font-weight: 400; text-decoration: none; border-bottom: 1px solid rgba(222, 226, 236, .2); }
.sandboxbar span { flex: 1; } .sandboxbar b { border: 1px solid rgba(222, 226, 236, .25); border-radius: 4px; padding: 0 8px; font-size: 10.5px; font-weight: 400; letter-spacing: .1em; text-transform: uppercase; }
.sandboxbar b[hidden] { display: none; } .sandboxbar a { color: #fff; font-weight: 700; white-space: nowrap; display: inline-flex; align-items: center; min-height: 40px; }
.estop .btn.danger.solid { background: var(--bad); border-color: var(--bad); color: #fff; }
.dash { display: grid; gap: 16px; margin: 4px 0 32px; }
.kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
@media (max-width: 980px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; } }
.kpi { padding: 16px 18px; display: grid; gap: 6px; align-content: start; }
.kpi .kl { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: var(--muted); }
.kpi .kl .ic { width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center; background: var(--sunken); color: var(--muted); }
.kpi b { font-size: 26px; line-height: 1.15; font-weight: 700; letter-spacing: -.02em; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi.pos .kl .ic { background: var(--ok-soft); color: var(--ok); } .kpi.neg .kl .ic { background: var(--bad-soft); color: var(--bad); }
.kpi .ks { font-size: 12.5px; color: var(--faint); line-height: 1.35; }
@media (max-width: 520px) { .kpi { padding: 14px; } .kpi b { font-size: 20px; } }
@media (max-width: 400px) { .kpis .kpi { padding: 12px; } .kpis .kpi b { font-size: 17px; letter-spacing: -.025em; } }
.dgrid { display: grid; gap: 16px; }
@media (min-width: 980px) { .dgrid.g1 { grid-template-columns: minmax(0, 1.8fr) minmax(0, 1fr); } .dgrid.g2 { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
.dcard { padding: 18px 20px 16px; min-width: 0; }
.dcard .dh h2 { margin: 0; font-size: 16px; font-weight: 650; letter-spacing: -.01em; }
.dcard .dh p { margin: 2px 0 14px; font-size: 13px; color: var(--muted); }
.cv { overflow: hidden; }
svg.chart { display: block; max-width: 100%; height: auto; overflow: visible; }
svg.chart .grid { stroke: var(--border); stroke-width: 1; }
svg.chart .zero { stroke: #c9ced6; stroke-width: 1; stroke-dasharray: 3 3; }
svg.chart .ax { font: 500 12px Inter, system-ui, sans-serif; fill: var(--faint); }
svg.chart .val { font: 650 12px Inter, system-ui, sans-serif; fill: var(--text); }
svg.chart .line { fill: none; stroke: var(--accent); stroke-width: 2.25; stroke-linejoin: round; stroke-linecap: round; }
svg.chart .end { fill: var(--surface); stroke: var(--accent); stroke-width: 2.5; }
svg.chart .hit { fill: transparent; }
svg.chart .b.cfo { fill: var(--accent); } svg.chart .b.alone { fill: color-mix(in srgb, var(--accent) 30%, var(--surface)); }
.klegend { list-style: none; display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 10px 0 0; padding: 0; font-size: 12.5px; color: var(--muted); }
.klegend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
.klegend i.cfo { background: var(--accent); } .klegend i.alone { background: color-mix(in srgb, var(--accent) 30%, var(--surface)); }
.ringwrap { display: flex; gap: 20px; align-items: center; flex-wrap: wrap; }
svg.ring { flex: none; }
svg.ring .track, svg.ring .seg { fill: none; stroke-width: 13; }
svg.ring .track { stroke: var(--sunken); }
svg.ring .rt { font: 700 26px Inter, system-ui, sans-serif; fill: var(--text); }
svg.ring .rs { font: 500 10.5px Inter, system-ui, sans-serif; fill: var(--faint); }
.r0 { stroke: var(--ok); } .r1 { stroke: var(--accent); } .r2 { stroke: #d08a1c; } .r3 { stroke: #98a1ae; } .r4 { stroke: var(--bad); }
.rlegend { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; min-width: 0; }
.rlegend li { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto; column-gap: 8px; align-items: baseline; font-size: 13.5px; }
.rlegend li i { width: 10px; height: 10px; border-radius: 3px; align-self: center; }
.rlegend li i.r0 { background: var(--ok); } .rlegend li i.r1 { background: var(--accent); } .rlegend li i.r2 { background: #d08a1c; } .rlegend li i.r3 { background: #98a1ae; } .rlegend li i.r4 { background: var(--bad); }
.rlegend li small { grid-column: 2 / -1; color: var(--faint); font-size: 12.5px; }
.dcard .fine { margin: 10px 0 0; font-size: 12.5px; color: var(--muted); }
.sbars { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px; }
.sbars .sl { display: flex; justify-content: space-between; gap: 12px; font-size: 14px; }
.sbars .sl b { font-variant-numeric: tabular-nums; }
.sbars .strk { display: block; height: 10px; margin: 6px 0 4px; border-radius: 999px; background: var(--sunken); overflow: hidden; }
.sbars .sf { display: block; height: 100%; border-radius: 999px; background: var(--accent); transform-origin: left center; }
.sbars li:first-child .sf { background: var(--text); }
.sbars .ss { font-size: 12.5px; color: var(--faint); } .sbars .dec { color: var(--bad); }
.sbars .ss.sp { display: block; margin-top: 2px; }
.feed { list-style: none; margin: 0; padding: 0; display: grid; gap: 0 28px; }
@media (min-width: 980px) { .feed { grid-template-columns: 1fr 1fr; } }
.feed li { display: grid; grid-template-columns: 12px minmax(0, 1fr); column-gap: 10px; padding: 10px 0; border-top: 1px solid var(--border); }
.feed .fd { width: 8px; height: 8px; border-radius: 50%; margin-top: 6px; background: #98a1ae; }
.feed .f-ok .fd { background: var(--ok); } .feed .f-bad .fd { background: var(--bad); } .feed .f-wait .fd { background: #d08a1c; } .feed .f-info .fd { background: var(--accent); }
.feed .fw { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; }
.feed .fw time { color: var(--faint); white-space: nowrap; }
.feed p { margin: 2px 0 0; font-size: 14px; line-height: 1.45; color: var(--text); overflow-wrap: anywhere; }
@media (max-width: 979px) { .feed li:nth-child(n+9) { display: none; } }
@media (prefers-reduced-motion: no-preference) {
  .rise { opacity: 0; transform: translateY(8px); transition: opacity .35s ease, transform .35s ease; }
  .rise.in { opacity: 1; transform: none; }
  .kpis .kpi:nth-child(2) { transition-delay: .04s; } .kpis .kpi:nth-child(3) { transition-delay: .08s; } .kpis .kpi:nth-child(4) { transition-delay: .12s; }
  .rise .sf { transform: scaleX(0); transition: transform .5s cubic-bezier(.2, .7, .2, 1) .1s; }
  .rise.in .sf { transform: scaleX(1); }
  .rise svg.chart .line { stroke-dasharray: 1; stroke-dashoffset: 1; }
  .rise.in svg.chart .line { animation: drawline .6s ease-out .1s forwards; }
  .rise svg.chart .area, .rise svg.chart .end { opacity: 0; transition: opacity .3s ease .45s; }
  .rise.in svg.chart .area, .rise.in svg.chart .end { opacity: 1; }
  .rise svg.chart .b { transform-box: fill-box; transform-origin: center bottom; transform: scaleY(0); transition: transform .5s cubic-bezier(.2, .7, .2, 1) .1s; }
  .rise.in svg.chart .b { transform: scaleY(1); }
  .rise svg.ring .seg { opacity: 0; transition: opacity .4s ease .1s; }
  .rise.in svg.ring .seg { opacity: 1; }
  @keyframes drawline { to { stroke-dashoffset: 0; } }
}
.auth p.what { color: var(--text); }
.agents { display: grid; gap: 16px; margin: 0 0 16px; }
.card.agent { padding: 20px; }
.agent .ah { display: grid; grid-template-columns: 40px 1fr auto; gap: 12px; align-items: start; margin-bottom: 14px; }
.agent .ah h2 { margin: 0; font-size: 18px; }
.agent .ah p.sub { margin: 2px 0 0; }
.agent .av { width: 40px; height: 40px; border-radius: 10px; background: var(--sunken); display: grid; place-items: center; color: var(--text); }
.ast { display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border-radius: 999px; font-weight: 650; font-size: 13px; border: 1px solid var(--border); }
.ast.active { color: var(--ok); background: var(--ok-soft); border-color: transparent; }
.ast.paused { color: var(--warn); background: var(--warn-soft); border-color: transparent; }
.ast.revoked { color: var(--bad); background: var(--bad-soft); border-color: transparent; }
.agrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px 20px; padding: 14px 0; border-top: 1px solid var(--border); }
.agrid h3, .adec h3 { font-size: 12.5px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin: 0 0 6px; font-weight: 650; }
.agrid p, .agrid ul { margin: 0; }
.agrid ul.can, .agrid ul.cannot, .agrid ul.pl { list-style: none; padding: 0; display: grid; gap: 6px; }
.agrid ul.can li, .agrid ul.cannot li { display: grid; grid-template-columns: 18px 1fr; gap: 6px; }
.agrid ul.can .ic { color: var(--ok); } .agrid ul.cannot .ic { color: var(--bad); }
.adec { border-top: 1px solid var(--border); padding-top: 14px; }
.adec ul.feed { list-style: none; padding: 0; margin: 0; display: grid; gap: 6px; }
.adec ul.feed li { display: grid; grid-template-columns: 96px 1fr; gap: 10px; }
.adec .when { color: var(--muted); } .adec small.by { color: var(--muted); }
.tok { margin: 0 0 16px; }
.tok .th { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.tok .th h2 { margin: 0; display: flex; align-items: center; gap: 6px; }
.rlabel { display: inline-block; padding: 3px 10px; border-radius: 999px; background: var(--warn-soft); color: var(--warn); font-weight: 650; font-size: 12.5px; }
.tok .ok { color: var(--ok); } .tok .bad { color: var(--bad); }
.tok code { font-size: 13px; word-break: break-all; } .tokdet dl { grid-template-columns: minmax(0, 1fr); } .tokdet dd { min-width: 0; white-space: normal !important; }
.tok .links { display: flex; flex-wrap: wrap; gap: 12px; margin: 10px 0 0; }
a.ext { display: inline-flex; align-items: center; gap: 4px; }
a.ext .ic svg { width: 13px; height: 13px; }
h2.section-h { margin: 28px 0 12px; font-size: 20px; }
.exports { margin-top: 16px; }
.exports .wrap-row { display: flex; flex-wrap: wrap; gap: 8px; }
.journal-for table td.r, .journal-for table th.r { white-space: nowrap; }
a:focus-visible, button:focus-visible, select:focus-visible, input:focus-visible, [tabindex]:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
h1[tabindex="-1"]:focus-visible { outline: 0 !important; }
@media (max-width: 760px) {
  .agrid { grid-template-columns: 1fr; }
  .agent .ah { grid-template-columns: 40px 1fr; }
  .adec ul.feed li { grid-template-columns: 1fr; gap: 0; }
}
`;

/**
 * The production walkthrough's fixes (3 Dec), last in the page's one style: the sign-in's lost-passkey disclosure and the
 * first run's way to a starter key, a neutral mark for a payment with no name, the session's two-minute warning, and on a
 * phone, room under the first run's card so the floating Ask Purser button covers none of its words.
 */
export const ONBOARD_CSS = `
footer.cfoot { display: contents; }
.auth .alt-row { display: flex; flex-wrap: wrap; justify-content: center; align-items: baseline; column-gap: 6px; }
.signed-out .auth .alt-row { margin-top: 16px; } .signed-out .auth .alt-row .alt { margin: 0; }
@media (max-width: 759px) { .signed-out .auth .alt-row { margin-top: 10px; } }
.auth details.lost { font-size: 14px; line-height: 1.5; color: var(--muted); }
.auth details.lost summary { cursor: pointer; color: var(--accent-ink); font-weight: 650; list-style: none; }
.auth details.lost summary::-webkit-details-marker { display: none; }
.auth details.lost:not([open]) summary::before { content: "·"; color: var(--muted); font-weight: 400; margin-right: 6px; }
.auth details.lost[open] { flex-basis: 100%; margin-top: 10px; text-align: left; font-size: 13.5px; }
.auth details.lost p { margin: 8px 0 0; } .auth details.lost p.lq { color: var(--text); font-weight: 650; }
.auth details.lost a, .auth p.hint.nokey a { color: var(--accent-ink); font-weight: 650; }
.auth p.hint.nokey { margin-top: 6px; }
.av2.avn, .signed-in .av2.avn { background: var(--sunken); color: var(--muted); box-shadow: inset 0 0 0 1px var(--border); }
.av2.avn .ic { display: inline-grid; place-items: center; } .av2.avn svg { width: 14px; height: 14px; }
.sessbar { position: fixed; z-index: 60; left: 50%; top: 12px; transform: translateX(-50%); width: min(660px, calc(100% - 24px)); display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; padding: 12px 14px; border-radius: 12px; background: var(--surface); color: var(--text); border: 1px solid color-mix(in srgb, var(--warn) 45%, var(--border)); box-shadow: 0 18px 44px -16px rgba(0, 0, 0, .45); }
.sessbar .sb-m { display: flex; align-items: flex-start; gap: 10px; flex: 1 1 300px; min-width: 0; }
.sessbar .sb-m > .ic { flex: none; color: var(--warn); margin-top: 2px; }
.sessbar p { margin: 0; font-size: 13.5px; line-height: 1.45; }
.sessbar .sb-left { flex: none; font-weight: 700; font-size: 13px; color: var(--warn); white-space: nowrap; }
.sessbar .sb-a { flex: none; }
.sessbar > [role="status"] { flex-basis: 100%; } .sessbar > [role="status"]:empty { display: none; }
@media print { .sessbar { display: none; } }
@media (max-width: 1023px) { .signed-out .auth.start { margin-bottom: calc(76px + env(safe-area-inset-bottom)); } }
`;
