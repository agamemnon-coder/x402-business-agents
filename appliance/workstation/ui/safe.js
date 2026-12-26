// "Is this laptop safe?" (src/laptopSafe.ts, the Security Center's first tab), "What's new" once after an update
// (src/updates.ts whatsNew) and the battery and the start in plain words (src/plainWords.ts, Devices). It draws what
// purser-desk answered and judges nothing itself; no answer is said as "could not read", never as safe.
/* global window, setTimeout */
"use strict";
(function () {
  var WORD = { on: "On", look: "Look", off: "Off", unread: "Could not read" };
  /** The one answer to "Is this laptop safe?" for the page and for the Cockpit's card, from the same `laptop.read`: the
   *  verdict, the title, the line under it, the lines. No answer is its own title, never a green one. */
  function answer(r, sample) {
    var d = r && r.ok ? r.data : null;
    if (!d || !Array.isArray(d.lines) || !d.lines.length) return { verdict: "unsure", title: "Not sure. This laptop did not answer.", line: (r && r.message) || "Purser's own service gave no answer, so nothing here is called safe.", lines: [], todo: null };
    return { verdict: d.verdict, title: d.title, line: (sample ? "Sample data, not this laptop. " : "") + d.line, lines: d.lines, todo: d.todo };
  }
  /** The Cockpit's card: the page's own title and line, and its lines from the top (what is not on comes first). */
  function card(el, k, r) {
    var h = k.h, a = answer(r, k.sample), not = a.lines.filter(function (x) { return x.state !== "on"; }), on = a.lines.filter(function (x) { return x.state === "on"; });
    var show = not.concat(on).slice(0, 6), more = a.lines.length - show.length;
    while (el.lastChild && el.lastChild !== el.firstChild) el.lastChild.remove();
    el.setAttribute("data-verdict", a.verdict);
    el.appendChild(h("div", { cls: "ck3-word", text: a.title }));
    el.appendChild(h("p", { cls: "ck3-line", text: a.line }));
    if (show.length) el.appendChild(h("ul", { cls: "ck3-list ck3-lines" }, show.map(function (x) { return h("li", { "data-state": x.state }, h("span", { cls: "ck3-who", text: x.name }), h("span", { cls: "ck3-amt", text: word(x) })); })));
    if (more > 0) el.appendChild(h("p", { cls: "ck3-line", text: "and " + more + " more, on the page" }));
  }
  /** Updates in words, for the status bar (src/updates.ts updateState). Without a state it is "not checked". */
  function updateWords(u) {
    var s = u && u.state;
    return s === "staged" ? { text: "ready for the next restart", level: "warn" } : s === "waiting" ? { text: "ready to install", level: "warn" } : s === "current" ? { text: "none waiting", level: "ok" } : s === "rolled_back" ? { text: "the newest one was rolled back", level: "ok" } : { text: "not checked", level: "off" };
  }
  /** The guard in words (src/guardAge.ts guardNow): only a pass of the last minutes holds. */
  function guardWords(g) {
    var s = g && g.state, n = Number(g && g.incidents) || 1;
    return s === "ok" ? { text: "holds", level: "ok" } : s === "incident" ? { text: n + " open incident" + (n === 1 ? "" : "s"), level: "bad" } : { text: "not checked", level: "off" };
  }
  /** How many payments wait (src/live.ts waitingNow): a count that was not read is said as that, never green, never a number. */
  function waitingWords(n) {
    return typeof n === "number" && isFinite(n) ? { text: String(n), level: n > 0 ? "info" : "ok" } : { text: "not read", level: "off" };
  }
  /** The opening screen's one line: the page's own title, from the same `laptop.read`. Green only for a live yes. */
  function post(el, r, sample) {
    var a = answer(r, sample), lv = { yes: sample ? "" : " ok", no: " bad" }[a.verdict];
    el.className = "cc-post" + (lv === undefined ? " warn" : lv); el.setAttribute("data-verdict", a.verdict); el.textContent = a.title;
  }
  /** The screen. k: h, ui, call, go, can(app), sample. */
  function mount(box, k) {
    var h = k.h, wrap = h("div", { cls: "sf", "aria-busy": "true" }, h("section", { cls: "sf-top" }, h("h2", { cls: "sf-title", text: "Asking this laptop…" })));
    box.appendChild(wrap);
    var draw = function (r) {
      wrap.textContent = ""; wrap.removeAttribute("aria-busy");
      var d = answer(r, k.sample);
      if (!d.lines.length) {
        wrap.appendChild(h("section", { cls: "sf-top", role: "status", "data-verdict": "unsure" }, h("div", { cls: "sf-copy" }, h("h2", { cls: "sf-title", text: d.title }), h("p", { cls: "sf-line", text: d.line })), h("div", { cls: "sf-todo" }, k.ui("nav", "Ask again", again, { cls: "btn" }))));
        return;
      }
      var t = d.todo, todo = h("div", { cls: "sf-todo" });
      if (t) {
        todo.appendChild(h("div", { cls: "sf-k", text: "The one thing to do" }));
        todo.appendChild(h("p", { cls: "sf-do", text: t.text }));
        if (t.open && k.can(t.open.app)) todo.appendChild(k.ui("nav", OPEN[t.open.app === "security" ? t.open.sub : t.open.app] || "Open it", function () { k.go(t.open.app, t.open.sub); }, { cls: "btn primary" }));
      } else {
        todo.appendChild(h("div", { cls: "sf-k", text: "Nothing to do" }));
        todo.appendChild(h("p", { cls: "sf-do", text: "Lock the screen when you walk away: the Windows key and L." }));
      }
      wrap.appendChild(h("section", { cls: "sf-top", role: "status", "data-verdict": d.verdict }, h("div", { cls: "sf-copy" }, h("h2", { cls: "sf-title", text: d.title }), h("p", { cls: "sf-line", text: d.line }), k.ui("nav", "Ask again", again, { cls: "btn" })), todo));
      var open = d.lines.filter(function (x) { return x.state !== "on"; }), on = d.lines.filter(function (x) { return x.state === "on"; });
      if (open.length) wrap.appendChild(h("section", { cls: "sf-sec" }, h("h2", { text: "Look at these" }), h("ul", { cls: "sf-list" }, open.map(function (x) { return row(h, x, t && x.id === t.id ? "The one thing to do, above." : x.todo); }))));
      if (on.length) wrap.appendChild(h("section", { cls: "sf-sec" }, h("h2", { text: "On" }), h("ul", { cls: "sf-list sf-on" }, on.map(function (x) { return row(h, x, null); }))));
    };
    var again = function () { wrap.setAttribute("aria-busy", "true"); k.call("laptop.read", {}, draw); };
    again();
    proof(box, k);
  }
  /** What this laptop last proved to Purser Cloud (src/attestationView.ts): Purser Cloud's verdict, not this laptop's own. */
  function proof(box, k) {
    var h = k.h, el = h("section", { cls: "sf-proof", "aria-label": "What this laptop last proved to Purser Cloud", "aria-live": "polite" }); box.appendChild(el);
    var when = function (iso) { var t = new Date(iso); return isFinite(t) ? t.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""; };
    var ask = function () { k.call("attestation.read", {}, draw); };
    var draw = function (r) {
      el.textContent = "";
      var v = r && r.ok && r.data ? r.data : { state: "not_read", level: "off", title: "Not read", line: "Purser's own service gave no answer. Nothing is assumed." };
      el.setAttribute("data-proof", v.state);
      // A failed proof or a lost report goes above everything the laptop says of itself.
      if ((v.state === "failed" || v.state === "lost") && box.firstChild !== el) box.insertBefore(el, box.querySelector(".sf"));
      var f = [["Checked", v.at ? when(v.at) : ""], [v.state === "old" ? "Was good until" : "Good until", v.at && (v.state === "proved" || v.state === "old") ? when(v.until) : ""], ["This laptop is called", v.device || ""]].filter(function (x) { return x[1]; });
      el.appendChild(h("div", { cls: "sf-k", text: "What Purser Cloud last saw of this laptop" + (k.sample ? " (sample)" : "") }));
      el.appendChild(h("h2", null, h("span", { cls: "dot " + v.level, "aria-hidden": "true" }), v.title));
      el.appendChild(h("p", { text: v.line }));
      if (v.reason) el.appendChild(h("p", { cls: "sf-why" }, h("b", { text: "Why: " }), v.reason));
      if (f.length) el.appendChild(h("dl", null, f.map(function (x) { return h("div", null, h("dt", { text: x[0] }), h("dd", { text: x[1] })); })));
      // A page left open never keeps "Proved unchanged" past its time: asked again then, at most once a minute, once a day at the latest.
      if (v.state === "proved") setTimeout(function () { if (el.isConnected) ask(); }, Math.min(Math.max(Date.parse(v.until) - Date.now() + 1000, 60000), 86400000));
    };
    ask();
  }
  var OPEN = { updates: "Open Updates", tamper: "Open the seal", home: "Open the Security Center", status: "Open Status", settings: "Open Settings", welcome: "Open Welcome", terminal: "Open the Terminal" };
  function row(h, x, todo) {
    return h("li", { cls: "sf-row", "data-state": x.state, "data-line": x.id }, h("span", { cls: "sf-mark", "aria-hidden": "true" }), h("div", null, h("b", { text: x.name }), h("span", { cls: "sf-says", text: x.says }), todo ? h("span", { cls: "sf-next", text: todo }) : null), h("span", { cls: "sf-word", text: word(x) }));
  }
  /** "Off" is wrong for what is found or changed: those lines say so. */
  function word(x) { return x.state === "off" && /^(guard|files|seal|health|hardening)$/.test(x.id) ? "Wrong" : WORD[x.state] || WORD.unread; }
  /** What's new, once: a card above the page until "Got it". The words come from the image itself and are shown as text. */
  function news(main, k) {
    k.call("update.news", {}, function (r) {
      var n = r && r.ok ? r.data : null; if (!n || !main.isConnected || main.querySelector(".sf-news")) return;
      var h = k.h, card = h("section", { cls: "sf-news", role: "region", "aria-label": "What is new" }, h("div", null, h("div", { cls: "sf-k", text: "New in " + (n.version ? "version " + n.version : "this version") }), h("h2", { text: n.title }), h("ul", null, n.notes.map(function (t) { return h("li", { text: t }); }))),
        k.act("call.update.news_seen", function () { k.call("update.news_seen", {}, function (a) { if (a && a.ok) card.remove(); }); }, { primary: true }));
      main.insertBefore(card, main.firstChild);
    });
  }
  /** The battery and the start in words (Devices): the page's one battery block. bat: the battery's figures ({ percent,
   *  limit } or null) for the bar; draw: what is drawn under it, or null. */
  function words(w, h, bat, draw) {
    var p = w && w.power, b = w && w.boot; if (!p || !b) return null;
    var bar = null, charge = null;
    if (bat && bat.read !== false && p.level !== "unread") {
      var full = h("s"), stop = bat.limit && bat.limit < 100 ? h("u") : null; full.style.width = bat.percent + "%"; if (stop) stop.style.left = bat.limit + "%";
      charge = [h("div", { cls: "sf-bar", role: "img", "aria-label": "Battery at " + bat.percent + "%" + (stop ? ", charging stops at " + bat.limit + "%" : "") }, full, stop), stop ? h("p", { cls: "sf-says", text: "The mark is where charging stops: " + bat.limit + "%." }) : null];
    }
    if (b.oursMs !== null) {
      var max = Math.max(b.oursMs, b.goalMs) * 1.15, fill = h("s"), goal = h("u"); fill.style.width = (100 * b.oursMs / max) + "%"; goal.style.left = (100 * b.goalMs / max) + "%";
      bar = h("div", { cls: "sf-bar", role: "img", "aria-label": b.title + ", the goal is " + b.goalMs / 1000 + " seconds", "data-met": b.met ? "yes" : "no" }, fill, goal);
    }
    return h("div", { cls: "sf-words" },
      h("section", { cls: "sf-w", "data-level": p.level }, h("div", { cls: "sf-k", text: "Battery" }), h("b", { cls: "sf-big", text: p.title }), charge, h("p", { text: p.line }), p.health ? h("p", { cls: "sf-says", text: p.health }) : null, draw || null),
      h("section", { cls: "sf-w", "data-level": b.met === null ? "unread" : b.met ? "ok" : "look" }, h("div", { cls: "sf-k", text: "The last start" }), h("b", { cls: "sf-big", text: b.title }), bar, h("p", { text: b.line }), b.excluded ? h("p", { cls: "sf-says", text: b.excluded }) : null));
  }
  window.PurserSafe = { mount: mount, answer: answer, card: card, updateWords: updateWords, guardWords: guardWords, waitingWords: waitingWords, post: post, news: news, words: words };
})();
