// Home (21 Dec 2026, the owner's banknote design; the mock he approved). The page, in order:
//   1. The headline, one button, two buttons, and an example that plays by itself: bills on a desk, the big one waits for your signature (./homePaper.ts, 24 Dec 2026).
//   2. The limit on an example month: "Purser pays 21. You sign 3."; what is held whatever the limit is; then one cent more, refused.
//   3. The note every approval leaves, with its two signatures. The thread passes over it (../ui/thread.ts).
//   4. Every attack of the red team's newest run, by name: a line for each, stopped at the wall (./redTeamRecord.ts).
//   5. The engraved globe: every country Purser has a payment rule for (../ui/engravedGlobe.ts, src/payouts/routes.ts).
//   6. One invoice of a recorded run, and what each agent did with it, to T:0 (./oneInvoice.ts).
//   7. What it runs on and connects to, each with how far it is (./builtOnRows.ts, ./connectionsPage.ts).
//   8. The questions a visitor still has, whose invoices they are among them, and who answers.
//   9. The way on: the thread ends in the pen.
// 24 Dec 2026 (the owner: "still a bit weird and blocky"): twelve sections became eight, on one paper.
// Each statement on the page is one the code or docs/privacy backs today (test/home-story.test.ts reads the sources).

import { WORKS_WITH_CSS, worksWithHtml } from "./integrations.js";
import { AWARDS, PRESS_PATH } from "./awards.js";
import { VISA_REUSE_ID } from "./visaStory.js";
import { CORE_SENTENCE, BUSINESS_CASE_LINK, BUSINESS_DOCS, CLOSING, HERO, IDEA, WHY_COMPANY, WHY_COMPANY_NOTE_LAST } from "../config/brand.js";
import type { Awx1Record } from "../awx/scenario.js";
import { agentRun, type AgentRun } from "./run.js";
import { AWX_RUN_FILE, AWX_RUN_STEPS_ID, awxRun } from "./awxRun.js";
import { metalStory, REPO_BLOB } from "./metalStory.js";
import { VIC3_RUN_FILE, VIC4_FILE, vic3Run, type Vic3Record } from "./vic3Run.js";
import { esc, page } from "./ui.js";
import { OG_DESCRIPTION, OG_TITLE, SITE_URL } from "../ui/meta.js";
import { DEMO_PATH } from "../ui/more.js";
import { PILOT_REPLY_WORKING_DAYS, pageViewJs } from "../business/pilotRequest.js";
import { MONEY_FLOW_RECORDS, moneyFlowFacts, type MoneyFlowFacts } from "./moneyFlow.js";
import { TOUR_ID } from "./tour.js";
import { SIGNED, euros } from "./homeDemo.js";
import { PAPER_CSS, centHtml, monthHtml, paperGoHtml, paperHtml } from "./homePaper.js";
import { penEndHtml, threadHtml, wallHtml } from "../ui/thread.js";
import { MOVING_CSS, motionTag } from "../ui/sealMotion.js";
import { paperTag } from "../ui/paper.js";
import { GLOBE_CSS, globeHtml, globeJs } from "../ui/engravedGlobe.js";
import { PRIVACY_CONTACT, SECURITY_CONTACT } from "./privacy.js";
import { redTeamRun, type RedTeamRun } from "./redTeamRecord.js";
import { builtOnRows } from "./builtOnRows.js";
import { CONNECTS_CSS, connectsHtml } from "./connectionsPage.js";
import { INVOICE_RUN_FILE, ONE_INVOICE_CSS, oneInvoiceHtml } from "./oneInvoice.js";
import { T0_ZERO_CSS, t0Name } from "../ui/railScenes.js";
import { PQ_WORKER_PATH } from "../../cloud/src/pqHybridUi.js";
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

