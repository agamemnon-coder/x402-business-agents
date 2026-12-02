// /business, "For companies", and /one-pager, its printable sales sheet. Since 26 Nov, evening (Max: "it needs to be
// something that speaks for itself with a pilot registration, like: Ready for the next step?"), /business is one screen
// that is the registration: the headline and one line, the card as the hero, three points and the three steps that
// follow, over a calm sky (./businessVisuals.ts: atmosphere, not content). Since 30 Nov (the owner: "a pilot request
// that arrives") the form posts to the site's own Worker (worker/src/pilotDesk.ts, PILOT_REQUEST_PATH), which stores the
// name, company, work e-mail and an optional message for 12 months and answers with a reference; the page says
// "Received" with it. Without script the form posts as a plain form. Should the post fail, the fallback is the contact
// on /privacy (30 Nov, the owner: the personal address only on /privacy; no e-mail address in this page or its script).
// /one-pager keeps the whole story on one A4 page.
// Nothing is invented:
//   - every price on /one-pager is read from src/config/pricing.ts (pilot prices; nothing is on sale yet);
//   - its proof tiles are Home's, read from the run records (src/redesign/home.ts proofTiles);
//   - where the data lives is /privacy's own reading of the Workers' configs (src/redesign/privacy.ts residency);
//   - the pilot steps are how Purser Cloud starts a company today (docs/cloud.md); test money only;
//   - "never in the flow of funds" is docs/airwallex-platform.md's; the checks are src/ap/checkerCore.ts's (docs/claims.md).
// The first target customer and the accounting-firm channel are hypotheses (docs/business/model.md) and say so. Built on
// Airwallex; no partnership or endorsement is claimed. No competitor, customer, quote or founder is named.

import { HONEYPOT_FIELD, PILOT_LIMITS, PILOT_REPLY_WORKING_DAYS, PILOT_REQUEST_PATH, PILOT_RETENTION_WORDS } from "../business/pilotRequest.js";
import { PRICING, PRICING_LINE, euro } from "../config/pricing.js";
import { SITE_URL } from "../ui/siteUrl.js";
import { CLOUD_SETUP_URL, START_STEPS, proofTiles, type ProofTile } from "./home.js";
import { PRICING_LEAD } from "./pricing.js";
import { COMPANY_LEGAL, COMPANY_LINE, COMPANY_PENDING, residency } from "./privacy.js";
import { repoHref, siteLink } from "./productPage.js";
import { BUSINESS_HEAD, BUSINESS_LINE, BUSINESS_QUESTION, BUSINESS_SKY_CSS, BUSINESS_SKY_HTML, BUSINESS_TONES } from "./businessVisuals.js";
import { FOOTER_COMMIT, TRY_URL, esc, icon, page } from "./ui.js";
import { picon } from "./proofIcons.js";
import { MONEY_FLOW_RECORDS, moneyFlowFacts, type MoneyFlowFacts } from "./moneyFlow.js";

/** The fallback beside the form (30 Nov, the owner: the personal address only on /privacy): the contact there. */
export const PILOT_CONTACT = "privacy#contact";
export const PILOT_CONTACT_LABEL = "use the contact on the privacy page";
export const BUSINESS_LABEL = "Founding Partner Pilot · test money only";
/** The one-line position (Max, 21 Nov), said word for word wherever Purser is positioned. */
export const POSITION = "Purser is the CFO control plane for AI-initiated business payments: it checks the supplier, enforces the mandate, binds approval to the exact payment, and reconciles the result.";
/**
 * The 30-Day Founding Partner Pilot (Max, 21 Nov): an early-access design-partner programme beside the plans, not a
 * permanent free offer and not a discount; the plans and their pilot prices stay as they are. Sandbox and test money
 * until the go-live requirements (docs/go-live.md) are met; no production payments are promised before that.
 */
export const FOUNDING_NAME = "30-Day Founding Partner Pilot";
export const FOUNDING_CTA = "Become a Founding Partner";
// Review, 21 Nov: no scarcity or hype ("limited availability", "shape the future"): what the pilot is, plainly.
export const FOUNDING_TEXT = "Get 30 days of guided access to Purser: your agents do the routine payments, and a person approves every critical one.";
export const GO_LIVE_DOC = "docs/go-live.md";
export const FOUNDING_POINTS: readonly string[] = [
  "No credit card. No automatic conversion or billing.",
  "A defined onboarding and one clearly scoped financial workflow.",
  "Direct access to the team: your feedback shapes the product.",
  "Sandbox and test money until the go-live requirements are met.",
];
export const BUSINESS_H1 = "Let AI agents pay. Keep the CFO in control.";
export const BUSINESS_LEAD = POSITION;
export const ONE_PAGER_PATH = "one-pager";
/** Max, 21 Nov: a pilot runs only under a written agreement, and no real payment comes before the production checks. */
export const PILOT_AGREEMENT = "Pilots run only under a written agreement: scope, responsibilities, liability, privacy and access are agreed in writing beforehand. No real payments before the production checks are met.";
/** Max, 21 Nov: the first target group, said as a starting point and not as a proven segment. */
export const FIRST_TARGET = "Our first target group: EU companies of 20 to 200 employees using Airwallex, paying suppliers and software in several currencies, with a CFO, a fractional CFO or an accountant.";
export const FIRST_TARGET_NOTE = "A starting point, not a proven market segment. Other companies can still register interest.";
/** The "Try it" step's own tag on Home ("2 minutes · deleted after 24 h"). */
const TRY_TAG = START_STEPS[0]!.tag;

/** What changes for the company, each with where it is shown. */
export const OUTCOMES: readonly { icon: string; title: string; line: string; href: string; label: string }[] = [
  { icon: "scan-face", title: "The CFO signs the exact terms", line: "Over a limit, a payment waits for the CFO's Face ID. Change one cent and the signature breaks.", href: "verify", label: "Verify a payment" },
  { icon: "lock", title: "Limits live in the rails", line: "Airwallex card limits, Alta mandates on chain, Visa via Airwallex Airi. Not a prompt.", href: "proof", label: "The proof" },
  { icon: "file-check", title: "Checks before money leaves", line: "Duplicate or split invoices, changed bank details, instructions hidden in an invoice.", href: "security", label: "Security" },
  { icon: "receipt", title: "In the books at once", line: "Every payment posted with its proof (T:0), for you and your accountant.", href: "books", label: "Books" },
];

