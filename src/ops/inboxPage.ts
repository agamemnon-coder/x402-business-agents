// /inbox: the owner's own inbox for pilot requests (14 Dec 2026, the owner: "build our own platform to receive these
// requests on the website"). The requests stay where /business stores them (worker/src/pilotDesk.ts, kit11's "pilot"
// Durable Object). /inbox sits behind Cloudflare Access: once the owner has logged in there, the page opens by itself
// (15 Dec 2026, worker/src/inboxSession.ts: the Worker checks the Access token and sets a short HttpOnly session
// cookie, then adds the inbox key to the owner calls inside the Worker; the key never reaches this page). Without that,
// the owner's inbox key (the Worker secret PILOT_INBOX_KEY) opens it, sent as Authorization: Bearer to GET
// /api/pilot-requests on this same origin; typed into a password field and kept in this tab only (sessionStorage), never
// in a URL, a cookie or the page. Built with the DOM (Trusted Types: no markup strings). Not indexed.
//
// What the owner can do here (14 Dec 2026, the owner: "make it better, do more"):
//   - see every request: the name, the work e-mail, the reference, when it came, and its status (new, replied, done, spam);
//   - reply (a mailto with the reference, which also marks it replied), copy the address, mark it done or spam, reopen it;
//   - filter by status, search by name, e-mail or reference, and export what is shown as CSV (cells that a spreadsheet
//     would read as a formula are prefixed with a quote);
//   - see where new requests are announced (Telegram, WhatsApp, Discord, ntfy: names only) and send a test notice to
//     every one of them, with what each answered;
//   - open the Growth desk (21 Dec 2026, ./inboxGrowth.ts and worker/src/growthDesk.ts): drafts the owner sends by hand;
//   - leave the tab open: it looks again every minute while visible, shows the count of new ones in the tab's title and,
//     if the owner turned them on, a desktop notification. Only the time of the last look and the alerts switch are kept
//     (localStorage), never a request or the key.
import { CSV_QUOTED_JS } from "../lib/csv.js";
import { absoluteLinks } from "../ui/absoluteLinks.js";
import { esc, header, icon, page } from "../redesign/ui.js";
import { GROWTH_CSS, GROWTH_HTML, GROWTH_JS } from "./inboxGrowth.js";
import { COMPANIES_CSS, COMPANIES_HTML, COMPANIES_JS } from "./inboxCompanies.js";
import { SUPPORT_CSS, SUPPORT_JS } from "./inboxSupport.js";
import { LANG_HTML, TODAY_CSS, TODAY_HTML, TODAY_JS } from "./inboxToday.js";
import { PILOT_INVOICE_PATH, PILOT_REPLY_BODY, PILOT_REPLY_PLACE, PILOT_REPLY_SUBJECT } from "../business/pilotRequest.js";

export const INBOX_PATH = "/inbox";

