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
import { esc, header, icon, page } from "../redesign/ui.js";
import { GROWTH_CSS, GROWTH_HTML, GROWTH_JS } from "./inboxGrowth.js";
import { COMPANIES_CSS, COMPANIES_HTML, COMPANIES_JS } from "./inboxCompanies.js";
import { SUPPORT_CSS, SUPPORT_JS } from "./inboxSupport.js";
import { LANG_HTML, TODAY_CSS, TODAY_HTML, TODAY_JS } from "./inboxToday.js";
import { PILOT_INVOICE_PATH, PILOT_REPLY_BODY, PILOT_REPLY_PLACE, PILOT_REPLY_SUBJECT } from "../business/pilotRequest.js";

export const INBOX_PATH = "/inbox";

const CSS = `/* 15 Dec 2026 (the owner: the inbox is "ugly"): a calm, app-like inbox. No site footer on this private page. */
footer.foot { display: none; }
main { padding: 28px 0 48px; }
/* 22 Dec 2026: its own header. The site's menu sells Purser; here is one reader, who wants the mark and the way out. */
.ib-top .wrap { max-width: 860px; } .ib-out[hidden] { display: none; }
.ib-out { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 18px; border: 1px solid var(--gl, var(--border)); border-radius: 999px; background: none; color: var(--text); font: inherit; font-size: 15px; font-weight: 560; text-decoration: none; cursor: pointer; }
.ib-out:hover { border-color: currentColor; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.ib-wrap { max-width: 860px; }
.ib-head { display: flex; align-items: end; justify-content: space-between; gap: 12px; margin: 0 0 18px; }
.ib-head h1 { margin: 0; font-size: clamp(30px, 5vw, 42px); letter-spacing: -.03em; } .ib-head p { margin: 4px 0 0; color: var(--muted); font-size: 14px; }
.ib-key { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; padding: 14px; margin-bottom: 14px; }
.ib-key[hidden], .ib-app[hidden], .ib-tests[hidden] { display: none; }
.ib-key input, .ib-search { flex: 1 1 240px; min-width: 0; min-height: 44px; padding: 0 14px; border-radius: 12px; border: 1px solid var(--border); background: color-mix(in srgb, var(--text) 4%, transparent); color: var(--text); font: inherit; }
.ib-key input { font: 15px ui-monospace, SFMono-Regular, Menlo, monospace; }
.ib-status { color: var(--muted); min-height: 1.3em; margin: 0 0 12px; font-size: 13.5px; }
.ib-status.bad { color: var(--bad, #f87171); }
.ib-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 0 0 12px; }
.ib-stat { padding: 14px 16px; border-radius: 16px; } .ib-stat b { display: block; font-size: 28px; font-weight: 600; letter-spacing: -.02em; font-variant-numeric: tabular-nums; } .ib-stat span { color: var(--muted); font-size: 12.5px; }
.ib-stat:first-child b { color: #a8c6ff; }
/* 23 Dec 2026 (the owner: "ik wil alle inbox dingen kunnen zien"): the people first, the counts and settings under them. */
.ib-list + .ib-stats { margin-top: 28px; }
.ib-funnel { margin: 0 0 12px; color: var(--muted); font-size: 13px; } .ib-funnel:empty { display: none; }
.ib-chan { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; padding: 10px 12px; margin: 0 0 18px; border-radius: 14px; font-size: 13.5px; color: var(--muted); }
.ib-chan .ib-where { flex: 1 1 220px; } .ib-chan .btn { min-height: 36px; padding: 0 12px; font-size: 13.5px; }
.ib-pill { display: inline-block; padding: 2px 10px; border-radius: 999px; border: 1px solid var(--border); font-size: 12.5px; margin: 0 4px 0 0; color: var(--text); }
.ib-pill.on { border-color: color-mix(in srgb, var(--ok, #34d399) 55%, transparent); background: color-mix(in srgb, var(--ok, #34d399) 10%, transparent); }
.ib-pill.off { color: var(--bad, #f87171); }
.ib-tests { list-style: none; margin: 4px 0 0; padding: 0; width: 100%; font-size: 13px; }
.ib-tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 0 0 12px; }
.ib-tools .btn { min-height: 38px; padding: 0 12px; font-size: 13.5px; }
.ib-tabs { display: inline-flex; gap: 2px; padding: 3px; border-radius: 999px; border: 1px solid var(--border); background: color-mix(in srgb, var(--text) 3%, transparent); }
.ib-tab { min-height: 34px; padding: 0 14px; border: 0; border-radius: 999px; background: transparent; font-size: 13.5px; }
.ib-tab[aria-pressed="true"] { background: var(--text); color: var(--bg); }
.ib-list { list-style: none; margin: 4px 0 0; padding: 0; display: grid; gap: 12px; }
.ib-item { position: relative; display: grid; gap: 12px; padding: 18px; border-radius: 20px; border: 1px solid var(--glass-line, var(--border)); background: linear-gradient(160deg, color-mix(in srgb, var(--text) 6%, transparent), color-mix(in srgb, var(--text) 2%, transparent)); }
.ib-item.is-new::before { content: ""; position: absolute; left: -1px; top: 18px; bottom: 18px; width: 3px; border-radius: 0 3px 3px 0; background: #6ea0ff; box-shadow: 0 0 12px rgba(110, 160, 255, .8); }
.ib-item.st-done, .ib-item.st-spam { opacity: .72; }
.ib-h { display: grid; grid-template-columns: 44px minmax(0, 1fr) auto; gap: 12px; align-items: center; }
.ib-av { width: 44px; height: 44px; border-radius: 14px; display: grid; place-items: center; font-weight: 600; font-size: 15px; color: #fff; background: linear-gradient(140deg, #4a7fe6, #1e3a6e); box-shadow: inset 0 1px 0 rgba(255, 255, 255, .25); }
.ib-who { display: grid; min-width: 0; } .ib-who b { font-size: 16.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ib-mail { color: var(--muted); font-size: 13.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ib-side { display: grid; justify-items: end; gap: 4px; } .ib-ago { color: var(--muted); font-size: 12.5px; white-space: nowrap; }
.ib-st { font-size: 11.5px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; padding: 3px 9px; border-radius: 999px; border: 1px solid var(--border); }
.ib-st.st-new { color: #cfe0ff; border-color: rgba(110, 160, 255, .6); background: rgba(110, 160, 255, .14); } .ib-st.st-replied { color: var(--ok, #34d399); border-color: color-mix(in srgb, var(--ok, #34d399) 45%, transparent); } .ib-st.st-spam { color: var(--bad, #f87171); }
.ib-chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.ib-chip { display: inline-flex; align-items: center; gap: 6px; min-height: 30px; padding: 0 11px; border-radius: 999px; border: 1px solid var(--border); background: color-mix(in srgb, var(--text) 4%, transparent); color: var(--text); font: inherit; font-size: 13px; text-decoration: none; }
.ib-chip .i { color: #a8c6ff; flex: none; } a.ib-chip:hover, .ib-dl:hover { border-color: rgba(110, 160, 255, .6); } .ib-dl { cursor: pointer; }
.ib-ref { margin-left: auto; font: 12px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--muted); }
.ib-note { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14.5px; line-height: 1.55; padding: 12px 14px; border-radius: 14px; background: color-mix(in srgb, var(--text) 5%, transparent); }
.ib-acts { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding-top: 12px; border-top: 1px solid var(--border); }
.ib-reply { min-height: 42px; padding: 0 18px; gap: 8px; }
.ib-ib { width: 42px; min-height: 42px; padding: 0; display: inline-grid; place-items: center; border-radius: 12px; }
.ib-ib.ok { color: var(--ok, #34d399); border-color: color-mix(in srgb, var(--ok, #34d399) 60%, transparent); }
.ib-done:hover { color: var(--ok, #34d399); } .ib-spam:hover { color: var(--bad, #f87171); }
.ib-acts .ib-done { margin-left: auto; }
.ib-empty { padding: 36px 22px; text-align: center; color: var(--muted); border: 1px dashed var(--border); border-radius: 20px; }
@media (max-width: 640px) {
  .ib-stats { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; } .ib-stat { padding: 10px; } .ib-stat b { font-size: 22px; } .ib-stat span { font-size: 11.5px; }
  .ib-item { padding: 14px; } .ib-tabs { width: 100%; } .ib-tab { flex: 1; padding: 0 6px; }
  .ib-reply { flex: 1; justify-content: center; }
  .ib-tools:last-of-type { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; } .ib-tools:last-of-type .btn { padding: 0 6px; font-size: 12.5px; justify-content: center; }
  .ib-chan .btn { flex: 1; justify-content: center; } .ib-acts .ib-done { margin-left: 0; } .ib-ref { margin-left: 0; }
}
${GROWTH_CSS}${TODAY_CSS}${COMPANIES_CSS}${SUPPORT_CSS}`;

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
    var t = { home: 0, pilot: 0, open: 0, start: 0, sent: 0 };
    days.slice(0, 7).forEach(function (d) { t.home += Number(d.home) || 0; t.pilot += Number(d.pilot) || 0; t.open += Number(d.open) || 0; t.start += Number(d.start) || 0; t.sent += Number(d.sent) || 0; });
    var rate = t.open ? Math.round((t.sent / t.open) * 100) + "% of those who opened it sent it" : "no opens yet";
    $("ib-funnel").textContent = "Last 7 days: Home opened " + t.home + " times, the trial " + t.pilot + ". Pilot form: " + t.open + " opened · " + t.start + " started · " + t.sent + " sent · " + rate + ".";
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
      // 15 Dec 2026 (the owner: the inbox is "ugly"): one clean card per request. The head: initials, name, e-mail,
      // status and when; then chips (place, phone, invoice, reference), their comment, and the actions
      // as one primary Reply and quiet icon buttons (each with its name for screen readers and on hover).
      var fresh = r.status === "new" && new Date(r.received_at).getTime() > seenAt;
      var li = el("li", "ib-item st-" + String(r.status).replace(/[^a-z]/g, "") + (fresh ? " is-new" : ""));
      var head = el("div", "ib-h");
      var initials = String(r.name || "?").trim().split(/\\s+/).slice(0, 2).map(function (w) { return w.charAt(0); }).join("").toUpperCase();
      var who = el("div", "ib-who");
      who.append(el("b", "", String(r.name || "")), el("span", "ib-mail", String(r.email || "")));
      var side = el("div", "ib-side");
      side.append(el("span", "ib-st st-" + r.status, r.status), el("span", "ib-ago", ago(String(r.received_at || ""))));
      side.title = when(String(r.received_at || ""));
      head.append(el("span", "ib-av", initials), who, side);
      li.append(head);
      // The optional fields (15 Dec 2026): as text only; the phone also as a tel: link of its digits and + alone.
      var chips = el("div", "ib-chips");
      if (r.residence) chips.append(chip("pin", String(r.residence)));
      if (r.phone) { var tel = chip("phone", String(r.phone), "a"); tel.href = "tel:" + String(r.phone).replace(/[^0-9+]/g, ""); chips.append(tel); }
      // The sample invoice (15 Dec 2026): downloaded with the inbox key or the session, saved as a file, never shown here.
      if (r.invoice && r.invoice.name) {
        var dl = chip("file", String(r.invoice.name) + " · " + Math.max(1, Math.round(Number(r.invoice.size) / 1024)) + " KB", "button");
        dl.type = "button"; dl.classList.add("ib-dl"); dl.setAttribute("aria-label", "Download the sample invoice " + String(r.invoice.name));
        dl.addEventListener("click", function () {
          fetch(INVOICE_PATH + "?ref=" + encodeURIComponent(String(r.reference)), { headers: key ? { authorization: "Bearer " + key } : {} }).then(function (res) {
            if (!res.ok) throw new Error(String(res.status));
            return res.blob();
          }).then(function (b) { var a = el("a"); a.href = URL.createObjectURL(b); a.download = String(r.invoice.name); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000); }, function () { say("The invoice could not be downloaded.", true); });
        });
        chips.append(dl);
      }
      if (r.company) chips.append(chip("building", String(r.company)));
      chips.append(el("span", "ib-ref", String(r.reference || "")));
      li.append(chips);
      if (r.comments) li.append(el("p", "ib-note", String(r.comments)));
      if (r.message) li.append(el("p", "ib-note", String(r.message)));
      var acts = el("div", "ib-acts");
      // The reply kit (15 Dec 2026): the same words as src/business/pilotRequest.ts pilotReply, filled in as text.
      var first = String(r.name || "").trim().split(/\\s+/)[0] || "";
      var place = r.residence ? REPLY_PLACE.split("{residence}").join(String(r.residence)) : "";
      var fill = function (t) { return t.split("{first}").join(first).split("{ref}").join(String(r.reference || "")).split("{place}").join(place); };
      var reply = el("a", "btn primary ib-reply");
      reply.append(ico("reply"), document.createTextNode("Reply"));
      reply.href = "mailto:" + encodeURIComponent(String(r.email || "")) + "?subject=" + encodeURIComponent(fill(REPLY_SUBJECT)) + "&body=" + encodeURIComponent(fill(REPLY_BODY));
      reply.addEventListener("click", function () { if (r.status === "new") setStatus(r, "replied"); });
      var flash = function (b) { b.classList.add("ok"); setTimeout(function () { b.classList.remove("ok"); }, 1400); };
      var copyReply = ibtn("text", "Copy reply");
      copyReply.addEventListener("click", function () { navigator.clipboard.writeText(fill(REPLY_BODY)).then(function () { flash(copyReply); say("Reply copied."); if (r.status === "new") setStatus(r, "replied"); }, function () {}); });
      var copy = ibtn("copy", "Copy e-mail");
      copy.addEventListener("click", function () { navigator.clipboard.writeText(String(r.email || "")).then(function () { flash(copy); say("E-mail copied."); }, function () {}); });
      acts.append(reply, copyReply, copy);
      if (r.status === "done" || r.status === "spam") { var re = ibtn("undo", "Reopen"); re.addEventListener("click", function () { setStatus(r, "new"); }); acts.append(re); }
      else {
        var done = ibtn("check", "Done", "ib-done"); done.addEventListener("click", function () { setStatus(r, "done"); });
        var spam = ibtn("ban", "Spam", "ib-spam"); spam.addEventListener("click", function () { setStatus(r, "spam"); });
        acts.append(done, spam);
      }
      li.append(acts);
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
${GROWTH_JS}${TODAY_JS}${SUPPORT_JS}${COMPANIES_JS}
  var ways = function () { $("ib-lock").hidden = app.hidden || !key; $("ib-signout").hidden = app.hidden || !!key; $("ib-lock-w").textContent = tw("lock"); $("ib-signout").textContent = tw("signOut"); document.querySelector(".ib-top").lang = tdLang; };
  var lock = function (why, bad) {
    growthClear(); coClear(); spClear(); deskClose();
    key = ""; session = false; rows = []; known = null; if (timer) clearInterval(timer); timer = null;
    try { sessionStorage.removeItem(KEY); } catch (e) {}
    keyIn.value = ""; list.textContent = ""; app.hidden = true; keyBox.hidden = false; document.title = baseTitle; ways();
    say(why || "Locked.", bad); keyIn.focus();
  };
  // Signed in at Cloudflare and still shut (23 Dec 2026): say as whom and what is missing, not only "your inbox key".
  var door = function () {
    api("/cdn-cgi/access/get-identity").then(function (x) { if (x.res.ok && typeof x.j.email === "string" && x.j.email && app.hidden && !key) say(tw("door").replace("{who}", function () { return x.j.email; })); }, function () {});
  };
  var load = function (quiet) {
    if (!key && !session) return;
    if (!quiet) say("Opening…");
    api("/api/pilot-requests").then(function (x) {
      // No session (or it ran out) and no key yet: ask for the key, without calling it wrong.
      if (x.res.status === 401 && !key) { session = false; if (timer) clearInterval(timer); timer = null; keyBox.hidden = false; app.hidden = true; ways(); say(""); keyIn.focus(); door(); return; }
      if (x.res.status === 401) { lock("That key does not open the inbox.", true); return; }
      if (!x.res.ok) { say((x.j && x.j.error) || ("The inbox did not answer (" + x.res.status + ")."), true); return; }
      if (key) { try { sessionStorage.setItem(KEY, key); } catch (e) {} }
      var got = Array.isArray(x.j.requests) ? x.j.requests : [];
      if (known) notify(got.filter(function (r) { return !known[r.reference]; }));
      known = {}; got.forEach(function (r) { known[r.reference] = 1; });
      rows = got;
      funnel(Array.isArray(x.j.funnel) ? x.j.funnel : []);
      var first = app.hidden;
      keyBox.hidden = true; app.hidden = false; ways();
      if (first) deskShow(location.hash === "#growth" ? "growth" : location.hash === "#requests" ? "req" : location.hash === "#companies" ? "co" : "today"); else if (desk === "today") tdLoad();
      channels(x.j);
      draw();
      say("Looked " + new Date().toLocaleTimeString(undefined, { timeStyle: "short" }) + ". Kept " + (x.j.kept_days || 365) + " days.");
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

/** The mark, and the one way out: Lock for a typed key, Sign out for the login at Cloudflare Access. Hidden while shut. */
const TOP = `<header class="top ib-top"><a class="skip" href="#main">Skip to content</a><div class="wrap"><a class="brand" href="${INBOX_PATH}" aria-label="Purser, your desk"><span class="mk">${icon("feather", 20)}</span><span class="nm">Purser</span></a><button class="ib-out" type="button" id="ib-lock" hidden>${icon("lock", 16)}<span id="ib-lock-w">Lock</span></button><a class="ib-out" href="${INBOX_PATH}?out" id="ib-signout" hidden>Sign out</a></div></header>`;

export function inboxPage(): string {
  const body = `<main><div class="wrap ib-wrap on-req">
<section class="ib-head"><div>
  <h1 class="h-sec" id="ib-title">Pilot inbox</h1>
  <p>Pilot requests from <a href="/business">/business</a>, newest first.</p>
</div>${LANG_HTML}</section>
<section class="card ib-key" id="ib-keybox" aria-label="Open the inbox" hidden>
  <label class="sr" for="ib-key">Inbox key</label>
  <input type="password" id="ib-key" placeholder="Your inbox key" autocomplete="current-password" spellcheck="false" autocapitalize="none">
  <button class="btn primary" type="button" id="ib-open">${icon("lock", 18)}Open</button>
</section>
<p class="ib-status" id="ib-status" role="status" aria-live="polite"></p>
<div class="ib-app" id="ib-app" hidden>
  <div class="ib-desk" id="ib-desk" role="group" aria-label="Desk"><button type="button" id="ib-d-today" aria-pressed="true">Today</button><button type="button" id="ib-d-co" aria-pressed="false">Companies</button><button type="button" id="ib-d-req" aria-pressed="false">Requests</button><button type="button" id="ib-d-growth" aria-pressed="false">Growth</button></div>
  ${TODAY_HTML}
  ${COMPANIES_HTML}
  ${GROWTH_HTML}
  <div class="ib-req" id="ib-req" hidden>
  <div class="ib-tools">
    <div class="ib-tabs" role="group" aria-label="Show">${tab("inbox", "Inbox", true)}${tab("done", "Done")}${tab("spam", "Spam")}${tab("all", "All")}</div>
    <label class="sr" for="ib-search">Search</label>
    <input class="ib-search" type="search" id="ib-search" placeholder="Search name, e-mail or reference" autocomplete="off">
  </div>
  <ul class="ib-list" id="ib-list" aria-label="Pilot requests"></ul>
  <div class="ib-stats">${stat("ib-n-new", "New")}${stat("ib-n-replied", "Replied")}${stat("ib-n-done", "Done")}${stat("ib-n-week", "This week")}</div>
  <p class="ib-funnel" id="ib-funnel"></p>
  <section class="card ib-chan" aria-label="Where new requests are announced">
    <span class="ib-where" id="ib-where"></span>
    <button class="btn" type="button" id="ib-test">${icon("mail", 16)}Send test notice</button>
    <button class="btn" type="button" id="ib-alerts">Desktop alerts: off</button>
    <ul class="ib-tests" id="ib-tests" aria-live="polite" hidden></ul>
  </section>
  <div class="ib-tools">
    <button class="btn" type="button" id="ib-refresh">${icon("arrow-right", 16)}Refresh</button>
    <button class="btn" type="button" id="ib-seen">${icon("check", 16)}Mark all seen</button>
    <button class="btn" type="button" id="ib-csv">${icon("download", 16)}Export CSV</button>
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
  return html.replace(site, () => TOP).replace("<head>", '<head><meta name="robots" content="noindex, nofollow">').replace(/(href|src)="(?!https?:|#|\/|data:|mailto:)/g, '$1="/').replace(/url\(assets\//g, "url(/assets/");
}
