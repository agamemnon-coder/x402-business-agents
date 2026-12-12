// Agent to agent (12 Dec 2026, the owner): one extra block on Home and on /try, under the core message, which stays as
// it is (the CFO signs the exact terms with Face ID; one changed cent and the signature no longer matches). It says only
// what the code does (docs/security/agent-passport.md, src/agentpass/):
//   - the passport: the CFO's spending limits, signed once with a passkey, carried by the agent (passportCore.ts);
//   - whoever the agent pays checks a spend against it on Purser's one counter, across every receiver; over a limit the
//     answer is needs_cfo and the CFO signs the exact terms (checkSpend; cloud/src/agentPass.ts);
//   - Know Your Agent: the company's signed card (purser.agent-kya/v1);
//   - the open protocols: an Agentic Commerce Protocol allowance only from a checked spend, one per reservation
//     (interop.ts acpSpend), and the A2A agent card Purser publishes (cloud/src/discovery.ts, src/redesign/forAgents.ts).
//     "Works with", never "partner of": no partnership exists;
//   - the company's signatures are composite, Ed25519 + ML-DSA-65 (src/crypto/compositeSig.ts);
//   - test money only.
// One source for the words of every page that shows them (Home, the site's own /try, and the live /try of Purser Cloud,
// cloud/src/tryPage.ts); each page draws them in its own styles (no new font, image or script).
// This module is in the Purser Cloud Worker's bundle (the live /try): it imports nothing that reads files (./ui.js only).

import { esc, icon } from "./ui.js";

/** The repository's blob address (the same as ./metalStory.ts REPO_BLOB, which reads files and stays out of the Worker). */
const REPO_BLOB = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/";

export const A2A_ID = "agent-to-agent";
export const A2A_EYEBROW = "Agent to agent";
export const A2A_HEAD = "Agents pay agents. The CFO's limits go with them.";
export interface A2aPoint { key: string; icon: string; title: string; text: string }
export const A2A_POINTS: readonly A2aPoint[] = [
  { key: "passport", icon: "scan-face", title: "Agent passport", text: "The CFO signs an agent's spending limits once with Face ID: per payment, per day and per month. The agent carries it." },
  { key: "check", icon: "arrow-left-right", title: "Checked by whoever it pays", text: "A shop, a supplier's system or another company's agent checks each spend against the passport. Within the limits it goes, counted once across every receiver. Over a limit, the CFO is asked and signs the exact terms with Face ID." },
  { key: "kya", icon: "file-check", title: "Know Your Agent", text: "A card the company signs: who owns the agent, its limits and its status." },
  { key: "protocols", icon: "link-2", title: "Works with open protocols", text: "OpenAI and Stripe's Agentic Commerce Protocol (one allowance per checked spend) and the A2A agent card." },
];
export const A2A_FINE = "Post-quantum signatures (Ed25519 + ML-DSA-65) on passports, receipts and KYA cards. Test money only.";
/** The guide for AI agents on this site (worker/src/core.ts serves /for-agents). */
export const A2A_AGENTS_HREF = "for-agents";
export const A2A_AGENTS_LABEL = "For agents";
export const A2A_DOC = "docs/security/agent-passport.md";
export const A2A_DOC_HREF = `${REPO_BLOB}${A2A_DOC}`;
export const A2A_DOC_LABEL = "How agent passports work";

const point = (p: A2aPoint, iconCls: string) => `<li class="a2a-${p.key}"><span class="${iconCls}">${icon(p.icon, 20)}</span><b>${esc(p.title)}</b><p>${esc(p.text)}</p></li>`;