/** The heading's markup: HERO, the owner's one constant (src/config/brand.ts); it wraps where the width asks. */
export const homeHeadingHtml = (): string => `<h1>${esc(HERO)}</h1>`;
/** The README's opening sentence (test/first-screen.test.ts holds the two equal). */
export const HOME_SUB = IDEA;
/** Why, in two sentences, with both limits of the claim: above the limit, and the exact amount. */
export const HOME_LEAD = "AI agents can make mistakes. So above your limit, nothing is paid until you sign the exact amount with Face ID.";
/** Beside the demo (its own button, and the header's) the first screen offers the next step: the pilot's form. */
export const HOME_CTA = "Book a pilot", HOME_CTA_HREF = "/business#pilot";
/** The award, as the committed record of Airwallex's announcement has it (./awards.ts): the count in words, the event's name. */
const COUNT_WORDS = ["", "One award", "Two awards", "Three awards", "Four awards", "Five awards"];
export const AWARD_WORDS = `${COUNT_WORDS[AWARDS.awards.length] ?? `${AWARDS.awards.length} awards`} at the ${AWARDS.event}`;
/** Home's <title> (30 Nov, the owner: descriptive), and its link preview's. */
export const HOME_TITLE = "Purser · AI agents pay supplier invoices, the CFO signs above their limit";
/** "What is not finished" (review, 21 Nov), in the footer: /security's own list. */
export const NOT_FINISHED = ["security#not-finished", "What is not finished"] as const;

/** The page's sections, every word in one place. */
export const HOME_COPY = {
  note: { head: "Every approval leaves a note.", lead: "Who gets paid, how much, and that you signed it. Send it to your accountant, or check it yourself.", check: "Check a note",
    /** On the example note itself, where a signed one has its time. */ unsigned: "An example, not a signed payment",
    parts: [
      { icon: "face", title: "Face ID", text: "You sign this exact amount, account and date." },
      { icon: "key", title: "A post-quantum key", text: "A second signature, built to withstand quantum computers. On devices that support it." },
    ] },
  attacks: { lead: "Fake invoices, a swapped bank account, a stolen phone, a changed amount. We attack Purser ourselves and publish every try.", by: "in our own tests. No outside firm has tested Purser yet.", stopped: "Stopped", prev: "Previous attack", next: "Next attack", list: "The attacks, a line for each" },
  // 21 Dec (the owner): the company's legal form and number stand on /privacy only; no name takes their place here.
  who: { head: "A person answers.", text: `Ask for a pilot or a call and you get an answer within ${PILOT_REPLY_WORKING_DAYS} working days.`, ask: "Ask us" },
} as const;

/** The questions a visitor still has at the end, each answered in two sentences; closed until asked (23 Dec 2026, the owner). */
export const HOME_QUESTIONS: readonly { q: string; a: string; link?: readonly [string, string]; /** The file its figures come from. */ rec?: string }[] = [
  { q: "Is this real money?", a: "No. Everything runs on test money for now, and no customer pays real suppliers with Purser yet." },
  { q: "Can the AI pay without me?", a: "Only up to the limit you set. Above it, nothing is paid until you sign the exact amount with Face ID." },
  { q: "What if the amount changes after I sign?", a: "Then nothing is paid. Your signature fits one amount, one account and one date, and nothing else." },
  { q: "Which AI can I use with it?", a: "Every AI that speaks MCP, the open way for AI apps to use tools: Claude, ChatGPT, Gemini, Cursor and others. It reads your books and answers your questions. It can't approve a payment: only you can.", link: ["connections", "See which ones ran live"] },
  { q: "Do I have to install anything?", a: "No. Purser Cloud runs its agents on its own servers, not on your computer. You need a browser, and a phone or laptop with a passkey." },
  { q: "Does it fit my bookkeeping?", a: "Purser makes files for Xero, QuickBooks and Exact, and has written to Moneybird in a test. Each connection says how far it is.", link: ["connections", "See every connection"] },
  { q: "Who sees my invoices?", a: "Claude reads them to find the supplier, amount and account. At Anthropic, in the US, they are deleted within 30 days, with few exceptions. Switch it off, and Purser reads alone. The person who runs Purser could open them too.", link: ["privacy", "What is kept, and for how long"], rec: "docs/privacy/data-inventory.md" },
  { q: "What do I need for a trial?", a: "No bank connection: Purser never pays a real account in the sandbox, it shows you what it would have done. A trial is deleted after seven days, or the moment you press delete.", rec: "docs/privacy/data-inventory.md" },
];
const mail = (to: string) => `<a href="mailto:${to}">${to}</a>`;
const questionsHtml = () => { const W = HOME_COPY.who; return `<section class="part" id="faq" aria-labelledby="h-questions"><div class="wrap qs-g"><div><h2 id="h-questions">Questions</h2><p class="qs-who" data-rec="src/business/pilotRequest.ts"><b>${esc(W.head)}</b> ${esc(W.text)} <a href="/business#pilot">${esc(W.ask)}</a>.</p><p class="qs-who">Your data: ${mail(PRIVACY_CONTACT)}<br>A security problem: ${mail(SECURITY_CONTACT)}</p></div>
<div class="qs">${HOME_QUESTIONS.map((x) => `<details name="home-questions"${x.rec ? ` data-rec="${x.rec}"` : ""}><summary>${esc(x.q)}</summary><p>${esc(x.a)}${x.link ? ` <a href="${esc(x.link[0])}">${esc(x.link[1])}</a>` : ""}</p></details>`).join("")}</div><p><a href="/faq">All questions</a></p></div></section>`; };
const QUESTIONS_CSS = `
.qs-g { display: grid; grid-template-columns: 5fr 7fr; gap: 60px; } .qs-who { margin: 26px 0 0; max-width: 21em; } .qs-who + .qs-who { margin-top: 18px; } .qs-who a { color: var(--text); text-underline-offset: 3px; }
@media (max-width: 820px) { .qs-g { grid-template-columns: minmax(0, 1fr); gap: 26px; } }
.qs details { border-bottom: 1px solid var(--line); } .qs summary { display: flex; align-items: center; justify-content: space-between; gap: 20px; min-height: 64px; font-size: 20px; font-weight: 600; cursor: pointer; list-style: none; }
.qs summary::-webkit-details-marker { display: none; } .qs summary::after { content: ""; flex: none; width: 14px; height: 14px; background: linear-gradient(currentColor, currentColor) center / 14px 2px no-repeat, linear-gradient(currentColor, currentColor) center / 2px 14px no-repeat; }
.qs details[open] summary::after { background: linear-gradient(currentColor, currentColor) center / 14px 2px no-repeat; } .qs summary:focus-visible { outline: 3px solid var(--text); outline-offset: 2px; border-radius: 12px; }
.qs p { margin: 0; padding: 0 40px 24px 0; font-size: 18px; line-height: 1.5; max-width: 40em; } .qs a { color: var(--text); }
`;

