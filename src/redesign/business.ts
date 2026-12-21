// /business, "For companies", and /one-pager, its printable sales sheet. Since 26 Nov, evening (Max: "it needs to be
// something that speaks for itself with a pilot registration, like: Ready for the next step?"), /business is one screen
// that is the registration: the headline and one line, the card as the hero and three points under it, over a calm sky (./businessVisuals.ts: atmosphere, not content). Since 30 Nov (the owner: "a pilot request
// that arrives") the form posts to the site's own Worker (worker/src/pilotDesk.ts, PILOT_REQUEST_PATH), which stores the
// name and work e-mail (since 10 Dec; the company and a message before) for 12 months and answers with a reference; the page says
// "Received" with it. Without script the form posts as a plain form. Should the post fail, the fallback is the contact
// on /privacy (30 Nov, the owner: the personal address only on /privacy; no e-mail address in this page or its script).
// /one-pager keeps the whole story on one A4 page.
// 10 Dec (the owner: "The companies page already gives the prices: remove that and make the page tighter. E-mail is a
// big step, so rather people just fill in their e-mail and name and then boom, sent to me"): no price on either page
// (the pilot is free; what follows it is agreed with each company), /business is the headline, one line and a form of
// two fields (name, work e-mail), and the Worker tells the owner of each stored request at once (worker/src/pilotDesk.ts).
// Nothing is invented:
//   - neither page names a price (src/config/pricing.ts stays the price list's own, for docs/business/);
//   - its proof tiles are Home's, read from the run records (src/redesign/home.ts proofTiles);
//   - where the data lives is /privacy's own reading of the Workers' configs (src/redesign/privacy.ts residency);
//   - the pilot steps are how Purser Cloud starts a company today (docs/cloud.md); test money only;
//   - "never in the flow of funds" is docs/airwallex-platform.md's; the checks are src/ap/checkerCore.ts's (docs/claims.md).
// The first target customer and the accounting-firm channel are hypotheses (docs/business/model.md) and say so. Built on
// Airwallex; no partnership or endorsement is claimed. No competitor, customer, quote or founder is named.

import { AWARD_LINE, PRESS_PATH } from "./awards.js";
import { HONEYPOT_FIELD, PILOT_CHALLENGE_PATH, PILOT_FUNNEL_PATH, PILOT_INVOICE_MAX_BYTES, PILOT_LIMITS, PILOT_REPLY_WORKING_DAYS, PILOT_REQUEST_PATH, PILOT_RETENTION_WORDS, PILOT_SIGNIN_PATH, SIGNIN_LABEL, SIGNIN_PROVIDERS, signinStartPath, type SigninProvider } from "../business/pilotRequest.js";
import { SITE_URL } from "../ui/siteUrl.js";
import { proofTiles, type ProofTile } from "./home.js";
import { residency } from "./privacy.js";
import { TERMS_FIELD, legalRegion } from "../lib/legalEntity.js";
import { repoHref, siteLink } from "./productPage.js";
import { INVITE_CSS } from "../ui/siteFlow.js";
import { PILOT_LABEL, PILOT_PATH, PURSER_CLOUD_URL } from "../ui/more.js";
import { pageHead, PARTS_CSS, partHtml, SEAL_PART_JS, type Part } from "./parts.js";
import { BUSINESS_DOCS, WHY_COMPANY, WHY_COMPANY_NOTE_LAST } from "../config/brand.js";
import { FOOTER_COMMIT, TRY_URL, esc, icon, page } from "./ui.js";
import { MONEY_FLOW_RECORDS, moneyFlowFacts, type MoneyFlowFacts } from "./moneyFlow.js";
import { webMcpJs } from "./webMcp.js";

/** The fallback beside the form (30 Nov, the owner: the personal address only on /privacy): the contact there; 11 Dec 2026
 * (the owner: "far less text") two words. */
export const PILOT_CONTACT = "privacy#contact";
export const PILOT_CONTACT_LABEL = "Privacy";
/** The one-line position (Max, 21 Nov), said word for word wherever Purser is positioned. */
export const POSITION = "Purser is the CFO control plane for AI-initiated business payments: it checks the supplier, enforces the mandate, binds approval to the exact payment, and reconciles the result.";
/**
 * The 30-Day Founding Partner Pilot (Max, 21 Nov): an early-access design-partner programme, not a permanent free offer
 * and not a discount; what follows it is agreed with each company (10 Dec: no prices on these pages). Sandbox and test money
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
/** Max, 21 Nov: a pilot runs only under a written agreement, and no real payment comes before the production checks. */
export const PILOT_AGREEMENT = "Pilots run only under a written agreement: scope, responsibilities, liability, privacy and access are agreed in writing beforehand. No real payments before the production checks are met.";
/** Max, 21 Nov: the first target group, said as a starting point and not as a proven segment. */
export const FIRST_TARGET = "Our first target group: EU companies of 20 to 200 employees using Airwallex, paying suppliers and software in several currencies, with a CFO, a fractional CFO or an accountant.";
export const FIRST_TARGET_NOTE = "A starting point, not a proven market segment. Other companies can still register interest.";
/** Purser Cloud's first run for a new company, with the starter key. */
export const CLOUD_SETUP_URL = `${PURSER_CLOUD_URL}#/start`;
/** What the hands-on demo takes. */
export const TRY_TAG = "2 minutes, and your test company is deleted after 24 hours";
/** The headline (15 Dec 2026, the owner: shorter, and honest: the agents pay within the CFO's limits only). */
export const BUSINESS_HEAD = "Invoices on autopilot. Within your limits.";
export const BUSINESS_LINE = "A 30-day pilot in the sandbox, on test money: your team measures how many checks it still does by hand, and the time they take.";
export const BUSINESS_RUN = "Agents read, check and prepare every supplier invoice. The small ones are paid. For the rest you sign, and only for exactly what you saw.";
/** The form on this page: a pilot, 30 days under a written agreement; a person answers. The trial is /pilot's. */
export const PILOT_BOOK = "Book a pilot";
export const TRY_LABEL = "See the live demo";
export const END_HEAD = "Start with one workflow";
/** The question the page asked from 21 Nov; now only in the page's description for search and link previews. */
export const BUSINESS_QUESTION = "Would you trust an AI agent with your company's money?";

/** What changes for the company, each with where it is shown. */
export const OUTCOMES: readonly { icon: string; title: string; line: string; href: string; label: string }[] = [
  { icon: "scan-face", title: "The CFO signs the exact terms", line: "Over a limit, a payment waits for the CFO's Face ID. Change one cent and the signature breaks.", href: "verify", label: "Verify a payment" },
  { icon: "lock", title: "Limits live in the rails", line: "Airwallex card limits, Alta mandates on chain, Visa via Airwallex Airi. Not a prompt.", href: "proof", label: "The proof" },
  { icon: "file-check", title: "Checks before money leaves", line: "Duplicate or split invoices, changed bank details, instructions hidden in an invoice.", href: "security", label: "Security" },
  { icon: "receipt", title: "In the books at once", line: "Every payment posted with its proof (T:0), for you and your accountant.", href: "books", label: "Books" },
];