const CSS = `/* 23 Dec 2026 (the owner: "upgrade it to our theme"): the portal's own look (cloud/src/consoleLook.ts): a menu down the
   left, a bar at the bottom of a phone, plain cards on paper or night, teal for what is new. No site footer here. */
footer.foot { display: none; }
main { padding: 26px 0 40px; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.ib-top .wrap { max-width: 1080px; } header.top.ib-top .wrap { height: 64px; } .ib-top .nm i { font-style: normal; font-weight: 520; margin-left: 3px; color: var(--gm); }
.ib-top .brand { gap: 10px; font-size: 18px; } .ib-top .brand .mk { width: 32px; height: 32px; border-radius: 9px; background: var(--gt); color: var(--gb); } .ib-top .brand .nm { color: var(--gt); }
.ib-out[hidden] { display: none; }
.ib-out { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 14px; border: 1px solid var(--gl); border-radius: 10px; background: none; color: var(--gt); font: inherit; font-size: 14.5px; font-weight: 560; text-decoration: none; cursor: pointer; }
.ib-out:hover { border-color: var(--gi); }
.ib-wrap { max-width: 1080px; }
.ib-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 22px; }
:root .ib-head h1 { margin: 0; font-size: 38px; font-weight: 720 !important; font-stretch: 112%; letter-spacing: -.045em; line-height: 1.08; overflow-wrap: anywhere; }
.ib-key[hidden], .ib-app[hidden], .ib-tests[hidden], .ib-stats[hidden] { display: none; }
.ib-key { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; padding: 20px; margin-bottom: 14px; } :root .ib-wrap .ib-key { border: 1px solid var(--gl); border-radius: 14px; background: var(--gc); box-shadow: none; } :root .ib-wrap .ib-key .btn { flex: 1 0 auto; min-height: 46px; }
.ib-wrap:has(> #ib-app[hidden]) { max-width: 520px; margin-top: 6vh; }
.ib-key input, .ib-search { flex: 1 1 240px; min-width: 0; min-height: 44px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--gi); background: var(--gc); color: var(--gt); font: inherit; font-size: 16px; }
.ib-wrap ::placeholder { color: var(--gm); opacity: 1; }
.ib-key input { font: 16px ui-monospace, SFMono-Regular, Menlo, monospace; }
.ib-status { color: var(--gm); margin: 0 0 14px; font-size: 15px; max-width: 70ch; } .ib-status:empty { margin: 0; } .ib-status.bad { color: var(--gw); }
/* The menu: its rows, each with an icon, a word and how many wait. */
.ib-desk svg { width: 18px; height: 18px; flex: none; } .ib-desk button { font-family: inherit; border: 0; background: none; color: var(--gt); cursor: pointer; }
.ib-n { display: inline-grid; place-items: center; min-width: 20px; height: 20px; padding: 0 6px; border-radius: 6px; background: var(--gt); color: var(--gb); font-size: 12px; font-weight: 640; line-height: 1; font-variant-numeric: tabular-nums; } .ib-n[hidden] { display: none; }
@media (min-width: 1024px) {
  body:has(#ib-app:not([hidden])) .ib-top { position: fixed; z-index: 20; inset: 0 auto 0 0; width: 248px; background: var(--gc); border: 0; border-right: 1px solid var(--gl); }
  body:has(#ib-app:not([hidden])) header.top.ib-top .wrap { height: 100%; flex-direction: column; align-items: stretch; gap: 0; padding: 14px 12px; } body:has(#ib-app:not([hidden])) .ib-top .brand { margin: 0; padding: 0 10px; } body:has(#ib-app:not([hidden])) .ib-out { margin-top: auto; }
  body:has(#ib-app:not([hidden])) .ib-out[hidden] + .ib-out { margin-top: auto; }
  body:has(#ib-app:not([hidden])) main { margin-left: 248px; padding: 44px 0 64px; } .ib-wrap { padding: 0 32px; }
  .ib-desk { position: fixed; z-index: 21; top: 78px; left: 12px; width: 224px; display: grid; gap: 2px; }
  .ib-desk button { display: flex; align-items: center; gap: 11px; height: 35px; padding: 0 10px; border-radius: 8px; font-size: 14.5px; font-weight: 530; text-align: left; } .ib-desk button svg { color: var(--gm); } .ib-desk .ib-n { margin-left: auto; }
  .ib-desk button:hover { background: color-mix(in srgb, var(--gt) 5%, transparent); } .ib-desk button[aria-pressed="true"] { background: color-mix(in srgb, var(--gt) 9%, transparent); font-weight: 640; } .ib-desk button[aria-pressed="true"] svg { color: var(--ga); }
}
@media (max-width: 1023px) {
  header.top.ib-top .wrap { height: 60px; } body:has(#ib-app:not([hidden])) main { padding-bottom: calc(62px + 28px + env(safe-area-inset-bottom)); }
  .ib-desk { position: fixed; z-index: 40; inset: auto 0 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); padding: 6px 6px calc(6px + env(safe-area-inset-bottom)); border-top: 1px solid var(--gl); background: var(--gc); }
  .ib-desk button { position: relative; display: grid; justify-items: center; align-content: center; gap: 3px; min-height: 50px; padding: 0; color: var(--gm); font-size: 12px; font-weight: 560; -webkit-tap-highlight-color: transparent; } .ib-desk button svg { width: 21px; height: 21px; }
  .ib-desk button[aria-pressed="true"] { color: var(--gt); font-weight: 660; } .ib-desk button[aria-pressed="true"] svg { color: var(--ga); } .ib-desk .ib-n { position: absolute; top: 2px; left: calc(50% + 6px); min-width: 17px; height: 17px; padding: 0 4px; font-size: 11px; box-shadow: 0 0 0 2px var(--gc); }
}
.ib-desk button:focus-visible, .ib-out:focus-visible, .ib-req :is(button, a, input):focus-visible { outline: 3px solid var(--ga); outline-offset: 2px; }
/* Requests. */
:root .ib-wrap .btn { min-height: 40px; height: auto; padding: 0 14px; gap: 8px; border: 1px solid var(--gl); border-radius: 10px; font-size: 14.5px; font-weight: 560 !important; box-shadow: none; }
.ib-wrap .btn:not([aria-pressed="true"], .primary) { background: var(--gc); color: var(--gt); } :root .ib-wrap .btn:not(:disabled):hover { border-color: var(--gi); } :root .ib-wrap .btn.primary { background: var(--gt); border-color: var(--gt); color: var(--gb); }
.ib-tools { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 0 0 16px; }
.ib-tabs { display: inline-flex; gap: 2px; padding: 3px; border: 1px solid var(--gl); border-radius: 11px; background: var(--gc); }
:root .ib-wrap .ib-tab { min-height: 36px; padding: 0 12px; border-color: transparent; border-radius: 8px; } :root .ib-wrap .ib-tab:not([aria-pressed="true"], .primary) { background: none; color: var(--gm); } :root .ib-wrap .ib-tab[aria-pressed="true"] { background: var(--gt); color: var(--gb); }
.ib-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
.ib-item { display: grid; gap: 14px; padding: 18px 20px; border: 1px solid var(--gl); border-radius: 14px; background: var(--gc); } .ib-item.is-new { border-color: var(--ga); }
.ib-h { display: grid; grid-template-columns: 42px minmax(0, 1fr) auto; gap: 14px; align-items: center; }
.ib-av { width: 42px; height: 42px; border-radius: 11px; display: grid; place-items: center; font-weight: 640; font-size: 15px; color: var(--ga); background: color-mix(in srgb, var(--ga) 12%, var(--gc)); } .st-done .ib-av, .st-spam .ib-av { color: var(--gm); background: var(--gb); }
.ib-who { display: grid; gap: 2px; min-width: 0; } .ib-who b { font-size: 18px; letter-spacing: -.015em; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ib-mail { color: var(--gm); font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .ib-mail strong { color: var(--gt); font-weight: 560 !important; }
.ib-side { display: grid; justify-items: end; gap: 5px; } .ib-ago { color: var(--gm); font-size: 14px; white-space: nowrap; }
.ib-st { padding: 3px 9px; border: 1px solid var(--gl); border-radius: 7px; font-size: 13px; font-weight: 600; line-height: 1.35; color: var(--gm); }
.ib-st.st-new { color: var(--gb); border-color: var(--ga); background: var(--ga); } .ib-st.st-replied { color: var(--ga); border-color: var(--ga); } .ib-st.st-spam { color: var(--gw); border-color: var(--gw); }
.ib-note { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 16px; line-height: 1.5; }
.ib-chips { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center; font-size: 14.5px; }
.ib-chip { display: inline-flex; align-items: center; gap: 7px; min-height: 28px; padding: 0; border: 0; background: none; color: var(--gt); font: inherit; text-align: left; text-decoration: none; overflow-wrap: anywhere; } .ib-chip .i { color: var(--gm); flex: none; }
a.ib-chip, .ib-dl { cursor: pointer; text-decoration: underline; text-decoration-color: var(--gi); text-underline-offset: 4px; } a.ib-chip:hover, .ib-dl:hover { text-decoration-color: currentColor; }
.ib-ref { margin-left: auto; padding-right: 6px; font: 13px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--gm); }
.ib-acts { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding-top: 14px; border-top: 1px solid var(--gl); }
:root .ib-wrap .ib-acts .btn { min-height: 42px; } :root .ib-wrap .ib-reply { padding: 0 18px; font-weight: 640 !important; } :root .ib-wrap .ib-ib { width: 42px; padding: 0; display: inline-grid; place-items: center; } :root .ib-wrap .ib-done { display: inline-flex; width: auto; padding: 0 14px; }
:root .ib-wrap .ib-ib.ok { color: var(--ga); border-color: var(--ga); } .ib-wrap .ib-spam:hover { color: var(--gw); }
.ib-empty { padding: 40px 22px; text-align: center; color: var(--gm); font-size: 17px; border: 1px solid var(--gl); border-radius: 14px; background: var(--gc); }
/* 23 Dec 2026 (the owner: "ik wil alle inbox dingen kunnen zien"): the people first, the counts and settings under them. */
.ib-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 32px 0 12px; border: 1px solid var(--gl); border-radius: 14px; background: var(--gc); overflow: hidden; }
.ib-stat { padding: 16px 20px; border: 0; border-left: 1px solid var(--gl); border-radius: 0; background: none; box-shadow: none; } .ib-stat:first-child { border-left: 0; } .ib-stat b { display: block; font-size: 28px; letter-spacing: -.03em; line-height: 1.15; font-variant-numeric: tabular-nums; } .ib-stat span { color: var(--gm); font-size: 14.5px; }
.ib-chan { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 8px; padding: 14px 20px; margin: 0 0 16px; border: 1px solid var(--gl); border-radius: 14px; background: var(--gc); box-shadow: none; font-size: 15px; color: var(--gt); }
.ib-chan .ib-where { flex: 1 1 300px; } .ib-pill { font-weight: 640; margin-right: 8px; } .ib-pill.off { color: var(--gw); }
.ib-tests { list-style: none; margin: 0; padding: 0; width: 100%; }
.ib-funnel { margin: 0 0 16px; color: var(--gm); font-size: 14.5px; line-height: 1.5; } .ib-funnel:empty { display: none; }
@media (max-width: 640px) {
  :root .ib-head h1 { font-size: 31px; } .ib-head { margin-bottom: 18px; } main { padding-top: 14px; }
  .ib-tabs { width: 100%; } :root .ib-wrap .ib-tab { flex: 1 1 auto; min-height: 40px; padding: 0 4px; font-size: 14px; } .ib-search { flex-basis: 100%; }
  .ib-item { padding: 16px; } .ib-h { gap: 12px; }
  .ib-acts { display: grid; grid-template-columns: minmax(0, 1fr) 44px 44px 44px; } .ib-acts:has(.ib-spam) .ib-reply { grid-column: 1 / -1; } :root .ib-wrap .ib-acts .btn { min-height: 44px; } :root .ib-wrap .ib-ib { width: 44px; } :root .ib-wrap .ib-acts .ib-done { width: auto; order: 1; } .ib-acts .ib-ib { order: 2; } .ib-ref { grid-column: 1 / -1; order: 3; margin: 0; }
  .ib-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } .ib-stat { padding: 14px 16px; } .ib-stat:nth-child(3) { border-left: 0; } .ib-stat:nth-child(n + 3) { border-top: 1px solid var(--gl); }
  .ib-chan { padding: 14px 16px; } .ib-chan .ib-where { flex-basis: 100%; } .ib-chan .btn { flex: 1; } .ib-req > .ib-tools:last-of-type .btn { flex: 1 1 40%; }
}
${GROWTH_CSS}${TODAY_CSS}${COMPANIES_CSS}${SUPPORT_CSS}`;

