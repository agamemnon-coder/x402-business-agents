// The pilot pass (22 Dec 2026, the owner: "Book a pilot feels a bit simple; I added the OAuth to sign up"): /business's
// "Book a pilot" dialog in two halves. Right, the sign-up as before (./business.ts: the providers, the form, its script
// PILOT_JS with the ticket, the one-tab marker, the consent, the honeypot, the bot check and one request per key).
// Left, a pass in the banknote family (src/ui/seal.ts): "Purser pilot", 30 days, free, test money, and a seal.
//
//   - Before anything is typed the seal is the empty rings. As the person signs in or types, it is engraved from a
//     SHA-256 of PASS_DOMAIN, the name and the e-mail, made here in the browser: nothing of it is sent or kept, and the
//     script below holds no request and no storage (test/pilot-pass.test.ts).
//   - Once the request is sent the pass is stamped with the Worker's reference and the day, turns toward the viewer
//     once, and can be saved as a picture whose file name is the reference alone. It says "Requested, not yet
//     confirmed": a person replies, nothing is granted, and nothing on the pass is a signature.
//   - The name is on the pass, and in the picture, only when the person ticks it.
//   - Without script the dialog is complete: the plain rings, the form that posts as a form.
// Motion: the ink arrives once and the pass turns once; nothing moves for someone who asked for less motion.

import { tickCss } from "../ui/siteLook.js";

/** What the pass's seal is drawn from, before the fields: a fixed prefix, so the drawing is the pass's own. */
export const PASS_DOMAIN = "purser/pilot-pass/v1";
/** SHA-256 of PASS_DOMAIN: the rings the empty pass shows (the seal module needs a hash to count its rings by). */
export const PASS_WAITING_SHA = "d2622d25abfc46252e05883ff23953eb4aca59bf3032a3da31a220b2f5682453";
export const PASS_TITLE = "Purser pilot";
export const PASS_BEFORE = "Not yet requested";
export const PASS_REQUESTED = "Requested, not yet confirmed";
export const PASS_ALREADY = "Requested earlier, not yet confirmed";
export const PASS_SAVE = "Save as picture";
export const PASS_SHOW_NAME = "Show my name on the pass";
export const PASS_SEAL_NOTE = "The seal is drawn in your browser. When you press the button, only your name, e-mail and any details you add are sent.";
/** The received screen beside the stamped pass: where the reference is, and one real next step (the trial, /pilot). */
export const DONE_COPY = "A copy of the reference is on your pass.";
export const DONE_TRY = "Try it now with test invoices";
/**
 * What the line under the button says is kept, as the person fills the form (docs/privacy/retention.md): the name and
 * e-mail; the optional details with them; a sample invoice at most 90 days.
 */
export const KEEP_WORDS = {
  plain: "Name and e-mail only, kept 12 months.",
  details: "Name, e-mail and the details you added, kept 12 months.",
  invoice: "Name, e-mail and the details you added, kept 12 months; the sample invoice at most 90 days.",
} as const;
/** The fold that opens the e-mail fields when sign-in buttons are shown. */
export const PILOT_WITH_MAIL = "Continue with e-mail";
/** The form's words for the states the Worker answers (./business.ts PILOT_JS). */
export const PILOT_ALREADY = "Already received: this is the request you sent before. We'll reply to it.";
export const PILOT_TOO_MANY = "Too many tries for now. Please wait ten minutes, then send it again.";
export const PILOT_OFFLINE = "Not sent: the connection to the site failed. What you typed is kept here; send it again when you are back online, or use the contact on the privacy page.";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The pass: the left half of the dialog. `next`: what happens after a request, in the page's own words. */
export function pilotPassHtml(next: readonly string[]): string {
  return `<aside class="pp" id="pilot-pass" aria-label="${esc("Your pilot pass")}">
<div class="pp-card" id="pp-card"><div class="pp-head"><b class="pp-t">${esc(PASS_TITLE)}</b><span class="pp-state" id="pp-state" role="status">${esc(PASS_BEFORE)}</span></div>
<div class="pp-seal" id="pp-seal"><span class="pp-rings" aria-hidden="true"><i></i><i></i><i></i></span></div>
<p class="pp-name" id="pp-name" hidden></p>
<dl class="pp-terms"><div><dt>${esc("Length")}</dt><dd>${esc("30 days")}</dd></div><div><dt>${esc("Cost")}</dt><dd>${esc("Free")}</dd></div><div><dt>${esc("Money")}</dt><dd>${esc("Test money")}</dd></div></dl>
<dl class="pp-ref"><div><dt>${esc("Reference")}</dt><dd id="pp-ref">—</dd></div><div><dt>${esc("Date")}</dt><dd id="pp-date">—</dd></div></dl></div>
<p class="pp-note" id="pp-note" hidden>${esc(PASS_SEAL_NOTE)}</p>
<div class="pp-do"><label class="pp-show" id="pp-show-l" hidden><input type="checkbox" id="pp-show"> ${esc(PASS_SHOW_NAME)}</label><button class="btn" type="button" id="pp-save" hidden>${esc(PASS_SAVE)}</button></div>
<ol class="pp-next">${next.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>
</aside>`;
}