/** The pilot, as Purser Cloud starts a company today (docs/cloud.md). */
export const PILOT_STEPS: readonly { icon: string; title: string; line: string }[] = [
  { icon: "mail", title: "Send your name and e-mail", line: `We reply within ${PILOT_REPLY_WORKING_DAYS} working days.` },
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
    { id: "bank", q: "Do I change banks?", a: "No. Purser works on your company's own Airwallex account, today with an API key you create there. Connecting by signing in at Airwallex is built, not live yet. In the pilot: test money on Purser's shared Airwallex sandbox or the stand-in bank, supplier invoices only.", links: [["airwallex", "Airwallex"]] },
    // 10 Dec (the owner: no prices on /business or /one-pager): free, and what follows is agreed with each company.
    { id: "cost", q: "What does it cost?", a: `The ${FOUNDING_NAME} is free: no credit card, no billing. Pricing after the pilot is agreed with each company.`, links: [["business#pilot", "The pilot"]] },
    // Review, 21 Nov: the questions a judge asks that the page did not answer yet. Short, and only what is built or
    // stated as a hypothesis; no other company named.
    { id: "bypass", q: "Can an agent bypass Purser?", a: "Only routes connected to Purser are protected. An agent pays through the routes Purser governs (the company's Airwallex account, through Purser, and the agents' Alta mandates); a wallet, card or key it can reach outside Purser is not governed by it.", links: [["security#not-finished", "What is not finished"]] },
    { id: "moat", q: "What is the moat if the code is open source?", a: "The code is MIT: anyone may run it. What a company would pay for is the hosted service: the rails kept current with Airwallex and Alta, the CFO's policy, passkeys and audit log operated for it, and support. A hypothesis, not tested with customers.", links: [[repoHref("docs/business/model.md"), "The business model"]] },
    { id: "tools", q: "Why not an existing spend or AP tool?", a: "They control a person with a card, or review an invoice after it is paid. Purser sits before the payment for an AI agent: code holds the agent's limit, and above it the CFO signs the exact terms, which the rail then carries.", links: [["proof", "The proof"]] },
    { id: "airwallex", q: "Why isn't this just Airwallex?", a: "Purser runs on Airwallex and uses its own controls. It adds what sits on top for agents: one CFO policy across Airwallex and Alta, a passkey over the exact terms before the API call, and a hash-chained audit log.", links: [["airwallex", "Airwallex"]] },
    { id: "start", q: "How long does it take to start?", a: `Try it yourself first: it takes ${TRY_TAG}. A Founding Partner pilot starts with a defined onboarding: we set up your company and send a starter key, you add your passkey, and we scope one workflow with you. Then it runs for 30 days.`, links: [[TRY_URL, "Try it"], ["business#pilot", "The pilot"]] },
  ];
}

/** /one-pager's button: the browser's own print dialog, where "Save as PDF" is. */
export const PRINT_JS = `(function () { var b = document.getElementById("print"); if (b) { b.hidden = false; b.addEventListener("click", function () { window.print(); }); } })();`;

/** /one-pager's shared parts: its notes and the proof tiles. */
export const BUSINESS_CSS = `.bz-sub { margin: 0; color: var(--muted); font-size: 16px; line-height: 1.45; max-width: 46em; }
/* The proof tiles (Home's, from the run records). */
.bz-proof { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); }
.bz-proof a { display: grid; gap: 2px; padding: 12px 14px; border-radius: 14px; background: var(--sunken); color: inherit; text-decoration: none; min-height: 44px; min-width: 0; }
.bz-proof a:hover { outline: 2px solid var(--accent); }
.bz-proof .k { display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 600; color: var(--text); }
.bz-proof .v { font-size: 18px; font-weight: 600; letter-spacing: -.01em; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.bz-proof .t { font-size: 14px; line-height: 1.35; overflow-wrap: anywhere; }
.bz-proof .g { justify-self: start; font-size: 14px; font-weight: 600; color: var(--muted); background: var(--surface); border-radius: 999px; padding: 1px 8px; margin-top: 4px; }`;

/** Home's proof tiles (every value from a run record), as compact chips; links made relative to the page. */
export function proofChips(tiles: ProofTile[] = proofTiles()): string {
  if (!tiles.length) return "";
  return `<ul class="bz-proof">${tiles.map((t) => `<li${t.rec ? ` data-rec="${esc(t.rec)}"` : ""}><a href="${esc(t.href)}"${t.external ? ' target="_blank" rel="noopener"' : ""}><span class="k">${icon(t.icon, 14)}${esc(t.key)}</span><span class="v">${esc(t.value)}</span><span class="t">${esc(t.text)}</span><span class="g">${esc(t.tag)}</span></a></li>`).join("")}</ul>`;
}

/** The label of the link to Purser Cloud's #/start (review, 21 Nov): it is for a company that was sent a starter key. */
export const STARTER_KEY_LABEL = "Have a starter key?";

/** The form's one call to action (10 Dec, the owner: name and e-mail, then sent). */
export const PILOT_APPLY = "Request a pilot";
/** 30 Nov (the owner): the form sends the request itself; the note says where it goes, what is kept and for how long. */
// 20 Dec 2026 (the owner: one line): what a sign-in shares (data minimisation) and how long a request is kept.
export const PILOT_FORM_NOTE = `Name and email only, kept ${PILOT_RETENTION_WORDS}.`;
/** What the visitor fills in: the name and the work e-mail, and since 15 Dec (the owner) three optional fields. */
export interface PilotForm { name: string; email: string; phone?: string; residence?: string; comments?: string }
export const PILOT_FILE_TOO_BIG = "That PDF is over 2 MB. Please send a smaller one, or none.";
export const PILOT_FILE_NOT_PDF = "That file is not a PDF. Please choose a PDF, or none.";
export const PILOT_COMMENTS_HINT = "Invoices a month, your bank, what you want to test";
/**
 * What follows a sent request (20 Dec 2026, the owner: "too much text"): 15 Dec's animated route beside the form is gone;
 * three tiny steps show only on the received screen, words only of what is built.
 */
