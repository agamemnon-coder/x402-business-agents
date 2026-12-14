// /inbox: the owner's own inbox for pilot requests (14 Dec 2026, the owner: "build our own platform to receive these
// requests on the website"). The requests stay where /business stores them (worker/src/pilotDesk.ts, kit11's "pilot"
// Durable Object); this page reads them with the owner's inbox key (the Worker secret PILOT_INBOX_KEY), sent as
// Authorization: Bearer to GET /api/pilot-requests on this same origin. The key is typed into a password field and kept
// in this tab only (sessionStorage), never in a URL, a cookie or the page. Each request: the name, the work e-mail with a
// reply link, the reference and when it came. Built with the DOM (Trusted Types: no markup strings). Not indexed.
import { esc, icon, page } from "../redesign/ui.js";

export const INBOX_PATH = "/inbox";

const CSS = `main { padding: 22px 0 28px; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.ib-wrap { max-width: 860px; }
.ib-head h1 { margin: 0 0 6px; } .ib-head p { margin: 0 0 18px; color: var(--muted); }
.ib-key { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; padding: 16px; margin-bottom: 18px; }
.ib-key input { flex: 1 1 260px; min-width: 0; min-height: 44px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font: 15px ui-monospace, SFMono-Regular, Menlo, monospace; }
.ib-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; margin: 0 0 10px; }
.ib-bar[hidden] { display: none; }
.ib-count { font-weight: 650; }
.ib-status { color: var(--muted); min-height: 1.4em; margin: 0 0 10px; }
.ib-status.bad { color: var(--bad, #f87171); }
.ib-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.ib-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 14px; align-items: center; padding: 14px 16px; }
.ib-item b { font-size: 16px; } .ib-mail { overflow-wrap: anywhere; } .ib-meta { grid-column: 1 / -1; color: var(--muted); font-size: 13px; }
.ib-acts { display: flex; gap: 8px; grid-row: 1 / span 2; grid-column: 2; }
.ib-empty { padding: 22px; text-align: center; color: var(--muted); }
@media (max-width: 560px) { .ib-item { grid-template-columns: minmax(0, 1fr); } .ib-acts { grid-row: auto; grid-column: 1; } }`;

const JS = `
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var KEY = "purser.inbox.key";
  var keyIn = $("ib-key"), status = $("ib-status"), list = $("ib-list"), count = $("ib-count"), bar = $("ib-bar");
  var say = function (t, bad) { status.textContent = t; status.className = "ib-status" + (bad ? " bad" : ""); };
  var el = function (tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  var when = function (iso) { var d = new Date(iso); return isNaN(d) ? iso : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }); };
  var draw = function (rows) {
    list.textContent = "";
    bar.hidden = false;
    count.textContent = rows.length + (rows.length === 1 ? " request" : " requests");
    if (!rows.length) { list.append(el("li", "card ib-empty", "No pilot requests yet.")); return; }
    rows.forEach(function (r) {
      var li = el("li", "card ib-item");
      var who = el("div", ""); who.append(el("b", "", String(r.name || "")), document.createElement("br"));
      var mail = el("span", "ib-mail", String(r.email || "")); who.append(mail);
      var acts = el("div", "ib-acts");
      var reply = el("a", "btn primary", "Reply");
      reply.href = "mailto:" + encodeURIComponent(String(r.email || "")) + "?subject=" + encodeURIComponent("Your Purser pilot request (" + String(r.reference || "") + ")");
      var copy = el("button", "btn", "Copy e-mail"); copy.type = "button";
      copy.addEventListener("click", function () { navigator.clipboard.writeText(String(r.email || "")).then(function () { copy.textContent = "Copied"; setTimeout(function () { copy.textContent = "Copy e-mail"; }, 1500); }, function () {}); });
      acts.append(reply, copy);
      var meta = el("div", "ib-meta", "Reference " + String(r.reference || "") + " · received " + when(String(r.received_at || "")) + (r.company ? " · " + String(r.company) : ""));
      li.append(who, acts, meta);
      if (r.message) li.append(el("div", "ib-meta", String(r.message)));
      list.append(li);
    });
  };
  var open = function () {
    var k = keyIn.value.trim();
    if (!k) { say("Paste your inbox key first.", true); return; }
    say("Opening…");
    fetch("/api/pilot-requests", { headers: { authorization: "Bearer " + k }, cache: "no-store" }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) { return { res: res, j: j }; });
    }).then(function (x) {
      if (x.res.status === 401) { say("That key does not open the inbox.", true); try { sessionStorage.removeItem(KEY); } catch (e) {} return; }
      if (!x.res.ok) { say((x.j && x.j.error) || ("The inbox did not answer (" + x.res.status + ")."), true); return; }
      try { sessionStorage.setItem(KEY, k); } catch (e) {}
      say("Kept " + (x.j.kept_days || 365) + " days. The key stays in this tab only.");
      draw(Array.isArray(x.j.requests) ? x.j.requests : []);
    }, function () { say("No connection. Try again.", true); });
  };
  $("ib-open").addEventListener("click", open);
  keyIn.addEventListener("keydown", function (e) { if (e.key === "Enter") open(); });
  $("ib-refresh").addEventListener("click", open);
  $("ib-lock").addEventListener("click", function () { try { sessionStorage.removeItem(KEY); } catch (e) {} keyIn.value = ""; list.textContent = ""; bar.hidden = true; say("Locked."); keyIn.focus(); });
  try { var saved = sessionStorage.getItem(KEY); if (saved) { keyIn.value = saved; open(); } } catch (e) {}
})();
`;

export function inboxPage(): string {
  const body = `<main><div class="wrap ib-wrap">
<section class="ib-head">
  <h1 class="h-sec">Pilot inbox</h1>
  <p>Every pilot request from <a href="/business">/business</a>, newest first. Only for Purser's owner.</p>
</section>
<section class="card ib-key" aria-label="Open the inbox">
  <label class="sr" for="ib-key">Inbox key</label>
  <input type="password" id="ib-key" placeholder="Your inbox key" autocomplete="current-password" spellcheck="false" autocapitalize="none">
  <button class="btn primary" type="button" id="ib-open">${icon("lock", 18)}Open</button>
</section>
<p class="ib-status" id="ib-status" role="status" aria-live="polite"></p>
<div class="ib-bar" id="ib-bar" hidden><span class="ib-count" id="ib-count"></span><span><button class="btn" type="button" id="ib-refresh">${icon("arrow-right", 16)}Refresh</button> <button class="btn" type="button" id="ib-lock">${icon("lock", 16)}Lock</button></span></div>
<ul class="ib-list" id="ib-list" aria-label="Pilot requests"></ul>
</div></main>`;
  const html = page({
    title: "Pilot inbox", description: "Purser's owner inbox for pilot requests. Private: opens with the owner's key.",
    tab: null, css: CSS, body, js: JS, stage: false,
    source: "Source: src/ops/inboxPage.ts (the requests: worker/src/pilotDesk.ts).",
    real: [esc("Real: the pilot requests sent on /business, read with the owner's key.")],
  });
  return html.replace("<head>", '<head><meta name="robots" content="noindex, nofollow">').replace(/(href|src)="(?!https?:|#|\/|data:|mailto:)/g, '$1="/').replace(/url\(assets\//g, "url(/assets/");
}