/** The pilot, as Purser Cloud starts a company today (docs/cloud.md). */
export const PILOT_STEPS: readonly { icon: string; title: string; line: string }[] = [
  { icon: "mail", title: "Write to us", line: "Tell us how you pay suppliers today." },
  { icon: "building-2", title: "We set up your company", line: "In Purser Cloud, with a starter key." },
  { icon: "scan-face", title: "Add your passkey", line: "Face ID on the CFO's phone." },
  { icon: "zap", title: "Run your workflow, 30 days", line: "Agents propose, the CFO signs. Test money." },
];

/** The buyer's first questions, each answered from what is built, with where to check it (the README carries the judges' ones word for word; /one-pager its "data" answer). */
export interface Faq { id: string; q: string; a: string; links: [string, string][] }
export function faqs(): Faq[] {
  // /privacy's reading of the configs: the database and the documents in the EU, the engine not pinned yet, AI and alerts opt-in.
  const z = Object.fromEntries(residency().map((r) => [r.id, r.zone]));
  if (z.db !== "eu" || z.docs !== "eu" || z.engine !== "open" || z.ai !== "out") throw new Error("/business: where the data lives no longer reads as /privacy has it");
  return [
    { id: "wrong", q: "What if the AI is wrong?", a: "It only proposes. Code checks every invoice and every payment against the limits the CFO signed; anything over them waits for the CFO's Face ID. If an agent tries anyway, the rail refuses: in test runs Airwallex declined a card charge over its limit, and Alta refused an over-cap payment on chain.", links: [["proof", "The proof"], ["security", "Security"]] },
    { id: "liable", q: "Who is liable for a payment?", a: `Your company stays the payer, from its own Airwallex account: Purser is never in the flow of funds. Each payment carries the CFO's signature over its exact terms, and a receipt anyone can verify. ${PILOT_AGREEMENT}`, links: [["verify", "Verify a receipt"], [repoHref(GO_LIVE_DOC), "The production checks"]] },
    { id: "data", q: "Where is my data?", a: "Purser Cloud's database and documents are in the EU (western Europe, EU jurisdiction); each company's engine and its logs are not pinned to a region yet. Claude and e-mail or WhatsApp alerts leave the EU only when switched on. Access, export and erasure are built in.", links: [["privacy", "Privacy"]] },
    { id: "bank", q: "Do I change banks?", a: "No. Purser works on your company's own Airwallex account, today with an API key you create there. Connecting by signing in at Airwallex is built, not live yet.", links: [["airwallex", "Airwallex"]] },
    { id: "cost", q: "What does it cost?", a: `The ${FOUNDING_NAME} is free, with no credit card and no automatic billing. After it, the plans: ${PRICING_LINE} ${PRICING_LEAD} These prices are not yet validated with customers.`, links: [["one-pager", "The plans"]] },
    // Review, 21 Nov: the questions a judge asks that the page did not answer yet. Short, and only what is built or
    // stated as a hypothesis; no other company named.
    { id: "bypass", q: "Can an agent bypass Purser?", a: "Only routes connected to Purser are protected. An agent pays through the routes Purser governs (the company's Airwallex account, through Purser, and the agents' Alta mandates); a wallet, card or key it can reach outside Purser is not governed by it.", links: [["security#not-finished", "What is not finished"]] },
    { id: "moat", q: "What is the moat if the code is open source?", a: "The code is MIT: anyone may run it. What a company would pay for is the hosted service: the rails kept current with Airwallex and Alta, the CFO's policy, passkeys and audit log operated for it, and support. A hypothesis, not tested with customers.", links: [[repoHref("docs/business/model.md"), "The business model"]] },
    { id: "tools", q: "Why not an existing spend or AP tool?", a: "They control a person with a card, or review an invoice after it is paid. Purser sits before the payment for an AI agent: code holds the agent's limit, and above it the CFO signs the exact terms, which the rail then carries.", links: [["proof", "The proof"]] },
    { id: "airwallex", q: "Why isn't this just Airwallex?", a: "Purser runs on Airwallex and uses its own controls. It adds what sits on top for agents: one CFO policy across Airwallex and Alta, a passkey over the exact terms before the API call, and a hash-chained audit log.", links: [["airwallex", "Airwallex"]] },
    { id: "start", q: "How long does it take to start?", a: `Try it yourself first: ${TRY_TAG}. A Founding Partner pilot starts with a defined onboarding: we set up your company and send a starter key, you add your passkey, and we scope one workflow with you. Then it runs for 30 days.`, links: [[TRY_URL, "Try it"], ["business#pilot", "The pilot"]] },
  ];
}

/** /one-pager's button: the browser's own print dialog, where "Save as PDF" is. */
export const PRINT_JS = `(function () { var b = document.getElementById("print"); if (b) { b.hidden = false; b.addEventListener("click", function () { window.print(); }); } })();`;

/** /one-pager's shared parts: its notes, the proof tiles and the plans. */
export const BUSINESS_CSS = `.bz-sub { margin: 0; color: var(--muted); font-size: 15px; line-height: 1.45; max-width: 46em; }
/* The proof tiles (Home's, from the run records). */
.bz-proof { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); }
.bz-proof a { display: grid; gap: 2px; padding: 12px 14px; border-radius: 14px; background: var(--sunken); color: inherit; text-decoration: none; min-height: 44px; min-width: 0; }
.bz-proof a:hover { outline: 2px solid var(--accent); }
.bz-proof .k { display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 700; color: var(--accent); }
.bz-proof .v { font-size: 20px; font-weight: 760; letter-spacing: -.01em; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.bz-proof .t { font-size: 14px; line-height: 1.35; overflow-wrap: anywhere; }
.bz-proof .g { justify-self: start; font-size: 14px; font-weight: 650; color: var(--muted); background: var(--surface); border-radius: 999px; padding: 1px 8px; margin-top: 4px; }
.bz-price { display: grid; gap: 8px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); }
.bz-price div { padding: 14px 16px; border-radius: 14px; background: var(--sunken); display: grid; gap: 2px; min-width: 0; }
.bz-price b { font-size: 14px; color: var(--muted); font-weight: 650; }
.bz-price span.v { font-size: 24px; font-weight: 780; letter-spacing: -.02em; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.bz-price span.v small { font-size: 14px; font-weight: 600; color: var(--muted); letter-spacing: 0; }
.bz-price small.d { font-size: 14px; color: var(--muted); }`;