export const PILOT_NEXT: readonly string[] = [`A person replies within ${PILOT_REPLY_WORKING_DAYS} working days`, "We set up your sandbox company", "Face ID for the CFO, test money"];
/** The popover's title and its one line (20 Dec 2026, the owner: "a tight screen, as little text as possible"). */
export const PILOT_TITLE = "Book a pilot";
export const PILOT_LEAD = "Free 30-day pilot. Test money only.";
/** The optional fields' fold. */
export const PILOT_MORE = "Add details";
/** The words the form says while it sends, when a field still needs filling in, and when the request did not go through. */
export const PILOT_SENDING = "Sending…";
export const PILOT_MISSING = "Please fill in the fields marked in red.";
export const PILOT_FAILED = "Not sent. Please try again, or use the contact on the privacy page (the link below).";
export const PILOT_SIGNIN_FAILED = "Sign-in did not finish. Please fill in the form.";
/** Said under the sign-in buttons (21 Dec 2026, the owner): a sign-in is the request, so the person knows before clicking. */
/** How long the page's one-tab sign-in marker holds: the sign-in's own ten minutes (worker/src/pilotSignin.ts FLOW_TTL_MS). */
export const SIGNIN_MARK_TTL_MS = 10 * 60_000;
export const PILOT_SIGNIN_NOTE = "Signing in sends your request: your name and e-mail only.";
/** Said after a sign-in while the terms are live and their box is not ticked yet (Art. 6:234 BW: accepted before it sends). */
export const PILOT_TERMS_TICK = "Tick the box to accept the terms, then send your request.";
/**
 * The page's one script (the globe after it): on submit (after the browser's own validation) it posts the two fields,
 * the honeypot and the form's own key to PILOT_REQUEST_PATH, same origin, and shows the Worker's answer ("Received", the reference)
 * as text. One request at a time: the button waits while it sends, and a second click or a resubmit carries the same key,
 * so the Worker keeps one request; a changed field makes a new key. Nothing parsed as markup, nothing stored here.
 */
