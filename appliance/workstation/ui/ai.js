// Purser Local AI: Qwen3 on this machine (src/llm.ts). The pinned models with what each needs against the memory free,
// fetched only after the PIN and key; one runs at a time on 127.0.0.1. A chat whose answers never leave the machine,
// and the advisor: a fresh scan read by the model, which proposes the next steps (signed ML-DSA-65; it runs nothing).
/* global window, requestAnimationFrame */
"use strict";
(function () {
  function fit(c) { var r = (window.__purserBox ? window.__purserBox(c) : c.getBoundingClientRect()), d = window.devicePixelRatio || 1; if (c.width !== Math.round(r.width * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); } var g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); return { g: g, W: r.width, H: r.height }; }
  function mount(box, k) {
    var h = k.h, ui = k.ui, call = k.call, st = null, thinking = false, seen = false, last = 0, energy = 0, history = [];
    var core = h("canvas", { cls: "ai-core", role: "img", "aria-label": "The local model" }), coreTxt = h("div", { cls: "ai-coretxt" }), cards = h("div", { cls: "ai-models" });
    var log = h("div", { cls: "ai-log" }), q = h("textarea", { cls: "fg-in ai-q", placeholder: "Ask the local model. It runs on this machine; nothing leaves it.", "aria-label": "Question" }), send = ui("pick", "Ask", function () { ask(); }, { cls: "sc-run" });
    var adv = h("div", { cls: "ai-adv" });
    box.appendChild(h("div", { cls: "ai" },
      h("section", { cls: "sc-hero ai-hero" }, h("div", { cls: "ai-corewrap" }, core, coreTxt), h("div", null, h("div", { cls: "sc-h", text: "MODELS · PINNED BY COMMIT AND SHA-256" }), cards)),
      h("div", { cls: "sk-grid" },
        h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "CHAT · ON THIS MACHINE" }), log, h("div", { cls: "ai-ask" }, q, send)),
        h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "ADVISOR · NEXT STEPS FROM A FRESH SCAN" }), adv))));
    q.addEventListener("keydown", function (e) { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) ask(); });
    function running() { return st && st.models.filter(function (m) { return m.armed || m.running; })[0]; }
    function draw(t) {
      var f = fit(core), g = f.g, W = f.W, H = f.H, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 10, on = !!running() && st.server, dt = last ? Math.min(0.1, (t - last) / 1000) : 0; last = t;
      energy += ((thinking ? 1 : on ? 0.35 : 0.05) - energy) * (1 - Math.pow(0.9, dt * 60)); g.clearRect(0, 0, W, H);
      for (var i = 0; i < 4; i++) { var rr = R * (0.45 + i * 0.17), sp = (i % 2 ? -1 : 1) * (0.15 + energy * 0.9) * (1 + i * 0.3), a0 = (t / 1000) * sp; g.strokeStyle = "rgba(124,196,255," + (0.1 + energy * 0.25) + ")"; g.lineWidth = 1; g.setLineDash([2 + i * 2, 6 + i * 3]); g.beginPath(); g.arc(cx, cy, rr, a0, a0 + Math.PI * 2); g.stroke(); g.setLineDash([]);
        for (var j = 0; j < 3 + i; j++) { var a = a0 * 1.3 + j * (Math.PI * 2 / (3 + i)); g.fillStyle = i % 2 ? "#2dd4bf" : "#7cc4ff"; g.globalAlpha = 0.3 + energy * 0.7; g.beginPath(); g.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 1.6 + energy * 1.4, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1; } }
      var gr = g.createRadialGradient(cx, cy, 0, cx, cy, R * 0.4); gr.addColorStop(0, "rgba(124,196,255," + (0.25 + energy * 0.5) + ")"); gr.addColorStop(1, "rgba(124,196,255,0)"); g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, R * 0.4, 0, Math.PI * 2); g.fill();
      g.strokeStyle = on ? "#7cc4ff" : "#5b6b8c"; g.lineWidth = 1.5; g.beginPath(); g.arc(cx, cy, R * 0.22 * (1 + 0.05 * Math.sin(t / (thinking ? 120 : 600))), 0, Math.PI * 2); g.stroke();
    }
    var still = !!(window.__purserMotion && window.__purserMotion.reduced()) || (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches); // reduced motion: a still picture, redrawn once a second
    function frame(t) { if (box.isConnected) seen = true; else if (seen) return; if (still) { energy = thinking ? 1 : running() && st.server ? 0.35 : 0.05; last = 0; draw(0); window.setTimeout(function () { requestAnimationFrame(frame); }, 1000); return; } draw(t); requestAnimationFrame(frame); }
    function paint() {
      var run = running(); coreTxt.textContent = ""; coreTxt.appendChild(h("b", { text: run ? run.name : "No model running" })); coreTxt.appendChild(h("span", { text: (run ? (run.running ? (st.server ? "loaded on 127.0.0.1 · stops after 15 min idle" : "loading: checking its SHA-256") : "armed · loads when you ask · 0 memory now") : "off · arm one below") + (st.memAvailableGb !== null ? " · " + st.memAvailableGb + " GB free" : "") + (st.sample ? " · sample" : "") }));
      cards.textContent = ""; st.models.forEach(function (m) {
        var fits = st.memAvailableGb === null || st.memAvailableGb >= m.ramGb || m.running, s = h("s"); s.style.width = Math.min(100, 100 * m.ramGb / 32) + "%";
        var state = m.running ? "loaded" : m.armed ? "armed" : m.fetching ? "fetching" : m.present ? "here" : "not fetched";
        cards.appendChild(h("div", { cls: "ai-m " + state.replace(" ", "-") + (fits ? "" : " tight") },
          h("div", { cls: "row", style: "justify-content:space-between" }, h("b", { text: m.name }), h("span", { cls: "ai-chip", text: state })),
          h("span", { cls: "faint", text: m.note }),
          h("div", { cls: "ai-ram" }, h("span", { text: "needs " + m.ramGb + " GB" }), h("i", null, s), h("span", { text: m.sizeGb + " GB file" })),
          h("code", { cls: "ai-pin", title: m.sha256, text: m.repo + " @ " + m.commit.slice(0, 10) + " · sha256 " + m.sha256.slice(0, 12) + "…" }),
          h("div", { cls: "row", style: "gap:8px" }, !m.present && !m.fetching ? ui("pick", "Fetch (PIN and key)", function () { call("llm.fetch", { model: m.id }, load); }, { cls: "sc-ghost" }) : null, m.present && !m.armed && !m.running ? ui("pick", "Arm (loads on demand)", function () { call("llm.start", { model: m.id }, load); }, { cls: "sc-ghost" }) : null, m.armed || m.running ? ui("pick", "Turn off", function () { call("llm.stop", {}, load); }, { cls: "sc-ghost" }) : null, !fits ? h("span", { cls: "ai-warn", text: "not enough memory free now" }) : null)));
      });
      adv.textContent = ""; var a = st.advisor;
      if (a) { adv.appendChild(h("div", { cls: "ai-advhead" }, h("span", { text: a.model + " · " + a.at.slice(0, 16).replace("T", " ") + " UTC · scan score " + a.score }), a.signature ? h("span", { cls: "ai-sig", text: "signed " + a.signature.algorithm }) : null)); a.advice.split("\n").filter(Boolean).forEach(function (l) { adv.appendChild(h("p", { cls: /^\d+\./.test(l) ? "ai-step" : "faint", text: l })); }); }
      else adv.appendChild(h("p", { cls: "faint", text: "No advice yet. While a model runs, the advisor reads a fresh scan every 6 hours; or ask now." }));
      adv.appendChild(ui("pick", "Ask the advisor now", function () { thinking = true; call("advisor.run", {}, function () { thinking = false; load(); }); }, { cls: "sc-ghost" }));
      adv.appendChild(h("p", { cls: "faint ai-foot", text: "The advisor proposes; it runs nothing. Each step is yours to take, in the app it names." }));
    }
    function bubble(role, text, meta) { log.appendChild(h("div", { cls: "ai-b " + role }, h("p", { text: text }), meta ? h("span", { cls: "faint", text: meta }) : null)); log.scrollTop = log.scrollHeight; }
    function ask() {
      var text = q.value.trim(); if (!text || thinking) return; q.value = ""; history.push({ role: "user", content: text }); bubble("user", text); thinking = true; send.disabled = true;
      call("llm.chat", { messages: history.slice(-12) }, function (r) { thinking = false; send.disabled = false; if (r && r.ok) { history.push({ role: "assistant", content: r.data.text }); bubble("model", r.data.text, (r.data.tokens || "?") + " tokens" + (r.data.perSecond ? " · " + r.data.perSecond.toFixed(1) + " tokens/s" : "") + " · on this machine"); } else bubble("model", (r && r.message) || "The local model did not answer. Start one above."); });
    }
    function load() { call("llm.status", {}, function (r) { if (r && r.ok) { st = r.data; paint(); } }); }
    load(); requestAnimationFrame(frame);
    var timer = window.setInterval(function () { if (seen && !box.isConnected) return window.clearInterval(timer); load(); }, 5000);
  }
  window.PurserAI = { mount: mount };
})();