/** Home's proof tiles (every value from a run record), as compact chips; links made relative to the page. */
export function proofChips(tiles: ProofTile[] = proofTiles()): string {
  if (!tiles.length) return "";
  return `<ul class="bz-proof">${tiles.map((t) => `<li${t.rec ? ` data-rec="${esc(t.rec)}"` : ""}><a href="${esc(t.href)}"${t.external ? ' target="_blank" rel="noopener"' : ""}><span class="k">${icon(t.icon, 14)}${esc(t.key)}</span><span class="v">${esc(t.value)}</span><span class="t">${esc(t.text)}</span><span class="g">${esc(t.tag)}</span></a></li>`).join("")}</ul>`;
}

/**
 * The fee per payout in one line (review, 21 Nov): its ceiling is the paying code's (FEE_BPS_CAP, src/airwallex/
 * platform.ts: 100 basis points, 1% of the payout); its rate is not set as a price, so a pilot agrees it.
 */
export const FEE_LINE = `Collected through Airwallex with each payout; capped at ${PRICING.platformFee.capBps / 100}% of the payout in code (FEE_BPS_CAP); rate agreed in the pilot`;
/** The label of the link to Purser Cloud's #/start (review, 21 Nov): it is for a company that was sent a starter key. */
export const STARTER_KEY_LABEL = "Have a starter key?";

export function priceHtml(): string {
  const { starter, business, platformFee } = PRICING;
  return `<div class="bz-price" data-rec="src/config/pricing.ts">
  <div><b>${esc(starter.name)}</b><span class="v">${esc(euro(starter.monthlyCents))} <small>a month</small></span><small class="d">${esc(`${starter.invoicesIncluded} invoices, then ${euro(starter.extraInvoiceCents)} each`)}</small></div>
  <div><b>${esc(business.name)}</b><span class="v"><small>from</small> ${esc(euro(business.fromMonthlyCents))} <small>a month</small></span><small class="d">${esc(business.includes.map((x, i) => (i ? x.toLowerCase() : x)).join(", "))}</small></div>
  <div><b>${esc(platformFee.name)}</b><span class="v"><small>a small fee per payout</small></span><small class="d">${esc(FEE_LINE)}</small></div>
</div>`;
}

export const PILOT_APPLY = "Apply for the pilot";
/** 30 Nov (the owner): the form sends the request itself; the note says what is kept and for how long. */
export const PILOT_FORM_NOTE = `Sends your request to the Purser team; we keep it ${PILOT_RETENTION_WORDS} to answer it.`;
/** What the visitor fills in (30 Nov, the owner: only these four; the earlier questions and volumes are gone). */
export interface PilotForm { name: string; company: string; email: string; message?: string }
/** The words the form says while it sends, when a field still needs filling in, and when the request did not go through. */
export const PILOT_SENDING = "Sending…";
export const PILOT_MISSING = "Please fill in the fields marked in red.";
export const PILOT_FAILED = "Not sent. Please try again, or use the contact on the privacy page (the link below).";
/**
 * The page's one script (the globe after it): on submit (after the browser's own validation) it posts the four fields
 * and the form's own key to PILOT_REQUEST_PATH, same origin, and shows the Worker's answer ("Received", the reference)
 * as text. One request at a time: the button waits while it sends, and a second click or a resubmit carries the same key,
 * so the Worker keeps one request; a changed field makes a new key. Nothing parsed as markup, nothing stored here.
 */
export const PILOT_JS = `(function () {
  var PATH = ${JSON.stringify(PILOT_REQUEST_PATH)};
  var form = document.getElementById("pilot-form");
  if (!form) return;
  var st = document.getElementById("pilot-status"), btn = form.querySelector('button[type="submit"]'), key = form.elements.namedItem("idempotency_key");
  function newKey() { var a = new Uint8Array(16); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join(""); }
  if (key) key.value = newKey();
  var busy = false, done = false;
  form.addEventListener("input", function () { if (key && !busy) key.value = newKey(); });
  function say(t, kind) { if (!st) return; st.textContent = t; st.className = "bzf-st " + kind; st.hidden = false; }
  function v(n) { var el = form.elements.namedItem(n); return el ? el.value : ""; }
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (busy || done) return;
    form.classList.add("tried");
    if (!form.reportValidity()) { say(${JSON.stringify(PILOT_MISSING)}, "bad"); return; }
    var f = { name: v("name"), company: v("company"), email: v("email"), message: v("message") };
    busy = true; if (btn) btn.disabled = true; say(${JSON.stringify(PILOT_SENDING)}, "wait");
    function failed() { busy = false; if (btn) btn.disabled = false; say(${JSON.stringify(PILOT_FAILED)}, "bad"); }
    fetch(PATH, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: f.name, company: f.company, email: f.email, message: f.message, ${HONEYPOT_FIELD}: v(${JSON.stringify(HONEYPOT_FIELD)}), idempotency_key: key ? key.value : "" }) })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, b: b }; }, function () { return { ok: false, b: null }; }); })
      .then(function (x) {
        if (!x.ok || !x.b || typeof x.b.reference !== "string" || typeof x.b.message !== "string") { failed(); return; }
        busy = false; done = true; form.setAttribute("data-ref", x.b.reference); say(x.b.message, "ok");
      }, failed);
  });
})();`;

/** Three points under the form, each true of the pilot as it is offered (FOUNDING_POINTS, PILOT_AGREEMENT). */
export const PILOT_TRUST: readonly [string, string][] = [["flask-conical", "Test money only"], ["credit-card", "No card, no billing"], ["file-check", "Written agreement"]];