export const PILOT_JS = `(function () {
  var PATH = ${JSON.stringify(PILOT_REQUEST_PATH)};
  var pop = document.getElementById("pilot");
  // A link to #pilot (the site's "Contact") opens the form at once.
  if (pop && pop.showPopover) {
    var hash = function () { if (location.hash === "#pilot" && !pop.matches(":popover-open")) { try { pop.showPopover(); } catch (e) {} } };
    hash(); window.addEventListener("hashchange", hash);
  }
  var form = document.getElementById("pilot-form");
  if (!form) return;
  // The form's counter (15 Dec 2026): "open" and "start", once each per page load, nothing of the person.
  var told = {};
  function tell(ev) { if (told[ev]) return; told[ev] = true; try { fetch(${JSON.stringify(PILOT_FUNNEL_PATH)}, { method: "POST", credentials: "same-origin", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ event: ev }) }).catch(function () {}); } catch (e) {} }
  // The bot check (15 Dec 2026, worker/src/pilotPow.ts): a challenge fetched when the form opens, solved in small steps
  // while the person types; its answer goes with the request. Off on the server, the challenge is null and nothing runs.
  var work = null;
  function zero(d) { var z = 0; for (var i = 0; i < d.length; i++) { if (d[i] === 0) { z += 8; continue; } return z + Math.clz32(d[i]) - 24; } return z; }
  function solve() {
    if (work) return work;
    work = fetch(${JSON.stringify(PILOT_CHALLENGE_PATH)}, { credentials: "same-origin" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (c) {
      if (!c || typeof c.challenge !== "string" || typeof c.bits !== "number") return "";
      var enc = new TextEncoder(), n = 0;
      return new Promise(function (found) {
        function step() {
          var batch = [];
          for (var i = 0; i < 64; i++) batch.push(n++);
          Promise.all(batch.map(function (k) { return crypto.subtle.digest("SHA-256", enc.encode(c.challenge + ":" + k)).then(function (d) { return { k: k, d: new Uint8Array(d) }; }); })).then(function (rs) {
            for (var j = 0; j < rs.length; j++) if (zero(rs[j].d) >= c.bits) { found(c.challenge + ":" + rs[j].k); return; }
            setTimeout(step, 0);
          }, function () { found(""); });
        }
        step();
      });
    }).catch(function () { return ""; });
    return work;
  }
  if (pop) pop.addEventListener("toggle", function (e) { if (e.newState === "open") { tell("open"); solve(); } });
  if (pop && pop.matches && pop.matches(":popover-open")) { tell("open"); solve(); }
  var st = document.getElementById("pilot-status"), btn = form.querySelector('button[type="submit"]'), key = form.elements.namedItem("idempotency_key");
  function newKey() { var a = new Uint8Array(16); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join(""); }
  if (key) key.value = newKey();
  var busy = false, done = false;
  form.addEventListener("input", function () { tell("start"); solve(); if (key && !busy) key.value = newKey(); });
  function say(t, kind) { if (!st) return; st.textContent = t; st.className = "bzf-st " + kind; st.hidden = false; }
  function v(n) { var el = form.elements.namedItem(n); return el ? el.value : ""; }
  // The terms' box (21 Dec 2026, src/lib/legalEntity.ts consentHtml): only in the page once the terms are live; then the
  // request carries the hash of the set it accepts, and only when ticked. Without the box nothing changes.
  var terms = form.elements.namedItem(${JSON.stringify(TERMS_FIELD)});
  // Sign in to fill in the form (20 Dec 2026, worker/src/pilotSignin.ts): the Worker says which providers are set (only
  // those buttons show) and, once after a sign-in, the name and email the provider gave, as text; its ticket goes with
  // the request so the desk can note the provider. Nothing else of the account reaches the page.
  var sso = document.getElementById("pilot-sso"), PROVIDERS = ${JSON.stringify(SIGNIN_PROVIDERS)}, LABELS = ${JSON.stringify(SIGNIN_LABEL)};
  // The one-tab marker (surface review, 21 Dec 2026): a click on a provider's button in this tab notes the provider and
  // the time in sessionStorage, which no other site and no other tab can write. The request is sent by itself only when
  // the sign-in that comes back is the one this tab started, within the sign-in's ten minutes; read once. Without it
  // (a sign-in another site opened, storage blocked) the fields are filled and the person presses Send.
  var MARK = "purser.pilot-signin";
  function mark(p) { try { sessionStorage.setItem(MARK, p + " " + Date.now()); } catch (x) {} }
  function marked(p) {
    var m = null;
    try { m = sessionStorage.getItem(MARK); sessionStorage.removeItem(MARK); } catch (x) { return false; }
    var parts = typeof m === "string" ? m.split(" ") : [], at = Number(parts[1]);
    return parts.length === 2 && parts[0] === p && isFinite(at) && Date.now() - at >= 0 && Date.now() - at < ${SIGNIN_MARK_TTL_MS};
  }
  if (sso) {
    PROVIDERS.forEach(function (p) { var a = document.getElementById("pilot-" + p); if (a && a.addEventListener) a.addEventListener("click", function () { mark(p); }); });
    if (typeof location !== "undefined" && /[?&]signin=failed(?:&|$)/.test(location.search)) say(${JSON.stringify(PILOT_SIGNIN_FAILED)}, "bad");
    fetch(${JSON.stringify(PILOT_SIGNIN_PATH)}, { credentials: "same-origin" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (b) {
      if (!b || !Array.isArray(b.providers)) return;
      var any = false;
      PROVIDERS.forEach(function (p) { var a = document.getElementById("pilot-" + p); if (a && b.providers.indexOf(p) >= 0) { a.hidden = false; any = true; } });
      var me = b.profile;
      if (me && typeof me.email === "string" && typeof me.ticket === "string" && PROVIDERS.indexOf(me.provider) >= 0) {
        var n = form.elements.namedItem("name"), e = form.elements.namedItem("email"), t = form.elements.namedItem("signin");
        if (n && typeof me.name === "string" && !n.value) n.value = me.name;
        if (e && !e.value) e.value = me.email;
        if (t) t.value = me.ticket;
        var who = document.getElementById("pilot-who"), wt = document.getElementById("pilot-who-t");
        if (wt) wt.textContent = "Signed in with " + LABELS[me.provider];
        if (who) who.hidden = false;
        any = false; tell("start"); solve();
        if (pop && pop.showPopover && !pop.matches(":popover-open")) { try { pop.showPopover(); } catch (x) {} }
        // A sign-in is the request (21 Dec 2026, the owner; the note under the buttons says so): sent at once when the
        // fields pass the browser's own checks, through the same submit (bot check, one key, one request); otherwise the
        // person finishes the form as before.
        // Only for the sign-in this tab started (the marker above): one another site opened only fills the fields.
        if (marked(me.provider) && form.checkValidity && form.requestSubmit && form.checkValidity()) { try { form.requestSubmit(); } catch (x) {} }
        else if (terms && !terms.checked) say(${JSON.stringify(PILOT_TERMS_TICK)}, "wait");
      }
      sso.hidden = !any;
    }).catch(function () {});
  }
  // The drop zone (15 Dec 2026, the owner): the file input covers it, so a click or a dropped file both land in it; the
  // chosen file shows its name and size, with a button to remove it. Checked here too: a PDF, at most 2 MB.
  var drop = document.getElementById("pilot-drop"), inv = form.elements.namedItem("invoice"), pick = document.getElementById("pilot-pick");
  function showFile() {
    var x = inv && inv.files && inv.files[0];
    if (drop) drop.classList.toggle("has", !!x);
    if (pick) pick.hidden = !x;
    if (!x) return;
    var nm = document.getElementById("pilot-fname"), sz = document.getElementById("pilot-fsize");
    if (nm) nm.textContent = String(x.name || "invoice.pdf");
    if (sz) sz.textContent = Math.max(1, Math.round(x.size / 1024)) + " KB" + (x.size > ${PILOT_INVOICE_MAX_BYTES} ? " · " + ${JSON.stringify(PILOT_FILE_TOO_BIG)} : "");
  }
  if (drop && inv && inv.addEventListener) {
    inv.addEventListener("change", showFile);
    ["dragenter", "dragover"].forEach(function (t) { inv.addEventListener(t, function () { drop.classList.add("over"); }); });
    ["dragleave", "drop"].forEach(function (t) { inv.addEventListener(t, function () { drop.classList.remove("over"); }); });
    var fx = document.getElementById("pilot-fx");
    if (fx) fx.addEventListener("click", function () { inv.value = ""; showFile(); });
  }
  // The comment's count (15 Dec 2026), as text.
  var note = form.elements.namedItem("comments"), count = document.getElementById("pilot-count");
  if (note && count) note.addEventListener("input", function () { count.textContent = Array.from(note.value).length + " / " + note.maxLength; });
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (busy || done) return;
    form.classList.add("tried");
    if (!form.reportValidity()) { say(${JSON.stringify(PILOT_MISSING)}, "bad"); return; }
    busy = true; if (btn) btn.disabled = true; say(${JSON.stringify(PILOT_SENDING)}, "wait");
    function failed() { busy = false; if (btn) btn.disabled = false; say(${JSON.stringify(PILOT_FAILED)}, "bad"); }
    // The sample invoice (15 Dec 2026): read here, sent as base64 with the request; a PDF by its first bytes, at most 2 MB.
    function file() {
      var f = form.elements.namedItem("invoice"), x = f && f.files && f.files[0];
      if (!x) return Promise.resolve(null);
      if (x.size > ${PILOT_INVOICE_MAX_BYTES}) return Promise.reject(new Error(${JSON.stringify(PILOT_FILE_TOO_BIG)}));
      return x.arrayBuffer().then(function (buf) {
        var b = new Uint8Array(buf), s = "";
        if (String.fromCharCode.apply(null, Array.from(b.subarray(0, 5))) !== "%PDF-") throw new Error(${JSON.stringify(PILOT_FILE_NOT_PDF)});
        for (var i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, Array.from(b.subarray(i, i + 32768)));
        return { name: String(x.name || "invoice.pdf").slice(0, 200), data: btoa(s) };
      });
    }
    var sendFile = null;
    function send(pow, again) {
    var sent = { name: v("name"), email: v("email"), phone: v("phone"), residence: v("residence"), comments: v("comments"), signin: v("signin"), ${HONEYPOT_FIELD}: v(${JSON.stringify(HONEYPOT_FIELD)}), idempotency_key: key ? key.value : "", pow: pow, invoice: sendFile || undefined };
    if (terms) sent[${JSON.stringify(TERMS_FIELD)}] = terms.checked ? terms.value : "";
    fetch(PATH, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(sent) })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, b: b }; }, function () { return { ok: false, b: null }; }); })
      .then(function (x) {
        // The bot check refused (a challenge that expired while the form was open): one new challenge, sent once more.
        if (!x.ok && x.b && x.b.code === "botcheck" && !again) { work = null; solve().then(function (p) { send(p, true); }); return; }
        if (!x.ok || !x.b || typeof x.b.reference !== "string" || typeof x.b.message !== "string") { failed(); return; }
        busy = false; done = true; form.setAttribute("data-ref", x.b.reference); say(x.b.message, "ok");
        if (pop) pop.classList.add("sent");
        // The received screen (15 Dec 2026, the owner): the form gives way to a check that draws itself and the reference.
        var fin = document.getElementById("pilot-done"), fref = document.getElementById("pilot-done-ref");
        if (fin) { if (fref) fref.textContent = x.b.reference; form.hidden = true; fin.hidden = false; if (fin.parentElement) fin.parentElement.classList.add("sent"); }
      }, failed);
    }
    file().then(function (f) { sendFile = f; return solve(); }).then(function (p) { send(p, false); }, function (e) { busy = false; if (btn) btn.disabled = false; say(e && e.message ? e.message : ${JSON.stringify(PILOT_FAILED)}, "bad"); });
  });
})();`;


/**
 * /business's WebMCP tools (21 Dec 2026, src/redesign/webMcp.ts), after the form's script: request_pilot fills in the
 * name and work e-mail and opens the form, and only the person's click on "Request a pilot" sends it, through
 * PILOT_JS's own submit (its bot check and request key); with the facts and the payment dry run.
 */
