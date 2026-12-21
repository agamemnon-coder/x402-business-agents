// /trust, "How Purser uses AI" (21 Dec 2026, EU AI Act work): where Purser uses AI, what it may never do, how a person
// is told it is AI, who oversees it, how well it did on the eval records, and what happens when it goes wrong. One
// section of the trust page (./trust.ts), its own module so the page's other answers stay as they are. Every figure is
// one a committed record gives (test/trust-ai.test.ts holds each to its record); every link is to a file that exists
// or to a page of the site. Static markup only: no inline style, no script (the site's CSP).
import { esc, icon } from "./ui.js";
import { headHtml } from "./siteKit.js";
import { PURSER_CLOUD_URL } from "../ui/more.js";
import { hostileClaimText } from "./partners.js";

const REPO = "https://github.com/agamemnon-coder/x402-business-agents";
const doc = (path: string) => `${REPO}/blob/main/${path}`;

/** The section's anchor on /trust. */
export const TRUST_AI_ID = "how-purser-uses-ai";
/** The section's title, as the brief named it. */
export const TRUST_AI_TITLE = "How Purser uses AI";

/** One point of the section: a short heading, one or two sentences, and where it is held. */
export interface TrustAiPoint { id: string; icon: string; h: string; p: string; links: [string, string][] }

export const TRUST_AI_POINTS: readonly TrustAiPoint[] = [
  { id: "ai-where", icon: "bot", h: "Where it is used",
    p: "Claude models, made by Anthropic, read supplier invoices into fields, propose payments and write an advisory review beside a proposal; Ask Purser answers questions from the docs and the records, read-only. Purser trains no model, and no AI reads or sorts pilot requests.",
    links: [[doc("docs/compliance/ai-act-classification.md"), "Each AI feature, classified"], [doc("docs/compliance/ai-technical-documentation.md"), "The models per role"]] },
  { id: "ai-never", icon: "scan-face", h: "What it may never do",
    p: "Approve, pay, change a limit or change a supplier's bank details. Above your limit only a person's passkey approves, over the exact terms; just before paying, Purser's code checks that signature again.",
    links: [[doc("docs/compliance/ai-policy.md"), "The AI policy"], [doc("docs/assurance.md"), "Each rule with its code and tests"]] },
  { id: "ai-told", icon: "sparkles", h: "You are told when it is AI",
    p: "Ask Purser says you are chatting with an AI before your first question. Every answer, review and proposal says who wrote it, Claude or Purser's code, and AI-written text is also marked for programs: an x-ai-generated header, an ai_generated field, a data-ai-generated attribute.",
    links: [[`${PURSER_CLOUD_URL}ask`, "Ask Purser"], [doc("src/lib/aiMark.ts"), "The marks, in the code"]] },
  { id: "ai-oversight", icon: "shield-check", h: "A person oversees it",
    p: "The CFO signs the limits; one emergency stop refuses every agent payment and freezes every card; each agent has a speed limit that stops it on its own. Every proposal, refusal and approval is a row of a hash-chained audit log.",
    links: [[doc("docs/compliance/instructions-for-use.md"), "Instructions for use"], ["/security", "How approval works"]] },
  { id: "ai-measured", icon: "file-text", h: "How well it did, as measured",
    // The hostile-model line is the site's one wording of that record (./partners.ts hostileClaimText), computed from it.
    p: `On test cases, not production: the invoice-coding agent chose the right VAT code 68.6% of the time on Haiku and 91.4% on Sonnet, so a bookkeeper checks the coding. ${hostileClaimText()}`.trim(),
    links: [[doc("docs/agent-evals.md"), "The eval records"]] },
  { id: "ai-wrong", icon: "pause", h: "When it goes wrong",
    p: "A model incident, such as an agent fooled by a planted invoice or an answer from a model Purser did not ask for, is raised from the ledger and handled like any incident: the agent is switched off and Purser's code handles that work alone until a fix lands with its eval run. Report a problem privately through security.txt.",
    links: [[doc("docs/compliance/incident-response.md"), "Incident response"], ["/.well-known/security.txt", "security.txt"]] },
  { id: "ai-law", icon: "landmark", h: "Under the EU AI Act",
    p: "On our own reading, not reviewed by a lawyer: no prohibited practice, not high-risk, and the transparency duties of Art. 50 apply. The Act was amended by Regulation (EU) 2026/1744; its high-risk rules for Annex III systems apply from 2 December 2027.",
    links: [[doc("docs/compliance/ai-act-classification.md"), "The classification and its open points"]] },
];

/** The section's markup: a head and one card per point, with the trust page's own classes. */
export function trustAiHtml(): string {
  const cards = TRUST_AI_POINTS.map((x) => `<li class="sk-card" id="${esc(x.id)}"><h3><span class="i">${icon(x.icon, 18)}</span>${esc(x.h)}</h3><p>${esc(x.p)}</p><p class="l">${x.links.map(([href, label]) => `<a href="${esc(href)}">${esc(label)}</a>`).join("")}</p></li>`).join("");
  return `<section class="tr-sec" id="${TRUST_AI_ID}" aria-labelledby="tr-ai">${headHtml("AI", TRUST_AI_TITLE, "What the AI does, what it may never do, and how you are told it is AI.", "tr-ai")}
<ul class="tr-qs">${cards}</ul></section>`;
}
