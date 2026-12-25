// Home (21 Dec 2026, the owner's banknote design; the mock he approved). The page, in order:
//   1. The headline, one button, and an example that plays by itself: one payment inside its seal (./homeDemo.ts). The button in it opens the full demo.
//   2. The night band: the limit, and what Purser does with four invoices.
//   3. Two signatures, one payment: what the seal is made of.
//   4. The note every approval leaves; after the demo, the visitor's own.
//   5. The night band again: every attack of the red team's newest run, by name (./redTeamRecord.ts).
//   6. The engraved globe: every country Purser has a payment rule for (../ui/engravedGlobe.ts, src/payouts/routes.ts).
//   7. One invoice of a recorded run, and what each agent did with it, to T:0 (./oneInvoice.ts).
//   8. What it is built on: Airwallex, Alta, Visa and T:0, each a scene with one line from its record (./builtOnRows.ts,
//      ../ui/railScenes.ts), and Claude; then all it connects to, each with how far it is (./connectionsPage.ts).
//   9. Whose invoices they are, and who answers.
//  10. The way on: the visitor's own invoices.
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
import { DEMO_CSS, DEMO_JS, SAMPLE_SHA256, SIGNED, WINDOW_JS, demoHtml, euros, windowHtml } from "./homeDemo.js";
import { SEAL_CSS, SEAL_JS } from "../ui/seal.js";
import { MOVING_CSS, motionTag } from "../ui/sealMotion.js";
import { plateTag } from "../ui/plate.js";
import { GLOBE_COPY, GLOBE_CSS, globeHtml, globeJs } from "../ui/engravedGlobe.js";
import { PRIVACY_CONTACT, SECURITY_CONTACT } from "./privacy.js";
import { redTeamRun, type RedTeamRun } from "./redTeamRecord.js";
import { builtOnRows } from "./builtOnRows.js";
import { CONNECTS_CSS, connectsHtml } from "./connectionsPage.js";
import { ONE_INVOICE_CSS, oneInvoiceHtml } from "./oneInvoice.js";
import { RAILS_CSS, T0_ZERO_CSS, railSceneHtml, railsTag, t0Name } from "../ui/railScenes.js";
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
  how: { head: "You set one number. Purser does the rest.", lead: "Move the limit and see who decides. Below it, Purser pays. Above it, it asks you. If something is off, nobody gets paid.",
    /** Each part of it is on /security, with where it is shown to hold (the stop: POST /v1/engine/emergency-stop, src/policy/emergencyStop.ts). */
    wrong: "And if something goes wrong? Nothing above your limit moves without your signature, every step is written down, and you can stop all payments at once.", more: "How that holds" },
  two: { head: "Two signatures. One payment.", lead: "Each pattern is drawn from the payment's own fingerprint: the amount, the account, the date. Another cent gives another pattern.",
    parts: [
      { sig: "passkey", title: "Face ID", text: "You sign this exact amount, account and date." },
      { sig: "pq", title: "A post-quantum key", text: "A second signature, built to withstand quantum computers. On devices that support it." },
      { sig: "passkey,pq", title: "Sealed", text: "Change a cent and neither signature fits any more." },
    ] },
  note: { head: "Every approval leaves a note.", lead: "Who gets paid, how much, and that you signed it. Send it to your accountant, print it, or check it yourself. Nobody has to take our word for it.", check: "Check a note",
    example: "An example, for the demo's invoice. Sign it in the full demo and you get your own.",
    /** On the example note itself, where a signed one has its time. */ unsigned: "An example, not a signed payment" },
  data: { head: "Your invoices stay yours.", rows: [
    { title: "Claude reads them, to find the supplier, amount and account", text: "At Anthropic, in the US: deleted within 30 days, with few exceptions. Switch it off, and Purser reads alone." },
    { title: "A trial is deleted after seven days", text: "Or the moment you press delete." },
    { title: "No bank connection to try it", text: "Purser never pays a real account in the sandbox. It shows you what it would have done." },
  ], more: "What is kept, where, and for how long" },
  attacks: { lead: "Fake invoices, a swapped bank account, a stolen phone, a changed amount. We attack Purser ourselves and publish every try.", by: "in our own tests. No outside firm has tested Purser yet.", stopped: "Stopped", prev: "Previous attack", next: "Next attack", list: "The seals, one for each attack" },
  built: { head: "Built on names you know." },
  // 21 Dec (the owner): the company's legal form and number stand on /privacy only; no name takes their place here.
  who: { head: "A person answers.", person: "Ask us", personText: `Ask for a pilot or a call and you get an answer within ${PILOT_REPLY_WORKING_DAYS} working days.`, open: "Nothing hidden", openText: "Whether it runs today, how your money is protected, and what still has to be built." },
} as const;