export const BUSINESS_WEBMCP_JS = webMcpJs({ tools: ["request_pilot", "simulate_policy", "get_facts"] });

/** /business's own style: the parts, then the pilot request's form in its dialog. */
export const PAGE_CSS = `${PARTS_CSS}
/* The request form, opened over the page (a popover: no script needed to open it). */
#pilot[popover] { position: fixed; inset: 0; margin: auto; width: min(440px, calc(100vw - 24px)); max-height: calc(100dvh - 24px); overflow: auto; padding: 0; border: 1px solid var(--line); border-radius: 18px; background: var(--card); color: inherit; text-align: left; }
#pilot[popover]::backdrop { background: rgba(0, 0, 0, .55); }
.bzf { position: relative; }
button.bzx { position: absolute; top: 12px; right: 12px; width: 44px; height: 44px; display: grid; place-items: center; border: 0; border-radius: 22px; background: transparent; color: var(--muted); cursor: pointer; }
button.bzx:hover { color: var(--text); background: var(--raise); }
.pr-form { padding: 26px 24px 22px; min-width: 0; }
.pr-form > h2 { font-size: 24px; padding-right: 48px; }
.pr-form > p.pr-lead { margin: 6px 0 0; color: var(--muted); }
/* Sign in with a provider: shown only for the providers the Worker has set (worker/src/pilotSignin.ts). */
.pr-sso { display: grid; gap: 8px; margin: 20px 0 0; }
.pr-sso[hidden], .pr-sso a[hidden], .pr-who[hidden] { display: none; }
.pr-sso a { position: relative; display: flex; align-items: center; justify-content: center; min-height: 48px; padding: 0 48px; border-radius: 24px; background: var(--raise); color: var(--text); font-weight: 600; text-decoration: none; }
.pr-sso svg { position: absolute; left: 18px; width: 20px; height: 20px; }
p.pr-or { display: flex; align-items: center; gap: 12px; margin: 8px 0 0; font-size: 14px; color: var(--muted); }
p.pr-or::before, p.pr-or::after { content: ""; flex: 1; height: 1px; background: var(--line); }
p.pr-sso-note { margin: 4px 0 0; font-size: 14px; text-align: center; color: var(--muted); }
p.pr-who { display: flex; align-items: center; gap: 10px; margin: 18px 0 0; font-size: 14px; }
form.bzf-g { margin: 16px 0 0; display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr); }
.bzf-g label { display: grid; gap: 6px; min-width: 0; font-size: 14px; }
.bzf-g label > span { font-weight: 600; } .bzf-g label small, details.pr-more small { font-weight: 400; font-size: 14px; color: var(--muted); }
.bzf-g input:not([type="hidden"]):not([type="checkbox"]):not([type="file"]), .bzf-g textarea { width: 100%; min-height: 48px; padding: 11px 14px; border-radius: 12px; border: 1px solid var(--line); background: var(--bg); color: var(--text); font: 400 16px/1.5 var(--font); }
.bzf-g textarea { min-height: 88px; resize: vertical; }
.bzf-g ::placeholder { color: var(--muted); opacity: 1; }
.bzf-g.tried :invalid, .bzf-g :user-invalid { border-color: var(--warn); }
/* The honeypot (src/business/pilotRequest.ts): out of sight and out of the layout, never reached by a person. */
.bzf-g .hp { position: absolute; left: -10000px; top: auto; width: 1px; height: 1px; overflow: hidden; }
label.pr-terms { display: flex; align-items: flex-start; gap: 10px; color: var(--muted); cursor: pointer; }
label.pr-terms input { flex: none; width: 20px; height: 20px; margin: 0; accent-color: var(--accent); } label.pr-terms a { color: var(--text); }
form.tried label.pr-terms input:invalid { outline: 2px solid var(--warn); outline-offset: 2px; }
.pr-two { display: grid; gap: 12px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
details.pr-more > summary { list-style: none; display: flex; align-items: center; gap: 8px; min-height: 44px; cursor: pointer; }
details.pr-more > summary::-webkit-details-marker { display: none; }
details.pr-more > summary::before { content: "+"; width: 16px; text-align: center; font-size: 18px; line-height: 1; } details.pr-more[open] > summary::before { content: "\\2212"; }
/* Folded means not there, in every browser: Firefox keeps the boxes of a closed details (content-visibility), so say it. */
details.pr-more:not([open]) > .pr-mb { display: none; }
.pr-mb { display: grid; gap: 14px; padding: 6px 0 4px; }
small.pr-n { justify-self: end; }
/* The sample invoice: one quiet row; a click or a dropped file lands in the input that covers it. */
.pr-drop { position: relative; display: block; }
.pr-drop .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.pr-drop label { position: absolute; inset: 0; z-index: 2; }
.pr-drop input[type="file"] { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.pr-drop.has label, .pr-drop.has input[type="file"] { pointer-events: none; }
.pr-dz, .pr-pick { display: flex; align-items: center; gap: 12px; min-height: 60px; padding: 10px 14px; border-radius: 12px; border: 1px dashed var(--track); }
.pr-drop:hover .pr-dz, .pr-drop.over .pr-dz, .pr-drop:focus-within .pr-dz { border-color: var(--track); }
.pr-dz > span:last-child, .pr-pick > span:nth-child(2) { display: grid; min-width: 0; }
.pr-dz b, .pr-pick b { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pr-dz small, .pr-pick small { color: var(--muted); font-size: 14px; }
.pr-dzi { flex: none; display: grid; place-items: center; color: var(--muted); }
.pr-drop.has .pr-dz, .pr-pick[hidden] { display: none; }
.pr-pick { position: relative; z-index: 3; border-style: solid; }
.pr-fx { margin-left: auto; flex: none; width: 44px; height: 44px; border: 0; border-radius: 22px; display: grid; place-items: center; background: var(--raise); color: var(--text); cursor: pointer; }
.bzf-g .act { display: grid; gap: 10px; margin-top: 2px; }
.bzf-g .act .btn { width: 100%; height: auto; min-height: 52px; padding: 13px 22px; border-radius: 26px; white-space: normal; }
.bzf-g .act p { margin: 0; text-align: center; font-size: 14px; color: var(--muted); } .bzf-g .act a { color: var(--text); }
.bzf-st { margin: 0; padding: 12px 14px; border-radius: 12px; font-size: 14px; background: var(--raise); }
.bzf-st.bad { color: var(--warn); } .bzf-st[hidden] { display: none; }
/* Received: the reference, and three steps. */
.pr-done { display: grid; gap: 8px; }
.pr-done[hidden], #pilot-form[hidden], .pr-form.sent > h2, .pr-form.sent > .pr-lead, .pr-form.sent > .pr-sso, .pr-form.sent > .pr-who { display: none; }
.pr-done h3 { font-size: 24px; line-height: 1.2; letter-spacing: -.02em; } .pr-done p { margin: 0; color: var(--muted); }
.pr-done-ref { font-family: var(--mono); font-size: 14px; }
ol.pr-next { counter-reset: pr-n; list-style: none; margin: 10px 0 14px; padding: 0; display: grid; gap: 10px; }
ol.pr-next li { counter-increment: pr-n; display: flex; align-items: center; gap: 10px; }
ol.pr-next li::before { content: counter(pr-n); display: grid; place-items: center; flex: none; width: 26px; height: 26px; border-radius: 13px; font-size: 14px; font-weight: 600; background: var(--raise); }
.end h2 { font-size: 64px; } .end p { margin: 18px 0 0; max-width: 30em; }
@media (max-width: 820px) { .end h2 { font-size: 42px; } }
/* The page's own footer: one line. */
footer.bzfoot { border-top: 1px solid var(--line); padding: 28px 0 40px; font-size: 14px; color: var(--muted); }
footer.bzfoot p { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 24px; } footer.bzfoot p > span:first-child { margin-right: auto; }
footer.bzfoot a { color: inherit; text-decoration: none; display: inline-flex; align-items: center; min-height: 44px; }
`;

