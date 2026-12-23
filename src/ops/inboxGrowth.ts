// The Growth desk's part of /inbox (21 Dec 2026): what worker/src/growthDesk.ts answers, as rows and cards, for a phone
// first. It runs inside the inbox's one script (src/ops/inboxPage.ts), with that script's own key or session, on one
// path (GROWTH_PATH). Everything is built with the DOM, text as text: a company's words are never markup. The page
// offers Copy and "I sent this", never "Send"; Copy is there only for a draft the Worker says is ready. Nothing of a
// lead is kept in the browser.
//
// The look: the site's palette of 21 December 2026 (paper, ink, white cards, 12 px corners, solid ink for the one main
// button; night with paper text in the dark). A row is a label and its explanation on the left and the value or control on
// the right; red only for what is held or refused.
import { icon } from "../redesign/ui.js";
import { GROWTH_PATH } from "../growth/api.js";

const NIGHT = "--gb: #07121d; --gc: #0e1d2b; --gr: #152a3c; --gl: #24394d; --gt: #eef4f6; --gm: #a5b8c5; --ga: #8ea2ff; --gw: #ff7a52; --gi: #60798c;";
const PAPER = "--gb: #eef3f4; --gc: #fff; --gr: #fff; --gl: #c5d1d6; --gt: #0b1c2c; --gm: #46596a; --ga: #1f3fd6; --gw: #d1320a; --gi: #7b8d99;";
export const GROWTH_CSS = `
/* Light unless the system is dark, as the rest of the site; data-theme, when set, wins (22 Dec 2026: it was dark cards on light paper for whoever has a light system). */
body { ${PAPER} }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) body { ${NIGHT} } }
:root[data-theme="dark"] body { ${NIGHT} }
/* All of /inbox on that palette: the requests beside this desk read the same tokens. The header does not stick here. */
:root:root body:has(.ib-wrap) { background: var(--gb); } body:has(.ib-wrap)::before, body:has(.ib-wrap)::after { display: none; } header.top { position: static; background: var(--gb); border-color: var(--gl); }
.ib-wrap { --text: var(--gt); --muted: var(--gm); --border: var(--gl); --glass-line: var(--gl); --bg: var(--gb); color: var(--gt); }
.ib-wrap .btn, .ib-wrap .ib-tabs, .ib-wrap .ib-tab, .ib-wrap .ib-item, .ib-wrap .ib-stat, .ib-wrap .ib-key, .ib-wrap .ib-empty { border-radius: 12px; }
.ib-wrap .ib-item, .ib-wrap .ib-stat, .ib-wrap .ib-key, .ib-wrap .ib-chan, .ib-wrap .ib-tabs, .ib-wrap .ib-empty { background: var(--gc); box-shadow: none; } .ib-wrap .btn:not([aria-pressed="true"], .primary), .ib-wrap .ib-search, .ib-wrap .ib-key input { background: var(--gc); box-shadow: none; } .ib-wrap .ib-search { border-color: var(--gi); }
@media (max-width: 640px) { .ib-wrap .ib-tools:last-of-type { grid-template-columns: repeat(2, minmax(0, 1fr)); } .ib-wrap .ib-tools:last-of-type .btn { font-size: 14px; } }
 .ib-wrap .ib-tab { border-radius: 9px; }
.ib-wrap .ib-stat:first-child b, .ib-wrap .ib-chip .i { color: var(--ga); } .ib-wrap .ib-st.st-new { color: var(--ga); border-color: var(--ga); background: transparent; }
.ib-desk { display: inline-flex; gap: 4px; padding: 4px; margin: 0 0 20px; border-radius: 12px; background: var(--gc); border: 1px solid var(--gl); }
.ib-desk button { min-height: 44px; padding: 0 20px; border: 0; border-radius: 9px; background: transparent; color: var(--gm); font-family: inherit; font-size: 16px; font-weight: 600; line-height: 1; cursor: pointer; }
.ib-desk button[aria-pressed="true"] { background: var(--gt); color: var(--gb); }
.gw[hidden], .ib-req[hidden], .gw [hidden] { display: none !important; }
.gw { color: var(--gt); font-size: 16px; line-height: 1.45; letter-spacing: 0; }
.gw h2 { margin: 32px 4px 10px; font-size: 18px; font-weight: 600; letter-spacing: -.01em; line-height: 1.3; }
.gw h3 { margin: 0; font-size: 16px; font-weight: 600; letter-spacing: 0; }
.gw p { margin: 0; }
.gw-card { background: var(--gc); border: 1px solid var(--gl); border-radius: 12px; overflow: hidden; }
.gw-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 16px; align-items: center; padding: 14px 20px; border: 0; border-top: 1px solid var(--gl); width: 100%; background: none; color: inherit; font: inherit; text-align: left; }
.gw-card > .gw-row:first-child, .gw-card > .gw-lead:first-child > .gw-row, .gw-body > .gw-row:first-child { border-top: 0; }
button.gw-row { cursor: pointer; min-height: 64px; }
button.gw-row:focus-visible, .gw button:focus-visible, .gw input:focus-visible, .gw select:focus-visible, .gw textarea:focus-visible { outline: 3px solid var(--ga); outline-offset: -3px; }
.gw-lab { font-weight: 600; overflow-wrap: anywhere; } .gw-sub { color: var(--gm); font-size: 14px; overflow-wrap: anywhere; }
.gw-val { color: var(--gm); text-align: right; font-size: 14px; } .gw-num { color: var(--gt); font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
.gw-next { padding: 20px; display: grid; gap: 14px; justify-items: start; } .gw-next p { font-size: 24px; font-weight: 600; letter-spacing: -.02em; line-height: 1.25; }
.gw-body { border-top: 1px solid var(--gl); background: var(--gb); }
.gw-part { padding: 18px 20px; border-top: 1px solid var(--gl); display: grid; gap: 12px; } .gw-body > .gw-part:first-child { border-top: 0; }
.gw-form { padding: 20px; display: grid; gap: 14px; }
.gw label { display: grid; gap: 6px; font-size: 14px; font-weight: 400; color: var(--gm); }
.gw details > summary { min-height: 44px; display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 600; cursor: pointer; overflow-wrap: anywhere; list-style: none; } .gw details > summary::-webkit-details-marker { display: none; } .gw details > summary::after { content: ""; flex: none; width: 8px; height: 8px; margin-left: auto; border: solid var(--gm); border-width: 0 2px 2px 0; transform: rotate(45deg); } .gw details[open] > summary::after { transform: rotate(-135deg); } .gw details[open] > summary { margin-bottom: 12px; }
.gw input, .gw select, .gw textarea { width: 100%; min-height: 44px; padding: 10px 14px; border-radius: 12px; border: 1px solid var(--gi); background: var(--gr); color: var(--gt); font-family: inherit; font-size: 16px; font-weight: 400; line-height: 1.45; box-sizing: border-box; }
.gw textarea { min-height: 120px; resize: vertical; } .gw textarea.gw-msg { min-height: 440px; }
#gw-unread:not(:empty) { margin: 10px 4px 0; }
.gw-two { display: grid; gap: 14px; }
.gw-acts { display: flex; flex-wrap: wrap; gap: 10px; }
.gw details .gw-acts { margin-top: 14px; }
.gw-b { min-height: 48px; padding: 0 20px; border: 1px solid var(--gi); border-radius: 12px; background: transparent; color: var(--gt); font-family: inherit; font-size: 16px; font-weight: 600; line-height: 1; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; text-align: center; }
.gw-b.solid { background: var(--gt); border-color: var(--gt); color: var(--gb); } .gw-b[disabled] { opacity: .5; cursor: default; }
.gw-warn { display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 10px; color: var(--gw); font-size: 16px; } .gw-warn svg { width: 20px; height: 20px; margin-top: 2px; } .gw-warn span { overflow-wrap: anywhere; }
.gw a { color: var(--ga); overflow-wrap: anywhere; }
.gw-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.gw-src { margin: 0; padding: 0; list-style: none; display: grid; gap: 10px; font-size: 14px; color: var(--gm); }
.gw-src a { display: inline-flex; min-height: 28px; align-items: center; }
.gw-toast { position: fixed; left: 50%; bottom: max(16px, env(safe-area-inset-bottom)); transform: translateX(-50%); z-index: 60; width: max-content; max-width: calc(100vw - 32px); padding: 12px 18px; border-radius: 12px; background: var(--gt); color: var(--gb); font-size: 16px; }
.gw-toast:empty { display: none; }
@media (min-width: 720px) { .gw-two { grid-template-columns: repeat(2, minmax(0, 1fr)); } .gw textarea.gw-msg { min-height: 380px; } }
`;

