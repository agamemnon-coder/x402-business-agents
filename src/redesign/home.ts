// Home (13 Dec 2026, the owner after his reference video: "keep the globe; after it the page scrolls clean and rich;
// remove the old stuff"):
//   1. The hero, as it was: Purser Cloud for companies, "AI agents spend. You sign off.", the idea, three figures from
//      the evidence wall, Try it, the film and the pilot, the finalist line, post-quantum; the globe beside it.
//   2. The story (./homeStory.ts): 01 the run, 02 the passport, 03 one cent, each with a live panel read from its record;
//      then the three numbers, large.
//   3. Agent to agent, small, as an extra (./agentToAgent.ts); a line with Ask Purser, the design-partner link and the
//      judge tour's start.
//   4. The pilot's invitation (src/ui/siteFlow.ts), then the footer with "What's real?" and "What is not finished".
// Cut on 13 Dec 2026, each still on the site: the integrations band (/docs and the hub), "Works where your AI already
// works" (Purser Cloud's /connect-ai), the four agents' tiles (/agents, /try/negotiate), the proof row (/proof) and the
// judge tour's map (its bar still runs from /judge). Every id, amount and date is read from the run records.

import { HOME_PREMIUM_CSS } from "../ui/premium.js";
import { VISA_REUSE_ID } from "./visaStory.js";
import { FILM_URL, CAVEAT_LINE, CHAIN_TEST, CORE_SENTENCE, HOME_PARTNER_HREF, designPartnerHtml, BUSINESS_CASE_LINK, BUSINESS_DOCS, HERO, IDEA, WHY_COMPANY, WHY_COMPANY_NOTE_LAST } from "../config/brand.js";
import type { Awx1Record } from "../awx/scenario.js";
import { agentRun, type AgentRun } from "./run.js";
import { AWX_RUN_FILE, AWX_RUN_STEPS_ID, awxRun } from "./awxRun.js";
import { metalStory, REPO_BLOB } from "./metalStory.js";
import { heroDemoFacts } from "./heroDemo.js";
import { VIC3_RUN_FILE, VIC4_FILE, vic3Run, type Vic3Record } from "./vic3Run.js";
import { esc, icon, MAIN_RUN_REAL, page, TRY_URL } from "./ui.js";
import { OG_DESCRIPTION, OG_TITLE, SITE_URL } from "../ui/meta.js";
import { PURSER_CLOUD_URL } from "../ui/more.js";
import { MONEY_FLOW_RECORDS, moneyFlowFacts, type MoneyFlowFacts } from "./moneyFlow.js";
import { TOUR_ID, TOUR_START_HREF } from "./tour.js";
import { HERO_WAVE_CSS, HERO_WAVE_HTML, HERO_WAVE_JS, WORKFLOW_RECORD } from "./heroWave.js";
import { A2A_HOME_CSS, a2aHomeHtml } from "./agentToAgent.js";
import { STORY_CSS, storyFacts, storyHtml } from "./homeStory.js";

/** The hub of every connection Purser has, each labelled, with a quickstart (docs/integrations/README.md); in Home's footer. */
export const CONNECT_HUB_DOC = "docs/integrations/README.md", CONNECT_HUB_LABEL = "Connect to anything";

