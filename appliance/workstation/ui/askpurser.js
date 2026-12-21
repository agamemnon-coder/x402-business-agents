// Ask Purser, second generation (src/askService.ts), and Local AI's model manager (src/localModels.ts).
// Ask: one question, Claude or Local AI, and one rule shown on the page: private data goes only to Local AI. The answer
// streams in as text (textContent only), with its citations, the engine it ran on ("on this machine" or "sent to
// Claude"), and at most three proposals from the action registry, each a button that only opens the app where the owner
// takes the step. Conversations are kept on this machine, encrypted at rest, and deleted one by one. Voice in and out
// only when the browser does it on this device (on-device recognition, local voices); otherwise the buttons say why.
// Keyboard first: Enter sends, Shift+Enter is a new line, Alt+L toggles "stays on this machine", Alt+1/2/3 pick the
// engine, Alt+N starts a new conversation, ArrowUp in an empty box recalls the last question, Escape stops reading.
/* global window, document */
"use strict";
(function () {
  var ENGINES = [["auto", "Auto"], ["claude", "Claude"], ["local", "Local AI"]];
  function store(k, v) { try { if (v === undefined) return window.localStorage.getItem("purser.ask." + k); window.localStorage.setItem("purser.ask." + k, v); } catch { return null; } return null; }

  // ---- Voice, on this device only ----------------------------------------------------------------------------
  function voiceIn(cb) {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR || typeof SR.available !== "function") return cb(null, "This browser has no on-device speech recognition; Purser never sends your voice to a cloud service.");
    var lang = document.documentElement.lang || "en-US";
    SR.available({ langs: [lang], processLocally: true }).then(function (s) { cb(s === "available" ? SR : null, s === "available" ? "" : "On-device speech recognition is not installed for " + lang + "."); }, function () { cb(null, "On-device speech recognition is not available."); });
  }
  function localVoice() { var ss = window.speechSynthesis; if (!ss) return null; var v = ss.getVoices().filter(function (x) { return x.localService; }); return v[0] || null; }

  function mountAsk(box, k) {
    var h = k.h, ui = k.ui, call = k.call, peek = k.peek, go = k.go, icon = k.icon;
    var engine = store("engine") || "auto", stayLocal = store("stay") === "1", conv = null, busy = false, lastQ = "", recog = null;
    var list = h("div", { cls: "ak-list", role: "list" }), log = h("div", { cls: "ak-log", "aria-live": "polite" });
    var q = h("textarea", { cls: "ak-q", rows: "3", placeholder: "Ask about this machine, the vault, an approval or your notes…", "aria-label": "Question" });
    var seg = h("div", { cls: "ak-seg", role: "radiogroup", "aria-label": "Model" }), stay = ui("pick", "", function () { setStay(!stayLocal); }, { cls: "ak-stay", role: "switch" });
    var mic = ui("pick", [icon("ask"), "Speak"], function () { listen(); }, { cls: "ak-ghost", title: "Dictate, recognised on this device only (checked when you press it)" });
    var send = k.act("call.ask.send", function () { ask(); }, { primary: true, label: "Ask" });
    var sealed = h("span", { cls: "ak-sealed" });
    ENGINES.forEach(function (e, i) { seg.appendChild(ui("pick", e[1], function () { setEngine(e[0]); }, { cls: "ak-opt", role: "radio", "data-engine": e[0], title: "Alt+" + (i + 1) })); });

    box.appendChild(h("div", { cls: "ak" },
      h("aside", { cls: "ak-side" }, h("div", { cls: "ak-sidehead" }, h("b", { text: "Conversations" }), ui("pick", "New", function () { newConv(); }, { cls: "ak-ghost", title: "Alt+N" })), sealed, list,
        k.act("call.ask.forget", function () { if (window.confirm("Forget every conversation on this machine?")) call("ask.forget", { id: "all" }, function () { newConv(); loadList(); }); }, { label: "Forget all" })),
      h("section", { cls: "ak-main" },
        h("div", { cls: "ak-rule" }, icon("security"), h("span", { text: "AI never approves, pays or changes a limit. Private data goes only to Local AI. Answers are text; a proposal only opens the app where you act." })),
        h("div", { cls: "ak-bar" }, seg, stay), log,
        h("div", { cls: "ak-compose" }, q, h("div", { cls: "ak-row" }, h("span", { cls: "ak-keys", text: "Enter to ask · Shift+Enter new line · Alt+L stays here · Alt+1/2/3 model" }), h("div", { cls: "ak-row" }, mic, send))))));

    function setEngine(e) { engine = e; store("engine", e); paintBar(); }
    function setStay(v) { stayLocal = v; store("stay", v ? "1" : "0"); paintBar(); }
    function paintBar() {
      Array.prototype.forEach.call(seg.children, function (b) { var on = b.getAttribute("data-engine") === engine; b.setAttribute("aria-checked", on ? "true" : "false"); b.className = "ak-opt" + (on ? " on" : ""); });
      stay.setAttribute("aria-checked", stayLocal ? "true" : "false"); stay.className = "ak-stay" + (stayLocal ? " on" : ""); stay.textContent = "";
      stay.appendChild(h("i", { cls: "ak-dot" })); stay.appendChild(document.createTextNode(stayLocal ? "Stays on this machine" : "May use Claude when nothing is private"));
      stay.title = "Alt+L. On: every question is answered by Local AI or not at all.";
    }
    // EU AI Act Art. 50 (21 Dec 2026): each answer says, to the person, that an AI wrote it ("AI answer"), and, for machines,
    // carries data-ai-generated="true" on its element (finishTurn), as Purser's other pages do (src/lib/aiMark.ts).
    function badge(eng, isPrivate) { return h("span", { cls: "ak-badge " + (eng === "local" ? "here" : "out"), text: "AI answer · " + (eng === "local" ? "on this machine" + (isPrivate ? " · private" : "") : "sent to Claude") }); }

    function turnView(t) {
      var a = h("div", { cls: "ak-a" }), body = h("div", { cls: "ak-text", text: t.a || "" }), meta = h("div", { cls: "ak-meta" });
      a.appendChild(body); a.appendChild(meta);
      var el = h("div", { cls: "ak-turn" }, h("div", { cls: "ak-you", text: t.q }), a);
      log.appendChild(el); log.scrollTop = log.scrollHeight;
      return { el: el, body: body, meta: meta, a: a };
    }
    function finishTurn(v, ans, why, isPrivate) {
      v.body.textContent = ans.text; v.meta.textContent = ""; v.a.setAttribute("data-ai-generated", "true");
      v.meta.appendChild(badge(ans.engine, isPrivate)); v.meta.appendChild(h("span", { cls: "faint", text: ans.model + (ans.perSecond ? " · " + Number(ans.perSecond).toFixed(1) + " tokens/s" : "") + (why ? " · " + why : "") }));
      var say = localVoice(); v.meta.appendChild(ui("pick", "Read aloud", function () { speak(ans.text); }, { cls: "ak-ghost", disabled: !say, title: say ? "With " + say.name + ", on this machine" : "No local voice on this machine; nothing is sent to read it aloud." }));
      if (ans.citations && ans.citations.length) v.a.appendChild(h("div", { cls: "ak-cites" }, h("span", { cls: "faint", text: "From your notes:" }), ans.citations.map(function (c) { return ui("cite", [icon("kb"), c.replace(/\.md$/, "")], function () { go("kb", encodeURIComponent(c)); }, { cls: "cite", title: "Open " + c }); })));
      if (ans.proposals && ans.proposals.length) v.a.appendChild(h("div", { cls: "ak-props" }, h("span", { cls: "faint", text: "Proposed (you decide):" }), ans.proposals.map(function (p) { return ui("pick", [icon(p.app), p.label], function () { go(p.app); }, { cls: "ak-prop", title: p.hint + " · opens " + p.app + "; nothing runs from here" }); })));
      if (ans.refused && ans.refused.length) v.a.appendChild(h("div", { cls: "faint ak-small", text: "Not offered: " + ans.refused.map(function (r) { return r.id + " (" + r.why + ")"; }).join("; ") }));
      if (ans.flagged && ans.flagged.length) v.a.appendChild(h("div", { cls: "ak-flag", text: "Flagged: " + ans.flagged.join(", ") }));
    }
    function speak(text) { var v = localVoice(); if (!v) return; window.speechSynthesis.cancel(); var u = new window.SpeechSynthesisUtterance(text.replace(/\[\[|\]\]/g, "")); u.voice = v; window.speechSynthesis.speak(u); }

    function ask() {
      var text = q.value.trim(); if (!text || busy) return; busy = true; lastQ = text; q.value = "";
      if (send) send.disabled = true;
      var v = turnView({ q: text, a: "" }); v.a.classList.add("streaming"); v.meta.appendChild(h("span", { cls: "faint", text: "Routing…" }));
      call("ask.send", { question: text, engine: engine, stayLocal: stayLocal, conversation: conv || undefined }, function (r) {
        if (!r.ok) { busy = false; if (send) send.disabled = false; v.a.classList.remove("streaming"); v.body.textContent = r.message || "Not answered."; v.meta.textContent = ""; v.meta.appendChild(h("span", { cls: "ak-badge none", text: r.code === "private" ? "kept on this machine: not sent" : "not answered" })); return; }
        var d = r.data, shown = 0; v.meta.textContent = ""; v.meta.appendChild(badge(d.engine, d.private)); v.meta.appendChild(h("span", { cls: "faint", text: d.model + " · " + d.why }));
        (function poll() {
          peek("ask.poll", { stream: d.stream, from: shown }, function (p) {
            if (!p || !p.ok) { busy = false; if (send) send.disabled = false; v.a.classList.remove("streaming"); return; }
            var x = p.data; if (x.delta) { v.body.textContent += x.delta; shown = x.length; log.scrollTop = log.scrollHeight; }
            if (!x.done) return window.setTimeout(poll, 160);
            busy = false; if (send) send.disabled = false; v.a.classList.remove("streaming");
            if (x.error) { v.body.textContent = x.error; return; }
            if (x.conversation) conv = x.conversation;
            finishTurn(v, x.answer, d.why, d.private); loadList();
          });
        })();
      });
    }

    function newConv() { conv = null; log.textContent = ""; log.appendChild(h("p", { cls: "faint ak-empty", text: "A new conversation. Ask about this machine, your notes or an approval; private questions stay here." })); q.focus(); paintList(); }
    var convs = [];
    function paintList() {
      list.textContent = "";
      if (!convs.length) list.appendChild(h("p", { cls: "faint ak-small", text: "Nothing kept yet." }));
      convs.forEach(function (c) {
        var row = h("div", { cls: "ak-item" + (c.id === conv ? " on" : ""), role: "listitem" },
          ui("pick", [c.private ? icon("lock") : null, h("span", { text: c.title })], function () { openConv(c.id); }, { cls: "ak-open", title: c.turns + " turns · " + c.engines.join(", ") + " · " + c.at.slice(0, 16).replace("T", " ") }),
          k.act("call.ask.forget", function () { call("ask.forget", { id: c.id }, function () { if (conv === c.id) newConv(); loadList(); }); }, { label: "Forget" }));
        list.appendChild(row);
      });
    }
    function loadList() { peek("ask.history", {}, function (r) { if (!r || !r.ok) { sealed.textContent = r && r.message ? r.message : ""; return; } convs = r.data.conversations || []; sealed.textContent = r.data.sealed ? "Kept on this machine, encrypted at rest" : "Kept on this machine (no history key yet)"; paintList(); }); }
    function openConv(id) {
      peek("ask.history", { id: id }, function (r) {
        if (!r || !r.ok) return; conv = id; log.textContent = "";
        r.data.conversation.turns.forEach(function (t) { var v = turnView(t); finishTurn(v, { text: t.a, engine: t.engine, model: t.model, citations: t.citations, proposals: t.proposals, flagged: t.flagged }, t.at.slice(0, 16).replace("T", " "), t.private); });
        paintList();
      });
    }
    // The on-device check runs when the person presses Speak, not when the page opens: asking the browser for its
    // speech models at load has crashed headless Chromium's renderer, and a page must never fall over for a microphone.
    function listen() {
      if (!recog) { voiceIn(function (SR, why) { recog = SR; mic.disabled = !SR; mic.title = SR ? "Dictate, recognised on this device" : why; if (SR) listen(); }); return; }
      var Recog = recog, r = new Recog(); r.processLocally = true; r.lang = document.documentElement.lang || "en-US"; r.interimResults = true;
      mic.classList.add("on"); r.onresult = function (e) { var s = ""; for (var i = 0; i < e.results.length; i++) s += e.results[i][0].transcript; q.value = s; };
      r.onend = function () { mic.classList.remove("on"); q.focus(); }; r.start();
    }

    q.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(); }
      else if (e.key === "ArrowUp" && !q.value && lastQ) { e.preventDefault(); q.value = lastQ; }
    });
    box.addEventListener("keydown", function (e) {
      if (e.altKey && (e.key === "l" || e.key === "L")) { e.preventDefault(); setStay(!stayLocal); }
      else if (e.altKey && /^[123]$/.test(e.key)) { e.preventDefault(); setEngine(ENGINES[Number(e.key) - 1][0]); }
      else if (e.altKey && (e.key === "n" || e.key === "N")) { e.preventDefault(); newConv(); }
      else if (e.key === "Escape" && window.speechSynthesis) window.speechSynthesis.cancel();
    });
    paintBar(); newConv(); loadList(); window.setTimeout(function () { q.focus(); }, 0);
  }

  // ---- Local AI's model manager --------------------------------------------------------------------------------
  function mountModels(box, k) {
    var h = k.h, call = k.call, peek = k.peek;
    var wrap = h("section", { cls: "sc-card ak-mm" }), head = h("div", { cls: "ak-mmhead" }), rows = h("div", { cls: "ak-mmrows" });
    wrap.appendChild(h("div", { cls: "sc-h", text: "MODEL MANAGER · PIN, VERIFIED, FIT, SPEED" })); wrap.appendChild(head); wrap.appendChild(rows);
    wrap.appendChild(h("p", { cls: "faint ak-small", text: "Routing rule: a question that holds private data, or reads a private note, goes only to a local model that matches its pinned SHA-256; without one it is not sent at all." }));
    box.appendChild(wrap);
    var V = { match: ["ok", "verified"], mismatch: ["bad", "hash does not match: refused"], changed: ["warn", "changed since verified"], never: ["off", "not verified"] };
    function paint(d) {
      head.textContent = ""; head.appendChild(h("span", { text: d.machine.name + " · " + (d.mem.totalGb !== null ? d.mem.totalGb + " GB in all" : "memory unknown") + (d.mem.availGb !== null ? ", " + d.mem.availGb + " GB free" : "") + " · " + d.machine.gpu + (d.sample ? " · sample" : "") }));
      rows.textContent = "";
      d.models.forEach(function (m) {
        var v = V[m.verified] || V.never;
        rows.appendChild(h("div", { cls: "ak-mrow" + (m.running ? " run" : "") },
          h("div", null, h("b", { text: m.name }), h("div", { cls: "faint ak-small", text: (m.installed ? "installed · " : "not here · ") + m.sizeGb + " GB file · needs " + m.ramGb + " GB" })),
          h("code", { cls: "ak-pin", title: "sha256 " + m.sha256 + "\n" + m.repo + " @ " + m.commit, text: m.commit.slice(0, 10) + " · " + m.sha256.slice(0, 12) + "…" }),
          h("span", { cls: "ak-badge " + v[0], text: v[1], title: m.why || (m.verifiedAt ? "verified " + m.verifiedAt.slice(0, 16).replace("T", " ") : "") }),
          h("span", { cls: "ak-badge " + (m.fit.verdict === "fits" ? "ok" : m.fit.verdict === "tight" ? "warn" : "bad"), text: m.fit.verdict.replace("_", " "), title: m.fit.says }),
          h("span", { cls: "ak-speed", text: m.bestPerSecond !== null ? m.bestPerSecond + " tok/s" : "no benchmark", title: m.lastBench ? "last: " + m.lastBench.perSecond + " tok/s, " + m.lastBench.tokens + " tokens in " + m.lastBench.seconds + " s" : "" }),
          h("div", { cls: "ak-row" },
            m.installed ? k.act("call.ai.verify", function (b) { b.disabled = true; call("ai.verify", { model: m.id }, function () { b.disabled = false; load(); }); }, { label: "Verify" }) : null,
            m.admitted ? k.act("call.ai.bench", function (b) { b.disabled = true; call("ai.bench", { model: m.id }, function () { b.disabled = false; load(); }); }, { label: "Benchmark" }) : null)));
      });
    }
    function load() { peek("ai.models", {}, function (r) { if (r && r.ok) paint(r.data); }); }
    load();
  }

  window.PurserAsk = { mount: mountAsk };
  window.PurserModels = { mount: mountModels };
})();
