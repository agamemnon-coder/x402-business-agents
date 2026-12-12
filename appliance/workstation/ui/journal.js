// Purser Journal (IDEAS.md): the system log as journalctl gives it to you. Priority chips (emergency to debug), a unit,
// words; a bar per priority; newest first, each line coloured by its priority; live every 3 s when "Live" is on.
/* global window, setInterval, clearInterval */
"use strict";
(function () {
  var NAMES = ["emerg", "alert", "crit", "err", "warn", "notice", "info", "debug"];
  function mount(box, k) {
    var h = k.h, ui = k.ui, q = { priority: 6 }, live = true, seen = false;
    var chips = h("div", { cls: "jr-chips" }), unit = h("input", { cls: "jr-in", placeholder: "Unit (purser-guard.service)", "aria-label": "Unit" }), grep = h("input", { cls: "jr-in", placeholder: "Words", "aria-label": "Words" });
    var bars = h("div", { cls: "jr-bars" }), list = h("div", { cls: "jr-list" }), note = h("p", { cls: "faint" }), liveB = h("input", { type: "checkbox" }); liveB.checked = true; liveB.addEventListener("change", function () { live = liveB.checked; });
    var drawChips = function () { chips.textContent = ""; NAMES.forEach(function (n, i) { chips.appendChild(ui("pick", n, function () { q.priority = i; drawChips(); load(); }, { cls: "jr-chip p" + i + (i <= q.priority ? " on" : "") })); }); };
    [unit, grep].forEach(function (x) { x.addEventListener("keydown", function (e) { if (e.key === "Enter") load(); }); });
    box.appendChild(h("div", { cls: "jr" }, h("div", { cls: "jr-bar" }, chips, unit, grep, ui("pick", "Read", function () { load(); }), h("label", { cls: "jr-live" }, liveB, "Live")), note, bars, list));
    function load() {
      var body = { priority: q.priority, lines: 300 }; if (unit.value.trim()) body.unit = unit.value.trim(); if (grep.value.trim()) body.grep = grep.value.trim();
      k.call("journal.read", body, function (r) {
        if (!r || !r.ok) { note.textContent = (r && r.message) || "The journal did not answer."; return; }
        var d = r.data, max = Math.max.apply(null, d.counts.concat([1]));
        note.textContent = (d.sample ? "Sample journal. " : "") + (d.note || "") + d.lines.length + " lines, newest first.";
        bars.textContent = ""; d.counts.forEach(function (n, i) { bars.appendChild(h("div", { cls: "jr-b p" + i }, h("i", null, h("s", { style: "height:" + Math.round(100 * n / max) + "%" })), h("span", { text: NAMES[i] }), h("b", { text: String(n) }))); });
        list.textContent = ""; d.lines.forEach(function (l) { list.appendChild(h("div", { cls: "jr-l p" + l.priority }, h("span", { cls: "jr-t", text: l.at.slice(11, 19) }), h("span", { cls: "jr-p", text: NAMES[l.priority] }), h("span", { cls: "jr-u", text: l.unit }), h("span", { cls: "jr-m", text: l.message }))); });
      });
    }
    drawChips(); load();
    var timer = setInterval(function () { if (box.isConnected) seen = true; else if (seen) return clearInterval(timer); if (live) load(); }, 3000);
  }
  window.PurserJournal = { mount: mount };
})();
