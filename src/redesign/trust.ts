// /trust (16 Dec 2026, the owner: "what can we add for European companies", after a Dutch fintech director said privacy
// and data matter most): the questions a buyer's privacy, security and procurement people ask first, each answered in
// one or two lines with a link to where it is held: the /privacy and /security pages, the compliance records, the code.
// It repeats nothing those pages hold in full; it routes to them. What is not done yet is said on the page, in the same
// place as what is (CLAUDE.md: never claim a figure or a control no committed record shows). One script since 20 Dec
// 2026: the network ground behind the header (./netGround.ts, src/ui/netGlobe.ts); the answers are links only.
import { esc, icon, page } from "./ui.js";
import { KIT_CSS, headHtml, heroHtml } from "./siteKit.js";
import { NET_GROUND_CSS, NET_GROUND_JS, netGroundHtml } from "./netGround.js";
import { LEAVE_GRACE_DAYS } from "./privacy.js";
import { PRESS_EMAIL } from "./press.js";

export const TRUST_PATH = "/trust";
const REPO = "https://github.com/agamemnon-coder/x402-business-agents";
const doc = (path: string) => `${REPO}/blob/main/${path}`;
/** Anthropic's own page on what the Claude API keeps (read 16 Dec 2026). */
export const ANTHROPIC_RETENTION_URL = "https://platform.claude.com/docs/en/manage-claude/api-and-data-retention";

/** One question a buyer asks, Purser's answer, and where the answer is held. */
export interface TrustAnswer { id: string; icon: string; q: string; a: string; links: [string, string][] }

export const TRUST_ANSWERS: readonly TrustAnswer[] = [
  { id: "where", icon: "globe", q: "Where is our data stored?",
    a: "In the EU. Purser Cloud keeps a company's books in its database in western Europe and its documents in a store under EU jurisdiction (Cloudflare D1 and R2). Durable Objects and Cloudflare's logs are not pinned to a region yet.",
    links: [["/privacy#where", "Where data lives"], [doc("docs/privacy/data-inventory.md"), "The data inventory"]] },
  { id: "ai-train", icon: "sparkles", q: "Does the AI train on our invoices?",
    a: "No. Purser reads invoices with Claude through Anthropic's API, which is not used to train models without the customer's permission, and by default does not keep prompts or answers once the answer is returned (content flagged by Anthropic's safety systems can be kept up to two years). The invoice text does pass through Anthropic in the United States while it is read: see the open points below.",
    links: [[ANTHROPIC_RETENTION_URL, "Anthropic: API and data retention"], ["/privacy#processors", "Who processes what"]] },
  { id: "ai-pay", icon: "scan-face", q: "Can the AI pay on its own?",
    a: "Not above your limit. There, only a person's passkey (Face ID) approves, signing the exact amount, payee and account; just before paying, Purser checks that signature again, and one cent changed is refused. No model, agent, tool or API can approve.",
    links: [["/security", "How approval works"], [doc("docs/assurance.md"), "Each rule with the code that enforces it"]] },
  { id: "who", icon: "building-2", q: "Who else processes our data?",
    a: "Every outside service Purser's code calls is in one register: what it receives, where, how critical it is and how it would be replaced. Optional ones (bookkeeping, chat alerts, sign-in providers) only when your company switches them on.",
    links: [["/privacy#processors", "The processors"], [doc("docs/compliance/third-parties.md"), "The full register"]] },
  { id: "out", icon: "download", q: "Can we take our data out, and have it deleted?",
    a: `Yes, by yourselves. An owner exports everything (Settings, Your data) and can end the company in the console; ${LEAVE_GRACE_DAYS} days later Purser deletes its books, unless you ask to keep them.`,
    links: [["/privacy#rights", "Your rights, built in"], [doc("docs/compliance/retention.md"), "Retention"]] },
  { id: "sign", icon: "file-text", q: "What do we sign?",
    a: "A pilot agreement and a data processing agreement (GDPR Art. 28). Both are published as templates, so your legal team can read them before the first call. A pilot runs on test money only.",
    links: [[doc("docs/compliance/templates/dpa.md"), "The DPA template"], [doc("docs/compliance/templates/pilot-agreement.md"), "The pilot agreement"]] },
  { id: "ai-act", icon: "landmark", q: "Where does Purser stand under the EU AI Act?",
    a: "Not a prohibited practice and, on our reading, not high-risk: the AI proposes and a person decides above the limit. The classification, the AI policy and the impact assessment are published.",
    links: [[doc("docs/compliance/ai-act-classification.md"), "The classification"], [doc("docs/compliance/ai-impact-assessment.md"), "The impact assessment"]] },
  { id: "security", icon: "shield-check", q: "How is it secured, and how do we report a problem?",
    a: "Passkeys for every sign-in and approval, post-quantum signatures beside the classical ones, a tenant id on every query, and webhooks that only ask. A security problem goes privately to the address in security.txt.",
    links: [["/security", "Security"], ["/.well-known/security.txt", "security.txt"]] },
];