/** /business's own style (its sky's with it): the site's base comes from page(). */
export const PAGE_CSS = `body { background: var(--bg); }
/* One screen: the words on the left, the registration on the right, the sky behind both. */
main.bzp { position: relative; isolation: isolate; overflow: hidden; min-height: calc(100vh - 73px); min-height: calc(100svh - 73px); display: grid; align-items: center; }
.bzp .wrap { max-width: 1160px; width: 100%; }
.bzg { display: grid; gap: 40px; grid-template-columns: minmax(0, 1fr); align-items: center; padding: clamp(24px, 4vh, 64px) 0 clamp(110px, 13vh, 160px); }
@media (min-width: 1000px) { .bzg { grid-template-columns: minmax(0, 1fr) minmax(420px, 460px); gap: clamp(48px, 7vw, 120px); } }
p.bz-pill { margin: 0; display: inline-flex; align-items: center; gap: 9px; padding: 6px 13px 6px 11px; border-radius: 999px; border: 1px solid var(--glass-line); background: color-mix(in srgb, var(--surface) 55%, transparent);
  -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); font: 600 13px/1.3 var(--mono); letter-spacing: .04em; color: var(--muted); }
p.bz-pill i { width: 7px; height: 7px; border-radius: 50%; background: var(--amb); box-shadow: 0 0 0 4px color-mix(in srgb, var(--amb) 20%, transparent); }
.bzp h1 { margin: 26px 0 0; font-size: clamp(38px, 4.6vw, 66px); font-weight: 780; letter-spacing: -.04em; line-height: 1.02; text-wrap: balance; }
.bzp h1 span { display: block; padding-bottom: .08em; background: var(--grad-text); -webkit-background-clip: text; background-clip: text; color: transparent; }
p.bz-a { margin: 22px 0 0; max-width: 25em; font-size: clamp(17px, 1.45vw, 20px); line-height: 1.5; color: var(--muted); }
/* What happens next: three steps on one line, numbered. */
.bz-nx { margin: 44px 0 0; max-width: 560px; }
.bz-nx h2 { margin: 0 0 14px; font: 600 12.5px/1.3 var(--mono); letter-spacing: .14em; text-transform: uppercase; color: var(--faint); }
ol.bz-nx-s { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 14px; }
.bz-nx-s li { position: relative; display: grid; gap: 10px; align-content: start; font-size: 14.5px; font-weight: 600; line-height: 1.35; color: var(--text); }
/* Each step in its meaning-colour: you write (indigo), the company is set up (sky), the CFO's passkey (violet). */
.bz-nx-s li { --t: var(--g0); } .bz-nx-s li:nth-child(2) { --t: var(--sky); } .bz-nx-s li:nth-child(3) { --t: var(--accent); }
.bz-nx-s li b { position: relative; z-index: 1; display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; font: 700 12.5px/1 var(--mono); color: color-mix(in srgb, var(--t) 82%, var(--text)); background: color-mix(in srgb, var(--t) 16%, var(--bg)); border: 1px solid color-mix(in srgb, var(--t) 45%, transparent); }
.bz-nx-s li:not(:last-child)::after { content: ""; position: absolute; left: 34px; right: -6px; top: 13px; height: 1px; background: linear-gradient(90deg, color-mix(in srgb, var(--t) 60%, transparent), color-mix(in srgb, var(--text) 12%, transparent)); }
/* The registration: one glass card, lit along its top edge. */
.bzf { position: relative; padding: 26px 28px; border-radius: 26px; min-width: 0;
  background: linear-gradient(180deg, color-mix(in srgb, var(--surface) 84%, transparent), color-mix(in srgb, var(--surface) 66%, transparent));
  border: 1px solid var(--glass-line); box-shadow: inset 0 1px 0 rgba(255, 255, 255, .07), 0 60px 120px -50px var(--glow), 0 30px 70px -44px rgba(8, 6, 28, .7);
  -webkit-backdrop-filter: blur(24px) saturate(1.3); backdrop-filter: blur(24px) saturate(1.3); }
/* The lit top edge: approval violet at its heart, money-moving sky and paid emerald toward its ends. */
.bzf::before { content: ""; position: absolute; left: 10%; right: 10%; top: -1px; height: 1px; background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--sky) 70%, #fff) 22%, color-mix(in srgb, var(--accent) 85%, #fff) 50%, color-mix(in srgb, var(--ok) 70%, #fff) 78%, transparent); }
.bzf h2 { margin: 0; font-size: 20px; font-weight: 730; letter-spacing: -.02em; line-height: 1.25; }
.bzf > p { margin: 6px 0 0; font-size: 14.5px; line-height: 1.45; color: var(--muted); }
form.bzf-g { margin: 18px 0 0; display: grid; gap: 12px; grid-template-columns: minmax(0, 1fr); }
.bzf-g label { display: grid; gap: 6px; min-width: 0; font-size: 14px; font-weight: 600; }
.bzf-g input:not([type="hidden"]), .bzf-g textarea { box-sizing: border-box; width: 100%; min-height: 46px; padding: 10px 14px; border-radius: 13px; border: 1px solid color-mix(in srgb, var(--text) 13%, var(--border));
  background: color-mix(in srgb, var(--bg) 62%, var(--surface)); color: var(--text); font: 500 16px/1.4 Inter, system-ui, sans-serif; transition: border-color .15s ease, box-shadow .15s ease; }
.bzf-g textarea { min-height: 88px; resize: vertical; }
.bzf-g ::placeholder { color: var(--faint); opacity: 1; }
.bzf-g input:hover, .bzf-g textarea:hover { border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); }
.bzf-g input:focus-visible, .bzf-g textarea:focus-visible { outline: none; border-color: var(--accent); box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 22%, transparent); }
.bzf-g.tried :invalid, .bzf-g :user-invalid { border-color: var(--bad); box-shadow: 0 0 0 3px color-mix(in srgb, var(--bad) 16%, transparent); }
/* Name and company side by side where there is room. */
.bzf-g .two { display: grid; gap: 12px; grid-template-columns: minmax(0, 1fr); }
@media (min-width: 420px) { .bzf-g .two { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
/* The message: optional, a few lines, grows with the reader's hand (resize vertical only). */
.bzf-g label small { font-weight: 500; color: var(--faint); font-size: 13px; }
/* The honeypot (src/business/pilotRequest.ts): out of sight and out of the layout, never reached by a person. */
.bzf-g .hp { position: absolute; left: -10000px; top: auto; width: 1px; height: 1px; overflow: hidden; }
.bzf-g .act { display: grid; gap: 10px; }
.bzf-g .act .btn:disabled { opacity: .6; cursor: progress; }
.bzf-g .act .btn { width: 100%; justify-content: center; height: auto; min-height: 54px; padding: 13px 22px; border-radius: 15px; font-size: 16.5px; white-space: normal; }
.bzf-g .act p { margin: 0; text-align: center; font-size: 13.5px; line-height: 1.5; color: var(--muted); text-wrap: balance; }
.bzf-g .act a { color: var(--accent); font-weight: 650; }
.bzf-st { margin: 0; padding: 11px 13px; border-radius: 12px; font-size: 14px; font-weight: 550; line-height: 1.45; }
.bzf-st.ok { color: var(--ok); background: color-mix(in srgb, var(--ok) 10%, transparent); border: 1px solid color-mix(in srgb, var(--ok) 35%, transparent); }
.bzf-st.wait { color: var(--muted); background: color-mix(in srgb, var(--text) 5%, transparent); border: 1px solid var(--glass-line); }
.bzf-st.bad { color: var(--bad); background: color-mix(in srgb, var(--bad) 8%, transparent); border: 1px solid color-mix(in srgb, var(--bad) 35%, transparent); }
.bzf-st[hidden] { display: none; }
/* Three short points under the card. */
ul.bzt { list-style: none; margin: 16px 0 0; padding: 0; display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 16px; }
ul.bzt li { display: inline-flex; align-items: center; gap: 6px; font-size: 13.5px; font-weight: 550; color: var(--muted); white-space: nowrap; }
ul.bzt li .i { width: 15px; height: 15px; color: var(--accent); }
/* Test money amber, no billing sky, the written agreement violet (the console's meanings). */
ul.bzt li:nth-child(1) .i { color: var(--amb); } ul.bzt li:nth-child(2) .i { color: var(--sky); }
/* What you need, what we need from you (30 Nov): two short lists under the steps; the review links under the card. */
.bz-need { margin: 30px 0 0; max-width: 560px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
/* 2 Dec (site audit): the sky's route dots ran behind the checklist's words; a quiet surface under both lists keeps the
   words on a plain ground (the dots stay behind it, unchanged). */
.bz-need, .bz-nx { position: relative; padding: 14px 16px; border-radius: 16px; background: color-mix(in srgb, var(--bg) 90%, transparent); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); }
.bz-need h2 { margin: 0 0 10px; font: 600 12.5px/1.3 var(--mono); letter-spacing: .14em; text-transform: uppercase; color: var(--faint); }
.bz-need ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.bz-need li { display: grid; grid-template-columns: 14px 1fr; gap: 8px; align-items: start; font-size: 14.5px; line-height: 1.4; color: var(--muted); }
.bz-need li .i { width: 14px; height: 14px; margin-top: 3px; color: var(--ok, var(--accent)); }
p.bz-rev { margin: 12px 0 0; text-align: center; font-size: 14px; color: var(--muted); }
/* The plans after the pilot (2 Dec): the one-pager's prices, from src/config/pricing.ts; who runs this, under them. */
.bz-plans, .bz-who { margin: 18px 0 0; padding: 16px 18px; border-radius: 18px; background: color-mix(in srgb, var(--surface) 86%, transparent); border: 1px solid var(--glass-line, var(--border)); }
.bz-plans h2, .bz-who h2 { margin: 0 0 10px; font: 600 12.5px/1.3 var(--mono); letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
.bz-plans .bz-price { display: grid; gap: 8px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); }
.bz-plans .bz-price div { padding: 12px 14px; border-radius: 14px; background: var(--sunken, color-mix(in srgb, var(--text) 4%, transparent)); display: grid; gap: 2px; min-width: 0; align-content: start; }
.bz-plans .bz-price b { font-size: 14px; color: var(--muted); font-weight: 650; }
.bz-plans .bz-price span.v { font-size: 22px; line-height: 1.25; font-weight: 780; letter-spacing: -.02em; font-variant-numeric: tabular-nums; color: var(--text); }
@media (max-width: 520px) { .bz-plans .bz-price { grid-template-columns: minmax(0, 1fr); } }
.bz-plans .bz-price span.v small { font-size: 13.5px; font-weight: 600; color: var(--muted); letter-spacing: 0; }
.bz-plans .bz-price small.d { font-size: 13.5px; line-height: 1.4; color: var(--muted); }
.bz-plans small.n { display: block; margin-top: 8px; font-size: 13.5px; color: var(--muted); }
.bz-who p { margin: 0; font-size: 14.5px; line-height: 1.5; color: var(--text); }
.bz-who p.bz-who-l { margin-top: 6px; color: var(--muted); }
.bz-who a { color: var(--accent); font-weight: 600; display: inline-flex; align-items: center; min-height: 32px; }
p.bz-rev a { display: inline-flex; align-items: center; min-height: 44px; }
/* The page's own footer: one line. */
footer.bzfoot { position: relative; padding: 20px 0 28px; background: var(--bg); }
footer.bzfoot p { margin: 0; display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 14px; font-size: 14px; line-height: 1.5; color: var(--faint); text-align: center; }
footer.bzfoot a { color: var(--muted); }
@media (prefers-reduced-motion: reduce) { .bzf-g input, .bzf-g textarea { transition: none; } }
/* Under 1000 px one column: the words, the card, then what happens next (the left column's parts become the grid's). */
@media (max-width: 999px) { .bzg { gap: 0; } .bzl { display: contents; } p.bz-pill { justify-self: start; }
  .bzr { order: 1; width: 100%; max-width: 520px; justify-self: center; margin-top: 34px; } .bz-nx { order: 2; width: 100%; max-width: 520px; justify-self: center; } .bz-need { order: 3; width: 100%; max-width: 520px; justify-self: center; } }
@media (max-width: 520px) { p.bz-pill { font-size: 12px; letter-spacing: 0; } .bzg { padding-bottom: 96px; } .bzf { padding: 22px 16px; border-radius: 22px; } .bzp h1 { font-size: clamp(32px, 9vw, 40px); } .bz-nx { margin-top: 30px; } .bz-nx-s li { font-size: 14px; } .bz-need { grid-template-columns: minmax(0, 1fr); } }
${BUSINESS_TONES}
${BUSINESS_SKY_CSS}`;

