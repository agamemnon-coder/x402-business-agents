// Purser Brain, the page (appliance/workstation/src/brain/, BRAIN.md): every note of the vault as one field of light,
// and the questions it answers.
//   - Forms place every note: wheel (time round, a ring per space), spheres, clusters (a cell per space and time), bars,
//     grid, stream. Between two forms the points travel (none under reduced motion).
//   - Answers draw what the notes say as a chart, each with its question and the sentence that reads it: stream (which
//     space rose and fell), clock (the rhythm by weekday and month), calendar, chord (links between spaces), lifelines,
//     balance, ranks. "Quiet" returns to the points.
//   - Detail: from an overview of light to the most linked notes named. Links bend toward the centre, faint; a selected
//     note lights what it rests on (its links, followed three steps), nearest brightest.
//   - Beside: the living file (each line with its source, the signature, versions with what changed, related notes),
//     the spaces with their counts, a histogram of the record with the time slider, today's digest and contradictions.
// Everything comes from purser-desk's own API (brain.view, brain.answer, brain.living, brain.version, brain.recall,
// brain.remember, brain.link, brain.confirm, read brain); no markup strings (Trusted Types), nothing from elsewhere.
/* global document, window, setInterval, clearInterval, setTimeout, requestAnimationFrame */
"use strict";
(function () {
  // A calm palette for a black field: each space a hue, all at the same quiet lightness, so no space shouts.
  var PALETTE = ["#8ab4ff", "#5eead4", "#f0b45a", "#f48fb1", "#b39dfc", "#67d3f0", "#f59f6b", "#b5e36b", "#e59bf5", "#9aa7bd"];
  var FORMS = [["command", "Command"], ["flow", "Flow"], ["space", "Space"], ["graph", "Graph"], ["wheel", "Wheel"], ["spheres", "Spheres"], ["clusters", "Clusters"], ["bars", "Bars"], ["grid", "Grid"], ["stream", "Stream"]];
  var ANSWERS = [["stream", "Stream", "Which spaces rose and fell, and where did the focus shift?"], ["rhythm", "Clock", "What is the rhythm, by weekday and month?"], ["calendar", "Calendar", "Which days were written on?"], ["chord", "Chord", "Which spaces lean on which?"], ["lifelines", "Lifelines", "How long has each space been alive?"], ["balance", "Balance", "How is the record shared out?"], ["ranks", "Ranks", "Which notes hold the most together?"], ["weak", "Weak", "Where is this machine weak, worst first?"], ["dead", "Dead", "What does nothing reach?"], ["quiet", "Quiet", ""]];
  var GROUPS = [["space", "Space"], ["author", "Author"], ["status", "Status"], ["kind", "Kind"], ["confidence", "Confidence"]];
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  function mount(box, k) {
    var h = k.h, ui = k.ui, act = k.act, call = k.call, read = k.read, reduced = k.reduced;
    var opt = { form: "command", group: "space", colour: "space", size: "links", time: "month", edges: true };
    var filt = {}, view = null, answer = null, answerKind = "quiet", colours = {}, hover = null, selected = null, trail = {}, cutoff = null;
    var zoom = 1, panX = 0, panY = 0, tz = 1, tpx = 0, tpy = 0, camRaf = 0, camLast = 0, seen = false, tickRaf = 0, tickLast = 0, listMode = false, detail = 0.6, swap = false, counts = true;
    var from = null, anim = 1, sprites = {}, system = true, sys = null, engine = null, flowEngine = null, spaceEngine = null, cmdEngine = null;

    // ---- the panel: sections of quiet controls --------------------------------------------------------------------
    function section(title, body) { return h("section", { cls: "bp-sec" }, h("h3", { text: title }), body); }
    function seg(items, cur, onPick, cols) {
      var row = h("div", { cls: "bp-seg", role: "tablist", style: "grid-template-columns:repeat(" + (cols || 3) + ",1fr)" });
      function draw(c) { row.textContent = ""; items.forEach(function (it) { row.appendChild(ui("tab", it[1], function () { onPick(it[0]); draw(it[0]); }, { role: "tab", "aria-selected": c === it[0] ? "true" : "false" })); }); }
      draw(cur); return row;
    }
    function select(label, items, cur, onChange) {
      var s = h("select", { cls: "bp-select", "aria-label": label, on: { change: function () { onChange(s.value); } } });
      items.forEach(function (it) { var o = h("option", { value: it[0], text: it[1] }); if (it[0] === cur) o.selected = true; s.appendChild(o); });
      return h("label", { cls: "bp-row" }, h("span", { text: label }), s);
    }
    function toggle(label, on, onChange) { var i = h("input", { type: "checkbox", on: { change: function () { onChange(i.checked); } } }); i.checked = on; return h("label", { cls: "bp-row bp-toggle" }, h("span", { text: label }), i); }

    var question = h("p", { cls: "bp-q" }), sentence = h("p", { cls: "bp-a", role: "status" });
    var detailIn = h("input", { type: "range", min: "0", max: "100", value: String(Math.round(detail * 100)), "aria-label": "Detail: overview to named notes", on: { input: function () { detail = Number(detailIn.value) / 100; paint(); } } });
    var q = h("input", { cls: "bp-search", type: "search", placeholder: "Ask or search the notes", "aria-label": "Search the notes", on: { keydown: function (e) { if (e.key === "Enter") { filt.q = q.value || undefined; load(); if (q.value.trim()) loadSources({ q: q.value.trim() }, "Where the answer to \u201c" + q.value.trim().slice(0, 80) + "\u201d comes from"); else sourcesBox.hidden = true; } } } });
    var dFrom = h("input", { cls: "bp-select", type: "date", "aria-label": "From", on: { change: function () { filt.from = dFrom.value || undefined; load(); } } });
    var dTo = h("input", { cls: "bp-select", type: "date", "aria-label": "To", on: { change: function () { filt.to = dTo.value || undefined; load(); } } });
    var legend = h("div", { cls: "bp-legend" });
    var spaceList = h("div", { cls: "bp-spaces" });
    var selInfo = h("div", { cls: "bp-sel", role: "status" });

    var panel = h("aside", { cls: "bp" },
      h("div", { cls: "bp-head" }, h("b", { text: "purser" }), h("span", { text: "brain" })),
      q,
      section("Arrangement", h("label", { cls: "bp-arr" }, h("span", { text: "Overview" }), detailIn, h("span", { text: "Detail" }))),
      section("Report", [ui("pick", "Print / PDF: brain report", function () { window.PurserPrint.printReport(k, "brain"); })]),
      section("Form", [seg(FORMS, opt.form, function (v) { opt.form = v; answerKind = "quiet"; answer = null; question.textContent = ""; sentence.textContent = ""; load(); }, 4), toggle("System: the whole OS", system, function (v) { system = v; load(); }), toggle("Counts", counts, function (v) { counts = v; paint(); }), toggle("Links", opt.edges, function (v) { opt.edges = v; load(); })]),
      section("Answers", [seg(ANSWERS.map(function (a) { return [a[0], a[1]]; }), "quiet", function (v) { answerKind = v; if (v !== "weak" && v !== "dead") { healthBox.textContent = ""; if (engine) engine.mark({}); } if (v === "quiet") { answer = null; question.textContent = ""; sentence.textContent = ""; paint(); } else loadAnswer(); }, 4), question, sentence]),
      section("Axes", [select("Across", [["month", "Month"], ["week", "Week"], ["year", "Year"]], opt.time, function (v) { opt.time = v; load(); }), select("Rings · bands", GROUPS, opt.group, function (v) { opt.group = v; load(); }), h("div", { cls: "bp-row" }, ui("pick", "Swap", function () { swap = !swap; paint(); }), h("span", { cls: "faint", text: "across ⇄ down" }))]),
      section("What shows", [select("Colour", GROUPS, opt.colour, function (v) { opt.colour = v; colours = {}; load(); }), legend, select("Size", [["links", "Connections"], ["words", "Words"], ["equal", "Equal"]], opt.size, function (v) { opt.size = v; load(); }), select("Filter", [["", "None"], ["current", "Current"], ["stale", "Stale"], ["superseded", "Superseded"], ["disputed", "Disputed"]], "", function (v) { filt.status = v || undefined; load(); }), h("div", { cls: "bp-row" }, dFrom, dTo), toggle("List view", false, function (v) { listMode = v; paint(); })]),
      section("Spaces", spaceList),
      selInfo);

    // ---- the stage ----------------------------------------------------------------------------------------------
    var canvas = h("canvas", { cls: "bs-canvas", role: "img", "aria-label": "The brain: every note as a point of light" });
    var gcanvas = h("canvas", { cls: "bs-canvas", role: "img", "aria-label": "The living graph: notes and Purser OS, with what moves between them. Keys: plus and minus zoom, arrows pan, 0 fits, n steps through matches, Enter opens, Escape clears", tabindex: "0", hidden: true });
    var scanvas = h("canvas", { cls: "bs-canvas", role: "img", "aria-label": "The brain's vector space: every note embedded here, in 3-D, with its clusters and nearest notes", hidden: true });
    var ccanvas = h("canvas", { cls: "bs-canvas", role: "img", "aria-label": "The command centre: the threat level and its reasons, a radar of the weak spots by sector, the counts, the pulse, the gates and the feed", hidden: true });
    var fcanvas = h("canvas", { cls: "bs-canvas", role: "img", "aria-label": "Which AI agent does what: the lanes, the hand-offs, the money path's gates, and what they did", hidden: true });
    // The flow's own controls: the walk-through of one invoice, the same with one cent changed, back to the overview;
    // and the caption that says each step (it is the design shown, not a payment).
    var flowCaption = h("div", { cls: "bf-caption", role: "status", "aria-live": "polite", hidden: true });
    var flowBar = h("div", { cls: "bf-bar", hidden: true },
      ui("pick", "Walk an invoice through", function () { if (flowEngine) flowEngine.journey("pay"); }),
      ui("pick", "Change one cent after the signature", function () { if (flowEngine) flowEngine.journey("tamper"); }),
      ui("pick", "Overview", function () { if (flowEngine) flowEngine.overview(); }));
    // The graph's own controls: find (every word in a name), step through the matches, zoom, fit, focus a node with its
    // neighbours one to three steps out, and the layers (clusters, names, link labels, time, the small map). Each one acts.
    var gLayers = { clusters: true, labels: true, edgeLabels: true, time: true, minimap: true, hud: true }, gPicked = null;
    var gCount = h("span", { cls: "bg-count", role: "status", "aria-live": "polite" });
    var gFind = h("input", { cls: "bp-select bg-find", type: "search", placeholder: "Find in the graph", "aria-label": "Find a node in the graph", on: { input: function () { gFound(); }, keydown: function (e) { if (e.key === "Enter") { e.preventDefault(); gStep(e.shiftKey ? -1 : 1); } } } });
    function gFound() { var n = engine ? engine.search(gFind.value) : 0; gCount.textContent = gFind.value.trim() ? (n ? n + " found" : "Nothing by that name") : ""; return n; }
    function gStep(dir) { if (!engine) return; if (gFind.value.trim() && !engine.stats().matches) gFound(); var id = engine.next(dir); if (!id) return; var st = engine.stats(); gPicked = id; var nd = view && view.notes[id]; gCount.textContent = st.matches + " found · " + (nd ? nd.title : id.replace(/^sys:/, "")); }
    function gFocus(depth) { if (!engine) return; if (!depth) { engine.focusDepth(null, 0); gCount.textContent = ""; return; } var id = selected || gPicked; if (!id) { gCount.textContent = "Pick a node first"; return; } var k = engine.focusDepth(id, depth); gCount.textContent = depth ? k + " within " + depth + " step" + (depth === 1 ? "" : "s") : ""; }
    function gToggle(name, label) { var b = ui("pick", label, function () { gLayers[name] = !gLayers[name]; b.setAttribute("aria-pressed", String(gLayers[name])); if (engine) engine.layer(name, gLayers[name]); }, { "aria-pressed": "true", title: "Show or hide: " + label }); return b; }
    var graphBar = h("div", { cls: "bg-bar", hidden: true },
      h("div", { cls: "bg-row" }, gFind,
        ui("pick", "Previous", function () { gStep(-1); }, { title: "The previous match (Shift+Enter)" }),
        ui("pick", "Next", function () { gStep(1); }, { title: "The next match (Enter, or n on the graph)" }),
        gCount),
      h("div", { cls: "bg-row" },
        ui("pick", "Zoom in", function () { if (engine) engine.zoomBy(1.4); }), ui("pick", "Zoom out", function () { if (engine) engine.zoomBy(1 / 1.4); }), ui("pick", "Fit", function () { if (engine) engine.fit(); }),
        h("span", { cls: "bg-sep", text: "Focus" }),
        ui("pick", "1 step", function () { gFocus(1); }), ui("pick", "2 steps", function () { gFocus(2); }), ui("pick", "3 steps", function () { gFocus(3); }), ui("pick", "All", function () { gFocus(0); }),
        h("span", { cls: "bg-sep", text: "Layers" }),
        gToggle("clusters", "Clusters"), gToggle("labels", "Names"), gToggle("edgeLabels", "Link labels"), gToggle("time", "Time"), gToggle("minimap", "Map"), gToggle("hud", "Detail meter")));
    var tip = h("div", { cls: "bs-tip", hidden: true });
    var list = h("div", { cls: "bs-list", hidden: true });
    var status = h("div", { cls: "bs-status", role: "status" });
    var hist = h("canvas", { cls: "bs-hist", "aria-hidden": "true" });
    var slider = h("input", { type: "range", min: "0", max: "0", value: "0", cls: "bs-slider", "aria-label": "Time: the record up to this point" });
    var playing = null;
    var play = ui("pick", "Play", function () {
      if (!view || reduced) return;
      if (playing) { clearInterval(playing); playing = null; play.textContent = "Play"; return; }
      slider.value = "0"; play.textContent = "Pause";
      playing = setInterval(function () { var v = Number(slider.value) + 1; if (v > Number(slider.max)) { clearInterval(playing); playing = null; play.textContent = "Play"; return; } slider.value = String(v); onSlide(); }, 420);
    });
    if (reduced) play.disabled = true;
    slider.addEventListener("input", onSlide);
    var stage = h("div", { cls: "bs" }, canvas, gcanvas, ccanvas, fcanvas, scanvas, flowBar, graphBar, flowCaption, tip, list, status, h("div", { cls: "bs-foot" }, play, slider, hist));

    // ---- the drawer: living file, then the summary ------------------------------------------------------------------
    var living = h("div", { cls: "bd-living" }, h("h2", { text: "Living file" }), h("p", { cls: "faint", text: "Reading where each line comes from. Click a note." }));
    // ---- Purser's agent: Claude with read-only tools over the machine; what it looks at lights up ---------------------
    var agentIn = h("textarea", { cls: "bp-select bd-ask", rows: "2", placeholder: "Ask Purser's agent: where am I weak? what does the Payer do? what changed today?", "aria-label": "Ask Purser's agent", on: { keydown: function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); askAgent(); } } } });
    var agentOut = h("div", { cls: "bd-agent-out", role: "log", "aria-live": "polite" }), history = [];
    var agentBtn = act("call.brain.agent", askAgent, { primary: true, label: "Ask" });
    var agentBox = h("section", { cls: "bd-card bd-agent" }, h("h3", { text: "Purser's agent" }), h("p", { cls: "faint", text: "It reads this machine, the brain and the records; it changes nothing. What it proposes, you do." }), agentIn, agentBtn || h("span"), agentOut);
    // ---- weak spots and dead zones -------------------------------------------------------------------------------------
    var healthBox = h("section", { cls: "bd-card bd-health" });
    // ---- where an answer comes from: the notes used, as they state themselves, and the notes refused -------------------
    var sourcesBox = h("section", { cls: "bd-card bd-sources", hidden: true, "aria-live": "polite" });
    var drawer = h("aside", { cls: "bd" }, agentBox, sourcesBox, healthBox, living);

    box.classList.add("brain-page");
    box.appendChild(h("div", { cls: "brain" }, panel, stage, drawer));

    function colourOf(key) { if (!(key in colours)) colours[key] = PALETTE[Object.keys(colours).length % PALETTE.length]; return colours[key]; }
    function sprite(col, r) {
      var key = col + r; if (sprites[key]) return sprites[key];
      var s = document.createElement("canvas"), n = Math.ceil(r * 8) + 2; s.width = s.height = n;
      var c = s.getContext("2d"), g = c.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
      g.addColorStop(0, "rgba(255,255,255,0.95)"); g.addColorStop(0.12, col); g.addColorStop(0.35, hexA(col, 0.35)); g.addColorStop(1, hexA(col, 0));
      c.fillStyle = g; c.fillRect(0, 0, n, n); sprites[key] = s; return s;
    }
    function hexA(hex, a) { var v = parseInt(hex.slice(1), 16); return "rgba(" + (v >> 16) + "," + ((v >> 8) & 255) + "," + (v & 255) + "," + a + ")"; }

    // ---- loading ---------------------------------------------------------------------------------------------------
    function load() {
      status.textContent = "Arranging your record…";
      if (opt.form === "command") { loadCommand(); }
      if (opt.form === "flow") { loadFlow(); }
      if (opt.form === "space") { loadSpace(); }
      var graph = opt.form === "graph";
      call("brain.view", Object.assign({}, opt, filt, graph || opt.form === "flow" || opt.form === "space" || opt.form === "command" ? { form: "spheres" } : {}), function (r) {
        if (!r || !r.ok) { status.textContent = (r && r.message) || "The brain did not answer"; return; }
        var old = {};
        if (view) view.points.forEach(function (p) { old[p.id] = p; });
        from = reduced ? null : old; anim = reduced ? 1 : 0;
        view = r.data; cutoff = null;
        slider.max = String(Math.max(0, view.buckets.length - 1)); slider.value = slider.max;
        status.textContent = view.shown + " of " + view.total + " notes";
        drawSpaces(); drawLegend(); drawHist();
        if (graph) {
          if (!system) { sys = null; feed(); }
          else call("brain.system", filt, function (x) { sys = x && x.ok ? x.data : null; feed(); });
        }
        if (answerKind !== "quiet") loadAnswer(); else tick();
      });
    }
    /** The vector space: embeddings made on this machine, in 3-D (brain.space). */
    function loadSpace() {
      if (!spaceEngine) spaceEngine = window.PurserBrainSpace.create(scanvas, { reduced: reduced, onPick: function (id) { if (id) openNote(id); }, onHover: spaceHover });
      call("brain.space", filt, function (r) { if (r && r.ok) { spaceEngine.set(r.data); paint(); } });
    }
    function spaceHover(hh, x, y) {
      if (!hh || !hh.note) { tip.hidden = true; return; }
      tip.hidden = false; tip.textContent = "";
      tip.appendChild(h("b", { text: hh.note.title }));
      tip.appendChild(h("span", { text: " " + hh.note.space + (hh.note.date ? " · " + hh.note.date : "") + (hh.note.untrusted ? " · written by a model" : "") }));
      if (hh.cluster) tip.appendChild(h("span", { cls: "bs-tip-row", text: "Cluster: " + hh.cluster.terms.join(", ") }));
      if (hh.near.length) tip.appendChild(h("span", { cls: "bs-tip-row", text: hh.near.length + " nearest, cosine " + hh.near.map(function (n) { return n[1].toFixed(2); }).join(", ") }));
      tip.style.left = (x + 14) + "px"; tip.style.top = (y + 14) + "px";
    }
    /** The command centre: the posture from every weak spot, agent, gate and note (brain.command). */
    function loadCommand() {
      if (!cmdEngine) cmdEngine = window.PurserBrainCommand.create(ccanvas, { reduced: reduced, onHover: cmdHover, onPick: function (b) { if (b) { sentence.textContent = b.severity + " · " + b.at + ": " + b.title; } } });
      call("brain.command", {}, function (r) { if (r && r.ok) { cmdEngine.set(r.data); sentence.textContent = r.data.sentence; paint(); } else status.textContent = (r && r.message) || "The command centre did not answer"; });
      // Live: read again every 20 s while the command centre is on screen; the picture updates without a reload.
      if (!cmdTimer) cmdTimer = setInterval(function () {
        if (gone()) { clearInterval(cmdTimer); cmdTimer = 0; return; }
        if (opt.form !== "command" || document.hidden) return;
        call("brain.command", {}, function (r) { if (r && r.ok && cmdEngine) cmdEngine.update(r.data); });
      }, 20000);
    }
    var cmdTimer = 0, boxSeen = false;
    /** Whether the brain has left the page: only after it was once on it (a timer can tick before the page attaches it). */
    function gone() { if (box.isConnected) { boxSeen = true; return false; } return boxSeen; }
    function cmdHover(b, x, y) {
      if (!b) { tip.hidden = true; return; }
      tip.hidden = false; tip.textContent = "";
      tip.appendChild(h("b", { text: b.title })); tip.appendChild(h("span", { cls: "bs-tip-row", text: b.severity + " · " + b.at }));
      tip.style.left = (x + 14) + "px"; tip.style.top = (y + 14) + "px";
    }
    /** The agents' flow: which agent does what, from the hub's read, the audit log and Sentinel (brain.flow). */
    function loadFlow() {
      if (!flowEngine) flowEngine = window.PurserBrainFlow.create(fcanvas, { reduced: reduced, onPick: flowPick, onHover: flowHover, onStep: flowStep });
      call("brain.flow", {}, function (r) { if (r && r.ok) { flowEngine.set(r.data); flowData = r.data; paint(); } });
    }
    /** The walk-through's caption: which step, what happens there; the refusal in red. */
    function flowStep(st, i, n, mode) {
      flowCaption.textContent = "";
      if (!st) { flowCaption.hidden = true; return; }
      flowCaption.hidden = false;
      flowCaption.className = "bf-caption" + (st.outcome === "refuse" ? " bf-refuse" : st.kind === "gate" ? " bf-gate" : "");
      flowCaption.appendChild(h("span", { cls: "bf-step", text: (mode === "tamper" ? "One cent changed · " : "") + "Step " + (i + 1) + " of " + n + (st.kind === "gate" ? " · a gate" : "") }));
      flowCaption.appendChild(h("b", { text: st.title }));
      flowCaption.appendChild(h("span", { text: st.says }));
      if (i === n - 1) flowCaption.appendChild(h("span", { cls: "bf-note", text: st.outcome === "refuse" ? "Nothing was paid. This is the design shown, not a payment." : "The design shown, step by step: not a payment, no figure." }));
    }
    var flowData = null, MINDS = { claude: "Claude thinks in it; code checks what it says", code: "code, no model", person: "a person decides", rail: "the bank rail (test money)" };
    function flowHover(hh, x, y) {
      if (!hh || hh.kind === "link" && !hh.obj) { tip.hidden = true; return; }
      tip.hidden = false; tip.textContent = "";
      if (hh.kind === "agent") { tip.appendChild(h("b", { text: hh.obj.label })); tip.appendChild(h("span", { text: " " + hh.obj.does })); tip.appendChild(h("span", { cls: "bs-tip-row", text: MINDS[hh.obj.mind] || "" })); }
      else if (hh.kind === "gate") { tip.appendChild(h("b", { text: hh.obj.label })); tip.appendChild(h("span", { cls: "bs-tip-row", text: hh.obj.invariant })); tip.appendChild(h("span", { cls: "bs-tip-row", text: hh.obj.fn + " · " + hh.obj.file })); }
      else { tip.appendChild(h("b", { text: hh.obj.from + " → " + hh.obj.to })); tip.appendChild(h("span", { text: " " + hh.obj.data })); }
      tip.style.left = (x + 14) + "px"; tip.style.top = (y + 14) + "px";
    }
    /** A card or a gate, opened beside the flow: what it does, what it may run, what it did, where its code is. */
    function flowPick(hh) {
      if (!hh || hh.kind === "link") return;
      living.textContent = "";
      if (hh.kind === "gate") {
        var g = hh.obj;
        living.appendChild(h("h2", { text: g.label }));
        living.appendChild(h("p", { cls: "sig sig-ok", text: "A gate on the money path" }));
        living.appendChild(h("p", { text: g.invariant }));
        living.appendChild(h("p", { cls: "faint", text: "Enforced in " + g.fn + " (" + g.file + "); its tests are listed in docs/assurance.md." }));
        var on = flowData.links.filter(function (l) { return l.gates.indexOf(g.id) >= 0; });
        on.forEach(function (l) { living.appendChild(h("p", { cls: "faint", text: "Stands between " + l.from + " and " + l.to + ": " + l.data })); });
        return;
      }
      var a = hh.obj;
      living.appendChild(h("h2", { text: a.label }));
      living.appendChild(h("p", { cls: "sig " + (a.state === "running" ? "sig-ok" : a.state === "waiting" || a.state === "failed" ? "sig-bad" : "sig-none"), text: (a.state === "unknown" ? "No live state on this machine" : a.state) + " · " + (MINDS[a.mind] || "") }));
      living.appendChild(h("p", { text: a.does }));
      if (a.area) living.appendChild(h("p", { cls: "faint", text: "Its code: " + a.area }));
      var into = flowData.links.filter(function (l) { return l.to === a.id; }), out = flowData.links.filter(function (l) { return l.from === a.id; });
      if (into.length || out.length) {
        living.appendChild(h("h3", { text: "What it takes and hands on" }));
        var hl = h("ul", { cls: "plain bd-weak" });
        into.forEach(function (l) { hl.appendChild(h("li", { text: "← " + l.from + ": " + l.data + (l.gates.length ? " (gates: " + l.gates.join(", ") + ")" : "") })); });
        out.forEach(function (l) { hl.appendChild(h("li", { text: "→ " + l.to + ": " + l.data + (l.gates.length ? " (gates: " + l.gates.join(", ") + ")" : "") })); });
        living.appendChild(hl);
      }
      if (a.tasks.length) {
        living.appendChild(h("h3", { text: "What it may run" }));
        var tl = h("ul", { cls: "plain bd-weak" });
        a.tasks.forEach(function (t) { tl.appendChild(h("li", null, act("task." + t.kind, function () { window.location.hash = "#agents"; }, { label: t.label }) || h("span", { text: t.label }), t.gate === "pin+key" ? h("span", { cls: "bd-why", text: "PIN and key on the secure screen" }) : null)); });
        living.appendChild(tl);
      }
      var ev = flowData.events.filter(function (e) { return e.agent === a.id; }).slice(0, 12);
      living.appendChild(h("h3", { text: "What it did" }));
      if (!ev.length) living.appendChild(h("p", { cls: "faint", text: a.lane === "money" ? flowData.cloud.why : "Nothing on this machine yet." }));
      var el = h("ul", { cls: "plain bd-weak" });
      ev.forEach(function (e) { el.appendChild(h("li", null, h("span", { cls: "dot", style: "background:" + (e.level === "bad" ? "#ff5c7a" : e.level === "warn" ? "#f0b45a" : "#5eead4") }), " " + (e.at.length > 5 ? e.at.slice(11, 16) : e.at) + " " + e.text)); });
      living.appendChild(el);
    }
    /** The living graph's data: the notes with their links, and with System on, Purser OS beside them. */
    function feed() {
      if (!view || opt.form !== "graph") return;
      if (!engine) engine = window.PurserBrainGraph.create(gcanvas, { reduced: reduced, onPick: graphPick, onHover: graphHover, onStep: function (n) { gPicked = n.id; } });
      var nodes = view.points.map(function (p) { var nt = view.notes[p.id]; return { id: p.id, label: nt.title, colour: colourOf(p.colour), group: nt.space, date: nt.date, status: nt.status, untrusted: nt.untrusted }; });
      var edges = view.edges.slice();
      if (sys) {
        sys.nodes.forEach(function (n) { nodes.push({ id: n.id, label: n.label, kind: n.kind, level: n.level, colour: n.kind === "space" && opt.colour === "space" ? colourOf(n.label) : undefined }); });
        edges = edges.concat(sys.edges);
      }
      engine.set({ nodes: nodes, edges: edges, writes: sys ? sys.writes : [], flows: sys ? sys.flows : [], runs: sys ? sys.runs : [] });
      engine.filter(cutoff ? function (id) { var n = view.notes[id]; return !!(n && n.date && n.date.slice(0, cutoff.length) <= cutoff); } : null);
      if (selected) engine.select(selected, trail);
      paint();
    }
    var KINDS = { os: "the operating system", app: "an app", defence: "a defence", vault: "the vault", key: "a key (its name and state only)", sentinel: "Sentinel, the guard", detector: "a Sentinel detector", finding: "a finding Sentinel raised", agent: "an agent", space: "a space", task: "a task its agent may run", repo: "the repository", area: "code in the repository", site: "the website", page: "a page of the website" };
    function graphHover(n, x, y) {
      if (!n) { tip.hidden = true; return; }
      tip.hidden = false; tip.textContent = "";
      if (n.sys) {
        tip.appendChild(h("b", { text: n.label })); tip.appendChild(h("span", { text: " " + (KINDS[n.kind] || n.kind) + (n.level !== "ok" ? " · " + n.level : "") + " · " + n.deg + " links" }));
        if (sys) {
          sys.flows.filter(function (f) { return f.from === n.id; }).slice(0, 3).forEach(function (f) { tip.appendChild(h("span", { cls: "bs-tip-row", text: "→ " + (f.to.split(":").pop()) + ": " + f.data })); });
          sys.runs.filter(function (r) { return r.task === n.id || r.agent === n.id; }).slice(0, 3).forEach(function (r) { tip.appendChild(h("span", { cls: "bs-tip-row", text: r.at.slice(5, 16).replace("T", " ") + " " + r.task.replace("sys:task:", "") + ": " + r.outcome })); });
        }
      }
      else { var d = view.notes[n.id]; tip.appendChild(h("b", { text: d.title })); tip.appendChild(h("span", { text: " " + d.space + (d.date ? " · " + d.date : "") + (d.status !== "current" ? " · " + d.status : "") + (d.untrusted ? " · written by a model" : "") + " · " + (d.links + d.backlinks) + " links" })); }
      tip.style.left = (x + 14) + "px"; tip.style.top = (y + 14) + "px";
    }
    function graphPick(n) {
      if (!n) { clearSel(); return; }
      if (!n.sys) { openNote(n.id); return; }
      selected = null; trail = {}; engine.select(n.id, {});
      selInfo.textContent = "";
      selInfo.appendChild(h("b", { text: n.label }));
      selInfo.appendChild(h("span", { text: " " + (KINDS[n.kind] || n.kind) + (n.level !== "ok" ? ", " + n.level : "") }));
      if (n.kind === "app" && n.label !== "brain") selInfo.appendChild(ui("pick", "Open " + n.label, function () { window.location.hash = "#" + n.label; }));
      if (n.kind === "space") selInfo.appendChild(ui("pick", "Only this space", function () { filt.space = n.label; load(); }));
      gPicked = n.id;
      var nbs = engine.neighbours(n.id);
      if (nbs.length) {
        var nl = h("ul", { cls: "plain bg-nb" });
        nbs.slice(0, 12).forEach(function (x) { nl.appendChild(h("li", null, h("span", { cls: "bd-sim", style: "width:" + Math.min(60, x.w * 12) + "px" }), ui("note", (x.out ? "→ " : "← ") + x.label, function () { if (x.kind === "note") openNote(x.id); else engine.focus(x.id); }))); });
        selInfo.appendChild(h("span", { cls: "faint", text: nbs.length + " links, heaviest first" })); selInfo.appendChild(nl);
      }
      selInfo.appendChild(ui("close", "Clear", clearSel));
    }
    var SEV = { critical: "#ff5c7a", high: "#ff8a5c", medium: "#f0b45a", low: "#8ab4ff" };
    /** Weak spots or dead zones: on the graph as halos, beside it as a list; a click brings the place to the middle. */
    function loadHealth(which) {
      if (opt.form !== "graph") { opt.form = "graph"; load(); }
      call("brain.health", filt, function (r) {
        if (!r || !r.ok) { sentence.textContent = (r && r.message) || ""; return; }
        var d = r.data, marks = {};
        sentence.textContent = d.sentence;
        healthBox.textContent = "";
        if (which === "weak") {
          d.weak.forEach(function (w) { if (!marks[w.at] || w.severity === "critical") marks[w.at] = SEV[w.severity]; });
          healthBox.appendChild(h("h3", { text: "Weak spots · " + d.weak.length + " (" + d.counts.weak.critical + " critical, " + d.counts.weak.high + " high)" }));
          var ul = h("ul", { cls: "plain bd-weak" });
          d.weak.slice(0, 60).forEach(function (w) {
            ul.appendChild(h("li", null, ui("note", [h("span", { cls: "dot", style: "background:" + SEV[w.severity] + ";color:" + SEV[w.severity] }), " " + w.title], function () { if (engine) engine.focus(w.at); }),
              h("span", { cls: "bd-why", text: w.why }), h("span", { cls: "bd-fix", text: "→ " + w.fix })));
          });
          healthBox.appendChild(ul);
        } else {
          d.dead.forEach(function (z) { marks[z.at] = "#9aa3b8"; });
          healthBox.appendChild(h("h3", { text: "Dead zones · " + d.dead.length + " (" + d.counts.orphans + " notes with no link)" }));
          var dl = h("ul", { cls: "plain bd-weak" });
          d.dead.slice(0, 60).forEach(function (z) { dl.appendChild(h("li", null, ui("note", z.kind + ": " + z.title, function () { if (engine) engine.focus(z.at); }), h("span", { cls: "bd-why", text: z.why }))); });
          healthBox.appendChild(dl);
        }
        if (engine) engine.mark(marks);
        paint();
      });
    }
    var TOOL_WORDS = { read_state: "read", recall_notes: "recalled notes on", weak_spots: "looked at the weak spots", system_graph: "walked the graph:", list_actions: "listed the actions", propose_action: "proposed" };
    function askAgent() {
      var q = agentIn.value.trim(); if (q.length < 3) return;
      agentOut.textContent = ""; agentOut.appendChild(h("p", { cls: "bd-q", text: q })); var wait = h("p", { cls: "faint bd-thinking", text: "Looking…" }); agentOut.appendChild(wait);
      if (agentBtn) agentBtn.disabled = true;
      call("brain.agent", { question: q, history: history.slice(-4) }, function (r) {
        if (agentBtn) agentBtn.disabled = false; wait.remove();
        if (!r || !r.ok) { agentOut.appendChild(h("p", { cls: "sig sig-bad", text: (r && r.message) || "The agent did not answer" })); return; }
        var a = r.data;
        var steps = h("ol", { cls: "bd-steps" });
        a.steps.forEach(function (s) { var inp = s.input || {}; steps.appendChild(h("li", { text: (TOOL_WORDS[s.tool] || s.tool) + " " + (inp.what || inp.query || inp.kind || inp.action || "") })); });
        if (a.steps.length) agentOut.appendChild(steps);
        a.text.split(/\n\n+/).forEach(function (para) { agentOut.appendChild(h("p", { cls: a.ok ? "bd-a" : "sig sig-bad", text: para })); });
        a.citations.forEach(function (c) { agentOut.appendChild(ui("note", "[[" + c + "]]", function () { openNote(c); })); });
        if (a.citations.length) loadSources({ ids: a.citations.slice(0, 32) }, "Where the agent's answer comes from");
        a.proposals.forEach(function (p) {
          agentOut.appendChild(h("div", { cls: "bd-prop" }, h("span", { cls: "faint", text: p.why }), ui("pick", "Go to: " + p.label, function () {
            window.location.hash = "#" + p.app;
            setTimeout(function () { var b = document.querySelector('[data-action="' + p.action + '"]'); if (b) { b.scrollIntoView({ block: "center" }); b.focus(); } }, 400);
          })));
        });
        if (a.stop !== "end_turn") agentOut.appendChild(h("p", { cls: "faint", text: "Stopped: " + a.stop.replace("_", " ") }));
        history.push({ q: q, a: a.text.slice(0, 4000) });
        // What it looked at lights up on the graph, step by step.
        if (engine && opt.form === "graph") {
          var lit = {}, k = 0;
          a.steps.forEach(function (s, i) { s.lit.forEach(function (id) { if (lit[id] === undefined) lit[id] = i + 1; k++; }); });
          if (k) { engine.select(null, lit); var first = Object.keys(lit)[0]; if (first) engine.focus(first); }
        }
      });
    }
    function loadAnswer() {
      var a = ANSWERS.filter(function (x) { return x[0] === answerKind; })[0];
      question.textContent = a ? a[2] : "";
      if (answerKind === "weak" || answerKind === "dead") { answer = null; loadHealth(answerKind); return; }
      call("brain.answer", Object.assign({ kind: answerKind }, opt, filt), function (r) {
        if (!r || !r.ok) { sentence.textContent = (r && r.message) || ""; return; }
        answer = r.data; sentence.textContent = answer.sentence || ""; paint();
      });
    }
    /** A new read moves each point from where it was to where it is now, and new points fade in, over 0.7 s by the
     *  clock (the same at 60 or 120 Hz). One chain at a time: a read while it runs just starts it over. */
    function tick(t) {
      if (t === undefined && tickRaf) return;
      tickRaf = 0;
      if (anim >= 1) { anim = 1; tickLast = 0; paint(); return; }
      var dt = tickLast && t ? Math.min(0.05, (t - tickLast) / 1000) : 1 / 60; tickLast = t || 0;
      anim = Math.min(1, anim + dt / 0.7); paint(); tickRaf = requestAnimationFrame(tick);
    }
    function drawSpaces() {
      spaceList.textContent = "";
      spaceList.appendChild(h("div", { cls: "bp-spaces-head" }, h("span", { text: "Spaces" }), h("span", { text: "Notes" })));
      view.groups.forEach(function (g) {
        spaceList.appendChild(ui("node", [h("span", { cls: "dot", style: "background:" + colourOf(g.name) }), h("span", { cls: "bp-sname", text: g.name }), h("span", { cls: "bp-count", text: g.count.toLocaleString("en") })], function () {
          if (opt.group !== "space") return; filt.space = filt.space === g.name ? undefined : g.name; load();
        }, { "aria-pressed": filt.space === g.name ? "true" : "false" }));
      });
    }
    function drawLegend() { legend.textContent = ""; Object.keys(colours).slice(0, 12).forEach(function (kname) { legend.appendChild(h("span", null, h("span", { cls: "dot", style: "background:" + colours[kname] }), " " + kname)); }); }
    function drawHist() {
      var w = 180, ht = 34, dpr = window.devicePixelRatio || 1; hist.width = w * dpr; hist.height = ht * dpr; hist.style.width = w + "px"; hist.style.height = ht + "px";
      var c = hist.getContext("2d"); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, ht);
      var per = {}; Object.keys(view.notes).forEach(function (id) { var d = view.notes[id].date; if (d) { var key = d.slice(0, opt.time === "year" ? 4 : 7); per[key] = (per[key] || 0) + 1; } });
      var keys = Object.keys(per).sort(), max = Math.max.apply(null, keys.map(function (x) { return per[x]; }).concat([1]));
      keys.forEach(function (x, i) { var bw = w / Math.max(1, keys.length), bh = (per[x] / max) * (ht - 2); c.fillStyle = cutoff && x > cutoff ? "rgba(140,160,200,.18)" : "rgba(170,200,255,.7)"; c.fillRect(i * bw, ht - bh, Math.max(1, bw - 1), bh); });
    }
    function onSlide() {
      if (!view) return;
      var i = Number(slider.value);
      cutoff = i >= view.buckets.length - 1 ? null : view.buckets[i];
      status.textContent = cutoff ? "The record up to " + cutoff : view.shown + " of " + view.total + " notes";
      drawHist();
      if (engine && opt.form === "graph") engine.filter(cutoff ? function (id) { var n = view.notes[id]; return !!(n && n.date && n.date.slice(0, cutoff.length) <= cutoff); } : null);
      paint();
    }
    function visible(p) { if (!cutoff) return true; var n = view.notes[p.id]; return !!(n && n.date && n.date.slice(0, cutoff.length) <= cutoff); }

    // ---- geometry ------------------------------------------------------------------------------------------------------
    var geo = null, grid = null, placed = {};
    function size() { var r = (window.__purserBox ? window.__purserBox(stage) : stage.getBoundingClientRect()), dpr = window.devicePixelRatio || 1; canvas.width = Math.max(1, r.width * dpr); canvas.height = Math.max(1, r.height * dpr); canvas.style.width = r.width + "px"; canvas.style.height = r.height + "px"; return { w: r.width, h: r.height, dpr: dpr }; }
    function toScreen(x, y, g) { if (swap && opt.form !== "wheel" && opt.form !== "spheres") { var t = x; x = y; y = t; } var s = Math.min(g.w, g.h * 1.15) * 0.44 * zoom; return [g.w / 2 + panX + x * s, (g.h - 40) / 2 + panY + y * s * 0.92]; }
    function ease(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
    function posOf(p) { var o = from && from[p.id], e = ease(anim); return o ? [o.x + (p.x - o.x) * e, o.y + (p.y - o.y) * e] : [p.x, p.y]; }

    // ---- painting: points, links, frames, labels --------------------------------------------------------------------
    function paint() {
      if (!view && opt.form !== "flow" && opt.form !== "space" && opt.form !== "command") return;
      var chart = answer && answerKind !== "quiet" && answerKind !== "weak" && answerKind !== "dead";
      var g = opt.form === "graph" && !chart, fl = opt.form === "flow" && !chart, sp = opt.form === "space" && !chart, cm = opt.form === "command" && !chart;
      list.hidden = !listMode; canvas.hidden = listMode || g || fl || sp || cm; ccanvas.hidden = listMode || !cm; gcanvas.hidden = listMode || !g; fcanvas.hidden = listMode || !fl; scanvas.hidden = listMode || !sp;
      if (spaceEngine) { if (sp && !listMode) { spaceEngine.start(); spaceEngine.redraw(); } else spaceEngine.stop(); }
      if (engine) { if (g && !listMode) engine.start(); else engine.stop(); }
      if (cmdEngine) { if (cm && !listMode) { cmdEngine.start(); cmdEngine.redraw(); } else cmdEngine.stop(); }
      if (flowEngine) { if (fl && !listMode) { flowEngine.redraw(); flowEngine.start(); } else flowEngine.stop(); }
      graphBar.hidden = !g || listMode;
      if (listMode) return drawList();
      status.hidden = false;
      if (g) { if (engine) engine.redraw(); return; }
      flowBar.hidden = !fl || listMode; if (!fl) flowCaption.hidden = true;
      if (fl || sp || cm) { status.hidden = true; return; }
      geo = size();
      var c = canvas.getContext("2d"); c.setTransform(geo.dpr, 0, 0, geo.dpr, 0, 0);
      c.fillStyle = "#000"; c.fillRect(0, 0, geo.w, geo.h);
      var vg = c.createRadialGradient(geo.w / 2, geo.h / 2, 0, geo.w / 2, geo.h / 2, Math.max(geo.w, geo.h) * 0.7);
      vg.addColorStop(0, "rgba(40,30,80,.18)"); vg.addColorStop(1, "rgba(0,0,0,0)"); c.fillStyle = vg; c.fillRect(0, 0, geo.w, geo.h);
      if (answer && answerKind !== "quiet") return drawAnswer(c);
      frame(c);
      placed = {}; grid = {};
      view.points.forEach(function (p) { if (!visible(p)) return; var xy = posOf(p), s = toScreen(xy[0], xy[1], geo); placed[p.id] = s; var key = Math.floor(s[0] / 20) + ":" + Math.floor(s[1] / 20); (grid[key] = grid[key] || []).push(p); });
      var lit = hover || selected;
      if (opt.edges) {
        c.globalCompositeOperation = "lighter";
        var base = (0.02 + 0.05 * detail) * Math.min(1, 1200 / Math.max(1, view.edges.length));
        view.edges.forEach(function (e) {
          var a = placed[e[0]], b = placed[e[1]]; if (!a || !b) return;
          var onTrail = selected && trail[e[1]] !== undefined && (e[0] === selected || trail[e[0]] !== undefined);
          var onHover = lit && (e[0] === lit || e[1] === lit);
          c.strokeStyle = onTrail ? "rgba(214,190,255," + (0.85 - 0.2 * (trail[e[1]] || 0)) + ")" : onHover ? "rgba(200,215,255,.55)" : "rgba(150,170,255," + base + ")";
          c.lineWidth = onTrail ? 1.4 : 0.6;
          var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, cx = geo.w / 2 + panX, cy = (geo.h - 40) / 2 + panY;
          c.beginPath(); c.moveTo(a[0], a[1]); c.quadraticCurveTo(mx + (cx - mx) * 0.35, my + (cy - my) * 0.35, b[0], b[1]); c.stroke();
        });
      }
      c.globalCompositeOperation = "lighter";
      var scale = Math.min(geo.w, geo.h) * 0.46 * Math.sqrt(zoom), glow = Math.min(1, Math.sqrt(700 / Math.max(1, view.points.length)) * Math.sqrt(zoom));
      view.points.forEach(function (p) {
        var s = placed[p.id]; if (!s) return;
        var r = Math.max(0.6, p.r * scale * (0.35 + 0.65 * detail));
        var hot = p.id === lit || trail[p.id] !== undefined;
        var dim = hot ? 1 : glow * (p.faded ? 0.35 : 1) * (lit ? 0.6 : 1);
        c.globalAlpha = dim * (from && !from[p.id] ? ease(anim) : 1);
        var sp = sprite(colourOf(p.colour), Math.max(1, Math.round(r)));
        var d = sp.width * (r / Math.max(1, Math.round(r)));
        c.drawImage(sp, s[0] - d / 2, s[1] - d / 2, d, d);
      });
      c.globalAlpha = 1; c.globalCompositeOperation = "source-over";
      if (selected && placed[selected]) { var sp0 = placed[selected]; c.strokeStyle = "rgba(255,255,255,.9)"; c.lineWidth = 1; c.beginPath(); c.arc(sp0[0], sp0[1], 7, 0, 6.2832); c.stroke(); }
      names(c);
      labels(c);
    }
    function frame(c) {
      c.save(); c.strokeStyle = "rgba(160,175,220,.10)"; c.lineWidth = 1;
      if (opt.form === "wheel") {
        var o = toScreen(0, 0, geo), R = Math.min(geo.w, geo.h * 1.15) * 0.44 * zoom, B = Math.max(1, view.buckets.length), G = Math.max(1, view.groups.length);
        for (var i = 0; i < B; i++) { var t = (i / B) * 2 * Math.PI; c.beginPath(); c.moveTo(o[0] + 0.18 * R * Math.sin(t), o[1] - 0.18 * R * Math.cos(t) * 0.92); c.lineTo(o[0] + 0.95 * R * Math.sin(t), o[1] - 0.95 * R * Math.cos(t) * 0.92); c.stroke(); }
        for (var g = 0; g <= G; g++) { var rr = (0.2 + 0.72 * (g / G)) * R; c.beginPath(); c.ellipse(o[0], o[1], rr, rr * 0.92, 0, 0, 6.2832); c.stroke(); }
      } else if (opt.form === "clusters" || opt.form === "grid" || opt.form === "bars" || opt.form === "stream") {
        var B2 = Math.max(1, view.buckets.length), G2 = Math.max(1, view.groups.length);
        if (opt.form !== "grid") for (var bx = 0; bx <= B2; bx++) { var a = toScreen(-0.9 + 1.8 * bx / B2, -0.9, geo), b = toScreen(-0.9 + 1.8 * bx / B2, 0.9, geo); c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke(); }
        if (opt.form === "clusters" || opt.form === "stream") for (var gy = 0; gy <= G2; gy++) { var a2 = toScreen(-0.9, -0.9 + 1.8 * gy / G2, geo), b2 = toScreen(0.9, -0.9 + 1.8 * gy / G2, geo); c.beginPath(); c.moveTo(a2[0], a2[1]); c.lineTo(b2[0], b2[1]); c.stroke(); }
      }
      c.restore();
    }
    /** At more detail, the most linked notes are named where there is room (an occupancy grid keeps names apart). */
    function names(c) {
      var n = Math.round(detail * detail * 36); if (!n) return;
      var boxes = [], shown = 0;
      var ranked = view.points.filter(function (p) { return placed[p.id]; }).sort(function (a, b) { return b.r - a.r; });
      if (selected) ranked.unshift.apply(ranked, view.points.filter(function (p) { return (p.id === selected || trail[p.id] !== undefined) && placed[p.id]; }));
      c.font = "10.5px system-ui, sans-serif"; c.textAlign = "left";
      for (var i = 0; i < ranked.length && shown < n + 12; i++) {
        var p = ranked[i], s = placed[p.id], t = view.notes[p.id].title; if (t.length > 36) t = t.slice(0, 35) + "…";
        var bx = [s[0] + 5, s[1] - 15, s[0] + 9 + c.measureText(t).width, s[1] - 1];
        if (bx[2] > geo.w - 4 || bx[1] < 18 || bx[3] > geo.h - 52) continue;
        if (boxes.some(function (o) { return bx[0] < o[2] && o[0] < bx[2] && bx[1] < o[3] && o[1] < bx[3]; })) continue;
        boxes.push(bx); shown++;
        var hot = p.id === selected || trail[p.id] !== undefined;
        c.fillStyle = hot ? "rgba(236,226,255,.95)" : "rgba(190,200,225," + (0.35 + 0.3 * detail) + ")";
        c.fillText(t, s[0] + 6, s[1] - 4);
      }
    }
    function labels(c) {
      c.font = "10px system-ui, sans-serif"; c.textAlign = "center";
      view.labels.forEach(function (l) {
        var s = toScreen(l.x, l.y, geo);
        c.fillStyle = l.kind === "group" ? "rgba(225,230,245,.78)" : "rgba(160,170,195,.55)";
        var text = l.text;
        if (l.kind === "group" && counts) { var g = view.groups.filter(function (x) { return x.name === l.text; })[0]; if (g && text.indexOf("·") < 0) text += " · " + g.count; }
        c.fillText(text, s[0], s[1]);
      });
    }

    // ---- the answers as charts -----------------------------------------------------------------------------------
    function drawAnswer(c) {
      var W = geo.w, H = geo.h - 50, L = 70, T = 40, R = W - 40, Bm = H - 30;
      c.font = "10.5px system-ui, sans-serif";
      if (answer.kind === "stream") {
        var B = answer.buckets.length, S = answer.series; if (!B) return;
        var tot = []; for (var i = 0; i < B; i++) { var t = 0; S.forEach(function (s) { t += s.values[i]; }); tot.push(t); }
        var max = Math.max.apply(null, tot.concat([1])), mid = (T + Bm) / 2, xs = function (i2) { return L + (R - L) * (B === 1 ? 0.5 : i2 / (B - 1)); }, ys = function (v) { return (v / max) * (Bm - T) * 0.9; };
        var lower = tot.map(function (x) { return -ys(x) / 2; });
        c.globalCompositeOperation = "lighter";
        S.forEach(function (s) {
          var upper = lower.map(function (lo, i3) { return lo + ys(s.values[i3]); });
          var col = colourOf(s.space), g = c.createLinearGradient(0, T, 0, Bm); g.addColorStop(0, hexA(col, 0.55)); g.addColorStop(0.5, hexA(col, 0.32)); g.addColorStop(1, hexA(col, 0.55));
          c.fillStyle = g; c.beginPath();
          smooth(c, upper.map(function (v, i4) { return [xs(i4), mid + v]; }), true);
          smooth(c, lower.map(function (v, i5) { return [xs(i5), mid + v]; }).reverse(), false);
          c.closePath(); c.fill();
          var at = s.values.indexOf(Math.max.apply(null, s.values));
          c.globalCompositeOperation = "source-over"; c.fillStyle = "rgba(235,238,250,.85)"; c.textAlign = "center";
          if (s.values[at] > 0) c.fillText(s.space, xs(at), mid + (lower[at] + upper[at]) / 2 + 3);
          c.globalCompositeOperation = "lighter";
          lower = upper;
        });
        c.globalCompositeOperation = "source-over"; axisTime(c, answer.buckets, xs, Bm + 18);
      } else if (answer.kind === "rhythm") {
        var cx = W / 2, cy = H / 2, R0 = Math.min(W, H) * 0.12, R1 = Math.min(W, H) * 0.42, m = answer.month, wk = answer.weekday, mm = Math.max.apply(null, m.concat([1])), wm = Math.max.apply(null, wk.concat([1]));
        c.strokeStyle = "rgba(160,175,220,.12)";
        for (var j = 0; j < 12; j++) {
          var a = (j / 12) * 2 * Math.PI - Math.PI / 2, a2 = ((j + 0.86) / 12) * 2 * Math.PI - Math.PI / 2, r = R0 + (R1 - R0) * (m[j] / mm);
          c.beginPath(); c.moveTo(cx + R0 * Math.cos(a), cy + R0 * Math.sin(a)); c.lineTo(cx + R1 * Math.cos(a), cy + R1 * Math.sin(a)); c.stroke();
          var g2 = c.createRadialGradient(cx, cy, R0, cx, cy, R1); g2.addColorStop(0, "rgba(140,170,255,.15)"); g2.addColorStop(1, "rgba(190,160,255,.75)");
          c.fillStyle = g2; c.beginPath(); c.arc(cx, cy, r, a, a2); c.arc(cx, cy, R0, a2, a, true); c.closePath(); c.fill();
          c.fillStyle = "rgba(180,190,215,.7)"; c.textAlign = "center"; c.fillText(MONTHS[j], cx + (R1 + 14) * Math.cos((a + a2) / 2), cy + (R1 + 14) * Math.sin((a + a2) / 2) + 3);
        }
        for (var d = 0; d < 7; d++) { var aa = (d / 7) * 2 * Math.PI - Math.PI / 2, rr = R0 * (0.25 + 0.7 * wk[d] / wm); c.fillStyle = "rgba(94,234,212,.75)"; c.beginPath(); c.arc(cx + rr * Math.cos(aa), cy + rr * Math.sin(aa), 2.5, 0, 6.2832); c.fill(); c.fillStyle = "rgba(160,170,195,.6)"; c.fillText(DAYS[d], cx + (R0 * 1.05) * Math.cos(aa), cy + (R0 * 1.05) * Math.sin(aa) + 3); }
      } else if (answer.kind === "calendar") {
        // One block per year (the latest three), Monday on top, a column per week, like a ledger of days.
        var days = answer.days, keys = Object.keys(days).sort(); if (!keys.length) return;
        var years = []; keys.forEach(function (x) { var yr = Number(x.slice(0, 4)); if (years.indexOf(yr) < 0) years.push(yr); }); years = years.slice(-3);
        var dm = Math.max.apply(null, keys.map(function (x) { return days[x]; }).concat([1]));
        var cell = Math.max(6, Math.min((R - L - 30) / 54, (Bm - T - 30 * years.length) / (9 * years.length)));
        years.forEach(function (yr, yi) {
          var top = T + 10 + yi * (cell * 7 + 44), jan1 = Date.UTC(yr, 0, 1), off = (new Date(jan1).getUTCDay() + 6) % 7;
          c.fillStyle = "rgba(225,230,245,.8)"; c.textAlign = "right"; c.fillText(String(yr), L - 10, top + 14 + cell * 3.5);
          for (var t2 = jan1; t2 < Date.UTC(yr + 1, 0, 1); t2 += 86400000) {
            var dd = new Date(t2), doy = Math.round((t2 - jan1) / 86400000), col2 = Math.floor((doy + off) / 7), row = (dd.getUTCDay() + 6) % 7;
            var v = days[dd.toISOString().slice(0, 10)] || 0, x9 = L + 20 + col2 * cell, y9 = top + 14 + row * cell;
            if (v) { c.globalCompositeOperation = "lighter"; c.fillStyle = "rgba(184,166,255," + (0.22 + 0.78 * v / dm) + ")"; } else c.fillStyle = "rgba(120,130,160,.07)";
            c.fillRect(x9, y9, cell - 2, cell - 2); c.globalCompositeOperation = "source-over";
            if (dd.getUTCDate() === 1) { c.fillStyle = "rgba(160,170,195,.6)"; c.textAlign = "left"; c.fillText(MONTHS[dd.getUTCMonth()], x9, top + 6); }
          }
        });
      } else if (answer.kind === "chord") {
        var sp = answer.spaces, mx = answer.matrix, n3 = sp.length; if (!n3) return;
        var tot2 = sp.map(function (_, i7) { var s2 = 0; for (var j2 = 0; j2 < n3; j2++) s2 += mx[i7][j2] + mx[j2][i7]; return s2 || 1; }), sum = tot2.reduce(function (a3, b3) { return a3 + b3; }, 0);
        var ccx = W / 2, ccy = H / 2, CR = Math.min(W, H) * 0.38, gap = 0.04, ang = 0, arcs = [];
        sp.forEach(function (s3, i8) { var span = (2 * Math.PI - gap * n3) * tot2[i8] / sum; arcs.push([ang, ang + span]); ang += span + gap; });
        var mxv = 1; for (var a1 = 0; a1 < n3; a1++) for (var b1 = 0; b1 < n3; b1++) if (a1 !== b1) mxv = Math.max(mxv, mx[a1][b1] + mx[b1][a1]);
        c.globalCompositeOperation = "lighter";
        for (var x1 = 0; x1 < n3; x1++) for (var y1 = x1 + 1; y1 < n3; y1++) {
          var v2 = mx[x1][y1] + mx[y1][x1]; if (!v2) continue;
          var f = v2 / mxv, p1 = (arcs[x1][0] + arcs[x1][1]) / 2, p2 = (arcs[y1][0] + arcs[y1][1]) / 2;
          var gr = c.createLinearGradient(ccx + CR * Math.cos(p1), ccy + CR * Math.sin(p1), ccx + CR * Math.cos(p2), ccy + CR * Math.sin(p2));
          gr.addColorStop(0, hexA(colourOf(sp[x1]), 0.1 + 0.45 * f)); gr.addColorStop(1, hexA(colourOf(sp[y1]), 0.1 + 0.45 * f));
          c.strokeStyle = gr; c.lineWidth = 0.6 + 7 * f;
          c.beginPath(); c.moveTo(ccx + CR * Math.cos(p1), ccy + CR * Math.sin(p1)); c.quadraticCurveTo(ccx, ccy, ccx + CR * Math.cos(p2), ccy + CR * Math.sin(p2)); c.stroke();
        }
        c.globalCompositeOperation = "source-over";
        sp.forEach(function (s4, i9) { c.strokeStyle = colourOf(s4); c.lineWidth = 6; c.beginPath(); c.arc(ccx, ccy, CR + 6, arcs[i9][0], arcs[i9][1]); c.stroke(); var mid2 = (arcs[i9][0] + arcs[i9][1]) / 2; c.fillStyle = "rgba(225,230,245,.85)"; c.textAlign = Math.cos(mid2) >= 0 ? "left" : "right"; c.fillText(s4, ccx + (CR + 18) * Math.cos(mid2), ccy + (CR + 18) * Math.sin(mid2) + 3); });
      } else if (answer.kind === "lifelines") {
        var ls = answer.lifelines; if (!ls.length) return;
        var t0 = Math.min.apply(null, ls.map(function (l) { return Date.parse(l.first); })), t1 = Math.max.apply(null, ls.map(function (l) { return Date.parse(l.last); })), span2 = Math.max(1, t1 - t0);
        var xd = function (d2) { return L + 60 + (R - L - 60) * (Date.parse(d2) - t0) / span2; }, rowH = Math.min(34, (Bm - T) / ls.length);
        ls.forEach(function (l, i10) {
          var y = T + 10 + i10 * rowH, col3 = colourOf(l.space);
          c.fillStyle = "rgba(220,225,240,.8)"; c.textAlign = "right"; c.fillText(l.space, L + 50, y + 3);
          var g3 = c.createLinearGradient(xd(l.first), 0, xd(l.last), 0); g3.addColorStop(0, hexA(col3, 0.2)); g3.addColorStop(1, hexA(col3, 0.9));
          c.strokeStyle = g3; c.lineWidth = 2; c.beginPath(); c.moveTo(xd(l.first), y); c.lineTo(Math.max(xd(l.last), xd(l.first) + 2), y); c.stroke();
          c.fillStyle = col3; c.beginPath(); c.arc(xd(l.last), y, 3, 0, 6.2832); c.fill();
          c.fillStyle = "rgba(160,170,195,.6)"; c.textAlign = "left"; c.fillText(l.months + " mo", xd(l.last) + 8, y + 3);
        });
      } else if (answer.kind === "balance") {
        var bl = answer.balance, x0 = L; if (!bl.length) return;
        bl.forEach(function (b4) { var w2 = (R - L) * b4.share; c.fillStyle = hexA(colourOf(b4.space), 0.75); c.fillRect(x0, H / 2 - 18, Math.max(1, w2 - 2), 36); if (w2 > 60) { c.fillStyle = "rgba(10,10,20,.9)"; c.textAlign = "left"; c.fillText(b4.space + " " + Math.round(b4.share * 100) + "%", x0 + 6, H / 2 + 4); } x0 += w2; });
      } else if (answer.kind === "ranks") {
        var rk = answer.ranks.slice(0, 16), rm = Math.max.apply(null, rk.map(function (x) { return x.links; }).concat([1])), rh = Math.min(26, (Bm - T) / Math.max(1, rk.length));
        rk.forEach(function (x, i11) { var y2 = T + i11 * rh, w3 = (R - L - 180) * x.links / rm; c.fillStyle = "rgba(220,225,240,.8)"; c.textAlign = "right"; c.fillText(x.title.length > 28 ? x.title.slice(0, 27) + "…" : x.title, L + 170, y2 + rh * 0.6); var g4 = c.createLinearGradient(L + 180, 0, L + 180 + w3, 0); g4.addColorStop(0, "rgba(140,170,255,.3)"); g4.addColorStop(1, "rgba(190,160,255,.85)"); c.fillStyle = g4; c.fillRect(L + 180, y2 + rh * 0.25, Math.max(2, w3), rh * 0.5); c.fillStyle = "rgba(160,170,195,.7)"; c.textAlign = "left"; c.fillText(String(x.links), L + 186 + w3, y2 + rh * 0.6); });
      }
    }
    function smooth(c, pts, start) { pts.forEach(function (p, i) { if (i === 0) { if (start) c.moveTo(p[0], p[1]); else c.lineTo(p[0], p[1]); return; } var q0 = pts[i - 1], mx = (q0[0] + p[0]) / 2; c.bezierCurveTo(mx, q0[1], mx, p[1], p[0], p[1]); }); }
    function axisTime(c, buckets, xs, y) { var step = Math.max(1, Math.ceil(buckets.length / 10)); c.fillStyle = "rgba(160,170,195,.6)"; c.textAlign = "center"; buckets.forEach(function (b, i) { if (i % step === 0 || i === buckets.length - 1) c.fillText(b.length === 7 ? MONTHS[Number(b.slice(5, 7)) - 1] + " " + b.slice(2, 4) : b, xs(i), y); }); }

    // ---- interaction -----------------------------------------------------------------------------------------------------
    function pick(x, y) {
      if (!grid) return null;
      var best = null, bd = 144, gx = Math.floor(x / 20), gy = Math.floor(y / 20);
      for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) (grid[(gx + dx) + ":" + (gy + dy)] || []).forEach(function (p) { var s = placed[p.id], d = (s[0] - x) * (s[0] - x) + (s[1] - y) * (s[1] - y); if (d < bd) { bd = d; best = p; } });
      return best;
    }
    var drag = null;
    canvas.addEventListener("mousedown", function (e) { drag = { x: e.clientX, y: e.clientY, px: panX, py: panY, moved: false }; });
    window.addEventListener("mouseup", function () { setTimeout(function () { drag = null; }, 0); });
    canvas.addEventListener("mousemove", function (e) {
      if (answer && answerKind !== "quiet") return;
      var r = canvas.getBoundingClientRect();
      if (drag && e.buttons) { panX = tpx = drag.px + e.clientX - drag.x; panY = tpy = drag.py + e.clientY - drag.y; drag.moved = drag.moved || Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 4; paint(); return; }
      var p = pick(e.clientX - r.left, e.clientY - r.top), id = p ? p.id : null;
      if (id !== hover) { hover = id; paint(); }
      if (p) { var n = view.notes[p.id]; tip.hidden = false; tip.textContent = ""; tip.appendChild(h("b", { text: n.title })); tip.appendChild(h("span", { text: " " + n.space + (n.date ? " · " + n.date : "") + (n.status !== "current" ? " · " + n.status : "") + (n.untrusted ? " · written by a model" : "") + " · " + (n.links + n.backlinks) + " links" })); tip.style.left = (e.clientX - r.left + 14) + "px"; tip.style.top = (e.clientY - r.top + 14) + "px"; } else tip.hidden = true;
    });
    canvas.addEventListener("mouseleave", function () { hover = null; tip.hidden = true; paint(); });
    // A click on a point opens it and brings it to the middle, closer; a double click on nothing shows the whole again.
    canvas.addEventListener("click", function (e) { if (drag && drag.moved) return; if (answer && answerKind !== "quiet") return; var r = canvas.getBoundingClientRect(), p = pick(e.clientX - r.left, e.clientY - r.top); if (p) { openNote(p.id); focusPoint(p.id); } else clearSel(); });
    canvas.addEventListener("dblclick", function (e) { var r = canvas.getBoundingClientRect(); if (!pick(e.clientX - r.left, e.clientY - r.top)) aim(1, 0, 0); });
    // The camera: wheel, pinch and touch (gestures.js) set a target, and it eases there by the clock; the point under
    // the pointer stays under it. The loop runs only while it moves, and stops for good once the page has left.
    function centre() { var gg = geo || size(); return [gg.w / 2, (gg.h - 40) / 2]; }
    function glide(t) {
      camRaf = 0;
      if (canvas.isConnected) seen = true; else if (seen) return;
      var dt = camLast ? Math.min(0.05, (t - camLast) / 1000) : 1 / 60, c = reduced ? 1 : 1 - Math.exp(-dt * 10); camLast = t;
      zoom += (tz - zoom) * c; panX += (tpx - panX) * c; panY += (tpy - panY) * c;
      var done = Math.abs(tz - zoom) < zoom * 0.0015 && Math.abs(tpx - panX) < 0.3 && Math.abs(tpy - panY) < 0.3;
      if (done) { zoom = tz; panX = tpx; panY = tpy; camLast = 0; }
      paint();
      if (!done) camRaf = requestAnimationFrame(glide);
    }
    function aim(z, px, py) { tz = Math.max(0.4, Math.min(14, z)); tpx = px; tpy = py; if (!camRaf) { camLast = 0; camRaf = requestAnimationFrame(glide); } }
    function focusPoint(id) { var s0 = placed[id]; if (!s0) return; var c0 = centre(), z = Math.max(tz, 2.4); aim(z, -(s0[0] - c0[0] - panX) * z / zoom, -(s0[1] - c0[1] - panY) * z / zoom); }
    if (window.PurserGestures) window.PurserGestures.attach(canvas, {
      zoomAt: function (f, x, y) { var c0 = centre(), z = Math.max(0.4, Math.min(14, tz * f)), k = z / tz; aim(z, (x - c0[0]) - (x - c0[0] - tpx) * k, (y - c0[1]) - (y - c0[1] - tpy) * k); },
      panBy: function (dx, dy) { panX += dx; panY += dy; tpx += dx; tpy += dy; paint(); },
    });
    window.addEventListener("resize", function () { paint(); });
    document.addEventListener("keydown", function (e) { if (!document.body.contains(box)) return; if (e.key === "Escape") clearSel(); if (e.key === "/" && document.activeElement !== q) { e.preventDefault(); q.focus(); } });

    function clearSel() { selected = null; trail = {}; selInfo.textContent = ""; if (engine) engine.select(null, {}); paint(); }

    function drawList() {
      list.textContent = "";
      var rows = view.points.filter(visible).map(function (p) { return view.notes[p.id]; }).sort(function (a, b) { return (b.date || "").localeCompare(a.date || "") || a.title.localeCompare(b.title); });
      var t = h("table", { cls: "bs-table" }, h("caption", { text: rows.length + " notes, newest first" }), h("thead", null, h("tr", null, ["Note", "Space", "Date", "Status", "Links"].map(function (x) { return h("th", { scope: "col", text: x }); }))));
      var tb = h("tbody");
      rows.slice(0, 2000).forEach(function (n) { tb.appendChild(h("tr", null, h("td", null, ui("note", n.title, function () { openNote(n.id); })), h("td", { text: n.space }), h("td", { text: n.date || "" }), h("td", { text: n.status + (n.untrusted ? " (model)" : "") }), h("td", { text: String(n.links + n.backlinks) }))); });
      t.appendChild(tb); list.appendChild(t);
      if (rows.length > 2000) list.appendChild(h("p", { cls: "faint", text: "The first 2,000 of " + rows.length + " are listed; narrow the filter for the rest." }));
    }

    var WHO = { model: "a model", web: "the web", mail: "mail", "import": "an import" };
    /** The detail of one note (brain.inspect): every field with where it was read, freshness, confidence as written,
     *  its links both ways with their weight, what leads nowhere, its cluster, its timeline, and what the Brain refuses. */
    function renderInspect(box2, d) {
      box2.textContent = "";
      var badges = h("div", { cls: "bi-badges" });
      [[d.status, d.status === "current" ? "ok" : "warn"], [d.signals.untrusted ? "written by " + (WHO[d.signals.untrusted] || d.signals.untrusted) + ": read as data" : null, "warn"], [d.signals.private ? "private: never to a model" : null, "info"], [d.signals.readOnly ? "the repository's docs, read-only" : null, "info"]]
        .forEach(function (b) { if (b[0]) badges.appendChild(h("span", { cls: "bi-badge bi-" + b[1], text: b[0] })); });
      box2.appendChild(badges);
      box2.appendChild(h("p", { cls: "bi-fresh", text: d.freshness.says + " " + d.confidence.says }));
      var dl = h("dl", { cls: "bi-facts" });
      d.facts.forEach(function (f) { dl.appendChild(h("dt", { text: f.field })); dl.appendChild(h("dd", null, h("span", { cls: f.value === null ? "faint" : "", text: f.value === null ? "—" : f.value }), h("span", { cls: "bi-from", text: f.from }))); });
      box2.appendChild(dl);
      if (d.refused.length) {
        box2.appendChild(h("h3", { text: "What the Brain will not do with it" }));
        var rl = h("ul", { cls: "plain bi-refused" });
        d.refused.forEach(function (x) { rl.appendChild(h("li", null, h("b", { text: x.what }), h("span", { text: " " + x.why }))); });
        box2.appendChild(rl);
      }
      function rels(title, list) {
        if (!list.length) return;
        box2.appendChild(h("h3", { text: title + " · " + list.length }));
        var ul = h("ul", { cls: "plain bi-rels" });
        list.slice(0, 16).forEach(function (x) { ul.appendChild(h("li", null, h("span", { cls: "bd-sim", style: "width:" + Math.min(60, x.weight * 12) + "px", title: "weight " + x.weight }), ui("note", x.title, function () { openNote(x.id); }), h("span", { cls: "faint", text: (x.mutual ? "both ways" : "") + (x.shared ? (x.mutual ? " · " : "") + x.shared + " shared" : "") + (x.status !== "current" ? " · " + x.status : "") }))); });
        box2.appendChild(ul);
      }
      rels("Links out", d.out); rels("Links in", d.in);
      if (d.dangling.length) box2.appendChild(h("p", { cls: "faint", text: "Links to no note yet: " + d.dangling.join(", ") }));
      box2.appendChild(h("p", { cls: "faint", text: "Reach: " + d.reach.one + " in one step, " + d.reach.two + " more in two · " + d.cluster.space + ": " + d.cluster.notes + " notes, " + Math.round(d.cluster.share * 100) + "% of the record" }));
      if (d.timeline.length) { var tl = h("ol", { cls: "bi-time" }); d.timeline.forEach(function (x) { tl.appendChild(h("li", null, h("span", { cls: "bi-at", text: x.at }), h("span", { text: " " + x.what }))); }); box2.appendChild(tl); }
      box2.appendChild(h("div", { cls: "bi-acts" },
        ui("pick", "On the graph", function () { toGraph(function () { engine.focus(d.id); }); }),
        ui("pick", "Focus 1 step", function () { toGraph(function () { selected = d.id; engine.focusDepth(d.id, 1); }); }),
        ui("pick", "Focus 2 steps", function () { toGraph(function () { selected = d.id; engine.focusDepth(d.id, 2); }); }),
        ui("pick", "Only " + d.space, function () { filt.space = d.space; load(); })));
    }
    /** Switch to the graph (if not there) and act on it once it holds the notes. */
    function toGraph(fn) {
      if (opt.form === "graph" && engine && engine.size()) { fn(); return; }
      opt.form = "graph"; answerKind = "quiet"; answer = null; load();
      var tries = 0, wait = setInterval(function () { if (engine && engine.size()) { clearInterval(wait); fn(); } else if (++tries > 16) clearInterval(wait); }, 250);
    }
    /** Where an answer comes from (brain.sources): the notes used with source, author, age and confidence as written,
     *  those read as data, and those refused with why. Nothing here is scored by the page; it says what the notes say. */
    function loadSources(body, title) {
      call("brain.sources", body, function (r) {
        sourcesBox.textContent = ""; sourcesBox.hidden = false;
        sourcesBox.appendChild(h("div", { cls: "bd-head" }, h("h3", { text: title }), ui("close", "×", function () { sourcesBox.hidden = true; if (engine) engine.select(selected, trail); })));
        if (!r || !r.ok) { sourcesBox.appendChild(h("p", { cls: "faint", text: (r && r.message) || "The brain did not answer" })); return; }
        var d = r.data;
        sourcesBox.appendChild(h("p", { cls: "bi-fresh", text: d.says }));
        var ul = h("ul", { cls: "plain bi-used" });
        d.used.forEach(function (u) {
          var meta = [u.by === "cited" ? "cited" : "found by its words" + (u.score !== null ? " " + u.score : ""), u.source ? "source: " + u.source : "no source written", "by " + u.author,
            u.latest ? u.latest + (u.days !== null ? ", " + u.days + " days" : "") : "undated", "confidence " + (u.confidenceStated ? u.confidence : "not written"), u.status !== "current" ? u.status : ""].filter(Boolean).join(" · ");
          ul.appendChild(h("li", { cls: u.as === "data" ? "bi-data" : "" }, ui("note", u.title, function () { openNote(u.path); }), u.as === "data" ? h("span", { cls: "bi-badge bi-warn", text: "written by " + (WHO[u.untrusted] || u.untrusted) + ": read as data" }) : h("span"), h("span", { cls: "bi-from", text: meta })));
        });
        if (d.used.length) sourcesBox.appendChild(ul);
        if (d.refused.length) {
          sourcesBox.appendChild(h("h3", { text: "Refused · " + d.refused.length }));
          var rl = h("ul", { cls: "plain bi-refused" });
          d.refused.forEach(function (x) { rl.appendChild(h("li", null, h("b", { text: x.title }), h("span", { text: " " + x.why }))); });
          sourcesBox.appendChild(rl);
        }
        if (d.used.length) sourcesBox.appendChild(h("div", { cls: "bi-acts" }, ui("pick", "Light them on the graph", function () { var lit = {}; d.used.forEach(function (u, i) { lit[u.path] = i + 1; }); toGraph(function () { engine.select(null, lit); engine.focus(d.used[0].path); }); })));
      });
    }
    function openNote(id) {
      selected = id; trail = {};
      call("brain.living", { path: id }, function (r) {
        if (!r || !r.ok) return;
        var d = r.data;
        (d.rests_on || []).forEach(function (x) { trail[x.id] = x.depth; });
        if (engine) engine.select(id, trail);
        selInfo.textContent = "";
        selInfo.appendChild(h("b", { text: String((d.rests_on || []).length) }));
        selInfo.appendChild(h("span", { text: " " + (d.title || d.path) + " and what it rests on" }));
        selInfo.appendChild(ui("close", "Clear", clearSel));
        paint();
        living.textContent = "";
        living.appendChild(h("div", { cls: "bd-head" }, h("h2", { text: d.title || d.path }), ui("close", "×", function () { clearSel(); living.textContent = ""; living.appendChild(h("h2", { text: "Living file" })); })));
        var SIG = { valid: ["sig-ok", "Signed: as Purser wrote it"], invalid: ["sig-bad", "Changed outside Purser: read it as untrusted"], unsigned: ["sig-none", "Not signed"], "read-only": ["sig-none", "The repository's docs, read-only"] };
        var sg = SIG[d.signature] || SIG.unsigned;
        living.appendChild(h("p", { cls: "sig " + sg[0], role: "note", text: sg[1] }));
        var inspectBox = h("div", { cls: "bd-inspect" }); living.appendChild(inspectBox);
        call("brain.inspect", { path: d.path }, function (ir) { if (ir && ir.ok && ir.data && selected === d.path) renderInspect(inspectBox, ir.data); });
        living.appendChild(h("p", { cls: "faint", text: Math.round(d.sourced * 100) + "% of its lines name a source · " + d.backlinks.length + " notes link here · rests on " + (d.rests_on || []).length }));
        var ol = h("ol", { cls: "bd-lines" });
        d.lines.slice(0, 400).forEach(function (l) { ol.appendChild(h("li", { cls: "from-" + l.from }, h("span", { cls: "line", text: l.text.replace(/^#+\s*/, "") }), h("span", { cls: "src", text: l.sources.length ? l.sources.join(" · ") : "no source" }))); });
        living.appendChild(ol);
        if (d.rests_on && d.rests_on.length) {
          living.appendChild(h("h3", { text: "What it rests on" }));
          var rl = h("ul", { cls: "plain bd-rests" });
          d.rests_on.slice(0, 24).forEach(function (x) { var n = view && view.notes[x.id]; rl.appendChild(h("li", { style: "padding-left:" + ((x.depth - 1) * 12) + "px" }, ui("note", (n ? n.title : x.id.replace(/\.md$/, "")), function () { openNote(x.id); }))); });
          living.appendChild(rl);
        }
        if (d.related && d.related.length) {
          living.appendChild(h("h3", { text: "Related, not linked yet" }));
          var rel = h("ul", { cls: "plain" });
          d.related.forEach(function (x) { var b = act("call.brain.link", function () { call("brain.link", { from: d.path, to: x.path }, function () { openNote(d.path); load(); }); }, { label: "Link" }); rel.appendChild(h("li", { cls: "bd-rel" }, ui("note", x.title, function () { openNote(x.path); }), h("span", { cls: "faint", text: x.shared.slice(0, 3).join(", ") }), b)); });
          living.appendChild(rel);
        }
        // Close in meaning: the nearest notes by cosine over the embeddings made on this machine.
        var closeBox = h("div"); living.appendChild(closeBox);
        call("brain.closest", { path: d.path }, function (cr) {
          if (!cr || !cr.ok || !cr.data.length) return;
          closeBox.appendChild(h("h3", { text: "Close in meaning" }));
          var cl = h("ul", { cls: "plain bd-close" });
          cr.data.forEach(function (x) { var n = view && view.notes[x.id]; cl.appendChild(h("li", null, h("span", { cls: "bd-sim", style: "width:" + Math.round(x.similarity * 60) + "px" }), h("span", { cls: "bd-simv", text: x.similarity.toFixed(2) }), ui("note", n ? n.title : x.id.replace(/\.md$/, ""), function () { openNote(x.id); }))); });
          closeBox.appendChild(cl);
        });
        if (d.versions && d.versions.length > 1) {
          living.appendChild(h("h3", { text: "Versions (" + d.versions.length + ")" }));
          var vl = h("ul", { cls: "plain" }), diffBox = h("div", { cls: "brain-diff" });
          d.versions.slice(1).forEach(function (ver) {
            vl.appendChild(h("li", null, ui("pick", ver.at.slice(0, 16).replace("T", " ") + " · " + ver.subject, function () {
              call("brain.version", { path: d.path, commit: ver.commit }, function (x) {
                diffBox.textContent = "";
                if (!x || !x.ok || x.data.text === null) { diffBox.appendChild(h("p", { cls: "faint", text: "That version is not in the history." })); return; }
                diffBox.appendChild(h("p", { cls: "faint", text: "Since " + ver.at.slice(0, 10) + ": added lines green, removed lines red." }));
                x.data.diff.forEach(function (l) { if (l.op !== "same") diffBox.appendChild(h("div", { cls: "diff-" + l.op, text: (l.op === "added" ? "+ " : "− ") + l.text })); });
              });
            })));
          });
          living.appendChild(vl); living.appendChild(diffBox);
        }
        var conf = act("call.brain.confirm", function () { call("brain.confirm", { path: d.path }, function () { load(); }); }, { label: "It still holds" });
        if (conf) living.appendChild(conf);
      });
    }

    // ---- the summary under the living file: digest, contradictions, remember -------------------------------------
    read("brain").then(function (r) {
      if (!r || !r.ok) return;
      var d = r.data;
      var names2 = function (xs) { return xs.length ? h("ul", { cls: "plain" }, xs.slice(0, 6).map(function (n) { return h("li", null, ui("note", n.title, function () { openNote(n.id); })); })) : h("p", { cls: "faint", text: "None" }); };
      drawer.appendChild(h("section", { cls: "bd-card" }, h("h3", { text: "Today · " + d.digest.day }), h("p", { cls: "faint", text: d.digest.learned.length + " learned · " + d.digest.superseded.length + " superseded · " + d.digest.waiting.length + " waiting on you" }), names2(d.digest.waiting.concat(d.digest.learned))));
      drawer.appendChild(h("section", { cls: "bd-card" }, h("h3", { text: "Contradictions · " + d.contradictions.length }),
        d.contradictions.length ? h("ul", { cls: "plain" }, d.contradictions.slice(0, 8).map(function (c) { return h("li", null, h("span", { cls: "faint", text: c.space + " · " + c.subject + ": " }), c.claims.map(function (x) { return ui("note", x.claim, function () { openNote(x.path); }); })); })) : h("p", { cls: "faint", text: "No two current notes disagree." })));
      var rt = h("input", { cls: "bp-select", placeholder: "Title", "aria-label": "Title" }), rs = h("input", { cls: "bp-select", placeholder: "Space (a folder)", "aria-label": "Space" }), rb = h("textarea", { cls: "bp-select", rows: "3", placeholder: "What to remember", "aria-label": "Text" }), rsrc = h("input", { cls: "bp-select", placeholder: "Source", "aria-label": "Source" });
      var rem = act("call.brain.remember", function () { call("brain.remember", { title: rt.value, space: rs.value, body: rb.value, source: rsrc.value || undefined }, function () { load(); }); }, { primary: true });
      if (rem) drawer.appendChild(h("section", { cls: "bd-card bd-rem" }, h("h3", { text: "Remember" }), rt, rs, rb, rsrc, rem));
    });

    load();
    var live = setInterval(function () { if (gone()) { clearInterval(live); return; } if (!document.hidden && !playing && !drag && answerKind === "quiet") load(); }, 30000);
  }

  window.PurserBrain = { mount: mount };
})();
