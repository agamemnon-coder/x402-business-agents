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

import { TRY_FULL_URL, esc, icon } from "./ui.js";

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

/** The live demo of it (cloud/src/try/agentsScene.ts), on the full demo's page. */
export const A2A_DEMO_HREF = `${TRY_FULL_URL}?v=1#agents`;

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
