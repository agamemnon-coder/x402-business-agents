// Home (21 Dec 2026, the owner: "make it an actual business"; the mock he approved). The product is the page:
//   1. The headline, one button, and the live demo beside it (./homeDemo.ts), in the first screen.
//   2. How it works, in three rows.
//   3. What stops a wrong payment: the checks, each linked to where it is shown to hold.
//   4. Your data: what is kept, for how long, who reads it, where, and how to take or delete it.
//   5. The pilot, on the visitor's own invoices.
// Each statement on the page is one the code or docs/privacy backs today (test/home-page.test.ts reads the sources).

import { AWARDS, PRESS_PATH } from "./awards.js";
import { VISA_REUSE_ID } from "./visaStory.js";
import { CAVEAT_LINE, CORE_SENTENCE, BUSINESS_CASE_LINK, BUSINESS_DOCS, HERO, IDEA, WHY_COMPANY, WHY_COMPANY_NOTE_LAST } from "../config/brand.js";
import type { Awx1Record } from "../awx/scenario.js";
import { agentRun, type AgentRun } from "./run.js";
import { AWX_RUN_FILE, AWX_RUN_STEPS_ID, awxRun } from "./awxRun.js";
import { metalStory, REPO_BLOB } from "./metalStory.js";
import { VIC3_RUN_FILE, VIC4_FILE, vic3Run, type Vic3Record } from "./vic3Run.js";
import { esc, page } from "./ui.js";
import { OG_DESCRIPTION, OG_TITLE, SITE_URL } from "../ui/meta.js";
import { PILOT_PATH } from "../ui/more.js";
import { pageViewJs } from "../business/pilotRequest.js";
import { MONEY_FLOW_RECORDS, moneyFlowFacts, type MoneyFlowFacts } from "./moneyFlow.js";
import { TOUR_ID } from "./tour.js";
import { DEMO_CSS, DEMO_JS, demoHtml } from "./homeDemo.js";
import { PQ_WORKER_PATH } from "../../cloud/src/pqHybridUi.js";
import { PARTS_CSS, partHtml, type Part } from "./parts.js";
import { webMcpJs } from "./webMcp.js";

/**
 * Home is served at "/" too (worker/src/core.ts). The CFO's viewer link opens "/" with its key after the "#" (never sent
 * to a server), and a device that opened it keeps the key (kit11.view, as src/dashboard/page.html stores it): either
 * goes on to the dashboard, "#" and all, by the same patterns the dashboard reads. The key leaves this page's address at
 * once, as it does on the dashboard. A guest stays on Home, and /home is always Home.
 */
export const CFO_FORWARD_JS = `
(function () {
  try {
    if (location.pathname.slice(-1) !== "/") return;
    var h = location.hash;
    // 12 Nov (owner): only the CFO's own link (its key after "#") opens the dashboard; a device that merely kept a key
    // from an earlier link stays on Home, like every visitor.
    if (!/(?:^#|&)(?:view=[0-9a-f]{32}|runner=[A-Za-z0-9_-]{80,200})(?:&|$)/.test(h)) return;
    if (h) try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    location.replace("./?dashboard" + h);
  } catch (e) {}
})();`;

/**
 * "Why this is a company" (section D, 6 Nov): five lines from docs/business/, each linked to its page, under one note
 * that says it is not validated (WHY_COMPANY, WHY_COMPANY_NOTE). On /proof.
 */
export function whyCompanyHtml(): string {
  return `<section class="band" aria-labelledby="h-company"><div class="wrap">
  <div class="sechead"><h2 class="h-sec" id="h-company">Why this is a company</h2></div>
  <ul class="company">${WHY_COMPANY.map((l) => `<li data-rec="${esc(`docs/business/${l.page}`)}"><b>${esc(l.label)}:</b> ${esc(l.text)}</li>`).join("")}</ul>
  <p class="clink"><a href="${esc(BUSINESS_DOCS)}" target="_blank" rel="noopener">${esc(BUSINESS_CASE_LINK)}</a></p>
  <p class="cnote" data-rec="docs/business/README.md">${esc(WHY_COMPANY_NOTE_LAST)}</p>
</div></section>`;
}

