// Purser Files (FILES.md): a place to keep files, each sealed with the post-quantum envelope in the sealed home.
// Drop files or pick them; folders; search; open a text file to read it (as text, never rendered), save any file back
// out; rename, move, remove. A file changed outside Purser does not open, and the page says so.
/* global document, window, setTimeout, Blob, URL, FileReader */
"use strict";
(function () {
  function size(n) { return n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB"; }
  function kindOf(e) { var x = (e.name.split(".").pop() || "").toLowerCase(); return { pdf: "PDF", md: "Markdown", txt: "Text", csv: "CSV", json: "JSON", png: "Image", jpg: "Image", jpeg: "Image", docx: "Word", xlsx: "Excel", pptx: "PowerPoint", zip: "Archive" }[x] || (e.type.split("/")[0] || "File"); }

  function mount(box, k) {
    var h = k.h, ui = k.ui, act = k.act, call = k.call, upload = k.upload;
    var all = [], folder = "", query = "", openId = null;
    var folders = h("nav", { cls: "fl-folders", "aria-label": "Folders" }), table = h("div", { cls: "fl-table", role: "table" }), preview = h("aside", { cls: "fl-preview" }), status = h("span", { cls: "of-state", role: "status" });
    var search = h("input", { cls: "bp-select fl-search", type: "search", placeholder: "Search files", "aria-label": "Search files", on: { input: function () { query = search.value.toLowerCase(); draw(); } } });
    var picker = h("input", { type: "file", multiple: true, hidden: true, on: { change: function () { add(picker.files); picker.value = ""; } } });
    var drop = h("div", { cls: "fl-drop", tabindex: "0", role: "button", "aria-label": "Add files: drop them here or press to pick" }, h("b", { text: "Drop files here" }), h("span", { text: " or press to pick · each sealed on its own (Purser's post-quantum envelope, a 256-bit key made here) · 25 MB a file" }));
    drop.addEventListener("click", function () { picker.click(); });
    drop.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); picker.click(); } });
    ["dragenter", "dragover"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("on"); }); });
    ["dragleave", "drop"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove("on"); }); });
    drop.addEventListener("drop", function (e) { add(e.dataTransfer.files); });

    box.classList.add("office-page");
    box.appendChild(h("div", { cls: "office files" },
      h("aside", { cls: "of-side" }, h("div", { cls: "of-brand" }, h("b", { text: "Purser" }), h("span", { text: " Files" })), h("p", { cls: "of-sec", text: "Kept in the sealed home, each file sealed on its own; the folder on disk shows only random ids. A file changed outside Purser does not open." }), folders),
      h("main", { cls: "of-main" }, h("div", { cls: "of-bar" }, search, status, h("span", { cls: "of-spacer" }), picker), drop, h("div", { cls: "fl-body" }, table, preview))));

    function refresh(then) { call("files.list", {}, function (r) { if (!r || !r.ok) return; all = r.data; draw(); if (then) then(); }); }
    function draw() {
      var names = {}; all.forEach(function (e) { names[e.folder || ""] = (names[e.folder || ""] || 0) + 1; });
      folders.textContent = "";
      folders.appendChild(ui("note", [h("span", { text: "All files" }), h("span", { cls: "of-when", text: String(all.length) })], function () { folder = ""; draw(); }, { "aria-current": folder === "" ? "page" : null }));
      Object.keys(names).filter(Boolean).sort().forEach(function (f) { folders.appendChild(ui("note", [h("span", { text: "▸ " + f }), h("span", { cls: "of-when", text: String(names[f]) })], function () { folder = f; draw(); }, { "aria-current": folder === f ? "page" : null })); });
      var rows = all.filter(function (e) { return (!folder || e.folder === folder) && (!query || e.name.toLowerCase().indexOf(query) >= 0); });
      table.textContent = "";
      table.appendChild(h("div", { cls: "fl-row fl-head", role: "row" }, ["Name", "Kind", "Size", "Added", "SHA-256"].map(function (t) { return h("span", { role: "columnheader", text: t }); })));
      rows.forEach(function (e) {
        table.appendChild(h("div", { cls: "fl-row" + (openId === e.id ? " on" : ""), role: "row" },
          ui("note", [h("span", { cls: "fl-lock", text: "🔒" }), h("span", { text: e.name })], function () { show(e); }),
          h("span", { text: kindOf(e) }), h("span", { text: size(e.size) }), h("span", { text: e.added.slice(0, 16).replace("T", " ") }), h("span", { cls: "fl-hash", title: e.sha256, text: e.sha256.slice(0, 12) + "…" })));
      });
      if (!rows.length) table.appendChild(h("p", { cls: "faint fl-empty", text: all.length ? "Nothing matches." : "No files yet. Drop some above." }));
      status.textContent = all.length + " files · " + size(all.reduce(function (s, e) { return s + e.size; }, 0));
    }
    function add(list) {
      var files = Array.prototype.slice.call(list || []), i = 0;
      var next = function () {
        if (i >= files.length) { refresh(); return; }
        var f = files[i++]; if (f.size > 25 * 1024 * 1024) { status.textContent = f.name + ": over 25 MB, not added"; next(); return; }
        status.textContent = "Sealing " + f.name + "…";
        var rd = new FileReader();
        rd.onload = function () { var bytes = new Uint8Array(rd.result), bin = "", step = 0x8000; for (var j = 0; j < bytes.length; j += step) bin += String.fromCharCode.apply(null, bytes.subarray(j, j + step)); upload("files.add", { name: f.name, type: f.type || "application/octet-stream", data: window.btoa(bin), folder: folder }, function () { next(); }); };
        rd.readAsArrayBuffer(f);
      };
      next();
    }
    function show(e) {
      openId = e.id; draw(); preview.textContent = ""; preview.appendChild(h("h2", { text: e.name }));
      preview.appendChild(h("p", { cls: "faint", text: kindOf(e) + " · " + size(e.size) + (e.folder ? " · in " + e.folder : "") }));
      preview.appendChild(h("p", { cls: "fl-hash", text: "SHA-256 " + e.sha256 }));
      call("files.read", { id: e.id }, function (r) {
        if (!r || !r.ok) { preview.appendChild(h("p", { cls: "sig sig-bad", text: (r && r.message) || "Not opened" })); return; }
        preview.appendChild(h("p", { cls: "sig sig-ok", text: "Seal holds: the file is as it was added" }));
        if (r.data.text !== null) preview.appendChild(h("pre", { cls: "fl-text", text: r.data.text.slice(0, 200000) }));
        var row = h("div", { cls: "row" });
        row.appendChild(ui("pick", "Save a copy", function () { var bin = window.atob(r.data.data), u = new Uint8Array(bin.length); for (var j = 0; j < bin.length; j++) u[j] = bin.charCodeAt(j); var url = URL.createObjectURL(new Blob([u], { type: "application/octet-stream" })), a = h("a", { href: url, download: e.name }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 2000); }));
        var nameIn = h("input", { cls: "bp-select", value: e.name, "aria-label": "Name" }), folderIn = h("input", { cls: "bp-select", value: e.folder || "", placeholder: "Folder", "aria-label": "Folder" });
        var rn = act("call.files.rename", function () { call("files.rename", { id: e.id, name: nameIn.value, folder: folderIn.value }, function () { refresh(); }); }, { label: "Rename or move" });
        var rm = act("call.files.remove", function () { call("files.remove", { id: e.id }, function () { openId = null; preview.textContent = ""; refresh(); }); }, { label: "Remove" });
        preview.appendChild(row); preview.appendChild(h("div", { cls: "fl-edit" }, nameIn, folderIn, rn || h("span"), rm || h("span")));
      });
    }
    refresh();
  }

  window.PurserFiles = { mount: mount };
})();
