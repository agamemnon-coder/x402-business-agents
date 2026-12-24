// /one-pager (24 Dec 2026, made anew): one A4 page to hand to a business owner. What Purser does, the one thing that
// makes it different (two amounts from the records), what changes for the CFO, what was tested, how a pilot goes, and
// where to ask. The words are /business's where that page has them; every figure is a record's. No price (the owner, 10
// Dec), no name or address (30 Nov), and what is not there yet is said on the same page.
import { SITE_URL } from "../ui/siteUrl.js";
import { PILOT_REPLY_WORKING_DAYS } from "../business/pilotRequest.js";
import { BUSINESS_H1, BUSINESS_HONEST, BUSINESS_RUN, CONTACT_HREF, FIRST_TARGET, PRINT_JS } from "./business.js";
import { proofTiles } from "./home.js";
import { MONEY_FLOW_RECORDS, moneyFlowFacts, type MoneyFlowFacts } from "./moneyFlow.js";
import { PRINT_CSS } from "./printCss.js";
import { siteLink } from "./productPage.js";
import { TRY_URL, esc, icon, page } from "./ui.js";

/** What changes, in an owner's words; what each says is on /proof, /security and /books. */
export const SHEET_CHANGES: readonly [string, string][] = [
  ["Limits an agent cannot pass", "The limit sits on the agent's card itself, not only in our code."],
  ["Checks before money leaves", "Double invoices, changed bank details, orders hidden in an invoice."],
  ["In the books at once", "Every payment is booked with its proof, for you and your accountant."],
];
/** The four steps of a pilot, one line each. */
export const SHEET_STEPS: readonly [string, string][] = [
  ["Ask", `Your name and e-mail. We reply within ${PILOT_REPLY_WORKING_DAYS} working days.`],
  ["Open", "We set up your company and send you a pilot key."],
  ["Add Face ID", "Whoever approves adds it on their phone."],
  ["Run 30 days", "Agents prepare the payments, you sign. Test money."],
];
/** What it costs, without a figure (the owner, 10 Dec). */
export const SHEET_COST = "No credit card, nothing is billed. Pricing after the pilot is agreed with each company.";
/** Where the data is, in the words of /privacy's configs (test/one-pager.test.ts holds them together). */
export const SHEET_DATA = "Your books and documents are stored in the EU; the logs and older engines are not pinned to a region yet. Claude (Anthropic, United States) reads the invoices; you can switch that off.";
export const SHEET_MONEY = "Your money stays in your own Airwallex account. Purser never holds it.";

/** The signed amount that was paid, and the same payment one cent higher that was refused. Without both records: nothing. */
export function centHtml(f: MoneyFlowFacts | null = moneyFlowFacts()): string {
  if (!f?.cent) return "";
  return `<section class="cent" aria-labelledby="op-d" data-rec="${esc(MONEY_FLOW_RECORDS.join(" "))}"><h2 id="op-d">One cent more, and it is refused</h2><div class="pair">
<div class="yes"><span class="w">${icon("check", 18)}Paid</span><b class="n">${esc(f.amount)}</b><p>The CFO signed exactly this with a passkey. Test money, on a simulated bank.</p></div>
<div class="no"><span class="w">${icon("octagon-x", 18)}Refused</span><b class="n">${esc(`${f.cent.currency} ${f.cent.asked}`)}</b><p>The terms changed after the signature, so it no longer counts.</p></div>
</div></section>`;
}

/** What the rails refused, from the run records (Home's tiles; the cent is told above). */
function testedHtml(): string {
  const tiles = proofTiles().filter((t) => !(t.rec ?? "").includes("try-refused"));
  return tiles.length ? `<section><h2>Tested in sandboxes and on a testnet</h2><ul class="row3">${tiles.map((t) => `<li${t.rec ? ` data-rec="${esc(t.rec)}"` : ""}><b>${esc(t.key)}</b><p>${esc(`${t.value}${/\d/.test(t.value) ? " " : ": "}${t.text}`)}</p></li>`).join("")}</ul></section>` : "";
}