/** The pilot itself: what it is, how long, what it costs and what it is not (FOUNDING_POINTS and PILOT_AGREEMENT, in fewer words). */
export const PILOT_PART: Part = {
  id: "how", head: "30 days, free, on test money", numbered: true,
  sub: "No credit card, and no automatic billing: what follows is agreed with each company. It runs under a written agreement, and no real payment comes before the production checks are met.",
  rows: PILOT_STEPS.map((x) => ({ title: x.title, text: x.line })),
};
/** What a finance team hands over, and what it keeps (test money only; the go-live checks come first). */
export const TEAM: Part = {
  id: "team", head: "What changes for your team",
  sub: "Our first target group is EU companies of 20 to 200 people that pay with Airwallex. That is a starting point: we have not proven it yet.",
  rows: [
    { title: "Nobody retypes invoices", text: "An agent reads the PDF into supplier, amount, account and due date. You see where each field came from." },
    { title: "Odd ones are held for you", text: "A copy, a changed bank account, a supplier you never paid: it waits, with the reason in one line." },
    { title: "The CFO signs once, for exact terms", text: "Not a login and not a click: a passkey signature on this amount, to this account, for this invoice." },
    { title: "The books are done when the money is", text: "Each payment becomes a journal entry, checked against the bank's own record." },
  ],
};
/** The money path's guarantees (CLAUDE.md, docs/assurance.md: each with the function that enforces it and its tests). */
export const GUARANTEES: readonly { title: string; line: string }[] = [
  { title: "Above your limit, only a passkey pays", line: "No AI model, agent, tool or API can approve in its place." },
  { title: "One changed cent is refused", line: "The amount, the account and the signature are checked again right before the payment." },
  { title: "Never paid twice", line: "The payment is written down before the bank is called, with one number per invoice." },
  { title: "Your data stays yours", line: "Every question Purser Cloud asks its database carries your company's id." },
  { title: "The bank's word, not a message about it", line: "A notice from the bank is checked, then the payment itself is read from the bank." },
  { title: "Text is never an order", line: "Words in an invoice or an e-mail are read as text, and nothing more." },
  { title: "No keys in the AI's hands", line: "No key or password is in the code, the logs or what a model is sent." },
];

/** What Purser connects to, each with what it is here (test money only; no partnership or endorsement claimed). */
export const RAILS_ROW: readonly { name: string; what: string; href: string }[] = [
  { name: "Airwallex", what: "Bank payouts, currency and cards, in its sandbox", href: "airwallex" },
  { name: "Visa", what: "An agent's card for one purchase, through Airwallex, in its sandbox", href: "visa" },
  { name: "Alta", what: "A spending limit the chain itself enforces, on its testnet", href: "alta" },
  { name: "Claude", what: "The AI model that reads invoices and prepares payments", href: "claude" },
  { name: "Your own AI", what: "It can read your books and answer questions. It cannot pay.", href: "docs" },
];
const blobOf = (page: string) => `${BUSINESS_DOCS.replace("/tree/main/", "/blob/main/")}/${page}`;
const sentence = (t: string) => `${t[0]!.toUpperCase()}${t.slice(1)}`;
/** Home's proof tiles (./home.ts proofTiles), as rows: what was refused, its value and its record. */
export function proofPart(tiles: ProofTile[] = proofTiles()): string {
  return tiles.length ? partHtml({ id: "proof", head: "Refused before money moved", sub: "Four test runs, each with its record. Test money only.",
    rows: tiles.map((t) => ({ title: `${t.key}: ${t.tag}`, text: sentence(t.text), value: t.value, href: t.href, ...(t.external ? { external: true } : {}), ...(t.rec ? { rec: t.rec } : {}) })) }) : "";
}

/** The card's line under its name: free, and when the team answers (src/business/pilotRequest.ts). */
// 2 Dec (site audit): the card says what the key is: a starter key for a sandbox company in Purser Cloud, test money.
export const PILOT_CARD_LINE = `Free for 30 days, on a sandbox key: test money, no real payments. We reply within ${PILOT_REPLY_WORKING_DAYS} working days.`;
/** The site's "Contact" (30 Nov, the owner): the pilot's form, in place of a personal address in every footer. */
export const CONTACT_HREF = "business#pilot";

/**
 * The providers' own marks for their sign-in buttons (each provider's branding guidance: its logo beside "Continue with").
 * Drawn inline, no image fetched.
 */
const PROVIDER_MARK: Record<SigninProvider, string> = {
  github: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 .5C5.73.5.5 5.73.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.56-.29-5.25-1.28-5.25-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.7 5.39-5.27 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.73 18.27.5 12 .5Z"/></svg>`,
  google: `<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`,
  microsoft: `<svg viewBox="0 0 23 23" aria-hidden="true"><path fill="#F25022" d="M1 1h10v10H1z"/><path fill="#7FBA00" d="M12 1h10v10H12z"/><path fill="#00A4EF" d="M1 12h10v10H1z"/><path fill="#FFB900" d="M12 12h10v10H12z"/></svg>`,
};

