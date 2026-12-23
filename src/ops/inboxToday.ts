// Today, the start page of /inbox (22 Dec 2026): at most three things to do, each with why, its button and "Not now";
// the rest sits closed below. No counters. It draws what worker/src/companyDesk.ts answers (src/company/api.ts), in English
// or Dutch, with the DOM only: text as text. It runs inside the inbox's one script (./inboxPage.ts) and uses the Growth
// desk's tokens and classes (./inboxGrowth.ts). Nothing here sends, posts, pays, approves or deletes; a button opens a
// page, copies words, or puts an item off. In the browser it keeps only the language.
import { COMPANY_PATH } from "../company/api.js";

export const TODAY_CSS = `
.td-lang { display: none; flex: none; } :is(.on-today, .on-req, .on-co) .td-lang { display: inline-flex; gap: 2px; padding: 3px; border: 1px solid var(--gl); border-radius: 11px; background: var(--gc); } .td-lang button { min-width: 40px; min-height: 36px; border: 0; border-radius: 8px; background: none; color: var(--gm); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; } .td-lang button[aria-pressed="true"] { background: color-mix(in srgb, var(--gt) 9%, transparent); color: var(--gt); } .td-lang button:focus-visible { outline: 3px solid var(--ga); outline-offset: 1px; }
.td-now { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
.td-item { padding: 22px 20px; display: grid; gap: 10px; }
.td-item h2 { margin: 0; font-size: 21px; font-weight: 600; letter-spacing: -.015em; line-height: 1.25; overflow-wrap: anywhere; } .td-now > li:first-child h2 { font-size: 28px; letter-spacing: -.025em; line-height: 1.15; }
.td-item .td-why { color: var(--gm); font-size: 17px; line-height: 1.5; overflow-wrap: anywhere; }
.td-item .gw-acts { margin-top: 8px; } .td-more a.gw-b, .td-item a.gw-b { color: var(--gt); text-decoration: none; } .td-item a.gw-b.solid { color: var(--gb); }
.td-more li a.gw-lab { color: var(--gt); text-decoration-color: var(--gi); text-underline-offset: 4px; }
.td-later { border-color: transparent; color: var(--gm); padding: 0 12px; }
.td-item h2:focus { outline: none; }
.td-none { padding: 40px 20px; display: grid; gap: 8px; } .td-none h2 { margin: 0; font-size: 28px; letter-spacing: -.025em; line-height: 1.15; } .td-none p { color: var(--gm); font-size: 17px; }
.td-more { margin-top: 28px; } .gw.gw .td-more details[open] > summary { margin-bottom: 0; } .td-more > details + details { border-top: 1px solid var(--gl); } .td-more summary { padding: 6px 20px; min-height: 56px !important; } .td-more .gw-row { padding: 14px 20px; }
.td-more .gw-sub { display: block; margin-top: 2px; } .td-more h3 { padding: 18px 20px 6px; color: var(--gm); font-size: 14px; }
.td-more .gw-b { min-height: 44px; font-size: 15px; } .td-bad { color: var(--gw); } .td-list { list-style: none; margin: 0; padding: 0; } .td-look { padding: 14px 20px 20px; border-top: 1px solid var(--gl); display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.gw p.td-open { margin: 0 0 18px; color: var(--gm); font-size: 17px; line-height: 1.45; }
.ib-wrap.on-today .ib-status:not(.bad) { display: none; }
@media (min-width: 900px) { .td-now { grid-template-columns: repeat(2, minmax(0, 1fr)); } .td-now > li:first-child, .td-now > li:nth-child(2):last-child { grid-column: 1 / -1; } .td-item { padding: 24px; align-content: start; } }
@media (max-width: 560px) { .td-stack .gw-row { grid-template-columns: minmax(0, 1fr); gap: 12px; } .td-stack .gw-b { justify-self: start; } }
.td-sub { border-top: 1px solid var(--gl); } .td-more .td-sub summary { font-weight: 600; } .td-more .td-sub .gw-row { padding-left: 32px; }
@media (max-width: 420px) { .td-item .gw-acts .gw-b { flex: 1 1 auto; } }
`;

/** In the page's head, beside its title: on every part but Growth, which is in English. */
export const LANG_HTML = `<div class="td-lang" role="group" aria-label="Language"><button type="button" id="td-en" lang="en" aria-label="English">EN</button><button type="button" id="td-nl" lang="nl" aria-label="Nederlands">NL</button></div>`;