/** A face and a key, each in one colour and one line that draws itself once as it comes in. */
const ICONS = { face: "M4 14V8a4 4 0 0 1 4-4h6M34 4h6a4 4 0 0 1 4 4v6M44 34v6a4 4 0 0 1-4 4h-6M14 44H8a4 4 0 0 1-4-4v-6M17 18v4M31 18v4M24 18v8h-3M17 32q7 5 14 0", key: "M30 6a12 12 0 1 1-9.6 19.2L6 39.6V44h6v-5h5v-5h4l3.6-3.6M33 14v.1" } as const;
/** The note an approval leaves, with the demo's invoice before anyone signed it: said on the note itself. The thread passes over it. */
const noteHtml = () => {
  const N = HOME_COPY.note;
  return `<section class="part" id="note" aria-labelledby="h-note" data-rec="${INVOICE_RUN_FILE}"><div class="wrap nt"><h2 id="h-note">${esc(N.head)}</h2><div><p>${esc(N.lead)}</p><a class="btn" href="/verify">${esc(N.check)}</a></div></div>
<div class="nt-band"><div class="nt-card"><b>${esc(SIGNED.vendor)}</b><span>${esc(SIGNED.no)}, due ${esc(SIGNED.dueLong)}</span><strong>${esc(euros(SIGNED.cents))}</strong><em>${esc(N.unsigned)}</em></div>${threadHtml("th-across")}</div>
<ul class="wrap nt-two">${N.parts.map((x) => `<li><svg viewBox="0 0 48 48" aria-hidden="true"><path pathLength="1" d="${ICONS[x.icon]}"/></svg><div><h3>${esc(x.title)}</h3><p>${esc(x.text)}</p></div></li>`).join("")}</ul></section>`;
};

