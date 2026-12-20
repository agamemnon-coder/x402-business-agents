// Purser Task Manager: processes (sortable, searchable, CPU and memory per process, end one of your own after asking)
// and performance (CPU and memory over the last two minutes, from the same reads). Reads every two seconds on screen.
/* global window, requestAnimationFrame */
"use strict";
(function () {
  function fit(c) { var r = (window.__purserBox ? window.__purserBox(c) : c.getBoundingClientRect()), d = window.devicePixelRatio || 1; if (c.width !== Math.round(r.width * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); } var g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); return { g: g, W: r.width, H: r.height }; }
  function mount(box, k) {
    var h = k.h, ui = k.ui, call = k.call, data = null, sort = "cpu", q = "", seen = false, hist = { cpu: [], mem: [] }, tab = "proc";
    var tiles = h("div", { cls: "nt-tiles" }), tabs = h("div", { cls: "sk-tabs" }), pane = h("div"), find = h("input", { type: "search", cls: "jr-in", placeholder: "Find a process", "aria-label": "Find a process" });
    var table = h("table", { cls: "tm-table" }), cpuC = h("canvas", { cls: "tm-chart", role: "img", "aria-label": "CPU, last two minutes" }), memC = h("canvas", { cls: "tm-chart", role: "img", "aria-label": "Memory, last two minutes" });
    box.appendChild(h("div", { cls: "tm" }, tiles, tabs, pane));
    find.addEventListener("input", function () { q = find.value.toLowerCase(); paintTable(); });
    function chart(c, xs, max, col, label, fmt) {
      var f = fit(c), g = f.g, W = f.W, H = f.H; g.clearRect(0, 0, W, H);
      for (var i = 1; i < 4; i++) { var y = 20 + (H - 28) * i / 4; g.strokeStyle = "rgba(148,178,222,.08)"; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
      g.fillStyle = "rgba(214,226,246,.45)"; g.font = "500 10px ui-monospace, monospace"; g.textAlign = "left"; g.fillText(label, 0, 12); g.textAlign = "right"; g.fillText(xs.length ? fmt(xs[xs.length - 1]) : "—", W, 12);
      if (xs.length < 2) return; var step = W / 59, X = function (i) { return W - (xs.length - 1 - i) * step; }, Y = function (v) { return H - 6 - (H - 28) * Math.min(1, v / max); };
      g.beginPath(); xs.forEach(function (v, i) { if (i) g.lineTo(X(i), Y(v)); else g.moveTo(X(i), Y(v)); }); g.strokeStyle = col; g.lineWidth = 1.5; g.stroke();
      g.lineTo(X(xs.length - 1), H); g.lineTo(X(0), H); g.closePath(); var gr = g.createLinearGradient(0, 20, 0, H); gr.addColorStop(0, col + "33"); gr.addColorStop(1, col + "00"); g.fillStyle = gr; g.fill();
    }
    function paintTiles() {
      var ps = data.processes, cpu = ps.reduce(function (a, p) { return a + p.cpu; }, 0), mem = ps.reduce(function (a, p) { return a + p.memMb; }, 0), th = ps.reduce(function (a, p) { return a + p.threads; }, 0);
      tiles.textContent = ""; [["CPU", Math.min(100, cpu).toFixed(1) + "%", "of the whole machine"], ["Memory", (mem / 1024).toFixed(1) + " GB", "of " + (data.memTotalMb / 1024).toFixed(1) + " GB (resident)"], ["Processes", data.count, data.sample ? "sample machine" : "running now"], ["Threads", th, "in the listed processes"]].forEach(function (t) { tiles.appendChild(h("div", { cls: "nt-tile" }, h("span", { text: t[0] }), h("b", { text: String(t[1]) }), h("em", { text: t[2] }))); });
    }
    function paintTable() {
      if (!data) return; var max = Math.max.apply(null, data.processes.map(function (p) { return p.memMb; }).concat([1]));
      var rows = data.processes.filter(function (p) { return !q || (p.name + " " + p.cmd + " " + p.pid).toLowerCase().indexOf(q) >= 0; }).slice().sort(function (a, b) { return sort === "name" ? a.name.localeCompare(b.name) : b[sort] - a[sort]; });
      table.textContent = "";
      var head = h("tr"); [["name", "Name"], ["pid", "PID"], ["cpu", "CPU"], ["memMb", "Memory"], ["threads", "Threads"], [null, ""]].forEach(function (c) { head.appendChild(h("th", { cls: c[0] === sort ? "on" : "" }, c[0] ? ui("pick", c[1] + (c[0] === sort ? " ↓" : ""), function () { sort = c[0]; paintTable(); }, { cls: "tm-sort" }) : "")); }); table.appendChild(head);
      rows.slice(0, 200).forEach(function (p) {
        var cb = h("s"), mb = h("s"); cb.style.width = Math.min(100, p.cpu * 4) + "%"; mb.style.width = (100 * p.memMb / max) + "%";
        table.appendChild(h("tr", { title: p.cmd }, h("td", null, h("b", { cls: "tm-name", text: p.name }), h("span", { cls: "tm-cmd", text: p.cmd })), h("td", { cls: "mono faint", text: String(p.pid) }), h("td", { cls: "tm-num" }, h("span", { text: p.cpu.toFixed(1) + "%" }), h("i", { cls: "tm-bar" }, cb)), h("td", { cls: "tm-num" }, h("span", { text: p.memMb >= 1024 ? (p.memMb / 1024).toFixed(1) + " GB" : p.memMb + " MB" }), h("i", { cls: "tm-bar mem" }, mb)), h("td", { cls: "mono faint", text: String(p.threads) }),
          h("td", null, p.endable ? ui("pick", "End", function () { if (window.confirm("End " + p.name + " (" + p.pid + ")? Unsaved work in it is lost.")) call("taskman.end", { pid: p.pid }, load); }, { cls: "sc-ghost tm-end" }) : h("span", { cls: "faint tm-sys", text: p.uid === 0 ? "system" : p.mine ? "protected" : "" }))));
      });
    }
    function paint() {
      tabs.textContent = ""; [["proc", "Processes"], ["perf", "Performance"]].forEach(function (t) { tabs.appendChild(ui("pick", t[1], function () { tab = t[0]; paint(); }, { cls: "sk-tab" + (tab === t[0] ? " on" : "") })); });
      pane.textContent = "";
      if (tab === "proc") { pane.appendChild(h("section", { cls: "sc-card" }, h("div", { cls: "tm-bar-top" }, h("div", { cls: "sc-h", text: "PROCESSES" }), find), table)); paintTable(); }
      else { pane.appendChild(h("div", { cls: "sk-grid" }, h("section", { cls: "sc-card" }, cpuC), h("section", { cls: "sc-card" }, memC))); requestAnimationFrame(drawCharts); }
    }
    function drawCharts() { if (tab !== "perf") return; chart(cpuC, hist.cpu, 100, "#7cc4ff", "CPU · 2 MIN", function (v) { return v.toFixed(1) + "%"; }); chart(memC, hist.mem, data ? data.memTotalMb / 1024 : 32, "#2dd4bf", "MEMORY · 2 MIN", function (v) { return v.toFixed(1) + " GB"; }); }
    function load() {
      if (box.isConnected) seen = true; else if (seen) return window.clearInterval(timer);
      call("taskman.read", {}, function (r) { if (!r || !r.ok) return; var first = !data; data = r.data; var ps = data.processes; hist.cpu.push(Math.min(100, ps.reduce(function (a, p) { return a + p.cpu; }, 0))); hist.mem.push(ps.reduce(function (a, p) { return a + p.memMb; }, 0) / 1024); if (hist.cpu.length > 60) { hist.cpu.shift(); hist.mem.shift(); } paintTiles(); if (first) paint(); else if (tab === "proc") paintTable(); else drawCharts(); });
    }
    var timer = window.setInterval(load, 2000); load();
  }
  window.PurserTaskman = { mount: mount };
})();