const CSS = `/* Home, 13 Dec 2026: the hero, the story, agent to agent; on an 8 px grid, 1120 px wide, neutral greys and one accent; one heading per part. */
main.ent .wrap { max-width: 1120px; }
main.ent section { padding: 104px 0; }
main.ent section + section { border-top: 0; background-image: linear-gradient(90deg, transparent, var(--border) 18%, var(--border) 82%, transparent); background-size: 100% 1px; background-repeat: no-repeat; }
.eyebrow { margin: 0 0 14px; font: 600 12.5px/1.4 var(--mono); letter-spacing: .16em; text-transform: uppercase; color: var(--accent); }
.eyebrow:not(.cloud)::before { content: ""; display: inline-block; width: 22px; height: 1px; margin-right: 12px; vertical-align: .3em; background: linear-gradient(90deg, transparent, currentColor); }
.e-cen .eyebrow:not(.cloud)::after { content: ""; display: inline-block; width: 22px; height: 1px; margin-left: 12px; vertical-align: .3em; background: linear-gradient(90deg, currentColor, transparent); }
.e-h { margin: 0; font-size: clamp(30px, 3.6vw, 48px); line-height: 1.06; font-weight: 760; letter-spacing: -.035em; max-width: 20em; background: linear-gradient(180deg, var(--text) 40%, color-mix(in srgb, var(--text) 74%, var(--bg))) 0 0 / 100% 1.06em repeat-y; -webkit-background-clip: text; background-clip: text; color: transparent; }
.e-sub { margin: 14px 0 0; font-size: 18px; line-height: 1.5; color: var(--muted); max-width: 36em; }
.e-cen { text-align: center; } .e-cen .e-h, .e-cen .e-sub { margin-left: auto; margin-right: auto; }
.btn.big { height: 54px; font-size: 16.5px; padding: 0 24px; gap: 8px; }
.btn.ghost:hover { border-color: color-mix(in srgb, var(--accent) 55%, var(--glass-line)); }

/* 1. The hero (11 Dec 2026, the owner: "take the example away; the demo and /try show what happens; it is our business
   card"): the words, three figures and three buttons on the left; the network over a dotted Earth on the right
   (src/ui/netGlobe.ts, mounted by src/redesign/heroWave.ts). */
main.ent section.e-hero { position: relative; padding: 88px 0 80px; overflow: hidden; }
/* The product card in a frame of its own: a pane of glass, lit from below. */
.e-hero .wrap { position: relative; display: grid; gap: 40px; align-items: center; }
.e-hero .wf { width: 100%; max-width: 500px; justify-self: center; }
@media (min-width: 1040px) { .e-hero .wrap { grid-template-columns: minmax(0, 660px); } main.ent section.e-hero { padding: 72px 0 96px; min-height: min(88vh, 860px); display: flex; align-items: center; } main.ent section.e-hero > .wrap { width: 100%; } }
.e-biz { align-items: center; } .e-partner a { color: var(--accent); font-weight: 650; text-decoration: none; display: inline-flex; align-items: center; min-height: 44px; }
.e-hero p.cloud { margin: 0 0 22px; display: inline-flex; align-items: center; gap: 12px; padding: 0; border: 0; background: none; box-shadow: none; font: 500 13px/1.3 Inter, system-ui, sans-serif; letter-spacing: .02em; text-transform: none; color: var(--muted); }
.e-hero p.cloud::before { content: ""; width: 28px; height: 1px; border-radius: 0; background: linear-gradient(90deg, transparent, var(--accent)); box-shadow: none; }
.e-hero p.pqline { margin: 14px 0 0; display: flex; align-items: center; gap: 8px; font-size: 13.5px; color: var(--muted); } .e-hero p.pqline svg { color: var(--accent); flex: none; }
.e-hero .h-hero { font-size: clamp(42px, 5.6vw, 64px); line-height: 1.06; letter-spacing: -.04em; font-weight: 790; } .e-hero .h-hero span { display: block; padding-bottom: .1em; margin-bottom: -.06em; }
@media (min-width: 1040px) { .e-hero .h-hero { font-size: clamp(52px, 4.6vw, 68px); } .e-hero .h-hero span { white-space: nowrap; } .e-hero .h-hero span + span { white-space: normal; max-width: 13em; } }
.e-hero .h-hero span + span { background: var(--grad-text); -webkit-background-clip: text; background-clip: text; color: transparent; }
.e-hero .what { margin: 22px 0 0; font-size: 19.5px; line-height: 1.5; color: var(--muted); max-width: 30em; }
.e-hero p.finalist a { color: inherit; text-decoration: underline; text-underline-offset: 3px; display: inline-flex; align-items: center; min-height: 44px; vertical-align: middle; } /* a 44 px tap target (pages check) */
/* A fact, not an endorsement (30 Nov, the owner): plain text, no logo. */
.e-hero p.finalist { margin: 18px 0 0; font-size: 14px; line-height: 1.4; color: var(--muted); letter-spacing: .01em; }
.e-tourgo { margin-top: 28px; }
/* 13 Dec 2026 (the owner: the silk behind the globe): the strands run through the hero; a soft shade of the ground under
   the words keeps them easy to read where a strand crosses. */
.e-hero .copy { position: relative; }
.e-hero .copy::before { content: ""; position: absolute; inset: -90px -140px -70px -160px; z-index: -1; pointer-events: none; background: radial-gradient(closest-side, color-mix(in srgb, var(--bg) 78%, transparent), color-mix(in srgb, var(--bg) 40%, transparent) 60%, transparent); }
/* The hierarchy (Max, 21 Nov): Try the one primary, the film the clear secondary, Pilot a quiet text link. */
.ctas .btn.pilot { background: none; border-color: transparent; box-shadow: none; padding: 0 10px; color: var(--muted); }
.ctas .btn.pilot:hover { color: var(--text); border-color: transparent; transform: none; }
.ctas .btn.pilot .i { transition: transform .2s ease; } .ctas .btn.pilot:hover .i { transform: translateX(3px); }
.ctas { margin: 32px 0 0; display: flex; flex-wrap: wrap; gap: 12px; }
.reassure { margin: 16px 0 0; display: flex; align-items: center; gap: 8px; font-size: 14.5px; color: var(--muted); }
.reassure .i { color: var(--ok); }
@media (prefers-reduced-motion: no-preference) {
  .e-hero .copy > * { animation: h-up .7s cubic-bezier(.2, .7, .2, 1) both; }
  .e-hero .copy > :nth-child(2) { animation-delay: .06s; } .e-hero .copy > :nth-child(3) { animation-delay: .12s; } .e-hero .copy > :nth-child(4) { animation-delay: .18s; } .e-hero .copy > :nth-child(5) { animation-delay: .24s; } .e-hero .copy > :nth-child(6) { animation-delay: .3s; }
  .e-hero .wf { animation: h-card 1s cubic-bezier(.2, .7, .2, 1) .1s both; }
}
@keyframes h-up { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
@keyframes h-card { from { opacity: 0; transform: translateY(24px) scale(.98); } to { opacity: 1; transform: none; } }
.hf-note { margin: 12px 0 0; font-size: 13.5px; color: var(--faint); }
.hf-note a { color: var(--accent); display: inline-flex; align-items: center; min-height: 44px; }

.st-end { padding: 8px 0 0; }
.st-more { margin: 0; display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 22px; font-size: 14.5px; color: var(--muted); }
.st-more p { margin: 0; display: inline-flex; align-items: center; gap: 6px; }
.st-more a { color: var(--accent); text-decoration: none; display: inline-flex; align-items: center; gap: 6px; min-height: 44px; }
.st-more a:hover { text-decoration: underline; text-underline-offset: 3px; }

@media (max-width: 640px) {
  main.ent section { padding: 64px 0; } main.ent section.e-hero { padding: 22px 0 48px; }
  /* A phone (Max, 21 Nov): a compact hero, Try large, the other two small side by side, the Workflow card early. */
  .e-hero .wrap { gap: 28px; }
  .e-hero p.cloud { margin-bottom: 14px; padding: 5px 11px; font-size: 11px; letter-spacing: .14em; }
  .e-hero .h-hero { font-size: clamp(34px, 9.6vw, 40px); }
  .e-hero .what { margin: 14px 0 0; font-size: 16px; line-height: 1.45; }
  ul.hstats { margin-top: 16px; } ul.hstats b { font-size: 24px; }
  .ctas { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; margin-top: 18px; }
  .ctas .btn { width: 100%; justify-content: center; }
  .ctas .btn.primary { grid-column: 1 / -1; }
  .ctas .btn.ghost { height: 44px; min-height: 44px; padding: 0 10px; font-size: 14.5px; gap: 6px; }
  main.ent .e-hero .ctas .btn.ghost { min-height: 44px; }
  .reassure { margin-top: 12px; font-size: 13.5px; }
  .e-sub { font-size: 16.5px; }
  .e-hero::before { inset: -10% -40% auto 20%; height: 60%; opacity: .7; }
  .e-more .btn { flex: 1 1 100%; justify-content: center; min-width: 0; max-width: 100%; white-space: normal; height: auto; min-height: 54px; padding-top: 12px; padding-bottom: 12px; text-align: center; line-height: 1.25; }
}

`;