/** What happens after the form, in three steps (Purser Cloud starts a company this way today: docs/cloud.md). */
export const NEXT_HEAD = "What happens next";
export const NEXT_STEPS: readonly string[] = ["Write to us", "We set up your company", "Your CFO adds a passkey"];
/**
 * 30 Nov (buyer review: "what do I need to start, and what do you need from me?"): two short lists beside the steps, each
 * line only what the code and docs say. Purser works on the company's own Airwallex account with an API key made there
 * (the FAQ "Do I change banks?"); invoices arrive as PDF by e-mail or upload (docs/cloud.md: the inbound e-mail handler
 * and POST /v1/engine/documents); the CFO approves with a passkey (Face ID). No setup time is given: none is measured.
 */
export const NEED_HEAD = "What you need";
export const NEED: readonly string[] = ["Your own Airwallex account", "Invoices as PDF, by e-mail or upload", "A CFO with a passkey (Face ID)"];
export const FROM_YOU_HEAD = "What we need from you";
export const FROM_YOU: readonly string[] = ["One workflow and your CFO's limits", "An API key from your Airwallex account", "Your CFO's passkey"];
/** Beside the form: what a company's security and legal review reads first (the DPA is a template, not signed). */
export const DPA_TEMPLATE_URL = repoHref("docs/compliance/templates/dpa.md");
export const REVIEW_LINKS: readonly [string, string][] = [["security", "Security"], ["privacy", "Privacy"], [DPA_TEMPLATE_URL, "DPA template"]];
/** The card's line under its name: free, and when the team answers (src/business/pilotRequest.ts). */
// 2 Dec (site audit): the card says what the key is: a starter key for a sandbox company in Purser Cloud, test money.
export const PILOT_CARD_LINE = `Free for 30 days, on a sandbox key: test money, no real payments. We reply within ${PILOT_REPLY_WORKING_DAYS} working days.`;
/**
 * Who runs this (2 Dec, site audit: a buyer asked who is behind it): the controller as /privacy says it (COMPANY_LINE,
 * COMPANY_PENDING; a company's name, address and KvK number once one is registered), the maintainer's GitHub profile
 * (GOVERNANCE.md: one maintainer, the repository's owner) and where to reach them.
 */
