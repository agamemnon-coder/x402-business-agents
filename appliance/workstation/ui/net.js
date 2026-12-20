// Purser Net (IDEAS.md): the connections map and the Wi-Fi radar. The map: this machine in the middle, its processes on
// an inner ring, the remote ends on an outer ring placed by scope and service (internet light blue, local network teal,
// plain text red; never by location, nothing is looked up), each connection a thin arc with a light running along it,
// and the firewall's refused sources in a sector of their own, their pulses stopping at the shield; point at a node for
// what it is. Positions ease to a new read by the clock. The radar: every network nearby at the distance its signal
// gives, coloured by its security (open in red), the one in use ringed. Reads net.read every 4 s.
/* global window, setInterval, clearInterval, requestAnimationFrame, matchMedia */
"use strict";
(function () {
  var COL = { internet: "#7cc4ff", local: "#2dd4bf", loopback: "#8494b8", plain: "#ff6b70", proc: "#c6e2ff", wpa3: "#2dd4bf", wpa2: "#7cc4ff", open: "#ff6b70" };
  // Each canvas's box is kept from a ResizeObserver, so a frame never reads the layout (only until it first has a size).
  var boxes = typeof WeakMap === "function" ? new WeakMap() : null;
  function box(c) { var r = boxes && boxes.get(c); if (r && r.width) return r; var first = !r; r = c.getBoundingClientRect(); if (boxes && window.ResizeObserver) { boxes.set(c, { width: r.width, height: r.height }); if (first) new window.ResizeObserver(function (es) { var b = es[es.length - 1].contentRect; boxes.set(c, { width: b.width, height: b.height }); }).observe(c); } return r; }
  function fit(c) { var r = box(c), d = window.devicePixelRatio || 1; if (c.width !== Math.round(r.width * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); } var g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); return { g: g, W: r.width, H: r.height }; }
  function mount(box, k) {
    var h = k.h, data = null, hover = null, seen = false, t0 = 0, nodes = [], links = [], reduced = k.reduced || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
    var map = h("canvas", { cls: "nt-map", role: "img", "aria-label": "Connections map" }), radar = h("canvas", { cls: "nt-radar", role: "img", "aria-label": "Wi-Fi radar" }), tip = h("div", { cls: "nt-tip", hidden: true });
    var tiles = h("div", { cls: "nt-tiles" }), listen = h("table", { cls: "nt-table" }), conns = h("table", { cls: "nt-table" }), wlist = h("div", { cls: "nt-wifi" }), note = h("p", { cls: "faint nt-note" });
    var fwc = h("canvas", { cls: "fw-chart", role: "img", "aria-label": "Refused packets per minute" }), fwsum = h("div", { cls: "fw-sum" }), fwsrc = h("div", { cls: "fw-list" }), fwport = h("div", { cls: "fw-list" }), fwfeed = h("div", { cls: "fw-list mono" }), fw = null, fwShown = [];
    var card = function (t, body, cls) { return h("section", { cls: "nt-card " + (cls || "") }, h("div", { cls: "nt-h", text: t }), body); };
    box.appendChild(h("div", { cls: "nt" }, tiles, note, h("div", { cls: "nt-top" }, card("CONNECTIONS MAP", h("div", { cls: "nt-mapwrap" }, map, tip), "big"), card("WI-FI RADAR", h("div", null, radar, wlist))),
      card("FIREWALL · REFUSED IN THE LAST HOUR", h("div", { cls: "fw" }, h("div", { cls: "fw-chartwrap" }, fwc, fwsum), h("div", { cls: "fw-side" }, h("div", { cls: "fw-h", text: "Top sources" }), fwsrc, h("div", { cls: "fw-h", text: "Top ports" }), fwport), h("div", { cls: "fw-feed" }, h("div", { cls: "fw-h", text: "Latest" }), fwfeed)), "fwcard"),
      h("div", { cls: "nt-bottom" }, card("CONNECTIONS", conns), card("LISTENING", listen))));
    // The map: this machine in the middle, its processes on an inner ring, the remote ends on an outer ring placed by
    // scope and service (never by location: nothing is looked up), the firewall's refused sources in their own sector
    // with pulses that stop at the shield. Every position eases to its new place by the clock when a read changes it.
    var ease = {}, groups = [];
    function layout() {
      nodes = []; links = []; groups = []; if (!data) return;
      var est = data.conns.filter(function (c) { return c.state === "established" && c.scope !== "loopback"; }).slice(0, 80), procs = {}, ends = {}, order = { internet: 0, local: 1 };
      est.forEach(function (c) { procs[c.process] = (procs[c.process] || 0) + 1; var key = c.remote + ":" + c.rport; if (!ends[key]) ends[key] = c; });
      var pn = Object.keys(procs).sort(), en = Object.keys(ends).sort(function (a, b) { var x = ends[a], y = ends[b]; return (order[x.scope] - order[y.scope]) || String(x.service).localeCompare(String(y.service)) || a.localeCompare(b); }).slice(0, 32);
      nodes.push({ id: "me", kind: "me", label: data.host || "this machine" });
      pn.forEach(function (p, i) { nodes.push({ id: "p:" + p, kind: "proc", label: p, n: procs[p], a: -Math.PI / 2 + Math.PI * 2 * i / Math.max(1, pn.length) }); });
      var A0 = -Math.PI * 0.97, A1 = Math.PI * 0.46, gk = null, nGroups = 0;
      en.forEach(function (key) { var c = ends[key], k2 = c.scope + "·" + c.service; if (k2 !== gk) { gk = k2; nGroups++; groups.push({ s: c.scope, v: c.service, n: 0, ids: [] }); } groups[groups.length - 1].n++; groups[groups.length - 1].ids.push("e:" + key); });
      var step = (A1 - A0) / Math.max(1, en.length + Math.max(0, nGroups - 1) * 0.8), cur = A0 + step / 2, lastG = null;
      en.forEach(function (key) { var c = ends[key], k2 = c.scope + "·" + c.service; if (lastG !== null && k2 !== lastG) cur += step * 0.8; lastG = k2; nodes.push({ id: "e:" + key, kind: "end", label: key, c: c, a: cur }); cur += step; });
      (fw ? fw.sources.slice(0, 6) : []).forEach(function (x, i, xs) { nodes.push({ id: "r:" + x.key, kind: "refused", label: x.key, n: x.n, a: xs.length > 1 ? Math.PI * (0.6 + 0.3 * i / (xs.length - 1)) : Math.PI * 0.75 }); });
      est.forEach(function (c, i) { if (ends[c.remote + ":" + c.rport] && en.indexOf(c.remote + ":" + c.rport) >= 0) links.push({ a: "p:" + c.process, b: "e:" + c.remote + ":" + c.rport, c: c, phase: (i * 0.137) % 1 }); });
      pn.forEach(function (p) { links.push({ a: "me", b: "p:" + p, phase: 0 }); });
    }
    function radius(n, R) { return n.kind === "me" ? 0 : n.kind === "proc" ? R * 0.36 : R * 0.8; }
    function pos(n, W, H) {
      var cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 18; if (n.kind === "me") return [cx, cy];
      var e = ease[n.id]; if (!e) e = ease[n.id] = { a: n.a, f: 0 };
      var r = radius(n, R); return [cx + Math.cos(e.a) * r, cy + Math.sin(e.a) * r];
    }
    function colorOf(c) { return c.encrypted === false && c.scope === "internet" ? COL.plain : COL[c.scope] || COL.internet; }
    function drawMap(t) {
      var f = fit(map), g = f.g, W = f.W, H = f.H, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 18, by = {}, k = 1 - Math.exp(-fdt * 5), mono = "ui-monospace, SFMono-Regular, Menlo, monospace", TAU = Math.PI * 2;
      g.clearRect(0, 0, W, H);
      var live = {}; nodes.forEach(function (n) { live[n.id] = 1; if (n.kind !== "me") { var e = ease[n.id] || (ease[n.id] = { a: n.a, f: 0 }); e.a += (n.a - e.a) * k; e.f += (1 - e.f) * k; } n.p = pos(n, W, H); by[n.id] = n; });
      for (var id in ease) if (!live[id]) delete ease[id];
      // The rings: the processes, the shield (the firewall), the endpoints with their ticks.
      g.lineWidth = 1; g.strokeStyle = "rgba(124,196,255,.1)"; g.beginPath(); g.arc(cx, cy, R * 0.36, 0, TAU); g.stroke();
      g.strokeStyle = "rgba(124,196,255,.18)"; g.beginPath(); g.arc(cx, cy, R * 0.8, 0, TAU); g.stroke();
      g.strokeStyle = "rgba(124,196,255,.2)"; g.beginPath(); for (var tk = 0; tk < 72; tk++) { var ta = tk * TAU / 72, tl = tk % 6 ? 3 : 7; g.moveTo(cx + Math.cos(ta) * R * 0.8, cy + Math.sin(ta) * R * 0.8); g.lineTo(cx + Math.cos(ta) * (R * 0.8 + tl), cy + Math.sin(ta) * (R * 0.8 + tl)); } g.stroke();
      g.setLineDash([2, 5]); g.strokeStyle = "rgba(255,107,112,.25)"; g.beginPath(); g.arc(cx, cy, R * 0.6, Math.PI * 0.56, Math.PI * 0.94); g.stroke(); g.setLineDash([]);
      links.forEach(function (l) {
        var a = by[l.a], b = by[l.b]; if (!a || !b) return; var col = l.c ? colorOf(l.c) : "#c6e2ff", fade = b.kind === "me" ? 1 : (ease[b.id] || { f: 1 }).f;
        var mx = (a.p[0] + b.p[0]) / 2 + (cx - (a.p[0] + b.p[0]) / 2) * -0.12, my = (a.p[1] + b.p[1]) / 2 + (cy - (a.p[1] + b.p[1]) / 2) * -0.12;
        var hot = hover && (hover.id === l.a || hover.id === l.b);
        g.globalAlpha = fade; g.strokeStyle = col + (hot ? "dd" : l.c ? "5c" : "30"); g.lineWidth = hot ? 1.2 : 0.8; g.beginPath(); g.moveTo(a.p[0], a.p[1]); g.quadraticCurveTo(mx, my, b.p[0], b.p[1]); g.stroke();
        if (l.c && !reduced) { var u = ((t / 2200) + l.phase) % 1, w = 1 - u; g.fillStyle = col; g.beginPath(); g.arc(w * w * a.p[0] + 2 * w * u * mx + u * u * b.p[0], w * w * a.p[1] + 2 * w * u * my + u * u * b.p[1], 1.4, 0, TAU); g.fill(); }
        g.globalAlpha = 1;
      });
      // Group brackets and their names outside the ring; then each node with its label.
      var boxes = [], free = function (x, y, w, al) { var x0 = al === "right" ? x - w : al === "center" ? x - w / 2 : x, b = [x0 - 3, y - 7, x0 + w + 3, y + 7]; for (var i = 0; i < boxes.length; i++) { var c2 = boxes[i]; if (b[0] < c2[2] && b[2] > c2[0] && b[1] < c2[3] && b[3] > c2[1]) return false; } boxes.push(b); return true; };
      nodes.forEach(function (n) {
        var x = n.p[0], y = n.p[1], hot = hover && hover.id === n.id, fade = n.kind === "me" ? 1 : (ease[n.id] || { f: 1 }).f; g.globalAlpha = fade;
        if (n.kind === "me") { g.strokeStyle = "rgba(124,196,255,.5)"; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 14, 0, TAU); g.stroke(); g.fillStyle = "#c6e2ff"; g.beginPath(); g.arc(x, y, 4, 0, TAU); g.fill(); g.font = "500 10px " + mono; g.fillStyle = "rgba(226,236,250,.9)"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(n.label.toUpperCase(), x, y + 28); boxes.push([x - 60, y - 16, x + 60, y + 36]); return; }
        var right = Math.cos(n.a) >= 0; g.textAlign = right ? "left" : "right"; g.textBaseline = "middle";
        if (n.kind === "proc") { var r = 3 + Math.min(5, n.n); g.fillStyle = "#0a1324"; g.strokeStyle = COL.proc; g.lineWidth = hot ? 1.6 : 1; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.stroke(); g.font = "400 11px Inter, system-ui, sans-serif"; var lt = n.label + "  " + n.n, lx = x + (right ? r + 7 : -r - 7); g.font = "400 11px Inter, system-ui, sans-serif"; if (free(lx, y, g.measureText(lt).width, right ? "left" : "right") || hot) { g.fillStyle = "rgba(226,236,250,.86)"; g.fillText(lt, lx, y); } }
        else if (n.kind === "end") { var col = colorOf(n.c); g.strokeStyle = col; g.lineWidth = hot ? 1.6 : 1; g.strokeRect(x - 2.5, y - 2.5, 5, 5); var tx = x + (right ? 12 : -12), ty = y + Math.sin(n.a) * 8; g.font = "400 10px " + mono; if (free(tx, ty, g.measureText(n.label).width, right ? "left" : "right") || hot) { g.fillStyle = "rgba(214,226,246,.62)"; g.fillText(n.label, tx, ty); } }
        else { var ca = Math.cos(n.a), sa = Math.sin(n.a), per = Math.max(1.1, 7 / Math.log(2 + n.n)), ph = reduced ? 0.5 : ((t / 1000 + n.a * 3) % per) / per, rr = R * 0.8 + 16 - (R * 0.2 + 16) * Math.min(1, ph / 0.7) * Math.min(1, ph / 0.7);
          g.strokeStyle = "rgba(255,107,112,.8)"; g.lineWidth = 1; g.beginPath(); g.moveTo(cx + ca * (R * 0.8 - 3), cy + sa * (R * 0.8 - 3)); g.lineTo(cx + ca * (R * 0.8 + 3), cy + sa * (R * 0.8 + 3)); g.stroke();
          if (ph < 0.7) { g.fillStyle = "rgba(255,140,143,.95)"; g.beginPath(); g.arc(cx + ca * rr, cy + sa * rr, 1.6, 0, TAU); g.fill(); } else { var fl = 1 - (ph - 0.7) / 0.3; g.strokeStyle = "rgba(255,107,112," + (0.8 * fl).toFixed(3) + ")"; g.lineWidth = 1.2; g.beginPath(); g.arc(cx, cy, R * 0.6, n.a - 0.07 * (2 - fl), n.a + 0.07 * (2 - fl)); g.stroke(); }
          g.font = "400 10px " + mono; g.fillStyle = "rgba(255,170,172,.82)"; g.fillText(n.label + "  " + n.n, cx + ca * (R * 0.8 + 14), cy + sa * (R * 0.8 + 14) + sa * 6); }
        g.globalAlpha = 1;
      });
      groups.forEach(function (gr) {
        var a0 = by[gr.ids[0]], a1 = by[gr.ids[gr.ids.length - 1]]; if (!a0 || !a1) return; var e0 = ease[a0.id].a, e1 = ease[a1.id].a, am = (e0 + e1) / 2, rr = R * 0.8 + 26, al = Math.cos(am) >= 0.2 ? "left" : Math.cos(am) <= -0.2 ? "right" : "center", txt = (gr.s + " · " + gr.v).toUpperCase() + "  " + gr.n, lx = 0, ly = 0;
        g.strokeStyle = "rgba(124,196,255,.35)"; g.lineWidth = 1; g.beginPath(); g.arc(cx, cy, R * 0.8 + 11, e0 - 0.05, e1 + 0.05); g.stroke();
        g.font = "500 10px " + mono; for (var tr = 0; tr < 6; tr++, rr += 13) { lx = cx + Math.cos(am) * rr; ly = cy + Math.sin(am) * rr; if (free(lx, ly, g.measureText(txt).width, al)) break; }
        g.fillStyle = gr.s === "internet" ? "rgba(198,226,255,.9)" : "rgba(160,236,222,.9)"; g.textAlign = al; g.fillText(txt, lx, ly);
      });
      g.textAlign = "left"; g.font = "500 9.5px " + mono; g.fillStyle = "rgba(214,226,246,.4)"; g.fillText("ENDPOINTS PLACED BY SCOPE AND SERVICE, NOT BY LOCATION · NOTHING IS LOOKED UP", 10, H - 10);
    }
    function drawRadar(t) {
      var f = fit(radar), g = f.g, W = f.W, H = f.H, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 14; g.clearRect(0, 0, W, H);
      for (var i = 1; i <= 4; i++) { g.strokeStyle = "rgba(124,196,255," + (0.05 + i * 0.02) + ")"; g.beginPath(); g.arc(cx, cy, R * i / 4, 0, Math.PI * 2); g.stroke(); }
      g.strokeStyle = "rgba(124,196,255,.08)"; g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
      var sw = (t / 2600) % (Math.PI * 2), grd = g.createConicGradient ? g.createConicGradient(sw - 0.9, cx, cy) : null;
      if (grd) { grd.addColorStop(0, "rgba(45,212,191,0)"); grd.addColorStop(0.14, "rgba(45,212,191,.1)"); grd.addColorStop(0.145, "rgba(45,212,191,0)"); g.fillStyle = grd; g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = "#c6e2ff"; g.beginPath(); g.arc(cx, cy, 4, 0, Math.PI * 2); g.fill();
      (data ? data.wifi : []).forEach(function (w, j) {
        var a = (j * 2.399) % (Math.PI * 2), r = R * (1 - w.signal / 110), x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r, col = w.open ? COL.open : /WPA3/.test(w.security) ? COL.wpa3 : COL.wpa2;
        var lit = Math.max(0, 1 - (((sw - a) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2)) / 2.5);
        g.fillStyle = col + "44"; g.beginPath(); g.arc(x, y, 7 + lit * 6, 0, Math.PI * 2); g.fill(); g.fillStyle = col; g.beginPath(); g.arc(x, y, 3.5, 0, Math.PI * 2); g.fill();
        if (w.inUse) { g.strokeStyle = "#edf3ff"; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, 10 + 2 * Math.sin(t / 400), 0, Math.PI * 2); g.stroke(); g.lineWidth = 1; }
        g.fillStyle = "rgba(214,226,246,.75)"; g.font = "400 10px Inter, system-ui, sans-serif"; g.textAlign = "left"; g.fillText(w.ssid || "(hidden)", x + 9, y - 6);
      });
    }
    function drawFw(t) {
      var f = fit(fwc), g = f.g, W = f.W, H = f.H; g.clearRect(0, 0, W, H); if (!fw) return;
      var pm = fw.perMinute, max = Math.max.apply(null, pm.concat([4])), bw = W / 60;
      for (var y = 1; y <= 3; y++) { g.strokeStyle = "rgba(124,196,255,.07)"; g.beginPath(); g.moveTo(0, H - 18 - (H - 30) * y / 3); g.lineTo(W, H - 18 - (H - 30) * y / 3); g.stroke(); }
      pm.forEach(function (n, i) { fwShown[i] = (fwShown[i] || 0) + (n - (fwShown[i] || 0)) * (1 - Math.pow(0.92, fdt * 60)); var bh = (H - 30) * fwShown[i] / max, x = i * bw + 1, hot = n >= max * 0.7 && n > 0;
        g.fillStyle = hot ? "rgba(255,107,112,.75)" : "rgba(124,196,255,.55)"; g.fillRect(x, H - 18 - bh, bw - 2, bh); });
      var last = 59 * bw + bw / 2, pr = 4 + 3 * Math.abs(Math.sin(t / 500)); g.strokeStyle = "rgba(255,107,112,.6)"; g.beginPath(); g.arc(last, H - 22 - (H - 30) * (fwShown[59] || 0) / max, pr, 0, Math.PI * 2); g.stroke();
      var sx = ((t / 6000) % 1) * W; g.strokeStyle = "rgba(45,212,191,.25)"; g.beginPath(); g.moveTo(sx, 0); g.lineTo(sx, H - 18); g.stroke();
      g.fillStyle = "rgba(214,226,246,.45)"; g.font = "400 10px ui-monospace, monospace"; g.textAlign = "left"; g.fillText("−60 min", 0, H - 4); g.textAlign = "right"; g.fillText("now", W, H - 4); g.textAlign = "center"; g.fillText("−30", W / 2, H - 4);
    }
    function paintFw() {
      fwsum.textContent = ""; [["Refused", fw.total, "bad"], ["Inbound", fw.byDir.in, ""], ["Outbound", fw.byDir.out, fw.byDir.out ? "bad" : ""], ["Forwarded", fw.byDir.fwd, ""]].forEach(function (x) { fwsum.appendChild(h("div", { cls: "fw-s " + x[2] }, h("b", { text: String(x[1]) }), h("span", { text: x[0] }))); });
      var bars = function (el, xs, label) { el.textContent = ""; var m = xs.length ? xs[0].n : 1; xs.forEach(function (x) { var s = h("s"); s.style.width = (100 * x.n / m) + "%"; el.appendChild(h("div", { cls: "fw-row" }, h("span", { cls: "mono", text: label(x) }), h("i", null, s), h("b", { text: String(x.n) }))); }); if (!xs.length) el.appendChild(h("div", { cls: "faint", text: "Nothing refused." })); };
      bars(fwsrc, fw.sources, function (x) { return x.key; }); bars(fwport, fw.ports, function (x) { return x.key + " " + x.service; });
      fwfeed.textContent = ""; fw.recent.slice(0, 12).forEach(function (d) { fwfeed.appendChild(h("div", { cls: "fw-ev " + d.dir }, h("span", { text: d.at.slice(11, 19) }), h("b", { text: d.dir.toUpperCase() }), h("span", { text: d.src + " → " + (d.dport === null ? "?" : d.dport) + "/" + d.proto }))); });
    }
    var flast = 0, fdt = 1 / 60; // eased by the clock: the same speed at 60, 120 or 144 Hz
    function frame(t) { if (box.isConnected) seen = true; else if (seen) return; if (!t0) t0 = t; fdt = flast ? Math.min(0.1, (t - flast) / 1000) : 1 / 60; flast = t; drawMap(t); drawRadar(t); drawFw(t); requestAnimationFrame(frame); }
    map.addEventListener("mousemove", function (e) { var r = map.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, best = null, bd = 16; nodes.forEach(function (n) { if (!n.p) return; var d = Math.hypot(n.p[0] - x, n.p[1] - y); if (d < bd) { bd = d; best = n; } }); hover = best; tip.hidden = !best; if (best) { tip.textContent = ""; tip.appendChild(h("b", { text: best.kind === "end" ? best.c.remote + ":" + best.c.rport : best.label })); if (best.kind === "end") tip.appendChild(h("span", { text: best.c.service + " · " + best.c.scope + (best.c.encrypted === false ? " · plain text" : best.c.encrypted ? " · encrypted" : "") + " · " + best.c.process })); if (best.kind === "proc") tip.appendChild(h("span", { text: best.n + " connection(s)" })); if (best.kind === "refused") tip.appendChild(h("span", { text: best.n + " packets refused in the last hour" })); tip.style.left = (x + 14) + "px"; tip.style.top = (y + 10) + "px"; } });
    map.addEventListener("mouseleave", function () { hover = null; tip.hidden = true; });
    function paint() {
      var c = data.counts, tile = function (k2, v, lv, s) { return h("div", { cls: "nt-tile " + (lv || "") }, h("span", { text: k2 }), h("b", { text: String(v) }), h("em", { text: s })); };
      tiles.textContent = "";
      var cur = data.wifi.filter(function (w) { return w.inUse; })[0];
      [tile("Connections", c.established, "", "established"), tile("To the internet", c.internet, "", "of them"), tile("Plain text out", c.plain, c.plain ? "bad" : "ok", c.plain ? "not encrypted" : "all encrypted"), tile("Listening", c.listening, "", "ports open here"), tile("Exposed", c.exposed, c.exposed ? "bad" : "ok", c.exposed ? "beyond this machine" : "loopback only"), tile("Wi-Fi", cur ? cur.signal + "%" : "—", cur && cur.open ? "bad" : "", cur ? cur.ssid + " · " + cur.security + " · " + cur.band : "not connected")].forEach(function (x) { tiles.appendChild(x); });
      note.textContent = (data.sample ? "Sample machine. " : "") + (data.wifiNote || "");
      conns.textContent = ""; conns.appendChild(h("tr", null, ["Process", "Remote", "Service", "Scope", "State"].map(function (x) { return h("th", { text: x }); })));
      data.conns.slice(0, 40).forEach(function (x) { conns.appendChild(h("tr", { cls: x.encrypted === false && x.scope === "internet" ? "bad" : "" }, h("td", { text: x.process }), h("td", { cls: "mono", text: x.remote + ":" + x.rport }), h("td", null, h("span", { cls: "nt-svc " + (x.encrypted === false ? "plain" : x.encrypted ? "enc" : ""), text: x.service })), h("td", { text: x.scope }), h("td", { cls: "faint", text: x.state }))); });
      listen.textContent = ""; listen.appendChild(h("tr", null, ["Process", "Address", "Port", ""].map(function (x) { return h("th", { text: x }); })));
      data.listening.forEach(function (x) { listen.appendChild(h("tr", { cls: x.exposed ? "bad" : "" }, h("td", { text: x.process }), h("td", { cls: "mono", text: x.addr }), h("td", { cls: "mono", text: String(x.port) }), h("td", { text: x.exposed ? "exposed" : "loopback" }))); });
      wlist.textContent = ""; data.wifi.slice(0, 12).forEach(function (w) { wlist.appendChild(h("div", { cls: "nt-w" + (w.inUse ? " on" : "") + (w.open ? " open" : "") }, h("i", null, h("s", { style: "width:" + w.signal + "%" })), h("b", { text: w.ssid || "(hidden)" }), h("span", { text: (w.open ? "OPEN" : w.security) + " · " + w.band + " · ch " + w.channel }))); });
      layout();
    }
    var load = function () { if (seen && !box.isConnected) return clearInterval(timer); k.call("net.read", {}, function (r) { if (r && r.ok) { data = r.data; paint(); } }); };
    var loadFw = function () { k.call("firewall.read", {}, function (r) { if (r && r.ok) { fw = r.data; paintFw(); layout(); } }); };
    var timer = setInterval(function () { load(); loadFw(); }, 4000); load(); loadFw(); requestAnimationFrame(frame);
  }
  window.PurserNet = { mount: mount };
})();