const warnIcon = icon("triangle-alert", 20);

export const GROWTH_HTML = `<section class="gw" id="gw" aria-label="Growth" hidden>
  <h2 id="gw-monday">This week</h2>
  <div class="gw-card" id="gw-brief"></div>
  <h2>Companies</h2>
  <div class="gw-card" id="gw-leads"></div>
  <p class="gw-sub" id="gw-unread"></p>
  <h2>Check a company</h2>
  <form class="gw-card gw-form" id="gw-check">
    <div class="gw-two">
      <label>Company<input id="gw-company" autocomplete="off" maxlength="120" required></label>
      <label>Its website<input id="gw-site" inputmode="url" autocapitalize="none" autocomplete="off" spellcheck="false" maxlength="500" required></label>
      <label>Write to them in<select id="gw-lang"><option value="nl">Dutch</option><option value="en">English</option></select></label>
    </div>
    <p class="gw-sub">Reads this one page, once, when its robots.txt allows it.</p>
    <details><summary>Paste the text instead</summary><label>The page's text. The site is then not visited.<textarea id="gw-paste" maxlength="20000"></textarea></label></details>
    <div class="gw-acts"><button class="gw-b" type="submit" id="gw-go">Check</button></div>
  </form>
  <h2>This week's posts</h2>
  <div class="gw-card" id="gw-week"></div>
  <h2>Do not contact</h2>
  <form class="gw-card gw-form" id="gw-block">
    <label>An address or a website<input id="gw-contact" autocapitalize="none" autocomplete="off" spellcheck="false" maxlength="254" required></label>
    <div class="gw-acts"><button class="gw-b" type="button" id="gw-isblocked">Is it on the list?</button><button class="gw-b" type="submit">Never write to them</button></div>
    <p class="gw-sub" id="gw-blocked"></p>
  </form>
  <h2>Agents</h2>
  <div class="gw-card" id="gw-agents"></div>
  <div class="gw-toast" id="gw-toast" role="status" aria-live="polite"></div>
  <template id="gw-warn">${warnIcon}</template>
</section>`;