/**
 * The dialog's whole style (the popover, its backdrop, both halves, the sign-in buttons, the form): moved here from
 * ./business.ts on 22 Dec 2026. 12 px corners everywhere, the backdrop in ink, the portal's sign-in buttons.
 */
export const DIALOG_CSS = `
/* The request form, opened over the page (a popover: no script needed to open it). */
#pilot[popover] { position: fixed; inset: 0; margin: auto; width: min(960px, calc(100vw - 24px)); max-height: calc(100dvh - 24px); overflow: auto; padding: 0; border: 1px solid var(--line); border-radius: 16px; background: var(--card); color: inherit; text-align: left; overscroll-behavior: contain; }
#pilot[popover]::backdrop { background: rgba(11, 28, 44, .66); }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) #pilot[popover]::backdrop { background: rgba(2, 8, 14, .78); } }
:root[data-theme="dark"] #pilot[popover]::backdrop { background: rgba(2, 8, 14, .78); }
${/* Two halves when open (only then: a closed popover keeps the browser's own display: none). */ ""}
#pilot[popover]:popover-open { display: grid; grid-template-columns: minmax(0, 1fr); }
@media (min-width: 860px) { #pilot[popover]:popover-open { grid-template-columns: minmax(0, 1.02fr) minmax(0, 1fr); } }
.bzf { position: relative; min-width: 0; }
button.bzx { position: absolute; top: 12px; right: 12px; width: 44px; height: 44px; display: grid; place-items: center; border: 0; border-radius: 12px; background: transparent; color: var(--muted); cursor: pointer; }
button.bzx:hover { color: var(--text); background: var(--raise); }
.pr-form { padding: 28px 28px 24px; min-width: 0; }
.pr-form > h2 { font-size: 26px; padding-right: 48px; }
.pr-form > p.pr-lead { margin: 6px 0 0; color: var(--muted); }
${/* Sign in with a provider: shown only for the providers the Worker has set (worker/src/pilotSignin.ts); the portal's look. */ ""}
.pr-sso { display: grid; gap: 10px; margin: 22px 0 0; }
.pr-sso[hidden], .pr-sso a[hidden], .pr-who[hidden] { display: none; }
.pr-sso a, button.pr-or { display: flex; align-items: center; justify-content: center; gap: 10px; min-height: 48px; padding: 0 16px; border-radius: 12px; border: 1px solid var(--line); background: var(--card); color: var(--text); font-weight: 600; text-decoration: none; transition: border-color var(--dur) var(--ease), background var(--dur) var(--ease); }
.pr-sso a:hover, button.pr-or:hover { border-color: var(--muted); background: var(--raise); }
.pr-sso svg { flex: none; width: 20px; height: 20px; }
${/* The e-mail way looks like the other three, so nobody without such an account takes it for a line of text; once open it is the fields' heading. */ ""}
button.pr-or { width: 100%; font: inherit; font-weight: 600; cursor: pointer; }
button.pr-or[aria-expanded="true"] { border-color: transparent; background: none; }
p.pr-sso-note { margin: 2px 0 0; font-size: 14px; text-align: center; color: var(--muted); }
p.pr-who { display: flex; align-items: center; gap: 10px; margin: 18px 0 0; font-size: 14px; }
${/* With sign-in buttons the e-mail fields wait behind "Continue with e-mail" (script only: without it they show at once). */ ""}
.pp-sso:not(.pp-mail) #pilot-form { display: none; }
form.bzf-g { margin: 16px 0 0; display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr); }
.bzf-g label { display: grid; gap: 6px; min-width: 0; font-size: 14px; }
.bzf-g label > span { font-weight: 600; } .bzf-g label small, details.pr-more small { font-weight: 400; font-size: 14px; color: var(--muted); }
.bzf-g input:not([type="hidden"]):not([type="checkbox"]):not([type="file"]), .bzf-g textarea { width: 100%; min-height: 48px; padding: 11px 14px; border-radius: 12px; border: 1px solid var(--muted); background: var(--bg); color: var(--text); font: 400 16px/1.5 var(--font); }
.bzf-g textarea { min-height: 88px; resize: vertical; }
.bzf-g ::placeholder { color: var(--muted); opacity: 1; }
${/* As exact as the rule that draws the border, or that one wins and a wrong field never shows. */ ""}
.bzf-g.tried :invalid, .bzf-g :user-invalid, .bzf-g.tried input:not([type="hidden"]):not([type="checkbox"]):not([type="file"]):invalid, .bzf-g input:not([type="hidden"]):not([type="checkbox"]):not([type="file"]):user-invalid { border-color: var(--warn); }
${/* The honeypot (src/business/pilotRequest.ts): out of sight and out of the layout, never reached by a person. */ ""}
.bzf-g .hp { position: absolute; left: -10000px; top: auto; width: 1px; height: 1px; overflow: hidden; }
label.pr-terms { display: flex; align-items: flex-start; gap: 10px; color: var(--muted); cursor: pointer; }
label.pr-terms input { flex: none; }
${tickCss("label.pr-terms input", "--bg")} label.pr-terms a { color: var(--text); }
form.tried label.pr-terms input:invalid { outline: 2px solid var(--warn); outline-offset: 2px; }
.pr-two { display: grid; gap: 12px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
details.pr-more > summary { list-style: none; display: flex; align-items: center; gap: 8px; min-height: 44px; cursor: pointer; }
details.pr-more > summary::-webkit-details-marker { display: none; }
details.pr-more > summary::before { content: "+"; width: 16px; text-align: center; font-size: 18px; line-height: 1; } details.pr-more[open] > summary::before { content: "\\2212"; }
${/* Folded means not there, in every browser: Firefox keeps the boxes of a closed details (content-visibility), so say it. */ ""}
details.pr-more:not([open]) > .pr-mb { display: none; }
.pr-mb { display: grid; gap: 14px; padding: 6px 0 4px; }
small.pr-n { justify-self: end; }
${/* The sample invoice: one quiet row; a click or a dropped file lands in the input that covers it. */ ""}
.pr-drop { position: relative; display: block; }
.pr-drop .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.pr-drop label { position: absolute; inset: 0; z-index: 2; }
.pr-drop input[type="file"] { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.pr-drop.has label, .pr-drop.has input[type="file"] { pointer-events: none; }
.pr-dz, .pr-pick { display: flex; align-items: center; gap: 12px; min-height: 60px; padding: 10px 14px; border-radius: 12px; border: 1px dashed var(--track); }
.pr-drop:hover .pr-dz, .pr-drop.over .pr-dz, .pr-drop:focus-within .pr-dz { border-color: var(--track); }
.pr-drop:has(input:focus-visible) .pr-dz { outline: 3px solid var(--accent); outline-offset: 2px; }
.pr-dz > span:last-child, .pr-pick > span:nth-child(2) { display: grid; min-width: 0; }
.pr-dz b, .pr-pick b { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pr-dz small, .pr-pick small { color: var(--muted); font-size: 14px; }
.pr-dzi { flex: none; display: grid; place-items: center; color: var(--muted); }
.pr-drop.has .pr-dz, .pr-pick[hidden] { display: none; }
.pr-pick { position: relative; z-index: 3; border-style: solid; }
.pr-fx { margin-left: auto; flex: none; width: 44px; height: 44px; border: 0; border-radius: 12px; display: grid; place-items: center; background: var(--raise); color: var(--text); cursor: pointer; }
.bzf-g .act { display: grid; gap: 10px; margin-top: 2px; }
.bzf-g .act .btn { width: 100%; height: auto; min-height: 52px; padding: 13px 22px; border-radius: 12px; white-space: normal; }
.bzf-g .act p { margin: 0; text-align: center; font-size: 14px; color: var(--muted); } .bzf-g .act a { color: var(--text); }
.bzf-st { margin: 0; padding: 12px 14px; border-radius: 12px; font-size: 14px; background: var(--raise); }
.bzf-st.bad { color: var(--warn); } .bzf-st[hidden] { display: none; }
${/* Received: the reference, and three steps. */ ""}
.pr-done { display: grid; gap: 8px; }
.pr-done[hidden], #pilot-form[hidden], .pr-form.sent > h2, .pr-form.sent > .pr-lead, .pr-form.sent > .pr-sso, .pr-form.sent > .pr-who { display: none; }
.pr-done h3 { font-size: 24px; line-height: 1.2; letter-spacing: -.02em; } .pr-done p { margin: 0; color: var(--muted); }
.pr-done .btn { border-radius: 12px; }
p.pr-done-copy { color: var(--muted); } .pr-done.ask #pilot-done-mail { color: var(--text); font-size: 17px; line-height: 1.5; } .pr-done.ask .pr-done-copy:not(#pilot-done-mail) { display: none; }
.pr-done-act { display: grid; gap: 10px; } .pr-done-act .btn { width: 100%; min-height: 48px; justify-content: center; text-align: center; }
.pr-done-ref { font-family: var(--mono); font-size: 14px; }
ol.pr-next { counter-reset: pr-n; list-style: none; margin: 10px 0 14px; padding: 0; display: grid; gap: 10px; }
ol.pr-next li { counter-increment: pr-n; display: flex; align-items: center; gap: 10px; }
ol.pr-next li::before { content: counter(pr-n); display: grid; place-items: center; flex: none; width: 26px; height: 26px; border-radius: 8px; font-size: 14px; font-weight: 600; background: var(--raise); }
${/* The pass: the left half, on its own paper. */ ""}
.pp { --pp-paper: #f4f7f6; --pp-ink: #0b1c2c; --pp-soft: #46596a; --pp-line: rgba(11, 28, 44, .14); position: relative; display: grid; align-content: center; gap: 16px; min-width: 0; padding: 32px 30px; background: var(--raise); border-right: 1px solid var(--line); perspective: 1100px; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .pp { --pp-paper: #0a1724; --pp-ink: #eef4f6; --pp-soft: #a5b8c5; --pp-line: rgba(238, 244, 246, .16); } }
:root[data-theme="dark"] .pp { --pp-paper: #0a1724; --pp-ink: #eef4f6; --pp-soft: #a5b8c5; --pp-line: rgba(238, 244, 246, .16); }
.pp-card { position: relative; display: grid; gap: 14px; padding: 22px 22px 20px; border-radius: 16px; border: 1px solid var(--pp-line); background: var(--pp-paper); color: var(--pp-ink); box-shadow: 0 1px 0 var(--pp-line), 0 24px 48px -28px rgba(11, 28, 44, .45); transform-origin: 50% 60%; }
.pp-card::before { content: ""; position: absolute; inset: 7px; border-radius: 11px; border: 1px dashed var(--pp-line); pointer-events: none; }
.pp-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.pp-t { font-family: "Mona Sans", var(--font); font-size: 22px; font-weight: 700; letter-spacing: -.02em; }
.pp-state { font-size: 13px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--pp-soft); text-align: right; }
.pp-card.stamped .pp-state { color: var(--pp-ink); }
.pp-seal { position: relative; width: min(100%, 248px); aspect-ratio: 1; justify-self: center; }
.pp-rings { position: absolute; inset: 6%; display: grid; place-items: center; }
.pp-rings i { position: absolute; border-radius: 50%; border: 1px solid var(--pp-line); }
.pp-rings i:nth-child(1) { inset: 0; } .pp-rings i:nth-child(2) { inset: 14%; } .pp-rings i:nth-child(3) { inset: 30%; }
.pp.live .pp-rings { display: none; }
p.pp-name { margin: -4px 0 0; text-align: center; font-weight: 600; overflow-wrap: anywhere; } p.pp-name[hidden] { display: none; }
.pp dl { margin: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.pp dl.pp-ref { grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); padding-top: 12px; border-top: 1px solid var(--pp-line); }
.pp dt { font-size: 13px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--pp-soft); }
.pp dd { margin: 2px 0 0; font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }
#pp-ref { font-family: var(--mono); font-size: 14px; letter-spacing: .04em; }

p.pp-note { margin: 0; font-size: 13px; color: var(--muted); } p.pp-note[hidden] { display: none; }
.pp-do { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
.pp-do:not(:has(:not([hidden]))) { display: none; }
label.pp-show { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; font-size: 14px; color: var(--muted); cursor: pointer; } label.pp-show[hidden] { display: none; }
${tickCss("label.pp-show input", "--bg")}
#pp-save { min-height: 44px; padding: 8px 16px; border-radius: 12px; } #pp-save[hidden] { display: none; }
ol.pp-next { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; font-size: 14px; color: var(--muted); counter-reset: pp-n; }
ol.pp-next li { counter-increment: pp-n; display: flex; gap: 10px; align-items: baseline; }
ol.pp-next li::before { content: counter(pp-n); flex: none; font-family: var(--mono); font-size: 12px; color: var(--text); }
${/* Sent: the steps stand once, beside the reference (the received screen's list); the pass turns toward the viewer once. */ ""}
.pp-card.stamped ~ ol.pp-next { display: none; }
@keyframes pp-turn { from { transform: rotateY(-22deg) rotateX(8deg) scale(.97); } to { transform: rotateY(0) rotateX(0) scale(1); } }
@media (prefers-reduced-motion: no-preference) { .pp-card.turn { animation: pp-turn .9s var(--ease) 1 both; } }
@media (prefers-reduced-motion: reduce) { .pr-sso a { transition: none; } }
${/* A phone: the pass is a low strip on top; the sign-up first in reach. */ ""}
@media (max-width: 859px) {
  #pilot[popover] { width: calc(100vw - 16px); max-height: calc(var(--pp-vh, 100dvh) - 16px); margin: 8px auto auto; border-radius: 16px; }
  .pp { padding: 12px 14px; border-right: 0; border-bottom: 1px solid var(--line); gap: 8px; }
  .pp-card { grid-template-columns: 56px minmax(0, 1fr); grid-template-areas: "seal head" "seal ref"; align-items: center; gap: 2px 12px; padding: 10px 12px; border-radius: 12px; box-shadow: none; }
  .pp-card::before { inset: 4px; border-radius: 9px; }
  .pp-seal { grid-area: seal; width: 56px; }
  .pp-head { grid-area: head; flex-direction: column; align-items: flex-start; gap: 0; } .pp-t { font-size: 16px; } .pp-state { font-size: 10px; text-align: left; }
  .pp dl.pp-terms, .pp-note, ol.pp-next, p.pp-name { display: none; }
  .pp dl.pp-ref { grid-area: ref; grid-template-columns: auto auto; justify-content: start; padding-top: 4px; border-top: 0; gap: 4px 18px; }
  .pp dt { font-size: 13px; } .pp dd { font-size: 13px; white-space: nowrap; } #pp-ref { font-size: 13px; }
  #pp-save { min-height: 40px; padding: 6px 14px; font-size: 14px; }
  label.pp-show { display: none; }
  .pr-form { padding: 18px 16px 20px; } .pr-form > h2 { font-size: 22px; }
  .pr-sso { margin-top: 16px; }
}
`;

