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
// One source for the words of the pages that show them (Home and the site's own /try); each page draws them in its own
// styles (no new font, image or script). The live /try (cloud/src/tryPage.ts) runs the demo itself since 12 Dec 2026
// (cloud/src/try/agentsScene.ts). It imports nothing that reads files (./ui.js only).

import { esc, icon } from "./ui.js";

/** The repository's blob address (the same as ./metalStory.ts REPO_BLOB, which reads files and stays out of the Worker). */
const REPO_BLOB = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/";

export const A2A_ID = "agent-to-agent";
export const A2A_EYEBROW = "Agent to agent";
export const A2A_HEAD = "Agents pay agents. The CFO's limits go with them.";
export interface A2aPoint { key: string; icon: string; title: string; text: string }
export const A2A_POINTS: readonly A2aPoint[] = [
  { key: "passport", icon: "scan-face", title: "Agent passport", text: "The CFO signs an agent's spending limits once with Face ID: per payment, per day and per month. The agent carries it." },
  { key: "check", icon: "arrow-left-right", title: "Checked by whoever it pays", text: "Whoever it pays checks each spend. Within the limits it goes, counted once across every receiver. Over a limit, the CFO signs the exact terms with Face ID." },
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

/** Home's part (src/redesign/home.ts), small since 13 Dec 2026 (the owner: "keep the A2A block small, as an extra"): one
 * glass card, its eyebrow and heading beside the four points in small type, the fine line and two quiet links. */
export function a2aHomeHtml(): string {
  return `<section class="e-a2a" id="${A2A_ID}" aria-labelledby="h-a2a"><div class="wrap"><div class="a2a-card">
  <div class="a2a-top"><p class="eyebrow">${esc(A2A_EYEBROW)}</p>
  <h2 class="a2a-h" id="h-a2a">${esc(A2A_HEAD)}</h2>
</div>
  <ul class="a2a">${A2A_POINTS.map((p) => point(p, "a2a-i")).join("")}</ul>
  <p class="a2a-fine">${icon("shield-check", 15)}<span>${esc(A2A_FINE)}</span></p>
  <p class="a2a-links"><a href="${A2A_AGENTS_HREF}">${icon("agent", 16)}${esc(A2A_AGENTS_LABEL)}${icon("arrow-right", 14)}</a><a href="${esc(A2A_DOC_HREF)}" target="_blank" rel="noopener">${esc(A2A_DOC_LABEL)}${icon("external-link", 14)}</a></p>
</div></div></section>`;
}

/** Home's styles for it: one card, calm, nothing moves. */
export const A2A_HOME_CSS = `
/* Agent to agent (13 Dec 2026): small, an extra under the story; the four points in small type. */
main.ent section.e-a2a { padding: 24px 0 56px; background-image: none; }
.a2a-card { display: grid; gap: 20px 48px; padding: 28px; border-radius: 22px; border: 1px solid var(--glass-line); background: var(--glass); box-shadow: var(--hi); -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px); }
@media (min-width: 960px) { .a2a-card { grid-template-columns: minmax(0, 4fr) minmax(0, 7fr); grid-template-areas: "top pts" "links pts" "fine fine"; } .a2a-top { grid-area: top; } ul.a2a { grid-area: pts; } p.a2a-fine { grid-area: fine; } p.a2a-links { grid-area: links; align-self: start; } }
.a2a-top .eyebrow { margin-bottom: 10px; }
h2.a2a-h { margin: 0; font-size: clamp(22px, 2.2vw, 28px); line-height: 1.2; letter-spacing: -.02em; }
p.a2a-links { margin: 0; display: flex; flex-wrap: wrap; gap: 0 18px; }
p.a2a-links a { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; color: var(--accent); font-size: 14.5px; text-decoration: none; }
p.a2a-links a:hover { text-decoration: underline; text-underline-offset: 3px; }
ul.a2a { list-style: none; margin: 0; padding: 0; display: grid; gap: 18px 28px; }
@media (min-width: 640px) { ul.a2a { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
ul.a2a > li { display: grid; grid-template-columns: 28px minmax(0, 1fr); column-gap: 10px; row-gap: 3px; align-content: start; }
ul.a2a .a2a-i { grid-row: 1 / span 2; width: 28px; height: 28px; border-radius: 8px; display: grid; place-items: center; background: var(--accent-soft); color: var(--accent); }
ul.a2a .a2a-i svg { width: 15px; height: 15px; }
ul.a2a b { align-self: center; font-size: 14.5px; font-weight: 500; }
ul.a2a p { margin: 0; font-size: 13.5px; line-height: 1.5; color: var(--muted); }
p.a2a-fine { margin: 0; display: flex; align-items: flex-start; gap: 8px; font-size: 13px; line-height: 1.5; color: var(--faint); }
p.a2a-fine svg { color: var(--accent); flex: none; margin-top: 2px; }
@media (max-width: 520px) { .a2a-card { padding: 20px 16px; } }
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