/**
 * Home is served at "/" too (worker/src/core.ts). The CFO's viewer link opens "/" with its key after the "#" (never sent
 * to a server), and a device that opened it keeps the key (kit11.view, as src/dashboard/page.html stores it): either
 * goes on to the dashboard, "#" and all, by the same patterns the dashboard reads. The key leaves this page's address at
 * once, as it does on the dashboard. A guest stays on Home, and the Home tab (/home) is always Home.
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

const JS = `${CFO_FORWARD_JS}
(function () {
  // "What's real?" (the card's note) opens the footer's fold of the same name.
  var real = document.getElementById("real");
  var open = function () { if (real) real.open = true; };
  if (location.hash === "#real") open();
  document.querySelectorAll("[data-real]").forEach(function (a) { a.addEventListener("click", open); });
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

/**
 * Home's heading (13 Dec 2026, site v2; the owner: "Home written for CFOs, one line"): what Purser does for the CFO, in a
 * CFO's words. HERO stays the brand's line (the film, the link preview, the README).
 */
export const HOME_LINE = "AI pays your invoices. You approve the big ones with Face ID.";
/** The three benefits under it (site v2): time, never paying wrong, control. Each one is what the code does. */
export const HOME_BENEFITS: { icon: string; title: string; text: string }[] = [
  { icon: "clock", title: "Save hours", text: "Agents read each supplier invoice, check it and prepare the payment." },
  { icon: "shield-check", title: "Never pay wrong", text: "Duplicates, changed bank details and one changed cent are stopped before money moves." },
  { icon: "scan-face", title: "Stay in control", text: "Above your limit nothing is paid until you approve the exact terms with Face ID." },
];
export const BENEFITS_CSS = `.benefits { list-style: none; margin: 26px 0 0; padding: 0; display: grid; gap: 12px; grid-template-columns: repeat(3, minmax(0, 1fr)); max-width: 980px; }
.benefits li { display: grid; gap: 6px; align-content: start; padding: 16px 18px; border-radius: 18px; background: color-mix(in srgb, var(--surface) 62%, transparent); border: 1px solid color-mix(in srgb, #6ea0ff 22%, transparent); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); }
.benefits .b-t { display: flex; align-items: center; gap: 10px; color: var(--text); font-size: 17px; }
.benefits .b-t .i { color: #a8c6ff; flex: none; }
:root[data-theme="light"] .benefits .b-t .i { color: #2f6fe0; }
.benefits p { margin: 0; color: var(--muted); font-size: 15px; line-height: 1.45; }
@media (max-width: 760px) { .benefits { grid-template-columns: minmax(0, 1fr); gap: 8px; } .benefits li { padding: 12px 14px; } }`;
export const benefitsHtml = () => `<ul class="benefits">${HOME_BENEFITS.map((b) => `<li><span class="b-t">${icon(b.icon, 18)}${esc(b.title)}</span><p>${esc(b.text)}</p></li>`).join("")}</ul>`;

