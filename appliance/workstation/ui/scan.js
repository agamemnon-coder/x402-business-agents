// Purser Scan: the security scan page. One check at a time, each the machine's real answer (scan.step); the score is
// computed and the report saved and signed by the desk (scan.finish); history and every past report reopen with their
// signature checked (scan.get). "Print or save as PDF" prints the report alone (desk.css @media print).
/* global window, requestAnimationFrame */
"use strict";
(function () {
  var SEV = ["critical", "high", "medium", "low"], SC = { critical: "#ff5a63", high: "#ff8a5c", medium: "#f5b14c", low: "#7cc4ff" };
  function fit(c) { var r = (window.__purserBox ? window.__purserBox(c) : c.getBoundingClientRect()), d = window.devicePixelRatio || 1; if (c.width !== Math.round(r.width * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); } var g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); return { g: g, W: r.width, H: r.height }; }
  function grade(s) { return s >= 90 ? "Protected" : s >= 70 ? "Some risk" : s >= 40 ? "At risk" : "Exposed"; }
  function tone(s) { return s >= 90 ? "#5ee3a0" : s >= 70 ? "#f5d38a" : s >= 40 ? "#f5b14c" : "#ff5a63"; }
  function mount(box, k) {
    var h = k.h, ui = k.ui, call = k.call, go = k.go, icon = k.icon, running = false;
    var gauge = h("canvas", { cls: "sc-gauge", role: "img", "aria-label": "Score" }), verdict = h("div", { cls: "sc-verdict" }), meta = h("div", { cls: "sc-meta" });
    var steps = h("ol", { cls: "sc-steps" }), sevbar = h("div", { cls: "sc-sev" }), findings = h("div", { cls: "sc-find" }), unchecked = h("div", { cls: "sc-un" }), sig = h("div", { cls: "sc-sig mono" });
    var trend = h("canvas", { cls: "sc-trend", role: "img", "aria-label": "Score over past scans" }), hist = h("div", { cls: "sc-hist" });
    var startB = ui("pick", [icon("security"), "Run a full scan"], function () { run(); }, { cls: "sc-run" });
    var printB = ui("pick", "Print or save as PDF", function () { window.print(); }, { cls: "sc-ghost", hidden: true });
    var report = h("section", { cls: "sc-report" }, h("div", { cls: "sc-hero" }, h("div", { cls: "sc-gwrap" }, gauge), h("div", { cls: "sc-hside" }, verdict, meta, h("div", { cls: "row sc-acts" }, startB, printB))),
      h("div", { cls: "sc-grid" }, h("div", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "CHECKS" }), steps), h("div", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "FINDINGS" }), sevbar, findings, unchecked)), sig);
    box.appendChild(h("div", { cls: "sc" }, report, h("section", { cls: "sc-card sc-histcard" }, h("div", { cls: "sc-h", text: "HISTORY" }), trend, hist)));
    var shown = 0, target = null, seen = false, dt = 1 / 60; // eased by the clock: the same speed at 60, 120 or 144 Hz
    function drawGauge(t) {
      var f = fit(gauge), g = f.g, W = f.W, H = f.H, cx = W / 2, cy = H / 2 + 14, R = Math.min(W, H) / 2 - 24, a0 = Math.PI * 0.8, span = Math.PI * 1.4;
      g.clearRect(0, 0, W, H);
      for (var i = 0; i <= 50; i++) { var a = a0 + span * i / 50, big = i % 5 === 0; g.strokeStyle = "rgba(124,196,255," + (big ? 0.35 : 0.14) + ")"; g.lineWidth = 1; g.beginPath(); g.moveTo(cx + Math.cos(a) * (R + 6), cy + Math.sin(a) * (R + 6)); g.lineTo(cx + Math.cos(a) * (R + (big ? 13 : 9)), cy + Math.sin(a) * (R + (big ? 13 : 9))); g.stroke(); }
      g.lineCap = "round"; g.lineWidth = 3; g.strokeStyle = "rgba(124,196,255,.1)"; g.beginPath(); g.arc(cx, cy, R, a0, a0 + span); g.stroke();
      if (target === null) {
        if (running) { var p = (t / 1400) % 1; g.strokeStyle = "rgba(124,196,255,.7)"; g.beginPath(); g.arc(cx, cy, R, a0 + span * p, a0 + span * Math.min(1, p + 0.12)); g.stroke(); }
        g.fillStyle = "rgba(214,226,246,.55)"; g.font = "300 13px Inter, system-ui"; g.textAlign = "center"; g.fillText(running ? "SCANNING" : "NO SCAN YET", cx, cy + 4); return;
      }
      shown += (target - shown) * (1 - Math.pow(0.93, dt * 60)); var col = tone(target);
      g.strokeStyle = col; g.shadowColor = col; g.shadowBlur = 10; g.beginPath(); g.arc(cx, cy, R, a0, a0 + span * shown / 100); g.stroke(); g.shadowBlur = 0;
      g.fillStyle = "#edf3ff"; g.textAlign = "center"; g.font = "200 54px Inter, system-ui"; g.fillText(String(Math.round(shown)), cx, cy + 14);
      g.font = "400 10.5px Inter, system-ui"; g.fillStyle = "rgba(214,226,246,.5)"; g.fillText("OF 100", cx, cy + 36);
    }
    var last = 0;
    var still = !!(window.__purserMotion && window.__purserMotion.reduced()) || (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches); // reduced motion: a still picture, redrawn once a second
    function frame(t) { if (box.isConnected) seen = true; else if (seen) return; if (still) { dt = 1; drawGauge(0); window.setTimeout(function () { requestAnimationFrame(frame); }, 1000); return; } dt = last ? Math.min(0.1, (t - last) / 1000) : 1 / 60; last = t; drawGauge(t); requestAnimationFrame(frame); }
    function stepRow(c) { var st = h("span", { cls: "sc-st wait", text: "waiting" }), sum = h("span", { cls: "sc-sum" }), ms = h("span", { cls: "sc-ms mono" }); var li = h("li", { cls: "sc-step" }, h("span", { cls: "sc-area", text: c.area }), h("b", { text: c.label }), sum, ms, st); steps.appendChild(li); return { li: li, st: st, sum: sum, ms: ms }; }
    function setStep(r, res) { r.st.className = "sc-st " + res.status; r.st.textContent = res.status === "pass" ? "passed" : res.status === "fail" ? "issues" : "not checked"; r.sum.textContent = res.summary; r.ms.textContent = res.ms + " ms"; r.li.className = "sc-step done " + res.status; }
    function paintReport(rep, verified) {
      target = rep.score; verdict.textContent = ""; verdict.appendChild(h("b", { text: grade(rep.score) })); verdict.style.color = tone(rep.score);
      var n = rep.findings.length; meta.textContent = n ? n + " finding" + (n === 1 ? "" : "s") + " · " + rep.checks.length + " checks · " + rep.at.slice(0, 16).replace("T", " ") + " UTC" : "No findings · " + rep.checks.length + " checks · " + rep.at.slice(0, 16).replace("T", " ") + " UTC";
      sevbar.textContent = ""; var tot = n || 1;
      SEV.forEach(function (s) { var c = rep.counts[s] || 0; var seg = h("div", { cls: "sc-seg", title: c + " " + s }); seg.style.flexGrow = String(c); seg.style.background = SC[s]; if (c) sevbar.appendChild(seg); }); if (!n) sevbar.appendChild(h("div", { cls: "sc-seg ok" }));
      sevbar.appendChild(h("div", { cls: "sc-legend" }, SEV.map(function (s) { return h("span", null, h("i", { style: "background:" + SC[s] }), (rep.counts[s] || 0) + " " + s); })));
      findings.textContent = ""; void tot;
      rep.findings.forEach(function (f) { findings.appendChild(h("div", { cls: "sc-f " + f.severity }, h("span", { cls: "sc-chip", text: f.severity }), h("div", null, h("b", { text: f.title }), h("p", { text: f.detail }), h("p", { cls: "sc-fix", text: "Fix: " + f.fix })), f.app ? ui("pick", ["Open " + ((k.titles && k.titles[f.app]) || f.app), h("span", { text: " →" })], function () { go(f.app); }, { cls: "sc-ghost" }) : null)); });
      if (!n) findings.appendChild(h("p", { cls: "muted", text: "Nothing to fix on what was checked." }));
      unchecked.textContent = ""; if (rep.notChecked.length) unchecked.appendChild(h("div", null, h("div", { cls: "sc-h", text: "NOT CHECKED" }), rep.notChecked.map(function (u) { return h("div", { cls: "sc-u" }, h("b", { text: u.label }), h("span", { text: u.why })); })));
      unchecked.appendChild(h("div", { cls: "sc-u" }, h("b", { text: "Malware" }), h("span", { text: rep.malware })));
      sig.textContent = (verified === false ? "✗ SIGNATURE DOES NOT VERIFY: this report was changed after it was saved" : "Report " + rep.id + " · signed ML-DSA-65 by this machine" + (verified ? " · signature verified" : "")); sig.className = "sc-sig mono" + (verified === false ? " bad" : "");
      printB.hidden = false;
    }
    function drawTrend(list) {
      var f = fit(trend), g = f.g, W = f.W, H = f.H, pts = list.slice(0, 30).reverse(); g.clearRect(0, 0, W, H);
      [25, 50, 75, 100].forEach(function (v) { var y = H - 16 - (H - 28) * v / 100; g.strokeStyle = "rgba(124,196,255,.07)"; g.beginPath(); g.moveTo(28, y); g.lineTo(W, y); g.stroke(); g.fillStyle = "rgba(214,226,246,.4)"; g.font = "400 9.5px Inter, system-ui"; g.textAlign = "right"; g.fillText(String(v), 22, y + 3); });
      if (!pts.length) { g.fillStyle = "rgba(214,226,246,.45)"; g.textAlign = "center"; g.font = "300 12px Inter, system-ui"; g.fillText("Your scans will show here.", W / 2, H / 2); return; }
      var X = function (i) { return 34 + (W - 44) * (pts.length === 1 ? 0.5 : i / (pts.length - 1)); }, Y = function (v) { return H - 16 - (H - 28) * v / 100; };
      g.beginPath(); pts.forEach(function (p, i) { if (i) g.lineTo(X(i), Y(p.score)); else g.moveTo(X(i), Y(p.score)); }); g.strokeStyle = "#7cc4ff"; g.lineWidth = 1.5; g.stroke();
      pts.forEach(function (p, i) { g.fillStyle = tone(p.score); g.beginPath(); g.arc(X(i), Y(p.score), 3, 0, Math.PI * 2); g.fill(); });
    }
    function loadHistory() {
      call("scan.list", {}, function (r) {
        if (!r || !r.ok) return; drawTrend(r.data); hist.textContent = "";
        r.data.slice(0, 12).forEach(function (s) { hist.appendChild(ui("pick", [h("span", { cls: "sc-hs", text: String(s.score) }), h("span", { cls: "mono", text: s.at.slice(0, 16).replace("T", " ") }), h("span", { cls: "sc-hc", text: SEV.map(function (x) { return (s.counts[x] || 0) + x[0].toUpperCase(); }).join(" ") })], function () { open(s.id); }, { cls: "sc-hrow" })); });
        if (!r.data.length) hist.appendChild(h("p", { cls: "muted", text: "No scan yet on this machine." }));
      });
    }
    function open(id) { call("scan.get", { id: id }, function (r) { if (!r || !r.ok) return; steps.textContent = ""; r.data.report.checks.forEach(function (c) { setStep(stepRow(c), c); }); shown = 0; paintReport(r.data.report, r.data.verified); }); }
    function run() {
      if (running) return; running = true; target = null; startB.disabled = true; printB.hidden = true; steps.textContent = ""; findings.textContent = ""; sevbar.textContent = ""; unchecked.textContent = ""; sig.textContent = ""; verdict.textContent = "Scanning…"; verdict.style.color = ""; meta.textContent = "Each check reads this machine now.";
      call("scan.start", {}, function (r) {
        if (!r || !r.ok) { running = false; startB.disabled = false; verdict.textContent = (r && r.message) || "The scan did not start."; return; }
        var id = r.data.id, rows = r.data.checks.map(stepRow), i = 0;
        var next = function () {
          if (i >= r.data.checks.length) return call("scan.finish", { id: id }, function (f) { running = false; startB.disabled = false; if (f && f.ok) { shown = 0; paintReport(f.data, true); loadHistory(); } else verdict.textContent = (f && f.message) || "The scan did not finish."; });
          var c = r.data.checks[i], row = rows[i]; row.st.className = "sc-st run"; row.st.textContent = "checking"; row.li.className = "sc-step run";
          call("scan.step", { id: id, check: c.id }, function (s) { if (s && s.ok) setStep(row, s.data.result); else { row.st.className = "sc-st unknown"; row.st.textContent = "refused"; } i++; next(); });
        };
        next();
      });
    }
    loadHistory(); requestAnimationFrame(frame);
  }
  window.PurserScan = { mount: mount };
})();