export const TODAY_HTML = `<section class="gw" id="td" aria-labelledby="ib-title" hidden>
  <p class="td-open" id="td-open"></p>
  <ol class="td-now" id="td-now"></ol>
  <div class="gw-card td-more" id="td-more"></div>
  <p class="gw-toast" id="td-toast" role="status" aria-live="polite"></p>
</section>`;

const T = {
  today: ["Today", "Vandaag"], companies: ["Companies", "Bedrijven"], requests: ["Requests", "Aanvragen"], growth: ["Growth", "Groei"],
  later: ["Not now", "Niet nu"], none: ["Nothing needs you now.", "Je hoeft nu niets te doen."], noneWhy: ["Everything that was checked is in order.", "Alles wat is nagekeken is in orde."], nonePart: ["Some things could not be checked. They are named below.", "Een paar dingen konden niet worden nagekeken. Ze staan hieronder."], noneOff: ["What you put off is below.", "Wat je hebt uitgesteld staat hieronder."],
  wait: ["What comes after", "Wat daarna komt"], off: ["Put off", "Uitgesteld"], back: ["Bring back", "Haal terug"], until: ["Back on", "Terug op"],
  seen: ["What Watch sees", "Wat Watch ziet"], look: ["Look again", "Kijk opnieuw"], looking: ["Looking…", "Even kijken…"], looked: ["Last look:", "Laatst gekeken:"], never: ["Not looked yet.", "Nog niet gekeken."],
  lock: ["Lock", "Vergrendel"], signOut: ["Sign out", "Log uit"], door: ["You are signed in as {who}, but the inbox is not open for you yet. Put that address on PILOT_OWNER_EMAILS and check that PILOT_INBOX_KEY is set, or paste the inbox key here.", "Je bent ingelogd als {who}, maar de inbox staat nog niet voor je open. Zet dat adres in PILOT_OWNER_EMAILS en kijk of PILOT_INBOX_KEY is ingesteld, of plak hier de inbox-sleutel."], costs: ["What it costs", "Wat het kost"], morning: ["Morning message", "Ochtendbericht"], morningOn: ["On. One message between 7 and 11, with numbers only.", "Aan. Eén bericht tussen 7 en 11, met alleen aantallen."], morningOff: ["Off.", "Uit."], morningNone: ["No channel is set to send it to. Set PILOT_NTFY_URL.", "Er is geen kanaal ingesteld. Zet PILOT_NTFY_URL."], turnOn: ["Turn on", "Zet aan"], turnOff: ["Turn off", "Zet uit"],
  setup: ["How this desk is set up", "Hoe dit bureau is ingesteld"], copyCmd: ["Copy the command", "Kopieer de opdracht"],
  dates: ["All dates", "Alle datums"], read: ["pages to read again", "pagina's om opnieuw te lezen"], when: ["when something else happens", "als er iets anders gebeurt"], noDate: ["Without a date", "Zonder datum"], page: ["Opens the page it stands on", "Opent de pagina waar het staat"], copied: ["Copied.", "Gekopieerd."], notCopied: ["Not copied: hold the text to copy it.", "Niet gekopieerd: houd de tekst ingedrukt om te kopiëren."], offline: ["No connection.", "Geen verbinding."],
  good: ["In order", "In orde"], bad: ["Wrong", "Niet in orde"], soon: ["Soon", "Binnenkort"], unknown: ["Unknown", "Onbekend"], stateOff: ["Off", "Uit"],
} as const;