/** The heading's markup: HOME_LINE's two sentences, each its own line (A10: the break comes between sentences, never mid-sentence). */
export function homeHeadingHtml(): string {
  const [first, ...rest] = HOME_LINE.split(/(?<=\.)\s+/);
  return `<h1 class="h-hero"><span>${esc(first!)}</span> <span>${esc(rest.join(" "))}</span></h1>`;
}
/**
 * The idea in one sentence (15 Nov, Founder's and Judges' Choice: one sharp idea, understood in 10 seconds). The same
 * sentence opens the README (test/first-screen.test.ts holds the two equal).
 */
export const HOME_SUB = IDEA;
/**
 * The one sentence under the heading, on every screen (30 Nov, the owner, on phones; 2 Dec, site audit: on a wide screen
 * too, the clearer sentence, and it says test money above the fold). HOME_SUB stays the README's opening sentence.
 */
// 11 Dec 2026 (the owner: "take Test money only out of the description"): test money is said on the cent's tile and in the
// footer's "What's real?".
// 13 Dec 2026, site v2: the heading now says the CFO's part, so this sentence says the rest, plainly.
export const HOME_SUB_PHONE = "Purser's AI agents read, check and pay supplier invoices within the limit you set. Above it, nothing moves until you approve.";
/**
 * A fact the owner confirmed (30 Nov): Purser is a finalist of the hackathon. Said as it is, in words: no logo, no
 * endorsement, no ranking beyond "finalist".
 */