/** The requests in English and Dutch (23 Dec 2026), as Today and Companies are: [English, Dutch]. */
export const REQUEST_WORDS = {
  title: ["Inbox", "Inbox"], key: ["Your inbox key", "Je inbox-sleutel"], openIt: ["Open", "Open"], tInbox: ["Open", "Open"], tDone: ["Done", "Klaar"], tSpam: ["Spam", "Spam"], tAll: ["All", "Alle"],
  search: ["Search name, e-mail or reference", "Zoek op naam, e-mail of kenmerk"], nNew: ["New", "Nieuw"], nReplied: ["Replied", "Beantwoord"], nDone: ["Done", "Klaar"], nWeek: ["Last 7 days", "Laatste 7 dagen"],
  sNew: ["New", "Nieuw"], sReplied: ["Replied", "Beantwoord"], sDone: ["Done", "Klaar"], sSpam: ["Spam", "Spam"],
  test: ["Send test notice", "Stuur testbericht"], alertsOn: ["Desktop alerts: on", "Meldingen: aan"], alertsOff: ["Desktop alerts: off", "Meldingen: uit"], refresh: ["Refresh", "Ververs"], seen: ["Mark all seen", "Alles gezien"], csv: ["Export CSV", "Download CSV"],
  reply: ["Reply", "Antwoorden"], copyReply: ["Copy reply", "Kopieer het antwoord"], copyMail: ["Copy e-mail", "Kopieer het e-mailadres"], done: ["Done", "Klaar"], reopen: ["Reopen", "Heropen"], download: ["Download the sample invoice", "Download de voorbeeldfactuur"],
  mailOk: ["Confirmation mail sent {t}", "Bevestigingsmail verstuurd {t}"], mailNo: ["Confirmation mail not sent: {c}.", "Bevestigingsmail niet verstuurd: {c}."], mailAgain: ["Send it again", "Stuur opnieuw"], mailWent: ["The confirmation went out.", "De bevestiging is verstuurd."],
  mailSlow: ["It may have gone: ask the person before you send it again.", "Hij kan toch verstuurd zijn: vraag het eerst voordat je hem opnieuw stuurt."],
  mailPlan: ["Cloudflare only lets this account mail to verified addresses: turn on Email Sending for purseragent.com.", "Cloudflare laat dit account alleen naar geverifieerde adressen mailen: zet Email Sending aan voor purseragent.com."], mailDomain: ["The sending domain is not set up at Cloudflare.", "Het verzenddomein is niet ingesteld bij Cloudflare."],
  nothing: ["Nothing here.", "Hier staat niets."], none: ["No requests yet. They appear here the moment someone sends one.", "Nog geen aanvragen. Ze staan hier zodra iemand er een stuurt."],
  now: ["just now", "zojuist"], min: ["{n} min ago", "{n} min geleden"], hours: ["{n} h ago", "{n} uur geleden"], days: ["{n} days ago", "{n} dagen geleden"], day: ["yesterday", "gisteren"],
  isNow: ["{ref} is now: {s}.", "{ref} is nu: {s}."], notSaved: ["Not saved ({s}).", "Niet bewaard ({s})."], notSavedNet: ["Not saved: no connection.", "Niet bewaard: geen verbinding."], noFile: ["The invoice could not be downloaded.", "De factuur kon niet worden gedownload."], replyCopied: ["Reply copied.", "Antwoord gekopieerd."], mailCopied: ["E-mail copied.", "E-mailadres gekopieerd."],
  noChannel: ["No alert channel is set.", "Er is geen meldkanaal ingesteld."], onlyHere: ["New requests show only here.", "Nieuwe aanvragen zie je alleen hier."], announced: ["New requests are announced on ", "Nieuwe aanvragen worden gemeld via "],
  funnel: ["Last 7 days: Home opened {home} times, the trial {pilot}. The form: {open} opened, {start} started, {sent} sent.", "Laatste 7 dagen: Home {home} keer geopend, de proef {pilot}. Het formulier: {open} geopend, {start} begonnen, {sent} verstuurd."], kept: ["Requests are kept {n} days.", "Aanvragen blijven {n} dagen bewaard."],
  opening: ["Opening…", "Even openen…"], looked: ["Up to date, {t}.", "Bijgewerkt om {t}."], locked: ["Locked.", "Vergrendeld."], badKey: ["That key does not open the inbox.", "Die sleutel opent de inbox niet."], noAnswer: ["The inbox did not answer ({s}).", "De inbox gaf geen antwoord ({s})."], noNet: ["No connection. Trying again in a minute.", "Geen verbinding. Over een minuut opnieuw."], pasteKey: ["Paste your inbox key first.", "Plak eerst je inbox-sleutel."],
  sending: ["Sending…", "Versturen…"], notSent: ["Not sent ({s}).", "Niet verstuurd ({s})."], nothingSent: ["No channel is set, so nothing was sent. Set one and try again.", "Er is geen kanaal ingesteld, dus er is niets verstuurd. Stel er een in en probeer opnieuw."], delivered: ["delivered. Check your phone.", "bezorgd. Kijk op je telefoon."], notDelivered: ["not delivered", "niet bezorgd"], offline: ["No connection.", "Geen verbinding."],
  noAlerts: ["This browser has no desktop notifications.", "Deze browser heeft geen meldingen."], blocked: ["Notifications are blocked for this site in the browser.", "Meldingen zijn in de browser geblokkeerd voor deze site."],
} as const;

