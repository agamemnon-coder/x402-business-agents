// Purser Print (PRINT.md): reports of the OS made from its own reads, laid out as an intelligence briefing: a dark
// cover with the posture, then pages of figures drawn as SVG (a gauge, a radar, a donut, bars, an area chart, the
// money path's gates as a chain, the agents in their lanes, a payment walked through every gate and the one-cent
// change refused), with the detail in tables after. Printed, or saved as a PDF from the print dialog.
// Nothing new is read: a report asks only calls the desk already answers, with the role's own rights. The desk's CSP
// loads no image, so every figure is SVG built element by element; every text is set as text, never parsed.
/* global document, window, setTimeout, clearTimeout */
"use strict";
(function () {
  var h = null, NS = "http://www.w3.org/2000/svg";
  var SEV = { critical: "#e5484d", high: "#f76b15", medium: "#f5b91a", low: "#3e63dd" };
  var POST = { calm: "#12a594", guarded: "#3e63dd", elevated: "#f5b91a", high: "#f76b15", severe: "#e5484d" };
  var LVL = { ok: "#12a594", warn: "#f5b91a", bad: "#e5484d" };
  var LANE = { money: "#3e63dd", security: "#e5484d", assist: "#8e4ec6", ship: "#12a594" };

  // ---- building blocks -------------------------------------------------------------------------------------------------
  function s(tag, a) {
    var el = document.createElementNS(NS, tag), k;
    // A style goes through the CSSOM (allowed by the CSP), never as an attribute.
    for (k in a || {}) { if (k === "text") el.textContent = a[k]; else if (k === "style") el.style.cssText = a[k]; else if (a[k] !== null && a[k] !== undefined) el.setAttribute(k, String(a[k])); }
    for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (Array.isArray(c)) c.forEach(function (x) { if (x) el.appendChild(x); }); else if (c) el.appendChild(c); }
    return el;
  }
  function svg(w, ht, cls) { return s("svg", { viewBox: "0 0 " + w + " " + ht, class: "pr-svg " + (cls || ""), role: "img", preserveAspectRatio: "xMidYMid meet" }); }
  function pt(cx, cy, r, a) { return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
  function arc(cx, cy, r, a0, a1) { var p0 = pt(cx, cy, r, a0), p1 = pt(cx, cy, r, a1); return "M" + p0[0].toFixed(2) + " " + p0[1].toFixed(2) + " A" + r + " " + r + " 0 " + (a1 - a0 > Math.PI ? 1 : 0) + " 1 " + p1[0].toFixed(2) + " " + p1[1].toFixed(2); }
  function wedge(cx, cy, r0, r1, a0, a1) { var p0 = pt(cx, cy, r1, a0), p1 = pt(cx, cy, r1, a1), p2 = pt(cx, cy, r0, a1), p3 = pt(cx, cy, r0, a0), lg = a1 - a0 > Math.PI ? 1 : 0; return "M" + p0.join(" ") + " A" + r1 + " " + r1 + " 0 " + lg + " 1 " + p1.join(" ") + " L" + p2.join(" ") + " A" + r0 + " " + r0 + " 0 " + lg + " 0 " + p3.join(" ") + "Z"; }
  function clip(t, n) { t = String(t == null ? "" : t); return t.length > n ? t.slice(0, n - 1) + "…" : t; }
  function stamp() { return new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC"; }
  function ref() { var n = 0, t = Date.now(); for (var i = 0; i < 6; i++) { n = (n * 31 + (t >> (i * 4))) >>> 0; } return "PR-" + n.toString(36).toUpperCase().slice(0, 6); }

  // ---- figures -----------------------------------------------------------------------------------------------------------
  /** The threat gauge: 48 segments over 240°, filled to the level in the colour of its band. */
  function gauge(level, posture, dark) {
    var g = svg(240, 190, "pr-gauge"), cx = 120, cy = 120, r = 92, a0 = Math.PI * 5 / 6, span = Math.PI * 4 / 3, n = 48;
    var defs = s("defs", null, s("filter", { id: "glow" + posture, x: "-50%", y: "-50%", width: "200%", height: "200%" }, s("feGaussianBlur", { stdDeviation: "3", result: "b" }), s("feMerge", null, s("feMergeNode", { in: "b" }), s("feMergeNode", { in: "SourceGraphic" }))));
    g.appendChild(defs);
    for (var i = 0; i < n; i++) {
      var f = i / n, on = f * 100 < level, col = f < 0.1 ? POST.calm : f < 0.3 ? POST.guarded : f < 0.55 ? POST.elevated : f < 0.75 ? POST.high : POST.severe;
      g.appendChild(s("path", { d: wedge(cx, cy, r - 14, r, a0 + span * f + 0.012, a0 + span * (i + 1) / n - 0.012), fill: on ? col : (dark ? "rgba(255,255,255,.08)" : "#e6e8ef"), class: on ? "pr-seg on" : "pr-seg", style: "animation-delay:" + (i * 18) + "ms" }));
    }
    g.appendChild(s("path", { d: arc(cx, cy, r - 24, a0, a0 + span), fill: "none", stroke: dark ? "rgba(255,255,255,.18)" : "#cfd3de", "stroke-width": 1, "stroke-dasharray": "2 4" }));
    [0, 25, 50, 75, 100].forEach(function (v) { var p = pt(cx, cy, r + 10, a0 + span * v / 100); g.appendChild(s("text", { x: p[0], y: p[1] + 3, "text-anchor": "middle", class: "pr-tick", text: String(v) })); });
    var na = a0 + span * level / 100, p1 = pt(cx, cy, r - 30, na), p2 = pt(cx, cy, r + 2, na);
    g.appendChild(s("line", { x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1], stroke: dark ? "#fff" : "#0b1020", "stroke-width": 3, "stroke-linecap": "round" }));
    g.appendChild(s("text", { x: cx, y: cy + 8, "text-anchor": "middle", class: "pr-gauge-num", fill: dark ? "#fff" : "#0b1020", filter: dark ? "url(#glow" + posture + ")" : null, text: String(level) }));
    g.appendChild(s("text", { x: cx, y: cy + 34, "text-anchor": "middle", class: "pr-gauge-post", fill: POST[posture], text: posture.toUpperCase() }));
    g.appendChild(s("text", { x: cx, y: cy + 50, "text-anchor": "middle", class: "pr-tick", text: "THREAT LEVEL / 100" }));
    return g;
  }
  /** The radar: sectors, severity rings, every weak spot where the command centre placed it. */
  function radar(c, dark) {
    var W = 420, g = svg(W, W, "pr-radar"), cx = W / 2, cy = W / 2, R = 130, n = c.sectors.length, span = Math.PI * 2 / n;
    var ink = dark ? "rgba(255,255,255," : "rgba(11,16,32,";
    g.appendChild(s("defs", null, s("radialGradient", { id: "rg" + (dark ? "d" : "l") }, s("stop", { offset: "0%", "stop-color": dark ? "#1d2b5e" : "#eef2ff" }), s("stop", { offset: "100%", "stop-color": dark ? "#0b1020" : "#ffffff" }))));
    g.appendChild(s("circle", { cx: cx, cy: cy, r: R, fill: "url(#rg" + (dark ? "d" : "l") + ")" }));
    [["critical", 0.25], ["high", 0.45], ["medium", 0.68], ["low", 0.88], ["", 1]].forEach(function (x) {
      g.appendChild(s("circle", { cx: cx, cy: cy, r: R * x[1], fill: "none", stroke: ink + ".14)", "stroke-width": 1 }));
      if (x[0]) g.appendChild(s("text", { x: cx + 3, y: cy - R * x[1] + 9, class: "pr-tick", fill: SEV[x[0]], text: x[0] }));
    });
    c.sectors.forEach(function (sec, i) {
      var a = i * span - Math.PI / 2, e = pt(cx, cy, R, a);
      g.appendChild(s("line", { x1: cx, y1: cy, x2: e[0], y2: e[1], stroke: ink + ".14)" }));
      if (sec.worst) g.appendChild(s("path", { d: arc(cx, cy, R + 7, a + 0.05, a + span - 0.05), fill: "none", stroke: SEV[sec.worst], "stroke-width": 4, "stroke-linecap": "round" }));
      var m = a + span / 2, l = pt(cx, cy, R + 26, m), anchor = Math.cos(m) > 0.3 ? "start" : Math.cos(m) < -0.3 ? "end" : "middle";
      g.appendChild(s("text", { x: l[0], y: l[1], "text-anchor": anchor, class: "pr-lab", fill: dark ? "#fff" : "#0b1020", text: sec.label }));
      g.appendChild(s("text", { x: l[0], y: l[1] + 13, "text-anchor": anchor, class: "pr-tick", fill: sec.worst ? SEV[sec.worst] : ink + ".45)", text: sec.weak + " weak" }));
    });
    g.appendChild(s("path", { d: "M" + cx + " " + cy + " " + arc(cx, cy, R, -Math.PI / 2 - 0.5, -Math.PI / 2).slice(1) + " Z", fill: "rgba(18,165,148,.16)", class: "pr-sweep" }));
    c.blips.forEach(function (b, i) {
      var p = pt(cx, cy, R * b.r, b.angle - Math.PI / 2), rr = b.severity === "critical" ? 4.5 : b.severity === "high" ? 3.6 : 2.6;
      if (b.severity === "critical" || b.severity === "high") g.appendChild(s("circle", { cx: p[0], cy: p[1], r: rr * 2.4, fill: SEV[b.severity], opacity: 0.18 }));
      g.appendChild(s("circle", { cx: p[0], cy: p[1], r: rr, fill: SEV[b.severity], class: "pr-blip", style: "animation-delay:" + (i * 7 % 900) + "ms" }));
    });
    g.appendChild(s("circle", { cx: cx, cy: cy, r: 3.5, fill: "#12a594" }));
    return g;
  }
  /** A donut of parts, with the total in the middle. */
  function donut(parts, label) {
    var g = svg(200, 200, "pr-donut"), cx = 100, cy = 100, total = parts.reduce(function (a, p) { return a + p[1]; }, 0), a = -Math.PI / 2;
    if (!total) g.appendChild(s("circle", { cx: cx, cy: cy, r: 70, fill: "none", stroke: "#e6e8ef", "stroke-width": 26 }));
    parts.forEach(function (p) { if (!p[1]) return; var b = a + Math.PI * 2 * p[1] / total - (p[1] === total ? 0.0001 : 0); g.appendChild(s("path", { d: wedge(cx, cy, 58, 84, a + 0.01, b - 0.01), fill: p[2] })); a = b; });
    g.appendChild(s("text", { x: cx, y: cy + 6, "text-anchor": "middle", class: "pr-donut-num", text: String(total) }));
    g.appendChild(s("text", { x: cx, y: cy + 24, "text-anchor": "middle", class: "pr-tick", text: label }));
    return g;
  }
  function legend(parts) { return h("div", { cls: "pr-legend" }, parts.map(function (p) { return h("span", null, h("i", { style: "background:" + p[2] }), p[0] + " ", h("b", { text: String(p[1]) })); })); }
  /** Horizontal bars, each in its own colour, the value at its end. */
  function hbars(items, w) {
    w = w || 520; var row = 26, g = svg(w, items.length * row + 6, "pr-hbars"), max = Math.max.apply(null, [1].concat(items.map(function (i) { return i[1]; }))), lw = 150;
    items.forEach(function (it, i) {
      var y = i * row + 4, bw = (w - lw - 44) * it[1] / max;
      g.appendChild(s("text", { x: 0, y: y + 14, class: "pr-lab", text: clip(it[0], 24) }));
      g.appendChild(s("rect", { x: lw, y: y + 3, width: w - lw - 44, height: 14, rx: 3, fill: "#eef0f5" }));
      g.appendChild(s("rect", { x: lw, y: y + 3, width: Math.max(it[1] ? 3 : 0, bw), height: 14, rx: 3, fill: it[2] || "#3e63dd", class: "pr-grow", style: "animation-delay:" + (i * 60) + "ms" }));
      g.appendChild(s("text", { x: w - 4, y: y + 15, "text-anchor": "end", class: "pr-val", text: String(it[1]) }));
    });
    return g;
  }
  /** An area chart over days: two stacked series. */
  function area(pulse) {
    var W = 680, H = 150, g = svg(W, H, "pr-area"), n = pulse.length, max = Math.max.apply(null, [1].concat(pulse.map(function (p) { return p.learned + p.changed; }))), x = function (i) { return 30 + (W - 40) * i / Math.max(1, n - 1); }, y = function (v) { return H - 24 - (H - 40) * v / max; };
    g.appendChild(s("defs", null, s("linearGradient", { id: "ga", x1: 0, y1: 0, x2: 0, y2: 1 }, s("stop", { offset: "0%", "stop-color": "#3e63dd", "stop-opacity": 0.55 }), s("stop", { offset: "100%", "stop-color": "#3e63dd", "stop-opacity": 0.04 })), s("linearGradient", { id: "gb", x1: 0, y1: 0, x2: 0, y2: 1 }, s("stop", { offset: "0%", "stop-color": "#12a594", "stop-opacity": 0.6 }), s("stop", { offset: "100%", "stop-color": "#12a594", "stop-opacity": 0.05 }))));
    for (var k = 0; k <= 4; k++) { var gy = y(max * k / 4); g.appendChild(s("line", { x1: 30, x2: W - 10, y1: gy, y2: gy, stroke: "#eef0f5" })); g.appendChild(s("text", { x: 24, y: gy + 3, "text-anchor": "end", class: "pr-tick", text: String(Math.round(max * k / 4)) })); }
    var top = pulse.map(function (p, i) { return x(i) + "," + y(p.learned + p.changed); }), low = pulse.map(function (p, i) { return x(i) + "," + y(p.learned); });
    g.appendChild(s("path", { d: "M" + top.join(" L") + " L" + low.slice().reverse().join(" L") + "Z", fill: "url(#gb)" }));
    g.appendChild(s("path", { d: "M" + low.join(" L") + " L" + x(n - 1) + "," + y(0) + " L" + x(0) + "," + y(0) + "Z", fill: "url(#ga)" }));
    g.appendChild(s("path", { d: "M" + top.join(" L"), fill: "none", stroke: "#12a594", "stroke-width": 2, class: "pr-draw" }));
    g.appendChild(s("path", { d: "M" + low.join(" L"), fill: "none", stroke: "#3e63dd", "stroke-width": 2, class: "pr-draw" }));
    pulse.forEach(function (p, i) { if (i % 7 === 0 || i === n - 1) g.appendChild(s("text", { x: x(i), y: H - 6, "text-anchor": "middle", class: "pr-tick", text: p.day.slice(5) })); });
    if (!pulse.some(function (p) { return p.learned + p.changed; })) g.appendChild(s("text", { x: W / 2, y: H / 2, "text-anchor": "middle", class: "pr-lab", fill: "#8b90a0", text: "No note learned or changed in these 28 days" }));
    return g;
  }
  /** The money path as a chain: each gate a shield, numbered, with the function that enforces it. */
  function chain(gates) {
    var per = 4, rows = Math.ceil(gates.length / per), W = 700, cw = W / per, g = svg(W, rows * 118, "pr-chain");
    gates.forEach(function (gt, i) {
      var r = Math.floor(i / per), col = r % 2 ? per - 1 - (i % per) : i % per, x = col * cw + cw / 2, y = r * 118 + 40;
      if (i + 1 < gates.length) {
        var nr = Math.floor((i + 1) / per), ncol = nr % 2 ? per - 1 - ((i + 1) % per) : (i + 1) % per, nx = ncol * cw + cw / 2, ny = nr * 118 + 40;
        g.appendChild(s("path", { d: nr === r ? "M" + (x + (nx > x ? 26 : -26)) + " " + y + " L" + (nx - (nx > x ? 26 : -26)) + " " + ny : "M" + x + " " + (y + 30) + " C" + (x + 60) + " " + (y + 70) + " " + (nx + 60) + " " + (ny - 70) + " " + nx + " " + (ny - 30), fill: "none", stroke: "#3e63dd", "stroke-width": 2, "stroke-dasharray": "5 4", class: "pr-flow" }));
      }
      g.appendChild(s("path", { d: "M" + x + " " + (y - 28) + " L" + (x + 24) + " " + (y - 18) + " L" + (x + 24) + " " + (y + 4) + " Q" + (x + 24) + " " + (y + 22) + " " + x + " " + (y + 30) + " Q" + (x - 24) + " " + (y + 22) + " " + (x - 24) + " " + (y + 4) + " L" + (x - 24) + " " + (y - 18) + "Z", fill: "#0f1b3d", stroke: "#12a594", "stroke-width": 2 }));
      g.appendChild(s("text", { x: x, y: y + 6, "text-anchor": "middle", class: "pr-shield", text: String(i + 1) }));
      g.appendChild(s("text", { x: x, y: y + 48, "text-anchor": "middle", class: "pr-lab", text: clip(gt.label, 26) }));
      g.appendChild(s("text", { x: x, y: y + 62, "text-anchor": "middle", class: "pr-mono", text: clip(gt.fn, 28) }));
    });
    return g;
  }
  /** The agents in their lanes, the hand-offs between them as curves. */
  function lanes(f) {
    var W = 720, LH = 74, g = svg(W, f.lanes.length * LH + 10, "pr-lanes"), at = {};
    f.lanes.forEach(function (ln, li) {
      var ys = li * LH + 4, list = f.agents.filter(function (a) { return a.lane === ln.id; }), col = LANE[ln.id] || "#3e63dd";
      g.appendChild(s("rect", { x: 0, y: ys, width: W, height: LH - 8, rx: 8, fill: col, opacity: 0.06 }));
      g.appendChild(s("rect", { x: 0, y: ys, width: 4, height: LH - 8, rx: 2, fill: col }));
      g.appendChild(s("text", { x: 12, y: ys + 15, class: "pr-lane", fill: col, text: ln.label.toUpperCase() }));
      var bw = Math.min(108, (W - 24) / Math.max(1, list.length) - 10);
      list.forEach(function (a, i) {
        var x = 14 + i * (bw + 10), y = ys + 22;
        at[a.id] = [x + bw / 2, y + 18];
        g.appendChild(s("rect", { x: x, y: y, width: bw, height: 36, rx: 6, fill: "#fff", stroke: col, "stroke-width": a.runs ? 2 : 1 }));
        g.appendChild(s("circle", { cx: x + 9, cy: y + 10, r: 3.5, fill: a.mind === "claude" ? "#8e4ec6" : a.mind === "person" ? "#f76b15" : a.mind === "rail" ? "#12a594" : "#8b90a0" }));
        g.appendChild(s("text", { x: x + 16, y: y + 14, class: "pr-agent", text: clip(a.label, Math.floor(bw / 6.2)) }));
        g.appendChild(s("text", { x: x + 8, y: y + 29, class: "pr-tick", text: (a.runs ? a.runs + " runs · " : "") + clip(a.state, 14) }));
      });
    });
    f.links.forEach(function (l) {
      var a = at[l.from], b = at[l.to]; if (!a || !b) return;
      var my = (a[1] + b[1]) / 2 + (a[1] === b[1] ? -26 : 0);
      g.insertBefore(s("path", { d: "M" + a[0] + " " + a[1] + " Q" + ((a[0] + b[0]) / 2) + " " + my + " " + b[0] + " " + b[1], fill: "none", stroke: l.gates.length ? "#12a594" : "#b4b9c8", "stroke-width": l.gates.length ? 1.8 : 1, opacity: 0.75, "stroke-dasharray": l.gates.length ? null : "3 3" }), g.firstChild);
    });
    return g;
  }
  /** A walk through the steps: agents as circles, gates as diamonds; a refusal in red with its stamp. */
  function journey(steps, title) {
    var W = 720, n = steps.length, gx = function (i) { return 30 + (W - 60) * i / Math.max(1, n - 1); }, g = svg(W, 130, "pr-journey"), stop = -1;
    steps.forEach(function (st, i) { if (stop < 0 && st.outcome === "refuse") stop = i; });
    g.appendChild(s("text", { x: 0, y: 14, class: "pr-lane", fill: stop >= 0 ? SEV.critical : "#12a594", text: title.toUpperCase() }));
    g.appendChild(s("line", { x1: gx(0), x2: gx(stop >= 0 ? stop : n - 1), y1: 58, y2: 58, stroke: "#12a594", "stroke-width": 3 }));
    if (stop >= 0 && stop < n - 1) g.appendChild(s("line", { x1: gx(stop), x2: gx(n - 1), y1: 58, y2: 58, stroke: "#d0d3dc", "stroke-width": 2, "stroke-dasharray": "4 4" }));
    steps.forEach(function (st, i) {
      var x = gx(i), past = stop >= 0 && i > stop, col = st.outcome === "refuse" ? SEV.critical : past ? "#c3c7d2" : st.kind === "gate" ? "#12a594" : "#3e63dd";
      if (st.kind === "gate") g.appendChild(s("path", { d: "M" + x + " 46 L" + (x + 12) + " 58 L" + x + " 70 L" + (x - 12) + " 58Z", fill: col }));
      else g.appendChild(s("circle", { cx: x, cy: 58, r: 9, fill: "#fff", stroke: col, "stroke-width": 3 }));
      if (st.outcome === "refuse") g.appendChild(s("path", { d: "M" + (x - 5) + " 53 L" + (x + 5) + " 63 M" + (x + 5) + " 53 L" + (x - 5) + " 63", stroke: "#fff", "stroke-width": 2.4 }));
      g.appendChild(s("text", { x: x, y: i % 2 ? 94 : 34, "text-anchor": "middle", class: "pr-tick", fill: past ? "#b4b9c8" : "#0b1020", text: clip(st.title, 18) }));
    });
    if (stop >= 0) { var sx = gx(stop); g.appendChild(s("g", { transform: "translate(" + Math.min(W - 80, sx + 40) + " 108) rotate(-8)" }, s("rect", { x: -48, y: -14, width: 96, height: 24, rx: 3, fill: "none", stroke: SEV.critical, "stroke-width": 2.5 }), s("text", { x: 0, y: 4, "text-anchor": "middle", class: "pr-stamp", text: "REFUSED" }))); }
    return g;
  }

  // ---- page parts ----------------------------------------------------------------------------------------------------------
  function kpis(items) { return h("div", { cls: "pr-kpis" }, items.map(function (k) { return h("div", { cls: "pr-kpi" }, h("i", { style: "background:" + (k.col || "#3e63dd") }), h("span", { text: k.label }), h("b", { text: String(k.value) }, k.of != null ? h("small", { text: " / " + k.of }) : null), k.says ? h("em", { text: k.says }) : null, k.of ? h("u", null, h("s", { style: "width:" + Math.min(100, Math.round(100 * k.value / Math.max(1, k.of))) + "%;background:" + (k.col || "#3e63dd") })) : null); })); }
  function table(head, rows, pillCol) {
    var t = h("table", { cls: "pr-table" }), hr = h("tr"); head.forEach(function (c) { hr.appendChild(h("th", { text: c })); }); t.appendChild(h("thead", null, hr));
    var tb = h("tbody"); rows.forEach(function (r) { var tr = h("tr"); r.forEach(function (c, i) { var td = h("td"); if (i === pillCol && c) td.appendChild(h("span", { cls: "pr-pill pr-" + String(c).toLowerCase(), text: String(c) })); else td.textContent = c == null ? "" : String(c); tr.appendChild(td); }); tb.appendChild(tr); });
    if (!rows.length) tb.appendChild(h("tr", null, h("td", { text: "None.", colspan: String(head.length) })));
    t.appendChild(tb); return t;
  }
  function sec(no, title, lede, body) { var keep = body && body.tagName !== "TABLE" && !(body.querySelector && body.querySelector("table")); return h("section", { cls: "pr-sec" + (keep ? " pr-keep" : "") }, h("div", { cls: "pr-sec-h" }, h("span", { text: String(no).padStart(2, "0") }), h("h2", { text: title })), lede ? h("p", { cls: "pr-lede", text: lede }) : null, body); }
  function grid() { return h("div", { cls: "pr-grid" }, Array.prototype.slice.call(arguments)); }
  function figure(cap, el) { return h("figure", { cls: "pr-fig" }, el, cap ? h("figcaption", { text: cap }) : null); }
  function cover(rep, big, sub, facts) {
    var c = h("div", { cls: "pr-cover" });
    var bg = svg(800, 1120, "pr-cover-bg"); // a hex field, for depth
    for (var y = 0, row = 0; y < 1180; y += 34, row++) for (var x = (row % 2) * 20; x < 840; x += 40) bg.appendChild(s("path", { d: "M" + x + " " + (y - 12) + " l10 6 v12 l-10 6 l-10 -6 v-12z", fill: "none", stroke: "rgba(120,150,255," + (0.03 + 0.05 * Math.max(0, 1 - Math.hypot(x - 600, y - 300) / 700)) + ")" }));
    c.appendChild(bg);
    c.appendChild(h("div", { cls: "pr-cover-top" }, h("div", { cls: "pr-mark" }, h("b", { text: "PURSER" }), h("span", { text: "OS · INTELLIGENCE BRIEFING" })), h("div", { cls: "pr-class", text: "TEST MONEY ONLY · MADE ON THIS DEVICE" })));
    c.appendChild(h("div", { cls: "pr-cover-mid" }, h("div", null, h("p", { cls: "pr-kicker", text: rep.kicker }), h("h1", { text: rep.title }), h("p", { cls: "pr-cover-sub", text: sub })), big));
    c.appendChild(h("div", { cls: "pr-cover-facts" }, facts.map(function (f) { return h("div", null, h("span", { text: f[0] }), h("b", { text: String(f[1]) })); })));
    c.appendChild(h("div", { cls: "pr-cover-foot" }, h("span", { text: "Ref " + ref() }), h("span", { text: stamp() }), h("span", { text: "Every figure is a count of what this machine read; none is a payment." })));
    return c;
  }

  // ---- the reports ---------------------------------------------------------------------------------------------------------
  var REPORTS = [
    { id: "brain", title: "Brain report", kicker: "Posture assessment", hint: "Threat level, radar, weak spots, gates, agents", build: function (call) {
      return Promise.all([call("brain.command"), call("brain.health")]).then(function (x) {
        var c = x[0], hl = x[1]; if (!c) return { pages: [h("p", { text: "The brain did not answer." })] };
        var cnt = hl ? hl.counts.weak : { critical: 0, high: 0, medium: 0, low: 0 }, sevParts = ["critical", "high", "medium", "low"].map(function (k) { return [k, cnt[k] || 0, SEV[k]]; });
        var tiles = c.tiles.map(function (t) { return { label: t.label, value: t.value, of: t.of, says: t.says, col: LVL[t.level] }; });
        return {
          cover: cover(this, gauge(c.threat.level, c.threat.posture, true), c.sentence, [["Posture", c.threat.posture], ["Weak spots", hl ? hl.weak.length : "—"], ["Agents active", tiles[2].value + " / " + tiles[2].of], ["Gates standing", c.gates.length]]),
          pages: [
            sec(1, "Assessment", "What makes the level, largest first. Five bands that fill with diminishing returns: critical 40, high 25, medium and low 20, the agents' events 10, what the brain doubts 5.", grid(figure(null, gauge(c.threat.level, c.threat.posture, false)), h("ol", { cls: "pr-why" }, c.threat.why.map(function (w, i) { return h("li", null, h("b", { text: i === 0 ? "Leading" : "Then" }), h("span", { text: w })); })))),
            sec(2, "Indicators", null, kpis(tiles)),
            sec(3, "Where it is weak", "Each weak spot a point in its sector; the nearer the centre, the worse. The arc outside a sector takes the colour of its worst.", grid(figure("Radar of weak spots by sector", radar(c, false)), h("div", null, figure("By severity", donut(sevParts, "WEAK SPOTS")), legend(sevParts), figure("By sector", hbars(c.sectors.map(function (q) { return [q.label, q.weak, q.worst ? SEV[q.worst] : "#b4b9c8"]; }), 340))))),
            sec(4, "The money path's gates", "Between a proposal and a payment. Each is a function with its refusal test.", figure(null, chain(c.gates))),
            sec(5, "Notes, 28 days", "Learned (blue) and changed or confirmed (green), by day.", figure(null, area(c.pulse))),
            hl ? sec(6, "Weak spots, worst first", hl.weak.length > 40 ? "The first 40 of " + hl.weak.length + "." : hl.sentence, table(["Severity", "Where", "What", "Fix"], hl.weak.slice(0, 40).map(function (w) { return [w.severity, clip(w.at, 40), clip(w.title, 90), clip(w.fix, 90)]; }), 0)) : null,
            sec(7, "Feed", "What the agents did, newest first.", table(["When", "Who", "What", "Level"], c.feed.slice(0, 24).map(function (e) { return [(e.at || "").slice(0, 16).replace("T", " "), e.who, clip(e.text, 110), e.level]; }), 3)),
          ],
        };
      }.bind(this));
    } },
    { id: "agents", title: "Agents report", kicker: "Operational picture", hint: "Lanes, hand-offs, gates, a payment walked through", build: function (call) {
      return call("brain.flow").then(function (f) {
        if (!f) return { pages: [h("p", { text: "The flow did not answer." })] };
        var running = f.agents.filter(function (a) { return a.runs > 0; }).length, minds = ["claude", "code", "person", "rail"].map(function (m, i) { return [m, f.agents.filter(function (a) { return a.mind === m; }).length, ["#8e4ec6", "#8b90a0", "#f76b15", "#12a594"][i]]; });
        return {
          cover: cover(this, donut(minds, "AGENTS"), f.sentence, [["Agents", f.agents.length], ["Ran", running], ["Hand-offs", f.links.length], ["Gates", f.gates.length]]),
          pages: [
            sec(1, "Who does what", "Each lane a part of the system; each card an agent (purple: Claude thinks in it, code checks what it says; orange: a person decides; green: the bank rail, test money). Green curves carry a gate.", figure(null, lanes(f))),
            sec(2, "A payment, step by step", "The design walked through, not a payment: no figure.", h("div", null, figure(null, journey(f.journey.pay, "Exact terms, signed")), figure(null, journey(f.journey.tamper, "One cent changed after the signature")))),
            sec(3, "The gates", null, h("div", null, figure(null, chain(f.gates)), table(["Gate", "Invariant", "Function"], f.gates.map(function (g) { return [g.label, g.invariant, g.fn]; })))),
            sec(4, "Agents", null, table(["Agent", "Lane", "Thinks with", "Does", "Runs", "State"], f.agents.map(function (a) { return [a.label, a.lane, a.mind, clip(a.does, 80), a.runs, a.state]; }))),
            sec(5, "Events", null, table(["When", "Agent", "What", "Level"], f.events.slice(0, 30).map(function (e) { return [(e.at || "").slice(0, 16).replace("T", " "), e.agent, clip(e.text, 110), e.level]; }), 3)),
          ],
        };
      }.bind(this));
    } },
    { id: "pilot", title: "Pilot report", kicker: "Readiness", hint: "Acceptance A1 to A7, onboarding, rollback", build: function (call) {
      return call("pilot.status").then(function (p) {
        if (!p) return { pages: [h("p", { text: "The pilot did not answer." })] };
        var a = p.acceptance, parts = [["pass", a.passed, a.stale ? "#f5b91a" : "#12a594"], ["not passing", a.total - a.passed, "#e5484d"]];
        return {
          cover: cover(this, donut(parts, "ACCEPTANCE"), p.sentence, [["Verdict", a.verdict], ["Tests", a.tests], ["Commit", a.commit ? a.commit.slice(0, 8) : "—"], ["Age", a.age_days === null ? "—" : a.age_days + " d"]]),
          pages: [
            sec(1, "Acceptance", a.note, h("div", null, kpis([{ label: "Passing", value: a.passed, of: a.total, col: LVL.ok }, { label: "Tests holding them", value: a.tests, col: "#3e63dd" }, { label: "Record age, days", value: a.age_days === null ? "—" : a.age_days, col: a.stale ? LVL.warn : LVL.ok, says: a.stale ? "older than a week: run again" : "within the week" }, { label: "Commit", value: a.commit ? a.commit.slice(0, 7) : "—", col: "#8e4ec6" }]), figure("Tests holding each acceptance test", hbars(a.rows.map(function (r) { return [r.id + " · " + clip(r.test, 16), r.tests, r.verdict === "PASS" ? "#12a594" : "#e5484d"]; }), 700)))),
            sec(2, "Each test", null, table(["", "Test", "Passes when", "Held by", "Tests", "Verdict"], a.rows.map(function (r) { return [r.id, r.test, r.passes_when, r.held_by.join(", "), r.tests, r.verdict]; }), 5)),
            sec(3, "Onboarding", "Steps 1, 2, 8 and 9 are ticked by hand; the rest from Purser Cloud's records (not read from this machine).", table(["#", "Step", "Who", "Done when", "From"], p.onboarding.map(function (x) { return [x.n, x.step, x.who.join(", "), x.done_when, x.from]; }))),
            sec(4, "Rollback", "Test money: rolling back is ending the pilot.", h("ol", { cls: "pr-why" }, p.rollback.map(function (x, i) { return h("li", null, h("b", { text: "Step " + (i + 1) }), h("span", { text: x })); }))),
          ],
        };
      }.bind(this));
    } },
    { id: "servers", title: "Servers report", kicker: "Infrastructure", hint: "Contabo servers, capacity, snapshots", build: function (call) {
      return call("vps.list").then(function (list) {
        if (!list) return { pages: [h("p", { text: "Contabo is not connected, or this role may not read it." })] };
        return Promise.all(list.map(function (q) { return call("vps.snapshots", { instance: q.id }); })).then(function (snaps) {
          var up = list.filter(function (q) { return q.status === "running"; }).length, cpu = list.reduce(function (a, q) { return a + q.cpu; }, 0), ram = list.reduce(function (a, q) { return a + q.ramGb; }, 0), disk = list.reduce(function (a, q) { return a + q.diskGb; }, 0);
          var st = [["running", up, LVL.ok], ["stopped", list.length - up, "#b4b9c8"]];
          return {
            cover: cover(this, donut(st, "SERVERS"), up + " of " + list.length + " servers running at Contabo.", [["Servers", list.length], ["vCPU", cpu], ["Memory GB", ram], ["Disk GB", disk]]),
            pages: [
              sec(1, "Capacity", null, grid(figure("Memory by server, GB", hbars(list.map(function (q) { return [q.name, q.ramGb, q.status === "running" ? "#3e63dd" : "#b4b9c8"]; }), 340)), figure("Disk by server, GB", hbars(list.map(function (q) { return [q.name, q.diskGb, q.status === "running" ? "#12a594" : "#b4b9c8"]; }), 340)))),
              sec(2, "Servers", null, table(["Name", "Status", "OS", "Product", "Region", "vCPU", "RAM", "Disk", "Address"], list.map(function (q) { return [q.name, q.status, q.os, q.product, q.region, q.cpu, q.ramGb + " GB", q.diskGb + " GB", q.ip]; }), 1)),
              sec(3, "Snapshots", "Taken only after the PIN and the key on the secure screen.", table(["Server", "Snapshot", "Made", "Deleted on"], [].concat.apply([], list.map(function (q, i) { return (snaps[i] || []).map(function (x) { return [q.name, x.name, (x.created || "").slice(0, 10), (x.autoDelete || "").slice(0, 10)]; }); })))),
            ],
          };
        }.bind(this));
      }.bind(this));
    } },
    { id: "files", title: "Files inventory", kicker: "Sealed storage", hint: "Every sealed file, by type and folder", build: function (call) {
      return call("files.list").then(function (items) {
        items = items || []; var by = {}, size = 0; items.forEach(function (x) { var t = (x.type || "other").split("/")[0]; by[t] = (by[t] || 0) + 1; size += x.size; });
        var pal = ["#3e63dd", "#12a594", "#8e4ec6", "#f76b15", "#f5b91a", "#e5484d"], parts = Object.keys(by).map(function (k, i) { return [k, by[k], pal[i % pal.length]]; });
        return {
          cover: cover(this, donut(parts, "FILES"), "Each file sealed on its own with Purser's post-quantum envelope; its hash is checked when it opens.", [["Files", items.length], ["Size", (size / 1048576).toFixed(1) + " MB"], ["Kinds", parts.length], ["Envelope", "ML-KEM + AES"]]),
          pages: [sec(1, "By kind", null, grid(figure(null, donut(parts, "FILES")), legend(parts))), sec(2, "Files", null, table(["Name", "Folder", "Size", "Type", "SHA-256"], items.map(function (x) { return [x.name, x.folder || "—", Math.max(1, Math.round(x.size / 1024)) + " KB", x.type, (x.sha256 || "").slice(0, 16) + "…"]; })))],
        };
      }.bind(this));
    } },
    { id: "office", title: "Documents list", kicker: "Office", hint: "Docs, sheets and decks", build: function (call) {
      return call("office.list").then(function (items) {
        items = items || []; var kinds = [["doc", "#3e63dd"], ["sheet", "#12a594"], ["slides", "#f76b15"]].map(function (k) { return [k[0], items.filter(function (x) { return x.kind === k[0]; }).length, k[1]]; });
        return { cover: cover(this, donut(kinds, "DOCUMENTS"), "Kept 0600 in the sealed home; exports load and run nothing.", kinds.map(function (k) { return [k[0], k[1]]; }).concat([["Total", items.length]])), pages: [sec(1, "Documents", null, table(["Title", "Kind", "Changed"], items.map(function (x) { return [x.title, x.kind, (x.updated || "").slice(0, 16).replace("T", " ")]; })))] };
      }.bind(this));
    } },
  ];

  /** The report as paper: a cover, then the pages, each section with its number. */
  function paper(rep, built) {
    var p = h("article", { cls: "pr-paper" });
    if (built.cover) p.appendChild(built.cover);
    var body = h("div", { cls: "pr-body" }, h("header", { cls: "pr-run" }, h("b", { text: "PURSER OS" }), h("span", { text: rep.title + " · " + stamp() })));
    built.pages.forEach(function (x) { if (x) body.appendChild(x); });
    body.appendChild(h("footer", { cls: "pr-foot" }, h("span", { text: "Printed from Purser OS. Test money only: no figure here is a payment." }), h("span", { text: "Made on this machine from its own reads · " + stamp() })));
    p.appendChild(body);
    return p;
  }
  /** Print only the paper (desk.css, @media print); the print dialog offers "Save as PDF". */
  function printPaper(p) {
    var area = h("div", { cls: "print-area" }); area.appendChild(p.cloneNode(true));
    document.body.appendChild(area); document.body.classList.add("printing");
    var done = function () { document.body.classList.remove("printing"); area.remove(); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done); window.print(); setTimeout(done, 60000);
  }
  /** A call as a promise of its data, or null: refused, failed, or not allowed for this role (then it never answers, so a time limit). */
  function asker(call) { return function (id, body) { return new Promise(function (res) { var t = setTimeout(function () { res(null); }, 20000); call(id, body || {}, function (r) { clearTimeout(t); res(r && r.ok ? r.data : null); }); }); }; }

  /** Build one report and print it at once (the Brain's "Print / PDF"). */
  function printReport(k, id) { h = k.h; var rep = REPORTS.filter(function (r) { return r.id === id; })[0]; rep.build(asker(k.call)).then(function (b) { printPaper(paper(rep, b)); }); }

  function mount(box, k) {
    h = k.h; var ui = k.ui, ask = asker(k.call), cur = null, pap = null;
    var list = h("nav", { cls: "pr-list", "aria-label": "Reports" }), view = h("div", { cls: "pr-view" }), bar = h("div", { cls: "pr-bar-top" });
    box.appendChild(h("div", { cls: "pr" }, list, h("div", { cls: "pr-main" }, bar, view)));
    function open(rep) {
      cur = rep; view.textContent = ""; view.appendChild(h("div", { cls: "pr-loading" }, h("i"), h("span", { text: "Assembling the " + rep.title.toLowerCase() + "…" })));
      Array.prototype.forEach.call(list.children, function (b) { b.classList.toggle("on", b.getAttribute("data-id") === rep.id); });
      rep.build(ask).then(function (b) {
        if (cur !== rep) return;
        pap = paper(rep, b); view.textContent = ""; view.appendChild(pap);
        bar.textContent = "";
        bar.appendChild(ui("pick", "Print / Save as PDF", function () { printPaper(pap); }));
        bar.appendChild(ui("pick", "Refresh", function () { open(rep); }));
        bar.appendChild(h("span", { cls: "faint", text: "A4 · cover and figures in colour · in the dialog choose “Save as PDF”" }));
      });
    }
    REPORTS.forEach(function (rep, i) {
      list.appendChild(h("button", { cls: "pr-item", type: "button", "data-id": rep.id, on: { click: function () { open(rep); } } }, h("span", { cls: "pr-item-no", text: String(i + 1).padStart(2, "0") }), h("b", { text: rep.title }), h("span", { text: rep.hint })));
    });
    open(REPORTS[0]);
  }

  window.PurserPrint = { mount: mount, printReport: printReport, REPORTS: REPORTS.map(function (r) { return r.id; }) };
})();
