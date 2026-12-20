// Purser Observability (ROADMAP-AGENTS P4; ROADMAP P3 Developer): see and inspect everything, keyboard first.
// Traces: every agent run as OpenTelemetry GenAI spans (invoke_agent, chat, execute_tool) with Purser's code checks as
// spans, searched and filtered, a waterfall on a canvas, and the drill-down to the ledger rows behind it. Requests:
// purser-desk's own log (method, route, status, duration; never a body). Doctor: every `purser doctor` result kept.
// Services: Purser's units and their restarts. Resources: CPU, memory, GPU, battery and the desk's own, read every few
// seconds while on screen. Export: OTLP JSON to a file you name, scrubbed; a collector only when you configured one.
//
// createElement and textContent only: a span name, a summary or a route is text, never markup. Long lists draw only
// the rows in view (virtualised), charts and the waterfall are canvases redrawn in one animation frame, and every
// poll stops when the view is gone or the window is hidden.
/* global window, document, requestAnimationFrame */
"use strict";
(function () {
  var VIEWS = [["traces", "Traces", "observe.traces"], ["requests", "Requests", "observe.requests"], ["doctor", "Doctor", "observe.doctor"], ["services", "Services", "observe.services"], ["resources", "Resources", "observe.resources"], ["export", "Export", "observe.export"]];
  var POLL = { traces: 5000, requests: 3000, doctor: 0, services: 10000, resources: 3000, export: 0 };
  var COL = { agent: "#7cc4ff", chat: "#a78bfa", tool: "#2dd4bf", check: "#94a3b8", refuse: "#f87171", running: "#f5b544" };
  var ROW = 28;

  function fit(c) { var r = (window.__purserBox ? window.__purserBox(c) : c.getBoundingClientRect()), d = window.devicePixelRatio || 1; if (c.width !== Math.round(r.width * d) || c.height !== Math.round(r.height * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); } var g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); return { g: g, W: r.width, H: r.height }; }
  function ms(x) { if (x === null || x === undefined) return "—"; return x < 1000 ? Math.round(x) + " ms" : x < 120000 ? (x / 1000).toFixed(1) + " s" : Math.round(x / 60000) + " min"; }
  function ago(iso) { var t = typeof iso === "number" ? iso : Date.parse(iso); if (!isFinite(t)) return "—"; var s = Math.round((Date.now() - t) / 1000); return s < 60 ? s + " s ago" : s < 3600 ? Math.round(s / 60) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " d ago"; }
  function lvl(o) { return o === "done" || o === "ok" ? "ok" : o === "running" || o === "warn" ? "warn" : o === "failed" || o === "refused" || o === "bad" ? "bad" : "off"; }

  /** A list that draws only the rows in view: fixed row height, a spacer for the scroll height. */
  function vlist(h, rowFn, height) {
    var outer = h("div", { cls: "ob-vl", tabindex: "-1", style: "height:" + height + "px" }), spacer = h("div", { cls: "ob-vl-sp" }), win = h("div", { cls: "ob-vl-win" }), items = [], queued = false;
    outer.appendChild(spacer); spacer.appendChild(win);
    function draw() { queued = false; var top = outer.scrollTop, from = Math.max(0, Math.floor(top / ROW) - 6), to = Math.min(items.length, Math.ceil((top + height) / ROW) + 6); spacer.style.height = items.length * ROW + "px"; win.style.transform = "translateY(" + from * ROW + "px)"; win.textContent = ""; for (var i = from; i < to; i++) win.appendChild(rowFn(items[i], i)); }
    function soon() { if (!queued) { queued = true; requestAnimationFrame(draw); } }
    outer.addEventListener("scroll", soon, { passive: true });
    return { el: outer, set: function (xs) { items = xs || []; soon(); }, redraw: soon, reveal: function (i) { var y = i * ROW; if (y < outer.scrollTop) outer.scrollTop = y; else if (y + ROW > outer.scrollTop + height) outer.scrollTop = y + ROW - height; soon(); } };
  }

  function mount(box, k) {
    var h = k.h, ui = k.ui, call = k.call, peek = k.peek || k.call;
    var first = String(k.sub || "").split("/")[0];
    var tab = VIEWS.some(function (v) { return v[0] === first; }) ? first : "traces", seen = false, lastPoll = {}, live = true;
    var state = { traces: null, sel: 0, span: 0, requests: null, doctor: null, services: null, res: null, hist: { cpu: [], mem: [], gpu: [], bat: [] }, query: { q: "" } };
    var bar = h("div", { cls: "ob-tabs", role: "tablist", "aria-label": "Observability views" }), pane = h("div", { cls: "ob-pane" }), keys = h("div", { cls: "ob-keys faint", text: "Keys: 1–6 views · / search · j k or ↑ ↓ runs · Enter spans · [ ] span · r refresh · l live · e export" });
    box.appendChild(h("div", { cls: "ob" }, bar, keys, pane));

    // Each view's tab is its registry action, so the command palette (Ctrl+K) reaches every view by name.
    VIEWS.forEach(function (v, i) {
      var b = k.act ? k.act("call." + v[2], function () { show(v[0]); }, { label: (i + 1) + "  " + v[1] }) : ui("pick", v[1], function () { show(v[0]); });
      if (b) { b.classList.add("ob-tab"); b.setAttribute("role", "tab"); b.setAttribute("data-view", v[0]); bar.appendChild(b); }
    });
    function paintTabs() { bar.querySelectorAll(".ob-tab").forEach(function (b) { var on = b.getAttribute("data-view") === tab; b.classList.toggle("on", on); b.setAttribute("aria-selected", on ? "true" : "false"); }); }
    function show(v) { tab = v; paintTabs(); build(); poll(true); }

    // ---------- Traces
    var T = {};
    function buildTraces() {
      T.find = h("input", { type: "search", cls: "ob-in", placeholder: "Search runs: agent, tool, reason, model, run id", "aria-label": "Search runs", value: state.query.q || "" });
      T.outcome = h("select", { cls: "ob-in sm", "aria-label": "Outcome" }); ["", "done", "failed", "refused", "running"].forEach(function (o) { T.outcome.appendChild(h("option", { value: o, text: o || "Any outcome" })); }); T.outcome.value = state.query.outcome || "";
      T.refusals = h("input", { type: "checkbox", "aria-label": "Only runs with a refused check" }); T.refusals.checked = !!state.query.refusals;
      T.money = h("input", { type: "checkbox", "aria-label": "Only money-path agents" }); T.money.checked = !!state.query.money;
      T.liveBox = h("input", { type: "checkbox", "aria-label": "Live tail" }); T.liveBox.checked = live;
      var apply = function () { state.query = { q: T.find.value.slice(0, 80) }; if (T.outcome.value) state.query.outcome = T.outcome.value; if (T.refusals.checked) state.query.refusals = true; if (T.money.checked) state.query.money = true; state.sel = 0; poll(true); };
      var timer = null; T.find.addEventListener("input", function () { window.clearTimeout(timer); timer = window.setTimeout(apply, 160); });
      [T.outcome, T.refusals, T.money].forEach(function (x) { x.addEventListener("change", apply); });
      T.liveBox.addEventListener("change", function () { live = T.liveBox.checked; });
      T.count = h("span", { cls: "faint mono" });
      T.list = vlist(h, traceRow, 520);
      T.head = h("div", { cls: "ob-head" }); T.wf = h("canvas", { cls: "ob-wf", role: "img", "aria-label": "Waterfall of the selected run's spans" }); T.span = h("div", { cls: "ob-span" }); T.ledger = h("div", { cls: "ob-ledger" });
      T.groups = h("table", { cls: "ob-table" }); T.metrics = h("table", { cls: "ob-table" }); T.note = h("p", { cls: "faint ob-note" });
      T.wf.addEventListener("click", function (e) { var r = T.wf.getBoundingClientRect(), i = Math.floor((e.clientY - r.top - 24) / 22); var t = state.traces && state.traces.selected; if (t && i >= 0 && i < t.spans.length) { state.span = i; drawWaterfall(); paintSpan(); } });
      pane.appendChild(h("div", { cls: "ob-filters" }, T.find, T.outcome, h("label", { cls: "ob-chk" }, T.refusals, "Refusals"), h("label", { cls: "ob-chk" }, T.money, "Money path"), h("label", { cls: "ob-chk" }, T.liveBox, "Live"), T.count));
      pane.appendChild(h("div", { cls: "ob-split" }, h("section", { cls: "sc-card ob-runs" }, h("div", { cls: "ob-th" }, h("span", { text: "Agent" }), h("span", { text: "Outcome" }), h("span", { text: "Duration" }), h("span", { text: "Tokens" }), h("span", { text: "Started" })), T.list.el),
        h("section", { cls: "sc-card ob-detail" }, T.head, T.wf, T.span, h("div", { cls: "sc-h", text: "LEDGER ROWS (THE RECORD BEHIND THIS TRACE)" }), T.ledger)));
      pane.appendChild(h("div", { cls: "ob-split even" }, h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "ERRORS, GROUPED" }), T.groups), h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "PER AGENT, FROM SPANS" }), T.metrics)));
      pane.appendChild(T.note);
      paintTraces();
    }
    function traceRow(t, i) {
      var r = h("div", { cls: "ob-row" + (i === state.sel ? " on" : ""), role: "option", "aria-selected": i === state.sel ? "true" : "false", on: { click: function () { state.sel = i; state.span = 0; loadSelected(t.run_id); T.list.redraw(); } } },
        h("span", { cls: "ob-agent" }, h("i", { cls: "dot " + lvl(t.outcome) }), h("b", { text: t.agent }), t.money_path ? h("em", { cls: "tag", text: "money" }) : null),
        h("span", { text: t.outcome + (t.reason ? " · " + t.reason : "") + (t.refusals ? " · " + t.refusals + " refused" : "") }), h("span", { cls: "mono", text: t.outcome === "running" ? "running" : ms(t.duration_ms) }), h("span", { cls: "mono", text: t.tokens === null ? "—" : String(t.tokens) }), h("span", { cls: "faint", text: ago(t.start_ms) }));
      return r;
    }
    function paintTraces() {
      if (tab !== "traces" || !T.list) return; var d = state.traces; if (!d) return;
      T.count.textContent = d.traces.length + " of " + d.total + " runs" + (d.sample ? " · sample" : "");
      T.list.set(d.traces);
      paintSelected();
      T.groups.textContent = ""; T.groups.appendChild(h("tr", null, h("th", { text: "Signature" }), h("th", { text: "Count" }), h("th", { text: "First" }), h("th", { text: "Last" })));
      d.groups.slice(0, 30).forEach(function (g) { T.groups.appendChild(h("tr", { cls: "ob-click", on: { click: function () { loadSelected(g.example_run); } } }, h("td", null, h("i", { cls: "dot " + lvl(g.outcome) }), h("span", { text: g.agent + " · " + g.outcome + " · " + (g.reason || "") })), h("td", { cls: "mono", text: String(g.count) }), h("td", { cls: "faint", text: ago(g.first) }), h("td", { cls: "faint", text: ago(g.last) }))); });
      if (!d.groups.length) T.groups.appendChild(h("tr", null, h("td", { cls: "faint", text: "No failed or refused runs." })));
      T.metrics.textContent = ""; T.metrics.appendChild(h("tr", null, ["Agent", "Runs", "Failed", "Refused", "p50", "p95", "Tokens"].map(function (x) { return h("th", { text: x }); })));
      d.metrics.slice(0, 40).forEach(function (m) { T.metrics.appendChild(h("tr", null, h("td", { text: m.agent }), h("td", { cls: "mono", text: String(m.runs) }), h("td", { cls: "mono", text: String(m.failed) }), h("td", { cls: "mono", text: String(m.refused) }), h("td", { cls: "mono", text: ms(m.p50_ms) }), h("td", { cls: "mono", text: ms(m.p95_ms) }), h("td", { cls: "mono", text: String(m.tokens) }))); });
      T.note.textContent = "OpenTelemetry semantic conventions " + d.semconv + " (GenAI). The run's span has the ledger's times; its steps are placed in ledger order across the run, because the ledger records no step times. Ledger: " + d.ledger.rows + " rows, chain " + (d.ledger.verified ? "verified" : "BROKEN (" + (d.ledger.problem || "") + ")") + (d.ledger.refused ? ", " + d.ledger.refused + " lines refused as malformed" : "") + ".";
    }
    function paintSelected() {
      var t = state.traces && state.traces.selected; T.head.textContent = ""; T.span.textContent = ""; T.ledger.textContent = "";
      if (!t) { T.head.appendChild(h("p", { cls: "faint", text: "No run matches. Agents' runs appear here as they are written to the ledger." })); drawWaterfall(); return; }
      T.head.appendChild(h("div", { cls: "ob-title" }, h("i", { cls: "dot " + lvl(t.outcome) }), h("b", { text: t.agent }), h("span", { cls: "mono faint", text: t.run_id }), h("span", { cls: "tag", text: t.outcome })));
      T.head.appendChild(h("div", { cls: "ob-facts" }, [["Trace", t.trace_id], ["Model", t.model || "none"], ["Duration", t.outcome === "running" ? "running" : ms(t.duration_ms)], ["Tokens", t.tokens === null ? "—" : String(t.tokens)], ["Cost estimate", t.cost_estimate_cents === null ? "—" : t.cost_estimate_cents + " ¢ (estimate, test money)"], ["Trigger", t.trigger], ["Proposals", t.proposals.join(", ") || "none"]].map(function (f) { return h("span", null, h("em", { text: f[0] }), h("b", { cls: "mono", text: f[1] })); })));
      state.span = Math.min(state.span, t.spans.length - 1);
      drawWaterfall(); paintSpan();
      (state.traces.ledger_rows || []).forEach(function (r) {
        // The ledger row as it is written: its summary is text (and may quote a model), shown here only, never as markup.
        T.ledger.appendChild(h("div", { cls: "ob-lrow" }, h("span", { cls: "mono", text: "#" + r.seq + " " + r.event + " · " + r.at }), h("span", { text: r.outcome + (r.reason ? " · " + r.reason : "") }), h("q", { cls: "ob-sum", text: r.summary }), h("span", { cls: "mono faint", text: "prev " + r.prev_sha256.slice(0, 16) + "…" })));
      });
    }
    function paintSpan() {
      var t = state.traces && state.traces.selected; T.span.textContent = ""; if (!t || !t.spans[state.span]) return;
      var s = t.spans[state.span], tb = h("table", { cls: "ob-table attrs" });
      Object.keys(s.attributes).sort().forEach(function (key) { var v = s.attributes[key]; tb.appendChild(h("tr", null, h("td", { cls: "mono " + (key.indexOf("gen_ai.") === 0 ? "ob-genai" : "faint"), text: key }), h("td", { cls: "mono", text: Array.isArray(v) ? v.join(", ") : String(v) }))); });
      T.span.appendChild(h("div", { cls: "ob-title" }, h("b", { text: s.name }), h("span", { cls: "tag", text: s.type }), h("span", { cls: "faint mono", text: s.span_id + " · " + s.timing + " · " + ms(s.end_ms === null ? null : s.end_ms - s.start_ms) + (s.status_message ? " · " + s.status_message : "") })));
      T.span.appendChild(tb);
    }
    function drawWaterfall() {
      if (!T.wf) return; var t = state.traces && state.traces.selected, n = t ? t.spans.length : 0; T.wf.style.height = Math.max(70, 30 + n * 22) + "px";
      requestAnimationFrame(function () {
        var f = fit(T.wf), g = f.g, W = f.W, H = f.H; g.clearRect(0, 0, W, H); if (!t) return;
        var end = t.end_ms === null ? Date.now() : t.end_ms, span = Math.max(1, end - t.start_ms), L = Math.min(260, W * 0.36), X = function (v) { return L + (W - L - 8) * ((v - t.start_ms) / span); };
        g.font = "500 10px ui-monospace, monospace"; g.fillStyle = "rgba(214,226,246,.45)"; g.textAlign = "left"; g.fillText("SPAN", 0, 12);
        for (var q = 0; q <= 4; q++) { var x = L + (W - L - 8) * q / 4; g.strokeStyle = "rgba(148,178,222,.08)"; g.beginPath(); g.moveTo(x, 18); g.lineTo(x, H); g.stroke(); g.textAlign = q === 4 ? "right" : "center"; g.fillText(ms(span * q / 4), x, 12); }
        t.spans.forEach(function (s, i) {
          var y = 24 + i * 22, refuse = s.attributes["purser.check.verdict"] === "refuse", col = refuse ? COL.refuse : s.end_ms === null ? COL.running : COL[s.type] || COL.check;
          if (i === state.span) { g.fillStyle = "rgba(124,196,255,.10)"; g.fillRect(0, y - 3, W, 22); }
          g.fillStyle = refuse ? "#fca5a5" : "rgba(226,234,248,.86)"; g.textAlign = "left"; g.font = (s.type === "agent" ? "600 " : "500 ") + "11px ui-sans-serif, system-ui"; var label = (s.parent_span_id ? "  " : "") + s.name; g.fillText(label.length > 38 ? label.slice(0, 37) + "…" : label, 4, y + 11);
          var x0 = X(s.start_ms), x1 = Math.max(x0 + 2, X(s.end_ms === null ? end : s.end_ms)); g.globalAlpha = s.timing === "placed" ? 0.55 : 0.95; g.fillStyle = col; g.fillRect(x0, y + 2, x1 - x0, 12); g.globalAlpha = 1;
          if (s.timing === "placed") { g.strokeStyle = col; g.setLineDash([3, 2]); g.strokeRect(x0 + 0.5, y + 2.5, x1 - x0 - 1, 11); g.setLineDash([]); }
        });
      });
    }
    function loadSelected(run) { state.query.run = run; poll(true); }

    // ---------- Requests
    var R = {};
    function buildRequests() {
      R.tiles = h("div", { cls: "nt-tiles" }); R.routes = h("table", { cls: "ob-table" }); R.list = vlist(h, function (e) { return h("div", { cls: "ob-row req" }, h("span", { cls: "faint mono", text: e.at.slice(11, 23) }), h("span", { cls: "mono", text: e.method }), h("span", { cls: "mono", text: e.route + (e.call ? " · " + e.call : "") }), h("span", { cls: "mono " + (e.status >= 500 ? "bad-t" : e.status >= 400 ? "warn-t" : ""), text: String(e.status) }), h("span", { cls: "mono", text: ms(e.ms) })); }, 420);
      pane.appendChild(R.tiles); pane.appendChild(h("div", { cls: "ob-split even" }, h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "ROUTES" }), R.routes), h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "NEWEST FIRST · NO BODIES, NO QUERIES" }), R.list.el)));
      paintRequests();
    }
    function paintRequests() {
      var d = state.requests; if (tab !== "requests" || !d || !R.tiles) return; var s = d.stats;
      R.tiles.textContent = ""; [["Requests", s.total, "kept in memory (newest 2000)"], ["Errors", s.errors, "status 400 and up"], ["Last minute", s.per_minute, "requests"], ["Routes", s.routes.length, "distinct shapes"]].forEach(function (t) { R.tiles.appendChild(h("div", { cls: "nt-tile" }, h("span", { text: t[0] }), h("b", { text: String(t[1]) }), h("em", { text: t[2] }))); });
      R.routes.textContent = ""; R.routes.appendChild(h("tr", null, ["Route", "Count", "Errors", "p50", "p95", "Max"].map(function (x) { return h("th", { text: x }); })));
      s.routes.slice(0, 60).forEach(function (r) { R.routes.appendChild(h("tr", null, h("td", { cls: "mono", text: r.route }), h("td", { cls: "mono", text: String(r.count) }), h("td", { cls: "mono" + (r.errors ? " warn-t" : ""), text: String(r.errors) }), h("td", { cls: "mono", text: ms(r.p50_ms) }), h("td", { cls: "mono", text: ms(r.p95_ms) }), h("td", { cls: "mono", text: ms(r.max_ms) }))); });
      R.list.set(d.entries);
    }

    // ---------- Doctor
    var D = {};
    function buildDoctor() {
      D.box = h("div");
      pane.appendChild(h("div", { cls: "ob-bar" }, ui("pick", "Run purser doctor now (read-only)", function () { call("observe.doctor", { run: true }, function (r) { if (r && r.ok) { state.doctor = r.data; paintDoctor(); } }); }, { cls: "btn" })));
      pane.appendChild(D.box); paintDoctor();
    }
    function paintDoctor() {
      var d = state.doctor; if (tab !== "doctor" || !D.box) return; D.box.textContent = ""; if (!d) return;
      var strip = h("div", { cls: "ob-strip", "aria-label": "Doctor results, oldest to newest" }); d.history.slice().reverse().forEach(function (e) { strip.appendChild(h("i", { cls: "ob-tick " + lvl(e.overall), title: e.at + " · " + e.overall + " · " + e.summary.ok + " ok, " + e.summary.warn + " warn, " + e.summary.bad + " bad" })); });
      D.box.appendChild(h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "HISTORY · " + d.history.length + " RESULTS" + (d.sample ? " · SAMPLE" : "") }), strip));
      var tb = h("table", { cls: "ob-table" }); tb.appendChild(h("tr", null, ["When", "As", "Overall", "OK", "Warn", "Bad", "Problems"].map(function (x) { return h("th", { text: x }); })));
      d.history.forEach(function (e) { tb.appendChild(h("tr", null, h("td", { cls: "mono", text: e.at.replace("T", " ").slice(0, 19) }), h("td", { text: e.as }), h("td", null, h("i", { cls: "dot " + lvl(e.overall) }), h("span", { text: e.overall })), h("td", { cls: "mono", text: String(e.summary.ok) }), h("td", { cls: "mono", text: String(e.summary.warn) }), h("td", { cls: "mono", text: String(e.summary.bad) }), h("td", { cls: "faint", text: e.problems.map(function (p) { return p.label; }).join(" · ") || "none" }))); });
      if (!d.history.length) tb.appendChild(h("tr", null, h("td", { cls: "faint", text: "No result yet: run purser doctor." })));
      D.box.appendChild(h("section", { cls: "sc-card" }, tb));
      if (d.latest && d.latest.problems.length) { var pl = h("ul", { cls: "ob-fixes" }); d.latest.problems.forEach(function (p) { pl.appendChild(h("li", null, h("i", { cls: "dot " + lvl(p.level) }), h("b", { text: p.label }), h("span", { text: " " + p.detail }), p.fix ? h("code", { text: p.fix }) : null)); }); D.box.appendChild(h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "LATEST PROBLEMS AND THEIR FIXES" }), pl)); }
    }

    // ---------- Services
    var S = {};
    function buildServices() { S.find = h("input", { type: "search", cls: "ob-in", placeholder: "Filter units", "aria-label": "Filter units" }); S.table = h("table", { cls: "ob-table dense" }); S.find.addEventListener("input", paintServices); pane.appendChild(h("section", { cls: "sc-card" }, h("div", { cls: "ob-bar" }, h("div", { cls: "sc-h", text: "PURSER'S UNITS · systemctl show, read-only" }), S.find), S.table)); paintServices(); }
    function paintServices() {
      var d = state.services; if (tab !== "services" || !d || !S.table) return; var q = (S.find.value || "").toLowerCase();
      S.table.textContent = ""; S.table.appendChild(h("tr", null, ["Unit", "Scope", "State", "Restarts", "Since", "PID", "Memory", "CPU"].map(function (x) { return h("th", { text: x }); })));
      d.units.filter(function (u) { return !q || u.unit.indexOf(q) >= 0; }).forEach(function (u) { S.table.appendChild(h("tr", null, h("td", null, h("i", { cls: "dot " + u.level }), h("span", { cls: "mono", text: u.unit })), h("td", { cls: "faint", text: u.scope }), h("td", { text: u.active + (u.sub ? " (" + u.sub + ")" : "") + (u.load !== "loaded" ? " · " + u.load : "") }), h("td", { cls: "mono" + (u.restarts > 2 ? " warn-t" : ""), text: u.restarts === null ? "—" : String(u.restarts) }), h("td", { cls: "faint", text: u.since || "—" }), h("td", { cls: "mono faint", text: u.pid ? String(u.pid) : "—" }), h("td", { cls: "mono", text: u.memory_mb === null ? "—" : u.memory_mb + " MB" }), h("td", { cls: "mono", text: u.cpu_s === null ? "—" : u.cpu_s + " s" }))); });
    }

    // ---------- Resources
    var M = {};
    function buildResources() {
      M.tiles = h("div", { cls: "nt-tiles" }); M.c = {}; var grid = h("div", { cls: "sk-grid" });
      [["cpu", "CPU · %"], ["mem", "MEMORY · GB"], ["gpu", "GPU"], ["bat", "BATTERY · W"]].forEach(function (x) { M.c[x[0]] = h("canvas", { cls: "tm-chart", role: "img", "aria-label": x[1] }); grid.appendChild(h("section", { cls: "sc-card" }, M.c[x[0]])); });
      M.cores = h("canvas", { cls: "ob-cores", role: "img", "aria-label": "CPU per core" });
      pane.appendChild(M.tiles); pane.appendChild(grid); pane.appendChild(h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "PER CORE" }), M.cores)); paintResources();
    }
    function spark(c, xs, max, col, label, fmt) {
      var f = fit(c), g = f.g, W = f.W, H = f.H; g.clearRect(0, 0, W, H);
      g.fillStyle = "rgba(214,226,246,.45)"; g.font = "500 10px ui-monospace, monospace"; g.textAlign = "left"; g.fillText(label, 0, 12); g.textAlign = "right"; g.fillText(xs.length ? fmt(xs[xs.length - 1]) : "—", W, 12);
      if (xs.length < 2) return; var step = W / 59, X = function (i) { return W - (xs.length - 1 - i) * step; }, Y = function (v) { return H - 6 - (H - 28) * Math.min(1, v / (max || 1)); };
      g.beginPath(); xs.forEach(function (v, i) { if (i) g.lineTo(X(i), Y(v)); else g.moveTo(X(i), Y(v)); }); g.strokeStyle = col; g.lineWidth = 1.5; g.stroke();
    }
    function paintResources() {
      var d = state.res; if (tab !== "resources" || !d || !M.tiles) return; var gpu = d.gpu[0] || null, b = d.battery;
      M.tiles.textContent = ""; [["CPU", d.cpu + "%", "load " + d.load.join(" · ")], ["Memory", (d.mem.used / 1024).toFixed(1) + " GB", "of " + (d.mem.total / 1024).toFixed(1) + " GB"], ["GPU", gpu ? (gpu.busy_percent !== null ? gpu.busy_percent + "%" : gpu.freq_mhz !== null ? gpu.freq_mhz + " MHz" : "—") : "none", gpu ? gpu.vendor + (gpu.max_freq_mhz ? " · max " + gpu.max_freq_mhz + " MHz" : "") + (gpu.vram_total_mb ? " · VRAM " + gpu.vram_used_mb + "/" + gpu.vram_total_mb + " MB" : "") : "no GPU in /sys"], ["Battery", b ? (b.percent === null ? "—" : b.percent + "%") : "none", b ? b.status + (b.power_w !== null ? " · " + b.power_w + " W" : "") + (b.health_percent !== null ? " · health " + b.health_percent + "%" : "") : "on mains"], ["purser-desk", d.desk.rss_mb + " MB", "heap " + d.desk.heap_mb + " MB · CPU " + (d.desk.cpu_ms / 1000).toFixed(1) + " s"]].forEach(function (t) { M.tiles.appendChild(h("div", { cls: "nt-tile" }, h("span", { text: t[0] }), h("b", { text: String(t[1]) }), h("em", { text: t[2] + (d.sample ? " · sample" : "") }))); });
      requestAnimationFrame(function () {
        spark(M.c.cpu, state.hist.cpu, 100, "#7cc4ff", "CPU · %", function (v) { return v.toFixed(0) + "%"; });
        spark(M.c.mem, state.hist.mem, d.mem.total / 1024, "#2dd4bf", "MEMORY · GB", function (v) { return v.toFixed(1) + " GB"; });
        spark(M.c.gpu, state.hist.gpu, gpu && gpu.busy_percent === null ? gpu.max_freq_mhz || 1 : 100, "#a78bfa", gpu && gpu.busy_percent === null ? "GPU · MHz" : "GPU · %", function (v) { return String(Math.round(v)); });
        spark(M.c.bat, state.hist.bat, 40, "#f5b544", "BATTERY · W", function (v) { return v.toFixed(1) + " W"; });
        var f = fit(M.cores), g = f.g, W = f.W, H = f.H, n = d.cores.length || 1, w = W / n; g.clearRect(0, 0, W, H);
        d.cores.forEach(function (v, i) { var bh = (H - 14) * Math.min(1, v / 100); g.fillStyle = "rgba(124,196,255,.15)"; g.fillRect(i * w + 2, 0, w - 4, H - 14); g.fillStyle = "#7cc4ff"; g.fillRect(i * w + 2, H - 14 - bh, w - 4, bh); g.fillStyle = "rgba(214,226,246,.5)"; g.font = "500 9px ui-monospace, monospace"; g.textAlign = "center"; g.fillText(String(i), i * w + w / 2, H - 2); });
      });
    }

    // ---------- Export
    var E = {};
    function buildExport() {
      E.path = h("input", { type: "text", cls: "ob-in", placeholder: "~/Purser/Traces/traces-<time>.otlp.json", "aria-label": "File in your home" });
      E.to = h("select", { cls: "ob-in sm", "aria-label": "Where to" }); [["file", "A file in my home"], ["collector", "The collector I configured"]].forEach(function (o) { E.to.appendChild(h("option", { value: o[0], text: o[1] })); });
      E.out = h("p", { cls: "muted" });
      pane.appendChild(h("section", { cls: "sc-card ob-export" }, h("div", { cls: "sc-h", text: "EXPORT THE RUNS THAT MATCH YOUR SEARCH, AS OTLP JSON" }),
        h("p", { cls: "muted", text: "Scrubbed before it is written: no prompt, no tool input, no model output, nothing key-shaped; a run's summary is a handle. A file goes inside your home (never a hidden folder), new and readable by you alone. Nothing leaves this machine unless ~/.config/purser/observe.json names a collector: 127.0.0.1 by default; another host only over HTTPS with allow_remote." }),
        h("div", { cls: "ob-filters" }, E.to, E.path, ui("pick", "Export", doExport, { cls: "btn primary" })), E.out));
    }
    function doExport() { var q = Object.assign({}, state.query); delete q.run; var body = { to: E.to ? E.to.value : "file", query: q }; if (E.path && E.path.value) body.path = E.path.value.slice(0, 200); call("observe.export", body, function (r) { if (E.out) E.out.textContent = r && r.ok ? (r.message || "Exported") : (r && r.message) || "Refused"; }); }

    function build() {
      pane.textContent = ""; T = {}; R = {}; D = {}; S = {}; M = {}; E = {};
      if (tab === "traces") buildTraces(); else if (tab === "requests") buildRequests(); else if (tab === "doctor") buildDoctor(); else if (tab === "services") buildServices(); else if (tab === "resources") buildResources(); else buildExport();
    }

    function poll(now) {
      if (box.isConnected) seen = true; else if (seen) { window.clearInterval(timer); document.removeEventListener("keydown", onKey); return; }
      if (document.hidden) return;
      var every = POLL[tab], t = Date.now(); if (!now && (!every || t - (lastPoll[tab] || 0) < every || (tab === "traces" && !live))) return; lastPoll[tab] = t;
      if (tab === "traces") peek("observe.traces", state.query, function (r) { if (!r || !r.ok) return; state.traces = r.data; if (r.data.selected && state.query.run) { var i = r.data.traces.findIndex(function (x) { return x.run_id === r.data.selected.run_id; }); if (i >= 0) state.sel = i; } paintTraces(); });
      else if (tab === "requests") peek("observe.requests", { limit: 2000 }, function (r) { if (r && r.ok) { state.requests = r.data; paintRequests(); } });
      else if (tab === "doctor") peek("observe.doctor", {}, function (r) { if (r && r.ok) { state.doctor = r.data; paintDoctor(); } });
      else if (tab === "services") peek("observe.services", {}, function (r) { if (r && r.ok) { state.services = r.data; paintServices(); } });
      else if (tab === "resources") peek("observe.resources", {}, function (r) {
        if (!r || !r.ok) return; var d = r.data, H = state.hist, gpu = d.gpu[0];
        H.cpu.push(d.cpu); H.mem.push(d.mem.used / 1024); H.gpu.push(gpu ? (gpu.busy_percent !== null ? gpu.busy_percent : gpu.freq_mhz || 0) : 0); H.bat.push(d.battery && d.battery.power_w !== null ? d.battery.power_w : 0);
        ["cpu", "mem", "gpu", "bat"].forEach(function (x) { if (H[x].length > 60) H[x].shift(); }); state.res = d; paintResources();
      });
    }
    function move(dx) { var d = state.traces; if (!d || !d.traces.length) return; state.sel = Math.max(0, Math.min(d.traces.length - 1, state.sel + dx)); state.span = 0; if (T.list) T.list.reveal(state.sel); loadSelected(d.traces[state.sel].run_id); }
    function onKey(e) {
      if (!box.isConnected || e.ctrlKey || e.metaKey || e.altKey) return;
      var typing = /^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName || "");
      if (e.key === "Escape" && typing) { document.activeElement.blur(); return; }
      if (typing) return;
      var n = Number(e.key); if (n >= 1 && n <= VIEWS.length) { show(VIEWS[n - 1][0]); e.preventDefault(); return; }
      if (e.key === "/" && T.find) { T.find.focus(); e.preventDefault(); }
      else if ((e.key === "j" || e.key === "ArrowDown") && tab === "traces") { move(1); e.preventDefault(); }
      else if ((e.key === "k" || e.key === "ArrowUp") && tab === "traces") { move(-1); e.preventDefault(); }
      else if ((e.key === "]" || e.key === "Enter") && tab === "traces" && state.traces && state.traces.selected) { state.span = Math.min(state.traces.selected.spans.length - 1, state.span + 1); drawWaterfall(); paintSpan(); }
      else if (e.key === "[" && tab === "traces") { state.span = Math.max(0, state.span - 1); drawWaterfall(); paintSpan(); }
      else if (e.key === "r") poll(true);
      else if (e.key === "l" && tab === "traces") { live = !live; if (T.liveBox) T.liveBox.checked = live; }
      else if (e.key === "e") show("export");
    }
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", function () { if (tab === "traces") drawWaterfall(); else if (tab === "resources") paintResources(); });
    paintTabs(); build(); poll(true);
    var timer = window.setInterval(function () { poll(false); }, 1000);
  }
  window.PurserObserve = { mount: mount };
})();
