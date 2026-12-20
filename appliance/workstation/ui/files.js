// Purser Files (FILES.md): an explorer for your own files, and the sealed vault beside it.
//   - The tree: the home folders, Purser's folders, the drives (from /proc/mounts and lsblk), the trash, the vault.
//   - A folder: breadcrumbs, back and up, list or grid, columns sorted by name, size, modified or type (folders first),
//     search in the folder (here) or under it (purser-desk, capped), select one, several (Ctrl) or a run (Shift).
//   - The pane: a preview (text as text; PNG, JPEG, GIF or WebP decoded into a canvas, never a URL; a PDF's metadata;
//     bytes as hex), the details (permissions, owner, times), the SHA-256 on demand; rename, a new folder, the trash.
//   - Ctrl+L types a path (~/ is your home); it goes to explorer.list like any other, so the same confinement refuses
//     what is outside. Nothing is handed to another app: "Copy path" (Ctrl+Shift+C) is how a file leaves for one.
//   - Every name is set with textContent (h's text): a file name is data, never markup.
// Every answer is purser-desk's (explorer.*): confined to your home and your drives, keys never opened, a link that
// leads out never followed. What could not be read says so; nothing is guessed.
/* global document, window, setTimeout, clearTimeout, Blob, URL, FileReader, createImageBitmap */
"use strict";
(function () {
  function size(n) { return n == null ? "—" : n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : n < 1073741824 ? (n / 1048576).toFixed(1) + " MB" : (n / 1073741824).toFixed(1) + " GB"; }
  function when(iso) { if (!iso) return "—"; var d = new Date(iso); if (isNaN(d.getTime())) return iso; var p = function (x) { return String(x).padStart(2, "0"); }; return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes()); }
  function glyphOf(e) { if (e.sealed) return "sealed"; if (e.kind === "dir" || e.target === "dir") return "dir"; if (e.kind === "link" && e.escapes) return "link"; return /image/i.test(e.type) ? "img" : /PDF/.test(e.type) ? "pdf" : /Text|Markdown|CSV|JSON|YAML|TOML|Log|Checksum|Script|TypeScript|JavaScript|Python/.test(e.type) ? "txt" : "file"; }
  function vaultKind(e) { var x = (e.name.split(".").pop() || "").toLowerCase(); return { pdf: "PDF", md: "Markdown", txt: "Text", csv: "CSV", json: "JSON", png: "Image", jpg: "Image", jpeg: "Image", docx: "Word", xlsx: "Excel", pptx: "PowerPoint", zip: "Archive" }[x] || (e.type.split("/")[0] || "File"); }

  function mount(box, k) {
    var h = k.h, ui = k.ui, act = k.act, call = k.call, upload = k.upload, toast = k.toast || function () {};
    var roots = null, cur = null, sel = [], anchor = -1, sort = { key: "name", dir: 1 }, view = "list", hidden = false, q = "", deep = false, results = null, back = [], fwd = [], mode = "dir", searchT = 0, previewFor = null;
    try { var saved = JSON.parse(window.localStorage.getItem("purser.files.view") || "{}"); if (saved.view === "grid") view = "grid"; if (saved.hidden === true) hidden = true; } catch (e) { void e; }
    function remember() { try { window.localStorage.setItem("purser.files.view", JSON.stringify({ view: view, hidden: hidden })); } catch (e) { void e; } }

    var tree = h("nav", { cls: "fx-tree", "aria-label": "Places" });
    var crumbs = h("nav", { cls: "fx-crumbs", "aria-label": "Path" });
    var search = h("input", { cls: "fx-search", type: "search", placeholder: "Search this folder", "aria-label": "Search", on: { input: function () { q = search.value.trim(); clearTimeout(searchT); searchT = setTimeout(runSearch, deep ? 280 : 60); } } });
    var deepBox = h("input", { type: "checkbox", "aria-label": "Search everything under this folder", on: { change: function () { deep = deepBox.checked; search.placeholder = deep ? "Search under this folder" : "Search this folder"; runSearch(); } } });
    var hidBox = h("input", { type: "checkbox", "aria-label": "Show hidden files", on: { change: function () { hidden = hidBox.checked; remember(); if (cur) go(cur.path, false); } } }); hidBox.checked = hidden;
    var viewSeg = h("div", { cls: "fx-seg", role: "tablist", "aria-label": "View" });
    var bBack = ui("pick", "←", function () { if (back.length) { fwd.push(cur.path); go(back.pop(), false); } }, { cls: "fx-ib", title: "Back (Alt+Left)", "aria-label": "Back" });
    var bFwd = ui("pick", "→", function () { if (fwd.length) { back.push(cur.path); go(fwd.pop(), false); } }, { cls: "fx-ib", title: "Forward (Alt+Right)", "aria-label": "Forward" });
    var bUp = ui("pick", "↑", function () { up(); }, { cls: "fx-ib", title: "Up (Backspace)", "aria-label": "Up one folder" });
    var bNew = act("call.explorer.mkdir", function () { if (!cur) return; call("explorer.mkdir", { path: cur.path }, function (r) { if (r && r.ok) go(cur.path, false, r.data.path, true); }); }, { label: "New folder" });
    var bTrash = act("call.explorer.trash", function () { trashSel(); }, { label: "Move to trash" });
    var bRestore = act("call.explorer.restore", function () { restoreSel(); }, { label: "Restore" });
    var status = h("div", { cls: "fx-status", role: "status" });
    // Ctrl+L: the path as text, typed; the crumbs come back on Escape, on a blur or once the folder opens.
    var loc = h("input", { cls: "fx-loc", type: "text", hidden: true, spellcheck: "false", autocomplete: "off", "aria-label": "Location (Ctrl+L)", placeholder: "/home/you/Documents or ~/Documents" });
    function locOpen() { if (!cur) return; loc.value = cur.path; crumbs.hidden = true; loc.hidden = false; loc.focus(); loc.select(); }
    function locClose() { loc.hidden = true; crumbs.hidden = false; }
    function locPath(v) { v = v.trim(); if (roots && (v === "~" || v.indexOf("~/") === 0)) v = roots.home + v.slice(1); return v.length > 1 ? v.replace(/\/+$/, "") : v; }
    loc.addEventListener("keydown", function (ev) {
      ev.stopPropagation();
      if (ev.key === "Escape") { ev.preventDefault(); locClose(); list.focus(); }
      else if (ev.key === "Enter") { ev.preventDefault(); var p = locPath(loc.value); if (!p) return; go(p, true, null, false, function (ok) { if (ok) { locClose(); list.focus(); } else { loc.focus(); loc.select(); } }); }
    });
    loc.addEventListener("blur", function () { setTimeout(function () { if (document.activeElement !== loc) locClose(); }, 120); });
    function copyPath(path) {
      var nav = window.navigator;
      if (nav && nav.clipboard && nav.clipboard.writeText) nav.clipboard.writeText(path).then(function () { toast("Path copied: " + path, "ok"); }, function () { toast("Not copied: select the path in the details and press Ctrl+C", "bad"); });
      else toast("This window has no clipboard: select the path in the details and press Ctrl+C", "");
    }
    var list = h("div", { cls: "fx-list", role: "grid", tabindex: "0", "aria-label": "Files", "aria-multiselectable": "true" });
    var pane = h("aside", { cls: "fx-pane", "aria-label": "Preview and details" });
    var mainEl = h("section", { cls: "fx-main" },
      h("div", { cls: "fx-bar" }, bBack, bFwd, bUp, crumbs, loc, h("span", { cls: "fx-sp" }), h("div", { cls: "fx-searchwrap" }, search, h("label", { cls: "fx-chk" }, deepBox, h("span", { text: "Subfolders" })))),
      h("div", { cls: "fx-bar fx-bar2" }, viewSeg, h("label", { cls: "fx-chk" }, hidBox, h("span", { text: "Hidden" })), h("span", { cls: "fx-sp" }), status, bNew || null, bRestore || null, bTrash || null),
      list);
    var vaultEl = h("section", { cls: "fx-main", hidden: true });
    box.classList.add("files-page");
    box.appendChild(h("div", { cls: "fx" }, tree, mainEl, vaultEl, pane));

    function drawSeg() { viewSeg.textContent = ""; [["list", "List"], ["grid", "Grid"]].forEach(function (v) { viewSeg.appendChild(ui("tab", v[1], function () { view = v[0]; remember(); drawSeg(); draw(); }, { role: "tab", "aria-selected": view === v[0] ? "true" : "false" })); }); }
    drawSeg();

    // ---- the tree ----------------------------------------------------------------------------------------------------
    function drawTree() {
      tree.textContent = "";
      var item = function (glyph, label, meta, path, extra) { var on = mode === "dir" && cur && path && cur.path === path; return ui("note", [h("span", { cls: "fx-ic " + glyph }), h("span", { cls: "fx-tl", text: label }), meta ? h("span", { cls: "fx-tm", text: meta }) : null], function () { if (path) { mode = "dir"; go(path); } }, Object.assign({ cls: "fx-ti" + (on ? " on" : ""), "aria-current": on ? "page" : null, title: path || "" }, extra || {})); };
      var sec = function (t) { tree.appendChild(h("div", { cls: "fx-th", text: t })); };
      if (!roots) { tree.appendChild(h("p", { cls: "fx-faint", text: "Reading your places…" })); return; }
      sec("Places"); roots.places.forEach(function (p) { tree.appendChild(item("dir", p.label, "", p.path)); });
      if (roots.purser.length) { sec("Purser"); roots.purser.forEach(function (p) { tree.appendChild(item("dir", p.label, "", p.path)); }); }
      tree.appendChild(ui("note", [h("span", { cls: "fx-ic sealed" }), h("span", { cls: "fx-tl", text: "Sealed vault" }), h("span", { cls: "fx-tm", text: "PQ" })], function () { mode = "vault"; showVault(); }, { cls: "fx-ti" + (mode === "vault" ? " on" : ""), title: "Each file sealed on its own with the post-quantum envelope" }));
      sec("Drives");
      if (!roots.drives.length) tree.appendChild(h("p", { cls: "fx-faint", text: "No drive read from /proc/mounts." }));
      roots.drives.forEach(function (d) {
        var meta = d.size ? size(d.free) + " free" : d.fs, label = d.label || (d.mount === "/" ? "System" : d.mount.split("/").pop() || d.dev);
        var b = item(d.removable ? "usb" : "disk", label, meta, d.browsable ? d.mount : null, { title: d.dev + " · " + d.fs + " · " + d.mount + (d.size ? " · " + size(d.size) : "") + (d.readOnly ? " · read-only" : "") + (d.browsable ? "" : " · not browsed here (outside your home and your drives)") });
        if (!d.browsable) b.classList.add("off");
        tree.appendChild(b);
        if (d.size && d.free != null) { var bar = h("i", { cls: "fx-use" }), s = h("s"); s.style.width = Math.round(100 * (1 - d.free / d.size)) + "%"; bar.appendChild(s); tree.appendChild(bar); }
      });
      sec("Trash"); tree.appendChild(item("trash", "Trash", String(roots.trash.count), roots.trash.path));
    }
    function loadRoots(then) { call("explorer.roots", {}, function (r) { if (r && r.ok) roots = r.data; drawTree(); if (then) then(); }); }

    // ---- a folder ----------------------------------------------------------------------------------------------------
    function go(path, push, focusPath, rename, then) {
      mode = "dir"; vaultEl.hidden = true; mainEl.hidden = false;
      call("explorer.list", { path: path, hidden: hidden }, function (r) {
        if (then) then(!!(r && r.ok));
        if (!r || !r.ok) return;
        if (push !== false && cur && cur.path !== r.data.path) { back.push(cur.path); fwd = []; }
        cur = r.data; results = null; q = ""; search.value = ""; sel = []; anchor = -1;
        if (focusPath) { var i = shown().findIndex(function (e) { return e.path === focusPath; }); if (i >= 0) { sel = [focusPath]; anchor = i; } }
        draw(); drawTree(); showPane(rename);
      });
    }
    function up() { if (!cur || cur.crumbs.length < 2) return; go(cur.crumbs[cur.crumbs.length - 2].path); }
    function runSearch() {
      if (!cur) return;
      if (!q) { results = null; draw(); return; }
      if (!deep) { results = null; draw(); return; }
      if (q.length < 2) return;
      var asked = q;
      call("explorer.search", { path: cur.path, q: q, recursive: true, hidden: hidden }, function (r) { if (asked !== q) return; if (r && r.ok) { results = r.data; sel = []; draw(); showPane(); } });
    }
    function shown() {
      if (!cur) return [];
      var xs = results ? results.results : cur.entries.filter(function (e) { return !q || e.name.toLowerCase().indexOf(q.toLowerCase()) >= 0; });
      var key = sort.key, dir = sort.dir;
      return xs.slice().sort(function (a, b) {
        var fa = a.kind === "dir" || a.target === "dir", fb = b.kind === "dir" || b.target === "dir"; if (fa !== fb) return fa ? -1 : 1;
        var x = key === "size" ? a.size - b.size : key === "mtime" ? (a.mtime < b.mtime ? -1 : a.mtime > b.mtime ? 1 : 0) : key === "type" ? a.type.localeCompare(b.type) : 0;
        return (x || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })) * (key === "name" || x ? dir : 1);
      });
    }
    function head(label, key, cls) { var on = sort.key === key; return ui("pick", [label, h("span", { cls: "fx-arrow", text: on ? (sort.dir > 0 ? " ▲" : " ▼") : "" })], function () { sort = { key: key, dir: on ? -sort.dir : key === "name" || key === "type" ? 1 : -1 }; draw(); }, { cls: "fx-sort " + (cls || "") + (on ? " on" : ""), role: "columnheader", "aria-sort": on ? (sort.dir > 0 ? "ascending" : "descending") : "none" }); }
    function draw() {
      if (!cur) return;
      crumbs.textContent = "";
      cur.crumbs.forEach(function (c, i) { if (i) crumbs.appendChild(h("span", { cls: "fx-slash", text: "/" })); crumbs.appendChild(ui("nav", c.name, function () { go(c.path); }, { cls: "fx-crumb" + (i === cur.crumbs.length - 1 ? " on" : ""), title: c.path })); });
      bBack.disabled = !back.length; bFwd.disabled = !fwd.length; bUp.disabled = cur.crumbs.length < 2;
      if (bNew) bNew.disabled = !cur.writable; if (bTrash) { bTrash.hidden = cur.trash; bTrash.disabled = !sel.length || !cur.writable; } if (bRestore) { bRestore.hidden = !cur.trash; bRestore.disabled = !sel.length; }
      var xs = shown(), folders = xs.filter(function (e) { return e.kind === "dir" || e.target === "dir"; }).length, bytes = xs.reduce(function (s, e) { return s + (e.kind === "file" || e.target === "file" ? e.size : 0); }, 0);
      status.textContent = (results ? results.results.length + " found under this folder" + (results.capped ? " (" + results.capped + ")" : "") + " · " + results.visited.toLocaleString("en") + " looked at" : folders + " folders, " + (xs.length - folders) + " files · " + size(bytes)) + (sel.length ? " · " + sel.length + " selected" : "") + (!results && cur.hiddenCount && !hidden ? " · " + cur.hiddenCount + " hidden" : "") + (cur.writable ? "" : cur.trash ? "" : " · read-only");
      list.textContent = ""; list.className = "fx-list " + view;
      var trashCols = cur.trash && !results;
      if (view === "list") list.appendChild(h("div", { cls: "fx-row fx-head" + (trashCols ? " t" : results ? " r" : ""), role: "row" }, head("Name", "name"), head("Size", "size", "num"), head("Modified", "mtime"), head(trashCols ? "From" : results ? "Folder" : "Type", "type")));
      var cap = xs.slice(0, 2000);
      cap.forEach(function (e, i) {
        var on = sel.indexOf(e.path) >= 0, g = glyphOf(e);
        var cells = view === "list"
          ? [h("span", { cls: "fx-nm" }, h("span", { cls: "fx-ic " + g }), h("span", { cls: "fx-n", text: e.name }), e.sealed ? h("span", { cls: "fx-tag", text: "SEALED" }) : e.escapes ? h("span", { cls: "fx-tag bad", text: "LEADS OUT" }) : e.kind === "link" ? h("span", { cls: "fx-tag", text: "LINK" }) : null),
            h("span", { cls: "fx-num", text: e.kind === "dir" || e.target === "dir" || e.escapes || e.sealed ? "—" : size(e.size) }), h("span", { cls: "fx-dim", text: when(trashCols && e.trashed ? e.trashed.at : e.mtime) }),
            h("span", { cls: "fx-dim", text: trashCols ? (e.trashed ? e.trashed.from : "no record") : results ? rel(e.folder) : e.type })]
          : [h("span", { cls: "fx-ic big " + g }), h("span", { cls: "fx-n", text: e.name }), h("span", { cls: "fx-dim", text: e.kind === "dir" || e.target === "dir" ? e.type : size(e.size) })];
        var row = ui("note", cells, function (ev) { pick(i, ev); }, { cls: (view === "list" ? "fx-row" + (trashCols ? " t" : results ? " r" : "") : "fx-tile") + (on ? " on" : "") + (e.hidden ? " hid" : ""), role: "row", "aria-selected": on ? "true" : "false", title: e.path });
        row.addEventListener("dblclick", function () { openEntry(e); });
        list.appendChild(row);
      });
      if (xs.length > cap.length) list.appendChild(h("p", { cls: "fx-faint fx-empty", text: "The first 2,000 of " + xs.length.toLocaleString("en") + " are shown: search to narrow." }));
      if (!xs.length) list.appendChild(h("p", { cls: "fx-faint fx-empty", text: results ? "Nothing under this folder is called that." : q ? "Nothing here is called that." : cur.trash ? "The trash is empty." : "This folder is empty." }));
      if (cur.truncated) list.appendChild(h("p", { cls: "fx-faint fx-empty", text: "The first 5,000 of " + cur.total.toLocaleString("en") + " entries were read." }));
    }
    function rel(folder) { return folder === cur.path ? "." : folder.indexOf(cur.path + "/") === 0 ? folder.slice(cur.path.length + 1) : folder; }
    function pick(i, ev) {
      var xs = shown(), e = xs[i]; if (!e) return;
      if (ev && ev.shiftKey && anchor >= 0) { var a = Math.min(anchor, i), b = Math.max(anchor, i); sel = xs.slice(a, b + 1).map(function (x) { return x.path; }); }
      else if (ev && (ev.ctrlKey || ev.metaKey)) { var at = sel.indexOf(e.path); if (at >= 0) sel.splice(at, 1); else sel.push(e.path); anchor = i; }
      else { sel = [e.path]; anchor = i; }
      draw(); showPane();
    }
    function openEntry(e) {
      if (e.sealed) return;
      if (e.kind === "dir" || e.target === "dir") { go(e.path); return; }
      sel = [e.path]; draw(); showPane();
    }
    function selected() { var xs = shown(); return sel.map(function (p) { return xs.filter(function (e) { return e.path === p; })[0]; }).filter(Boolean); }
    function trashSel() {
      var xs = selected().filter(function (e) { return !e.sealed; }); if (!xs.length || !cur || !cur.writable) return;
      call("explorer.trash", { paths: xs.map(function (e) { return e.path; }) }, function (r) { if (r && r.ok) { loadRoots(); go(cur.path, false); } });
    }
    function restoreSel() {
      var xs = selected(); if (!xs.length) return; var i = 0;
      var next = function () { if (i >= xs.length) { loadRoots(); go(cur.path, false); return; } call("explorer.restore", { name: xs[i++].name }, next); };
      next();
    }
    list.addEventListener("keydown", function (ev) {
      var xs = shown(), i = anchor;
      if (ev.key === "ArrowDown" || ev.key === "ArrowRight" && view === "grid") { ev.preventDefault(); pick(Math.min(xs.length - 1, i + 1), { shiftKey: ev.shiftKey }); }
      else if (ev.key === "ArrowUp" || ev.key === "ArrowLeft" && view === "grid") { ev.preventDefault(); pick(Math.max(0, i - 1), { shiftKey: ev.shiftKey }); }
      else if (ev.key === "Enter" && xs[i]) { ev.preventDefault(); openEntry(xs[i]); }
      else if (ev.key === "Backspace" || ev.altKey && ev.key === "ArrowUp") { ev.preventDefault(); up(); }
      else if (ev.key === "Delete" && bTrash && !bTrash.hidden) { ev.preventDefault(); trashSel(); }
      else if (ev.key === "F2") { ev.preventDefault(); var r = pane.querySelector(".fx-rename input"); if (r) { r.focus(); r.select(); } }
      else if ((ev.ctrlKey || ev.metaKey) && ev.key === "a") { ev.preventDefault(); sel = xs.map(function (e) { return e.path; }); draw(); showPane(); }
      else if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && (ev.key === "C" || ev.key === "c")) { ev.preventDefault(); var one = selected(); copyPath(one.length === 1 ? one[0].path : cur ? cur.path : ""); }
    });
    box.addEventListener("keydown", function (ev) {
      if (ev.altKey && ev.key === "ArrowLeft") bBack.click(); else if (ev.altKey && ev.key === "ArrowRight") bFwd.click();
      else if ((ev.ctrlKey || ev.metaKey) && ev.key === "f" && mode === "dir") { ev.preventDefault(); search.focus(); }
      else if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && (ev.key === "l" || ev.key === "L") && mode === "dir") { ev.preventDefault(); locOpen(); }
    });

    // ---- the pane: preview, details, hash, rename -----------------------------------------------------------------------
    function kv(rows) { var d = h("dl", { cls: "fx-kv" }); rows.forEach(function (r) { if (r[1] === null || r[1] === undefined || r[1] === "") return; d.appendChild(h("dt", { text: r[0] })); d.appendChild(h("dd", { cls: r[2] || "", text: String(r[1]) })); }); return d; }
    function showPane(rename) {
      pane.textContent = "";
      var xs = selected();
      if (!xs.length) {
        if (!cur) return;
        pane.appendChild(h("div", { cls: "fx-ph", text: "FOLDER" }));
        pane.appendChild(h("h2", { cls: "fx-title", text: cur.crumbs[cur.crumbs.length - 1].name }));
        pane.appendChild(kv([["Path", cur.path, "mono"], ["Entries", cur.total], ["Hidden", cur.hiddenCount], ["Access", cur.trash ? "the trash: restore or leave" : cur.writable ? "read and write" : "read-only here"]]));
        pane.appendChild(h("div", { cls: "fx-open" }, ui("pick", "Copy path", function () { copyPath(cur.path); }, { cls: "fx-mini", title: "Ctrl+Shift+C" })));
        pane.appendChild(h("p", { cls: "fx-faint", text: "Select a file for its preview and details. Arrows move, Enter opens, Backspace goes up, Ctrl+L types a path; Ctrl selects several, Shift a run; Delete moves to the trash, F2 renames." }));
        return;
      }
      if (xs.length > 1) {
        var bytes = xs.reduce(function (s, e) { return s + (e.kind === "file" ? e.size : 0); }, 0);
        pane.appendChild(h("div", { cls: "fx-ph", text: "SELECTION" }));
        pane.appendChild(h("h2", { cls: "fx-title", text: xs.length + " selected" }));
        pane.appendChild(kv([["Files", xs.filter(function (e) { return e.kind === "file"; }).length], ["Folders", xs.filter(function (e) { return e.kind === "dir"; }).length], ["Size", size(bytes) + " (files only)"], ["Sealed", xs.filter(function (e) { return e.sealed; }).length || null]]));
        var ul = h("ul", { cls: "fx-sellist" }); xs.slice(0, 40).forEach(function (e) { ul.appendChild(h("li", { text: e.name })); }); pane.appendChild(ul);
        return;
      }
      var e = xs[0]; previewFor = e.path;
      pane.appendChild(h("div", { cls: "fx-ph", text: e.type.toUpperCase() }));
      pane.appendChild(h("h2", { cls: "fx-title", text: e.name }));
      if (e.sealed) { pane.appendChild(h("p", { cls: "fx-note", text: "A key or a sealed store: listed, never opened here." })); return; }
      if (e.escapes) { pane.appendChild(h("p", { cls: "fx-note bad", text: "A link that leads outside your home: listed, never followed." })); }
      if (!e.escapes) {
        var isDir = e.kind === "dir" || e.target === "dir";
        pane.appendChild(h("div", { cls: "fx-open" },
          isDir ? ui("pick", "Open folder", function () { go(e.path); }, { cls: "fx-mini" }) : null,
          ui("pick", "Copy path", function () { copyPath(e.path); }, { cls: "fx-mini", title: "Ctrl+Shift+C" }),
          isDir ? null : h("span", { cls: "fx-faint", text: "Purser hands no file to another app: open it from that app, or a terminal, with this path." })));
      }
      var pv = h("div", { cls: "fx-pv" }), det = h("div", { cls: "fx-det" }), hashRow = h("div", { cls: "fx-hash" }), edit = h("div", { cls: "fx-edit" });
      pane.appendChild(pv); pane.appendChild(h("div", { cls: "fx-ph", text: "DETAILS" })); pane.appendChild(det); pane.appendChild(hashRow); pane.appendChild(edit);
      if (!e.escapes) {
        pv.appendChild(h("p", { cls: "fx-faint", text: "Reading…" }));
        call("explorer.preview", { path: e.path }, function (r) { if (previewFor !== e.path) return; pv.textContent = ""; if (!r || !r.ok) { pv.appendChild(h("p", { cls: "fx-note bad", text: (r && r.message) || "Not read" })); return; } preview(pv, r.data); });
      }
      call("explorer.stat", { path: e.path }, function (r) {
        if (previewFor !== e.path) return; det.textContent = "";
        if (!r || !r.ok) { det.appendChild(h("p", { cls: "fx-note bad", text: (r && r.message) || "No details" })); return; }
        var s = r.data;
        det.appendChild(kv([["Path", s.path, "mono"], ["Kind", s.type], ["Size", s.kind === "file" ? s.size.toLocaleString("en") + " bytes (" + size(s.size) + ")" : s.items != null ? s.items + " entries" : null], ["Permissions", s.mode + "  " + s.octal, "mono"], ["Owner", (s.owner.name || "uid " + s.owner.uid) + " (" + s.owner.uid + ")"], ["Group", (s.group.name || "gid " + s.group.gid) + " (" + s.group.gid + ")"], ["Modified", when(s.mtime)], ["Changed", when(s.ctime)], ["Accessed", when(s.atime)], ["Created", s.birth ? when(s.birth) : null], ["Inode", s.inode, "mono"], ["Links", s.links], ["Points at", s.kind === "link" ? (s.target || "outside your home: not followed") : null, "mono"], ["Trashed from", e.trashed ? e.trashed.from : null, "mono"]]));
        if (s.kind === "file" || e.target === "file" && !e.escapes) {
          hashRow.appendChild(h("span", { cls: "fx-hk", text: "SHA-256" }));
          var hv = h("span", { cls: "fx-hv mono", text: "on demand" });
          hashRow.appendChild(hv);
          hashRow.appendChild(ui("pick", "Compute", function (ev) { var b = ev.currentTarget; b.disabled = true; hv.textContent = "hashing…"; call("explorer.stat", { path: e.path, hash: true }, function (x) { b.disabled = false; hv.textContent = x && x.ok ? x.data.sha256 : (x && x.message) || "not hashed"; if (x && x.ok) hv.classList.add("done"); }); }, { cls: "fx-mini" }));
        }
        if (cur && cur.writable && !cur.trash && s.writable) {
          var nameIn = h("input", { type: "text", value: e.name, "aria-label": "New name", spellcheck: "false" });
          var doRename = function () { var n = nameIn.value; if (!n || n === e.name) return; call("explorer.rename", { path: e.path, name: n }, function (x) { if (x && x.ok) go(cur.path, false, x.data.path); }); };
          nameIn.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); doRename(); } ev.stopPropagation(); });
          var rb = act("call.explorer.rename", doRename, { label: "Rename" });
          if (rb) edit.appendChild(h("div", { cls: "fx-rename" }, nameIn, rb));
          if (rename && rb) setTimeout(function () { nameIn.focus(); nameIn.select(); }, 30);
        }
      });
    }
    function preview(pv, d) {
      if (d.kind === "folder") { pv.appendChild(h("p", { cls: "fx-faint", text: d.items + " entries inside. Double-click to open." })); return; }
      if (d.kind === "text") {
        pv.appendChild(h("pre", { cls: "fx-text", text: d.text.slice(0, 200000) }));
        pv.appendChild(h("p", { cls: "fx-faint", text: d.lines.toLocaleString("en") + " lines" + (d.truncated ? " · the first 256 KB" : "") + " · shown as text, never rendered" }));
        return;
      }
      if (d.kind === "image") {
        pv.appendChild(h("p", { cls: "fx-faint", text: d.mime.replace("image/", "").toUpperCase() + (d.width ? " · " + d.width + " × " + d.height + " px" : "") + " · " + size(d.size) }));
        if (!d.data) { pv.appendChild(h("p", { cls: "fx-note", text: d.why })); return; }
        var cv = h("canvas", { cls: "fx-img", role: "img", "aria-label": "Image preview" }); pv.insertBefore(cv, pv.firstChild);
        var bin = window.atob(d.data), u = new Uint8Array(bin.length); for (var j = 0; j < bin.length; j++) u[j] = bin.charCodeAt(j);
        if (typeof createImageBitmap !== "function") { cv.remove(); pv.appendChild(h("p", { cls: "fx-note", text: "This window cannot decode images." })); return; }
        createImageBitmap(new Blob([u], { type: d.mime })).then(function (bm) {
          var W = Math.max(120, pane.clientWidth - 34), sc = Math.min(1, W / bm.width, 320 / bm.height), w = Math.round(bm.width * sc), ht = Math.round(bm.height * sc), dpr = window.devicePixelRatio || 1;
          cv.width = Math.round(w * dpr); cv.height = Math.round(ht * dpr); cv.style.cssText = "width:" + w + "px;height:" + ht + "px";
          var g = cv.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(bm, 0, 0, cv.width, cv.height); if (bm.close) bm.close();
        }, function () { cv.remove(); pv.appendChild(h("p", { cls: "fx-note bad", text: "Not decoded: the bytes are not a valid image." })); });
        return;
      }
      if (d.kind === "pdf") {
        pv.appendChild(kv([["Version", d.version ? "PDF " + d.version : "unknown"], ["Pages", d.pages == null ? "not counted" : d.pages], ["Title", d.info.Title], ["Author", d.info.Author], ["Subject", d.info.Subject], ["Made with", d.info.Creator || d.info.Producer], ["Created", d.info.CreationDate], ["Encrypted", d.encrypted ? "yes" : "no"], ["JavaScript", d.javascript ? "yes: never run here" : "none", d.javascript ? "bad" : ""], ["Attachments", d.attachments ? "yes" : "none"], ["Forms", d.forms ? "yes" : "none"]]));
        pv.appendChild(h("p", { cls: "fx-faint", text: "Metadata only: the PDF is read as bytes, never rendered here." }));
        return;
      }
      var hex = d.head.match(/.{1,32}/g) || [], lines = hex.map(function (l, i) { return ("0000" + (i * 16).toString(16)).slice(-4) + "  " + l.replace(/(..)/g, "$1 ").trim(); });
      pv.appendChild(h("pre", { cls: "fx-text fx-hex", text: lines.join("\n") }));
      pv.appendChild(h("p", { cls: "fx-faint", text: "Binary, " + size(d.size) + ": the first " + Math.min(256, d.size) + " bytes." }));
    }

    // ---- the sealed vault (files.*): each file sealed on its own, as before --------------------------------------------
    var vall = [], vfolder = "", vq = "", vopen = null;
    var vfolders = h("nav", { cls: "fx-vfolders", "aria-label": "Vault folders" }), vtable = h("div", { cls: "fx-list list", role: "table" }), vstatus = h("span", { cls: "fx-status", role: "status" });
    var vsearch = h("input", { cls: "fx-search", type: "search", placeholder: "Search the vault", "aria-label": "Search the vault", on: { input: function () { vq = vsearch.value.toLowerCase(); vdraw(); } } });
    var picker = h("input", { type: "file", multiple: true, hidden: true, on: { change: function () { vadd(picker.files); picker.value = ""; } } });
    var drop = h("div", { cls: "fx-drop", tabindex: "0", role: "button", "aria-label": "Add files: drop them here or press to pick" }, h("b", { text: "Drop files here" }), h("span", { text: " or press to pick · each sealed on its own (Purser's post-quantum envelope, a 256-bit key made here) · 25 MB a file" }));
    drop.addEventListener("click", function () { picker.click(); });
    drop.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); picker.click(); } });
    ["dragenter", "dragover"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("on"); }); });
    ["dragleave", "drop"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove("on"); }); });
    drop.addEventListener("drop", function (e) { vadd(e.dataTransfer.files); });
    vaultEl.appendChild(h("div", { cls: "fx-bar" }, h("span", { cls: "fx-vt", text: "Sealed vault" }), vfolders, h("span", { cls: "fx-sp" }), vsearch, picker));
    vaultEl.appendChild(h("div", { cls: "fx-bar fx-bar2" }, h("span", { cls: "fx-faint", text: "Kept in ~/Purser/Files, each file sealed on its own; the folder on disk shows only random ids. A file changed outside Purser does not open." }), h("span", { cls: "fx-sp" }), vstatus));
    vaultEl.appendChild(drop); vaultEl.appendChild(vtable);
    function showVault() { mainEl.hidden = true; vaultEl.hidden = false; drawTree(); pane.textContent = ""; pane.appendChild(h("div", { cls: "fx-ph", text: "SEALED VAULT" })); pane.appendChild(h("p", { cls: "fx-faint", text: "Select a file to open it: its seal is checked first." })); vrefresh(); }
    function vrefresh() { call("files.list", {}, function (r) { if (!r || !r.ok) return; vall = r.data; vdraw(); }); }
    function vdraw() {
      var names = {}; vall.forEach(function (e) { names[e.folder || ""] = (names[e.folder || ""] || 0) + 1; });
      vfolders.textContent = "";
      vfolders.appendChild(ui("tab", "All " + vall.length, function () { vfolder = ""; vdraw(); }, { role: "tab", "aria-selected": vfolder === "" ? "true" : "false" }));
      Object.keys(names).filter(Boolean).sort().forEach(function (f) { vfolders.appendChild(ui("tab", f + " " + names[f], function () { vfolder = f; vdraw(); }, { role: "tab", "aria-selected": vfolder === f ? "true" : "false" })); });
      var rows = vall.filter(function (e) { return (!vfolder || e.folder === vfolder) && (!vq || e.name.toLowerCase().indexOf(vq) >= 0); });
      vtable.textContent = "";
      vtable.appendChild(h("div", { cls: "fx-row fx-head v", role: "row" }, ["Name", "Size", "Added", "SHA-256"].map(function (t) { return h("span", { cls: "fx-hc", role: "columnheader", text: t }); })));
      rows.forEach(function (e) {
        vtable.appendChild(ui("note", [h("span", { cls: "fx-nm" }, h("span", { cls: "fx-ic sealed" }), h("span", { cls: "fx-n", text: e.name }), h("span", { cls: "fx-tag", text: vaultKind(e).toUpperCase() })), h("span", { cls: "fx-num", text: size(e.size) }), h("span", { cls: "fx-dim", text: e.added.slice(0, 16).replace("T", " ") }), h("span", { cls: "fx-dim mono", title: e.sha256, text: e.sha256.slice(0, 16) + "…" })], function () { vshow(e); }, { cls: "fx-row v" + (vopen === e.id ? " on" : ""), role: "row" }));
      });
      if (!rows.length) vtable.appendChild(h("p", { cls: "fx-faint fx-empty", text: vall.length ? "Nothing matches." : "No files yet. Drop some above." }));
      vstatus.textContent = vall.length + " files · " + size(vall.reduce(function (s, e) { return s + e.size; }, 0));
    }
    function vadd(lst) {
      var files = Array.prototype.slice.call(lst || []), i = 0;
      var next = function () {
        if (i >= files.length) { vrefresh(); return; }
        var f = files[i++]; if (f.size > 25 * 1024 * 1024) { vstatus.textContent = f.name + ": over 25 MB, not added"; next(); return; }
        vstatus.textContent = "Sealing " + f.name + "…";
        var rd = new FileReader();
        rd.onload = function () { var bytes = new Uint8Array(rd.result), bin = "", step = 0x8000; for (var j = 0; j < bytes.length; j += step) bin += String.fromCharCode.apply(null, bytes.subarray(j, j + step)); upload("files.add", { name: f.name, type: f.type || "application/octet-stream", data: window.btoa(bin), folder: vfolder }, function () { next(); }); };
        rd.readAsArrayBuffer(f);
      };
      next();
    }
    function vshow(e) {
      vopen = e.id; vdraw(); pane.textContent = "";
      pane.appendChild(h("div", { cls: "fx-ph", text: "SEALED · " + vaultKind(e).toUpperCase() }));
      pane.appendChild(h("h2", { cls: "fx-title", text: e.name }));
      pane.appendChild(kv([["Size", size(e.size)], ["Folder", e.folder || null], ["Added", e.added.slice(0, 16).replace("T", " ")], ["SHA-256", e.sha256, "mono"]]));
      call("files.read", { id: e.id }, function (r) {
        if (vopen !== e.id) return;
        if (!r || !r.ok) { pane.appendChild(h("p", { cls: "fx-note bad", text: (r && r.message) || "Not opened" })); return; }
        pane.appendChild(h("p", { cls: "fx-note ok", text: "Seal holds: the file is as it was added." }));
        if (r.data.text !== null) pane.appendChild(h("pre", { cls: "fx-text", text: r.data.text.slice(0, 200000) }));
        var saveB = ui("pick", "Save a copy", function () { var bin = window.atob(r.data.data), u = new Uint8Array(bin.length); for (var j = 0; j < bin.length; j++) u[j] = bin.charCodeAt(j); var url = URL.createObjectURL(new Blob([u], { type: "application/octet-stream" })), a = h("a", { href: url, download: e.name }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 2000); }, { cls: "fx-mini" });
        var nameIn = h("input", { type: "text", value: e.name, "aria-label": "Name" }), folderIn = h("input", { type: "text", value: e.folder || "", placeholder: "Folder", "aria-label": "Folder" });
        var rn = act("call.files.rename", function () { call("files.rename", { id: e.id, name: nameIn.value, folder: folderIn.value }, function () { vrefresh(); }); }, { label: "Rename or move" });
        var rm = act("call.files.remove", function () { call("files.remove", { id: e.id }, function () { vopen = null; pane.textContent = ""; vrefresh(); }); }, { label: "Remove" });
        pane.appendChild(h("div", { cls: "fx-edit" }, saveB, h("div", { cls: "fx-rename" }, nameIn, folderIn), h("div", { cls: "fx-row-btns" }, rn || null, rm || null)));
      });
    }

    // ?at=<folder>[&select=<item>]: where another app asked to open (purser-app files <folder>, the inode/directory
    // handler and "Show in Files"). It goes to explorer.list like Ctrl+L; a folder that is refused opens the home.
    var asked = (function () { try { var q = new window.URLSearchParams(window.location.search); return { at: q.get("at"), select: q.get("select") }; } catch (e) { void e; return {}; } })();
    drawTree();
    loadRoots(function () {
      if (!roots) return;
      if (asked.at && asked.at.charAt(0) === "/") go(asked.at, false, asked.select && asked.select.charAt(0) === "/" ? asked.select : null, false, function (ok) { if (!ok) { toast("Not opened here: " + asked.at, "bad"); go(roots.home, false); } });
      else go(roots.home, false);
    });
  }

  window.PurserFiles = { mount: mount };
})();
