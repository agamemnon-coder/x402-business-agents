// Post-quantum status: what on this machine is post-quantum now and what is not, each line from configuration read now
// (src/pqcStatus.ts). Green only when what was read proves it; classical lines say so, with the roadmap point that
// tracks them. The ring counts the lines that could be read.
/* global window */
"use strict";
(function () {
  var COLOUR = { pq: "#5ee3a0", partial: "#f5b14c", classical: "#ff6b70", bad: "#ff6b70", off: "#8494b8", unknown: "#8494b8" };
  var WORD = { pq: "post-quantum", partial: "partly", classical: "classical", bad: "problem", off: "off", unknown: "unknown" };
  function mount(box, k) {
    var h = k.h, call = k.call;
    var ring = h("canvas", { cls: "pq-ring", role: "img", "aria-label": "Post-quantum lines" }), sum = h("div", { cls: "pq-sum" }), list = h("div", { cls: "pq-list" });
    box.appendChild(h("div", { cls: "pq" }, h("section", { cls: "sc-card pq-hero" }, ring, sum), h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "EVERY LINE, FROM THIS MACHINE'S CONFIGURATION" }), list)));
    function drawRing(s) {
      var r = ring.getBoundingClientRect(), d = window.devicePixelRatio || 1, W = r.width || 160, H = r.height || 160; ring.width = Math.round(W * d); ring.height = Math.round(H * d);
      var g = ring.getContext && ring.getContext("2d"); if (!g) return; g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
      var cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 10, frac = s.of ? s.pq / s.of : 0;
      g.lineWidth = 10; g.lineCap = "round"; g.strokeStyle = "rgba(124,196,255,.12)"; g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = "#5ee3a0"; g.beginPath(); g.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); g.stroke();
      g.fillStyle = "#edf3ff"; g.textAlign = "center"; g.font = "200 34px Inter, system-ui"; g.fillText(s.pq + "/" + s.of, cx, cy + 10);
      g.font = "400 10.5px Inter, system-ui"; g.fillStyle = "rgba(214,226,246,.6)"; g.fillText("POST-QUANTUM", cx, cy + 30);
    }
    call("pqc.read", {}, function (r) {
      if (!r || !r.ok) return; var d = r.data;
      drawRing(d.summary);
      sum.textContent = "";
      sum.appendChild(h("b", { text: d.summary.pq + " of " + d.summary.of + " lines are post-quantum now" }));
      sum.appendChild(h("span", { text: d.summary.classical.length ? "Still classical: " + d.summary.classical.join(", ") + "." : "Nothing classical among the lines read." }));
      sum.appendChild(h("em", { text: (d.sample ? "Sample machine · " : "") + "read " + d.at.slice(0, 19).replace("T", " ") + " UTC" }));
      list.textContent = "";
      d.rows.forEach(function (x) {
        var dot = h("i", { cls: "pq-dot" }); dot.style.background = COLOUR[x.level] || "#8494b8";
        list.appendChild(h("div", { cls: "pq-row " + x.level }, dot,
          h("div", null, h("b", { text: x.label }), h("span", { text: x.detail }), x.evidence.length ? h("em", { cls: "mono", text: x.evidence.join(" · ") }) : null),
          h("div", { cls: "pq-state" }, h("s", { text: x.state }), h("small", { text: WORD[x.level] + (x.roadmap ? " · " + x.roadmap : "") }))));
      });
    });
  }
  window.PurserPqc = { mount: mount };
})();
