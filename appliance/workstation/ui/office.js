// Purser Office (OFFICE.md): documents, sheets and slides made on this machine, kept in the sealed home.
//   - Docs: Markdown on the left, the page on the right as you type (built element by element, nothing parsed as HTML).
//   - Sheets: a grid with a formula bar; formulas are calculated by Purser's own engine (office.compute), never run.
//   - Slides: the deck on the left, the slide in 16:9 with its notes; Present fills the screen, arrows step through.
//   - Export: a sheet as CSV (formulas defused) or a page; a doc or a deck as a page that loads and runs nothing, or Markdown.
//   - Open: a .docx, .xlsx or .pptx read into a new doc, sheet or slides by Purser's own bounded reader (office.import):
//     text only, nothing run or fetched; what was left out is said.
// Saving is explicit and also every few seconds after a change. Nothing here reaches the network.
/* global document, window, setTimeout, clearTimeout, setInterval, clearInterval, Blob, URL, FileReader */
"use strict";
(function () {
  var COLS = 12, ROWS = 40;
  var TEMPLATES = {
    Memo: "# Memo\n\n**To:** \n**From:** \n**Date:** \n\n## Decision needed\n\n\n## Background\n\n\n## Options\n\n1. \n2. \n\n## Recommendation\n\n",
    Report: "# Report\n\n> One line: what this report says.\n\n## Summary\n\n- \n\n## Findings\n\n| Finding | Evidence | Severity |\n|---|---|---|\n|  |  |  |\n\n## Next steps\n\n1. \n",
    Letter: "# \n\nDear ,\n\n\n\nKind regards,\n\n",
    "Meeting notes": "# Meeting notes\n\n**Date:** \n**People:** \n\n## Agenda\n\n1. \n\n## Decisions\n\n- \n\n## Actions\n\n| Who | What | By |\n|---|---|---|\n|  |  |  |\n",
    "Pilot report": "# Pilot report\n\nTest money only.\n\n## What ran\n\n- Invoices read: \n- Proposals checked: \n- Approvals signed: \n\n## What was refused, and why\n\n- \n\n## What the CFO said\n\n> \n",
  };
  var KIND = { doc: ["Document", "Docs", "#8ab4ff"], sheet: ["Sheet", "Sheets", "#5eead4"], slides: ["Slides", "Slides", "#f0b45a"] };

  /** k.only: "doc", "sheet" or "slides" for the Docs, Sheets and Slides apps; none for Office, which shows all three. */
  function mount(box, k) {
    var h = k.h, ui = k.ui, act = k.act, call = k.call, upload = k.upload, reduced = k.reduced, only = k.only || null, KINDS = only ? [only] : ["doc", "sheet", "slides"];
    var OPEN_EXT = { doc: ".docx", sheet: ".xlsx", slides: ".pptx" };
    var picker = h("input", { type: "file", hidden: true, accept: KINDS.map(function (kd) { return OPEN_EXT[kd]; }).join(","), on: { change: function () { openFile(picker.files && picker.files[0]); picker.value = ""; } } });
    var files = [], cur = null, dirty = false, saveTimer = 0;
    var listBox = h("div", { cls: "of-list" }), editor = h("div", { cls: "of-editor" }), state = h("span", { cls: "of-state", role: "status" });
    var titleIn = h("input", { cls: "of-title", "aria-label": "Title", on: { input: function () { if (cur) { cur.title = titleIn.value; touch(); } } } });
    var bar = h("div", { cls: "of-bar" }, titleIn, state, h("span", { cls: "of-spacer" }), h("span", { cls: "of-exports" }));
    var side = h("aside", { cls: "of-side" },
      h("div", { cls: "of-brand" }, h("b", { text: "Purser" }), h("span", { text: " " + (only ? KIND[only][1] : "Office") })),
      h("p", { cls: "of-sec", text: "Made here, kept in the sealed home. No macros, nothing fetched, nothing sent." }),
      h("div", { cls: "of-new" }, KINDS.map(function (kind) { return act("call.office.new", function () { newFile(kind); }, { label: "+ " + KIND[kind][0] }) || h("span"); })),
      upload ? (act("call.office.import", function () { picker.click(); }, { label: only ? "Open a " + OPEN_EXT[only] + " file" : "Open a Word, Excel or PowerPoint file" }) || h("span")) : h("span"), picker,
      only === "doc" ? h("div", { cls: "of-templates" }, h("h3", { text: "Start from" }), Object.keys(TEMPLATES).map(function (t) { return ui("pick", t, function () { newFile("doc", t); }); })) : null,
      listBox);
    box.classList.add("office-page");
    box.appendChild(h("div", { cls: "office" }, side, h("main", { cls: "of-main" }, bar, editor)));

    function newFile(kind, template) {
      call("office.new", { kind: kind, title: template || "Untitled " + KIND[kind][0].toLowerCase() }, function (r) {
        if (!r || !r.ok) return;
        if (template && TEMPLATES[template]) { var f = r.data; f.body = TEMPLATES[template]; call("office.save", { file: f }, function () { load(f.id); }); } else load(r.data.id);
      });
    }
    /** A .docx, .xlsx or .pptx from this machine, read by Purser's own reader into a new file (office.import). */
    function openFile(f) {
      if (!f || !upload) return;
      if (f.size > 25 * 1024 * 1024) { state.textContent = "That file is larger than 25 MB"; return; }
      var rd = new FileReader();
      rd.onload = function () {
        var bytes = new Uint8Array(rd.result), bin = "", step = 0x8000;
        for (var j = 0; j < bytes.length; j += step) bin += String.fromCharCode.apply(null, bytes.subarray(j, j + step));
        upload("office.import", { name: f.name, data: window.btoa(bin) }, function (r) { if (r && r.ok) { state.textContent = r.message || "Opened"; load(r.data.id); } else state.textContent = (r && r.message) || "Not opened"; });
      };
      rd.readAsArrayBuffer(f);
    }
    function refresh(select) { call("office.list", {}, function (r) { if (!r || !r.ok) return; files = r.data.filter(function (f) { return KINDS.indexOf(f.kind) >= 0; }); drawList(); if (select) open(select); else if (!cur && files[0]) open(files[0].id); }); }
    function load(id) { refresh(id); }
    function drawList() {
      listBox.textContent = "";
      KINDS.forEach(function (kind) {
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
    function refreshQuiet() { call("office.list", {}, function (r) { if (r && r.ok) { files = r.data.filter(function (f) { return KINDS.indexOf(f.kind) >= 0; }); drawList(); } }); }
    function exports() {
      var ex = bar.querySelector(".of-exports"); ex.textContent = "";
      var fmts = cur.kind === "sheet" ? [["xlsx", "Excel"], ["csv", "CSV"], ["html", "Page"]] : cur.kind === "doc" ? [["docx", "Word"], ["html", "Page"], ["md", "Markdown"]] : [["pptx", "PowerPoint"], ["html", "Page"], ["md", "Markdown"]];
      fmts.forEach(function (fm) { var b = act("call.office.export", function () { save(); call("office.export", { id: cur.id, format: fm[0] }, function (r) { if (r && r.ok) download(r.data); }); }, { label: "Export " + fm[1] }); if (b) ex.appendChild(b); });
      ex.appendChild(ui("pick", "Print / PDF", function () { save(); printNow(); }));
      var sv = act("call.office.save", function () { dirty = true; save(); }, { primary: true, label: "Save" }); if (sv) ex.appendChild(sv);
    }
    /** Print, or save as PDF from the print dialog: only the file itself, laid out for paper (desk.css, @media print). */
    function printNow() {
      var area = h("div", { cls: "print-area" });
      if (cur.kind === "doc") { var pg = h("article", { cls: "of-page" }); md(cur.body, pg); area.appendChild(pg); }
      else if (cur.kind === "slides") cur.slides.forEach(function (sl, j) { var d = h("div", { cls: "of-slide " + cur.theme }); paintSlideTo(d, sl, (j + 1) + " / " + cur.slides.length); area.appendChild(d); });
      else { var src = editor.querySelector(".of-grid"); if (src) { var t = h("table", { cls: "of-print-grid" }); src.querySelectorAll("tr").forEach(function (tr) { var row = h("tr"), used = false; tr.querySelectorAll("th, td").forEach(function (c, ci) { var inp = c.querySelector("input"), txt = inp ? inp.value : c.textContent; if (inp && txt) used = true; row.appendChild(h(ci === 0 || !inp ? "th" : "td", { text: txt })); }); if (used || !t.firstChild) t.appendChild(row); }); area.appendChild(h("h1", { text: cur.title })); area.appendChild(t); } }
      document.body.appendChild(area); document.body.classList.add("printing");
      var done = function () { document.body.classList.remove("printing"); area.remove(); window.removeEventListener("afterprint", done); };
      window.addEventListener("afterprint", done); window.print(); setTimeout(done, 60000);
    }
    function download(d) {
      // A Word, Excel or PowerPoint file comes as base64; it is saved as bytes, never opened here.
      var data = d.encoding === "base64" ? (function () { var b = window.atob(d.content), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; })() : d.content;
      var url = URL.createObjectURL(new Blob([data], { type: d.encoding === "base64" ? d.mime : d.mime + ";charset=utf-8" })), a = h("a", { href: url, download: d.filename }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 2000); }

    /** One slide in its layout: title, bullets, two columns (split at a line "||"), a quote, a big number. */
    function paintSlideTo(target, s, n) {
      target.textContent = ""; var lay = s.layout || "bullets"; target.setAttribute("data-layout", lay);
      if (lay === "title") { target.appendChild(h("h1", { cls: "of-hero", text: s.title })); var sub = h("div", { cls: "of-sub" }); md(s.body, sub); target.appendChild(sub); }
      else if (lay === "two") { target.appendChild(h("h1", { text: s.title })); var parts = s.body.split(/^\|\|\s*$/m), cols = h("div", { cls: "of-two" }); parts.slice(0, 2).forEach(function (p) { var c = h("div"); md(p, c); cols.appendChild(c); }); target.appendChild(cols); }
      else if (lay === "quote") { target.appendChild(h("blockquote", { cls: "of-bigq", text: "“" + s.body.replace(/^>\s?/gm, "").trim() + "”" })); target.appendChild(h("p", { cls: "of-cite", text: s.title })); }
      else if (lay === "number") { var lines = s.body.trim().split("\n"); target.appendChild(h("div", { cls: "of-bignum", text: lines[0] || "" })); target.appendChild(h("h1", { cls: "of-numcap", text: s.title })); var rest = h("div", { cls: "of-sub" }); md(lines.slice(1).join("\n"), rest); target.appendChild(rest); }
      else { target.appendChild(h("h1", { text: s.title })); var body = h("div", { cls: "of-sb" }); md(s.body, body); target.appendChild(body); }
      target.appendChild(h("span", { cls: "of-sn", text: n }));
    }
    // ---- Docs: Markdown and the page beside it ------------------------------------------------------------------------
    function docEditor() {
      var ta = h("textarea", { cls: "of-md", spellcheck: "true", "aria-label": "Document, in Markdown" }), page = h("article", { cls: "of-page" }), stats = h("div", { cls: "of-stats" }), outline = h("nav", { cls: "of-outline", "aria-label": "Outline" });
      ta.value = cur.body;
      var render = function () {
        page.textContent = ""; md(cur.body, page);
        var words = (cur.body.match(/\S+/g) || []).length; stats.textContent = words + " words · " + cur.body.length + " characters · " + Math.max(1, Math.round(words / 230)) + " min read";
        outline.textContent = ""; outline.appendChild(h("div", { cls: "of-pane-h", text: "Outline" }));
        cur.body.split("\n").forEach(function (l, n) { var m = /^(#{1,3})\s+(.*)$/.exec(l); if (m) outline.appendChild(ui("note", m[2], function () { goLine(n); }, { cls: "of-ol" + m[1].length })); });
      };
      function goLine(n) { var pos = cur.body.split("\n").slice(0, n).join("\n").length + (n ? 1 : 0); ta.focus(); ta.setSelectionRange(pos, pos); ta.scrollTop = Math.max(0, n * 21 - 60); }
      function changed() { cur.body = ta.value; touch(); render(); }
      /** Wrap the selection, or start the line(s) with a prefix: the toolbar's work, in Markdown. */
      function wrap(a, b) { var s0 = ta.selectionStart, s1 = ta.selectionEnd, t = ta.value.slice(s0, s1) || "text"; ta.setRangeText(a + t + b, s0, s1, "select"); ta.focus(); changed(); }
      function prefix(p) { var s0 = ta.value.lastIndexOf("\n", ta.selectionStart - 1) + 1, s1 = ta.selectionEnd, block = ta.value.slice(s0, s1); ta.setRangeText(block.split("\n").map(function (l, i) { return (typeof p === "function" ? p(i) : p) + l.replace(/^(#{1,4}\s|>\s|[-*]\s|\d+\.\s)/, ""); }).join("\n"), s0, s1, "end"); ta.focus(); changed(); }
      function insert(text) { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, "end"); ta.focus(); changed(); }
      var tools = h("div", { cls: "of-tools", role: "toolbar", "aria-label": "Formatting" },
        ui("pick", "H1", function () { prefix("# "); }), ui("pick", "H2", function () { prefix("## "); }), ui("pick", "H3", function () { prefix("### "); }),
        ui("pick", "B", function () { wrap("**", "**"); }, { title: "Bold (Ctrl+B)" }), ui("pick", "I", function () { wrap("*", "*"); }, { title: "Italic (Ctrl+I)" }), ui("pick", "</>", function () { wrap("`", "`"); }, { title: "Code" }),
        ui("pick", "• List", function () { prefix("- "); }), ui("pick", "1. List", function () { prefix(function (i) { return (i + 1) + ". "; }); }), ui("pick", "❝ Quote", function () { prefix("> "); }),
        ui("pick", "Table", function () { insert("\n| Column | Column |\n|---|---|\n|  |  |\n"); }), ui("pick", "Link", function () { wrap("[", "](address)"); }), ui("pick", "―", function () { insert("\n---\n"); }),
        ui("pick", "Find", function () { findBar.hidden = !findBar.hidden; if (!findBar.hidden) findIn.focus(); }));
      var findIn = h("input", { cls: "bp-select", placeholder: "Find", "aria-label": "Find" }), replIn = h("input", { cls: "bp-select", placeholder: "Replace with", "aria-label": "Replace with" }), found = h("span", { cls: "of-stats" });
      var findBar = h("div", { cls: "of-find", hidden: true }, findIn, replIn, found,
        ui("pick", "Next", function () { var q = findIn.value; if (!q) return; var i = ta.value.indexOf(q, ta.selectionEnd); if (i < 0) i = ta.value.indexOf(q); if (i >= 0) { ta.focus(); ta.setSelectionRange(i, i + q.length); } }),
        ui("pick", "Replace all", function () { var q = findIn.value; if (!q) return; var n = ta.value.split(q).length - 1; ta.value = ta.value.split(q).join(replIn.value); found.textContent = n + " replaced"; changed(); }));
      findIn.addEventListener("input", function () { var q = findIn.value; found.textContent = q ? (ta.value.split(q).length - 1) + " found" : ""; });
      ta.addEventListener("keydown", function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key === "b") { e.preventDefault(); wrap("**", "**"); }
        if ((e.ctrlKey || e.metaKey) && e.key === "i") { e.preventDefault(); wrap("*", "*"); }
        if ((e.ctrlKey || e.metaKey) && e.key === "f") { e.preventDefault(); findBar.hidden = false; findIn.focus(); }
        if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); dirty = true; save(); }
        // Enter in a list continues the list.
        if (e.key === "Enter" && !e.shiftKey) { var ls = ta.value.lastIndexOf("\n", ta.selectionStart - 1) + 1, line = ta.value.slice(ls, ta.selectionStart), m = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(line); if (m) { e.preventDefault(); if (!m[3]) { ta.setRangeText("", ls, ta.selectionStart, "end"); } else { var next = /\d/.test(m[2]) ? (parseInt(m[2], 10) + 1) + ". " : m[2] + " "; insert("\n" + m[1] + next); } changed(); } }
      });
      ta.addEventListener("input", changed);
      editor.appendChild(h("div", { cls: "of-docwrap" }, h("div", { cls: "of-docbar" }, tools, findBar), h("div", { cls: "of-doc3" }, outline, h("div", { cls: "of-pane" }, h("div", { cls: "of-pane-h", text: "Markdown" }), ta), h("div", { cls: "of-pane of-paper" }, h("div", { cls: "of-pane-h" }, h("span", { text: "Page" }), stats), page))));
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
            paste: function (e) { var t = (e.clipboardData || window.clipboardData).getData("text"); if (t.indexOf("\t") < 0 && t.indexOf("\n") < 0) return; e.preventDefault(); pasteGrid(name, t); },
            keydown: function (e) { if ((e.ctrlKey || e.metaKey) && (e.key === "d" || e.key === "D")) { e.preventDefault(); fillDown(name); return; } if (e.key === "Enter" || e.key === "Tab" || e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); var p = /([A-Z])(\d+)/.exec(name), col = p[1].charCodeAt(0) - 65, row = Number(p[2]) - 1; if (e.key === "Tab") col = Math.min(COLS - 1, col + (e.shiftKey ? -1 : 1)); else row = Math.max(0, Math.min(ROWS - 1, row + (e.key === "ArrowUp" || e.shiftKey ? -1 : 1))); inputs[String.fromCharCode(65 + col) + (row + 1)].focus(); } if (e.key === "Escape") { inp.value = cur.cells[name] || ""; inp.blur(); } },
          } });
          inputs[name] = inp; tr.appendChild(h("td", null, inp));
        })(String.fromCharCode(65 + c2) + (r + 1));
        table.appendChild(tr);
      }
      fx.addEventListener("keydown", function (e) { if (e.key === "Enter") { commit(sel, fx.value); paint(sel); inputs[sel].focus(); } });
      fx.addEventListener("input", function () { inputs[sel].value = fx.value; });
      function parts(name) { var p = /([A-Z])(\d+)/.exec(name); return [p[1].charCodeAt(0) - 65, Number(p[2]) - 1]; }
      function nm(c, r) { return String.fromCharCode(65 + c) + (r + 1); }
      /** Paste a block copied from another sheet (tabs between cells, new lines between rows): text only, never a format. */
      function pasteGrid(at, text) { var o = parts(at), rows = text.replace(/\r/g, "").replace(/\n$/, "").split("\n"); rows.forEach(function (row, ri) { row.split("\t").forEach(function (v, ci) { var c = o[0] + ci, r = o[1] + ri; if (c < COLS && r < ROWS) { if (v === "") delete cur.cells[nm(c, r)]; else cur.cells[nm(c, r)] = v.slice(0, 2000); } }); }); touch(); compute(); }
      /** Ctrl+D: the cell above, copied down; its relative references shift by one row. */
      function fillDown(name) { var p = parts(name); if (p[1] === 0) return; var up = cur.cells[nm(p[0], p[1] - 1)] || ""; var v = up.charAt(0) === "=" ? up.replace(/(\$?)([A-Z])(\$?)(\d+)/g, function (m0, a, col, b, row) { return a + col + b + (b ? row : String(Number(row) + 1)); }) : up; commit(name, v); inputs[name].value = v; }
      function lastRow(col) { var last = 0; Object.keys(cur.cells).forEach(function (k) { var p = parts(k); if (p[0] === col && cur.cells[k] !== "") last = Math.max(last, p[1]); }); return last; }
      /** Sort the rows under the header by the selected column; refused if a formula is in the way (it would point elsewhere). */
      function sortBy(dir) {
        var col = parts(sel)[0], end = 0; Object.keys(cur.cells).forEach(function (k) { end = Math.max(end, parts(k)[1]); });
        var rows = []; for (var r = 1; r <= end; r++) { var row = []; for (var c = 0; c < COLS; c++) row.push(cur.cells[nm(c, r)] || ""); rows.push(row); }
        if (rows.some(function (row) { return row.some(function (v) { return v.charAt(0) === "="; }); })) { info.textContent = "Not sorted: formulas in these rows would point elsewhere"; return; }
        rows = rows.filter(function (row) { return row.some(function (v) { return v !== ""; }); });
        rows.sort(function (a, b) { var x = a[col], y = b[col], nx = Number(x), ny = Number(y), d = x !== "" && y !== "" && !isNaN(nx) && !isNaN(ny) ? nx - ny : String(x).localeCompare(String(y)); return dir * d; });
        for (var r2 = 1; r2 <= end; r2++) for (var c2 = 0; c2 < COLS; c2++) delete cur.cells[nm(c2, r2)];
        rows.forEach(function (row, ri) { row.forEach(function (v, ci) { if (v !== "") cur.cells[nm(ci, ri + 1)] = v; }); });
        touch(); compute();
      }
      /** A bar chart of the selected column's numbers (row 2 down), labelled by column A. */
      function chart() {
        chartBox.hidden = false; chartBox.textContent = "";
        var col = parts(sel)[0], end = lastRow(col), labels = [], vals = [];
        for (var r = 1; r <= end; r++) { var v = Number(values[nm(col, r)]); if (!isNaN(v) && values[nm(col, r)] !== "") { vals.push(v); labels.push(values[nm(0, r)] || nm(col, r)); } }
        chartBox.appendChild(h("div", { cls: "of-pane-h" }, h("span", { text: "Chart · " + (values[nm(col, 0)] || String.fromCharCode(65 + col)) }), ui("close", "×", function () { chartBox.hidden = true; })));
        var cv = h("canvas", { cls: "of-chart", role: "img", "aria-label": "Bar chart of column " + String.fromCharCode(65 + col) }); chartBox.appendChild(cv);
        var W = 320, H = 220, dpr = window.devicePixelRatio || 1; cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + "px"; cv.style.height = H + "px";
        var g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (!vals.length) { g.fillStyle = "#8f95aa"; g.font = "12px system-ui"; g.fillText("No numbers in this column.", 12, 24); return; }
        var max = Math.max.apply(null, vals.map(Math.abs).concat([1])), bw = (W - 30) / vals.length;
        vals.forEach(function (v, i2) { var bh = Math.abs(v) / max * (H - 60), x = 20 + i2 * bw, gr = g.createLinearGradient(0, H - 40 - bh, 0, H - 40); gr.addColorStop(0, "#b39dfc"); gr.addColorStop(1, "#5eead4"); g.fillStyle = gr; g.fillRect(x + 4, H - 40 - bh, Math.max(4, bw - 8), bh); g.fillStyle = "#cdd2e2"; g.font = "10px system-ui"; g.textAlign = "center"; g.fillText(String(v), x + bw / 2, H - 44 - bh); g.fillStyle = "#8f95aa"; g.fillText(String(labels[i2]).slice(0, 10), x + bw / 2, H - 24); });
      }
      function select(name) { sel = name; nameBox.textContent = name; fx.value = cur.cells[name] || ""; Object.keys(inputs).forEach(function (n) { inputs[n].parentNode.classList.toggle("sel", n === name); }); }
      function commit(name, v) { if ((cur.cells[name] || "") === v) return; if (v === "") delete cur.cells[name]; else cur.cells[name] = v; touch(); compute(); }
      function paint(name) { var raw = cur.cells[name] || "", val = values[name] !== undefined ? values[name] : raw; var inp = inputs[name]; if (document.activeElement === inp) return; inp.value = val; inp.classList.toggle("num", val !== "" && !isNaN(Number(val))); inp.classList.toggle("err", /^#[A-Z/0!?]+$/.test(val)); inp.classList.toggle("formula", raw.charAt(0) === "="); }
      function compute() { call("office.compute", { cells: cur.cells }, function (rr) { if (!rr || !rr.ok) return; values = rr.data; Object.keys(inputs).forEach(paint); var n = Object.keys(cur.cells).length, f = Object.keys(cur.cells).filter(function (x) { return (cur.cells[x] || "").charAt(0) === "="; }).length; info.textContent = n + " cells · " + f + " formulas · calculated by Purser, never run"; }); }
      var chartBox = h("aside", { cls: "of-chartbox", hidden: true });
      var sheetTools = h("div", { cls: "of-tools", role: "toolbar", "aria-label": "Sheet" }, ui("pick", "Sort ↑", function () { sortBy(1); }), ui("pick", "Sort ↓", function () { sortBy(-1); }), ui("pick", "Fill down (Ctrl+D)", function () { fillDown(sel); }), ui("pick", "Chart", chart),
        h("span", { cls: "of-stats", text: "Functions: SUM AVERAGE MIN MAX MEDIAN STDEV COUNT COUNTIF SUMIF AVERAGEIF IF IFERROR ROUND MOD SQRT POWER TEXT LEFT RIGHT TRIM CONCAT …" }));
      editor.appendChild(h("div", { cls: "of-sheet" }, sheetTools, h("div", { cls: "of-fxbar" }, nameBox, h("span", { cls: "of-fxl", text: "fx" }), fx, info), h("div", { cls: "of-sheetbody" }, h("div", { cls: "of-gridwrap" }, table), chartBox)));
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
        rail.appendChild(h("div", { cls: "of-railbtns" }, ui("pick", "+ Slide", function () { cur.slides.splice(i + 1, 0, { title: "New slide", body: "- ", notes: "", layout: "bullets" }); i++; touch(); show(); }), ui("pick", "Remove", function () { if (cur.slides.length > 1) { cur.slides.splice(i, 1); i = Math.max(0, i - 1); touch(); show(); } }), ui("pick", "↑", function () { if (i > 0) { var t = cur.slides[i]; cur.slides[i] = cur.slides[i - 1]; cur.slides[i - 1] = t; i--; touch(); show(); } }), ui("pick", "↓", function () { if (i < cur.slides.length - 1) { var t = cur.slides[i]; cur.slides[i] = cur.slides[i + 1]; cur.slides[i + 1] = t; i++; touch(); show(); } })));
      }
      var paintSlide = paintSlideTo;
      var layout = h("select", { cls: "bp-select", "aria-label": "Layout of this slide", on: { change: function () { cur.slides[i].layout = layout.value; touch(); show(); } } });
      [["bullets", "Title and bullets"], ["title", "Title slide"], ["two", "Two columns (split at ||)"], ["quote", "Quote"], ["number", "Big number"]].forEach(function (l) { layout.appendChild(h("option", { value: l[0], text: l[1] })); });
      function show() { var s = cur.slides[i]; layout.value = s.layout || "bullets"; titleS.value = s.title; bodyS.value = s.body; notes.value = s.notes || ""; paintSlide(stage, s, (i + 1) + " / " + cur.slides.length); drawRail(); }
      titleS.addEventListener("input", function () { cur.slides[i].title = titleS.value; touch(); paintSlide(stage, cur.slides[i], (i + 1) + " / " + cur.slides.length); drawRail(); });
      bodyS.addEventListener("input", function () { cur.slides[i].body = bodyS.value; touch(); paintSlide(stage, cur.slides[i], (i + 1) + " / " + cur.slides.length); });
      notes.addEventListener("input", function () { cur.slides[i].notes = notes.value; touch(); });
      function present() {
        var j = i, full = h("div", { cls: "of-present " + cur.theme, tabindex: "0", role: "dialog", "aria-label": "Presenting " + cur.title }), slide = h("div", { cls: "of-pslide" }), hint = h("div", { cls: "of-phint", text: "← → to step · S speaker view · Esc to leave" });
        var started = Date.now(), speaker = h("aside", { cls: "of-speaker", hidden: true }), clock = h("b", { cls: "of-clock" }), nextT = h("div", { cls: "of-next" }), notesV = h("div", { cls: "of-snotes" });
        speaker.appendChild(clock); speaker.appendChild(nextT); speaker.appendChild(notesV);
        full.appendChild(slide); full.appendChild(speaker); full.appendChild(hint); document.body.appendChild(full);
        var tick = setInterval(function () { if (!document.body.contains(full)) { clearInterval(tick); return; } var sec = Math.floor((Date.now() - started) / 1000); clock.textContent = Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0"); }, 1000);
        var go = function () { slide.textContent = ""; paintSlide(slide, cur.slides[j], (j + 1) + " / " + cur.slides.length); notesV.textContent = cur.slides[j].notes || "No notes for this slide."; nextT.textContent = j + 1 < cur.slides.length ? "Next: " + cur.slides[j + 1].title : "Last slide"; if (!reduced) { slide.classList.remove("in"); void slide.offsetWidth; slide.classList.add("in"); } };
        var leave = function () { clearInterval(tick); full.remove(); if (document.fullscreenElement) document.exitFullscreen().catch(function () {}); };
        full.addEventListener("keydown", function (e) { if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") { j = Math.min(cur.slides.length - 1, j + 1); go(); } if (e.key === "ArrowLeft" || e.key === "PageUp") { j = Math.max(0, j - 1); go(); } if (e.key === "s" || e.key === "S") speaker.hidden = !speaker.hidden; if (e.key === "Escape") leave(); });
        full.addEventListener("click", function () { j = Math.min(cur.slides.length - 1, j + 1); go(); });
        window.addEventListener("hashchange", leave, { once: true });
        go(); full.focus(); if (full.requestFullscreen) full.requestFullscreen().catch(function () {});
      }
      editor.appendChild(h("div", { cls: "of-slides" }, rail, h("div", { cls: "of-scol" }, h("div", { cls: "of-stools" }, theme, layout, ui("pick", "▶ Present", present), h("span", { cls: "of-stats", text: "In Present: S for speaker notes and timer" })), stage, h("div", { cls: "of-sedit" }, titleS, bodyS, notes))));
      show();
    }

    refresh();
  }

  window.PurserOffice = { mount: mount };
})();