/** Uses the page's own $, el, api, gwB, gwRow. */
export const TODAY_JS = `
  var COMPANY = ${JSON.stringify(COMPANY_PATH)}, LANG = "purser.inbox.lang", REPO = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/";
  var TW = ${JSON.stringify(T)}, tdState = null, tdDrawn = "", tdOpen = {}, tdHas = true;
  var tdLang = /^nl/i.test(navigator.language || "") ? "nl" : "en"; try { tdLang = localStorage.getItem(LANG) || tdLang; } catch (e) {} if (tdLang !== "nl") tdLang = "en";
  var tw = function (k) { return TW[k][tdLang === "nl" ? 1 : 0]; }, tv = function (w) { return String((w && w[tdLang]) || ""); };
  var tdSay = function (t) { $("td-toast").textContent = t; clearTimeout(tdSay.t); tdSay.t = setTimeout(function () { $("td-toast").textContent = ""; }, 5000); };
  var tdDate = function (iso, hour) { var d = new Date(iso.length === 10 ? iso + "T12:00:00Z" : iso), o = hour ? { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "long", year: "numeric" }; o.timeZone = "Europe/Amsterdam"; return isNaN(d) ? "" : d.toLocaleString(tdLang === "nl" ? "nl-NL" : "en-GB", o); };
  var tdB = function (text, solid) { return gwB(text, function () {}, solid); };
  var tdShow = function (d) { tdOpen[d] = true; tdDraw(); var x = $("td-d-" + d); if (x) { x.querySelector("summary").focus(); x.scrollIntoView({ block: "start" }); } };
  /** An item's button. A link opens only the site's own pages or https; anything else is shown as nothing. */
  var tdAct = function (a, main) {
    var b;
    if (a.do === "open") { if (!/^(https:\\/\\/|\\/(?!\\/))/.test(a.url)) return null; b = el("a", "gw-b" + (main ? " solid" : ""), tv(a.label)); b.href = a.url; b.target = "_blank"; b.rel = "noopener noreferrer"; return b; }
    b = tdB(tv(a.label), main);
    if (a.do === "done" || a.do === "seen") { b.addEventListener("click", function () { tdDo(a.do === "seen" ? { action: "seen", ids: a.ids } : { action: "done", id: a.id }); }); return b; }
    if (a.do === "copy") b.addEventListener("click", function () { navigator.clipboard.writeText(a.text).then(function () { tdSay(tw("copied")); }, function () { tdSay(tw("notCopied")); }); });
    else b.addEventListener("click", function () { if (a.to === "watch") tdDo({ action: "look" }, function () { tdShow("watch"); }); else if (a.to === "deadlines") tdShow("dates"); else if (a.to === "costs") tdShow("costs"); else if (a.to === "record") coShow(a.id); else deskShow(a.to === "growth" ? "growth" : "req"); });
    return b;
  };
  var tdItem = function (i, first) {
    var li = el("li", "gw-card td-item"), h = el("h2", "", tv(i.title)), acts = el("div", "gw-acts"), main = tdAct(i.act, first), also = i.also ? tdAct(i.also, false) : null, not = tdB(tw("later"), false);
    h.tabIndex = -1; not.classList.add("td-later"); not.setAttribute("aria-label", tw("later") + ": " + tv(i.title));
    not.addEventListener("click", function () { tdDo({ action: "later", id: i.id }, function (s) { var p = s.later.filter(function (l) { return l.item.id === i.id; })[0]; if (p) tdSay(tw("until") + " " + tdDate(p.until, true) + "."); var n = document.querySelector("#td-now h2"); if (n) n.focus(); }); });
    if (main) acts.append(main); if (also) acts.append(also); acts.append(not);
    li.append(h, el("p", "td-why", tv(i.why)), acts); return li;
  };
  var tdRow = function (title, sub, end) { var li = el("li", "gw-row"), l = el("div"); l.append(el("span", "gw-lab", title)); if (sub) l.append(el("span", "gw-sub", sub)); li.append(l); if (end) li.append(end); return li; };
  var tdPart = function (id, title, fill) { var d = el("details"); d.id = "td-d-" + id; d.open = !!tdOpen[id]; d.append(el("summary", "", title)); d.addEventListener("toggle", function () { tdOpen[id] = d.open; }); fill(d); $("td-more").append(d); };
  var tdLangs = function () { ["en", "nl"].forEach(function (l) { $("td-" + l).setAttribute("aria-pressed", String(tdLang === l)); }); };
  tdLangs();
  var tdDraw = function () {
    var s = tdState, now = $("td-now"), more = $("td-more"); if (!s) return;
    $("td").lang = tdLang; deskCount("today", s.today.length);
    now.textContent = ""; more.textContent = "";
    $("td-open").textContent = tv(s.opening); $("td-open").hidden = !s.opening;
    s.today.forEach(function (i, n) { now.append(tdItem(i, n === 0)); });
    var unknown = s.watch.checks.some(function (c) { return c.state === "unknown"; });
    if (!s.today.length) { var li = el("li", "gw-card td-none"), h = el("h2", "", tw("none")); h.tabIndex = -1; li.append(h, el("p", "", tw(s.later.length ? "noneOff" : unknown ? "nonePart" : "noneWhy"))); now.append(li); }
    if (s.waiting.length) tdPart("wait", tw("wait"), function (d) { var ul = el("ul", "td-list td-stack"); s.waiting.forEach(function (i) { var a = tdAct(i.act, false); if (a) a.setAttribute("aria-label", tv(i.act.label) + ": " + tv(i.title)); ul.append(tdRow(tv(i.title), tv(i.why), a)); }); d.append(ul); });
    if (s.later.length) tdPart("off", tw("off"), function (d) { var ul = el("ul", "td-list td-stack"); s.later.forEach(function (l) { var b = tdB(tw("back"), false); b.setAttribute("aria-label", tw("back") + ": " + tv(l.item.title)); b.addEventListener("click", function () { tdDo({ action: "back", id: l.item.id }); }); ul.append(tdRow(tv(l.item.title), tw("until") + " " + tdDate(l.until, true), b)); }); d.append(ul); });
    spPart(s);
    tdPart("watch", tw("seen"), function (d) {
      var ul = el("ul", "td-list"), rank = { bad: 0, soon: 1, unknown: 2, good: 3, off: 4 };
      s.watch.checks.slice().sort(function (a, b) { return rank[a.state] - rank[b.state]; }).forEach(function (c) { ul.append(tdRow(tv(c.name), tv(c.says), el("span", "gw-val" + (c.state === "bad" ? " td-bad" : ""), tw(c.state === "off" ? "stateOff" : c.state)))); });
      var look = el("div", "td-look"), b = tdB(tw("look"), false); b.addEventListener("click", function () { b.disabled = true; b.textContent = tw("looking"); tdDo({ action: "look" }, function () { var x = $("td-d-watch"); if (x) x.querySelector("summary").focus(); }); });
      look.append(b, el("span", "gw-sub", s.watch.at ? tw("looked") + " " + tdDate(s.watch.at, true) : tw("never"))); d.append(ul, look);
    });
    tdPart("dates", tw("dates"), function (d) {
      // A day with more than three pages is one line that opens: a list to look things up in, not to scroll through.
      var last = null, ul = null, head = function (x) { return x.due ? tdDate(x.due, x.due.length > 10) : tw("noDate"); };
      s.deadlines.forEach(function (x) {
        var h = head(x);
        if (h !== last) {
          var many = s.deadlines.filter(function (y) { return head(y) === h; }).length > 3, box = d; last = h; ul = el("ul", "td-list");
          if (many) { box = el("details", "td-sub"); box.append(el("summary", "", h + ": " + tw(x.due ? "read" : "when"))); d.append(box); } else d.append(el("h3", "", h));
          box.append(ul);
        }
        var a = el("a", "gw-lab", tv(x.title)), li = el("li", "gw-row"), l = el("div"); a.href = REPO + x.source; a.target = "_blank"; a.rel = "noopener noreferrer"; a.title = tw("page"); l.append(a); if (!x.due) l.append(el("span", "gw-sub", x.when)); li.append(l); ul.append(li);
      });
    });
    tdPart("costs", tw("costs"), function (d) { var ul = el("ul", "td-list"); s.costs.forEach(function (c) { ul.append(tdRow(tv(c.name), tv(c.says), el("span", "gw-val", c.amount ? tv(c.amount) : tw("unknown")))); }); d.append(ul); });
    tdPart("morning", tw("morning"), function (d) {
      var on = s.morning.on, b = tdB(tw(on ? "turnOff" : "turnOn"), false), box = el("div", "td-look"); b.addEventListener("click", function () { tdDo({ action: "morning", on: !on }, function () { var x = $("td-d-morning"); if (x) x.querySelector("button").focus(); }); });
      box.append(el("span", "gw-sub", tw(!s.morning.channel ? "morningNone" : on ? "morningOn" : "morningOff"))); if (s.morning.channel) box.append(b); d.append(box);
    });
    if (s.setup && s.setup.length) tdPart("setup", tw("setup"), function (d) {
      var ul = el("ul", "td-list td-stack"); s.setup.forEach(function (r) {
        var b = null; if (r.command) { b = tdB(tw("copyCmd"), false); b.setAttribute("aria-label", tw("copyCmd") + ": " + tv(r.name)); b.addEventListener("click", function () { navigator.clipboard.writeText(r.command).then(function () { tdSay(tw("copied")); }, function () { tdSay(tw("notCopied")); }); }); }
        var li = tdRow(tv(r.name), tv(r.says), b); if (!r.ok) li.querySelector(".gw-sub").classList.add("td-bad"); ul.append(li);
      }); d.append(ul);
    });
    deskWords();
  };
  var tdTake = function (j) { tdState = j; var seen = JSON.stringify([j.today, j.waiting, j.later, j.watch, j.deadlines, j.ideas, j.costs, j.morning, j.setup, tdLang]); if (seen !== tdDrawn) { tdDrawn = seen; tdDraw(); } };
  var tdDo = function (body, then, say) {
    api(COMPANY, { method: "POST", body: body }).then(function (x) {
      if (x.res.status === 401) { load(false); return; }
      var s = x.res.ok ? x.j : x.j && x.j.state; if (s) { tdDrawn = ""; tdTake(s); if (then && x.res.ok) then(s); }
      if (!x.res.ok && !s) { (say || tdSay)((x.j && x.j.error) || String(x.res.status)); if (!say) tdDraw(); }
    }, function () { tdSay(tw("offline")); tdDraw(); });
  };
  var tdLoad = function () {
    api(COMPANY).then(function (x) {
      // An older Worker or the local relay has no company desk: the requests are the start page, as before.
      if (x.res.status === 404) { tdHas = false; $("ib-d-today").hidden = $("ib-d-co").hidden = true; if (desk === "today" || desk === "co") deskShow("req"); return; }
      if (x.res.status === 401) { load(false); return; }
      if (x.res.ok) tdTake(x.j); else tdSay((x.j && x.j.error) || String(x.res.status));
    }, function () { tdSay(tw("offline")); });
  };
  /** Locked: nothing of the desk stays on the page. */
  var tdClear = function () { deskCount("today", 0); deskCount("req", 0); tdState = null; tdDrawn = ""; tdOpen = {}; ["td-open", "td-now", "td-more", "td-toast"].forEach(function (i) { $(i).textContent = ""; }); };
  ["en", "nl"].forEach(function (l) { $("td-" + l).addEventListener("click", function () { tdLang = l; try { localStorage.setItem(LANG, l); } catch (e) {} tdDrawn = ""; tdLangs(); tdDraw(); reqWords(); ways(); if (desk === "co") coDraw(); }); });

  // ── Which part of the desk is open ──
  var desk = "", deskWords = function () {
    $("ib-title").textContent = app.hidden ? rw("title") : desk === "today" ? tw("today") : desk === "co" ? (coRec ? coRec.name : tw("companies")) : desk === "growth" ? "Growth" : tw("requests"); $("ib-title").lang = desk === "growth" && !app.hidden ? "en" : tdLang;
    [["today", "today"], ["co", "companies"], ["req", "requests"], ["growth", "growth"]].forEach(function (b) { $("ib-d-" + b[0]).querySelector(".ib-w").textContent = tw(b[1]); }); $("ib-desk").lang = tdLang;
  };
  /** How many wait there, beside a part of the menu; none shows nothing. */
  var deskCount = function (part, n) { var c = $("ib-c-" + part); c.textContent = n || ""; c.hidden = !n; };
  /** With one set, a company is being opened, so the list need not load. */
  var deskShow = function (part, one) {
    if ((part === "today" || part === "co") && !tdHas) part = "req";
    desk = part; if (part !== "co" || !one) coRec = null; $("td").hidden = part !== "today"; $("co").hidden = part !== "co"; $("ib-req").hidden = part !== "req"; $("gw").hidden = part !== "growth";
    ["today", "co", "req", "growth"].forEach(function (b) { $("ib-d-" + b).setAttribute("aria-pressed", String(b === part)); });
    var w = document.querySelector(".ib-wrap"); w.classList.toggle("on-today", part === "today"); w.classList.toggle("on-req", part === "req"); w.classList.toggle("on-co", part === "co"); deskWords();
    try { history.replaceState(null, "", part === "growth" ? "#growth" : part === "req" ? "#requests" : part === "co" ? "#companies" : location.pathname); } catch (e) {}
    if (part === "growth") gwLoad(); if (part === "co" && !one) { coDraw(); coLoad(); } if (part === "today") { tdDraw(); tdLoad(); }
  };
  /** Locked: no part is open, and the page says what it is. */
  var deskClose = function () { tdClear(); desk = "req"; var w = document.querySelector(".ib-wrap"); w.classList.remove("on-today", "on-co"); w.classList.add("on-req"); deskWords(); };
  ["today", "co", "req", "growth"].forEach(function (b) { $("ib-d-" + b).addEventListener("click", function () { deskShow(b); }); });
`;