/** Runs inside the inbox's own function: `$`, `el` and `api` are its helpers, `deskShow` (./inboxToday.ts) its switch. */
export const GROWTH_JS = `
  var GROWTH = ${JSON.stringify(GROWTH_PATH)}, gwState = null, gwOpen = {}, gwBusy = false, gwTimer = null;
  var gwSay = function (t) { var e = $("gw-toast"); e.textContent = t; if (gwTimer) clearTimeout(gwTimer); gwTimer = setTimeout(function () { e.textContent = ""; }, 6000); };
  var gwDay = function (iso) { return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" }); };
  var gwB = function (text, run, solid) { var b = el("button", "gw-b" + (solid ? " solid" : ""), text); b.type = "button"; b.addEventListener("click", run); return b; };
  var gwRow = function (label, sub, value, num) {
    var r = el("div", "gw-row"), l = el("div"); l.append(el("div", "gw-lab", label)); if (sub) l.append(el("div", "gw-sub", sub));
    r.append(l, el("div", num ? "gw-num" : "gw-val", value == null ? "" : String(value))); return r;
  };
  var gwWarn = function (text) { var w = el("div", "gw-warn"); w.append(document.importNode($("gw-warn").content, true), el("span", "", text)); return w; };
  var gwActs = function () { var a = el("div", "gw-acts"); for (var i = 0; i < arguments.length; i++) if (arguments[i]) a.append(arguments[i]); return a; };
  var gwLink = function (href, text) { var a = el("a", "", text); if (/^https:\\/\\//.test(href)) a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; };
  var gwField = function (label, input) { var l = el("label", "", label); l.append(input); return l; };
  var gwInput = function (value, max) { var i = el("input"); i.value = value || ""; i.maxLength = max; i.autocomplete = "off"; i.spellcheck = false; i.setAttribute("autocapitalize", "none"); return i; };
  var gwPick = function (value, options) { var s = el("select"); options.forEach(function (o) { var x = el("option", "", o[1]); x.value = o[0]; s.append(x); }); s.value = value; return s; };
  var gwCopy = function (text, said) { navigator.clipboard.writeText(text).then(function () { gwSay(said); }, function () { gwSay("Could not copy. Select the text instead."); }); };

  var gwDo = function (body, done) {
    if (gwBusy) return; gwBusy = true;
    if (body.action === "check" || body.action === "write" || body.action === "week") gwSay("Working on it…");
    api(GROWTH, { method: "POST", body: body }).then(function (x) {
      gwBusy = false;
      if (x.res.status === 401) { deskShow("req"); load(false); return; }
      if (!x.res.ok) { if (x.j && x.j.lead) { gwOpen[x.j.lead] = 1; gwDraw(); } gwSay((x.j && x.j.error) || "That did not work (" + x.res.status + ")."); return; }
      gwState = x.j.state; if (x.j.lead) gwOpen[x.j.lead] = 1; if (done) done(x.j); gwDraw(); gwSay(x.j.say || "Done.");
    }, function () { gwBusy = false; gwSay("No connection."); });
  };

  var GW_WAITS = { reply: "They wrote back", draft: "Draft to read", follow_up: "Follow-up due", write: "Ready to write to", contact: "Needs an address", decide: "Fit or not?" };
  var gwStatus = function (l) {
    if (l.waits === "draft" && l.draft && !l.draft.ready) return "Draft held";
    if (l.waits) return GW_WAITS[l.waits];
    if (l.state === "pilot") return "Pilot started"; if (l.state === "finished") return "Pilot finished"; if (l.state === "closed") return "Closed"; if (l.state === "answered") return "Waiting for them";
    if (l.fit === "no_fit") return "No fit";
    return l.next && l.next.from ? "Follow-up from " + gwDay(l.next.from) : "Waiting for them";
  };

  var gwFacts = function (l) {
    var box = el("div");
    l.facts.forEach(function (f) { box.append(gwRow(f.label, f.quote ? "\\u201c" + f.quote + "\\u201d" : "The page does not say.", f.answer === "yes" ? "Yes" : f.answer === "no" ? "No" : "Unknown")); });
    var p = el("div", "gw-part"), from = el("p", "gw-sub");
    if (l.read === "site") from.append("Read on ", gwLink(l.url, l.url)); else from.append("Read in the text you pasted.");
    p.append(from);
    if (l.ai_orders) p.append(gwWarn((l.ai_orders === 1 ? "One sentence on this page speaks" : l.ai_orders + " sentences on this page speak") + " to an AI. Left out before the agent read it. Look at the page yourself."));
    if (l.state === "open" && !l.sent.length) p.append(gwActs(l.fit !== "fit" ? gwB("They fit", function () { gwDo({ action: "decide", id: l.id, fit: "fit" }); }) : null, l.fit !== "no_fit" ? gwB("No fit", function () { gwDo({ action: "decide", id: l.id, fit: "no_fit" }); }) : null));
    box.append(p); return box;
  };

  var gwContact = function (l) {
    var c = l.contact || { channel: "email", address: "", found: "website", found_where: "", legal_form: "unknown" }, p = el("div", "gw-part");
    var ch = gwPick(c.channel, [["email", "E-mail"], ["linkedin", "LinkedIn"]]), ad = gwInput(c.address, 254), fo = gwPick(c.found, [["website", "On their website"], ["kvk", "In their KvK listing"], ["linkedin", "On LinkedIn"], ["invited", "They invited contact"]]);
    var wh = gwInput(c.found_where, 300), lf = gwPick(c.legal_form, [["unknown", "Not looked up yet"], ["company", "A company (bv, nv, GmbH, Ltd)"], ["person", "Eenmanszaak, vof or maatschap"]]), la = gwPick(l.lang, [["nl", "Dutch"], ["en", "English"]]);
    var whL = gwField("The page it stands on", wh), words = function () { whL.firstChild.textContent = fo.value === "invited" ? "When and how they invited contact" : "The page it stands on"; whL.hidden = fo.value === "kvk" || fo.value === "linkedin"; };
    fo.addEventListener("change", words); words();
    var g = el("div", "gw-two"); g.append(gwField("Write by", ch), gwField("Address, or whom on LinkedIn", ad), gwField("Where you found it", fo), whL, gwField("Legal form (look it up at kvk.nl)", lf), gwField("Language", la));
    // Known and allowed: one line, open only to change it.
    var box = el("details"); box.open = !l.contact || l.contact_refusals.length > 0; box.append(el("summary", "", l.contact ? "Write to " + c.address : "Where to write"), g); p.append(box);
    l.contact_refusals.forEach(function (r) { p.append(gwWarn(r.why)); });
    var keep = gwActs(gwB("Keep", function () {
      gwDo({ action: "contact", id: l.id, channel: ch.value, address: ad.value, found: fo.value, found_where: whL.hidden ? "" : wh.value, legal_form: lf.value, lang: la.value });
    }, l.waits === "contact")); box.append(keep);
    if (l.waits === "write") p.append(gwActs(gwB("Write the message", function () { gwDo({ action: "write", id: l.id }); }, true)));
    return p;
  };

  var gwDraft = function (l) {
    var d = l.draft, p = el("div", "gw-part"), names = { first: "First message", followup1: "First follow-up", followup2: "Last follow-up" };
    p.append(el("h3", "", names[d.kind]));
    d.refusals.forEach(function (r) { p.append(gwWarn(r.why)); });
    if (!d.text) return p;
    var s = gwInput(d.subject, 200), t = el("textarea", "gw-msg"); t.value = d.text; t.maxLength = 4000;
    t.setAttribute("data-ai-generated", String(d.made_by === "agent"));
    p.append(el("p", "gw-sub", (d.made_by === "agent" ? "The opening is written by Claude; the rest is fixed by code. " : d.made_by === "owner" ? "Changed by you. " : "") + (d.note || "") + " Read it before you send it."));
    if (l.contact.channel === "email") p.append(gwField("Subject", s));
    p.append(gwField("Message", t));
    var changed = function () { return s.value !== d.subject || t.value !== d.text; };
    var copy = d.ready ? gwB("Copy", function () { if (changed()) { gwSay("Keep your changes first: they are checked before you copy."); return; } gwCopy(d.text, "Copied. Send it yourself, then say so here."); }, true) : null;
    var sent = d.ready ? gwB("I sent this", function () { if (changed()) { gwSay("Keep your changes first."); return; } gwDo({ action: "sent", id: l.id, rev: d.rev }); }) : null;
    p.append(gwActs(copy, sent, d.ready && l.contact.channel === "email" ? gwB("Copy subject", function () { gwCopy(d.subject, "Subject copied."); }) : null, d.ready ? gwB("Copy address", function () { gwCopy(l.contact.address, "Address copied."); }) : null,
      gwB("Keep my changes", function () { gwDo({ action: "edit", id: l.id, rev: d.rev, subject: s.value, text: t.value }); }), gwB("Write it again", function () { gwDo({ action: "write", id: l.id }); })));
    return p;
  };

  /** What they wrote, while the owner is asked whether it says stop: on this page only. */
  var gwAsk = null;
  var gwTalk = function (l) {
    var p = el("div", "gw-part"), names = { first: "First message", followup1: "First follow-up", followup2: "Last follow-up" };
    p.append(el("h3", "", "The conversation"));
    l.sent.forEach(function (m) { p.append(el("p", "gw-sub", names[m.kind] + ", sent " + gwDay(m.at))); });
    var set = function (text, st, solid) { return gwB(text, function () { gwDo({ action: "state", id: l.id, state: st }); }, solid); };
    if (l.state === "open") {
      var a = el("textarea"); a.maxLength = 10000;
      p.append(gwField("They wrote back? Paste it: code looks for a request to stop. It is not kept.", a));
      var ask = gwAsk && gwAsk.id === l.id ? gwAsk : null, back = function (answer, stop) { var b = { action: "replied", id: l.id, answer: answer }; if (stop !== undefined) b.stop = stop; gwDo(b, function (j) { gwAsk = j.ask_stop ? { id: l.id, answer: answer, line: j.ask_stop } : null; }); };
      if (ask) { a.value = ask.answer; p.append(el("p", "", "Did they ask to stop? Nothing is changed yet."), el("blockquote", "", ask.line), el("p", "gw-sub", "They said stop erases this lead at once, and Purser will not write to them again."), gwActs(gwB("They said stop", function () { back(ask.answer, true); }), gwB("No, keep it", function () { back(ask.answer, false); }, true))); }
      p.append(gwActs(l.waits === "follow_up" ? gwB("Write the follow-up", function () { gwDo({ action: "write", id: l.id }); }, true) : null, gwB("They wrote back", function () { back(a.value); }), set("Close", "closed")));
    } else p.append(gwActs(l.state === "replied" ? set("I answered", "answered", true) : null, l.state !== "pilot" && l.state !== "finished" ? set("Pilot started", "pilot") : null, l.state === "pilot" ? set("Pilot finished", "finished") : null, l.state !== "closed" && l.state !== "finished" ? set("Close", "closed") : null));
    return p;
  };

  var gwLead = function (l) {
    var box = el("div", "gw-lead"), open = !!gwOpen[l.id], head = el("button", "gw-row"), left = el("span");
    head.type = "button"; head.id = "gw-" + l.id; head.setAttribute("aria-expanded", String(open));
    left.append(el("span", "gw-lab", l.company), el("br"), el("span", "gw-sub", l.host)); head.append(left, el("span", "gw-val", gwStatus(l)));
    head.addEventListener("click", function () { if (gwOpen[l.id]) delete gwOpen[l.id]; else gwOpen[l.id] = 1; gwDraw(); $("gw-" + l.id).focus(); });
    box.append(head); if (!open) return box;
    var b = el("div", "gw-body");
    if (l.sent.length) b.append(gwTalk(l));
    if (l.draft) b.append(gwDraft(l));
    if (l.fit === "fit" && l.state === "open") b.append(gwContact(l));
    b.append(gwFacts(l));
    var end = el("div", "gw-part");
    end.append(gwActs(gwB("They said stop", function () { delete gwOpen[l.id]; gwDo({ action: "stop", id: l.id }); }), gwB("Erase", function () { delete gwOpen[l.id]; gwDo({ action: "erase", id: l.id }); })), el("p", "gw-sub", "Both erase everything here at once. After stop, Purser also refuses to write to them again. Otherwise deleted on " + new Date(l.delete_after).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) + "."));
    b.append(end); box.append(b); return box;
  };

  var gwPost = function (d) {
    var box = el("div", "gw-lead"), id = "w-" + d.kind, open = !!gwOpen[id], head = el("button", "gw-row"), left = el("span");
    head.type = "button"; head.id = "gw-" + id; head.setAttribute("aria-expanded", String(open));
    left.append(el("span", "gw-lab", d.title), el("br"), el("span", "gw-sub", d.text.split("\\n")[0])); head.append(left, el("span", "gw-val", d.posted_at ? "Posted " + gwDay(d.posted_at) : "Draft"));
    head.addEventListener("click", function () { if (gwOpen[id]) delete gwOpen[id]; else gwOpen[id] = 1; gwDraw(); $("gw-" + id).focus(); });
    box.append(head); if (!open) return box;
    var b = el("div", "gw-body"), p = el("div", "gw-part"), q = el("div", "gw-part"), list = el("ul", "gw-src");
    var t = el("p", "gw-text", d.text); t.setAttribute("data-ai-generated", String(gwState.week.made_by === "agent"));
    p.append(t, gwActs(gwB("Copy", function () { gwCopy(d.text, "Copied. Post it yourself."); }, true), d.kind === "post" && !d.posted_at ? gwB("I posted this", function () { gwDo({ action: "posted", kind: d.kind }); }) : null));
    q.append(el("h3", "", "What each line rests on"));
    d.sources.forEach(function (s) { var li = el("li"); li.append(el("div", "", s.claim), gwLink(s.url, s.record)); list.append(li); });
    q.append(list); b.append(p, q); box.append(b); return box;
  };

  var gwGo = function (n) {
    if (n.go === "requests") { deskShow("req"); return; }
    if (n.go === "check") { $("gw-company").focus(); return; }
    if (n.go === "week") { if (!gwState.week) { gwDo({ action: "week" }, function () { gwOpen["w-post"] = 1; }); return; } gwOpen["w-post"] = 1; gwDraw(); $("gw-w-post").focus(); $("gw-w-post").scrollIntoView({ block: "start" }); return; }
    gwOpen[n.lead] = 1; gwDraw(); var h = $("gw-" + n.lead); if (h) { h.focus(); h.scrollIntoView({ block: "start" }); }
  };

  var gwDraw = function () {
    if (!gwState) return;
    var s = gwState, b = s.brief, box = $("gw-brief"), next = el("div", "gw-next");
    $("gw-monday").textContent = "Week of " + new Date(b.monday).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
    var typing = gwOpen && Object.keys(gwOpen).length > 0;
    next.append(el("p", "", b.next.say), gwB(b.next.go === "check" ? "Start" : "Open", function () { gwGo(b.next); }, !typing));
    box.textContent = ""; box.append(next,
      gwRow("Replies waiting for you", "", b.replies_waiting, true), gwRow("Follow-ups due", "A week after your last message, two at most.", b.followups_due, true), gwRow("Drafts ready to send", "", b.drafts_ready, true),
      gwRow("Pilot requests not answered", b.requests.this_week + " came in this week.", b.requests.new, true), gwRow("Pilots started", b.pilots.finished + " finished. Counted from what you mark here.", b.pilots.started, true));
    var leads = $("gw-leads"); leads.textContent = "";
    if (!s.leads.length) leads.append(gwRow("No companies yet", "Check one above."));
    s.leads.forEach(function (l) { leads.append(gwLead(l)); });
    var week = $("gw-week"); week.textContent = "";
    if (s.week) { s.week.drafts.forEach(function (d) { week.append(gwPost(d)); }); if (s.week.note) { var n = el("div", "gw-part"); n.append(el("p", "gw-sub", s.week.note)); week.append(n); } }
    else { var m = el("div", "gw-next"); m.append(el("span", "gw-sub", "One LinkedIn post, one article outline and one answer page idea, from committed records only."), gwB("Make them", function () { gwDo({ action: "week" }); })); week.append(m); }
    $("gw-blocked").textContent = s.blocked + " on the list, kept as sealed codes instead of names.";
    $("gw-unread").textContent = s.seal_key_missing ? "Set PILOT_SEAL_KEY first. Leads are stored only sealed." : s.unreadable ? s.unreadable + (s.unreadable === 1 ? " company was" : " companies were") + " stored under another key and cannot be shown. They are deleted on their own day." : "";
    var ag = $("gw-agents"); ag.textContent = "";
    ag.append(gwRow(s.agents.on ? "Claude reads and drafts" : "Claude is not used", s.agents.why || "The first message's opening, the fit questions and the week's theme.", s.agents.on ? "On" : "Off"),
      gwRow("Spent today", "Stops at $" + s.agents.budget_usd.toFixed(2) + " a day.", "$" + s.agents.spent_usd.toFixed(2)), gwRow("Every message is from", s.sender.name + ", KvK " + s.sender.kvk));
  };
  var gwLoad = function () {
    api(GROWTH).then(function (x) {
      if (!x.res.ok) { gwSay((x.j && x.j.error) || "The Growth desk did not answer (" + x.res.status + ")."); return; }
      gwState = x.j; gwDraw();
    }, function () { gwSay("No connection."); });
  };
  /** Locked: nothing of a lead stays on the page. */
  var growthClear = function () { gwState = null; gwOpen = {}; ["gw-brief", "gw-leads", "gw-week", "gw-agents", "gw-toast"].forEach(function (i) { $(i).textContent = ""; }); ["gw-check", "gw-block"].forEach(function (i) { $(i).reset(); }); };
  $("gw-check").addEventListener("submit", function (e) {
    e.preventDefault(); var pasted = $("gw-paste").value.trim(), f = this;
    var body = { action: "check", company: $("gw-company").value, website: $("gw-site").value, lang: $("gw-lang").value }; if (pasted) body.pasted = pasted;
    gwDo(body, function () { f.reset(); });
  });
  $("gw-block").addEventListener("submit", function (e) { e.preventDefault(); var f = this; gwDo({ action: "block", contact: $("gw-contact").value }, function () { f.reset(); }); });
  $("gw-isblocked").addEventListener("click", function () { var v = $("gw-contact").value.trim(); if (v) gwDo({ action: "is_blocked", contact: v }); });
`;
