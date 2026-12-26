// The two graphs of Purser OS Workstation's apps, drawn as SVG through the DOM (no markup strings):
//   PurserGraph.agents(d, selected, reduced, onPick)  the agents hub: Purser's agents and capabilities as a network,
//     edges labelled with the data that flows, pulses running along an edge while a task on it runs (SVG animateMotion:
//     no script per frame; none under reduced motion)
//   PurserGraph.notes(graph, current, onPick)         the knowledge base's link graph around a note (a few hundred
//     steps of a force layout, computed once, deterministic)
/* global document, window */
"use strict";
(function () {
  var NS = "http://www.w3.org/2000/svg";
  function s(tag, attrs) { var el = document.createElementNS(NS, tag); for (var k in attrs || {}) el.setAttribute(k, attrs[k]); for (var i = 2; i < arguments.length; i++) if (arguments[i]) el.appendChild(arguments[i]); return el; }
  function text(x, y, t, cls, anchor) { var e = s("text", { x: x, y: y, class: cls || "", "text-anchor": anchor || "middle" }); e.textContent = t; return e; }
  var COLOR = { money: "#6ea8ff", trust: "#34d399", security: "#8b93ff", assist: "#a8c6ff", ship: "#f5b544" };
  var POS = { reader: [90, 120], checker: [290, 80], coder: [490, 120], payer: [690, 80], vault: [900, 250], sentinel: [120, 330], guard: [400, 300], defense: [660, 360], release: [110, 520], knowledge: [420, 520], ask: [740, 530] };
  var CODE = { reader: "RD", checker: "CK", coder: "CD", payer: "PY", vault: "VT", sentinel: "SN", guard: "GD", defense: "DF", ask: "AS", knowledge: "KB", release: "RL" };
  var live = { svg: null, edges: [], kindNode: {} };

  function rng(seed) { return function () { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }; }
  function curve(a, b) { var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1], k = 0.18; return "M" + a[0] + "," + a[1] + " Q" + (mx - dy * k) + "," + (my + dx * k) + " " + b[0] + "," + b[1]; }

  function agents(d, selected, reduced, onPick) {
    var svg = s("svg", { viewBox: "0 10 1000 600", class: "graph", role: "img", "aria-label": "Purser's agents and the data between them" });
    var defs = s("defs");
    Object.keys(COLOR).forEach(function (g) { var rg = s("radialGradient", { id: "glow-" + g }); rg.appendChild(s("stop", { offset: "0", "stop-color": COLOR[g], "stop-opacity": ".55" })); rg.appendChild(s("stop", { offset: "1", "stop-color": COLOR[g], "stop-opacity": "0" })); defs.appendChild(rg); });
    svg.appendChild(defs);
    // The field: faint neurons and synapses behind the real network (decoration, deterministic).
    var r = rng(7), field = s("g", { opacity: ".55" }), pts = [];
    for (var i = 0; i < 70; i++) pts.push([20 + r() * 960, 20 + r() * 610]);
    pts.forEach(function (p, i2) { pts.slice(i2 + 1).forEach(function (q) { var dd = Math.hypot(p[0] - q[0], p[1] - q[1]); if (dd < 95) field.appendChild(s("line", { x1: p[0], y1: p[1], x2: q[0], y2: q[1], stroke: "rgba(157,184,255," + (0.1 - dd / 1400).toFixed(3) + ")", "stroke-width": ".8" })); }); field.appendChild(s("circle", { cx: p[0], cy: p[1], r: 1.4, fill: "rgba(168,198,255,.35)" })); });
    svg.appendChild(field);
    var active = {};
    (d.activity || []).forEach(function (a) { if (a.state === "running") active[a.node] = true; });
    live = { svg: svg, edges: [], kindNode: {} };
    (d.tasks || []).forEach(function (t) { live.kindNode[t.kind] = t.node; });
    d.edges.forEach(function (e, n) {
      var a = POS[e.from], b = POS[e.to]; if (!a || !b) return;
      var id = "edge-" + n, path = s("path", { id: id, d: curve(a, b), class: "gedge" + (active[e.from] || active[e.to] ? " live" : "") });
      svg.appendChild(path);
      var mid = [(a[0] + b[0]) / 2 - (b[1] - a[1]) * 0.09, (a[1] + b[1]) / 2 + (b[0] - a[0]) * 0.09];
      // A steep pair (the Payer and the Vault): the label in two lines right of its own curve, clear of the name under the node.
      var steep = a[1] - b[1] > 100 && a[0] > b[0], cutAt = steep ? e.data.indexOf(" ", e.data.length / 2 - 1) : -1;
      var lab = text(mid[0] + (steep ? 22 : 0), mid[1] - (steep ? 10 : 6), cutAt > 0 ? e.data.slice(0, cutAt) : e.data, "", steep ? "start" : "middle");
      if (cutAt > 0) lab.appendChild(s("tspan", { x: mid[0] + 22, dy: 15 })).textContent = e.data.slice(cutAt + 1); svg.appendChild(lab); lab.setAttribute("fill", "#6f7b93"); lab.setAttribute("font-size", "12"); lab.setAttribute("font-family", "Inter");
      live.edges.push({ from: e.from, to: e.to, id: id, path: path });
      if (!reduced && (active[e.from] || active[e.to])) addPulse(svg, id);
    });
    d.nodes.forEach(function (n) {
      var p = POS[n.id]; if (!p) return;
      var col = COLOR[n.group] || "#94a3b8", sel = n.id === selected;
      var g = s("g", { class: "gnode" + (sel ? " sel" : ""), transform: "translate(" + p[0] + "," + p[1] + ")", tabindex: "0", role: "button", "aria-label": n.label + ": " + n.state, "data-ui": "node", "data-node": n.id });
      g.appendChild(s("circle", { r: sel ? 66 : 52, fill: "url(#glow-" + n.group + ")" }));
      g.appendChild(s("circle", { r: 31, class: "ag-node", fill: "#0d1528", stroke: col, "stroke-width": sel ? 2.6 : 1.5 }));
      g.appendChild(s("circle", { r: 23, fill: "none", stroke: col, "stroke-opacity": ".35", "stroke-dasharray": "2 4" }));
      var dot = s("circle", { cx: 22, cy: -22, r: 6, fill: n.state === "running" ? "#6ea8ff" : n.state === "ok" || n.state === "ready" ? "#34d399" : n.state === "failed" || n.state === "down" ? "#f87171" : n.state === "waiting" ? "#f5b544" : "#94a3b8", stroke: "#05070d", "stroke-width": "2" });
      g.appendChild(dot);
      var ini = text(0, 5, CODE[n.id] || n.label.slice(0, 2).toUpperCase(), ""); ini.setAttribute("fill", col); ini.setAttribute("font-size", "14"); ini.setAttribute("font-weight", "700"); ini.setAttribute("font-family", "Inter"); g.appendChild(ini);
      g.appendChild(text(0, 52, n.label, ""));
      g.appendChild(text(0, 67, n.state, "sub"));
      if (active[n.id] && !reduced) { var ring = s("circle", { r: 27, fill: "none", stroke: col, "stroke-width": "2" }); ring.appendChild(s("animate", { attributeName: "r", values: "27;44", dur: "1.6s", repeatCount: "indefinite" })); ring.appendChild(s("animate", { attributeName: "stroke-opacity", values: ".8;0", dur: "1.6s", repeatCount: "indefinite" })); g.appendChild(ring); }
      g.addEventListener("click", function () { onPick(n.id); });
      g.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") onPick(n.id); });
      g.style.cursor = "pointer";
      svg.appendChild(g);
    });
    return svg;
  }
  function addPulse(svg, id) {
    for (var k = 0; k < 2; k++) {
      var c = s("circle", { r: 3.6, class: "pulse" });
      var m = s("animateMotion", { dur: "2.2s", repeatCount: "indefinite", begin: (k * 1.1) + "s" });
      m.appendChild(s("mpath", { href: "#" + id }));
      c.appendChild(m);
      svg.appendChild(c);
    }
  }
  /** A task started or finished: pulses on its node's edges while it runs. */
  function activity(kind, state) {
    var node = live.kindNode[kind]; if (!live.svg || !node) return;
    live.edges.forEach(function (e) { if (e.from === node || e.to === node) { e.path.setAttribute("class", "gedge" + (state === "running" ? " live" : "")); if (state === "running" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) addPulse(live.svg, e.id); } });
  }

  function notes(graph, current, onPick) {
    var W = 280, H = 250;
    var near = {}; near[current] = true;
    graph.edges.forEach(function (e) { if (e.from === current) near[e.to] = true; if (e.to === current) near[e.from] = true; });
    graph.edges.forEach(function (e) { if (near[e.from] && Object.keys(near).length < 18) near[e.to] = true; });
    var ns = graph.nodes.filter(function (n) { return near[n.id]; }), idx = {}, r = rng(11);
    ns.forEach(function (n, i) { idx[n.id] = i; n._x = W / 2 + (r() - 0.5) * 160; n._y = H / 2 + (r() - 0.5) * 140; if (n.id === current) { n._x = W / 2; n._y = H / 2; } });
    var es = graph.edges.filter(function (e) { return idx[e.from] !== undefined && idx[e.to] !== undefined; });
    for (var it = 0; it < 300; it++) {
      ns.forEach(function (a) { ns.forEach(function (b) { if (a === b) return; var dx = a._x - b._x, dy = a._y - b._y, d2 = Math.max(dx * dx + dy * dy, 40), f = 2600 / d2; a._x += dx * f * 0.02; a._y += dy * f * 0.02; }); });
      es.forEach(function (e) { var a = ns[idx[e.from]], b = ns[idx[e.to]], dx = b._x - a._x, dy = b._y - a._y, d = Math.hypot(dx, dy) || 1, f = (d - 70) * 0.03; a._x += dx / d * f; a._y += dy / d * f; b._x -= dx / d * f; b._y -= dy / d * f; });
      ns.forEach(function (n) { if (n.id === current) { n._x = W / 2; n._y = H / 2; } n._x = Math.max(-400, Math.min(W + 400, n._x)); n._y = Math.max(-400, Math.min(H + 400, n._y)); });
    }
    var minX = Math.min.apply(null, ns.map(function (n) { return n._x; })), maxX = Math.max.apply(null, ns.map(function (n) { return n._x; })), minY = Math.min.apply(null, ns.map(function (n) { return n._y; })), maxY = Math.max.apply(null, ns.map(function (n) { return n._y; }));
    var k = Math.min((W - 70) / Math.max(maxX - minX, 1), (H - 50) / Math.max(maxY - minY, 1), 2.2);
    ns.forEach(function (n) { n._x = W / 2 + (n._x - (minX + maxX) / 2) * k; n._y = H / 2 - 6 + (n._y - (minY + maxY) / 2) * k; });
    var svg = s("svg", { viewBox: "0 0 " + W + " " + H, width: "100%", role: "img", "aria-label": "Notes linked to this one" });
    es.forEach(function (e) { var a = ns[idx[e.from]], b = ns[idx[e.to]]; svg.appendChild(s("line", { x1: a._x, y1: a._y, x2: b._x, y2: b._y, stroke: "rgba(157,184,255,.28)", "stroke-width": "1" })); });
    ns.forEach(function (n) {
      var g = s("g", { transform: "translate(" + n._x.toFixed(1) + "," + n._y.toFixed(1) + ")", "data-ui": "note", tabindex: "0", role: "button", "aria-label": n.title });
      g.appendChild(s("circle", { r: n.id === current ? 7 : 4 + Math.min(n.degree, 6) * 0.4, fill: n.id === current ? "#6ea8ff" : n.readOnly ? "#8b95aa" : "#a8c6ff", stroke: "#05070d", "stroke-width": "1.5" }));
      var t = text(0, 16, n.title.length > 22 ? n.title.slice(0, 21) + "…" : n.title, ""); t.setAttribute("fill", n.id === current ? "#f3f6fc" : "#a3aec4"); t.setAttribute("font-size", "9.5"); t.setAttribute("font-family", "Inter"); g.appendChild(t);
      g.addEventListener("click", function () { onPick(n.id); });
      g.style.cursor = "pointer";
      svg.appendChild(g);
    });
    return svg;
  }
  window.PurserGraph = { agents: agents, notes: notes, activity: activity };
})();