/** Home's part (src/redesign/home.ts): its eyebrow, one heading, four tiles on Home's card surface, the fine line, two links. */
export function a2aHomeHtml(): string {
  return `<section class="e-a2a" id="${A2A_ID}" aria-labelledby="h-a2a"><div class="wrap">
  <p class="eyebrow">${esc(A2A_EYEBROW)}</p>
  <h2 class="e-h" id="h-a2a">${esc(A2A_HEAD)}</h2>
  <ul class="a2a">${A2A_POINTS.map((p) => point(p, "a2a-i")).join("")}</ul>
  <p class="a2a-fine">${icon("shield-check", 16)}<span>${esc(A2A_FINE)}</span></p>
  <div class="e-more"><a class="btn big" href="${A2A_AGENTS_HREF}">${icon("bot", 18)}${esc(A2A_AGENTS_LABEL)}${icon("arrow-right", 18)}</a><a class="btn big ghost" href="${esc(A2A_DOC_HREF)}" target="_blank" rel="noopener">${icon("external-link", 18)}${esc(A2A_DOC_LABEL)}</a></div>
</div></section>`;
}

/** Home's styles for it: the tiles on Home's one card surface (home.ts), two across from 760 px; calm, nothing moves. */
export const A2A_HOME_CSS = `
/* Agent to agent (12 Dec 2026): four tiles, two across; the passport's tile lit like Purser's step in the AI flow. */
ul.a2a { list-style: none; margin: 48px 0 0; padding: 0; display: grid; gap: 16px; }
@media (min-width: 760px) { ul.a2a { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; } }
ul.a2a > li { position: relative; display: grid; grid-template-columns: 44px minmax(0, 1fr); column-gap: 16px; row-gap: 6px; align-content: start; padding: 24px; border: 1px solid var(--border); border-radius: 20px; background: linear-gradient(180deg, color-mix(in srgb, var(--accent) 4%, var(--surface)), var(--surface)); box-shadow: var(--hi), 0 1px 2px rgba(16, 24, 40, .05), 0 24px 48px -36px rgba(0, 0, 0, .5); }
ul.a2a > li.a2a-passport { border: 1.5px solid transparent; background: linear-gradient(var(--surface), var(--surface)) padding-box, linear-gradient(135deg, var(--accent), var(--a-support)) border-box; }
ul.a2a .a2a-i { grid-row: 1 / span 2; width: 44px; height: 44px; border-radius: 13px; display: grid; place-items: center; background: var(--accent-soft); color: var(--accent); }
ul.a2a > li.a2a-passport .a2a-i { background: var(--text); color: var(--bg); }
ul.a2a b { align-self: center; font-size: 18px; font-weight: 740; letter-spacing: -.01em; line-height: 1.3; }
ul.a2a p { margin: 0; font-size: 15px; line-height: 1.55; color: var(--muted); }
p.a2a-fine { margin: 24px 0 0; display: flex; align-items: flex-start; gap: 8px; font-size: 14px; line-height: 1.5; color: var(--muted); max-width: 60em; }
p.a2a-fine svg { color: var(--accent); flex: none; margin-top: 2px; }
@media (max-width: 520px) { ul.a2a > li { padding: 18px; column-gap: 14px; } ul.a2a b { font-size: 17px; } }
`;

/** /try's part (src/try/try.html, at __TRY_A2A__): the same words in /try's own styles, after "Or change the world". */
export function a2aTryHtml(): string {
  return `<section class="worlds a2a" id="${A2A_ID}" aria-labelledby="a2a-h">
    <div class="kicker">${esc(A2A_EYEBROW)}</div>
    <h2 id="a2a-h">${esc(A2A_HEAD)}</h2>
    <ul class="a2a-grid">${A2A_POINTS.map((p) => point(p, "a2a-ic")).join("")}</ul>
    <p class="a2a-fine">${esc(A2A_FINE)}</p>
    <div class="quick a2a-links"><a class="qbtn" href="${A2A_AGENTS_HREF}">${esc(A2A_AGENTS_LABEL)}</a><a class="qbtn" href="${esc(A2A_DOC_HREF)}" target="_blank" rel="noopener">${esc(A2A_DOC_LABEL)}</a></div>
  </section>`;
}