/** The questions a visitor still has at the end, each answered in two sentences; closed until asked (23 Dec 2026, the owner). */
export const HOME_QUESTIONS: readonly { q: string; a: string; link?: readonly [string, string] }[] = [
  { q: "Is this real money?", a: "No. Everything runs on test money for now, and no customer pays real suppliers with Purser yet." },
  { q: "Can the AI pay without me?", a: "Only up to the limit you set. Above it, nothing is paid until you sign the exact amount with Face ID." },
  { q: "What if the amount changes after I sign?", a: "Then nothing is paid. Your signature fits one amount, one account and one date, and nothing else." },
  { q: "Which AI can I use with it?", a: "Every AI that speaks MCP, the open way for AI apps to use tools: Claude, ChatGPT, Gemini, Cursor and others. It reads your books and answers your questions. It can't approve a payment: only you can.", link: ["connections", "See which ones ran live"] },
  { q: "Do I have to install anything?", a: "No. Purser Cloud runs its agents on its own servers, not on your computer. You need a browser, and a phone or laptop with a passkey." },
  { q: "Does it fit my bookkeeping?", a: "Purser makes files for Xero, QuickBooks and Exact, and has written to Moneybird in a test. Each connection says how far it is.", link: ["connections", "See every connection"] },
  { q: "Who sees my invoices?", a: "Claude reads them to find the supplier, amount and account, unless you switch that off. The person who runs Purser could open them too.", link: ["privacy", "What is kept, and for how long"] },
];
const questionsHtml = () => `<section class="part" id="faq" aria-labelledby="h-questions"><div class="wrap"><h2 id="h-questions">Frequently asked questions</h2>
<div class="qs">${HOME_QUESTIONS.map((x) => `<details name="home-questions"><summary>${esc(x.q)}</summary><p>${esc(x.a)}${x.link ? ` <a href="${esc(x.link[0])}">${esc(x.link[1])}</a>` : ""}</p></details>`).join("")}</div><p><a href="/faq">All questions</a></p></div></section>`;
const QUESTIONS_CSS = `
#h-questions { max-width: none; }
.qs { max-width: 820px; margin-top: 28px; border-top: 1px solid var(--line); }
.qs details { border-bottom: 1px solid var(--line); } .qs summary { display: flex; align-items: center; justify-content: space-between; gap: 20px; min-height: 64px; font-size: 20px; font-weight: 600; cursor: pointer; list-style: none; }
.qs summary::-webkit-details-marker { display: none; } .qs summary::after { content: ""; flex: none; width: 14px; height: 14px; background: linear-gradient(currentColor, currentColor) center / 14px 2px no-repeat, linear-gradient(currentColor, currentColor) center / 2px 14px no-repeat; }
.qs details[open] summary::after { background: linear-gradient(currentColor, currentColor) center / 14px 2px no-repeat; } .qs summary:focus-visible { outline: 3px solid var(--text); outline-offset: 2px; border-radius: 12px; }
.qs p { margin: 0; padding: 0 40px 24px 0; font-size: 18px; line-height: 1.5; color: var(--muted); max-width: 40em; } .qs a { color: var(--text); }
`;

