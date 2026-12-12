// Purser Net (IDEAS.md): the connections map and the Wi-Fi radar. The map: this machine in the middle, the processes on
// a ring around it, the remote ends on an outer ring (internet light blue, local network teal, plain text red), each
// connection a line with packets running along it; point at a node for what it is. The radar: every network nearby at
// the distance its signal gives, coloured by its security (open in red), the one in use ringed. Reads net.read every 4 s.
/* global window, setInterval, clearInterval, requestAnimationFrame */
"use strict";
(function () {
  var COL = { internet: "#7cc4ff", local: "#2dd4bf", loopback: "#8494b8", plain: "#ff6b70", proc: "#c6e2ff", wpa3: "#2dd4bf", wpa2: "#7cc4ff", open: "#ff6b70" };
  function fit(c) { var r = c.getBoundingClientRect(), d = window.devicePixelRatio || 1; if (c.width !== Math.round(r.width * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); } var g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); return { g: g, W: r.width, H: r.height }; }
  function mount(box, k) {
    var h = k.h, data = null, hover = null, seen = false, t0 = 0, nodes = [], links = [];
    var map = h("canvas", { cls: "nt-map", role: "img", "aria-label": "Connections map" }), radar = h("canvas", { cls: "nt-radar", role: "img", "aria-label": "Wi-Fi radar" }), tip = h("div", { cls: "nt-tip", hidden: true });
    var tiles = h("div", { cls: "nt-tiles" }), listen = h("table", { cls: "nt-table" }), conns = h("table", { cls: "nt-table" }), wlist = h("div", { cls: "nt-wifi" }), note = h("p", { cls: "faint nt-note" });
    var fwc = h("canvas", { cls: "fw-chart", role: "img", "aria-label": "Refused packets per minute" }), fwsum = h("div", { cls: "fw-sum" }), fwsrc = h("div", { cls: "fw-list" }), fwport = h("div", { cls: "fw-list" }), fwfeed = h("div", { cls: "fw-list mono" }), fw = null, fwShown = [];
    var card = function (t, body, cls) { return h("section", { cls: "nt-card " + (cls || "") }, h("div", { cls: "nt-h", text: t }), body); };
    box.appendChild(h("div", { cls: "nt" }, tiles, note, h("div", { cls: "nt-top" }, card("CONNECTIONS MAP", h("div", { cls: "nt-mapwrap" }, map, tip), "big"), card("WI-FI RADAR", h("div", null, radar, wlist))),
      card("FIREWALL · REFUSED IN THE LAST HOUR", h("div", { cls: "fw" }, h("div", { cls: "fw-chartwrap" }, fwc, fwsum), h("div", { cls: "fw-side" }, h("div", { cls: "fw-h", text: "Top sources" }), fwsrc, h("div", { cls: "fw-h", text: "Top ports" }), fwport), h("div", { cls: "fw-feed" }, h("div", { cls: "fw-h", text: "Latest" }), fwfeed)), "fwcard"),
      h("div", { cls: "nt-bottom" }, card("CONNECTIONS", conns), card("LISTENING", listen))));
    function layout() {
      nodes = []; links = []; if (!data) return;
      var est = data.conns.filter(function (c) { return c.state === "established"; }).slice(0, 60), procs = {}, ends = {};
      est.forEach(function (c) { procs[c.process] = (procs[c.process] || 0) + 1; var key = c.remote + ":" + c.rport; if (!ends[key]) ends[key] = c; });
      var pn = Object.keys(procs), en = Object.keys(ends);
      nodes.push({ id: "me", kind: "me", label: data.host || "this machine" });
      pn.forEach(function (p, i) { nodes.push({ id: "p:" + p, kind: "proc", label: p, n: procs[p], a: -Math.PI / 2 + Math.PI * 2 * i / Math.max(1, pn.length) }); });
      en.forEach(function (key, i) { var c = ends[key]; nodes.push({ id: "e:" + key, kind: "end", label: key, c: c, a: -Math.PI / 2 + Math.PI * 2 * (i + 0.5) / Math.max(1, en.length) }); });
      est.forEach(function (c, i) { links.push({ a: "p:" + c.process, b: "e:" + c.remote + ":" + c.rport, c: c, phase: (i * 0.137) % 1 }); });
      pn.forEach(function (p) { links.push({ a: "me", b: "p:" + p, phase: 0 }); });
    }
    function pos(n, W, H) { var cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2; if (n.kind === "me") return [cx, cy]; var r = n.kind === "proc" ? R * 0.42 : R * 0.86; return [cx + Math.cos(n.a) * r, cy + Math.sin(n.a) * r]; }
    function colorOf(c) { return c.encrypted === false && c.scope === "internet" ? COL.plain : COL[c.scope] || COL.internet; }
    function drawMap(t) {
      var f = fit(map), g = f.g, W = f.W, H = f.H; g.clearRect(0, 0, W, H); var by = {};
      nodes.forEach(function (n) { n.p = pos(n, W, H); by[n.id] = n; });
      var R = Math.min(W, H) / 2; g.strokeStyle = "rgba(124,196,255,.08)"; [0.42, 0.86].forEach(function (k2) { g.beginPath(); g.arc(W / 2, H / 2, R * k2, 0, Math.PI * 2); g.stroke(); });
      var sw = (t / 4000) % (Math.PI * 2); g.fillStyle = "rgba(124,196,255,.05)"; g.beginPath(); g.moveTo(W / 2, H / 2); g.arc(W / 2, H / 2, R * 0.95, sw - 0.4, sw); g.closePath(); g.fill();
      links.forEach(function (l) {
        var a = by[l.a], b = by[l.b]; if (!a || !b) return; var col = l.c ? colorOf(l.c) : "#c6e2ff";
        var mx = (a.p[0] + b.p[0]) / 2 + (W / 2 - (a.p[0] + b.p[0]) / 2) * -0.15, my = (a.p[1] + b.p[1]) / 2 + (H / 2 - (a.p[1] + b.p[1]) / 2) * -0.15;
        var hot = hover && (hover.id === l.a || hover.id === l.b);
        g.strokeStyle = col + (hot ? "cc" : "40"); g.lineWidth = hot ? 1.6 : 1; g.beginPath(); g.moveTo(a.p[0], a.p[1]); g.quadraticCurveTo(mx, my, b.p[0], b.p[1]); g.stroke();
        for (var k2 = 0; k2 < (l.c ? 2 : 1); k2++) { var u = ((t / (l.c ? 1800 : 2600)) + l.phase + k2 * 0.5) % 1, w = 1 - u; var px = w * w * a.p[0] + 2 * w * u * mx + u * u * b.p[0], py = w * w * a.p[1] + 2 * w * u * my + u * u * b.p[1]; g.fillStyle = col; g.shadowColor = col; g.shadowBlur = 8; g.beginPath(); g.arc(px, py, 2, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0; }
      });
      nodes.forEach(function (n) {
        var x = n.p[0], y = n.p[1], hot = hover && hover.id === n.id;
        if (n.kind === "me") { var pr = 18 + 4 * Math.sin(t / 600); g.strokeStyle = "rgba(124,196,255,.35)"; g.beginPath(); g.arc(x, y, pr + 10, 0, Math.PI * 2); g.stroke(); var gr = g.createRadialGradient(x, y, 0, x, y, pr); gr.addColorStop(0, "#c6e2ff"); gr.addColorStop(1, "#14315f"); g.fillStyle = gr; g.beginPath(); g.arc(x, y, pr, 0, Math.PI * 2); g.fill(); g.fillStyle = "#edf3ff"; g.font = "500 12px Inter, system-ui, sans-serif"; g.textAlign = "center"; g.fillText(n.label, x, y + pr + 24); return; }
        var r = n.kind === "proc" ? 6 + Math.min(10, n.n * 1.5) : 4.5, col = n.kind === "proc" ? COL.proc : colorOf(n.c);
        g.fillStyle = col + (n.kind === "proc" ? "33" : "55"); g.beginPath(); g.arc(x, y, r + (hot ? 6 : 3), 0, Math.PI * 2); g.fill();
        g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
        g.font = (n.kind === "proc" ? "500 11.5px" : "400 10px") + " " + (n.kind === "proc" ? "Inter, system-ui, sans-serif" : "ui-monospace, monospace"); g.fillStyle = n.kind === "proc" ? "#edf3ff" : "rgba(214,226,246,.7)";
        var right = Math.cos(n.a) >= 0; g.textAlign = right ? "left" : "right"; g.fillText(n.kind === "proc" ? n.label : (n.c.service + " · " + n.label), x + (right ? r + 8 : -r - 8), y + 4);
      });
    }
    function drawRadar(t) {
      var f = fit(radar), g = f.g, W = f.W, H = f.H, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 14; g.clearRect(0, 0, W, H);
      for (var i = 1; i <= 4; i++) { g.strokeStyle = "rgba(124,196,255," + (0.05 + i * 0.02) + ")"; g.beginPath(); g.arc(cx, cy, R * i / 4, 0, Math.PI * 2); g.stroke(); }
      g.strokeStyle = "rgba(124,196,255,.08)"; g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
      var sw = (t / 2600) % (Math.PI * 2), grd = g.createConicGradient ? g.createConicGradient(sw - 0.9, cx, cy) : null;
      if (grd) { grd.addColorStop(0, "rgba(45,212,191,0)"); grd.addColorStop(0.14, "rgba(45,212,191,.22)"); grd.addColorStop(0.145, "rgba(45,212,191,0)"); g.fillStyle = grd; g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill(); }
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
        var gr = g.createLinearGradient(0, H - 18 - bh, 0, H - 18); gr.addColorStop(0, hot ? "#ff6b70" : "#7cc4ff"); gr.addColorStop(1, hot ? "rgba(255,107,112,.15)" : "rgba(124,196,255,.12)"); g.fillStyle = gr;
        g.beginPath(); if (g.roundRect) g.roundRect(x, H - 18 - bh, bw - 2, bh, [3, 3, 0, 0]); else g.rect(x, H - 18 - bh, bw - 2, bh); g.fill(); });
      var last = 59 * bw + bw / 2, pr = 4 + 3 * Math.abs(Math.sin(t / 500)); g.strokeStyle = "rgba(255,107,112,.6)"; g.beginPath(); g.arc(last, H - 22 - (H - 30) * (fwShown[59] || 0) / max, pr, 0, Math.PI * 2); g.stroke();
      var sx = ((t / 6000) % 1) * W; g.strokeStyle = "rgba(45,212,191,.25)"; g.beginPath(); g.moveTo(sx, 0); g.lineTo(sx, H - 18); g.stroke();
      g.fillStyle = "rgba(214,226,246,.45)"; g.font = "400 10px Inter, system-ui"; g.textAlign = "left"; g.fillText("−60 min", 0, H - 4); g.textAlign = "right"; g.fillText("now", W, H - 4); g.textAlign = "center"; g.fillText("−30", W / 2, H - 4);
    }
    function paintFw() {
      fwsum.textContent = ""; [["Refused", fw.total, "bad"], ["Inbound", fw.byDir.in, ""], ["Outbound", fw.byDir.out, fw.byDir.out ? "bad" : ""], ["Forwarded", fw.byDir.fwd, ""]].forEach(function (x) { fwsum.appendChild(h("div", { cls: "fw-s " + x[2] }, h("b", { text: String(x[1]) }), h("span", { text: x[0] }))); });
      var bars = function (el, xs, label) { el.textContent = ""; var m = xs.length ? xs[0].n : 1; xs.forEach(function (x) { var s = h("s"); s.style.width = (100 * x.n / m) + "%"; el.appendChild(h("div", { cls: "fw-row" }, h("span", { cls: "mono", text: label(x) }), h("i", null, s), h("b", { text: String(x.n) }))); }); if (!xs.length) el.appendChild(h("div", { cls: "faint", text: "Nothing refused." })); };
      bars(fwsrc, fw.sources, function (x) { return x.key; }); bars(fwport, fw.ports, function (x) { return x.key + " " + x.service; });
      fwfeed.textContent = ""; fw.recent.slice(0, 12).forEach(function (d) { fwfeed.appendChild(h("div", { cls: "fw-ev " + d.dir }, h("span", { text: d.at.slice(11, 19) }), h("b", { text: d.dir.toUpperCase() }), h("span", { text: d.src + " → " + (d.dport === null ? "?" : d.dport) + "/" + d.proto }))); });
    }
    var flast = 0, fdt = 1 / 60; // eased by the clock: the same speed at 60, 120 or 144 Hz
    function frame(t) { if (box.isConnected) seen = true; else if (seen) return; if (!t0) t0 = t; fdt = flast ? Math.min(0.1, (t - flast) / 1000) : 1 / 60; flast = t; drawMap(t); drawRadar(t); drawFw(t); requestAnimationFrame(frame); }
    map.addEventListener("mousemove", function (e) { var r = map.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, best = null, bd = 16; nodes.forEach(function (n) { if (!n.p) return; var d = Math.hypot(n.p[0] - x, n.p[1] - y); if (d < bd) { bd = d; best = n; } }); hover = best; tip.hidden = !best; if (best) { tip.textContent = ""; tip.appendChild(h("b", { text: best.kind === "end" ? best.c.remote + ":" + best.c.rport : best.label })); if (best.kind === "end") tip.appendChild(h("span", { text: best.c.service + " · " + best.c.scope + (best.c.encrypted === false ? " · plain text" : best.c.encrypted ? " · encrypted" : "") + " · " + best.c.process })); if (best.kind === "proc") tip.appendChild(h("span", { text: best.n + " connection(s)" })); tip.style.left = (x + 14) + "px"; tip.style.top = (y + 10) + "px"; } });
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
    var loadFw = function () { k.call("firewall.read", {}, function (r) { if (r && r.ok) { fw = r.data; paintFw(); } }); };
    var timer = setInterval(function () { load(); loadFw(); }, 4000); load(); loadFw(); requestAnimationFrame(frame);
  }
  window.PurserNet = { mount: mount };
})();