export const WHO_RUNS_HEAD = "Who runs this";
export const WHO_RUNS = COMPANY_LEGAL ? `${COMPANY_LEGAL.name}, the Netherlands (EU).` : `Purser is ${COMPANY_LINE.charAt(0).toLowerCase()}${COMPANY_LINE.slice(1)}. ${COMPANY_PENDING}`;
export const MAINTAINER_URL = "https://github.com/agamemnon-coder";
const whoRunsHtml = () => `<section class="bz-who" aria-labelledby="bzwho-h"><h2 id="bzwho-h">${esc(WHO_RUNS_HEAD)}</h2><p>${esc(WHO_RUNS)}</p><p class="bz-who-l"><a href="${MAINTAINER_URL}" target="_blank" rel="noopener">${esc("@agamemnon-coder on GitHub")}<span class="vh"> (new tab)</span>&nbsp;↗</a> · <a href="privacy#contact">${esc("Contact")}</a> · <a href="${repoHref("GOVERNANCE.md")}" target="_blank" rel="noopener">${esc("Governance")}<span class="vh"> (GitHub, new tab)</span>&nbsp;↗</a></p></section>`;
/** The site's "Contact" (30 Nov, the owner): the pilot's form, in place of a personal address in every footer. */
export const CONTACT_HREF = "business#pilot";

export function businessPage(): string {
  // 22 Nov (Max: "far too much text"): the question, one line, one visual and the form. 26 Nov, evening (Max: "/business
  // still looks ugly and the homepage is still the same as the /business ... Ready for the next step? and something with
  // the AI and fintech"): one screen that is the registration: the headline and one line, the card as the hero, three
  // points under it and the three steps that follow, over a calm sky (./businessVisuals.ts). 30 Nov (the owner): the
  // pilot's outcome as the headline, and the form sends the request to the site's own Worker (PILOT_REQUEST_PATH).
  const field = (name: string, label: string, attrs: string) => `<label><span>${esc(label)}</span><input name="${name}" ${attrs} required></label>`;
  // The headline's last words carry the gradient.
  const cut = BUSINESS_HEAD.lastIndexOf(" can ") + 5;
  const [h1a, h1b] = [BUSINESS_HEAD.slice(0, cut).trim(), BUSINESS_HEAD.slice(cut)];
  const body = `<main class="bzp">
${BUSINESS_SKY_HTML}
<div class="wrap"><div class="bzg">
<div class="bzl">
<p class="bz-pill"><i aria-hidden="true"></i>${esc(BUSINESS_LABEL)}</p>
<h1 id="bzh-h">${esc(h1a)} <span>${esc(h1b)}</span></h1>
<p class="bz-a">${esc(BUSINESS_LINE)}</p>
<section class="bz-nx" aria-labelledby="bznx-h"><h2 id="bznx-h">${esc(NEXT_HEAD)}</h2><ol class="bz-nx-s">${NEXT_STEPS.map((s, i) => `<li><b>${i + 1}</b>${esc(s)}</li>`).join("")}</ol></section>
<div class="bz-need"><section aria-labelledby="bzneed-h"><h2 id="bzneed-h">${esc(NEED_HEAD)}</h2><ul>${NEED.map((s) => `<li>${picon("check", 14)}${esc(s)}</li>`).join("")}</ul></section><section aria-labelledby="bzyou-h"><h2 id="bzyou-h">${esc(FROM_YOU_HEAD)}</h2><ul>${FROM_YOU.map((s) => `<li>${picon("check", 14)}${esc(s)}</li>`).join("")}</ul></section></div>
</div>
<div class="bzr" id="pilot">
<section class="bzf" aria-labelledby="bzf-h"><h2 id="bzf-h">${esc(FOUNDING_NAME)}</h2><p>${esc(PILOT_CARD_LINE)}</p>
<form class="bzf-g" id="pilot-form" action="${PILOT_REQUEST_PATH}" method="post" aria-labelledby="bzf-h" novalidate>
<div class="two">${field("name", "Name", `type="text" autocomplete="name" maxlength="${PILOT_LIMITS.name}" placeholder="Ada Jansen"`)}
${field("company", "Company", `type="text" autocomplete="organization" maxlength="${PILOT_LIMITS.company}" placeholder="Northwind B.V."`)}</div>
${field("email", "Work email", `type="email" autocomplete="email" maxlength="${PILOT_LIMITS.email}" placeholder="ada@company.com"`)}
<label><span>${esc("Message")} <small>${esc("optional")}</small></span><textarea name="message" rows="3" maxlength="${PILOT_LIMITS.message}" placeholder="${esc("How do you pay supplier invoices today?")}"></textarea></label>
<input type="hidden" name="idempotency_key" value="">
<div class="hp" aria-hidden="true"><input name="${HONEYPOT_FIELD}" type="text" tabindex="-1" autocomplete="off" value=""></div>
<div class="act"><button class="btn primary" type="submit">${esc(PILOT_APPLY)}${picon("arrow-right", 18)}</button><p>${esc(PILOT_FORM_NOTE)}<br>${esc("Or")} <a id="pilot-contact" href="${PILOT_CONTACT}">${esc(PILOT_CONTACT_LABEL)}</a> · <a href="${ONE_PAGER_PATH}">${esc("the one-pager")}</a></p></div>
<p class="bzf-st" id="pilot-status" role="status" hidden></p>
</form></section>
<ul class="bzt">${PILOT_TRUST.map(([i, l]) => `<li>${picon(i, 15)}${esc(l)}</li>`).join("")}</ul>
<p class="bz-rev">${esc("For your review:")} ${REVIEW_LINKS.map(([h, l]) => /^https:/.test(h) ? `<a href="${esc(h)}" target="_blank" rel="noopener">${esc(l)}<span class="vh"> (GitHub, new tab)</span>&nbsp;↗</a>` : `<a href="${esc(h)}">${esc(l)}</a>`).join(" · ")}</p>
<section class="bz-plans" aria-labelledby="bzplans-h"><h2 id="bzplans-h">${esc("Plans after the pilot")}</h2>${priceHtml()}<small class="n">${esc(`${PRICING_LEAD} Not yet validated with customers.`)}</small></section>
${whoRunsHtml()}
</div>
</div></div>
</main>`;
  // One footer line in place of the site's (Max: no "What's real?", no row of links here): the honesty, then Contact (30
  // Nov, the owner: the pilot's form, no personal address in a footer), then the commit running here (FOOTER_COMMIT).
  const foot = `<footer class="bzfoot"><div class="wrap"><p><span>${esc(BUSINESS_HONEST)}</span><a href="${CONTACT_HREF}">${esc("Contact")}</a><a href="privacy">${esc("Privacy")}</a>${FOOTER_COMMIT}</p></div></footer>`;
  return page({
    title: "For companies", path: "/business", tab: "business", css: PAGE_CSS, body, js: PILOT_JS, stage: false, footer: foot,
    description: `${BUSINESS_QUESTION} Apply for Purser's 30-day Founding Partner Pilot: agents pay the routine, your CFO signs the rest with Face ID. Test money only.`,
    og: { title: `${FOUNDING_NAME} · Purser`, description: `${BUSINESS_HEAD} ${BUSINESS_LINE}` },
    source: `Source: the form posts to this site's Worker (worker/src/pilotDesk.ts), which keeps the request ${PILOT_RETENTION_WORDS} (src/business/pilotRequest.ts).`,
  });
}
/** The page's one honesty line (its footer): test money, no customers yet, no endorsement claimed. */
export const BUSINESS_HONEST = "Test money only. No customers, pilots or revenue yet. Built on Airwallex; no partnership or endorsement claimed.";