const JS = `
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var KEY = "purser.inbox.key", SEEN = "purser.inbox.seen", ALERTS = "purser.inbox.alerts";
  var EVERY_MS = 60000;
  var session = false;
  var keyIn = $("ib-key"), status = $("ib-status"), list = $("ib-list"), app = $("ib-app"), keyBox = $("ib-keybox");
  var search = $("ib-search"), tests = $("ib-tests"), where = $("ib-where");
  var rows = [], view = "inbox", key = "", timer = null, known = null, seenAt = 0, baseTitle = document.title;
  try { seenAt = Number(localStorage.getItem(SEEN)) || 0; } catch (e) {}
  var INVOICE_PATH = ${JSON.stringify(PILOT_INVOICE_PATH)};
  var REPLY_SUBJECT = ${JSON.stringify(PILOT_REPLY_SUBJECT)}, REPLY_BODY = ${JSON.stringify(PILOT_REPLY_BODY)}, REPLY_PLACE = ${JSON.stringify(PILOT_REPLY_PLACE)};
  var NAMES = { telegram: "Telegram", whatsapp: "WhatsApp", discord: "Discord", ntfy: "ntfy", slack: "Slack", email_webhook: "E-mail", email: "E-mail" };
  var RW = ${JSON.stringify(REQUEST_WORDS)}, last = {};
  /** A word of the requests in the desk's language (tdLang, ./inboxToday.ts), its {names} filled in as text. */
  var rw = function (k, o) { var t = RW[k][tdLang === "nl" ? 1 : 0]; Object.keys(o || {}).forEach(function (n) { t = t.split("{" + n + "}").join(String(o[n])); }); return t; };
  var stWord = function (st) { return RW["s" + String(st).charAt(0).toUpperCase() + String(st).slice(1)] ? rw("s" + String(st).charAt(0).toUpperCase() + String(st).slice(1)) : String(st); };
  /** The page's fixed words again, after the language changed. */
  var reqWords = function () {
    document.querySelectorAll("[data-w]").forEach(function (e) { e.textContent = rw(e.getAttribute("data-w")); });
    search.placeholder = rw("search"); keyIn.placeholder = rw("key"); $("ib-req").lang = tdLang; $("ib-keybox").lang = tdLang; status.lang = tdLang; alertsLabel(); if (last.j) { channels(last.j); funnel(Array.isArray(last.j.funnel) ? last.j.funnel : [], last.j.kept_days || 365); draw(); }
  };
  var say = function (t, bad) { status.textContent = t; status.className = "ib-status" + (bad ? " bad" : ""); };
  var el = function (tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  var btn = function (text, cls) { var b = el("button", "btn" + (cls ? " " + cls : ""), text); b.type = "button"; return b; };
  // Icons drawn with the DOM (Trusted Types: no markup strings), from fixed path data in this script, never from data.
  var ICONS = {
    reply: ["M9 17 4 12l5-5", "M20 18v-2a4 4 0 0 0-4-4H4"],
    text: ["M17 6.1H3", "M21 12.1H3", "M15.1 18H3"],
    copy: ["M8 8h12v12H8z", "M4 16V6a2 2 0 0 1 2-2h10"],
    check: ["M20 6 9 17l-5-5"],
    ban: ["M4.9 4.9l14.2 14.2", "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20"],
    undo: ["M3 7v6h6", "M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"],
    pin: ["M20 10c0 5-5.5 10.2-7.4 11.8a1 1 0 0 1-1.2 0C9.5 20.2 4 15 4 10a8 8 0 0 1 16 0", "M12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6"],
    phone: ["M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"],
    file: ["M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z", "M14 2v4a2 2 0 0 0 2 2h4", "M12 18v-6", "m9 15 3 3 3-3"],
    building: ["M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18z", "M10 6h4", "M10 10h4", "M10 14h4"]
  };
  var ico = function (n) {
    var NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg");
    [["viewBox", "0 0 24 24"], ["width", "16"], ["height", "16"], ["fill", "none"], ["stroke", "currentColor"], ["stroke-width", "2"], ["stroke-linecap", "round"], ["stroke-linejoin", "round"], ["aria-hidden", "true"], ["class", "i"]].forEach(function (a) { s.setAttribute(a[0], a[1]); });
    (ICONS[n] || []).forEach(function (d) { var p = document.createElementNS(NS, "path"); p.setAttribute("d", d); s.append(p); });
    return s;
  };
  var ibtn = function (n, label, cls) { var b = btn("", "ib-ib" + (cls ? " " + cls : "")); b.append(ico(n)); b.setAttribute("aria-label", label); b.title = label; return b; };
  var chip = function (n, text, tag) { var c = el(tag || "span", "ib-chip"); c.append(ico(n), el("span", "", text)); return c; };
  var when = function (iso) { var d = new Date(iso); return isNaN(d) ? iso : d.toLocaleString(tdLang === "nl" ? "nl-NL" : "en-GB", { dateStyle: "medium", timeStyle: "short" }); };
  var ago = function (iso) {
    var s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (!isFinite(s)) return "";
    if (s < 90) return rw("now");
    if (s < 5400) return rw("min", { n: Math.round(s / 60) });
    if (s < 129600) return rw("hours", { n: Math.round(s / 3600) });
    var n = Math.round(s / 86400); return n === 1 ? rw("day") : rw("days", { n: n });
  };
  var api = function (path, opts) {
    opts = opts || {};
    var h = {}; if (key) h.authorization = "Bearer " + key;
    if (opts.body) h["content-type"] = "application/json";
    return fetch(path, { method: opts.method || "GET", headers: h, body: opts.body ? JSON.stringify(opts.body) : undefined, cache: "no-store" }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) { return { res: res, j: j }; });
    });
  };
  var shown = function () {
    var q = search.value.trim().toLowerCase();
    return rows.filter(function (r) {
      if (view === "inbox" && (r.status === "done" || r.status === "spam")) return false;
      if (view === "done" && r.status !== "done") return false;
      if (view === "spam" && r.status !== "spam") return false;
      if (view === "all" && r.status === "spam") return false;
      if (!q) return true;
      return (String(r.name) + " " + String(r.email) + " " + String(r.reference) + " " + String(r.company || "") + " " + String(r.phone || "") + " " + String(r.residence || "") + " " + String(r.comments || "")).toLowerCase().indexOf(q) !== -1;
    });
  };
  var setStatus = function (r, st) {
    var before = r.status;
    r.status = st; draw();
    api("/api/pilot-requests", { method: "POST", body: { reference: r.reference, status: st } }).then(function (x) {
      if (!x.res.ok) { r.status = before; draw(); say((x.j && x.j.error) || rw("notSaved", { s: x.res.status }), true); return; }
      say(rw("isNow", { ref: r.reference, s: stWord(st).toLowerCase() }));
    }, function () { r.status = before; draw(); say(rw("notSavedNet"), true); });
  };
  // The form's counter (15 Dec 2026): the last 7 days, opened, started and sent, and how long requests are kept.
  var funnel = function (days, kept) {
    var t = { home: 0, pilot: 0, open: 0, start: 0, sent: 0 };
    days.slice(0, 7).forEach(function (d) { t.home += Number(d.home) || 0; t.pilot += Number(d.pilot) || 0; t.open += Number(d.open) || 0; t.start += Number(d.start) || 0; t.sent += Number(d.sent) || 0; });
    $("ib-funnel").textContent = rw("funnel", t) + " " + rw("kept", { n: kept });
  };
  var stats = function () {
    var c = { new: 0, replied: 0, done: 0, spam: 0 }, week = 0, now = Date.now();
    rows.forEach(function (r) { c[r.status] = (c[r.status] || 0) + 1; if (now - new Date(r.received_at).getTime() < 7 * 86400000) week++; });
    $("ib-n-new").textContent = c.new; $("ib-n-replied").textContent = c.replied; $("ib-n-done").textContent = c.done; $("ib-n-week").textContent = week;
    $("ib-t-inbox").textContent = rw("tInbox") + " (" + (c.new + c.replied) + ")"; $("ib-t-done").textContent = rw("tDone") + " (" + c.done + ")";
    $("ib-t-spam").textContent = rw("tSpam") + " (" + c.spam + ")"; $("ib-t-all").textContent = rw("tAll") + " (" + (rows.length - c.spam) + ")";
    deskCount("req", c.new);
    document.title = (c.new ? "(" + c.new + ") " : "") + baseTitle;
  };
  var draw = function () {
    stats();
    list.textContent = "";
    var rs = shown();
    if (!rs.length) { list.append(el("li", "card ib-empty", rw(rows.length ? "nothing" : "none"))); return; }
    rs.forEach(function (r) {
      // 15 Dec 2026 (the owner: the inbox is "ugly"): one clean card per request. The head: initials, name, e-mail,
      // status and when; then their comment, the details (place, phone, invoice), and the actions
      // as one primary Reply, Done, and quiet icon buttons (each with its name for screen readers and on hover).
      var fresh = r.status === "new" && new Date(r.received_at).getTime() > seenAt;
      var li = el("li", "ib-item st-" + String(r.status).replace(/[^a-z]/g, "") + (fresh ? " is-new" : ""));
      var head = el("div", "ib-h");
      var initials = String(r.name || "?").trim().split(/\\s+/).slice(0, 2).map(function (w) { return w.charAt(0); }).join("").toUpperCase();
      var who = el("div", "ib-who");
      who.append(el("b", "", String(r.name || "")), el("span", "ib-mail"));
      if (r.company) who.lastChild.append(el("strong", "", String(r.company)), document.createTextNode(" · ")); who.lastChild.append(document.createTextNode(String(r.email || "")));
      var side = el("div", "ib-side");
      side.append(el("span", "ib-st st-" + r.status, stWord(r.status)), el("span", "ib-ago", ago(String(r.received_at || ""))));
      side.title = when(String(r.received_at || ""));
      head.append(el("span", "ib-av", initials), who, side);
      li.append(head);
      if (r.comments) li.append(el("p", "ib-note", String(r.comments)));
      if (r.message) li.append(el("p", "ib-note", String(r.message)));
      // The optional fields (15 Dec 2026): as text only; the phone also as a tel: link of its digits and + alone.
      var chips = el("div", "ib-chips");
      if (r.residence) chips.append(chip("pin", String(r.residence)));
      if (r.phone) { var tel = chip("phone", String(r.phone), "a"); tel.href = "tel:" + String(r.phone).replace(/[^0-9+]/g, ""); chips.append(tel); }
      // The sample invoice (15 Dec 2026): downloaded with the inbox key or the session, saved as a file, never shown here.
      if (r.invoice && r.invoice.name) {
        var dl = chip("file", String(r.invoice.name) + " · " + Math.max(1, Math.round(Number(r.invoice.size) / 1024)) + " KB", "button");
        dl.type = "button"; dl.classList.add("ib-dl"); dl.setAttribute("aria-label", rw("download") + " " + String(r.invoice.name));
        dl.addEventListener("click", function () {
          fetch(INVOICE_PATH + "?ref=" + encodeURIComponent(String(r.reference)), { headers: key ? { authorization: "Bearer " + key } : {} }).then(function (res) {
            if (!res.ok) throw new Error(String(res.status));
            return res.blob();
          }).then(function (b) { var a = el("a"); a.href = URL.createObjectURL(b); a.download = String(r.invoice.name); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000); }, function () { say(rw("noFile"), true); });
        });
        chips.append(dl);
      }
      // Whether their confirmation went out (27 Dec 2026), with the mail service's code when it did not, and once more from here.
      if (r.confirmation) {
        var cf = r.confirmation, codes = { timeout: "mailSlow", E_RECIPIENT_NOT_ALLOWED: "mailPlan", E_SENDER_DOMAIN_NOT_AVAILABLE: "mailDomain", E_SENDER_NOT_VERIFIED: "mailDomain" };
        chips.append(el("span", "ib-pill " + (cf.sent ? "on" : "off"), cf.sent ? rw("mailOk", { t: ago(cf.at) }) : rw("mailNo", { c: String(cf.error || "") }) + (codes[cf.error] ? " " + rw(codes[cf.error]) : "")));
        var more = ibtn("undo", rw("mailAgain"));
        more.addEventListener("click", function () {
          more.disabled = true;
          api("/api/pilot-requests", { method: "POST", body: { reference: r.reference, confirm: true } }).then(function (x) {
            if (x.res.ok && x.j && x.j.confirmation) { r.confirmation = x.j.confirmation; draw(); say(r.confirmation.sent ? rw("mailWent") : rw("mailNo", { c: String(r.confirmation.error || "") }), !r.confirmation.sent); return; }
            more.disabled = false; say((x.j && x.j.error) || rw("notSaved", { s: x.res.status }), true);
          }, function () { more.disabled = false; say(rw("notSavedNet"), true); });
        });
        chips.append(more);
      }
      if (chips.childNodes.length) li.append(chips);
      var acts = el("div", "ib-acts");
      // The reply kit (15 Dec 2026): the same words as src/business/pilotRequest.ts pilotReply, filled in as text.
      var first = String(r.name || "").trim().split(/\\s+/)[0] || "";
      var place = r.residence ? REPLY_PLACE.split("{residence}").join(String(r.residence)) : "";
      var fill = function (t) { return t.split("{first}").join(first).split("{ref}").join(String(r.reference || "")).split("{place}").join(place); };
      var reply = el("a", "btn primary ib-reply");
      reply.append(ico("reply"), document.createTextNode(rw("reply")));
      reply.href = "mailto:" + encodeURIComponent(String(r.email || "")) + "?subject=" + encodeURIComponent(fill(REPLY_SUBJECT)) + "&body=" + encodeURIComponent(fill(REPLY_BODY));
      reply.addEventListener("click", function () { if (r.status === "new") setStatus(r, "replied"); });
      var flash = function (b) { b.classList.add("ok"); setTimeout(function () { b.classList.remove("ok"); }, 1400); };
      var copyReply = ibtn("text", rw("copyReply"));
      copyReply.addEventListener("click", function () { navigator.clipboard.writeText(fill(REPLY_BODY)).then(function () { flash(copyReply); say(rw("replyCopied")); if (r.status === "new") setStatus(r, "replied"); }, function () {}); });
      var copy = ibtn("copy", rw("copyMail"));
      copy.addEventListener("click", function () { navigator.clipboard.writeText(String(r.email || "")).then(function () { flash(copy); say(rw("mailCopied")); }, function () {}); });
      var ref = el("span", "ib-ref", String(r.reference || ""));
      acts.append(reply, copyReply, copy);
      if (r.status === "done" || r.status === "spam") { var re = ibtn("undo", rw("reopen")); re.addEventListener("click", function () { setStatus(r, "new"); }); acts.append(re, ref); }
      else {
        var done = btn("", "ib-done"); done.append(ico("check"), document.createTextNode(rw("done"))); done.addEventListener("click", function () { setStatus(r, "done"); });
        var spam = ibtn("ban", rw("tSpam"), "ib-spam"); spam.addEventListener("click", function () { setStatus(r, "spam"); });
        acts.insertBefore(done, copyReply); acts.append(ref, spam);
      }
      li.append(acts);
      list.append(li);
    });
  };
  var channels = function (j) {
    where.textContent = "";
    var ch = Array.isArray(j.channels) ? j.channels : [], probs = Array.isArray(j.channel_problems) ? j.channel_problems : [];
    if (!ch.length) where.append(el("span", "ib-pill off", rw("noChannel")), document.createTextNode(rw("onlyHere")));
    else { where.append(document.createTextNode(rw("announced"))); ch.forEach(function (c) { where.append(el("span", "ib-pill on", NAMES[c] || String(c))); }); }
    probs.forEach(function (p) { where.append(el("span", "ib-pill off", String(p))); });
  };
  var notify = function (fresh) {
    if (!fresh.length) return;
    var on = false; try { on = localStorage.getItem(ALERTS) === "on"; } catch (e) {}
    if (!on || !("Notification" in window) || Notification.permission !== "granted") return;
    try { new Notification(fresh.length === 1 ? "New pilot request" : fresh.length + " new pilot requests", { body: fresh.map(function (r) { return String(r.name) + " · " + String(r.reference); }).join("\\n"), tag: "purser-inbox" }); } catch (e) {}
  };
${GROWTH_JS}${TODAY_JS}${SUPPORT_JS}${COMPANIES_JS}
  var ways = function () { deskWords(); $("ib-lock").hidden = app.hidden || !key; $("ib-signout").hidden = app.hidden || !!key; $("ib-lock-w").textContent = tw("lock"); $("ib-signout").textContent = tw("signOut"); document.querySelector(".ib-top").lang = tdLang; };
  var lock = function (why, bad) {
    growthClear(); coClear(); spClear(); deskClose();
    key = ""; session = false; rows = []; known = null; last = {}; if (timer) clearInterval(timer); timer = null;
    try { sessionStorage.removeItem(KEY); } catch (e) {}
    keyIn.value = ""; list.textContent = ""; app.hidden = true; keyBox.hidden = false; document.title = baseTitle; ways();
    say(why || rw("locked"), bad); keyIn.focus();
  };
  // Signed in at Cloudflare and still shut (23 Dec 2026): say as whom and what is missing, not only "your inbox key".
  var door = function () {
    api("/cdn-cgi/access/get-identity").then(function (x) { if (x.res.ok && typeof x.j.email === "string" && x.j.email && app.hidden && !key) say(tw("door").replace("{who}", function () { return x.j.email; })); }, function () {});
  };
  var load = function (quiet) {
    if (!key && !session) return;
    if (!quiet) say(rw("opening"));
    api("/api/pilot-requests").then(function (x) {
      // No session (or it ran out) and no key yet: ask for the key, without calling it wrong.
      if (x.res.status === 401 && !key) { session = false; if (timer) clearInterval(timer); timer = null; keyBox.hidden = false; app.hidden = true; ways(); say(""); keyIn.focus(); door(); return; }
      if (x.res.status === 401) { lock(rw("badKey"), true); return; }
      if (!x.res.ok) { say((x.j && x.j.error) || rw("noAnswer", { s: x.res.status }), true); return; }
      if (key) { try { sessionStorage.setItem(KEY, key); } catch (e) {} }
      var got = Array.isArray(x.j.requests) ? x.j.requests : [];
      if (known) notify(got.filter(function (r) { return !known[r.reference]; }));
      known = {}; got.forEach(function (r) { known[r.reference] = 1; });
      rows = got; last = { j: x.j };
      funnel(Array.isArray(x.j.funnel) ? x.j.funnel : [], x.j.kept_days || 365);
      var first = app.hidden;
      keyBox.hidden = true; app.hidden = false; ways();
      if (first) deskShow(location.hash === "#growth" ? "growth" : location.hash === "#requests" ? "req" : location.hash === "#companies" ? "co" : "today"); else if (desk === "today") tdLoad();
      channels(x.j);
      draw();
      if (first || quiet) { if (first || status.className.indexOf("bad") !== -1) say(""); } else say(rw("looked", { t: new Date().toLocaleTimeString(tdLang === "nl" ? "nl-NL" : "en-GB", { timeStyle: "short" }) }));
    }, function () { if (!key && app.hidden) keyBox.hidden = false; say(rw("noNet"), true); });
  };
  var open = function () {
    var k = keyIn.value.trim();
    if (!k) { say(rw("pasteKey"), true); return; }
    key = k; load(false);
    if (!timer) timer = setInterval(function () { if (document.visibilityState === "visible") load(true); }, EVERY_MS);
  };
  var csv = function () {
    ${CSV_QUOTED_JS}
    var lines = [["reference", "name", "email", "phone", "residence", "comments", "status", "received_at"].join(",")];
    shown().forEach(function (r) { lines.push([r.reference, r.name, r.email, r.phone || "", r.residence || "", r.comments || "", r.status, r.received_at].map(csvQuoted).join(",")); });
    var a = el("a"); a.href = URL.createObjectURL(new Blob([lines.join("\\r\\n") + "\\r\\n"], { type: "text/csv" }));
    a.download = "purser-pilot-requests-" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.append(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  };
  var test = function () {
    var b = $("ib-test"); b.disabled = true; tests.textContent = ""; tests.hidden = false;
    tests.append(el("li", "", rw("sending")));
    api("/api/pilot-requests/test", { method: "POST" }).then(function (x) {
      b.disabled = false; tests.textContent = "";
      if (!x.res.ok) { tests.append(el("li", "", (x.j && x.j.error) || rw("notSent", { s: x.res.status }))); return; }
      var d = Array.isArray(x.j.deliveries) ? x.j.deliveries : [];
      if (!d.length) tests.append(el("li", "", rw("nothingSent")));
      d.forEach(function (o) { tests.append(el("li", "", (o.ok ? "\\u2713 " : "\\u2717 ") + (NAMES[o.channel] || String(o.channel)) + (o.ok ? ": " + rw("delivered") : ": " + rw("notDelivered") + " (" + String(o.error || o.status) + ")."))); });
    }, function () { b.disabled = false; tests.textContent = ""; tests.append(el("li", "", rw("offline"))); });
  };
  var alertsBtn = $("ib-alerts");
  var alertsOn = function () { try { return localStorage.getItem(ALERTS) === "on"; } catch (e) { return false; } };
  var alertsLabel = function () { alertsBtn.textContent = alertsOn() && "Notification" in window && Notification.permission === "granted" ? rw("alertsOn") : rw("alertsOff"); };
  alertsBtn.addEventListener("click", function () {
    if (!("Notification" in window)) { say(rw("noAlerts"), true); return; }
    if (alertsOn()) { try { localStorage.setItem(ALERTS, "off"); } catch (e) {} alertsLabel(); return; }
    Notification.requestPermission().then(function (p) { try { localStorage.setItem(ALERTS, p === "granted" ? "on" : "off"); } catch (e) {} alertsLabel(); if (p !== "granted") say(rw("blocked"), true); });
  });
  reqWords();
  ["inbox", "done", "spam", "all"].forEach(function (v) {
    $("ib-t-" + v).addEventListener("click", function () {
      view = v; ["inbox", "done", "spam", "all"].forEach(function (w) { $("ib-t-" + w).setAttribute("aria-pressed", String(w === v)); }); draw();
    });
  });
  search.addEventListener("input", draw);
  $("ib-open").addEventListener("click", open);
  keyIn.addEventListener("keydown", function (e) { if (e.key === "Enter") open(); });
  $("ib-refresh").addEventListener("click", function () { load(false); });
  $("ib-csv").addEventListener("click", csv);
  $("ib-test").addEventListener("click", test);
  $("ib-lock").addEventListener("click", function () { lock(); });
  $("ib-seen").addEventListener("click", function () { seenAt = Date.now(); try { localStorage.setItem(SEEN, String(seenAt)); } catch (e) {} draw(); });
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && (key || session)) load(true); });
  var saved = null; try { saved = sessionStorage.getItem(KEY); } catch (e) {}
  if (saved) { keyIn.value = saved; open(); }
  else {
    // Logged in with Cloudflare Access: the session cookie opens the inbox, no key to paste.
    session = true; load(false);
    timer = setInterval(function () { if (document.visibilityState === "visible" && (key || session)) load(true); }, EVERY_MS);
  }
})();
`;