/**
 * The pass's script, after the seal's (it uses PurserSeal) and after PILOT_JS (it listens to the form's events:
 * "pilot:providers" and "pilot:state"). It sends nothing and keeps nothing: no request, no storage, no markup parsed.
 */
export const PASS_JS = `(function () {
  var pop = document.getElementById("pilot"), pass = document.getElementById("pilot-pass"), form = document.getElementById("pilot-form");
  if (!pass || !form || typeof PurserSeal === "undefined") return;
  var $ = function (id) { return document.getElementById(id); };
  var card = $("pp-card"), slot = $("pp-seal"), state = $("pp-state"), refEl = $("pp-ref"), dateEl = $("pp-date"), nameEl = $("pp-name"), show = $("pp-show"), showL = $("pp-show-l"), save = $("pp-save"), note = $("pp-note"), mail = $("pilot-mail");
  var WAIT = ${JSON.stringify(PASS_WAITING_SHA)}, DOMAIN = ${JSON.stringify(PASS_DOMAIN)}, REF = /^PR-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{10}$/;
  pass.classList.add("live");
  if (state) state.textContent = ${JSON.stringify(PASS_BEFORE)};
  if (refEl) refEl.textContent = "—";
  if (dateEl) dateEl.textContent = "—";
  if (note) note.hidden = false;
  if (showL) showL.hidden = false;
  var seal = PurserSeal.seal(slot, { sha: WAIT, signatures: "passkey", state: "waiting" });
  function v(n) { var el = form.elements.namedItem(n); return el ? String(el.value || "") : ""; }
  ${/* The seal: a SHA-256 of the domain, the name and the e-mail as typed (trimmed, the address in lower case); the ink */""}
  ${/* arrives once, the first time, and changes with every field after. Empty again: the rings again. */""}
  var last = WAIT, printed = false, timer = 0, turn = 0;
  function engrave() {
    var name = v("name").trim(), email = v("email").trim().toLowerCase(), mine = ++turn;
    if (!name && !email) { if (last !== WAIT) { last = WAIT; seal.set({ sha: WAIT, state: "waiting" }); } return; }
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(DOMAIN + "\\n" + name + "\\n" + email)).then(function (d) {
      if (mine !== turn) return;
      var hex = Array.prototype.map.call(new Uint8Array(d), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
      if (hex === last) return;
      last = hex;
      if (!printed) { printed = true; seal.print({ sha: hex, state: "signed" }); } else seal.set({ sha: hex, state: "signed" });
    }, function () {});
  }
  ${/* The line under the button says what is kept, as the form is filled (KEEP_WORDS). */""}
  var keep = $("pilot-keep");
  function kept() {
    if (!keep) return;
    var inv = form.elements.namedItem("invoice"), file = !!(inv && inv.files && inv.files.length);
    keep.textContent = file ? ${JSON.stringify(KEEP_WORDS.invoice)} : (v("phone") || v("residence") || v("comments")) ? ${JSON.stringify(KEEP_WORDS.details)} : ${JSON.stringify(KEEP_WORDS.plain)};
  }
  form.addEventListener("change", kept);
  function named() { if (!nameEl) return; var on = !!(show && show.checked) && !!v("name").trim(); nameEl.hidden = !on; nameEl.textContent = on ? v("name").trim() : ""; }
  ${/* With sign-in buttons the e-mail fields wait behind "Continue with e-mail"; anything typed or filled in opens them. */""}
  function openMail() { if (pop) pop.classList.add("pp-mail"); if (mail) mail.setAttribute("aria-expanded", "true"); }
  if (mail) mail.addEventListener("click", function () { openMail(); var n = form.elements.namedItem("name"); if (n && n.focus) { try { n.focus(); } catch (x) {} } });
  form.addEventListener("input", function () { if (v("name") || v("email")) openMail(); named(); kept(); clearTimeout(timer); timer = setTimeout(engrave, 160); });
  if (show) show.addEventListener("change", named);
  form.addEventListener("pilot:providers", function (e) {
    var any = !!(e && e.detail && e.detail.any);
    if (pop) pop.classList.toggle("pp-sso", any);
    if (!any || v("name") || v("email")) openMail();
    named(); engrave();
  });
  ${/* The request's states, told by the form's script: stamped only with a reference of the Worker's shape. */""}
  function day(d) { try { return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }); } catch (x) { return ""; } }
  var ref = "";
  form.addEventListener("pilot:state", function (e) {
    var s = e && e.detail ? e.detail.state : "";
    if (s === "signin-failed" || s === "failed" || s === "toomany" || s === "offline") {
      openMail();
      ${/* Said where it can be read: on a phone the line under the button can be below the fold. */""}
      var said2 = $("pilot-status");
      if (said2 && said2.scrollIntoView) setTimeout(function () { try { said2.scrollIntoView({ block: "nearest" }); } catch (x) {} }, 50);
    }
    if (s !== "sent" && s !== "already") return;
    var r = String(e.detail.reference || "");
    if (!REF.test(r)) return;
    ref = r;
    if (refEl) refEl.textContent = r;
    if (state) state.textContent = s === "sent" ? ${JSON.stringify(PASS_REQUESTED)} : ${JSON.stringify(PASS_ALREADY)};
    if (dateEl && s === "sent") dateEl.textContent = day(new Date());
    if (card) { card.classList.add("stamped"); var still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches; if (!still) card.classList.add("turn"); }
    if (save) save.hidden = false;
  });
  ${/* A phone's keyboard: the dialog is as tall as what is left of the screen, and the send button stays in reach. */""}
  var vv = typeof visualViewport !== "undefined" ? visualViewport : null;
  if (vv && pop && pop.style && pop.style.setProperty) { var fit = function () { pop.style.setProperty("--pp-vh", vv.height + "px"); }; fit(); vv.addEventListener("resize", fit); }
  form.addEventListener("focusin", function (e) {
    var t = e && e.target, act = form.querySelector ? form.querySelector(".act") : null;
    if (!act || !t || (t.name !== "name" && t.name !== "email")) return;
    setTimeout(function () { try { act.scrollIntoView({ block: "nearest" }); if (t.scrollIntoView) t.scrollIntoView({ block: "nearest" }); } catch (x) {} }, 320);
  });
  ${/* The picture: the pass as it stands, drawn on a canvas here; its file is named by the reference alone. */""}
  if (save) save.addEventListener("click", function () {
    if (!card || !card.getBoundingClientRect) return;
    var box = card.getBoundingClientRect(), k = 2, c = document.createElement("canvas"), g = c.getContext("2d");
    c.width = Math.round(box.width * k); c.height = Math.round(box.height * k);
    var paper = getComputedStyle(card).backgroundColor, font = getComputedStyle(document.body).fontFamily;
    g.scale(k, k); g.fillStyle = paper; g.beginPath(); if (g.roundRect) g.roundRect(0, 0, box.width, box.height, 16); else g.rect(0, 0, box.width, box.height); g.fill();
    var at = function (el) { var b = el.getBoundingClientRect(); return { x: b.left - box.left, y: b.top - box.top, w: b.width, h: b.height }; };
    var cvs = slot.querySelectorAll("canvas"), sb = at(slot);
    for (var i = 0; i < cvs.length; i++) { var cv = cvs[i]; if (!cv.width || cv.style.display === "none") continue; g.globalAlpha = Number(cv.style.opacity || "1"); g.drawImage(cv, sb.x, sb.y, sb.w, sb.h); }
    g.globalAlpha = 1;
    var text = function (el, size, weight, colour) { if (!el || el.hidden) return; var b = at(el), st = getComputedStyle(el); g.font = weight + " " + size + "px " + font; g.fillStyle = colour; g.textBaseline = "top"; g.textAlign = st.textAlign === "right" || st.textAlign === "end" ? "right" : st.textAlign === "center" ? "center" : "left"; g.fillText(el.textContent || "", g.textAlign === "right" ? b.x + b.w : g.textAlign === "center" ? b.x + b.w / 2 : b.x, b.y); };
    var each = card.querySelectorAll(".pp-t, .pp-state, .pp-name, dt, dd");
    for (var j = 0; j < each.length; j++) { var el = each[j], st2 = getComputedStyle(el); text(el, parseFloat(st2.fontSize), st2.fontWeight, st2.color); }
    c.toBlob(function (blob) {
      if (!blob) return;
      var a = document.createElement("a"), url = URL.createObjectURL(blob);
      a.href = url; a.download = "purser-pilot-" + (REF.test(ref) ? ref : "pass") + ".png";
      document.body.append(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    }, "image/png");
  });
  ${/* Something the form already said before this script ran (a sign-in that did not finish): its fields are open. */""}
  var said = $("pilot-status");
  if (said && !said.hidden) openMail();
  named(); engrave();
})();`;