const ONE_CSS = `.op { padding: 22px 0 28px; }
.op .wrap { max-width: 900px; display: grid; gap: 14px; }
.op-bar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }
.op-bar .btn { white-space: normal; height: auto; min-height: 44px; padding: 8px 18px; }
.sheet { padding: 26px; display: grid; gap: 14px; min-width: 0; }
.sheet header.sh { display: flex; flex-wrap: wrap; gap: 6px 16px; align-items: baseline; justify-content: space-between; border-bottom: 2px solid var(--text); padding-bottom: 10px; }
.sheet header.sh b { font-size: 26px; font-weight: 800; letter-spacing: -.02em; display: inline-flex; align-items: center; gap: 8px; }
.sheet header.sh span { font-size: 14px; color: var(--muted); overflow-wrap: anywhere; }
.sheet h1 { margin: 0; font-size: clamp(22px, 3vw, 28px); font-weight: 780; letter-spacing: -.02em; line-height: 1.2; }
.sheet p { margin: 0; font-size: 15px; line-height: 1.5; overflow-wrap: anywhere; }
.sheet h2 { margin: 0 0 6px; font-size: 14px; font-weight: 750; letter-spacing: .07em; text-transform: uppercase; color: var(--accent); }
.sheet .two { display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr); }
@media (min-width: 700px) { .sheet .two { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.sheet ul.t { list-style: none; margin: 0; padding: 0; display: grid; gap: 5px; }
.sheet ul.t li { display: flex; gap: 8px; align-items: flex-start; font-size: 14.5px; line-height: 1.4; }
.sheet ul.t li .i { color: var(--ok); margin-top: 2px; flex: none; }
.sheet ul.t li.no .i { color: var(--bad); }
.sheet ol.s { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); counter-reset: s; }
.sheet ol.s li { counter-increment: s; border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; font-size: 14px; line-height: 1.4; min-width: 0; }
.sheet ol.s li::before { content: counter(s); display: inline-grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; background: var(--text); color: var(--bg); font-size: 14px; font-weight: 700; margin-right: 6px; }
.sheet ol.s li b { font-size: 14.5px; }
.sheet .bz-proof .v { font-size: 17px; }
.sheet .bz-price span.v { font-size: 20px; }
.sheet footer.sf { border-top: 1px solid var(--border); padding-top: 10px; display: flex; flex-wrap: wrap; gap: 6px 18px; justify-content: space-between; font-size: 14px; }
.sheet footer.sf a { color: var(--accent); font-weight: 650; overflow-wrap: anywhere; }
.sheet small.n { color: var(--muted); font-size: 14px; line-height: 1.4; }
@media print {
  @page { size: A4; margin: 10mm; }
  /* On paper always light, whatever the screen's theme. */
  :root, :root:not([data-theme="light"]), :root[data-theme="dark"] { --bg: #ffffff; --surface: #ffffff; --sunken: #f1f3f7; --border: #d5d9e0; --text: #0b1220; --muted: #4b5466; --faint: #586174; --accent: #4382e8; --accent-soft: #eef0ff; --ok: #0b7d43; color-scheme: light; }
  body { background: #fff !important; color: #0b1220 !important; }
  header.top, .awx-row, footer.foot, .op-bar, .noprint { display: none !important; }
  .op { padding: 0; } .op .wrap { max-width: none; gap: 0; }
  .sheet { border: 0 !important; box-shadow: none !important; padding: 0; gap: 7px; }
  .sheet p, .sheet ul.t li, .sheet ol.s li { font-size: 10.5px; line-height: 1.38; }
  .sheet ul.t { gap: 2px; } .sheet ul.t li .i { width: 12px; height: 12px; }
  .sheet h1 { font-size: 18px; } .sheet header.sh { padding-bottom: 6px; } .sheet header.sh b { font-size: 18px; }
  .sheet h2 { font-size: 10.5px; margin-bottom: 3px; }
  .sheet .two { grid-template-columns: 1fr 1fr; gap: 10px; }
  .sheet ol.s { grid-template-columns: repeat(4, 1fr); gap: 6px; } .sheet ol.s li { padding: 6px 8px; }
  .bz-proof { grid-template-columns: repeat(4, 1fr); gap: 6px; }
  .bz-price { grid-template-columns: repeat(3, 1fr); gap: 6px; }
  .bz-proof a, .bz-price div { padding: 6px 8px; }
  .sheet .bz-proof .v, .sheet .bz-price span.v { font-size: 15px; }
  .bz-proof .t, .bz-price small.d, .sheet small.n, .sheet footer.sf { font-size: 10px; }
  .sheet footer.sf { padding-top: 6px; }
  .sheet a { color: #000 !important; text-decoration: none; }
  * { animation: none !important; transition: none !important; }
}`;

