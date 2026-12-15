// /business's words and its visuals. 26 Nov, evening (Max: "/business still looks ugly ... it needs to be something that
// speaks for itself with a pilot registration"): the page was one screen, the registration, over a sky with a planet's
// horizon and fields of stars. 13 Dec 2026 (the owner: "on For companies remove that bottom with the earth and the dots",
// then "also upgrade the business page"): the sky is gone (the site's silk light is behind every page now, src/ui/silk.ts)
// and the page is a short story for a finance team, in Purser's own blues only:
//   the hero (the pilot's outcome, its button and Try it, beside the payables chain as a live panel), the problem and the
//   answer, agent passports and agent to agent, the books, the proof from the records, the money path's guarantees as
//   icon cards, the rails and tools Purser connects to, and the pilot.
// The panels move with CSS only (opacity and transform), each under prefers-reduced-motion: no-preference; still, they
// show their last frame. They hold no figure of their own: every amount, id and count on the page is read from a record
// (./business.ts says which).

/**
 * The headline and the one line under it: what the pilot is. 30 Nov (the owner): the pilot's own outcome, "See which
 * supplier invoices your team can safely automate.", and under it that it runs 30 days in the sandbox and the team
 * measures its manual checks and the time they take (it was "Ready for the next step?", 26 Nov).
 */
// 15 Dec 2026 (the owner: "still too much text"): shorter, and honest: the agents pay within the CFO's limits only.
export const BUSINESS_HEAD = "Invoices on autopilot. Within your limits.";
export const BUSINESS_LINE = "A 30-day pilot in the sandbox, on test money: your team measures how many checks it still does by hand, and the time they take.";
/** 15 Dec 2026 (the owner: "run it on your own invoices, and then a small pictogram start a pilot"): the hero's line and button. */
export const BUSINESS_RUN = "Run it on your own invoices.";
export const PILOT_START = "Start a pilot";
/** The question the page asked from 21 Nov; now only in the page's description for search and link previews. */
export const BUSINESS_QUESTION = "Would you trust an AI agent with your company's money?";

/**
 * The four agents of a payables run (src/ap/), each what it does, in the order a supplier invoice meets them. 15 Dec 2026
 * (the owner: "this is also too much ... make it really less text ... just use pictograms with no text box"): the panel
 * shows a pictogram and one word each; the sentences stay for screen readers.
 */
export const CHAIN: readonly { key: string; name: string; word: string; does: string; icon: string }[] = [
  { key: "reader", name: "Reader", word: "Read", does: "Reads the invoice into fields", icon: "file-text" },
  { key: "checker", name: "Checker", word: "Check", does: "Checks the supplier, the bank account, whether it was paid before", icon: "shield-check" },
  { key: "coder", name: "Coder", word: "Code", does: "Codes the ledger account and the VAT", icon: "receipt" },
  { key: "payer", name: "Payer", word: "Pay", does: "Proposes the payment and its route", icon: "wallet" },
];

/**
 * The hero's visual (15 Dec 2026, the owner: "this small animation looks so simple and outdated ... make it better"): one
 * invoice as a glass card in 3D, no words on it. A scan line reads it row by row (Reader), a shield pops beside it
 * (Checker), then the ledger tag (Coder), then the CFO's Face ID ring draws itself and turns into a check (Payer, signed).
 * The steps in words are for screen readers only.
 */
