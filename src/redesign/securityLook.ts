// /security in the owner's banknote design (21 Dec 2026): the page's parts (./parts.ts) with rules in place of cards. What
// a visitor needs first is open (the seven rules, the two signatures, what is still classical, the limits, how to report);
// the figures and drawings behind them are a list that opens in place, one line each (#detail). No box inside a box, no icon
// as decoration, one text column at a readable width.
import { CI_CSS } from "./ciChecks.js";

export const SECURITY_LOOK_CSS = `${CI_CSS}
.secp { overflow-wrap: anywhere; } .secp h1, .secp h2, .secp h3 { overflow-wrap: normal; }
.secp :is(ul, ol) { list-style: none; margin: 0; padding: 0; } .secp .two > * { min-width: 0; }
.secp .two-h p a, .secp a.pf { color: inherit; text-underline-offset: 3px; }
.secp .pf { display: inline-flex; align-items: center; min-height: 44px; font-size: 16px; }
.secp .card { border: 0; border-radius: 0; background: none; padding: 0; }
.secp .links { display: flex; flex-wrap: wrap; gap: 0 22px; }
.secp .pill { border: 0; padding: 0; background: none; color: var(--muted); font-size: 15px; }
/* The four figures under the heading. */
ul.sxstats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0 32px; border-top: 2px solid var(--text); padding: 26px 0 76px; }
ul.sxstats a { display: grid; gap: 8px; align-content: start; min-height: 44px; color: inherit; text-decoration: none; } ul.sxstats a:hover .sxs-l { text-decoration: underline; text-underline-offset: 3px; }
.sxs-f { font-size: 50px; font-stretch: 112%; line-height: 1; letter-spacing: -.045em; } .sxs-l { font-size: 17px; line-height: 1.4; } .sxs-k { font-size: 15px; color: var(--muted); }
/* A rule with the function that holds it and its tests. */
.sxi-t > span { display: flex !important; flex-wrap: wrap; gap: 0 20px; } .sxi-t .pf { min-height: 34px; font-size: 15px; }
.sxq-w { display: grid; gap: 28px; } .two .sxq-w .rows { margin-top: 0; }
/* What is still classical. */
.sk-rows > li { display: grid; gap: 6px; padding: 20px 0; } .sk-rows > li + li, .sk-lib { border-top: 1px solid var(--line); } .two .sk-rows { margin-top: -20px; }
.sk-w { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 16px; } .sk-w b { font-size: 21px; letter-spacing: -.02em; } .sk-w code { font: 450 16px/1.4 var(--font); color: var(--muted); }
.sk-y p, p.sk-lib { margin: 0; font-size: 17px; color: var(--muted); } p.sk-lib { padding-top: 20px; }
/* The list that opens in place, and every fold inside it. */
.secp details > summary { list-style: none; cursor: pointer; display: flex; align-items: center; gap: 16px; min-height: 44px; } .secp details > summary::-webkit-details-marker { display: none; }
.secp details > summary::after { content: ""; flex: none; width: 9px; height: 9px; margin: 0 4px 4px auto; border: solid var(--muted); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); } .secp details[open] > summary::after { transform: rotate(225deg); margin-bottom: -4px; }
.secp details.fold { border: 0; margin: 0; padding: 0; } .secp details.fold > summary { font-size: 17px; font-weight: 640; justify-content: flex-start; } .secp details.fold > summary::after { margin-left: 0; }
.sx-list > details { border-top: 1px solid var(--line); scroll-margin-top: 24px; } .sx-list > details:first-child { border-top: 0; } .two .sx-list { margin-top: -20px; }
.sx-list > details > summary { padding: 20px 0; } .sx-list > details > summary > span { display: grid; gap: 2px; min-width: 0; } .sx-list > details > summary b { font-size: 21px; line-height: 1.3; letter-spacing: -.02em; } .sx-list > details > summary small { font-size: 17px; font-weight: 450; color: var(--muted); }
.sx-list > details > summary:hover b { text-decoration: underline; text-underline-offset: 3px; } .sx-in { padding: 4px 0 40px; }
.sx-in > section > h2, .sx-in h2 { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
/* A figure, its words and where it ran: one row, linked to its record. */
ul.sc-ts > li + li { border-top: 1px solid var(--line); }
a.sc-t, a.sd-f { display: grid; grid-template-columns: 7.2em minmax(0, 1fr) auto; gap: 4px 20px; align-items: baseline; min-height: 44px; padding: 13px 0; color: inherit; text-decoration: none; } a.sc-t:hover .sc-l, a.sd-f:hover span { text-decoration: underline; text-underline-offset: 3px; }
.sc-f, a.sd-f b { font-size: 21px; letter-spacing: -.02em; } .sc-l, a.sd-f span { font-size: 17px; line-height: 1.4; } .sc-tag, a.sd-f em { font-style: normal; font-size: 15px; color: var(--muted); }
.sc-pts, .sd-ev, .ar-ctl ul, .ar-rules { display: flex; flex-wrap: wrap; gap: 0 22px; } .secp ul:is(.sc-pts, .sd-ev) { margin-top: 14px; }
:is(.sc-pts, .sd-ev, .ar-ctl, .ar-rules) a { display: inline-flex; align-items: center; min-height: 44px; font-size: 16px; color: inherit; text-underline-offset: 3px; } .ar-ctl a b { font-weight: 450 !important; }
.sc-folds { margin-top: 10px; } .secp .cichk { margin: 6px 0 16px; padding: 0; border: 0; background: none; } .sc-folds ul.pl, .sk-y ul.pl { display: grid; gap: 12px; padding: 6px 0 16px; font-size: 16px; line-height: 1.5; }
.sd-c + .sd-c { margin-top: 26px; padding-top: 24px; border-top: 1px solid var(--line); } .sd-qs { margin: 8px 0; font-size: 17px; color: var(--muted); }
/* How a payment is guarded: five layers top to bottom, a boundary between every two. */
.ar .ar-sub { margin: 0; color: var(--muted); font-size: 17px; } .ar h3 { font-size: 21px; }
.ar-key { display: flex; flex-wrap: wrap; gap: 4px 22px; margin: 10px 0 18px !important; font-size: 15px; } .ar-key li { display: inline-flex; align-items: center; gap: 8px; } .ar-key i { width: 11px; height: 11px; border-radius: 50%; background: var(--text); } .ar-key i.r { background: var(--bad); } .ar-key i.tb { width: 22px; height: 0; border-radius: 0; background: none; border-top: 1.5px dashed var(--muted); }
.ar-card { display: grid; gap: 10px; padding: 18px 0; } .ar-main { display: grid; gap: 6px; } .ar-main > * { margin: 0; } .ar-zone, .ar-ctl > p { margin: 0; font-size: 15px; color: var(--muted); } .ar-line { font-size: 17px; } .ar-refuse { color: var(--bad); font-size: 16px; }
.ar-locks { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 8px 22px; } .ar-locks a { display: grid; gap: 2px; min-height: 44px; color: inherit; text-decoration: none; } .ar-locks a:hover b { text-decoration: underline; text-underline-offset: 3px; } .ar-locks span { font-size: 16px; color: var(--muted); }
.ar-tb p { margin: 0; padding: 12px 0; border-top: 1.5px dashed var(--muted); border-bottom: 1.5px dashed var(--muted); font-size: 16px; color: var(--muted); }
/* The scored layers, a thin bar each. */
.sn-lede { margin: 0 0 14px; font-size: 17px; color: var(--muted); } .sn-lede a { color: inherit; } .sn-l { display: grid; grid-template-columns: minmax(0, 1fr) minmax(60px, 160px) 8.6em; gap: 16px; align-items: center; min-height: 40px; font-size: 16px; } .sn-l + .sn-l { border-top: 1px solid var(--line); }
.sn-b { height: 4px; background: linear-gradient(var(--text), var(--text)) 0 0 / calc(var(--s, 0) * 1%) 100% no-repeat, var(--line); } .sn-v { color: var(--muted); } .sn-v small { font-size: 15px; }
/* The limits: what is not in place, what is not finished, how long each product is supported. */
.sec-lim { display: grid; gap: 34px; } .sec-lim > * + * { border-top: 1px solid var(--line) !important; padding-top: 30px !important; } .sec-lim h2 { font-size: 21px; letter-spacing: -.02em; line-height: 1.3; margin-bottom: 8px; } .sec-lim p { margin: 0; font-size: 17px; color: var(--muted); }
.nf > ul { display: grid; gap: 12px; font-size: 17px; line-height: 1.45; } .nf .jq details { border-top: 1px solid var(--line); } .nf .jq details p { padding-bottom: 8px; }
.sp-list { display: grid; gap: 14px; margin: 14px 0 !important; font-size: 17px; line-height: 1.45; } .sp-list li { display: grid; } .sp-st { font-size: 15px; } .sp-list span { color: var(--muted); }
.sr-go { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 24px; margin: 26px 0 0; }
@media (max-width: 1080px) { ul.sxstats { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 30px 24px; } .sxs-f { font-size: 42px; } }
@media (max-width: 820px) { ul.sxstats { padding: 24px 0 56px; } a.sc-t, a.sd-f { grid-template-columns: minmax(0, 1fr) auto; } .sc-l, a.sd-f span { grid-column: 1 / -1; grid-row: 2; } .sn-l { grid-template-columns: minmax(0, 1fr) auto; } .sn-b { grid-column: 1 / -1; grid-row: 2; margin-bottom: 10px; } .sx-list > details > summary { padding: 16px 0; } .sx-list > details > summary small { font-size: 16px; } }`;