/** The longest of some texts: it holds the room for all of them. */
const longest = (all: readonly string[]): string => all.reduce((a, b) => (b.length > a.length ? b : a), "");
/** The attacks: one line each, stopped at the wall; the same names stand as a list under it, open without a script too. */
export function attacksHtml(r: RedTeamRun = redTeamRun()): string {
  const A = HOME_COPY.attacks, a0 = r.attacks[r.first]!, arrow = (id: string, label: string, d: string) => `<button type="button" id="${id}" aria-label="${esc(label)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg></button>`;
  return `<section class="part" id="security" aria-labelledby="h-att" data-rec="${esc(r.file)}"><div class="wrap"><div class="att"><div><h2 id="h-att">${r.all ? `${r.run} attacks. <br>All stopped.` : `${r.stopped} of ${r.run} attacks stopped.`}</h2><p>${esc(A.lead)}</p><p class="att-by">Run on ${esc(r.day)}, ${esc(A.by)}</p></div>
<div class="att-pic" id="h-att-pic"><div class="th-wall" id="h-att-cv" tabindex="0" role="slider" aria-label="${esc(A.list)}" aria-valuemin="1" aria-valuemax="${r.run}" aria-valuenow="${r.first + 1}" aria-valuetext="${esc(`${a0.name}. ${A.stopped}: ${a0.why}.`)}">${wallHtml(r.run, r.first)}</div>
<div class="att-say"><i class="att-room" aria-hidden="true" data-name="${esc(longest(r.attacks.map((a) => `${a.name}.`)))}" data-why="${esc(longest(r.attacks.map((a) => `${A.stopped}: ${a.why}.`)))}"></i><p id="h-att-name"><b>${esc(a0.name)}.</b> <span>${esc(`${A.stopped}: ${a0.why}.`)}</span></p><div class="att-go" id="h-att-go" hidden>${arrow("h-att-prev", A.prev, "m14.5 5-7 7 7 7")}${arrow("h-att-next", A.next, "m9.5 5 7 7-7 7")}</div></div></div></div>
<details class="att-all"><summary class="btn">Read all ${r.run}</summary><ol id="h-att-list">${r.attacks.map((a) => `<li data-why="${esc(a.why)}">${esc(a.name)}</li>`).join("")}</ol><p><a href="${REPO_BLOB}${esc(r.page)}" target="_blank" rel="noopener">The full record, with what stopped each one</a></p></details></div></section>`;
}
/** What Purser runs on: a name, one line from its record, and its award. Home's list stands at the head of what it connects to. */
export const builtHtml = (rows = builtOnRows()): string => `<ul class="rail" id="built">${rows.map((x) => `<li><a href="${x.href}" data-rec="${esc(x.rec)}"><b>${t0Name(esc(x.name))}</b><span>${t0Name(esc(x.proof))}</span>${x.award ? `<em>${esc(x.award)}</em>` : ""}</a></li>`).join("")}</ul>`;