export function chainPanelHtml(icon: (name: string, size?: number) => string, esc: (s: string) => string): string {
  // No style attributes (the page's CSP): each bar's width and each row's turn are classes (IV_WIDTHS, .iv-d0 to .iv-d3).
  const bar = (w: (typeof IV_WIDTHS)[number], cls = "") => `<i class="iv-b iv-w${w}${cls}"></i>`;
  const row = (i: number, a: (typeof IV_WIDTHS)[number], b: (typeof IV_WIDTHS)[number]) => `<span class="iv-row iv-d${i}">${bar(a)}${bar(b, " r")}</span>`;
  const sr = CHAIN.map((c) => `<li>${esc(`${c.name} agent: ${c.does}.`)}</li>`).join("");
  return `<div class="bz-chain bz-inv">
  <ol class="ch-sr">${sr}<li>${esc("Purser's code holds the limit.")}</li><li>${esc("Above it: the CFO's Face ID signs SHA-256 of the exact terms; a cent changed after it is refused.")}</li></ol>
  <div class="iv-stage" aria-hidden="true">
    <div class="iv-card">
      <span class="iv-top"><span class="iv-logo">${icon("feather", 17)}</span><span class="iv-brand">Purser</span><span class="iv-hd">${bar(70)}${bar(40)}</span></span>
      ${row(0, 52, 18)}${row(1, 64, 22)}${row(2, 44, 16)}${row(3, 58, 20)}
      <span class="iv-total">${bar(34)}${bar(30, " big")}</span>
      <span class="iv-scan"></span><span class="iv-glare"></span>
    </div>
    <span class="iv-badge iv-check">${icon("shield-check", 22)}</span>
    <span class="iv-badge iv-code">${icon("receipt", 22)}</span>
    <span class="iv-face"><svg class="iv-ring" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" pathLength="100"/><circle class="iv-arc" cx="50" cy="50" r="46" pathLength="100"/></svg><span class="iv-fid">${icon("scan-face", 34)}</span><span class="iv-ok">${icon("check", 34)}</span></span>
  </div>
</div>`;
}

