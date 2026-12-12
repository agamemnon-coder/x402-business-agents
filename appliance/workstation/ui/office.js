// Purser Office (OFFICE.md): documents, sheets and slides made on this machine, kept in the sealed home.
//   - Docs: Markdown on the left, the page on the right as you type (built element by element, nothing parsed as HTML).
//   - Sheets: a grid with a formula bar; formulas are calculated by Purser's own engine (office.compute), never run.
//   - Slides: the deck on the left, the slide in 16:9 with its notes; Present fills the screen, arrows step through.
//   - Export: a sheet as CSV (formulas defused) or a page; a doc or a deck as a page that loads and runs nothing, or Markdown.
// Saving is explicit and also every few seconds after a change. Nothing here reaches the network.
/* global document, window, setTimeout, clearTimeout, Blob, URL */
"use strict";
(function () {
  var COLS = 12, ROWS = 40;
  var KIND = { doc: ["Document", "Docs", "#8ab4ff"], sheet: ["Sheet", "Sheets", "#5eead4"], slides: ["Slides", "Slides", "#f0b45a"] };

  function mount(box, k) {
    var h = k.h, ui = k.ui, act = k.act, call = k.call, reduced = k.reduced;
    var files = [], cur = null, dirty = false, saveTimer = 0;
    var listBox = h("div", { cls: "of-list" }), editor = h("div", { cls: "of-editor" }), state = h("span", { cls: "of-state", role: "status" });
    var titleIn = h("input", { cls: "of-title", "aria-label": "Title", on: { input: function () { if (cur) { cur.title = titleIn.value; touch(); } } } });
    var bar = h("div", { cls: "of-bar" }, titleIn, state, h("span", { cls: "of-spacer" }), h("span", { cls: "of-exports" }));
    var side = h("aside", { cls: "of-side" },
      h("div", { cls: "of-brand" }, h("b", { text: "Purser" }), h("span", { text: " Office" })),
      h("p", { cls: "of-sec", text: "Made here, kept in the sealed home. No macros, nothing fetched, nothing sent." }),
      h("div", { cls: "of-new" }, ["doc", "sheet", "slides"].map(function (kind) { return act("call.office.new", function () { call("office.new", { kind: kind, title: "Untitled " + KIND[kind][0].toLowerCase() }, function (r) { if (r && r.ok) { load(r.data.id); } }); }, { label: "+ " + KIND[kind][0] }) || h("span"); })),
      listBox);
    box.classList.add("office-page");
    box.appendChild(h("div", { cls: "office" }, side, h("main", { cls: "of-main" }, bar, editor)));

    function refresh(select) { call("office.list", {}, function (r) { if (!r || !r.ok) return; files = r.data; drawList(); if (select) open(select); else if (!cur && files[0]) open(files[0].id); }); }
    function load(id) { refresh(id); }
    function drawList() {
      listBox.textContent = "";
      ["doc", "sheet", "slides"].forEach(function (kind) {
        var of = files.filter(function (f) { return f.kind === kind; }); if (!of.length) return;
        listBox.appendChild(h("h3", { text: KIND[kind][1] }));
        of.forEach(function (f) {
          listBox.appendChild(ui("note", [h("span", { cls: "of-dot", style: "background:" + KIND[kind][2] }), h("span", { cls: "of-name", text: f.title }), h("span", { cls: "of-when", text: f.updated.slice(5, 16).replace("T", " ") })], function () { open(f.id); }, { "aria-current": cur && cur.id === f.id ? "page" : null }));
        });
      });
    }
    function open(id) {
      if (dirty) save();
      call("office.open", { id: id }, function (r) {
        if (!r || !r.ok) return; cur = r.data; dirty = false; titleIn.value = cur.title; state.textContent = "Saved";
        drawList(); exports(); editor.textContent = "";
        if (cur.kind === "doc") docEditor(); else if (cur.kind === "sheet") sheetEditor(); else slidesEditor();
      });
    }
    function touch() { dirty = true; state.textContent = "Edited"; clearTimeout(saveTimer); saveTimer = setTimeout(save, 2500); }
    function save() {
      if (!cur || !dirty) return; clearTimeout(saveTimer);
      var f = cur; call("office.save", { file: f }, function (r) { if (r && r.ok) { dirty = false; cur.updated = r.data.updated; state.textContent = "Saved " + r.data.updated.slice(11, 16); refreshQuiet(); } else state.textContent = (r && r.message) || "Not saved"; });
    }
    function refreshQuiet() { call("office.list", {}, function (r) { if (r && r.ok) { files = r.data; drawList(); } }); }
    function exports() {
      var ex = bar.querySelector(".of-exports"); ex.textContent = "";
      var fmts = cur.kind === "sheet" ? [["csv", "CSV"], ["html", "Page"]] : [["html", "Page"], ["md", "Markdown"]];
      fmts.forEach(function (fm) { var b = act("call.office.export", function () { save(); call("office.export", { id: cur.id, format: fm[0] }, function (r) { if (r && r.ok) download(r.data); }); }, { label: "Export " + fm[1] }); if (b) ex.appendChild(b); });
      var sv = act("call.office.save", function () { dirty = true; save(); }, { primary: true, label: "Save" }); if (sv) ex.appendChild(sv);
    }
    function download(d) { var url = URL.createObjectURL(new Blob([d.content], { type: d.mime + ";charset=utf-8" })), a = h("a", { href: url, download: d.filename }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 2000); }

    // ---- Docs: Markdown and the page beside it ------------------------------------------------------------------------
    function docEditor() {
      var ta = h("textarea", { cls: "of-md", spellcheck: "true", "aria-label": "Document, in Markdown" }), page = h("article", { cls: "of-page" }), stats = h("div", { cls: "of-stats" });
      ta.value = cur.body;
      var render = function () { page.textContent = ""; md(cur.body, page); var words = (cur.body.match(/\S+/g) || []).length; stats.textContent = words + " words · " + Math.max(1, Math.round(words / 230)) + " min read"; };
      ta.addEventListener("input", function () { cur.body = ta.value; touch(); render(); });
      editor.appendChild(h("div", { cls: "of-doc" }, h("div", { cls: "of-pane" }, h("div", { cls: "of-pane-h", text: "Markdown" }), ta), h("div", { cls: "of-pane of-paper" }, h("div", { cls: "of-pane-h" }, h("span", { text: "Page" }), stats), page)));
      render();
    }
    /** The page from Markdown, element by element: headings, lists, quotes, code, tables, bold, italic, inline code. */
    function md(src, into) {
      var lines = src.replace(/\r\n?/g, "\n").split("\n"), i = 0;
      while (i < lines.length) {
        var l = lines[i];
        if (/^```/.test(l)) { var code = []; i++; while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]); i++; into.appendChild(h("pre", null, h("code", { text: code.join("\n") }))); continue; }
        var hm = /^(#{1,4})\s+(.*)$/.exec(l); if (hm) { into.appendChild(inline(h("h" + hm[1].length), hm[2])); i++; continue; }
        if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { into.appendChild(h("hr")); i++; continue; }
        if (/^>\s?/.test(l)) { var q = []; while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, "")); into.appendChild(inline(h("blockquote"), q.join(" "))); continue; }
        if (/^\s*[-*]\s+/.test(l) || /^\s*\d+[.)]\s+/.test(l)) { var ordered = /^\s*\d/.test(l), list = h(ordered ? "ol" : "ul"); while (i < lines.length && (ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*]\s+/).test(lines[i])) list.appendChild(inline(h("li"), lines[i++].replace(/^\s*([-*]|\d+[.)])\s+/, ""))); into.appendChild(list); continue; }
        if (/^\|.*\|\s*$/.test(l)) { var t = h("table"), first = true; while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) { var cells = lines[i++].trim().slice(1, -1).split("|").map(function (c) { return c.trim(); }); if (cells.every(function (c) { return /^:?-{2,}:?$/.test(c); })) continue; var tr = h("tr"); cells.forEach(function (c) { tr.appendChild(inline(h(first ? "th" : "td"), c)); }); t.appendChild(tr); first = false; } into.appendChild(t); continue; }
        if (!l.trim()) { i++; continue; }
        var para = []; while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|>|\s*[-*]\s|\s*\d+[.)]\s|\|)/.test(lines[i])) para.push(lines[i++]);
        into.appendChild(inline(h("p"), para.join(" ")));
      }
    }
    function inline(el, text) {
      var re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|!\[[^\]]*\]\([^)]*\)|\[[^\]]+\]\([^)\s]+\))/g, last = 0, m;
      while ((m = re.exec(text))) {
        if (m.index > last) el.appendChild(document.createTextNode(text.slice(last, m.index)));
        var s = m[0];
        if (s.startsWith("**")) el.appendChild(h("strong", { text: s.slice(2, -2) }));
        else if (s.startsWith("`")) el.appendChild(h("code", { text: s.slice(1, -1) }));
        else if (s.startsWith("![")) el.appendChild(h("span", { cls: "of-addr", text: "[image: " + s.slice(2, s.indexOf("]")) + "]" }));
        else if (s.startsWith("[")) { el.appendChild(document.createTextNode(s.slice(1, s.indexOf("]")) + " ")); el.appendChild(h("span", { cls: "of-addr", text: "(" + s.slice(s.indexOf("(") + 1, -1) + ")" })); }
        else el.appendChild(h("em", { text: s.slice(1, -1) }));
        last = m.index + s.length;
      }
      if (last < text.length) el.appendChild(document.createTextNode(text.slice(last)));
      return el;
    }

    // ---- Sheets: the grid, the formula bar, values from Purser's engine ---------------------------------------------
    function sheetEditor() {
      var sel = "A1", values = {}, inputs = {};
      var nameBox = h("span", { cls: "of-cellname", text: "A1" }), fx = h("input", { cls: "of-fx", "aria-label": "Formula or value of the selected cell", spellcheck: "false" });
      var info = h("span", { cls: "of-stats" });
      var table = h("table", { cls: "of-grid", role: "grid" }), head = h("tr", null, h("th", { cls: "of-corner" }));
      for (var c = 0; c < COLS; c++) head.appendChild(h("th", { scope: "col", text: String.fromCharCode(65 + c) }));
      table.appendChild(head);
      for (var r = 0; r < ROWS; r++) {
        var tr = h("tr", null, h("th", { scope: "row", text: String(r + 1) }));
        for (var c2 = 0; c2 < COLS; c2++) (function (name) {
          var inp = h("input", { cls: "of-cell", "aria-label": name, spellcheck: "false", on: {
            focus: function () { select(name); inp.value = cur.cells[name] || ""; inp.classList.add("editing"); },
            blur: function () { commit(name, inp.value); inp.classList.remove("editing"); paint(name); },
            keydown: function (e) { if (e.key === "Enter" || e.key === "Tab" || e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); var p = /([A-Z])(\d+)/.exec(name), col = p[1].charCodeAt(0) - 65, row = Number(p[2]) - 1; if (e.key === "Tab") col = Math.min(COLS - 1, col + (e.shiftKey ? -1 : 1)); else row = Math.max(0, Math.min(ROWS - 1, row + (e.key === "ArrowUp" || e.shiftKey ? -1 : 1))); inputs[String.fromCharCode(65 + col) + (row + 1)].focus(); } if (e.key === "Escape") { inp.value = cur.cells[name] || ""; inp.blur(); } },
          } });
          inputs[name] = inp; tr.appendChild(h("td", null, inp));
        })(String.fromCharCode(65 + c2) + (r + 1));
        table.appendChild(tr);
      }
      fx.addEventListener("keydown", function (e) { if (e.key === "Enter") { commit(sel, fx.value); paint(sel); inputs[sel].focus(); } });
      fx.addEventListener("input", function () { inputs[sel].value = fx.value; });
      function select(name) { sel = name; nameBox.textContent = name; fx.value = cur.cells[name] || ""; Object.keys(inputs).forEach(function (n) { inputs[n].parentNode.classList.toggle("sel", n === name); }); }
      function commit(name, v) { if ((cur.cells[name] || "") === v) return; if (v === "") delete cur.cells[name]; else cur.cells[name] = v; touch(); compute(); }
      function paint(name) { var raw = cur.cells[name] || "", val = values[name] !== undefined ? values[name] : raw; var inp = inputs[name]; if (document.activeElement === inp) return; inp.value = val; inp.classList.toggle("num", val !== "" && !isNaN(Number(val))); inp.classList.toggle("err", /^#[A-Z/0!?]+$/.test(val)); inp.classList.toggle("formula", raw.charAt(0) === "="); }
      function compute() { call("office.compute", { cells: cur.cells }, function (rr) { if (!rr || !rr.ok) return; values = rr.data; Object.keys(inputs).forEach(paint); var n = Object.keys(cur.cells).length, f = Object.keys(cur.cells).filter(function (x) { return (cur.cells[x] || "").charAt(0) === "="; }).length; info.textContent = n + " cells · " + f + " formulas · calculated by Purser, never run"; }); }
      editor.appendChild(h("div", { cls: "of-sheet" }, h("div", { cls: "of-fxbar" }, nameBox, h("span", { cls: "of-fxl", text: "fx" }), fx, info), h("div", { cls: "of-gridwrap" }, table)));
      compute(); select("A1");
    }

    // ---- Slides: the deck, the slide, the notes, Present -----------------------------------------------------------
    function slidesEditor() {
      var i = 0, rail = h("div", { cls: "of-rail" }), stage = h("div", { cls: "of-slide " + cur.theme }), titleS = h("input", { cls: "of-stitle", "aria-label": "Slide title" }), bodyS = h("textarea", { cls: "of-sbody", "aria-label": "Slide text, in Markdown" }), notes = h("textarea", { cls: "of-notes", placeholder: "Speaker notes", "aria-label": "Speaker notes" });
      var theme = h("select", { cls: "bp-select", "aria-label": "Theme", on: { change: function () { cur.theme = theme.value; stage.className = "of-slide " + cur.theme; touch(); drawRail(); } } });
      ["purser", "night", "paper"].forEach(function (t) { var o = h("option", { value: t, text: t }); if (t === cur.theme) o.selected = true; theme.appendChild(o); });
      function drawRail() {
        rail.textContent = "";
        cur.slides.forEach(function (s, j) { var th = h("button", { type: "button", cls: "of-thumb " + cur.theme + (j === i ? " on" : ""), "aria-label": "Slide " + (j + 1) + ": " + s.title, on: { click: function () { i = j; show(); } } }, h("span", { cls: "of-tn", text: String(j + 1) }), h("b", { text: s.title || "Untitled" })); rail.appendChild(th); });
        rail.appendChild(h("div", { cls: "of-railbtns" }, ui("pick", "+ Slide", function () { cur.slides.splice(i + 1, 0, { title: "New slide", body: "- ", notes: "" }); i++; touch(); show(); }), ui("pick", "Remove", function () { if (cur.slides.length > 1) { cur.slides.splice(i, 1); i = Math.max(0, i - 1); touch(); show(); } }), ui("pick", "↑", function () { if (i > 0) { var t = cur.slides[i]; cur.slides[i] = cur.slides[i - 1]; cur.slides[i - 1] = t; i--; touch(); show(); } }), ui("pick", "↓", function () { if (i < cur.slides.length - 1) { var t = cur.slides[i]; cur.slides[i] = cur.slides[i + 1]; cur.slides[i + 1] = t; i++; touch(); show(); } })));
      }
      function paintSlide(target, s, n) { target.textContent = ""; target.appendChild(h("h1", { text: s.title })); var body = h("div", { cls: "of-sb" }); md(s.body, body); target.appendChild(body); target.appendChild(h("span", { cls: "of-sn", text: n })); }
      function show() { var s = cur.slides[i]; titleS.value = s.title; bodyS.value = s.body; notes.value = s.notes || ""; paintSlide(stage, s, (i + 1) + " / " + cur.slides.length); drawRail(); }
      titleS.addEventListener("input", function () { cur.slides[i].title = titleS.value; touch(); paintSlide(stage, cur.slides[i], (i + 1) + " / " + cur.slides.length); drawRail(); });
      bodyS.addEventListener("input", function () { cur.slides[i].body = bodyS.value; touch(); paintSlide(stage, cur.slides[i], (i + 1) + " / " + cur.slides.length); });
      notes.addEventListener("input", function () { cur.slides[i].notes = notes.value; touch(); });
      function present() {
        var j = i, full = h("div", { cls: "of-present " + cur.theme, tabindex: "0", role: "dialog", "aria-label": "Presenting " + cur.title }), slide = h("div", { cls: "of-pslide" }), hint = h("div", { cls: "of-phint", text: "← → to step · Esc to leave" });
        full.appendChild(slide); full.appendChild(hint); document.body.appendChild(full);
        var go = function () { slide.textContent = ""; paintSlide(slide, cur.slides[j], (j + 1) + " / " + cur.slides.length); if (!reduced) { slide.classList.remove("in"); void slide.offsetWidth; slide.classList.add("in"); } };
        var leave = function () { full.remove(); if (document.fullscreenElement) document.exitFullscreen().catch(function () {}); };
        full.addEventListener("keydown", function (e) { if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") { j = Math.min(cur.slides.length - 1, j + 1); go(); } if (e.key === "ArrowLeft" || e.key === "PageUp") { j = Math.max(0, j - 1); go(); } if (e.key === "Escape") leave(); });
        full.addEventListener("click", function () { j = Math.min(cur.slides.length - 1, j + 1); go(); });
        window.addEventListener("hashchange", leave, { once: true });
        go(); full.focus(); if (full.requestFullscreen) full.requestFullscreen().catch(function () {});
      }
      editor.appendChild(h("div", { cls: "of-slides" }, rail, h("div", { cls: "of-scol" }, h("div", { cls: "of-stools" }, theme, ui("pick", "▶ Present", present)), stage, h("div", { cls: "of-sedit" }, titleS, bodyS, notes))));
      show();
    }

    refresh();
  }

  window.PurserOffice = { mount: mount };
})();