/**
 * /one-pager's "What makes Purser different" (30 Nov, the owner: Purser's own difference, no "manual work or blind trust"
 * and no other product): the two amounts of /try's two proof files, the signed one paid and the same terms one cent
 * higher refused, read from the records (src/redesign/moneyFlow.ts moneyFlowFacts); without both, nothing is said.
 */
export function differenceHtml(f: MoneyFlowFacts | null = moneyFlowFacts()): string {
  if (!f?.cent) return "";
  const asked = `${f.cent.currency} ${f.cent.asked}`;
  return `<section data-rec="${esc(MONEY_FLOW_RECORDS.join(" "))}"><h2>${esc("What makes Purser different")}</h2><ul class="t">
<li>${icon("check", 15)}<span><b>${esc(`${f.amount} approved.`)}</b> ${esc("The CFO signed its exact terms with a passkey, and it was paid on the demo's simulated bank (test money).")}</span></li>
<li class="no">${icon("octagon-x", 15)}<span><b>${esc(`${asked} refused.`)}</b> ${esc("The same payment one cent higher: the signed terms changed, so the signature no longer matched and nothing was paid.")}</span></li>
</ul></section>`;
}

/** /one-pager: the sales sheet, one A4 page when printed ("Save as PDF" in the print dialog). */
export function onePagerPage(): string {
  const host = SITE_URL.replace(/^https:\/\//, "");
  const tick = (l: string) => `<li>${icon("check", 15)}<span>${esc(l)}</span></li>`;
  const body = `<main class="op"><div class="wrap">
  <div class="op-bar"><span class="pill note">${icon("info", 14)}${esc("Test money only · one page to keep")}</span><button class="btn primary" id="print" type="button" hidden>${icon("download", 18)}${esc("Save as PDF")}</button></div>
  <article class="card sheet" aria-labelledby="op-h">
    <header class="sh"><b>${icon("feather", 20)}Purser</b><span>${esc(`${host} · built on Airwallex`)}</span></header>
    <h1 id="op-h">${esc(BUSINESS_H1)}</h1>
    <p>${esc(BUSINESS_LEAD)}</p>
    <div class="two">
      ${differenceHtml()}
      <section><h2>${esc("What changes")}</h2><ul class="t">${OUTCOMES.map((o) => tick(`${o.title}. ${o.line}`)).join("")}</ul></section>
    </div>
    <section><h2>${esc("Shown in sandboxes and on testnet, test money")}</h2>${proofChips()}</section>
    <div class="two">
      <section><h2>${esc("Who it is for")}</h2><p>${esc(`${FIRST_TARGET} ${FIRST_TARGET_NOTE} Accounting firms: an accountant reads each client's books and cannot pay.`)}</p></section>
      <section><h2>${esc("Your data and your bank")}</h2><p>${esc(faqs().find((f) => f.id === "data")!.a)} ${esc("Your money stays in your own Airwallex account; Purser is never in the flow of funds.")}</p></section>
    </div>
    <section><h2>${esc(`${FOUNDING_CTA}: the ${FOUNDING_NAME}`)}</h2><p>${esc(`${FOUNDING_TEXT} Free for 30 days, for selected businesses. ${FOUNDING_POINTS.join(" ")} At the end you choose whether to move to a paid plan, if one is offered then; nothing is billed.`)}</p><ol class="s">${PILOT_STEPS.map((s) => `<li><b>${esc(s.title)}</b><br>${esc(s.line)}</li>`).join("")}</ol></section>
    <section><h2>${esc("Plans after the pilot")}</h2>${priceHtml()}<small class="n">${esc(`${PRICING_LEAD} Not yet validated with customers.`)}</small></section>
    <footer class="sf"><span>${esc(`${FOUNDING_CTA}:`)} <a href="${esc(`${SITE_URL}/${CONTACT_HREF}`)}">${esc(`${host}/${CONTACT_HREF}`)}</a></span><span>${esc("Try it:")} <a href="${esc(`${SITE_URL}${TRY_URL}`)}">${esc(`${host}${TRY_URL}`)}</a></span><span>${esc("Purser Cloud:")} <a href="${esc(CLOUD_SETUP_URL)}" target="_blank" rel="noopener">${esc(STARTER_KEY_LABEL)}</a></span></footer>
    <small class="n">${esc("Test money only: sandboxes and testnet. No customers, pilots or revenue yet. Built on Airwallex; no partnership or endorsement is claimed. Every figure links to its record on the site.")}</small>
  </article>
  <p class="bz-sub noprint">${siteLink("business", "Back to For companies")}</p>
</div></main>`;
  return page({
    title: "One-pager", path: "/one-pager", tab: "business", css: `${BUSINESS_CSS}\n${ONE_CSS}`, body, js: PRINT_JS, stage: false,
    description: "Purser on one page: AI agents that pay suppliers and buy software, with the CFO approving the exact terms with Face ID. What makes it different, what changes, the proof, the pilot and its pilot prices. Print it or save it as a PDF.",
    source: "Source: as /business: src/config/pricing.ts, the run records behind the proof tiles, cloud/wrangler.jsonc and docs/cloud.md.",
    real: ["Test money only: sandboxes and testnet. No customers, pilots or revenue yet.", "The first target customer and the accounting-firm channel are hypotheses."],
  });
}
