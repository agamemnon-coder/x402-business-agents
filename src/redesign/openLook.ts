// One look for every page beside Home (21 Dec 2026, the owner's banknote design): the page is the paper. What used to be a
// white card is an open part under one thin rule, the heading is Home's size, and the width is Home's width. One sheet,
// added last by page() (./ui.ts), so that no page keeps a card style of its own; a page's own layout stays its own.

/** The outer boxes that become open parts. What sits inside one (a chip, a node of a drawing, a code block) keeps its soft ground. */
const BOX = ".card, .sk-card, .bk-card, .bk-doc, .ewall.pq, .pstage, .ps-list, .ps-panel, .parch, .prisk, .pchart, .wcase, .cichk, .prl, .box";
const PAGES = "main:is(.sk, .pp, .sp, .proofp, .runsp, .film, .vfy)";

export const OPEN_CSS = `
/* The open look (src/redesign/openLook.ts). */
${PAGES} .wrap { max-width: 1320px; }
${PAGES} :is(.sk-hero, .pxh) { padding: 72px 0 40px; } ${PAGES}:is(.runsp, .vfy) { padding-top: 56px; } .runsp h1 { margin-bottom: 40px; } .vfy .intro, .vfy .box { max-width: 900px; } .vfy .intro .lead { margin-top: 18px; }
${PAGES} h1 { font-size: clamp(42px, 5.6vw, 76px); }
${PAGES} .sk-hero .sk-lead { font-size: 21px; line-height: 1.45; max-width: 30em; }
${PAGES} .sk-head h2, ${PAGES} :is(.tr-sec, .pp-sec) > h2 { font-size: clamp(32px, 3.6vw, 48px); line-height: 1; margin: 0 0 8px; }
:root ${PAGES} :is(.tr-sec, .pp-sec) > h2 { margin-bottom: 26px; } ${PAGES} :is(.tr-sec, .pp-sec) { margin-top: 72px; }
${PAGES} :is(${BOX}) { border: 0; border-top: 1px solid var(--line); border-radius: 0; background: none; box-shadow: none; padding-left: 0; padding-right: 0; }
${PAGES} :is(${BOX}) :is(.card, .sk-card) { border-radius: 0; }
${PAGES} :is(.sk-grid, .tr-qs, .pp-facts, .sk-stats) { gap: 26px 40px; }
${PAGES} .sk-card { padding: 18px 0 14px; } ${PAGES} .sk-card h3 { font-size: 19px; line-height: 1.3; letter-spacing: -.015em; } ${PAGES} .sk-card p { font-size: 16px; line-height: 1.5; }
${PAGES} :is(.sk-ic, .tr-qs h3 .i) { display: none; }
${PAGES} .sk-dg { padding: 26px 0; } ${PAGES} .sk-d .nb { fill: none; } ${PAGES} .sk-d .t-key .nb { fill: var(--raise); }
${PAGES} a.sk-card:hover :is(h3, b) { text-decoration: underline; text-underline-offset: 3px; }
${PAGES} .pp-list { gap: 0; } ${PAGES} .pp-list li { padding: 14px 0; } ${PAGES} :is(.tr-open, .lg-open), ${PAGES} :is(.tr-open, .lg-open).sk-card { padding: 18px 0 18px 20px; } ${PAGES} .tr-open { font-size: 17px; }
${PAGES} .pp-quote + .pp-quote { margin-top: 10px; } ${PAGES} .pp-quote p { font-size: 21px; line-height: 1.4; }
/* Figures: a number, its words and where it came from, under a rule; nothing to frame. */
${PAGES} :is(.ew-t > a, .pstats a, .ptiles a, .scale a, .bk-kpi a, .gtee li, .runs a, .sumc a) { border: 0 !important; border-top: 1px solid var(--line) !important; border-radius: 0 !important; background: none !important; padding-left: 0 !important; padding-right: 0 !important; }
${PAGES} :is(.ew-t > a, .pstats a, .ptiles a, .scale a, .bk-kpi a):hover b { text-decoration: underline; text-underline-offset: 3px; }
${PAGES} :is(.ew-ts, .pstats, .ptiles, .bk-kpi, .gtee ul, ul.runs, .sumc, .awviz, .awp, .bk-two, .cagents, .mcharts, .cols, .partners, .two, .nums, .more, .pk-tl) { column-gap: 32px; } ${PAGES} .pq-band ul.scale[data-look="strip"] { gap: 8px 32px; }
${PAGES} :is(details.sumd > summary, .pq-nav a, .ps-tabs, .ps-list a, .pp-b, .film, .promo) { border: 0; background: none; box-shadow: none; } ${PAGES} details.sumd > summary { border-top: 1px solid var(--line); border-radius: 0; padding-left: 0; padding-right: 0; }
${PAGES} .ps-list { padding: 0 0 0 34px !important; } ${PAGES} .ps-list::before { left: 15px; } ${PAGES} .awv { overflow: visible; } ${PAGES} .ps-list a { border-top: 1px solid var(--line); border-radius: 0; } ${PAGES} .ps-list li:first-child a { border-top: 0; } ${PAGES} .ps-list a.ps-sel[aria-selected="true"] { background: var(--raise); }
${PAGES} :is(.pq-nn, .pxh-ic, .pq-n, .ps-t .pxh-ic, .pv-sec h2 .ic, .pq-ic) { display: none; } ${PAGES} .phd { margin-top: 34px; }
@media (max-width: 820px) { ${PAGES} .awv.wide svg { padding-left: 14px; } ${PAGES} :is(.sk-hero, .pxh) { padding: 28px 0 24px; } ${PAGES} .sk-hero .sk-lead { font-size: 18px; } }
`;