export const FINALIST_LINE = "Finalist · Airwallex Agentic Banking Hackathon";
/** Home's <title> (30 Nov, the owner: descriptive), and its link preview's. */
export const HOME_TITLE = "Purser · AI agents pay supplier invoices, the CFO signs above their limit";
/** Purser Cloud first (the owner, 20 Nov); 21 Nov (Max: "it's for companies in general"), not only finance teams; the
 * owner's concept (21 Nov): "PURSER CLOUD · FOR COMPANIES", in capitals by its style. */
// 11 Dec 2026 (the owner: "agentic banking and post-quantum must be clearly in it"; then: "not a blue tag over the
// title"): what Purser is, said first, as plain small type; post-quantum has its own line under the buttons (PQ_LINE).
/** The post-quantum line under the buttons: what /v1/engine/passkey/pq/start enforces (cloud/src/engine/routes.ts): once
 * a company binds an ML-DSA-65 key, every approval needs both signatures over the same terms. */
export const PQ_LINE = "Post-quantum ready: bind an ML-DSA-65 key and every approval needs it as well as Face ID.";
export const CLOUD_EYEBROW = "Agentic banking for companies";
/**
 * The hero's three buttons (the owner's concept, 21 Nov: "clear Try / Demo / Pilot actions"): the hands-on demo
 * (TRY_URL, the one primary), the film, and the three steps to a pilot on this page. The judge tour's button
 * (src/redesign/tour.ts) moved to the judge tour's own part, under its map.
 */
export const TOUR_BUTTON = "Start the judge tour";
export const START = "Try it";
export const WATCH_BUTTON = "Watch the demo";
// 13 Dec 2026, site v2 (the owner: a "Free pilot" CTA): the pilot is the one primary button; the demo and the film follow.
export const PILOT_CTA = "Start a free pilot";
/** "What is not finished" (review, 21 Nov), in Home's footer: /security's own list. */
export const NOT_FINISHED = ["security#not-finished", "What is not finished"] as const;
// Site audit, 20 Nov (finding 6.3): a short sandbox disclosure beside the buttons.
export const SANDBOX_NOTE = "Sandbox demo: test money, no real settlement.";
/** The line under the buttons, with /try/sign in the bundle or not (both keys kept for the callers). */
export const REASSURE = { sign: SANDBOX_NOTE, world: SANDBOX_NOTE } as const;
/** The link in the card's note: it opens the footer's fold of the same name. */
export const WHATS_REAL = "What's real?";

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
/**
 * How to start (Max, 21 Nov: "'Try a pilot': what a long, boring page… The steps need to be prettier; it's the small
 * details"): three steps, an icon and one line each, one link each (the pilot adds the design-partner link). As Purser
 * Cloud works today (cloud/src/console.ts, docs/cloud.md): /try makes a test company that the sweep deletes after 24 hours
 * (cloud/src/try/sweep.ts); "Try as guest" opens the demo company read only, with no passkey and no e-mail (POST
 * /v1/auth/guest); a pilot company is created by Purser (POST /v1/admin/tenants), which hands over a starter key; its
 * owner makes a passkey at #/start. The deployment runs on test money; no customer is claimed.
 */