const CSS = `.op { padding: 22px 0 28px; } .op .wrap { max-width: 860px; display: grid; gap: 16px; }
.op-bar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; } .op-bar p { margin: 0; font-size: 16px; }
.sheet { padding: clamp(20px, 5vw, 44px); display: grid; gap: 24px; min-width: 0; background: var(--surface); color: var(--text); }
.sheet .sh { display: flex; flex-wrap: wrap; gap: 6px 16px; align-items: center; justify-content: space-between; font-size: 16px; } .sheet .sh b { display: inline-flex; align-items: center; gap: 8px; font-size: 22px; font-weight: 650; letter-spacing: -.02em; }
.sheet h1 { margin: 0; font-size: clamp(30px, 5vw, 40px); line-height: 1.08; letter-spacing: -.03em; font-weight: 650; max-width: 15em; text-wrap: balance; }
.sheet h2 { margin: 0 0 10px; font-size: 18px; line-height: 1.25; font-weight: 650; letter-spacing: -.01em; }
.sheet p { margin: 0; font-size: 16px; line-height: 1.45; overflow-wrap: break-word; color: var(--text); } .sheet .lead { font-size: 18px; margin-top: 12px; max-width: 40em; }
.sheet ul, .sheet ol, .sheet .two { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px 24px; } .sheet li { min-width: 0; } .sheet li b { display: block; font-size: 16px; line-height: 1.35; font-weight: 650; }
.sheet .pair { display: grid; border: 1.5px solid var(--text); border-radius: 14px; overflow: hidden; } .sheet .pair > div { padding: 16px 20px; min-width: 0; } .sheet .pair > .no { border-top: 1.5px solid var(--text); }
.sheet .pair .w { display: inline-flex; align-items: center; gap: 6px; font-size: 16px; font-weight: 650; } .sheet .yes .w { color: var(--ok); } .sheet .no .w { color: var(--bad); }
.sheet .pair .n { display: block; font-size: 30px; line-height: 1.2; font-weight: 650; letter-spacing: -.02em; font-variant-numeric: tabular-nums; margin: 2px 0 4px; }
.sheet ol { counter-reset: s; } .sheet ol li { counter-increment: s; } .sheet ol b::before { content: counter(s) ". "; }
.sheet .cost { margin: -4px 0 12px; } .sheet .sf { border-top: 1.5px solid var(--text); padding-top: 14px; display: grid; gap: 6px; } .sheet .sf .go { display: flex; flex-wrap: wrap; gap: 4px 28px; } .sheet .sf a { color: var(--text); font-weight: 650; overflow-wrap: anywhere; }
@media (min-width: 640px) { .sheet .pair, .sheet .row2 { grid-template-columns: repeat(2, minmax(0, 1fr)); } .sheet .pair > .no { border-top: 0; border-left: 1.5px solid var(--text); } .sheet .row3 { grid-template-columns: repeat(3, minmax(0, 1fr)); } .sheet ol { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
${PRINT_CSS}
@media print { @page { size: A4; margin: 12mm 14mm; } .op .wrap { gap: 0; } .op-bar { display: none !important; } .sheet { border: 0 !important; border-radius: 0; box-shadow: none !important; padding: 0 !important; gap: 15px; }
  .sheet h1 { font-size: 34px; } .sheet h2 { font-size: 17px; margin-bottom: 7px; } .sheet .lead { font-size: 16px; margin-top: 8px; } .sheet p, .sheet li b, .sheet .sh, .sheet .pair .w { font-size: 14.5px; line-height: 1.4; }
  .sheet .pair, .sheet .row2 { grid-template-columns: repeat(2, minmax(0, 1fr)); } .sheet .pair > .no { border-top: 0; border-left: 1.5px solid var(--text); } .sheet .row3 { grid-template-columns: repeat(3, minmax(0, 1fr)); } .sheet ol { grid-template-columns: repeat(4, minmax(0, 1fr)); } .sheet .pair > div { padding: 12px 18px; } .sheet .pair .n { font-size: 27px; } .sheet ul, .sheet ol { gap: 10px 22px; } }`;

/** /one-pager: the sheet, one A4 page when printed ("Save as PDF" is in the browser's print dialog). */
export function onePagerPage(): string {
  const host = SITE_URL.replace(/^https:\/\//, "");
  const to = (path: string) => `<a href="${esc(`${SITE_URL}${path}`)}">${esc(`${host}${path}`)}</a>`;
  const body = `<main class="op"><div class="wrap">
  <div class="op-bar"><p>One page to keep or hand over.</p><button class="btn primary" id="print" type="button" hidden>${icon("download", 18)}Save as PDF</button></div>
  <article class="card sheet" aria-labelledby="op-h">
    <div class="sh"><b>${icon("feather", 22)}Purser</b><span>${esc(host)}</span></div>
    <div><h1 id="op-h">${esc(BUSINESS_H1)}</h1><p class="lead">${esc(BUSINESS_RUN)}</p></div>
    ${centHtml()}
    <section><h2>What changes for you</h2><ul class="row3">${SHEET_CHANGES.map(([t, l]) => `<li><b>${esc(t)}</b><p>${esc(l)}</p></li>`).join("")}</ul></section>
    ${testedHtml()}
    <section><h2>A free pilot, 30 days</h2><p class="cost">${esc(SHEET_COST)}</p><ol>${SHEET_STEPS.map(([t, l]) => `<li><b>${esc(t)}</b><p>${esc(l)}</p></li>`).join("")}</ol></section>
    <div class="row2 two"><section><h2>Who it is for</h2><p>${esc(`${FIRST_TARGET} A starting point, not a proven market segment.`)}</p></section><section><h2>Your money and your data</h2><p>${esc(`${SHEET_MONEY} ${SHEET_DATA}`)}</p></section></div>
    <div class="sf"><div class="go"><p>Ask for a pilot: ${to(`/${CONTACT_HREF}`)}</p><p>Try it now: ${to(TRY_URL)}</p></div><p>${esc(BUSINESS_HONEST)}</p></div>
  </article>
  <p class="noprint">${siteLink("business", "Back to For companies")}</p>
</div></main>`;
  return page({
    title: "One-pager", path: "/one-pager", tab: "business", css: CSS, body, js: PRINT_JS, stage: false,
    description: "Purser on one page: AI agents pay the bills, the CFO signs the exact terms with Face ID. What changes, what was tested and how a free pilot goes. Print it or save it as a PDF.",
    source: "Source: the run records behind the amounts and the tests, cloud/wrangler.jsonc and docs/cloud.md.",
    real: ["Test money only: sandboxes and testnet. No customers, pilots or revenue yet.", "The first target customer is a hypothesis."],
  });
}
