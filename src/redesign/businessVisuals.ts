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
export const BUSINESS_HEAD = "See which supplier invoices your team can safely automate.";
export const BUSINESS_LINE = "A 30-day pilot in the sandbox, on test money: your team measures how many checks it still does by hand, and the time they take.";
/** The question the page asked from 21 Nov; now only in the page's description for search and link previews. */
export const BUSINESS_QUESTION = "Would you trust an AI agent with your company's money?";

/** The four agents of a payables run (src/ap/), each what it does, in the order a supplier invoice meets them. */
export const CHAIN: readonly { key: string; name: string; does: string; icon: string }[] = [
  { key: "reader", name: "Reader", does: "Reads the invoice into fields", icon: "file-text" },
  { key: "checker", name: "Checker", does: "Checks the supplier, the bank account, whether it was paid before", icon: "shield-check" },
  { key: "coder", name: "Coder", does: "Codes the ledger account and the VAT", icon: "receipt" },
  { key: "payer", name: "Payer", does: "Proposes the payment and its route", icon: "wallet" },
];

/** The chain as a live panel (the hero's): the four agents in turn, Purser's code at the limit, the CFO's Face ID above it. */
export function chainPanelHtml(icon: (name: string, size?: number) => string, esc: (s: string) => string): string {
  const step = (c: (typeof CHAIN)[number], i: number) => `<li class="ch-s ch-${c.key}" data-i="${i}"><span class="ch-i">${icon(c.icon, 18)}</span><span class="ch-w"><b>${esc(`${c.name} agent`)}</b><small>${esc(c.does)}</small></span><span class="ch-ok">${icon("circle-check", 16)}</span></li>`;
  return `<div class="pn bz-chain">
  <div class="pn-top"><span class="pn-k">${icon("agent", 14)}${esc("A payables run")}</span><span class="pn-tag">${esc("How it runs · sandbox")}</span></div>
  <ol class="ch">${CHAIN.map(step).join("")}</ol>
  <div class="ch-gate"><span class="ch-gl"></span><span class="ch-gt">${icon("lock", 14)}${esc("Purser's code holds the limit")}</span><span class="ch-gl"></span></div>
  <div class="ch-cfo"><span class="ch-ring">${icon("scan-face", 26)}</span><span><b>${esc("Above it: the CFO's Face ID")}</b><small>${esc("signs SHA-256 of the exact terms; a cent changed after it is refused")}</small></span></div>
</div>`;
}

const MS = "cubic-bezier(.2, .7, .2, 1)";
export const CHAIN_CSS = `
/* The payables chain (./businessVisuals.ts): four agents lit in turn, a pulse down the line, the gate, the CFO's Face ID. */
.bz-chain ol.ch { position: relative; list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.bz-chain ol.ch::before { content: ""; position: absolute; left: 21px; top: 20px; bottom: 20px; width: 1px; background: linear-gradient(180deg, transparent, color-mix(in srgb, #6ea0ff 50%, transparent), transparent); }
.bz-chain ol.ch::after { content: ""; position: absolute; left: 18px; top: 20px; width: 7px; height: 7px; border-radius: 50%; background: #a8c6ff; box-shadow: 0 0 14px 3px rgba(110, 160, 255, .6); opacity: 0; }
.ch-s { position: relative; display: grid; grid-template-columns: 44px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 8px 12px 8px 0; border-radius: 14px; }
.ch-s::before { content: ""; position: absolute; inset: 0 0 0 -8px; border-radius: 14px; border: 1px solid color-mix(in srgb, #6ea0ff 30%, transparent); background: color-mix(in srgb, #6ea0ff 7%, transparent); opacity: 0; }
.ch-i { position: relative; width: 44px; height: 44px; border-radius: 13px; display: grid; place-items: center; color: #a8c6ff; background: radial-gradient(circle at 30% 25%, #1e3a6e, var(--bg)); border: 1px solid var(--glass-line); }
.ch-w { position: relative; display: grid; gap: 2px; min-width: 0; } .ch-w b { font-weight: 500; font-size: 14.5px; } .ch-w small { font-size: 12.5px; color: var(--muted); }
.ch-ok { position: relative; color: #6ea0ff; }
.ch-gate { display: grid; grid-template-columns: 1fr auto 1fr; gap: 10px; align-items: center; margin: 14px 0 0; }
.ch-gl { height: 1px; background: linear-gradient(90deg, transparent, color-mix(in srgb, #a8c6ff 60%, transparent), transparent); }
.ch-gt { display: inline-flex; align-items: center; gap: 7px; padding: 5px 12px; border-radius: 999px; border: 1px solid color-mix(in srgb, #a8c6ff 40%, transparent); font: 500 11.5px/1.2 var(--mono); letter-spacing: .06em; text-transform: uppercase; color: #a8c6ff; }
.ch-cfo { margin-top: 14px; display: grid; grid-template-columns: 56px minmax(0, 1fr); gap: 14px; align-items: center; padding: 12px; border-radius: 16px; border: 1px solid color-mix(in srgb, #6ea0ff 35%, transparent); background: linear-gradient(120deg, color-mix(in srgb, #1e3a6e 55%, transparent), transparent); }
.ch-cfo > span:last-child { display: grid; gap: 3px; } .ch-cfo b { font-weight: 500; } .ch-cfo small { font-size: 12.5px; color: var(--muted); }
.ch-ring { position: relative; width: 56px; height: 56px; border-radius: 50%; display: grid; place-items: center; color: #fff; background: radial-gradient(circle, #1e3a6e, var(--bg) 70%); }
.ch-ring::before { content: ""; position: absolute; inset: -3px; border-radius: 50%; border: 2px solid transparent; border-top-color: #a8c6ff; border-right-color: color-mix(in srgb, #6ea0ff 60%, transparent); }
@media (prefers-reduced-motion: no-preference) {
  .bz-chain ol.ch::after { animation: ch-pulse 8s ${MS} infinite; }
  .ch-s::before { animation: ch-lit 8s ease-in-out infinite both; }
  .ch-s .ch-ok { animation: ch-tick 8s ease-in-out infinite both; }
  .ch-s[data-i="1"]::before, .ch-s[data-i="1"] .ch-ok { animation-delay: 1.2s; } .ch-s[data-i="2"]::before, .ch-s[data-i="2"] .ch-ok { animation-delay: 2.4s; } .ch-s[data-i="3"]::before, .ch-s[data-i="3"] .ch-ok { animation-delay: 3.6s; }
  .ch-ring::before { animation: ch-spin 2.6s linear infinite; }
  .ch-cfo { animation: ch-cfo 8s ease-in-out infinite both; }
}
@keyframes ch-pulse { 0% { opacity: 0; transform: translateY(0); } 6% { opacity: 1; } 56% { opacity: 1; transform: translateY(230px); } 62%, 100% { opacity: 0; transform: translateY(230px); } }
@keyframes ch-lit { 0%, 100% { opacity: 0; } 6%, 18% { opacity: 1; } 30% { opacity: 0; } }
@keyframes ch-tick { 0% { opacity: .25; transform: scale(.8); } 10%, 92% { opacity: 1; transform: none; } 100% { opacity: .25; transform: scale(.8); } }
@keyframes ch-spin { to { transform: rotate(360deg); } }
@keyframes ch-cfo { 0%, 52% { opacity: .55; transform: translateY(6px); } 62%, 94% { opacity: 1; transform: none; } 100% { opacity: .55; transform: translateY(6px); } }
`;