export const HOME_CSS = `
.home { overflow-x: clip; }
.hero { position: relative; overflow-x: clip; }
/* The seal's drawing paints a little past its square (src/ui/plate.ts): whatever stands under it stands in front. */
.hero ~ section { position: relative; z-index: 2; }
.hero .wrap { display: grid; grid-template-columns: minmax(0, 560px) minmax(0, 1fr); gap: 40px; align-items: start; }
.hero-t { position: relative; z-index: 3; padding-top: 84px; }
.hero-t h1 { font-size: min(72px, 5vw); line-height: .98; text-wrap: balance; }
.hero-t .l { font-size: 21px; line-height: 1.45; color: var(--muted); margin: 30px 0 34px; max-width: 21em; }
.acts { display: flex; gap: 14px; flex-wrap: wrap; }
.award { margin: 26px 0 0; font-size: 18px; text-wrap: balance; max-width: 22em; } .award a { text-underline-offset: 3px; }
.hero .demo { justify-self: center; width: min(806px, 56vw, max(560px, 100svh - 156px)); margin: -26px -140px 40px; }
/* Between the two widths the seal stands against the right side of the window, so its right half stays inside when it parts. */
@media (min-width: 1181px) and (max-width: 1439px) { .hero .demo { justify-self: end; margin-right: calc(24px - max(40px, (100vw - 1240px) / 2)); } }
.home h2 { font-size: 68px; line-height: .96; max-width: 13em; }
.home .lead { max-width: 33em; margin-top: 24px; }
.part { padding: 136px 0 0; }
.nt { display: grid; grid-template-columns: 7fr 5fr; gap: 20px 60px; align-items: end; } .nt p { margin: 0 0 20px; font-size: 20px; line-height: 1.45; }
/* The note: a sheet with a thin border, and the thread that runs through the page printed across it. */
.nt-band { position: relative; margin-top: 56px; display: grid; justify-items: center; } .nt-band .th { position: absolute; top: 128px; height: 150px; }
.nt-card { width: min(520px, 100vw - 2 * var(--gut)); box-sizing: border-box; height: 430px; padding: 34px 38px; display: flex; flex-direction: column; background: var(--card); border: 1px solid var(--line); border-radius: 12px; } .nt-card b { font-size: 26px; font-weight: 680; letter-spacing: -.02em; } .nt-card strong { margin-top: auto; font-size: 62px; line-height: 1.1; font-weight: 720 !important; font-stretch: 112%; letter-spacing: -.045em; } .nt-card em { font-style: normal; font-weight: 600; color: var(--teal); }
.nt-two { list-style: none; margin-top: 56px; margin-bottom: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 60px; } .nt-two li { display: flex; gap: 22px; } .nt-two svg { flex: none; width: 48px; height: 48px; fill: none; stroke: var(--teal); stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; } .nt-two h3 { font-size: 23px; } .nt-two p { margin: 4px 0 0; max-width: 24em; }
@supports (animation-timeline: view()) { @media (prefers-reduced-motion: no-preference) { .nt-two li { view-timeline: --nt; } .nt-two path { stroke-dasharray: 1; animation: nt-draw linear both; animation-timeline: --nt; animation-range: entry 60% cover 40%; } @keyframes nt-draw { from { stroke-dashoffset: 1; opacity: 0; } 8% { opacity: 1; } to { stroke-dashoffset: 0; } } } }
.att { display: grid; grid-template-columns: 5fr 7fr; gap: 64px; align-items: center; }
.att p { font-size: 20px; line-height: 1.45; margin: 24px 0 0; max-width: 24em; } .att .att-by { font-size: 17px; }
/* The attacks come in from the window's right edge and stop where the words begin. */
.th-wall { margin-right: calc(var(--gut) * -1); height: 420px; cursor: crosshair; border-radius: 12px; outline-offset: 6px; } @media (min-width: 1320px) { .th-wall { margin-right: calc((1240px - 100vw) / 2); } } .th-wall svg { display: block; width: 100%; height: 100%; fill: none; stroke: url(#th-wall); stroke-width: 1.1; overflow: visible; } .th-wall .hot { stroke: var(--bad); stroke-width: 3; } .th-wall .th-stop { stroke: var(--text); stroke-width: 3; stroke-linecap: round; }
.att-say { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 20px; align-items: start; margin-top: 18px; } .att #h-att-name { font-size: 18px; margin: 0; max-width: none; } #h-att-name b { display: block; font-size: 20px; font-weight: 640; }
/* The room the longest name and the longest reason take at this width, so that nothing moves from one attack to the next: the text lies over it. */
.att-room, .att #h-att-name { grid-area: 1 / 1; } .att-room { visibility: hidden; font-style: normal; font-size: 18px; line-height: 1.45; } .att-room::before, .att-room::after { display: block; content: attr(data-why); } .att-room::before { content: attr(data-name); font-size: 20px; font-weight: 640; }
.att-go { grid-area: 1 / 2; display: flex; gap: 8px; } .att-go[hidden] { display: none; } .att-go button { width: 48px; height: 48px; display: grid; place-items: center; padding: 0; border: 1.5px solid var(--text); border-radius: 12px; background: none; color: var(--text); cursor: pointer; } .att-go button:hover { background: var(--raise); } .att-go svg { width: 24px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
/* The button stands under the words on the left. Where they are as tall as the wall, they keep room for it. */
.att-all { position: relative; margin-top: -58px; } @media (min-width: 821px) and (max-width: 1240px) { .att { grid-template-columns: 6fr 7fr; gap: 48px; } .att > div:first-child { padding-bottom: 82px; } } @media (min-width: 821px) and (max-width: 959px) { .att h2 { font-size: 52px; } } .att-all summary { list-style: none; } .att-all summary::-webkit-details-marker { display: none; }
.att-all ol { columns: 3; column-gap: 48px; margin: 40px 0 0; padding: 0 0 0 1.9em; font-size: 16px; line-height: 1.45; } .att-all li { break-inside: avoid; padding: 0 0 14px 4px; } .att-all a { color: var(--text); }
/* The end stands on the same paper as the rest: the thread runs into the pen, and the way on is under it. */
.th-end { margin-top: 120px; } .end.end { background: none; color: var(--text); } .end.end .wrap { padding-top: 34px; padding-bottom: 120px; } .end.end .btn { background: var(--text); color: var(--bg); }
@media (max-width: 1080px) {
  .acts { gap: 10px; } .acts .btn { padding: 0 15px; font-size: 16px; }
}
/* A narrow window: the payment, its amount and the button come right under the headline, in the first view. */
@media (max-width: 820px) {
  .hero .wrap { grid-template-columns: minmax(0, 1fr); gap: 0; padding-bottom: 28px; }
  .hero-t { display: contents; } .hero-t > * { position: relative; z-index: 3; } .hero-t h1 { position: relative; z-index: 3; order: 1; padding-top: 6px; font-size: min(54px, 11.6vw); max-width: 9.6em; } .hero .demo { order: 2; justify-self: center; width: min(532px, 100vw - 20px); margin: 2px calc(10px - var(--gut)) 0; } .hero-t .l { order: 3; font-size: 18px; margin: 26px 0 22px; } .hero .acts { order: 4; } .hero .ww { order: 5; } .hero .award { order: 6; margin: 26px 0 0; }
}
/* A phone with its browser bars out. */
@media (max-width: 820px) and (max-height: 760px) { .hero-t h1 { font-size: min(31px, 8.6vw); padding-top: 0; } .hero .demo { width: min(532px, 100vw - 20px, max(280px, 100svh - 304px)); } .hero .go { margin-top: 8px; } .hero .d-note { margin-top: 8px; line-height: 1.32; } }
@media (max-width: 820px) {
  .home h2 { font-size: 43px; } .home .lead { font-size: 18px; margin-top: 16px; }
  .part { padding-top: 76px; }
  .att { grid-template-columns: minmax(0, 1fr); gap: 40px; } .att p { font-size: 18px; margin-top: 16px; } .att .att-by { font-size: 16px; } .att-say { grid-template-columns: minmax(0, 1fr); gap: 14px; } .att-go { grid-area: 1 / 1; } .att-room, .att #h-att-name { grid-area: 2 / 1; font-size: 17px; } #h-att-name b, .att-room::before { font-size: 18px; } .att-all { margin-top: 26px; } .att-all ol { columns: 1; }
  .th-wall { height: 260px; } .nt { grid-template-columns: 1fr; } .nt p { font-size: 18px; } .nt-band { margin-top: 34px; } .nt-band .th { top: 112px; height: 110px; width: 190vw; margin-left: -95vw; } .nt-card { height: 330px; padding: 24px 26px; } .nt-card strong { font-size: 48px; } .nt-card em { font-size: 17px; white-space: nowrap; } .nt-two { grid-template-columns: minmax(0, 1fr); gap: 28px; margin-top: 34px; }
  .th-end { margin-top: 60px; } .end.end .wrap { padding-bottom: 72px; }
}
`;