/** The three seals of "Two signatures": the same payment, drawn with one signature, the other, and both. */
const twoHtml = () => {
  const T = HOME_COPY.two, words = { passkey: "The passkey's part of the seal", pq: "The post-quantum key's part of the seal", "passkey,pq": "The whole seal: both parts together" } as const;
  return `<section class="part" id="signatures" aria-labelledby="h-two"><div class="wrap"><h2 id="h-two">${esc(T.head)}</h2><p class="lead">${esc(T.lead)}</p>
<div class="sum">${T.parts.map((p, i) => `${i ? `<span class="op" aria-hidden="true">${i === 1 ? "+" : "="}</span>` : ""}<div><div class="ring" role="img" aria-label="${esc(words[p.sig])}" data-purser-seal data-terms-sha256="${SAMPLE_SHA256}" data-state="signed" data-signatures="${p.sig}"></div><h3>${esc(p.title)}</h3><p>${esc(p.text)}</p></div>`).join("")}</div></div></section>`;
};
/** The note's fields for the demo's invoice, before anyone signed it: said on the note itself. */
export const EXAMPLE_NOTE = { sha: SAMPLE_SHA256, signatures: "passkey,pq", amount: euros(SIGNED.cents), payee: SIGNED.vendor, invoice: SIGNED.no, due: SIGNED.dueLong, account: "", at: HOME_COPY.note.unsigned } as const;
const noteHtml = () => {
  const N = HOME_COPY.note;
  return `<section class="part" id="note" aria-labelledby="h-note"><div class="wrap"><div class="nt"><h2 id="h-note">${esc(N.head)}</h2><div><p class="lead">${esc(N.lead)}</p><a class="btn" href="/verify">${esc(N.check)}</a></div></div>
<div class="purser-note" id="h-paper"></div>
<div class="nt-foot"><p id="h-note-say">${esc(N.example)}</p><button type="button" class="nt-stop" id="h-note-stop" data-pause="${esc(GLOBE_COPY.pause)}" data-play="${esc(GLOBE_COPY.play)}" hidden>${esc(GLOBE_COPY.pause)}</button></div></div></section>`;
};
const linesHtml = (id: string, head: string, rows: readonly { title: string; html: string }[], after = "", rec = "") => `<section class="lines wrap" id="${id}" aria-labelledby="h-${id}"${rec ? ` data-rec="${rec}"` : ""}><h2 id="h-${id}">${esc(head)}</h2><div><dl>${rows.map((x) => `<dt>${esc(x.title)}</dt><dd>${x.html}</dd>`).join("")}</dl>${after}</div></section>`;
const mail = (to: string) => `<a href="mailto:${to}">${to}</a>`;
export function whoHtml(): string {
  const W = HOME_COPY.who;
  return linesHtml("who", W.head, [
    { title: W.person, html: `${esc(W.personText)} <a href="/business#pilot">Ask here</a>. About your data: ${mail(PRIVACY_CONTACT)}. A security problem: ${mail(SECURITY_CONTACT)}.` },
    { title: W.open, html: `${esc(W.openText)} <a href="/status">Status</a>, <a href="/security">Security</a>, <a href="/security#not-finished">What isn't finished</a>.` },
  ], "", "src/business/pilotRequest.ts");
}