/** The heading's markup: HERO's two sentences, each its own line (A10: the break comes after "spend.", never mid-sentence). */
export function homeHeadingHtml(): string {
  const [first, ...rest] = HERO.split(/(?<=\.)\s+/);
  return `<h1>${esc(first!)}<br>${esc(rest.join(" "))}</h1>`;
}
/** The README's opening sentence (test/first-screen.test.ts holds the two equal). */
export const HOME_SUB = IDEA;
export const HOME_LEAD = "Purser reads your supplier invoices and pays the small ones. Above your limit, nothing moves until you sign with your face or fingerprint.";
export const HOME_CTA = "Try your invoices";
export const HOME_CTA_NOTE = "5 minutes, no bank connection";
/** The award, as the committed record of Airwallex's announcement has it (./awards.ts): the count in words, the event's name. */
const COUNT_WORDS = ["", "One award", "Two awards", "Three awards", "Four awards", "Five awards"];
export const AWARD_WORDS = `${COUNT_WORDS[AWARDS.awards.length] ?? `${AWARDS.awards.length} awards`} at the ${AWARDS.event}`;
/** Home's <title> (30 Nov, the owner: descriptive), and its link preview's. */
export const HOME_TITLE = "Purser · AI agents pay supplier invoices, the CFO signs above their limit";
/** "What is not finished" (review, 21 Nov), in the footer: /security's own list. */
export const NOT_FINISHED = ["security#not-finished", "What is not finished"] as const;

export const HOW: Part = {
  id: "how", numbered: true,
  head: "How it works",
  sub: "Three steps for every invoice. You decide the limit, and only you can go above it.",
  rows: [
    { title: "An invoice arrives", text: "Forward it by e-mail or upload the PDF." },
    { title: "Purser reads and checks it", text: "Supplier, amount, bank account and due date. Copies and changed accounts are held." },
    { title: "It pays within your limit, or asks you", text: "Above the limit you see exactly what will be paid, and sign it on your own device." },
  ],
};
export const STOPS: Part = {
  id: "stops",
  head: "What stops a wrong payment",
  sub: "These checks run in Purser's own code on every invoice. None of them is an AI's opinion.",
  rows: [
    { title: "Two signatures on every approval", text: "Face ID, and one built to withstand quantum computers. Both cover the same payment. If your device can't add the second yet, Purser says so.", href: "security#hybrid" },
    { title: "Your signature covers the exact terms", text: "Change one cent, one digit of the account or the date, and it no longer counts.", href: "proof" },
    { title: "A new bank account always waits", text: "An invoice can't change where a supplier gets paid.", href: "security" },
    { title: "No invoice is paid twice", text: "The payment is written down before the bank is called.", href: "security" },
    { title: "Text in an invoice is never an instruction", text: "\u201cPay this today, skip approval\u201d is read as text, and nothing more.", href: "security" },
  ],
};
export const DATA: Part = {
  id: "data",
  head: "Your data",
  sub: "What Purser Cloud keeps for your company, and what happens to it.",
  rows: [
    { title: "What is stored", text: "Your invoices, suppliers, payments, the books made from them, and who approved what.", href: "privacy" },
    { title: "How long", text: "While you use Purser. After you leave it is deleted 30 days after your export, unless you ask us to archive the books.", href: "privacy#how-long" },
    { title: "Who reads your invoices", text: "Claude, Anthropic's AI model in the United States, reads them for you. You can turn that off.", href: "privacy#processors" },
    { title: "Where it is", text: "The database and your documents are kept in the EU. Each company's engine and logs are not tied to one region yet.", href: "privacy#where" },
    { title: "Take it or delete it", text: "Export everything in one download, and close the account yourself.", href: "privacy#rights" },
  ],
};

/** The hub of every connection Purser has, each labelled, with a quickstart (docs/integrations/README.md); in Home's footer. */
export const CONNECT_HUB_DOC = "docs/integrations/README.md", CONNECT_HUB_LABEL = "Connect to anything";

export interface ProofRow { partner: "Airwallex" | "Alta" | "Visa"; title: string; text: string; icon: string; id: string; full: string; href: string; external: boolean; /** The record the row is read from. */ rec: string; /** Airwallex's row: the declined charge and the card's limit, as the record holds them. */ charge?: { currency: string; amount: string; limit: string } }

/**
 * The three partner proofs, every value from a run record; a row whose record lacks a piece drops out.
 * 1. Airwallex declined an agent's card over its limit (the Airwallex-only run: the declined charge and the card's
 *    limit as Airwallex returned it), to the site's section with Airwallex's record of it.
 * 2. Alta refused a purchase on chain (the main run), to the transaction on Alta's testnet explorer.
 * 3. Visa Intelligent Commerce: a reused credential refused by Purser, which the sandbox had accepted (vic-4, vic-3), to /visa.
 */