/**
 * The live /try's part (cloud/src/tryPage.ts, 12 Dec 2026): the same words, under the hands-on demo (after its <main>,
 * which the page's script redraws per screen), in classes of its own on the site's tokens. Its links are absolute, to
 * the site: the page is served on the site's /try and on purser-try's own address.
 */
export function a2aLiveTryHtml(siteOrigin: string): string {
  return `<section class="a2l" id="${A2A_ID}" aria-labelledby="a2l-h"><div class="a2l-in">
<p class="a2l-k">${esc(A2A_EYEBROW)}</p>
<h2 id="a2l-h">${esc(A2A_HEAD)}</h2>
<ul class="a2l-g">${A2A_POINTS.map((p) => point(p, "a2l-i")).join("")}</ul>
<p class="a2l-f">${icon("shield-check", 16)}<span>${esc(A2A_FINE)}</span></p>
<p class="a2l-l"><a href="${esc(`${siteOrigin}/${A2A_AGENTS_HREF}`)}">${esc(A2A_AGENTS_LABEL)}</a><a href="${esc(A2A_DOC_HREF)}" target="_blank" rel="noopener">${esc(A2A_DOC_LABEL)}</a></p>
</div></section>`;
}

/** Its styles, in the live /try's one nonce style: glass tiles on the site's tokens, two across from 760 px; nothing moves. */
export const A2A_LIVE_TRY_CSS = `
/* Agent to agent (12 Dec 2026; src/redesign/agentToAgent.ts): under the hands-on demo. */
.a2l { position: relative; z-index: 1; padding: 8px var(--gut, 16px) 72px; }
.a2l-in { max-width: 1040px; margin: 0 auto; padding-top: 48px; border-top: 1px solid var(--border); }
.a2l-k { margin: 0 0 10px; font: 600 12.5px/1.4 var(--mono, ui-monospace, monospace); letter-spacing: .16em; text-transform: uppercase; color: var(--accent); }
.a2l h2 { margin: 0; font-size: clamp(26px, 3.2vw, 38px); line-height: 1.12; letter-spacing: -.03em; max-width: 20em; }
.a2l-g { list-style: none; margin: 32px 0 0; padding: 0; display: grid; gap: 14px; }
@media (min-width: 760px) { .a2l-g { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; } }
.a2l-g > li { display: grid; grid-template-columns: 44px minmax(0, 1fr); column-gap: 16px; row-gap: 6px; align-content: start; padding: 22px; border: 1px solid var(--glass-line, var(--border)); border-radius: 20px; background: var(--glass, var(--surface)); box-shadow: var(--hi, none), 0 24px 48px -36px rgba(0, 0, 0, .5); }
.a2l-g > li.a2a-passport { border-color: color-mix(in srgb, var(--accent) 55%, var(--border)); }
.a2l-i { grid-row: 1 / span 2; width: 44px; height: 44px; border-radius: 13px; display: grid; place-items: center; background: var(--accent-soft); color: var(--accent); }
.a2l-g b { align-self: center; font-size: 17px; font-weight: 700; letter-spacing: -.01em; line-height: 1.3; }
.a2l-g p { margin: 0; font-size: 15px; line-height: 1.55; color: var(--muted); }
.a2l-f { margin: 22px 0 0; display: flex; align-items: flex-start; gap: 8px; font-size: 14px; line-height: 1.5; color: var(--muted); }
.a2l-f svg { color: var(--accent); flex: none; margin-top: 2px; }
.a2l-l { margin: 18px 0 0; display: flex; flex-wrap: wrap; gap: 10px; }
.a2l-l a { display: inline-flex; align-items: center; min-height: 48px; padding: 0 20px; border-radius: 999px; border: 1px solid var(--glass-line, var(--border)); background: var(--glass, var(--surface)); color: var(--text); font-weight: 600; text-decoration: none; }
.a2l-l a:hover, .a2l-l a:focus-visible { border-color: var(--accent); }
@media (max-width: 520px) { .a2l-g > li { padding: 18px; column-gap: 14px; } .a2l-l a { flex: 1 1 100%; justify-content: center; } }
`;