export const PILOT_BUTTON = "Run a pilot";
/** Purser Cloud's console on its test-money deployment: the demo company as a guest, and a new company's first run. */
export const CLOUD_GUEST_URL = `${PURSER_CLOUD_URL}#/guest`;
export const CLOUD_SETUP_URL = `${PURSER_CLOUD_URL}#/start`;
export interface StartStep { icon: string; title: string; text: string; tag: string; links: { href: string; label: string; external?: boolean }[]; pilot?: boolean }
export const START_STEPS: readonly StartStep[] = [
  { icon: "zap", title: "Try it now", text: "Your own test company: an agent proposes, you sign with a passkey.", tag: "2 minutes · deleted after 24 h", links: [{ href: TRY_URL, label: "Open /try" }] },
  { icon: "layout-dashboard", title: "Explore the console", text: "Purser Cloud with its demo company, as a guest. No sign-up.", tag: "Read only", links: [{ href: CLOUD_GUEST_URL, label: "Open the console", external: true }] },
  { icon: "rocket", title: PILOT_BUTTON, text: "We set up your company and send a starter key; you add your passkey.", tag: "Test money · no real payments yet", links: [{ href: CLOUD_SETUP_URL, label: "Have a starter key?", external: true }], pilot: true },
];
/**
 * The route from Home to /business (Max, 21 Nov: "a clearly visible route from Home to the commercial value
 * proposition", not only More and the footer): one button under the three steps, where the pilot is; outside the hero.
 */
export const BUSINESS_HREF = "business";

/**
 * "Ask Purser" (the owner, 20 Nov): a chat on Purser Cloud at /ask, built there; Home only links it, no chat code here.
 */
export const ASK_URL = `${PURSER_CLOUD_URL}ask`;
export const ASK_LABEL = "Ask Purser";

/** The code, on GitHub (Home's JSON-LD names it). */
export const REPO_URL = "https://github.com/agamemnon-coder/x402-business-agents";
/** Home's structured data: the organisation and the application, each only what is true of it. */
/** Home's questions and answers for answer engines (FAQPage JSON-LD), each backed by a page or a record. */
export const HOME_FAQ: readonly (readonly [string, string])[] = [
  ["What is Purser?", "Agentic banking for a company's money out. AI agents read supplier invoices and propose payments; Purser's code checks every proposal; above the agent's limit the CFO signs the exact terms with Face ID. Test money only: the Airwallex sandbox and the Alta testnet."],
  ["Can an AI agent move money on its own?", "Only within the limit the CFO sets. Above it, the payment waits for the CFO's passkey signature over the exact terms (terms_sha256); no model, agent, tool or API approves, and one cent changed after the signature is refused."],
  ["Is Purser post-quantum?", PQ_LINE + " In hybrid mode the ledger's checkpoints are signed with Ed25519 and ML-DSA-65 (FIPS 204)."],
  ["Does Purser pay twice after a timeout?", "No. The payout is written as SUBMITTING before the bank is called, its request id comes from the company's key and the bill, and after an ambiguous answer Purser adopts only exactly that payout."],
  ["Which banks and rails does Purser use?", "The Airwallex sandbox and the Alta (formerly Metal) testnet, with test money only and no real settlement."],
];
export function homeJsonLd(): Record<string, unknown>[] {
  return [
    { "@context": "https://schema.org", "@type": "Organization", name: "Purser", url: SITE_URL, logo: `${SITE_URL}/icon.png`, sameAs: [REPO_URL] },
    { "@context": "https://schema.org", "@type": "SoftwareApplication", name: "Purser", applicationCategory: "BusinessApplication", operatingSystem: "Web", url: `${SITE_URL}/home`, description: HOME_SUB_PHONE, keywords: "agentic banking, AI agents, accounts payable, passkey approval, post-quantum, ML-DSA-65, Airwallex sandbox" },
    // 11 Dec 2026 (the owner: "make it GEO optimised"): the questions an answer engine is asked about Purser, answered
    // in the words the site and CLAUDE.md already use; nothing here that no page or record backs.
    { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: HOME_FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
  ];
}

/**
 * opts.trySign: the bundle also carries /try/sign (TRY_SIGN_ENABLED); the buttons are the same either way.
 * opts.verifyUrl: /verify, once the site serves it ("" points the cent's tile at /proof).
 */
const dayMonth = (iso: string) => (iso ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(iso)) : "");