/** What it runs on, as quiet rows: the name, the line from its record, the award. */
const RAIL_ROWS_CSS = `
.rail { list-style: none; margin: 48px 0 56px; padding: 0; } .rail li { border-top: 1px solid var(--line); } .rail li:last-child { border-bottom: 1px solid var(--line); }
.rail a { display: grid; grid-template-columns: 5fr 11fr 3fr; gap: 6px 32px; align-items: baseline; padding: 20px 0; text-decoration: none; color: inherit; } .rail b { font-size: 30px; font-stretch: 108%; font-weight: 720 !important; letter-spacing: -.035em; line-height: 1.1; } .rail a:hover b { text-decoration: underline; text-decoration-thickness: 3px; text-underline-offset: 6px; } .rail em { font-style: normal; font-weight: 640; text-align: right; }
.home .cx-home { border-top: 0; margin-top: 0; } .home .cx-b .cx-how { color: inherit; }
@media (max-width: 820px) { .rail { margin: 28px 0 30px; } .rail a { grid-template-columns: minmax(0, 1fr); padding: 18px 0; } .rail b { font-size: 26px; } .rail em { text-align: left; } }
`;

/** The wall of attacks: the arrows, the keys and the pointer walk its lines. */
const WALL_JS = `(() => {
  const by = (id) => document.getElementById(id), wall = by("h-att-cv"), lines = [...wall.querySelectorAll("g path")], rows = [...by("h-att-list").children], names = rows.map((x) => x.textContent), said = by("h-att-name"); let i = wall.getAttribute("aria-valuenow") - 1;
  const go = (n) => { if (n < 0 || n >= names.length) return; lines[i].classList.remove("hot"); i = n; lines[n].classList.add("hot"); lines[n].parentNode.append(lines[n]); const why = ${JSON.stringify(`${HOME_COPY.attacks.stopped}: `)} + rows[n].dataset.why + "."; said.firstChild.textContent = names[n] + "."; said.lastChild.textContent = why; wall.setAttribute("aria-valuenow", n + 1); wall.setAttribute("aria-valuetext", names[n] + ". " + why); };
  by("h-att-go").hidden = false;
  for (const [id, step] of [["h-att-prev", -1], ["h-att-next", 1]]) by(id).addEventListener("click", () => { said.setAttribute("aria-live", "polite"); go((i + step + names.length) % names.length); });
  // The arrows are heard through the words; the wall itself, a slider, says its own.
  wall.addEventListener("focus", () => said.setAttribute("aria-live", "off"));
  const point = (e) => { const b = wall.getBoundingClientRect(), n = Math.min(names.length - 1, Math.max(0, Math.floor(((e.clientY - b.top) / b.height * 420 - 14) / 392 * names.length))); if (n !== i) go(n); };
  wall.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") point(e); }); wall.addEventListener("pointerdown", point);
  wall.addEventListener("keydown", (e) => { const n = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: names.length - 1 }[e.key]; if (n === undefined) return; e.preventDefault(); go(n); });
})();`;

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
    { "@context": "https://schema.org", "@type": "SoftwareApplication", name: "Purser", applicationCategory: "BusinessApplication", operatingSystem: "Web", url: `${SITE_URL}/home`, description: IDEA, keywords: "agentic banking, AI agents, accounts payable, passkey approval, post-quantum, ML-DSA-65, Airwallex sandbox" },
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
  "The full demo runs on Purser's real engine. What plays by itself on this page is an example: it signs and pays nothing. The full demo, behind its button, opens a test company for you, with made-up data, deleted after 24 hours. There a person with a passkey signs, on their own device; it works on this site only.",
  "The money is test money: the Airwallex sandbox when it is on, else a simulated bank. The demo says which one it was.",
  "The example month is made up. Moving the limit pays nothing: the page shows which bills would wait for you. The engine's limit for a test company is EUR 500.",
  "The one-cent check runs in your browser, with a key it makes for this page and forgets. It is not your passkey.",
  "No customer uses Purser with real money yet.",
];