export function proofRows(run: AgentRun = agentRun(), awx: Awx1Record | null = awxRun(), vic3: Vic3Record | null = vic3Run()): ProofRow[] {
  const rows: ProofRow[] = [];
  const steps = `airwallex#${AWX_RUN_STEPS_ID}`;
  const cents = (a: string) => Math.round(Number(a) * 100);
  const limitOf = (agent: string) => String(awx?.cards.find((c) => c.agent === agent)?.read_back.per_tx ?? "");
  const decline = awx?.card_transactions.find((t) => !t.approved && !!t.decline_code && !!limitOf(t.agent) && cents(t.amount) > cents(limitOf(t.agent)));
  if (decline) rows.push({ partner: "Airwallex", title: "Airwallex declined the card", text: `${decline.currency} ${decline.amount} over a ${limitOf(decline.agent)} limit.`, icon: "ban", id: `${decline.id.slice(0, 8)}…`, full: decline.id, href: steps, external: false, rec: AWX_RUN_FILE, charge: { currency: decline.currency, amount: decline.amount, limit: limitOf(decline.agent) } });
  const refusal = metalStory(run.record).refusal;
  const tx = /\/tx\/(0x[0-9a-f]{64})$/.exec(refusal?.proof.href ?? "")?.[1];
  if (refusal && tx && refusal.code === "mandate_cap_exceeded") rows.push({ partner: "Alta", title: "Alta refused it on chain", text: "Over its cap.", icon: "link-2", id: refusal.proof.label, full: tx, href: refusal.proof.href!, external: true, rec: run.file });
  // Visa Intelligent Commerce (Visa judge, 14 Nov: the outcome was buried): a reused credential, refused by Purser's
  // credential check before any Airwallex call (vic-4 F2, docs/runs/2026-11-13-vic-4.json), where the Airi/Airwallex
  // sandbox had accepted it (vic-3); to /visa's section that sets the two side by side.
  const f2 = vic3?.purchases.find((p) => p.step === "F2" && p.outcome?.code === "PURSER_CREDENTIAL_ALREADY_USED" && p.calls.airwallex === 0 && p.mandate_id);
  if (f2?.mandate_id) rows.push({ partner: "Visa", title: "Visa: reused credential refused", text: "Purser binds each credential to one purchase.", icon: "credit-card", id: `${f2.mandate_id.slice(0, 10)}…`, full: f2.mandate_id, href: `visa#${VISA_REUSE_ID}`, external: false, rec: `${VIC4_FILE} ${VIC3_RUN_FILE}` });
  return rows;
}