const IV_WIDTHS = [16, 18, 20, 22, 30, 34, 40, 44, 52, 58, 64, 70] as const;
const MS = "cubic-bezier(.2, .7, .2, 1)";
const T = "9s";
export const CHAIN_CSS = `
/* The hero's invoice (./businessVisuals.ts): a glass card in 3D, read by a scan line, checked, coded, then signed with Face ID. */
/* 15 Dec 2026 (the owner: "add our logo onto the invoice ... for mobile it looks horrible"): no box around it; the card
   floats on the page's silk with Purser's mark, a glare passes over the glass, and on a phone it is smaller and centred. */
.bz-inv { position: relative; display: grid; place-items: center; min-height: 500px; padding: 40px 48px 60px; }
.bz-inv::before { content: ""; position: absolute; inset: -10% -20%; background: radial-gradient(40% 38% at 52% 48%, rgba(70, 120, 230, .32), transparent 70%); pointer-events: none; }
.ch-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; margin: 0; padding: 0; }
.iv-stage { position: relative; width: 270px; height: 350px; perspective: 1100px; }
.iv-card { position: absolute; inset: 0; display: flex; flex-direction: column; gap: 16px; padding: 26px 22px 22px; border-radius: 24px; overflow: hidden;
  background: linear-gradient(155deg, rgba(255, 255, 255, .11), rgba(255, 255, 255, .025) 60%); border: 1px solid rgba(168, 198, 255, .22);
  box-shadow: 0 40px 90px -30px rgba(0, 0, 0, .85), 0 0 0 1px rgba(0, 0, 0, .2), inset 0 1px 0 rgba(255, 255, 255, .14);
  transform: rotateX(12deg) rotateY(-18deg) rotateZ(3deg); transform-style: preserve-3d; }
.iv-card::after { content: ""; position: absolute; inset: -1px; border-radius: inherit; border: 1.5px solid #8fb6ff; box-shadow: 0 0 40px rgba(110, 160, 255, .55), inset 0 0 30px rgba(110, 160, 255, .18); opacity: 0; }
${IV_WIDTHS.map((w) => `.iv-w${w} { width: ${w}%; }`).join(" ")}
.iv-b { display: block; height: 8px; border-radius: 5px; background: rgba(168, 198, 255, .2); }
.iv-b.r { margin-left: auto; } .iv-b.big { height: 12px; background: linear-gradient(90deg, #a8c6ff, #6ea0ff); margin-left: auto; }
.iv-top { display: flex; gap: 10px; align-items: center; margin-bottom: 12px; }
.iv-logo { flex: none; width: 32px; height: 32px; border-radius: 10px; display: grid; place-items: center; background: #f4f7ff; color: #0a1224; box-shadow: 0 6px 16px -6px rgba(140, 180, 255, .7); }
.iv-brand { font-weight: 600; font-size: 16px; letter-spacing: -.01em; color: #f4f7ff; }
.iv-hd { flex: 1; display: grid; gap: 7px; justify-items: end; padding-left: 10px; }
.iv-glare { position: absolute; inset: -40% -60%; background: linear-gradient(115deg, transparent 42%, rgba(255, 255, 255, .13) 48%, rgba(255, 255, 255, .04) 52%, transparent 58%); transform: translateX(-60%); pointer-events: none; }
.iv-row { position: relative; display: flex; align-items: center; gap: 12px; padding: 6px 8px; margin: 0 -8px; border-radius: 9px; }
.iv-row::before { content: ""; position: absolute; inset: 0; border-radius: inherit; background: rgba(110, 160, 255, .16); opacity: 0; }
.iv-total { display: flex; align-items: center; gap: 12px; margin-top: auto; padding-top: 16px; border-top: 1px dashed rgba(168, 198, 255, .25); }
.iv-scan { position: absolute; left: 0; right: 0; top: 64px; height: 2px; background: linear-gradient(90deg, transparent, #cfe0ff, transparent); box-shadow: 0 0 22px 7px rgba(110, 160, 255, .45); opacity: 0; }
.iv-badge { position: absolute; right: -26px; width: 54px; height: 54px; border-radius: 17px; display: grid; place-items: center; color: #fff;
  background: linear-gradient(140deg, #4a7fe6, #1e3a6e); border: 1px solid rgba(255, 255, 255, .18); box-shadow: 0 18px 36px -10px rgba(40, 90, 200, .9), inset 0 1px 0 rgba(255, 255, 255, .3); }
.iv-check { top: 70px; } .iv-code { top: 146px; right: -42px; }
.iv-face { position: absolute; left: -40px; bottom: -34px; width: 110px; height: 110px; border-radius: 50%; display: grid; place-items: center; color: #fff;
  background: radial-gradient(circle at 35% 30%, #23407a, #070d1d 75%); border: 1px solid rgba(168, 198, 255, .2); box-shadow: 0 24px 50px -14px rgba(0, 0, 0, .9); }
.iv-ring { position: absolute; inset: 6px; width: calc(100% - 12px); height: calc(100% - 12px); transform: rotate(-90deg); fill: none; stroke-width: 3; }
.iv-ring circle { stroke: rgba(168, 198, 255, .16); } .iv-ring .iv-arc { stroke: #a8c6ff; stroke-linecap: round; stroke-dasharray: 100; stroke-dashoffset: 0; filter: drop-shadow(0 0 4px rgba(140, 180, 255, .9)); }
.iv-fid, .iv-ok { grid-area: 1 / 1; display: grid; place-items: center; } .iv-ok { opacity: 0; color: #cfe0ff; }
/* The page's buttons feel alive (15 Dec 2026, the owner: "the buttons should feel alive when you move your cursor ... a
   quick shiny thing or the button gets bigger, but something more"): on hover or focus they lift and grow a little, glow,
   a shine sweeps across, and the icon moves forward; pressed, they sink back. Without motion: only the glow. */
.bzp .bz-go .btn { position: relative; overflow: hidden; isolation: isolate; }
.bzp .bz-go .btn::after { content: ""; position: absolute; inset: -2px; z-index: -1; background: linear-gradient(105deg, transparent 30%, rgba(255, 255, 255, .55) 48%, rgba(255, 255, 255, .1) 56%, transparent 70%); transform: translateX(-120%); pointer-events: none; }
.bzp .bz-go .btn.primary:hover, .bzp .bz-go .btn.primary:focus-visible { box-shadow: 0 0 0 1px rgba(168, 198, 255, .6), 0 14px 40px -6px rgba(90, 150, 255, .75), 0 0 60px -10px rgba(140, 180, 255, .8); }
.bzp .bz-go .btn.ghost:hover, .bzp .bz-go .btn.ghost:focus-visible { border-color: rgba(168, 198, 255, .55); box-shadow: 0 10px 30px -10px rgba(90, 150, 255, .55); }
@media (prefers-reduced-motion: no-preference) {
  .bzp .bz-go .btn { transition: transform .35s ${MS}, box-shadow .35s ${MS}, border-color .35s; }
  .bzp .bz-go .btn:hover, .bzp .bz-go .btn:focus-visible { transform: translateY(-3px) scale(1.04); }
  .bzp .bz-go .btn:active { transform: translateY(0) scale(.98); transition-duration: .1s; }
  .bzp .bz-go .btn:hover::after, .bzp .bz-go .btn:focus-visible::after { transform: translateX(120%); transition: transform .8s ${MS}; }
  .bzp .bz-go .btn .i { transition: transform .35s ${MS}; }
  .bzp .bz-go .btn:hover .i, .bzp .bz-go .btn:focus-visible .i { transform: translateX(3px); }
  .bzp .bz-go #pilot-open:hover .i, .bzp .bz-go #pilot-open:focus-visible .i { transform: translate(3px, -3px) rotate(-8deg); }
  .bzp .bz-go .btn.primary { animation: bz-breathe 3.2s ease-in-out infinite; }
  .bzp .bz-go .btn.primary:hover { animation: none; }
}
@keyframes bz-breathe { 0%, 100% { box-shadow: 0 8px 24px -8px rgba(90, 150, 255, .45); } 50% { box-shadow: 0 10px 34px -6px rgba(90, 150, 255, .75); } }
@media (max-width: 960px) { .bz-inv { min-height: 0; padding: 36px 0 64px; overflow: hidden; margin: 0 -16px; } }
@media (max-width: 520px) { .iv-stage { width: 236px; height: 306px; } .iv-card { padding: 22px 18px 18px; gap: 13px; } .iv-badge { width: 48px; height: 48px; border-radius: 15px; right: -22px; } .iv-code { right: -34px; top: 134px; } .iv-check { top: 62px; } .iv-face { width: 96px; height: 96px; left: -30px; bottom: -30px; } }
@media (prefers-reduced-motion: no-preference) {
  .iv-stage { animation: iv-float 7s ease-in-out infinite alternate; }
  .iv-scan { animation: iv-scan ${T} ${MS} infinite; }
  .iv-glare { animation: iv-glare ${T} ease-in-out infinite; }
  .iv-row::before { animation: iv-row ${T} ease-in-out infinite both; }
  .iv-d0::before { animation-delay: .3s; } .iv-d1::before { animation-delay: .62s; } .iv-d2::before { animation-delay: .94s; } .iv-d3::before { animation-delay: 1.26s; }
  .iv-check { animation: iv-pop1 ${T} ${MS} infinite both; }
  .iv-code { animation: iv-pop2 ${T} ${MS} infinite both; }
  .iv-ring .iv-arc { animation: iv-draw ${T} ${MS} infinite both; }
  .iv-fid { animation: iv-fid ${T} ease-in-out infinite both; }
  .iv-ok { animation: iv-ok ${T} ${MS} infinite both; }
  .iv-card::after { animation: iv-done ${T} ease-in-out infinite both; }
}
@keyframes iv-float { from { transform: translateY(6px); } to { transform: translateY(-8px); } }
@keyframes iv-scan { 0% { opacity: 0; transform: translateY(0); } 3% { opacity: 1; } 24% { opacity: 1; transform: translateY(200px); } 27%, 100% { opacity: 0; transform: translateY(200px); } }
@keyframes iv-glare { 0%, 76% { transform: translateX(-60%); } 92%, 100% { transform: translateX(60%); } }
@keyframes iv-row { 0%, 100% { opacity: 0; } 3%, 9% { opacity: 1; } 16% { opacity: 0; } }
@keyframes iv-pop1 { 0%, 28% { opacity: 0; transform: translateX(-24px) scale(.6); } 34% { opacity: 1; transform: translateX(4px) scale(1.06); } 38%, 94% { opacity: 1; transform: none; } 100% { opacity: 0; transform: translateX(-24px) scale(.6); } }
@keyframes iv-pop2 { 0%, 40% { opacity: 0; transform: translateX(-24px) scale(.6); } 46% { opacity: 1; transform: translateX(4px) scale(1.06); } 50%, 94% { opacity: 1; transform: none; } 100% { opacity: 0; transform: translateX(-24px) scale(.6); } }
@keyframes iv-draw { 0%, 54% { stroke-dashoffset: 100; } 72%, 96% { stroke-dashoffset: 0; } 100% { stroke-dashoffset: 100; } }
@keyframes iv-fid { 0%, 72% { opacity: 1; transform: none; } 76%, 96% { opacity: 0; transform: scale(.7); } 100% { opacity: 1; } }
@keyframes iv-ok { 0%, 73% { opacity: 0; transform: scale(.5); } 78% { opacity: 1; transform: scale(1.12); } 81%, 95% { opacity: 1; transform: none; } 100% { opacity: 0; } }
@keyframes iv-done { 0%, 74% { opacity: 0; } 80%, 94% { opacity: 1; } 100% { opacity: 0; } }
`;
