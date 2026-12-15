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
//   - leave the tab open: it looks again every minute while visible, shows the count of new ones in the tab's title and,
//     if the owner turned them on, a desktop notification. Only the time of the last look and the alerts switch are kept
//     (localStorage), never a request or the key.
import { esc, icon, page } from "../redesign/ui.js";
import { PILOT_INVOICE_PATH, PILOT_REPLY_BODY, PILOT_REPLY_PLACE, PILOT_REPLY_SUBJECT } from "../business/pilotRequest.js";

export const INBOX_PATH = "/inbox";

const CSS = `main { padding: 22px 0 28px; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.ib-wrap { max-width: 920px; }
.ib-head h1 { margin: 0 0 6px; } .ib-head p { margin: 0 0 18px; color: var(--muted); }
.ib-key { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; padding: 16px; margin-bottom: 18px; }
.ib-key[hidden], .ib-app[hidden], .ib-tests[hidden] { display: none; }
.ib-key input, .ib-search { flex: 1 1 260px; min-width: 0; min-height: 44px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font: inherit; }
.ib-key input { font: 15px ui-monospace, SFMono-Regular, Menlo, monospace; }
.ib-status { color: var(--muted); min-height: 1.4em; margin: 0 0 10px; }
.ib-status.bad { color: var(--bad, #f87171); }
.ib-ai { grid-column: 1 / -1; font-size: 13px; color: var(--muted); } .ib-ai.ai-spam { color: var(--bad, #f87171); } .ib-ai.ai-company, .ib-ai.ai-partner { color: var(--ok, #34d399); }
.ib-funnel { margin: -4px 0 14px; color: var(--muted); font-size: 13.5px; } .ib-funnel:empty { display: none; }
.ib-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 0 0 14px; }
.ib-stat { padding: 12px 14px; } .ib-stat b { display: block; font-size: 24px; font-variant-numeric: tabular-nums; } .ib-stat span { color: var(--muted); font-size: 13px; }
.ib-chan { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 12px 14px; margin: 0 0 14px; }
.ib-chan .ib-where { flex: 1 1 240px; }
.ib-pill { display: inline-block; padding: 2px 9px; border-radius: 999px; border: 1px solid var(--border); font-size: 12.5px; margin: 0 4px 0 0; }
.ib-pill.on { border-color: color-mix(in srgb, var(--good, #22c55e) 55%, transparent); }
.ib-pill.off { color: var(--bad, #f87171); }
.ib-tests { list-style: none; margin: 6px 0 0; padding: 0; width: 100%; font-size: 13.5px; }
.ib-tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 0 0 12px; }
.ib-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
.ib-tab[aria-pressed="true"] { background: var(--text); color: var(--bg); border-color: var(--text); }
.ib-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.ib-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 14px; align-items: center; padding: 14px 16px; }
.ib-item.is-new { box-shadow: inset 3px 0 0 var(--accent, #60a5fa); }
.ib-item b { font-size: 16px; } .ib-mail { overflow-wrap: anywhere; } .ib-meta { grid-column: 1 / -1; color: var(--muted); font-size: 13px; } .ib-meta a { color: var(--accent); } .ib-note { grid-column: 1 / -1; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14px; line-height: 1.5; padding: 10px 12px; border-radius: 10px; background: color-mix(in srgb, var(--text) 5%, transparent); border-left: 3px solid var(--accent); }
.ib-acts { display: flex; flex-wrap: wrap; gap: 8px; grid-row: 1 / span 2; grid-column: 2; justify-content: flex-end; }
.ib-st { font-size: 12px; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--border); margin-left: 6px; vertical-align: 2px; text-transform: capitalize; }
.ib-st.st-new { border-color: var(--accent, #60a5fa); } .ib-st.st-done { opacity: .7; } .ib-st.st-spam { color: var(--bad, #f87171); }
.ib-empty { padding: 22px; text-align: center; color: var(--muted); }
@media (max-width: 640px) { .ib-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } .ib-item { grid-template-columns: minmax(0, 1fr); } .ib-acts { grid-row: auto; grid-column: 1; justify-content: flex-start; } }`;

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
  var say = function (t, bad) { status.textContent = t; status.className = "ib-status" + (bad ? " bad" : ""); };
  var el = function (tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  var btn = function (text, cls) { var b = el("button", "btn" + (cls ? " " + cls : ""), text); b.type = "button"; return b; };
  var when = function (iso) { var d = new Date(iso); return isNaN(d) ? iso : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }); };
  var ago = function (iso) {
    var s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (!isFinite(s)) return "";
    if (s < 90) return "just now";
    if (s < 5400) return Math.round(s / 60) + " min ago";
    if (s < 129600) return Math.round(s / 3600) + " h ago";
    return Math.round(s / 86400) + " days ago";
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
      if (!x.res.ok) { r.status = before; draw(); say((x.j && x.j.error) || "Not saved (" + x.res.status + ").", true); return; }
      say(r.reference + " is " + st + ".");
    }, function () { r.status = before; draw(); say("Not saved: no connection.", true); });
  };
  // The form's counter (15 Dec 2026): the last 7 days, opened, started and sent, and how many who opened it sent it.
  var funnel = function (days) {
    var t = { open: 0, start: 0, sent: 0 };
    days.slice(0, 7).forEach(function (d) { t.open += Number(d.open) || 0; t.start += Number(d.start) || 0; t.sent += Number(d.sent) || 0; });
    var rate = t.open ? Math.round((t.sent / t.open) * 100) + "% of those who opened it sent it" : "no opens yet";
    $("ib-funnel").textContent = "Pilot form, last 7 days: " + t.open + " opened · " + t.start + " started · " + t.sent + " sent · " + rate + ".";
  };
  var stats = function () {
    var c = { new: 0, replied: 0, done: 0, spam: 0 }, week = 0, now = Date.now();
    rows.forEach(function (r) { c[r.status] = (c[r.status] || 0) + 1; if (now - new Date(r.received_at).getTime() < 7 * 86400000) week++; });
    $("ib-n-new").textContent = c.new; $("ib-n-replied").textContent = c.replied; $("ib-n-done").textContent = c.done; $("ib-n-week").textContent = week;
    $("ib-t-inbox").textContent = "Inbox (" + (c.new + c.replied) + ")"; $("ib-t-done").textContent = "Done (" + c.done + ")";
    $("ib-t-spam").textContent = "Spam (" + c.spam + ")"; $("ib-t-all").textContent = "All (" + (rows.length - c.spam) + ")";
    document.title = (c.new ? "(" + c.new + ") " : "") + baseTitle;
  };
  var draw = function () {
    stats();
    list.textContent = "";
    var rs = shown();
    if (!rs.length) { list.append(el("li", "card ib-empty", rows.length ? "Nothing here." : "No pilot requests yet. They appear here the moment someone sends one on /business.")); return; }
    rs.forEach(function (r) {
      var li = el("li", "card ib-item" + (r.status === "new" && new Date(r.received_at).getTime() > seenAt ? " is-new" : ""));
      var who = el("div", "");
      who.append(el("b", "", String(r.name || "")), el("span", "ib-st st-" + r.status, r.status), document.createElement("br"));
      who.append(el("span", "ib-mail", String(r.email || "")));
      var acts = el("div", "ib-acts");
      // The reply kit (15 Dec 2026): the same words as src/business/pilotRequest.ts pilotReply, filled in as text.
      var first = String(r.name || "").trim().split(/\\s+/)[0] || "";
      var place = r.residence ? REPLY_PLACE.split("{residence}").join(String(r.residence)) : "";
      var fill = function (t) { return t.split("{first}").join(first).split("{ref}").join(String(r.reference || "")).split("{place}").join(place); };
      var reply = el("a", "btn primary", "Reply");
      reply.href = "mailto:" + encodeURIComponent(String(r.email || "")) + "?subject=" + encodeURIComponent(fill(REPLY_SUBJECT)) + "&body=" + encodeURIComponent(fill(REPLY_BODY));
      reply.addEventListener("click", function () { if (r.status === "new") setStatus(r, "replied"); });
      var copyReply = btn("Copy reply");
      copyReply.addEventListener("click", function () { navigator.clipboard.writeText(fill(REPLY_BODY)).then(function () { copyReply.textContent = "Copied"; if (r.status === "new") setStatus(r, "replied"); setTimeout(function () { copyReply.textContent = "Copy reply"; }, 1500); }, function () {}); });
      var copy = btn("Copy e-mail");
      copy.addEventListener("click", function () { navigator.clipboard.writeText(String(r.email || "")).then(function () { copy.textContent = "Copied"; setTimeout(function () { copy.textContent = "Copy e-mail"; }, 1500); }, function () {}); });
      acts.append(reply, copyReply, copy);
      if (r.status === "done" || r.status === "spam") { var re = btn("Reopen"); re.addEventListener("click", function () { setStatus(r, "new"); }); acts.append(re); }
      else {
        var done = btn("Done"); done.addEventListener("click", function () { setStatus(r, "done"); });
        var spam = btn("Spam"); spam.addEventListener("click", function () { setStatus(r, "spam"); });
        acts.append(done, spam);
      }
      var meta = el("div", "ib-meta", "Reference " + String(r.reference || "") + " · received " + ago(String(r.received_at || "")) + " (" + when(String(r.received_at || "")) + ")" + (r.company ? " · " + String(r.company) : ""));
      li.append(who, acts, meta);
      // The optional fields (15 Dec 2026): as text only; the phone also as a tel: link of its digits and + alone.
      if (r.phone || r.residence) {
        var more = el("div", "ib-meta", r.residence ? "Based in " + String(r.residence) + (r.phone ? " · " : "") : "");
        if (r.phone) { var tel = el("a", "", String(r.phone)); tel.href = "tel:" + String(r.phone).replace(/[^0-9+]/g, ""); more.append(tel); }
        li.append(more);
      }
      if (r.comments) li.append(el("div", "ib-note", String(r.comments)));
      // The sample invoice (15 Dec 2026): downloaded with the inbox key, saved as a file, never shown in this page.
      if (r.invoice && r.invoice.name) {
        var dl = btn("Sample invoice: " + String(r.invoice.name) + " (" + Math.max(1, Math.round(Number(r.invoice.size) / 1024)) + " KB)");
        dl.addEventListener("click", function () {
          fetch(INVOICE_PATH + "?ref=" + encodeURIComponent(String(r.reference)), { headers: key ? { authorization: "Bearer " + key } : {} }).then(function (res) {
            if (!res.ok) throw new Error(String(res.status));
            return res.blob();
          }).then(function (b) { var a = el("a"); a.href = URL.createObjectURL(b); a.download = String(r.invoice.name); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000); }, function () { say("The invoice could not be downloaded.", true); });
        });
        var fileRow = el("div", "ib-meta"); fileRow.append(dl); li.append(fileRow);
      }
      // The AI's first read (15 Dec 2026, worker/src/pilotAi.ts): a guess, said as one, as text.
      if (r.ai && r.ai.kind) li.append(el("div", "ib-ai ai-" + String(r.ai.kind).replace(/[^a-z]/g, ""), "AI read (a guess): " + String(r.ai.kind) + (r.ai.personal_mail ? " · personal web mail" : "") + " · " + String(r.ai.summary || "")));
      if (r.message) li.append(el("div", "ib-meta", String(r.message)));
      list.append(li);
    });
  };
  var channels = function (j) {
    where.textContent = "";
    var ch = Array.isArray(j.channels) ? j.channels : [], probs = Array.isArray(j.channel_problems) ? j.channel_problems : [];
    if (!ch.length) where.append(el("span", "ib-pill off", "No alert channel set"), document.createTextNode(" New requests show only here."));
    else { where.append(document.createTextNode("New requests are announced on ")); ch.forEach(function (c) { where.append(el("span", "ib-pill on", NAMES[c] || String(c))); }); }
    probs.forEach(function (p) { where.append(el("span", "ib-pill off", String(p))); });
  };
  var notify = function (fresh) {
    if (!fresh.length) return;
    var on = false; try { on = localStorage.getItem(ALERTS) === "on"; } catch (e) {}
    if (!on || !("Notification" in window) || Notification.permission !== "granted") return;
    try { new Notification(fresh.length === 1 ? "New pilot request" : fresh.length + " new pilot requests", { body: fresh.map(function (r) { return String(r.name) + " · " + String(r.reference); }).join("\\n"), tag: "purser-inbox" }); } catch (e) {}
  };
  var lock = function (why, bad) {
    key = ""; session = false; rows = []; known = null; if (timer) clearInterval(timer); timer = null;
    try { sessionStorage.removeItem(KEY); } catch (e) {}
    keyIn.value = ""; list.textContent = ""; app.hidden = true; keyBox.hidden = false; document.title = baseTitle;
    say(why || "Locked.", bad); keyIn.focus();
  };
  var load = function (quiet) {
    if (!key && !session) return;
    if (!quiet) say("Opening…");
    api("/api/pilot-requests").then(function (x) {
      // No session (or it ran out) and no key yet: ask for the key, without calling it wrong.
      if (x.res.status === 401 && !key) { session = false; if (timer) clearInterval(timer); timer = null; keyBox.hidden = false; app.hidden = true; say(""); keyIn.focus(); return; }
      if (x.res.status === 401) { lock("That key does not open the inbox.", true); return; }
      if (!x.res.ok) { say((x.j && x.j.error) || ("The inbox did not answer (" + x.res.status + ")."), true); return; }
      if (key) { try { sessionStorage.setItem(KEY, key); } catch (e) {} }
      var got = Array.isArray(x.j.requests) ? x.j.requests : [];
      if (known) notify(got.filter(function (r) { return !known[r.reference]; }));
      known = {}; got.forEach(function (r) { known[r.reference] = 1; });
      rows = got;
      funnel(Array.isArray(x.j.funnel) ? x.j.funnel : []);
      keyBox.hidden = true; app.hidden = false;
      channels(x.j);
      draw();
      say((session && !key ? "Opened with your Cloudflare login. " : "") + "Looked " + new Date().toLocaleTimeString(undefined, { timeStyle: "short" }) + ". Looks again every minute while this tab is open. Kept " + (x.j.kept_days || 365) + " days.");
    }, function () { if (!key && app.hidden) keyBox.hidden = false; say("No connection. Trying again in a minute.", true); });
  };
  var open = function () {
    var k = keyIn.value.trim();
    if (!k) { say("Paste your inbox key first.", true); return; }
    key = k; load(false);
    if (!timer) timer = setInterval(function () { if (document.visibilityState === "visible") load(true); }, EVERY_MS);
  };
  var csv = function () {
    var cell = function (v) { v = String(v == null ? "" : v); if (/^[=+\\-@\\t\\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    var lines = [["reference", "name", "email", "phone", "residence", "comments", "status", "received_at"].join(",")];
    shown().forEach(function (r) { lines.push([r.reference, r.name, r.email, r.phone || "", r.residence || "", r.comments || "", r.status, r.received_at].map(cell).join(",")); });
    var a = el("a"); a.href = URL.createObjectURL(new Blob([lines.join("\\r\\n") + "\\r\\n"], { type: "text/csv" }));
    a.download = "purser-pilot-requests-" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.append(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  };
  var test = function () {
    var b = $("ib-test"); b.disabled = true; tests.textContent = ""; tests.hidden = false;
    tests.append(el("li", "", "Sending…"));
    api("/api/pilot-requests/test", { method: "POST" }).then(function (x) {
      b.disabled = false; tests.textContent = "";
      if (!x.res.ok) { tests.append(el("li", "", (x.j && x.j.error) || "Not sent (" + x.res.status + ").")); return; }
      var d = Array.isArray(x.j.deliveries) ? x.j.deliveries : [];
      if (!d.length) tests.append(el("li", "", "No channel is set, so nothing was sent. Set one and try again."));
      d.forEach(function (o) { tests.append(el("li", "", (o.ok ? "\\u2713 " : "\\u2717 ") + (NAMES[o.channel] || String(o.channel)) + (o.ok ? ": delivered. Check your phone." : ": not delivered (" + String(o.error || o.status) + ")."))); });
    }, function () { b.disabled = false; tests.textContent = ""; tests.append(el("li", "", "No connection.")); });
  };
  var alertsBtn = $("ib-alerts");
  var alertsOn = function () { try { return localStorage.getItem(ALERTS) === "on"; } catch (e) { return false; } };
  var alertsLabel = function () { alertsBtn.textContent = alertsOn() && "Notification" in window && Notification.permission === "granted" ? "Desktop alerts: on" : "Desktop alerts: off"; };
  alertsBtn.addEventListener("click", function () {
    if (!("Notification" in window)) { say("This browser has no desktop notifications.", true); return; }
    if (alertsOn()) { try { localStorage.setItem(ALERTS, "off"); } catch (e) {} alertsLabel(); return; }
    Notification.requestPermission().then(function (p) { try { localStorage.setItem(ALERTS, p === "granted" ? "on" : "off"); } catch (e) {} alertsLabel(); if (p !== "granted") say("Notifications are blocked for this site in the browser.", true); });
  });
  alertsLabel();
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

const stat = (id: string, label: string) => `<div class="card ib-stat"><b id="${id}">0</b><span>${label}</span></div>`;
const tab = (v: string, label: string, on = false) => `<button class="btn ib-tab" type="button" id="ib-t-${v}" aria-pressed="${on}">${label}</button>`;

export function inboxPage(): string {
  const body = `<main><div class="wrap ib-wrap">
<section class="ib-head">
  <h1 class="h-sec">Pilot inbox</h1>
  <p>Every pilot request from <a href="/business">/business</a>, newest first. Only for Purser's owner.</p>
</section>
<section class="card ib-key" id="ib-keybox" aria-label="Open the inbox" hidden>
  <label class="sr" for="ib-key">Inbox key</label>
  <input type="password" id="ib-key" placeholder="Your inbox key" autocomplete="current-password" spellcheck="false" autocapitalize="none">
  <button class="btn primary" type="button" id="ib-open">${icon("lock", 18)}Open</button>
</section>
<p class="ib-status" id="ib-status" role="status" aria-live="polite"></p>
<div class="ib-app" id="ib-app" hidden>
  <div class="ib-stats">${stat("ib-n-new", "New")}${stat("ib-n-replied", "Replied")}${stat("ib-n-done", "Done")}${stat("ib-n-week", "This week")}</div>
  <p class="ib-funnel" id="ib-funnel"></p>
  <section class="card ib-chan" aria-label="Where new requests are announced">
    <span class="ib-where" id="ib-where"></span>
    <button class="btn" type="button" id="ib-test">${icon("mail", 16)}Send test notice</button>
    <button class="btn" type="button" id="ib-alerts">Desktop alerts: off</button>
    <ul class="ib-tests" id="ib-tests" aria-live="polite" hidden></ul>
  </section>
  <div class="ib-tools">
    <div class="ib-tabs" role="group" aria-label="Show">${tab("inbox", "Inbox", true)}${tab("done", "Done")}${tab("spam", "Spam")}${tab("all", "All")}</div>
    <label class="sr" for="ib-search">Search</label>
    <input class="ib-search" type="search" id="ib-search" placeholder="Search name, e-mail or reference" autocomplete="off">
  </div>
  <div class="ib-tools">
    <button class="btn" type="button" id="ib-refresh">${icon("arrow-right", 16)}Refresh</button>
    <button class="btn" type="button" id="ib-seen">${icon("check", 16)}Mark all seen</button>
    <button class="btn" type="button" id="ib-csv">${icon("download", 16)}Export CSV</button>
    <button class="btn" type="button" id="ib-lock">${icon("lock", 16)}Lock</button>
  </div>
  <ul class="ib-list" id="ib-list" aria-label="Pilot requests"></ul>
</div>
</div></main>`;
  const html = page({
    title: "Pilot inbox", description: "Purser's owner inbox for pilot requests. Private: opens with the owner's key.",
    tab: null, css: CSS, body, js: JS, stage: false,
    source: "Source: src/ops/inboxPage.ts (the requests: worker/src/pilotDesk.ts).",
    real: [esc("Real: the pilot requests sent on /business, read with the owner's key.")],
  });
  return html.replace("<head>", '<head><meta name="robots" content="noindex, nofollow">').replace(/(href|src)="(?!https?:|#|\/|data:|mailto:)/g, '$1="/').replace(/url\(assets\//g, "url(/assets/");
}