const w = (k: keyof typeof REQUEST_WORDS) => `<span data-w="${k}">${REQUEST_WORDS[k][0]}</span>`;
const stat = (id: string, label: string) => `<div class="ib-stat"><b id="${id}">0</b>${label}</div>`;
const part = (id: string, ic: string, label: string, on = false) => `<button type="button" id="ib-d-${id}" aria-pressed="${on}">${icon(ic, 18)}<span class="ib-w">${label}</span><span class="ib-n" id="ib-c-${id}" hidden></span></button>`;
const tab = (v: string, label: string, on = false) => `<button class="btn ib-tab" type="button" id="ib-t-${v}" aria-pressed="${on}">${label}</button>`;

/** The mark, and the one way out: Lock for a typed key, Sign out for the login at Cloudflare Access. Hidden while shut. */
const TOP = `<header class="top ib-top"><a class="skip" href="#main">Skip to content</a><div class="wrap"><a class="brand" href="${INBOX_PATH}" aria-label="Purser, your desk"><span class="mk">${icon("feather", 20)}</span><span class="nm">Purser <i>Inbox</i></span></a><button class="ib-out" type="button" id="ib-lock" hidden>${icon("lock", 16)}<span id="ib-lock-w">Lock</span></button><a class="ib-out" href="${INBOX_PATH}?out" id="ib-signout" hidden>Sign out</a></div></header>`;