/** The longest of some texts: it holds the room for all of them. */
const longest = (all: readonly string[]): string => all.reduce((a, b) => (b.length > a.length ? b : a), "");
/** The attacks: one broken seal each on the canvas; the same names stand as a list under it, open without a script too. */
export function attacksHtml(r: RedTeamRun = redTeamRun()): string {
  const A = HOME_COPY.attacks, a0 = r.attacks[r.first]!, arrow = (id: string, label: string, d: string) => `<button type="button" id="${id}" aria-label="${esc(label)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg></button>`;
  return `<section class="night" id="security" aria-labelledby="h-att" data-rec="${esc(r.file)}"><div class="wrap"><div class="att"><div><h2 id="h-att">${r.all ? `${r.run} attacks. <br>All stopped.` : `${r.stopped} of ${r.run} attacks stopped.`}</h2><p>${esc(A.lead)}</p><p class="att-by">Run on ${esc(r.day)}, ${esc(A.by)}</p></div>
<div class="att-pic" id="h-att-pic"><canvas id="h-att-cv" tabindex="0" role="slider" aria-label="${esc(A.list)}" aria-valuemin="1" aria-valuemax="${r.run}" aria-valuenow="${r.first + 1}" aria-valuetext="${esc(`${a0.name}. ${A.stopped}: ${a0.why}.`)}"></canvas>
<div class="att-say"><i class="att-room" aria-hidden="true" data-name="${esc(longest(r.attacks.map((a) => `${a.name}.`)))}" data-why="${esc(longest(r.attacks.map((a) => `${A.stopped}: ${a.why}.`)))}"></i><p id="h-att-name"><b>${esc(a0.name)}.</b> <span>${esc(`${A.stopped}: ${a0.why}.`)}</span></p><div class="att-go" id="h-att-go" hidden>${arrow("h-att-prev", A.prev, "m14.5 5-7 7 7 7")}${arrow("h-att-next", A.next, "m9.5 5 7 7-7 7")}</div></div></div></div>
<details class="att-all"><summary class="btn">Read all ${r.run}</summary><ol id="h-att-list">${r.attacks.map((a) => `<li data-why="${esc(a.why)}">${esc(a.name)}</li>`).join("")}</ol><p><a href="${REPO_BLOB}${esc(r.page)}" target="_blank" rel="noopener">The full record, with what stopped each one</a></p></details></div></section>`;
}
export const builtHtml = (rows = builtOnRows()): string => `<section class="part" id="built" aria-labelledby="h-built"><div class="wrap"><h2 id="h-built">${esc(HOME_COPY.built.head)}</h2><p class="lead">${esc(AWARD_WORDS)}.</p>
<ul class="rail">${rows.map((x) => `<li${x.scene ? "" : ' class="plain"'}>${x.scene ? railSceneHtml(x.scene) : ""}<a href="${x.href}" data-rec="${esc(x.rec)}"><b>${t0Name(esc(x.name))}</b><span>${t0Name(esc(x.proof))}</span>${x.award ? ` <em>${esc(x.award)}</em>` : ""}</a></li>`).join("")}</ul></div></section>`;

