// Purser Pulse (IDEAS.md): this machine live, from pulse.read every 1.5 s while the view is on screen. Big numbers,
// a minute of history as thin area charts (CPU, network, disk), the cores as bars, the temperatures, the battery and
// the heaviest processes. Canvas and createElement only; nothing is run.
/* global window, setInterval, clearInterval, requestAnimationFrame */
"use strict";
(function () {
  var fmtB = function (n) { return n >= 1e9 ? (n / 1e9).toFixed(1) + " GB/s" : n >= 1e6 ? (n / 1e6).toFixed(1) + " MB/s" : n >= 1e3 ? (n / 1e3).toFixed(0) + " kB/s" : n + " B/s"; };
  var fmtUp = function (s) { var d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return (d ? d + "d " : "") + h + "h " + String(m).padStart(2, "0") + "m"; };
  function chart(canvas, series, max, colors) {
    var r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, W = Math.max(1, r.width), H = Math.max(1, r.height);
    canvas.width = W * dpr; canvas.height = H * dpr; var g = canvas.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    g.strokeStyle = "rgba(124,196,255,.07)"; for (var k = 1; k < 4; k++) { g.beginPath(); g.moveTo(0, H * k / 4); g.lineTo(W, H * k / 4); g.stroke(); }
    series.forEach(function (s, si) {
      if (s.length < 2) return; var c = colors[si], x = function (i) { return W * i / 59; }, y = function (v) { return H - 2 - (H - 6) * Math.min(1, v / (max || 1)); }, off = 60 - s.length;
      var gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, c + "55"); gr.addColorStop(1, c + "00");
      g.beginPath(); g.moveTo(x(off), H); s.forEach(function (v, i) { g.lineTo(x(off + i), y(v)); }); g.lineTo(x(off + s.length - 1), H); g.closePath(); g.fillStyle = gr; g.fill();
      g.beginPath(); s.forEach(function (v, i) { if (i) g.lineTo(x(off + i), y(v)); else g.moveTo(x(off), y(v)); }); g.strokeStyle = c; g.lineWidth = 1.6; g.stroke();
      var lx = x(off + s.length - 1), ly = y(s[s.length - 1]); g.fillStyle = c; g.beginPath(); g.arc(lx, ly, 3, 0, Math.PI * 2); g.fill();
    });
  }
  function mount(box, k) {
    var h = k.h, hist = { cpu: [], rx: [], tx: [], rd: [], wr: [] }, seen = false;
    var stat = function (label) { var v = h("b"), s = h("em"); return { el: h("div", { cls: "pu-stat" }, h("span", { text: label }), v, s), v: v, s: s }; };
    var S = { cpu: stat("CPU"), mem: stat("Memory"), load: stat("Load"), up: stat("Uptime"), temp: stat("Hottest"), bat: stat("Battery"), fps: stat("Display") };
    var cpuC = h("canvas", { cls: "pu-chart" }), netC = h("canvas", { cls: "pu-chart" }), diskC = h("canvas", { cls: "pu-chart" }), cores = h("div", { cls: "pu-cores" }), procs = h("table", { cls: "pu-procs" }), temps = h("div", { cls: "pu-temps" });
    var netL = h("span", { cls: "pu-leg" }), diskL = h("span", { cls: "pu-leg" }), sample = h("span", { cls: "pu-sample" });
    var card = function (title, extra, body) { return h("section", { cls: "pu-card" }, h("div", { cls: "pu-card-h" }, h("span", { text: title }), extra), body); };
    box.appendChild(h("div", { cls: "pu" }, h("div", { cls: "pu-stats" }, S.cpu.el, S.mem.el, S.load.el, S.up.el, S.temp.el, S.bat.el, S.fps.el), sample,
      h("div", { cls: "pu-grid" }, card("CPU · 60 s", null, cpuC), card("Cores", null, cores), card("Network · 60 s", netL, netC), card("Disk · 60 s", diskL, diskC), card("Temperatures", null, temps), card("Heaviest processes", null, procs))));
    var push = function (a, v) { a.push(v); if (a.length > 60) a.shift(); };
    // The display, measured here: frames this window actually painted in the last second (the panel's refresh when
    // nothing holds it back), and the pixels it draws at (CSS size × device pixel ratio).
    var frames = 0, since = 0;
    var tickF = function (t) { if (box.isConnected) seen = true; else if (seen) return; frames++; if (!since) since = t; if (t - since >= 1000) { S.fps.v.textContent = Math.round(frames * 1000 / (t - since)) + " fps"; var d = window.devicePixelRatio || 1; S.fps.s.textContent = Math.round(window.screen.width * d) + " × " + Math.round(window.screen.height * d) + " · " + d + "×"; frames = 0; since = t; } requestAnimationFrame(tickF); };
    requestAnimationFrame(tickF);
    var tick = function () {
      // Stop once the view has been on screen and is gone; the first tick runs before it is attached.
      if (box.isConnected) seen = true; else if (seen) return clearInterval(timer);
      k.call("pulse.read", {}, function (r) {
        if (!r || !r.ok) return; var d = r.data;
        sample.textContent = d.sample ? "sample machine" : "";
        S.cpu.v.textContent = d.cpu.toFixed(0) + "%"; S.cpu.s.textContent = d.cores.length + " cores";
        S.mem.v.textContent = (d.mem.used / 1024).toFixed(1) + " GB"; S.mem.s.textContent = "of " + (d.mem.total / 1024).toFixed(1) + " GB" + (d.mem.swapUsed ? " · swap " + d.mem.swapUsed + " MB" : "");
        S.load.v.textContent = d.load[0].toFixed(2); S.load.s.textContent = d.load[1].toFixed(2) + " · " + d.load[2].toFixed(2);
        S.up.v.textContent = fmtUp(d.uptime); S.up.s.textContent = "since boot";
        var hot = d.temps.slice().sort(function (a, b) { return b.c - a.c; })[0]; S.temp.v.textContent = hot ? hot.c + "°C" : "—"; S.temp.s.textContent = hot ? hot.label : "no sensor";
        S.bat.v.textContent = d.battery ? d.battery.percent + "%" : "—"; S.bat.s.textContent = d.battery ? d.battery.status : "no battery";
        push(hist.cpu, d.cpu); push(hist.rx, d.net.rx); push(hist.tx, d.net.tx); push(hist.rd, d.disk.read); push(hist.wr, d.disk.write);
        chart(cpuC, [hist.cpu], 100, ["#7cc4ff"]);
        var nmax = Math.max.apply(null, hist.rx.concat(hist.tx, [1])), dmax = Math.max.apply(null, hist.rd.concat(hist.wr, [1]));
        chart(netC, [hist.rx, hist.tx], nmax * 1.15, ["#7cc4ff", "#2dd4bf"]); chart(diskC, [hist.rd, hist.wr], dmax * 1.15, ["#c6e2ff", "#ff8a4c"]);
        netL.textContent = "↓ " + fmtB(d.net.rx) + "   ↑ " + fmtB(d.net.tx); diskL.textContent = "read " + fmtB(d.disk.read) + "   write " + fmtB(d.disk.write);
        cores.textContent = ""; d.cores.forEach(function (c, i) { cores.appendChild(h("div", { cls: "pu-core" }, h("i", null, h("s", { style: "height:" + Math.max(2, c) + "%" })), h("span", { text: String(i) }))); });
        temps.textContent = ""; d.temps.forEach(function (t) { temps.appendChild(h("div", { cls: "pu-temp" + (t.c >= 85 ? " hot" : t.c >= 70 ? " warm" : "") }, h("span", { text: t.label }), h("i", null, h("s", { style: "width:" + Math.min(100, t.c) + "%" })), h("b", { text: t.c + "°" }))); });
        procs.textContent = ""; procs.appendChild(h("tr", null, h("th", { text: "Process" }), h("th", { text: "PID" }), h("th", { text: "CPU" }), h("th", { text: "Memory" })));
        d.procs.forEach(function (p) { procs.appendChild(h("tr", null, h("td", { text: p.name }), h("td", { cls: "mono", text: String(p.pid) }), h("td", { cls: "mono", text: p.cpu.toFixed(1) + "%" }), h("td", { cls: "mono", text: p.memMb + " MB" }))); });
      });
    };
    var timer = setInterval(tick, 1500); tick();
  }
  window.PurserPulse = { mount: mount };
})();