export function inboxPage(): string {
  const body = `<main><div class="wrap ib-wrap on-req">
<section class="ib-head"><div>
  <h1 id="ib-title">Inbox</h1>
</div>${LANG_HTML}</section>
<section class="card ib-key" id="ib-keybox" aria-label="Open the inbox" hidden>
  <label class="sr" for="ib-key">Inbox key</label>
  <input type="password" id="ib-key" placeholder="Your inbox key" autocomplete="current-password" spellcheck="false" autocapitalize="none">
  <button class="btn primary" type="button" id="ib-open">${icon("lock", 18)}${w("openIt")}</button>
</section>
<p class="ib-status" id="ib-status" role="status" aria-live="polite"></p>
<div class="ib-app" id="ib-app" hidden>
  <div class="ib-desk" id="ib-desk" role="group" aria-label="Desk">${part("today", "calendar-range", "Today", true)}${part("req", "mail", "Requests")}${part("co", "building-2", "Companies")}${part("growth", "trending-up", "Growth")}</div>
  ${TODAY_HTML}
  ${COMPANIES_HTML}
  ${GROWTH_HTML}
  <div class="ib-req" id="ib-req" hidden>
  <div class="ib-tools">
    <div class="ib-tabs" role="group" aria-label="Show">${tab("inbox", "Open", true)}${tab("done", "Done")}${tab("spam", "Spam")}${tab("all", "All")}</div>
    <label class="sr" for="ib-search">Search</label>
    <input class="ib-search" type="search" id="ib-search" placeholder="Search name, e-mail or reference" autocomplete="off">
  </div>
  <ul class="ib-list" id="ib-list" aria-label="Pilot requests"></ul>
  <div class="ib-stats">${stat("ib-n-new", w("nNew"))}${stat("ib-n-replied", w("nReplied"))}${stat("ib-n-done", w("nDone"))}${stat("ib-n-week", w("nWeek"))}</div>
  <p class="ib-funnel" id="ib-funnel"></p>
  <section class="card ib-chan" aria-label="Where new requests are announced">
    <span class="ib-where" id="ib-where"></span>
    <button class="btn" type="button" id="ib-test">${icon("mail", 16)}${w("test")}</button>
    <button class="btn" type="button" id="ib-alerts">Desktop alerts: off</button>
    <ul class="ib-tests" id="ib-tests" aria-live="polite" hidden></ul>
  </section>
  <div class="ib-tools">
    <button class="btn" type="button" id="ib-refresh">${icon("arrow-right", 16)}${w("refresh")}</button>
    <button class="btn" type="button" id="ib-seen">${icon("check", 16)}${w("seen")}</button>
    <button class="btn" type="button" id="ib-csv">${icon("download", 16)}${w("csv")}</button>
  </div>
  </div>
</div>
</div></main>`;
  const html = page({
    title: "Pilot inbox", description: "Purser's owner inbox for pilot requests. Private: opens with the owner's key.",
    tab: null, css: CSS, body, js: JS, stage: false,
    source: "Source: src/ops/inboxPage.ts (the requests: worker/src/pilotDesk.ts).",
    real: [esc("Real: the pilot requests sent on /business, read with the owner's key.")],
  });
  const site = header(null);
  if (!html.includes(site)) throw new Error("the site's header changed: /inbox puts its own in its place");
  return absoluteLinks(html.replace(site, () => TOP).replace("<head>", '<head><meta name="robots" content="noindex, nofollow">'));
}