/** Home's small grey text, a step nearer to the ink than the site's own (25 Dec 2026, so that it reads easily); the leads keep the site's grey. */
const SMALL = { light: "#33475a", dark: "#bccbd6", night: "#c0ced9" } as const;
export const HOME_CSS = `
.home, .home .win { --muted: ${SMALL.light}; } :root[data-theme="dark"] :is(.home, .home .win) { --muted: ${SMALL.dark}; } @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) :is(.home, .home .win) { --muted: ${SMALL.dark}; } }
.home :is(.hero-t .l, .part .lead, .globe .lead) { color: var(--faint); } .home .night :is(.wrong, .att-by, #h-att-name, ol) { color: ${SMALL.night}; }
.hero { position: relative; overflow-x: clip; }
/* The seal's drawing paints a little past its square (src/ui/plate.ts): whatever stands under it stands in front. */
.hero ~ section { position: relative; z-index: 2; }
.hero .wrap { display: grid; grid-template-columns: minmax(0, 560px) minmax(0, 1fr); gap: 40px; align-items: start; }
.hero-t { position: relative; z-index: 3; padding-top: 84px; }
.hero-t h1 { font-size: min(72px, 5vw); line-height: .98; text-wrap: balance; }
.hero-t .l { font-size: 21px; line-height: 1.45; color: var(--muted); margin: 30px 0 34px; max-width: 21em; }
.acts { display: flex; gap: 14px; flex-wrap: wrap; }
.award { margin: 32px 0 0; font-size: 15px; color: var(--muted); text-wrap: balance; max-width: 24em; } .award a { text-underline-offset: 3px; }
.hero .demo { justify-self: center; width: min(806px, 56vw, max(560px, 100svh - 156px)); margin: -26px -140px 40px; }
/* Between the two widths the seal stands against the right side of the window, so its right half stays inside when it parts. */
@media (min-width: 1181px) and (max-width: 1439px) { .hero .demo { justify-self: end; margin-right: calc(24px - max(40px, (100vw - 1240px) / 2)); } }
.night { background: var(--night); color: var(--on-night); padding: 120px 0 128px; }
.home h2 { font-size: 68px; line-height: .96; max-width: 13em; }
.home .lead { max-width: 33em; margin-top: 24px; }
.night .lead { color: var(--night-soft); margin-bottom: 54px; }
.wrong { margin: 34px 0 0; max-width: 46em; color: var(--night-soft); } .wrong a { color: var(--on-night); text-underline-offset: 4px; white-space: nowrap; }
.part { padding: 136px 0 0; }
.sum { display: grid; grid-template-columns: 1fr 46px 1fr 46px 1fr; margin-top: 64px; }
.sum .op { font: 300 60px/1 var(--font); text-align: center; color: var(--muted); align-self: start; margin-top: calc(13.5vw - 30px); }
.sum h3 { font-size: 23px; margin-top: 16px; text-align: center; } .sum p { color: var(--muted); text-align: center; font-size: 17px; max-width: 19em; margin: 6px auto 0; }
@media (min-width: 1320px) { .sum .op { margin-top: 155px; } }
.nt { display: grid; grid-template-columns: 7fr 5fr; gap: 20px 60px; align-items: end; margin-bottom: 52px; }
.nt .lead { margin: 0 0 20px; font-size: 20px; }
.part .purser-note { box-shadow: 0 1px 0 var(--line), 0 34px 60px -34px rgba(11, 28, 44, .45); }
.nt-foot { display: flex; align-items: baseline; gap: 6px 26px; flex-wrap: wrap; margin-top: 34px; font-size: 16px; color: var(--muted); } .nt-foot p { margin: 0 auto 0 0; }

.nt-stop { min-height: 44px; padding: 0; border: 0; background: none; font: 560 16px/1.4 var(--font); color: var(--text); text-decoration: underline; text-underline-offset: 4px; cursor: pointer; }
.nt-stop[hidden] { display: none; }
#note { padding-bottom: 136px; }
.att { display: grid; grid-template-columns: 5fr 7fr; gap: 64px; align-items: center; }
.att p { color: var(--night-soft); font-size: 20px; line-height: 1.45; margin: 24px 0 0; max-width: 24em; } .att .att-by { font-size: 17px; }
#h-att-cv { width: 100%; aspect-ratio: 9 / ${Math.ceil(redTeamRun().run / 9)}; display: block; cursor: crosshair; border-radius: 12px; } .att-say { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 20px; align-items: start; margin-top: 18px; } .att #h-att-name { font-size: 18px; margin: 0; max-width: none; } #h-att-name b { display: block; color: var(--on-night); font-size: 20px; font-weight: 640; }
/* The room the longest name and the longest reason take at this width, so that nothing moves from one attack to the next: the text lies over it. */
.att-room, .att #h-att-name { grid-area: 1 / 1; } .att-room { visibility: hidden; font-style: normal; font-size: 18px; line-height: 1.45; } .att-room::before, .att-room::after { display: block; content: attr(data-why); } .att-room::before { content: attr(data-name); font-size: 20px; font-weight: 640; }
.att-go { grid-area: 1 / 2; display: flex; gap: 8px; } .att-go[hidden] { display: none; } .att-go button { width: 48px; height: 48px; display: grid; place-items: center; padding: 0; border: 1.5px solid var(--night-soft); border-radius: 12px; background: none; color: var(--on-night); cursor: pointer; } .att-go button:hover { border-color: var(--on-night); } .att-go svg { width: 24px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
/* The button stands under the words on the left. Where they are as tall as the wall, they keep room for it. */
.att-all { position: relative; margin-top: -58px; } @media (min-width: 821px) and (max-width: 1240px) { .att { grid-template-columns: 6fr 7fr; gap: 48px; } .att > div:first-child { padding-bottom: 82px; } } @media (min-width: 821px) and (max-width: 959px) { .att h2 { font-size: 52px; } } .att-all summary { list-style: none; color: var(--on-night); } .att-all summary::-webkit-details-marker { display: none; }
.att-all ol { columns: 3; column-gap: 48px; margin: 40px 0 0; padding: 0 0 0 1.9em; font-size: 16px; line-height: 1.45; color: var(--night-soft); } .att-all li { break-inside: avoid; padding: 0 0 14px 4px; } .att-all a { color: var(--on-night); }
.night :focus-visible { outline-color: var(--on-night); }
.lines { display: grid; grid-template-columns: 5fr 7fr; gap: 60px; position: relative; margin-top: 136px; padding-top: 104px; }
.lines::before { content: ""; position: absolute; top: 0; left: var(--gut); right: var(--gut); border-top: 2px solid var(--text); }
.lines + .lines { margin-top: 74px; } .lines:last-child { margin-bottom: 128px; }
.home .lines h2 { font-size: 60px; }
.lines dl { margin: 0; } .lines dt { font-weight: 700; font-size: 23px; line-height: 1.3; letter-spacing: -.02em; } .lines dd { margin: 4px 0 30px; color: var(--muted); max-width: 34em; }
.lines a { color: var(--text); text-underline-offset: 3px; }
@media (max-width: 1080px) {
  .acts { gap: 10px; } .acts .btn { padding: 0 15px; font-size: 16px; }
}
/* A narrow window: the payment, its amount and the button come right under the headline, in the first view. */
@media (max-width: 1180px) {
  .hero .wrap { grid-template-columns: minmax(0, 1fr); gap: 0; padding-bottom: 28px; }
  .hero-t { display: contents; } .hero-t > * { position: relative; z-index: 3; } .hero-t h1 { position: relative; z-index: 3; order: 1; padding-top: 6px; font-size: min(54px, 11.6vw); max-width: 9.6em; } .hero .demo { order: 2; justify-self: center; width: min(532px, 100vw - 20px); margin: 2px calc(10px - var(--gut)) 0; } .hero-t .l { order: 3; font-size: 18px; margin: 26px 0 22px; } .hero .acts { order: 4; } .hero .ww { order: 5; } .hero .award { order: 6; margin: 26px 0 0; }
}
/* A phone with its browser bars out. */
@media (max-width: 1180px) and (max-height: 760px) { .hero-t h1 { font-size: min(31px, 8.6vw); padding-top: 0; } .hero .demo { width: min(532px, 100vw - 20px, max(280px, 100svh - 304px)); } .hero .go { margin-top: 8px; } .hero .d-note { margin-top: 8px; line-height: 1.32; } }
@media (max-width: 820px) {
  .night { padding: 72px 0; } .home h2, .home .lines h2 { font-size: 43px; } .home .lead { font-size: 18px; margin-top: 16px; } .night .lead { margin-bottom: 30px; }
  .part { padding-top: 76px; }
  /* One seal, the whole one, and what its colours stand for; the same words as on a wide screen. */
  .sum { grid-template-columns: minmax(0, 1fr); margin-top: 28px; } .sum .op, .sum > div:not(:last-child) .ring { display: none; } .sum > div:last-child { display: contents; } .sum .ring { order: -1; width: 82%; margin: 0 auto 20px; }
  .sum h3 { text-align: left; margin-top: 18px; font-size: 21px; } .sum p { text-align: left; max-width: none; margin: 2px 0 0; } .sum > div:not(:last-child) h3::before { content: ""; display: inline-block; vertical-align: .16em; width: 34px; height: 9px; margin-right: 12px; border-radius: 3px; background: linear-gradient(90deg, var(--k)); } .sum > div:first-child { --k: #1f3fd6, #7429cf, #cc1f73; } .sum > div:nth-of-type(2) { --k: #007f78, #0e8fb3, #1f3fd6; }
  :root[data-theme="dark"] .sum > div:first-child { --k: #7d95ff, #b184ff, #ff6fb0; } :root[data-theme="dark"] .sum > div:nth-of-type(2) { --k: #2fd0c0, #4cc4ee, #7d95ff; }
  #note { padding-bottom: 76px; } .att { grid-template-columns: minmax(0, 1fr); gap: 40px; } .att p { font-size: 18px; margin-top: 16px; } .att .att-by { font-size: 16px; } .att-say { grid-template-columns: minmax(0, 1fr); gap: 14px; } .att-go { grid-area: 1 / 1; } .att-room, .att #h-att-name { grid-area: 2 / 1; font-size: 17px; } #h-att-name b, .att-room::before { font-size: 18px; } .att-all { margin-top: 26px; } .att-all ol { columns: 1; }
  .nt { grid-template-columns: 1fr; margin-bottom: 30px; } .nt-foot { margin-top: 22px; } .nt-foot p { flex-basis: 100%; }
  .lines { grid-template-columns: 1fr; gap: 28px; margin-top: 76px; padding-top: 56px; } .lines + .lines { margin-top: 26px; } .lines:last-child { margin-bottom: 60px; }
}
`;