export function businessPage(): string {
  // 22 Nov (Max: "far too much text"): the question, one line, one visual and the form. 26 Nov, evening: one screen that
  // is the registration, over a calm sky (./businessVisuals.ts). 30 Nov (the owner): the pilot's outcome as the headline,
  // and the form sends the request to the site's own Worker (PILOT_REQUEST_PATH). 10 Dec (the owner: "remove the prices
  // and make the page tighter ... just fill in their e-mail and name"): the headline, one line and the form of two fields;
  // the steps, the two checklists and the plans are gone, who runs it and the review links one line under the form.
  const field = (name: string, label: string, attrs: string) => `<label><span>${esc(label)}</span><input name="${name}" ${attrs} required></label>`;
  // 20 Dec 2026: the optional fields sit in a fold that says "optional" once.
  const optField = (name: string, label: string, attrs: string) => `<label><span>${esc(label)}</span><input name="${name}" ${attrs}></label>`;
  // 11 Dec 2026 (the owner: "far too much text: one simple button, then something animated opens, you fill in your
  // details and that is it"): the headline and one button; the form opens over the page as a popover (no script needed to
  // open it), and its card says sandbox and test money.
  const why = (label: string) => WHY_COMPANY.find((w) => w.label === label);
  const problem = why("The problem"), now = why("Why now");
  const body = `<main class="plain">
${pageHead({ id: "bzh-h", h1: BUSINESS_HEAD, line: BUSINESS_RUN, seal: true, acts: `<button class="btn primary" type="button" popovertarget="pilot" id="pilot-open">${esc(PILOT_BOOK)}</button><a class="btn" href="${PILOT_PATH}">${esc(PILOT_LABEL)}</a><a href="${TRY_URL}">${esc(TRY_LABEL)}</a>`, under: `<a href="${PRESS_PATH}">${esc(AWARD_LINE)}</a>` })}
${partHtml(PILOT_PART)}
${problem && now ? partHtml({ id: "why", head: "A limit in a prompt is not a control", sub: WHY_COMPANY_NOTE_LAST, rows: [problem, now].map((w) => ({ title: w.label, text: sentence(w.text), href: blobOf(w.page), external: true, rec: `docs/business/${w.page}` })) }) : ""}
${partHtml(TEAM)}
${partHtml({ id: "rules", head: "Seven rules no agent can talk its way past", sub: "They are code, not instructions to an AI, and each has a test that tries to break it.", rows: GUARANTEES.map((g) => ({ title: g.title, text: g.line })), extra: `<p><a href="security">${esc("Security, in full")}</a></p>` })}
${proofPart()}
${partHtml({ id: "rails", head: "What it works with", sub: BUSINESS_HONEST, rows: RAILS_ROW.map((r) => ({ title: r.name, text: r.what, href: r.href })) })}
<div class="bzr" id="pilot" popover>
<section class="bzf pr" aria-labelledby="bzf-h"><button class="bzx" type="button" popovertarget="pilot" popovertargetaction="hide" aria-label="${esc("Close")}"><svg class="i" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
<div class="pr-form"><h2 id="bzf-h">${esc(PILOT_TITLE)}</h2><p class="pr-lead">${esc(PILOT_LEAD)}</p>
<div class="pr-sso" id="pilot-sso" hidden>${SIGNIN_PROVIDERS.map((p) => `<a id="pilot-${p}" href="${signinStartPath(p)}" hidden>${PROVIDER_MARK[p]}${esc(`Continue with ${SIGNIN_LABEL[p]}`)}</a>`).join("")}<p class="pr-sso-note">${esc(PILOT_SIGNIN_NOTE)}</p><p class="pr-or">${esc("or")}</p></div>
<p class="pr-who" id="pilot-who" role="status" hidden>${icon("check", 16)}<span id="pilot-who-t"></span></p>
<form class="bzf-g" id="pilot-form" action="${PILOT_REQUEST_PATH}" method="post" aria-labelledby="bzf-h" novalidate>
${field("name", "Name", `type="text" autocomplete="name" maxlength="${PILOT_LIMITS.name}" placeholder="Ada Jansen"`)}
${field("email", "Work email", `type="email" autocomplete="email" maxlength="${PILOT_LIMITS.email}" placeholder="ada@company.com"`)}
<details class="pr-more"><summary>${esc(PILOT_MORE)} <small>${esc("optional")}</small></summary><div class="pr-mb">
<div class="pr-two">${optField("phone", "Phone", `type="tel" autocomplete="tel" inputmode="tel" maxlength="${PILOT_LIMITS.phone}" placeholder="+31 6 1234 5678"`)}
${optField("residence", "Based in", `type="text" autocomplete="address-level2" maxlength="${PILOT_LIMITS.residence}" placeholder="Delft, NL"`)}</div>
<label class="pr-c"><span>${esc("Comments")}</span><textarea name="comments" rows="3" maxlength="${PILOT_LIMITS.comments}" placeholder="${esc(PILOT_COMMENTS_HINT)}"></textarea><small class="pr-n" id="pilot-count" aria-live="off">0 / ${PILOT_LIMITS.comments}</small></label>
<div class="pr-f pr-drop" id="pilot-drop"><label><span class="sr">${esc("Sample invoice")}</span><input name="invoice" type="file" accept="application/pdf,.pdf"></label>
<span class="pr-dz" aria-hidden="true"><span class="pr-dzi">${icon("file-text", 18)}</span><span><b>${esc("Add a sample invoice")}</b><small>${esc("PDF, up to 2 MB")}</small></span></span>
<span class="pr-pick" id="pilot-pick" hidden><span class="pr-dzi">${icon("file-check", 18)}</span><span><b id="pilot-fname"></b><small id="pilot-fsize"></small></span><button class="pr-fx" type="button" id="pilot-fx" aria-label="${esc("Remove the invoice")}"><svg class="i" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button></span></div>
</div></details>
<input type="hidden" name="idempotency_key" value="">
<input type="hidden" name="signin" value="">
<div class="hp" aria-hidden="true"><input name="${HONEYPOT_FIELD}" type="text" tabindex="-1" autocomplete="off" value=""></div>
${legalRegion("consent")}
<div class="act"><button class="btn primary" type="submit">${esc(PILOT_APPLY)}</button><p>${esc(PILOT_FORM_NOTE)} <a id="pilot-contact" href="${PILOT_CONTACT}">${esc(PILOT_CONTACT_LABEL)}</a></p></div>
<p class="bzf-st" id="pilot-status" role="status" hidden></p>
</form>
<div class="pr-done" id="pilot-done" hidden>
<h3>${esc("Request received")}</h3><p class="pr-done-ref" id="pilot-done-ref"></p>
<ol class="pr-next">${PILOT_NEXT.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>
<button class="btn" type="button" popovertarget="pilot" popovertargetaction="hide">${esc("Close")}</button></div></div>
</section>
</div>
</main>
<section class="end" aria-labelledby="bz-end-h"><div class="wrap"><div><h2 id="bz-end-h">${esc(END_HEAD)}</h2><p>${esc(PILOT_CARD_LINE)}</p></div><button class="btn" type="button" popovertarget="pilot">${esc(PILOT_BOOK)}</button></div></section>`;
  // One footer line in place of the site's (Max: no "What's real?", no row of links here): the honesty, then Contact (30
  // Nov, the owner: the pilot's form, no personal address in a footer), then the commit running here (FOOTER_COMMIT).
  const foot = `<footer class="bzfoot"><div class="wrap"><p><span>${esc(BUSINESS_HONEST)}</span><a href="${CONTACT_HREF}">${esc("Contact")}</a><a href="privacy">${esc("Privacy")}</a><a href="legal">${esc("Legal")}</a>${legalRegion("footer")}${FOOTER_COMMIT}</p></div></footer>`;
  return page({
    title: "For companies", path: "/business", tab: "business", css: `${PAGE_CSS}${INVITE_CSS}`, body, js: `${PILOT_JS}\n${SEAL_PART_JS}\n${BUSINESS_WEBMCP_JS}`, stage: false, footer: foot,
    description: `${BUSINESS_QUESTION} Request Purser's free 30-day Founding Partner Pilot with your name and work e-mail: agents pay the routine, your CFO signs the rest with Face ID. Test money only.`,
    og: { title: `${FOUNDING_NAME} · Purser`, description: `${BUSINESS_HEAD} ${BUSINESS_LINE}` },
    source: `Source: the form posts to this site's Worker (worker/src/pilotDesk.ts), which keeps the name and work e-mail ${PILOT_RETENTION_WORDS} and tells the team at once (src/business/pilotRequest.ts). The figures: the run records behind the four refusals (${MONEY_FLOW_RECORDS.join(", ")}).`,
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
.sheet header.sh b { font-size: 28px; font-weight: 600; letter-spacing: -.02em; display: inline-flex; align-items: center; gap: 8px; }
.sheet header.sh span { font-size: 14px; color: var(--muted); overflow-wrap: anywhere; }
.sheet h1 { margin: 0;  font-weight: 600; letter-spacing: -.02em; line-height: 1.2; }
.sheet p { margin: 0; font-size: 16px; line-height: 1.5; overflow-wrap: anywhere; }
.sheet h2 { margin: 0 0 6px; font-size: 14px; font-weight: 600; color: var(--text); }
.sheet .two { display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr); }
@media (min-width: 700px) { .sheet .two { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.sheet ul.t { list-style: none; margin: 0; padding: 0; display: grid; gap: 5px; }
.sheet ul.t li { display: flex; gap: 8px; align-items: flex-start; font-size: 14px; line-height: 1.4; }
.sheet ul.t li .i { color: var(--ok); margin-top: 2px; flex: none; }
.sheet ul.t li.no .i { color: var(--bad); }
.sheet ol.s { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); counter-reset: s; }
.sheet ol.s li { counter-increment: s; border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; font-size: 14px; line-height: 1.4; min-width: 0; }
.sheet ol.s li::before { content: counter(s); display: inline-grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; background: var(--text); color: var(--bg); font-size: 14px; font-weight: 600; margin-right: 6px; }
.sheet ol.s li b { font-size: 14px; }
.sheet .bz-proof .v { font-size: 16px; }
.sheet footer.sf { border-top: 1px solid var(--border); padding-top: 10px; display: flex; flex-wrap: wrap; gap: 6px 18px; justify-content: space-between; font-size: 14px; }
.sheet footer.sf a { color: var(--text); font-weight: 600; overflow-wrap: anywhere; }
.sheet small.n { color: var(--muted); font-size: 14px; line-height: 1.4; }
@media print {
  @page { size: A4; margin: 10mm; }
  /* On paper always light, whatever the screen's theme. */
  :root, :root:not([data-theme="light"]), :root[data-theme="dark"] { --bg: #ffffff; --surface: #ffffff; --sunken: #f1f3f7; --border: #d5d9e0; --text: #0b1220; --muted: #4b5466; --faint: #586174; --accent: #4382e8; --accent-soft: #eef0ff; --ok: #0b7d43; color-scheme: light; }
  body { background: #fff !important; color: #0b1220 !important; }
  header.top, .awx-row, footer.foot, .op-bar, .noprint { display: none !important; }
  .op { padding: 0; } .op .wrap { max-width: none; gap: 0; }
  .sheet { border: 0 !important; padding: 0; gap: 7px; }
  .sheet p, .sheet ul.t li, .sheet ol.s li { font-size: 14px; line-height: 1.38; }
  .sheet ul.t { gap: 2px; } .sheet ul.t li .i { width: 12px; height: 12px; }
  .sheet h1 { font-size: 18px; } .sheet header.sh { padding-bottom: 6px; } .sheet header.sh b { font-size: 18px; }
  .sheet h2 { font-size: 14px; margin-bottom: 3px; }
  .sheet .two { grid-template-columns: 1fr 1fr; gap: 10px; }
  .sheet ol.s { grid-template-columns: repeat(4, 1fr); gap: 6px; } .sheet ol.s li { padding: 6px 8px; }
  .bz-proof { grid-template-columns: repeat(4, 1fr); gap: 6px; }
  .bz-proof a { padding: 6px 8px; }
  .sheet .bz-proof .v { font-size: 16px; }
  .bz-proof .t, .sheet small.n, .sheet footer.sf { font-size: 14px; }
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
    <section><h2>${esc(`${FOUNDING_CTA}: the ${FOUNDING_NAME}`)}</h2><p>${esc(`${FOUNDING_TEXT} Free for 30 days, for selected businesses. ${FOUNDING_POINTS.join(" ")} Pricing after the pilot is agreed with each company; nothing is billed.`)}</p><ol class="s">${PILOT_STEPS.map((s) => `<li><b>${esc(s.title)}</b><br>${esc(s.line)}</li>`).join("")}</ol></section>
    <footer class="sf"><span>${esc(`${FOUNDING_CTA}:`)} <a href="${esc(`${SITE_URL}/${CONTACT_HREF}`)}">${esc(`${host}/${CONTACT_HREF}`)}</a></span><span>${esc("Try it:")} <a href="${esc(`${SITE_URL}${TRY_URL}`)}">${esc(`${host}${TRY_URL}`)}</a></span><span>${esc("Purser Cloud:")} <a href="${esc(CLOUD_SETUP_URL)}" target="_blank" rel="noopener">${esc(STARTER_KEY_LABEL)}</a></span></footer>
    <small class="n">${esc("Test money only: sandboxes and testnet. No customers, pilots or revenue yet. Built on Airwallex; no partnership or endorsement is claimed. Every figure links to its record on the site.")}</small>
  </article>
  <p class="bz-sub noprint">${siteLink("business", "Back to For companies")}</p>
</div></main>`;
  return page({
    title: "One-pager", path: "/one-pager", tab: "business", css: `${BUSINESS_CSS}\n${ONE_CSS}`, body, js: PRINT_JS, stage: false,
    description: "Purser on one page: AI agents that pay suppliers and buy software, with the CFO approving the exact terms with Face ID. What makes it different, what changes, the proof and the free pilot. Print it or save it as a PDF.",
    source: "Source: the run records behind the proof tiles and the difference, cloud/wrangler.jsonc and docs/cloud.md.",
    real: ["Test money only: sandboxes and testnet. No customers, pilots or revenue yet.", "The first target customer and the accounting-firm channel are hypotheses."],
  });
}