export function homePage(run: AgentRun = agentRun()): string {
  const body = `<main class="home">
<section class="hero"><div class="wrap"><div class="hero-t">${homeHeadingHtml()}
<p class="l">${esc(HOME_LEAD)}</p>
<div class="acts"><a class="btn primary" href="${HOME_CTA_HREF}">${esc(HOME_CTA)}</a>${paperGoHtml()}</div>
${worksWithHtml("connections")}
<p class="award" id="${TOUR_ID}"><a href="${PRESS_PATH}">${esc(AWARD_WORDS)}</a>. Test money only, for now.</p></div>
${paperHtml()}</div></section>
${monthHtml()}
${centHtml()}
${noteHtml()}
${attacksHtml()}
${globeHtml()}
${oneInvoiceHtml()}
${connectsHtml(undefined, builtHtml())}
${questionsHtml()}
${penEndHtml()}
</main>`;
  return page({
    // Final jury, 13 Nov: / and /home serve this page; /home is its one canonical address.
    title: HOME_TITLE, description: `${HERO} ${CORE_SENTENCE}`, canonical: `${SITE_URL}/home`, og: { title: OG_TITLE, description: OG_DESCRIPTION }, jsonLd: homeJsonLd(), tab: "home", css: `${HOME_CSS}${GLOBE_CSS}${PAPER_CSS}${MOVING_CSS}${ONE_INVOICE_CSS}${RAIL_ROWS_CSS}${CONNECTS_CSS}${T0_ZERO_CSS}${WORKS_WITH_CSS}${QUESTIONS_CSS}`, scripts: `${motionTag()}\n${paperTag()}`, body, invite: DEMO_PATH, inviteHead: CLOSING, workers: [PQ_WORKER_PATH], js: `${CFO_FORWARD_JS}\n${pageViewJs("home")}\n${WALL_JS}\n${globeJs()}\n${HOME_WEBMCP_JS}`, stage: false,
    // 20 Nov (the owner: "Purser connects to everything and everyone, findable"): the hub of every connection, in the footer.
    links: [[`${REPO_BLOB}${CONNECT_HUB_DOC}`, CONNECT_HUB_LABEL], [NOT_FINISHED[0], NOT_FINISHED[1]]],
    real: HOME_REAL,
    source: `The main recorded run of the site's other pages: ${run.file} (${run.name}).`,
  });
}
