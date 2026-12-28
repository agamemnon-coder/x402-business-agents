// Purser Pilot (PILOT.md): where the pilot stands, from the repository's committed records (pilot.status). A ring of the
// seven acceptance tests, each a card with what it proves and the tests that hold it; the eleven onboarding steps as a
// track; the rollback. A missing or week-old record is shown as such, never as a pass. SVG built element by element.
/* global document, window */
"use strict";
(function () {
  var NS = "http://www.w3.org/2000/svg";
  function s(tag, a) { var el = document.createElementNS(NS, tag); for (var k in a || {}) { if (k === "text") el.textContent = a[k]; else if (k === "style") el.style.cssText = a[k]; else el.setAttribute(k, String(a[k])); } return el; }
  function wedge(cx, cy, r0, r1, a0, a1) { var p = function (r, a) { return (cx + r * Math.cos(a)).toFixed(2) + " " + (cy + r * Math.sin(a)).toFixed(2); }, lg = a1 - a0 > Math.PI ? 1 : 0; return "M" + p(r1, a0) + " A" + r1 + " " + r1 + " 0 " + lg + " 1 " + p(r1, a1) + " L" + p(r0, a1) + " A" + r0 + " " + r0 + " 0 " + lg + " 0 " + p(r0, a0) + "Z"; }

  /** The ring: one segment per acceptance test, green when it passes, red when not; the count in the middle. */
  function ring(a) {
    var g = s("svg", { viewBox: "0 0 220 220", class: "pl-ring", role: "img", "aria-label": a.passed + " of " + a.total + " acceptance tests pass" }), n = Math.max(1, a.rows.length), span = Math.PI * 2 / n;
    g.appendChild(s("circle", { cx: 110, cy: 110, r: 96, fill: "none", stroke: "rgba(157,184,255,.12)", "stroke-dasharray": "2 5" }));
    a.rows.forEach(function (r, i) {
      var a0 = -Math.PI / 2 + i * span + 0.04, a1 = a0 + span - 0.08, ok = r.verdict === "PASS";
      g.appendChild(s("path", { d: wedge(110, 110, 70, 88, a0, a1), fill: ok ? (a.stale ? "#f5b544" : "#34d399") : "#f87171", class: "pl-seg", style: "animation-delay:" + (i * 90) + "ms" }));
      var m = a0 + (a1 - a0) / 2;
      g.appendChild(s("text", { x: 110 + 104 * Math.cos(m), y: 110 + 104 * Math.sin(m) + 3, "text-anchor": "middle", class: "pl-tick", text: r.id }));
    });
    g.appendChild(s("text", { x: 110, y: 112, "text-anchor": "middle", class: "pl-big", text: a.passed + "/" + a.total }));
    g.appendChild(s("text", { x: 110, y: 134, "text-anchor": "middle", class: "pl-verdict " + (a.verdict === "PASS" && !a.stale ? "ok" : a.verdict === "PASS" ? "warn" : "bad"), text: a.verdict === "PASS" && a.stale ? "PASS · STALE" : a.verdict }));
    return g;
  }

  function mount(box, k) {
    var h = k.h, ui = k.ui;
    var root = h("div", { cls: "pl" }); box.appendChild(root);
    root.appendChild(h("p", { cls: "faint", text: "Reading the pilot's records…" }));
    k.call("pilot.status", {}, function (r) {
      root.textContent = "";
      if (!r || !r.ok) { root.appendChild(h("p", { cls: "bad-t", text: (r && r.message) || "The pilot did not answer." })); return; }
      var p = r.data, a = p.acceptance;
      var meta = h("div", { cls: "pl-meta" },
        [["Verdict", a.verdict], ["Commit", a.commit ? a.commit.slice(0, 10) : "—"], ["Ran", a.ran_at ? a.ran_at.slice(0, 16).replace("T", " ") + " UTC" : "—"], ["Age", a.age_days === null ? "—" : a.age_days + " d"], ["Tests", a.tests]].map(function (x) { return h("div", null, h("span", { text: x[0] }), h("b", { text: String(x[1]) })); }));
      root.appendChild(h("section", { cls: "card pl-hero" }, ring(a), h("div", { cls: "pl-hero-t" }, h("span", { cls: "pl-kicker", text: "PILOT · ACCEPTANCE" }), h("h2", { text: a.verdict === "NO RECORD" ? "No acceptance record" : a.verdict === "PASS" ? (a.stale ? "Passed, but older than a week" : "Every acceptance test holds") : "An acceptance test does not hold" }), h("p", { cls: "muted", text: p.sentence }), meta,
        h("div", { cls: "row", style: "gap:8px;margin-top:12px" }, ui("pick", "Print / PDF: pilot report", function () { window.PurserPrint.printReport(k, "pilot"); }), a.note ? h("span", { cls: "faint", style: "font-size:12px", text: a.note }) : null))));
      // The seven tests.
      var grid = h("div", { cls: "pl-grid" });
      a.rows.forEach(function (row, i) {
        var max = Math.max.apply(null, a.rows.map(function (x) { return x.tests; }).concat([1]));
        grid.appendChild(h("div", { cls: "card low pl-test " + (row.verdict === "PASS" ? "pass" : "fail"), style: "animation-delay:" + (i * 50) + "ms" },
          h("div", { cls: "row between" }, h("span", { cls: "pl-id", text: row.id }), h("span", { cls: "dot " + (row.verdict === "PASS" ? (a.stale ? "warn" : "ok") : "bad") })),
          h("b", { cls: "pl-title", text: row.test }), h("p", { cls: "faint pl-when", text: "Passes when: " + row.passes_when }),
          h("div", { cls: "pl-bar" }, h("i", { style: "width:" + Math.round(100 * row.tests / max) + "%" })),
          h("div", { cls: "row between pl-foot" }, h("span", { text: row.tests + " tests" + (row.failed ? " · " + row.failed + " failed" : "") }), h("span", { cls: "mono", text: row.held_by.map(function (f) { return f.replace(/^test\//, ""); }).join(" · ") }))));
      });
      root.appendChild(h("h2", { cls: "pl-h", text: "Acceptance tests" })); root.appendChild(grid);
      // Onboarding track.
      var track = h("ol", { cls: "pl-track" });
      var pr = p.progress || { read: false, why: "not read", done: 0, steps: p.onboarding.map(function (x) { return Object.assign({ state: "unknown", missing: [], last_at: null }, x); }) };
      var LBL = { done: "done", open: "open", outside: "by hand", unknown: "not known" };
      pr.steps.forEach(function (st, i) { track.appendChild(h("li", { cls: "pl-st " + st.state, style: "animation-delay:" + (i * 40) + "ms" }, h("span", { cls: "pl-n", text: String(st.n) }), h("b", { text: st.step }), h("span", { cls: "pl-who" }, st.who.map(function (w) { return h("em", { text: w }); })), h("span", { cls: "pl-state", text: LBL[st.state] + (st.last_at ? " · " + st.last_at.slice(0, 10) : "") }), h("span", { cls: "faint pl-miss", text: st.state === "open" && st.missing.length ? "lacks: " + st.missing.join(", ") : st.done_when }))); });
      var recs = pr.steps.filter(function (x) { return x.from !== "by hand"; }).length, bar = h("s"); bar.style.width = (recs ? 100 * pr.done / recs : 0) + "%";
      root.appendChild(h("h2", { cls: "pl-h", text: "Onboarding" }));
      root.appendChild(h("div", { cls: "pl-prog" }, h("div", { cls: "pl-prog-n" }, h("b", { text: pr.read ? pr.done + " of " + recs : "—" }), h("span", { text: pr.read ? "steps done, from Purser Cloud's records" + (p.sample ? " (sample)" : "") : "not read: " + pr.why })), h("i", null, bar)));
      root.appendChild(track);
      root.appendChild(h("h2", { cls: "pl-h", text: "Rollback" })); root.appendChild(h("ol", { cls: "pl-roll" }, p.rollback.map(function (x) { return h("li", { text: x }); })));
    });
  }

  window.PurserPilot = { mount: mount };
})();
