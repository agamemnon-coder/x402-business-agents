// Purser Passwords (PASSWORDS.md): the sealed vault on screen. Three panes: where (all, favourites, folders, the
// health), the entries (search; each with its site's initials, its strength and its issues), and one entry (the user,
// the password hidden until asked, the one-time code turning, the site, the notes, the history). A generator, an
// import from another manager, an export after PIN and key. A password copied is cleared from the clipboard after 30 s.
// The list never carries a secret: one comes only when asked for one entry. createElement only; no image.
/* global document, window, navigator, setTimeout, clearTimeout, setInterval, clearInterval, URL, Blob */
"use strict";
(function () {
  var NS = "http://www.w3.org/2000/svg";
  function s(tag, a) { var el = document.createElementNS(NS, tag); for (var k in a || {}) el.setAttribute(k, String(a[k])); return el; }
  var LV = function (bits) { return bits < 28 ? ["very weak", "bad"] : bits < 50 ? ["weak", "warn"] : bits < 70 ? ["fair", "info"] : bits < 100 ? ["strong", "ok"] : ["very strong", "ok"]; };
  var HUE = function (t) { var x = 0; for (var i = 0; i < t.length; i++) x = (x * 31 + t.charCodeAt(i)) >>> 0; return x % 360; };

  function mount(box, k) {
    var h = k.h, call = k.call, act = k.act, ui = k.ui, toast = k.toast || function () {};
    var all = [], view = { where: "all", q: "", sel: null }, codeTimer = 0, clipTimer = 0;
    var side = h("aside", { cls: "pw-side" }), list = h("div", { cls: "pw-list" }), detail = h("section", { cls: "pw-detail" });
    var q = h("input", { cls: "pw-q", type: "search", placeholder: "Search titles, users, sites, tags", "aria-label": "Search the passwords", on: { input: function () { view.q = q.value.toLowerCase(); drawList(); } } });
    box.appendChild(h("div", { cls: "pw" }, side, h("div", { cls: "pw-mid" }, h("div", { cls: "pw-top" }, q, act("call.passwords.save", function () { edit(null); }, { label: "New", primary: true }) || h("span"), ui("pick", "Generator", function () { gen(); })), list), detail));

    function copy(text, what) {
      if (!navigator.clipboard) { toast("The clipboard is not available here.", "warn"); return; }
      navigator.clipboard.writeText(text).then(function () { toast(what + " copied; cleared from the clipboard in 30 s.", "ok"); clearTimeout(clipTimer); clipTimer = setTimeout(function () { navigator.clipboard.writeText("").catch(function () {}); }, 30000); }, function () { toast("Copy refused.", "warn"); });
    }
    function badge(e, size) { var t = (e.host || e.title).replace(/^www\./, ""), hue = HUE(t), b = h("span", { cls: "pw-badge", style: "width:" + size + "px;height:" + size + "px;background:linear-gradient(135deg,hsl(" + hue + ",60%,45%),hsl(" + ((hue + 40) % 360) + ",60%,30%))" }); b.textContent = (t[0] || "?").toUpperCase() + (t[1] || "").toLowerCase(); return b; }
    function meter(bits) { var l = LV(bits), m = h("span", { cls: "pw-meter " + l[1], title: bits + " bits · " + l[0] }); m.appendChild(h("i", { style: "width:" + Math.min(100, Math.round(bits / 1.2)) + "%" })); return m; }

    function load(selectId) {
      call("passwords.list", {}, function (r) { if (!r || !r.ok) { list.textContent = ""; list.appendChild(h("p", { cls: "faint", text: (r && r.message) || "The vault did not open." })); if (r && /with your key/.test(r.message || "")) list.appendChild(act("call.yourkey.vault_open", function () { call("yourkey.vault_open", null, function (x) { if (x && x.ok) load(); }); }, { label: "Open with my key", primary: true }) || h("span")); return; } all = r.data; drawSide(); drawList(); if (selectId) open(selectId); else if (!view.sel && all[0]) open(all[0].id); });
    }
    function drawSide() {
      side.textContent = "";
      var folders = {}; all.forEach(function (e) { if (e.folder) folders[e.folder] = (folders[e.folder] || 0) + 1; });
      var item = function (key, label, n) { side.appendChild(ui("pick", [h("span", { text: label }), h("em", { text: String(n) })], function () { view.where = key; drawSide(); drawList(); }, { cls: "pw-where" + (view.where === key ? " on" : "") })); };
      side.appendChild(h("h3", { text: "VAULT" }));
      item("all", "All items", all.length); item("fav", "Favourites", all.filter(function (e) { return e.favourite; }).length);
      item("login", "Logins", all.filter(function (e) { return e.kind === "login"; }).length); item("note", "Secure notes", all.filter(function (e) { return e.kind === "note"; }).length);
      item("totp", "One-time codes", all.filter(function (e) { return e.has.totp; }).length); item("issues", "Needs attention", all.filter(function (e) { return e.issues.length; }).length);
      if (Object.keys(folders).length) { side.appendChild(h("h3", { text: "FOLDERS" })); Object.keys(folders).sort().forEach(function (f) { item("f:" + f, f, folders[f]); }); }
      var hb = h("div", { cls: "pw-health" }); side.appendChild(h("h3", { text: "HEALTH" })); side.appendChild(hb);
      call("passwords.health", {}, function (r) {
        if (!r || !r.ok) return; var d = r.data, R = 34, C = 2 * Math.PI * R, g = s("svg", { viewBox: "0 0 90 90", width: "90", height: "90" });
        g.appendChild(s("circle", { cx: 45, cy: 45, r: R, fill: "none", stroke: "rgba(157,184,255,.12)", "stroke-width": 6 }));
        var col = d.score >= 80 ? "#34d399" : d.score >= 50 ? "#f5b544" : "#f87171", arc = s("circle", { cx: 45, cy: 45, r: R, fill: "none", stroke: col, "stroke-width": 6, "stroke-linecap": "round", "stroke-dasharray": (C * d.score / 100) + " " + C, transform: "rotate(-90 45 45)", class: "pw-arc" });
        g.appendChild(arc); var t = s("text", { x: 45, y: 51, "text-anchor": "middle", class: "pw-score" }); t.textContent = String(d.score); g.appendChild(t);
        hb.appendChild(g);
        hb.appendChild(h("ul", null, [["weak", d.weak], ["common", d.common], ["reused", d.reused], ["older than a year", d.old], ["without https", d.insecure], ["with 2FA", d.totp]].map(function (x) { return h("li", { cls: x[1] && x[0] !== "with 2FA" ? "bad" : "" }, h("b", { text: String(x[1]) }), " " + x[0]); })));
      });
      side.appendChild(h("h3", { text: "MOVE" }));
      side.appendChild(act("call.passwords.import", function () { imp(); }, { label: "Import a CSV" }) || h("span"));
      side.appendChild(act("call.passwords.export", function () { call("passwords.export", {}, function (r) { if (r && r.ok) { var url = URL.createObjectURL(new Blob([r.data.content], { type: "text/csv" })), a = h("a", { href: url, download: r.data.filename }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 2000); } }); }, { label: "Export" }) || h("span"));
    }
    function shown() {
      return all.filter(function (e) {
        var w = view.where, okW = w === "all" || (w === "fav" && e.favourite) || (w === "login" && e.kind === "login") || (w === "note" && e.kind === "note") || (w === "totp" && e.has.totp) || (w === "issues" && e.issues.length) || (w.indexOf("f:") === 0 && e.folder === w.slice(2));
        return okW && (!view.q || (e.title + " " + e.username + " " + e.host + " " + e.tags.join(" ")).toLowerCase().indexOf(view.q) >= 0);
      });
    }
    function drawList() {
      list.textContent = "";
      var xs = shown();
      if (!xs.length) { list.appendChild(h("p", { cls: "faint pw-empty", text: all.length ? "Nothing matches." : "The vault is empty. Add a login, or import from your browser." })); return; }
      xs.forEach(function (e, i) {
        list.appendChild(ui("pick", [badge(e, 34), h("span", { cls: "pw-li-t" }, h("b", { text: (e.favourite ? "★ " : "") + e.title }), h("em", { text: e.username || e.host || (e.kind === "note" ? "Secure note" : "") })), h("span", { cls: "pw-li-r" }, e.has.password ? meter(e.strength) : null, e.issues.map(function (x) { return h("span", { cls: "pw-tag", text: x }); }))], function () { open(e.id); }, { cls: "pw-li" + (view.sel === e.id ? " on" : ""), style: "animation-delay:" + Math.min(i * 18, 400) + "ms" }));
      });
    }
    function field(label, value, opts) {
      opts = opts || {};
      return h("div", { cls: "pw-f" }, h("label", { text: label }), h("div", { cls: "pw-fv" }, h("span", { cls: opts.mono ? "mono" : "", text: value || "—" }), opts.extra || null, value && opts.copy !== false ? ui("pick", "Copy", function () { copy(opts.secret || value, label); }) : null));
    }
    function open(id) {
      view.sel = id; drawList(); clearInterval(codeTimer);
      var e = all.filter(function (x) { return x.id === id; })[0]; if (!e) return;
      detail.textContent = "";
      var head = h("div", { cls: "pw-dh" }, badge(e, 52), h("div", null, h("h2", { text: e.title }), h("span", { cls: "faint", text: (e.folder ? e.folder + " · " : "") + "changed " + (e.changed || "").slice(0, 10) })));
      detail.appendChild(head);
      var pwSpan = h("span", { cls: "mono pw-dots", text: e.has.password ? "••••••••••••••" : "—" }), secret = null, secrets = null;
      var reveal = function (then) { if (secrets) return then(secrets); if (e.deep) return call("yourkey.deep", { id: id, do: "show" }, function (r) { if (r && r.ok) then(r.data); }); call("passwords.reveal", { id: id }, function (r) { if (r && r.ok) { secrets = r.data; then(secrets); } }); };
      if (e.username) detail.appendChild(field("Username", e.username, { mono: true }));
      if (e.has.password) {
        var row = h("div", { cls: "pw-f" }, h("label", { text: "Password" }), h("div", { cls: "pw-fv" }, pwSpan, meter(e.strength),
          ui("pick", "Show", function (ev) { var b = ev && ev.currentTarget; reveal(function (x) { secret = x.password; if (pwSpan.textContent.indexOf("•") === 0) { pwSpan.textContent = secret; if (b) b.textContent = "Hide"; } else { pwSpan.textContent = "••••••••••••••"; if (b) b.textContent = "Show"; } }); }),
          ui("pick", "Copy", function () { reveal(function (x) { copy(x.password, "Password"); }); })));
        detail.appendChild(row);
        if (e.issues.length) detail.appendChild(h("div", { cls: "pw-warn" }, e.issues.map(function (x) { return h("span", { text: { weak: "Weak: generate a longer one.", common: "Common: one of the most used passwords.", reused: "Reused: the same password is on another site.", old: "Unchanged for more than a year.", "no https": "The site is plain http." }[x] || x }); })));
      }
      if (e.has.totp) {
        var codeEl = h("b", { cls: "pw-code mono" }), ring = s("svg", { viewBox: "0 0 36 36", width: "30", height: "30" }), arc = s("circle", { cx: 18, cy: 18, r: 15, fill: "none", stroke: "#34d399", "stroke-width": 3, "stroke-dasharray": "94.2 94.2", transform: "rotate(-90 18 18)" });
        ring.appendChild(s("circle", { cx: 18, cy: 18, r: 15, fill: "none", stroke: "rgba(157,184,255,.15)", "stroke-width": 3 })); ring.appendChild(arc);
        var left = 30, cur = "";
        var tickCode = function () { call("passwords.code", { id: id }, function (r) { if (r && r.ok && r.data) { cur = r.data.code; left = r.data.left; codeEl.textContent = cur.slice(0, 3) + " " + cur.slice(3); } }); };
        tickCode();
        codeTimer = setInterval(function () { if (!detail.isConnected) return clearInterval(codeTimer); left--; arc.setAttribute("stroke-dasharray", (94.2 * Math.max(0, left) / 30) + " 94.2"); arc.setAttribute("stroke", left <= 5 ? "#f87171" : "#34d399"); if (left <= 0) tickCode(); }, 1000);
        detail.appendChild(h("div", { cls: "pw-f" }, h("label", { text: "One-time code" }), h("div", { cls: "pw-fv" }, ring, codeEl, ui("pick", "Copy", function () { copy(cur, "Code"); }))));
      }
      if (e.url) detail.appendChild(field("Site", e.url, { mono: true, extra: e.url.indexOf("http://") === 0 ? h("span", { cls: "pw-tag", text: "no https" }) : null }));
      if (e.has.notes) { var nb = h("pre", { cls: "pw-notes", text: "Hidden" }); detail.appendChild(h("div", { cls: "pw-f" }, h("label", { text: "Notes" }), nb, ui("pick", "Show notes", function () { reveal(function (x) { nb.textContent = x.notes; }); }))); }
      detail.appendChild(h("div", { cls: "pw-f" }, h("label", { text: "Most secret" }), h("div", { cls: "pw-fv" }, h("span", { text: e.deep ? "Yes: it asks for your key each time." : "No: it opens with the others." }), act("call.yourkey.deep", function () { call("yourkey.deep", { id: id, do: e.deep ? "off" : "on" }, function (r) { if (r && r.ok) load(id); }); }, { label: e.deep ? "Take this off" : "Ask for my key each time" }))));
      if (e.tags.length) detail.appendChild(h("div", { cls: "pw-tags" }, e.tags.map(function (t) { return h("span", { cls: "pw-tag", text: t }); })));
      var hist = h("div", { cls: "pw-hist" });
      if (e.has.password) detail.appendChild(h("div", { cls: "pw-f" }, h("label", { text: "History" }), hist, ui("pick", "Show earlier passwords", function () { reveal(function (x) { hist.textContent = ""; if (!x.history.length) hist.appendChild(h("span", { cls: "faint", text: "No earlier password." })); x.history.forEach(function (p) { hist.appendChild(h("div", null, h("span", { cls: "mono", text: p.password }), h("em", { text: " until " + p.until.slice(0, 10) }))); }); }); })));
      detail.appendChild(h("div", { cls: "row pw-acts" }, act("call.passwords.save", function () { reveal(function (x) { edit(e, x); }); }, { label: "Edit" }) || h("span"), act("call.passwords.save", function () { call("passwords.save", { id: id, title: e.title, favourite: !e.favourite }, function () { load(id); }); }, { label: e.favourite ? "Unstar" : "Star" }) || h("span"), act("call.passwords.remove", function () { if (window.confirm("Remove “" + e.title + "” from the vault?")) call("passwords.remove", { id: id }, function () { view.sel = null; load(); }); }, { label: "Remove" }) || h("span")));
    }
    function edit(e, sec) {
      detail.textContent = ""; clearInterval(codeTimer);
      var f = {}, inp = function (key, label, val, type) { f[key] = h(type === "area" ? "textarea" : "input", { cls: "pw-in", type: type === "area" ? null : type || "text", value: val || "", "aria-label": label, autocomplete: "off", spellcheck: "false" }); if (type === "area") f[key].value = val || ""; return h("div", { cls: "pw-f" }, h("label", { text: label }), f[key]); };
      detail.appendChild(h("h2", { text: e ? "Edit " + e.title : "New entry" }));
      var kind = h("select", { cls: "pw-in", "aria-label": "Kind" }); ["login", "note", "card", "key"].forEach(function (x) { var o = h("option", { value: x, text: x }); if ((e ? e.kind : "login") === x) o.selected = true; kind.appendChild(o); });
      detail.appendChild(h("div", { cls: "pw-f" }, h("label", { text: "Kind" }), kind));
      detail.appendChild(inp("title", "Title", e && e.title)); detail.appendChild(inp("username", "Username", e && e.username));
      var pwRow = inp("password", "Password", sec && sec.password, "text"), m = h("span"); pwRow.appendChild(m);
      pwRow.appendChild(ui("pick", "Generate", function () { call("passwords.generate", {}, function (r) { if (r && r.ok) { f.password.value = r.data.password; m.textContent = r.data.bits + " bits"; } }); }));
      detail.appendChild(pwRow);
      detail.appendChild(inp("url", "Site", e && e.url)); detail.appendChild(inp("totp", "One-time code secret (base32, from the site's QR setup)", "", "text"));
      detail.appendChild(inp("folder", "Folder", e && e.folder)); detail.appendChild(inp("tags", "Tags (comma)", e && e.tags.join(", ")));
      detail.appendChild(inp("notes", "Notes", sec && sec.notes, "area"));
      detail.appendChild(h("div", { cls: "row pw-acts" }, act("call.passwords.save", function () {
        var body = { title: f.title.value, kind: kind.value, username: f.username.value, password: f.password.value, url: f.url.value, folder: f.folder.value, tags: f.tags.value.split(",").map(function (x) { return x.trim(); }).filter(Boolean), notes: f.notes.value };
        if (f.totp.value.trim()) body.totp = f.totp.value.trim(); if (e) body.id = e.id;
        call("passwords.save", body, function (r) { if (r && r.ok) load(r.data.id); });
      }, { label: "Save, sealed", primary: true }) || h("span"), ui("pick", "Cancel", function () { if (e) open(e.id); else detail.textContent = ""; })));
    }
    function gen() {
      detail.textContent = ""; clearInterval(codeTimer);
      var o = { mode: "chars", length: 24, words: 6, upper: true, digits: true, symbols: true }, out = h("div", { cls: "pw-gen-out mono" }), bits = h("div", { cls: "pw-gen-bits" });
      var run = function () { call("passwords.generate", o, function (r) { if (r && r.ok) { out.textContent = r.data.password; bits.textContent = ""; bits.appendChild(meter(r.data.bits)); bits.appendChild(h("span", { text: r.data.bits + " bits · " + LV(r.data.bits)[0] })); } }); };
      var len = h("input", { type: "range", min: "8", max: "64", value: "24", "aria-label": "Length", on: { input: function () { o.length = Number(len.value); o.words = Math.max(4, Math.min(12, Math.round(o.length / 4))); lenL.textContent = o.mode === "words" ? o.words + " words" : o.length + " characters"; run(); } } }), lenL = h("span", { text: "24 characters" });
      var tog = function (key, label) { var c = h("input", { type: "checkbox", on: { change: function () { o[key] = c.checked; run(); } } }); c.checked = o[key]; return h("label", { cls: "pw-tog" }, c, label); };
      var mode = h("select", { cls: "pw-in", "aria-label": "Kind", on: { change: function () { o.mode = mode.value; lenL.textContent = o.mode === "words" ? o.words + " words" : o.length + " characters"; run(); } } }); [["chars", "Characters"], ["words", "Words (passphrase)"]].forEach(function (x) { mode.appendChild(h("option", { value: x[0], text: x[1] })); });
      detail.appendChild(h("div", { cls: "pw-gen" }, h("h2", { text: "Generator" }), h("p", { cls: "faint", text: "From the operating system's random generator (crypto.randomInt); never stored unless you save it." }), out, bits,
        h("div", { cls: "row pw-acts" }, ui("pick", "Copy", function () { copy(out.textContent, "Password"); }), ui("pick", "Again", run)),
        h("div", { cls: "pw-f" }, h("label", { text: "Kind" }), mode), h("div", { cls: "pw-f" }, h("label", null, "Length · ", lenL), len),
        h("div", { cls: "pw-togs" }, tog("upper", "A–Z"), tog("digits", "0–9"), tog("symbols", "!@#$"))));
      run();
    }
    function imp() {
      detail.textContent = ""; clearInterval(codeTimer);
      var ta = h("textarea", { cls: "pw-in pw-csv", placeholder: "name,url,username,password\n…", "aria-label": "CSV export", spellcheck: "false" });
      detail.appendChild(h("div", null, h("h2", { text: "Import" }), h("p", { cls: "faint", text: "In Chrome or Edge: Settings, Passwords, Export. In Firefox: about:logins, Export. In Bitwarden: Tools, Export, CSV. Paste the file's text here (up to about 60 KB); then delete the exported file." }), ta,
        h("div", { cls: "row pw-acts" }, act("call.passwords.import", function () { call("passwords.import", { csv: ta.value }, function (r) { if (r && r.ok) { ta.value = ""; load(); } }); }, { label: "Import, sealed", primary: true }) || h("span"))));
    }
    load();
  }

  window.PurserPasswords = { mount: mount };
})();