/** "Built on": each name under its scene, two by two; Claude, which keeps no record of a payment, as a line below them. */
const RAIL_ROWS_CSS = `
.rail { list-style: none; margin: 40px 0 0; padding: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px 64px; }
.rail a { display: block; padding: 0 0 28px; text-decoration: none; color: inherit; }
.rail b { font-size: 38px; font-stretch: 108%; font-weight: 720 !important; letter-spacing: -.035em; line-height: 1.1; } .rail a:hover b { text-decoration: underline; text-decoration-thickness: 3px; text-underline-offset: 6px; }
.rail a > span { display: block; max-width: 29em; margin-top: 10px; color: var(--muted); font-size: 18px; line-height: 1.45; } .rail em { display: block; font-style: normal; font-weight: 640; margin-top: 10px; }
.rail .plain { grid-column: 1 / -1; border-top: 2px solid var(--text); } .rail .plain a { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 32px 64px; align-items: baseline; padding: 30px 0 0; }
@media (max-width: 820px) { .rail { grid-template-columns: minmax(0, 1fr); margin-top: 20px; gap: 18px; } .rail b { font-size: 30px; } .rail .plain a { grid-template-columns: minmax(0, 1fr); gap: 0; padding-top: 24px; } }
`;

/** Home's seals and its note, both an example's. */
const NOTE_JS = `(() => {
  const EX = ${JSON.stringify(EXAMPLE_NOTE)}, by = (id) => document.getElementById(id);
  const paper = by("h-paper");
  const late = (el, fn) => { if (typeof IntersectionObserver !== "function") { fn(); return; } const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); fn(); } }, { rootMargin: "600px" }); o.observe(el); };
  late(paper, () => PurserSeal.note(paper, EX));
  late(by("signatures"), () => PurserSeal.slots(by("signatures")));
  // The attacks: each seal is drawn from the SHA-256 of the attack's name in the list below it.
  const cv = by("h-att-cv"), rows = [...by("h-att-list").children], names = rows.map((x) => x.textContent), said = by("h-att-name"), arrows = by("h-att-go");
  if (window.crypto && crypto.subtle) late(by("security"), async () => {
    const enc = new TextEncoder(), shas = await Promise.all(names.map(async (n) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(n)))].map((b) => b.toString(16).padStart(2, "0")).join("")));
    const wall = PurserSeal.broken(cv, shas); let i = 0;
    const go = (n) => { if (n < 0 || n >= names.length) return; i = n; wall.hot(n); const why = ${JSON.stringify(`${HOME_COPY.attacks.stopped}: `)} + rows[n].dataset.why + "."; said.firstChild.textContent = names[n] + "."; said.lastChild.textContent = why; cv.setAttribute("aria-valuenow", n + 1); cv.setAttribute("aria-valuetext", names[n] + ". " + why); };
    go(cv.getAttribute("aria-valuenow") - 1); arrows.hidden = false;
    for (const [id, by1] of [["h-att-prev", -1], ["h-att-next", 1]]) by(id).addEventListener("click", () => { said.setAttribute("aria-live", "polite"); go((i + by1 + names.length) % names.length); });
    // The arrows are heard through the words; the wall itself, a slider, says its own.
    cv.addEventListener("focus", () => said.setAttribute("aria-live", "off"));
    const point = (e) => { const b = cv.getBoundingClientRect(), n = wall.at((e.clientX - b.left) * cv.clientWidth / b.width, (e.clientY - b.top) * cv.clientHeight / b.height); if (n >= 0 && n !== i) go(n); };
    cv.addEventListener("pointermove", point); cv.addEventListener("pointerdown", point);
    cv.addEventListener("keydown", (e) => { const n = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: Math.min(i + 9, names.length - 1), ArrowUp: Math.max(i - 9, 0), Home: 0, End: names.length - 1 }[e.key]; if (n === undefined) return; e.preventDefault(); go(n); });
  });
  const band = by("end-band"); if (band) late(band, () => PurserSeal.detail(band, EX.sha));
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
  "Moving the limit pays nothing: the page shows what would happen, by the engine's own rule. The engine's limit for a test company is EUR 500.",
  "No customer uses Purser with real money yet.",
];

export function homePage(run: AgentRun = agentRun()): string {
  const H = HOME_COPY;
  const body = `<main class="home">