/** What is not done yet, said plainly; each line is a gap the compliance records also show. */
export const TRUST_OPEN: readonly string[] = [
  "No GDPR Chapter V transfer mechanism is recorded yet for the services outside the EU, Anthropic included (docs/compliance/transfers.md).",
  "Claude does not run through an EU region yet.",
  "The DPA and these answers have not been reviewed by a lawyer.",
  "No ISO 27001 or SOC 2 certification: the controls are mapped, not audited.",
  "Test money only: Purser runs in sandboxes and on a testnet, with no customers yet.",
];

const CSS = `${KIT_CSS}${NET_GROUND_CSS}
main.sk.pr-trust { padding-bottom: 72px; }
.pr-trust > .wrap > .tr-sec:first-child { margin-top: 8px; }
.tr-sec { margin-top: 56px; }
.tr-qs { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; margin: 0; padding: 0; list-style: none; }
.tr-qs > li { padding: 20px 22px; border-radius: 18px; }
.tr-qs h3 { display: flex; gap: 10px; align-items: center; margin: 0 0 8px; font-size: 17px; letter-spacing: -.01em; }
.tr-qs h3 .i { color: var(--sk-pale); flex: none; }
.tr-qs p { margin: 0 0 10px; line-height: 1.55; font-size: 15px; }
.tr-qs .l { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 14px; }
.tr-open { margin: 0; padding: 18px 22px 18px 40px; border-radius: 18px; line-height: 1.55; }
.tr-open li + li { margin-top: 6px; }
.tr-ask { margin-top: 24px; color: var(--muted); font-size: 14.5px; }
`;

export function trustPage(): string {
  const qs = TRUST_ANSWERS.map((x) => `<li class="sk-card" id="${esc(x.id)}"><h3><span class="i">${icon(x.icon, 18)}</span>${esc(x.q)}</h3><p>${esc(x.a)}</p><p class="l">${x.links.map(([href, label]) => `<a href="${esc(href)}">${esc(label)}</a>`).join("")}</p></li>`).join("");
  const hero = heroHtml({ eyebrow: "Trust", h1: "The questions your privacy and security team will ask.", lead: "Where the data lives, what the AI may and may not do, what you sign, and what is not done yet. Each answer links to where it is held.", actions: [{ href: "/privacy", label: "Privacy", primary: true, icon: "lock" }, { href: "/security", label: "Security", icon: "shield-check" }] });
  const body = `<main class="sk pr-trust">${netGroundHtml(hero, "Trust")}<div class="wrap">
<section class="tr-sec" aria-labelledby="tr-qs">${headHtml("Answers", "In short", "", "tr-qs")}
<ul class="tr-qs">${qs}</ul></section>
<section class="tr-sec" aria-labelledby="tr-open">${headHtml("Not done yet", "Open points, said plainly", "", "tr-open")}
<ul class="tr-open sk-card">${TRUST_OPEN.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
<p class="tr-ask">${esc("A question your team needs answered in writing:")} <a href="mailto:${esc(PRESS_EMAIL.replace("press@", "max@"))}">${esc(PRESS_EMAIL.replace("press@", "max@"))}</a> · <a href="/business#pilot">${esc("Request a pilot")}</a></p></section>
</div></main>`;
  return page({
    title: "Trust", path: TRUST_PATH, tab: null, css: CSS, body, js: NET_GROUND_JS, stage: false, flow: { invite: false },
    description: "Purser for a buyer's privacy and security team: where data lives (the EU), what the AI may and may not do, what you sign (DPA, pilot agreement), the EU AI Act, and what is not done yet.",
    source: "Source: src/redesign/trust.ts, from docs/compliance (transfers, third parties, DPA, AI Act) and the /privacy and /security pages.",
    real: ["Real: what the code and the compliance records hold today. Test money only; no customers yet; not reviewed by a lawyer."],
  });
}