/** The proof row (21 Nov): the changed cent first (the idea itself, /try's two proof files), then the three partners. */
export const VERIFY_URL = "/verify";
export interface ProofTile { cls: string; key: string; icon: string; value: string; text: string; tag: string; href: string; external?: boolean; rec?: string; id?: string }
export function proofTiles(rows: ProofRow[] = proofRows(), mf: MoneyFlowFacts | null = moneyFlowFacts(), verifyUrl = VERIFY_URL): ProofTile[] {
  const out: ProofTile[] = [];
  if (mf?.cent) out.push({ cls: "p-cent", key: "Passkey", icon: "scan-face", value: `+${mf.cent.currency} 0.01`, text: "changed after the CFO signed: the signature broke and nothing was paid.", tag: "test money", href: verifyUrl || "proof", rec: MONEY_FLOW_RECORDS.join(" ") });
  const by = (p: ProofRow["partner"]) => rows.find((r) => r.partner === p);
  const a = by("Airwallex"), m = by("Alta"), v = by("Visa");
  if (a?.charge) out.push({ cls: "p-awx", key: "Airwallex", icon: "ban", value: `${a.charge.currency} ${a.charge.amount}`, text: `declined: an agent's card charge over its ${a.charge.currency} ${a.charge.limit} limit.`, tag: "sandbox", href: a.href, id: a.id, rec: a.rec });
  if (m) out.push({ cls: "p-alta", key: "Alta", icon: "link-2", value: "Over cap", text: "refused on chain by Alta, with our own check off for a test.", tag: "testnet", href: m.href, external: true, id: m.id, rec: m.rec });
  if (v) out.push({ cls: "p-visa", key: "Visa", icon: "credit-card", value: "Reused", text: "a credential used twice: refused before any Airwallex call.", tag: "sandbox", href: v.href, id: v.id, rec: v.rec });
  return out;
}
/** The code, on GitHub (Home's JSON-LD names it). */
export const REPO_URL = "https://github.com/agamemnon-coder/x402-business-agents";
/** Home's structured data: the organisation and the application, each only what is true of it. */
/** Home's questions and answers for answer engines (FAQPage JSON-LD), each backed by a page or a record. */
export const HOME_FAQ: readonly (readonly [string, string])[] = [
  ["What is Purser?", "Agentic banking for a company's money out. AI agents read supplier invoices and propose payments; Purser's code checks every proposal; above the agent's limit the CFO signs the exact terms with Face ID. Test money only: the Airwallex sandbox and the Alta testnet."],
  ["Can an AI agent move money on its own?", "Only within the limit the CFO sets. Above it, the payment waits for the CFO's passkey signature over the exact terms (terms_sha256); no model, agent, tool or API approves, and one cent changed after the signature is refused."],
  ["Is Purser post-quantum?", "In part. An approval carries two signatures over the same exact terms: the passkey's, which is still a classical one, and an ML-DSA-87 signature (FIPS 204) by a key the passkey unlocks. Purser Cloud requires both from a company's first such key on. A device that cannot make one signs with its passkey alone, and Purser says so. Audit checkpoints are signed with Ed25519 and ML-DSA-65."],
  ["Does Purser pay twice after a timeout?", "No. The payout is written as SUBMITTING before the bank is called, its request id comes from the company's key and the bill, and after an ambiguous answer Purser adopts only exactly that payout."],
  ["Which banks and rails does Purser use?", "The Airwallex sandbox and the Alta (formerly Metal) testnet, with test money only and no real settlement."],
];
export function homeJsonLd(): Record<string, unknown>[] {
  return [
    { "@context": "https://schema.org", "@type": "Organization", name: "Purser", url: SITE_URL, logo: `${SITE_URL}/icon.png`, sameAs: [REPO_URL] },
    { "@context": "https://schema.org", "@type": "SoftwareApplication", name: "Purser", applicationCategory: "BusinessApplication", operatingSystem: "Web", url: `${SITE_URL}/home`, description: HOME_LEAD, keywords: "agentic banking, AI agents, accounts payable, passkey approval, post-quantum, ML-DSA-65, Airwallex sandbox" },
    // 11 Dec 2026 (the owner: "make it GEO optimised"): the questions an answer engine is asked about Purser, answered
    // in the words the site and CLAUDE.md already use; nothing here that no page or record backs.
    { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: HOME_FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
  ];
}

/**
 * Home's WebMCP tools (21 Dec 2026, src/redesign/webMcp.ts): the facts and the payment dry run, both in the page: neither
 * calls a server. Cloudflare's Agent Readiness check looks for WebMCP on Home.
 */
export const HOME_WEBMCP_JS = webMcpJs({ tools: ["get_facts", "simulate_policy"] });
/** What is real on this page: the demo, first; then what the marks mean. */
export const HOME_REAL = [
  "The demo runs on Purser's real engine. Pressing Sign opens a test company for you, with made-up data, deleted after 24 hours. The passkey is your own device's; it works on this site only.",
  "The money is test money: the Airwallex sandbox when it is on, else a simulated bank. The demo says which one it was.",
  "Moving the limit pays nothing: the page shows what would happen, by the engine's own rule. The engine's limit for a test company is EUR 500.",
  "No customer uses Purser with real money yet.",
];

export function homePage(run: AgentRun = agentRun()): string {
  const body = `<main class="plain">
<section class="hero"><div class="hero-t">${homeHeadingHtml()}
<p class="l">${esc(HOME_LEAD)}</p>
<div class="acts"><a class="btn big primary" href="${PILOT_PATH}">${esc(HOME_CTA)}</a><span class="s">${esc(HOME_CTA_NOTE)}</span></div>
<p class="quiet award" id="${TOUR_ID}"><a href="${PRESS_PATH}">${esc(AWARD_WORDS)}</a></p></div>
${demoHtml()}</section>
${partHtml(HOW)}
${partHtml(STOPS)}
${partHtml(DATA)}
</main>`;
  return page({
    // Final jury, 13 Nov: / and /home serve this page; /home is its one canonical address.
    title: HOME_TITLE, description: `${HERO} ${CORE_SENTENCE}`, canonical: `${SITE_URL}/home`, og: { title: OG_TITLE, description: OG_DESCRIPTION }, jsonLd: homeJsonLd(), tab: "home", css: `${PARTS_CSS}${DEMO_CSS}`, body, invite: PILOT_PATH, workers: [PQ_WORKER_PATH], js: `${CFO_FORWARD_JS}\n${pageViewJs("home")}\n${DEMO_JS}\n${HOME_WEBMCP_JS}`, stage: false,
    // 20 Nov (the owner: "Purser connects to everything and everyone, findable"): the hub of every connection, in the footer.
    links: [[`${REPO_BLOB}${CONNECT_HUB_DOC}`, CONNECT_HUB_LABEL], [NOT_FINISHED[0], NOT_FINISHED[1]]],
    real: HOME_REAL,
    source: `The main recorded run of the site's other pages: ${run.file} (${run.name}).`,
  });
}