<section class="hero"><div class="wrap"><div class="hero-t">${homeHeadingHtml()}
<p class="l">${esc(HOME_LEAD)}</p>
<div class="acts"><a class="btn" href="${HOME_CTA_HREF}">${esc(HOME_CTA)}</a><a class="btn" href="#how">See how it works</a></div>
${worksWithHtml("connections")}
<p class="award" id="${TOUR_ID}"><a href="${PRESS_PATH}">${esc(AWARD_WORDS)}</a>. Test money only, for now.</p></div>
${demoHtml()}</div></section>
<section class="night" id="how" aria-labelledby="h-how"><div class="wrap"><h2 id="h-how">${esc(H.how.head)}</h2><p class="lead">${esc(H.how.lead)}</p>
${windowHtml()}
<p class="wrong">${esc(H.how.wrong)} <a href="security">${esc(H.how.more)}</a></p></div></section>
${twoHtml()}
${noteHtml()}
${attacksHtml()}
${globeHtml()}
${oneInvoiceHtml()}
${builtHtml()}
${connectsHtml()}
${linesHtml("data", H.data.head, H.data.rows.map((r) => ({ title: r.title, html: esc(r.text) })), `<p><a href="privacy">${esc(H.data.more)}</a></p>`, "docs/privacy/data-inventory.md")}
${questionsHtml()}
${whoHtml()}
</main>`;
  return page({
    // Final jury, 13 Nov: / and /home serve this page; /home is its one canonical address.
    title: HOME_TITLE, description: `${HERO} ${CORE_SENTENCE}`, canonical: `${SITE_URL}/home`, og: { title: OG_TITLE, description: OG_DESCRIPTION }, jsonLd: homeJsonLd(), tab: "home", css: `${SEAL_CSS}${HOME_CSS}${GLOBE_CSS}${DEMO_CSS}${MOVING_CSS}${ONE_INVOICE_CSS}${RAILS_CSS}${RAIL_ROWS_CSS}${CONNECTS_CSS}${T0_ZERO_CSS}${WORKS_WITH_CSS}${QUESTIONS_CSS}`, scripts: `${motionTag()}\n${plateTag()}\n${railsTag()}`, body, invite: DEMO_PATH, inviteSeal: true, inviteHead: CLOSING, workers: [PQ_WORKER_PATH], js: `${CFO_FORWARD_JS}\n${pageViewJs("home")}\n${SEAL_JS}\n${WINDOW_JS}\n${NOTE_JS}\n${globeJs()}\n${DEMO_JS}\n${HOME_WEBMCP_JS}`, stage: false,
    // 20 Nov (the owner: "Purser connects to everything and everyone, findable"): the hub of every connection, in the footer.
    links: [[`${REPO_BLOB}${CONNECT_HUB_DOC}`, CONNECT_HUB_LABEL], [NOT_FINISHED[0], NOT_FINISHED[1]]],
    real: HOME_REAL,
    source: `The main recorded run of the site's other pages: ${run.file} (${run.name}).`,
  });
}