export function homePage(run: AgentRun = agentRun(), opts: { trySign?: boolean; partnerUrl?: string; verifyUrl?: string } = {}): string {
  const awx = awxRun(), facts = heroDemoFacts(awx);
  const story = storyFacts();
  const partner = opts.partnerUrl ?? HOME_PARTNER_HREF;
  const body = `<main class="ent">
<section class="e-hero">${HERO_WAVE_HTML}<div class="wrap">
  <div class="copy">
    <p class="eyebrow cloud">${esc(CLOUD_EYEBROW)}</p>
    ${homeHeadingHtml()}
    <p class="what">${esc(HOME_SUB_PHONE)}</p>
    ${benefitsHtml()}
    <div class="ctas"><a class="btn primary big pilot-go" href="${BUSINESS_HREF}#pilot">${esc(PILOT_CTA)}${icon("arrow-right", 18)}</a><a class="btn big ghost start" href="${TRY_URL}">${esc(START)}${icon("arrow-right", 16)}</a><a class="btn big ghost film" href="${esc(FILM_URL)}" target="_blank" rel="noopener">${icon("play", 16)}${esc(WATCH_BUTTON)}</a></div>
    <p class="finalist">${esc(FINALIST_LINE)} · <a href="trust">${esc("Trust Center")}</a> · <a href="#real" data-real>${esc(WHATS_REAL)}</a></p>
  </div>
</div></section>
${storyHtml(story)}
${a2aHomeHtml()}
<div class="wrap st-end" id="${TOUR_ID}"><div class="st-more"><p>${esc("Questions first?")} <a href="${esc(ASK_URL)}" target="_blank" rel="noopener">${esc(ASK_LABEL)}${icon("external-link", 14)}</a></p>${partner ? designPartnerHtml(partner) : ""}<p><a href="${esc(TOUR_START_HREF)}" data-tour-start>${icon("route", 16)}${esc(TOUR_BUTTON)}</a></p></div></div>
</main>`;
  // The full list behind "What's real?": the story's run and its refusal, the passport's figures, the hero's figures.
  const real = [
    "Purser Cloud's public deployment (purser-try.max-31b.workers.dev) runs on test money. As a guest its console shows a demo company made from demo data, read only; a pilot company is created by Purser and set up with the starter key it hands over. No customer uses it yet.",
    ...(story ? [`The run and the one-cent change (01 and 03): walk ${story.walk.run} of ${WORKFLOW_RECORD} (${story.walk.day}), the public /try on an iPhone profile in ${story.walk.browser}, with the repository's software test passkey (it proves nothing about Face ID); the payout went to the Airwallex sandbox, PAID through the sandbox's own simulation. Each bar is the time the recorder measured for that step. Test money.`] : []),
    `The passport (02): the /try demo's own limits and amounts, as its code sets them for every test company (cloud/src/try/agentsDemo.ts); the agent and the shop are Purser's demo, on test money.`,
    ...(awx && facts ? [`Airwallex: the Airwallex-only run (${awx.run}) of ${facts.date}. ${CAVEAT_LINE} ${awx.note}`] : []),
    `The Alta test: the main run of ${dayMonth(run.events.find((e) => e.k === "money")?.at ?? run.record.snapshot.flows[0]?.at ?? "")}. ${CHAIN_TEST}`,
    ...MAIN_RUN_REAL,
  ];
  return page({
    // Final jury, 13 Nov: / and /home serve this page; /home is its one canonical address.
    // 30 Nov (the owner): a descriptive <title>; the link preview keeps the brand's one title and sentence; JSON-LD says
    // what Purser is (an organisation, a web application), nothing it cannot back (no rating, price or customer).
    title: HOME_TITLE, description: `${HERO} ${CORE_SENTENCE}`, canonical: `${SITE_URL}/home`, og: { title: OG_TITLE, description: OG_DESCRIPTION }, jsonLd: homeJsonLd(), tab: "home", css: CSS + BENEFITS_CSS + HERO_WAVE_CSS + STORY_CSS + A2A_HOME_CSS + HOME_PREMIUM_CSS, body, js: JS + HERO_WAVE_JS, stage: false, flow: { invite: HOME_PARTNER_HREF },
    // 20 Nov (the owner: "Purser connects to everything and everyone, findable"): the hub of every connection, in the footer.
    links: [[`${REPO_BLOB}${CONNECT_HUB_DOC}`, CONNECT_HUB_LABEL], [NOT_FINISHED[0], NOT_FINISHED[1]]],
    real,
    source: `Source: ${WORKFLOW_RECORD}, the evidence wall (docs/evidence/evidence-wall.json), ${AWX_RUN_FILE} and ${run.file} (${run.name}).`,
  });
}
