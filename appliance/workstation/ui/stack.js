// Purser Stack: how it all hangs together, live. A map of the chain (this workstation → GitHub → Cloudflare's Workers →
// D1), each link coloured by what it answered just now; then GitHub (pull requests, a CI timeline, commits),
// Cloudflare (Workers and their deployments, D1's size), the database (the schema from the migrations: tables,
// columns, references, which carry tenant_id) and the terminal. Every figure is an answer from a reader; an answer that
// did not come is shown as that, never filled in.
/* global window, navigator, requestAnimationFrame */
"use strict";
(function () {
  var OK = "#5ee3a0", BAD = "#ff6b70", OFF = "#5b6b8c", INFO = "#7cc4ff";
  function fit(c) { var r = (window.__purserBox ? window.__purserBox(c) : c.getBoundingClientRect()), d = window.devicePixelRatio || 1; if (c.width !== Math.round(r.width * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); } var g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); return { g: g, W: r.width, H: r.height }; }
  function ago(iso) { var s = (Date.now() - Date.parse(iso)) / 1000; if (!isFinite(s)) return ""; return s < 90 ? Math.round(s) + " s ago" : s < 5400 ? Math.round(s / 60) + " min ago" : s < 129600 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " d ago"; }
  function bytes(n) { return n === null ? "—" : n < 1048576 ? (n / 1024).toFixed(0) + " KB" : (n / 1048576).toFixed(1) + " MB"; }
  function mount(box, k) {
    var h = k.h, ui = k.ui, call = k.call, st = { gh: null, cf: null, db: null }, seen = false, tab = "github";
    var map = h("canvas", { cls: "sk-map", role: "img", "aria-label": "The chain: workstation, GitHub, Cloudflare, D1" }), tabs = h("div", { cls: "sk-tabs" }), pane = h("div", { cls: "sk-pane" });
    box.appendChild(h("div", { cls: "sk" }, h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "THE CHAIN, LIVE" }), map), tabs, pane));
    var NODES = [{ id: "ws", label: "This workstation", sub: "Purser OS" }, { id: "gh", label: "GitHub", sub: "" }, { id: "cf", label: "Cloudflare Workers", sub: "" }, { id: "db", label: "D1", sub: "" }];
    function nodeState(id) {
      if (id === "ws") return { c: OK, sub: "you are here" };
      var a = st[id === "gh" ? "gh" : "cf"];
      if (id === "db") { if (!st.cf || !st.cf.ok) return { c: st.cf ? OFF : INFO, sub: st.cf ? "not read" : "reading…" }; var d = st.cf.data.d1[0]; return d ? { c: OK, sub: d.name + " · " + bytes(d.bytes) + " · " + (d.tables === null ? "?" : d.tables) + " tables" } : { c: OFF, sub: "no database" }; }
      if (!a) return { c: INFO, sub: "reading…" };
      if (!a.ok) return { c: a.code === "off" || a.code === "no_token" || a.code === "no_account" ? OFF : BAD, sub: a.message || "not read" };
      if (id === "gh") { var r = a.data.runs.filter(function (x) { return x.status === "completed"; })[0]; return { c: r && r.conclusion === "failure" ? BAD : OK, sub: a.data.repo + (r ? " · last CI " + r.conclusion : "") }; }
      return { c: OK, sub: a.data.scripts.map(function (s) { return s.name; }).join(", ") || "no Workers" };
    }
    function drawMap(t) {
      var f = fit(map), g = f.g, W = f.W, H = f.H, n = NODES.length, pad = Math.min(160, W * 0.1), y = H / 2 - 18; g.clearRect(0, 0, W, H);
      var xs = NODES.map(function (_, i) { return pad + (W - 2 * pad) * i / (n - 1); });
      for (var i = 0; i < n - 1; i++) {
        var a = nodeState(NODES[i].id), b = nodeState(NODES[i + 1].id), live = a.c !== OFF && b.c !== OFF && a.c !== BAD && b.c !== BAD;
        g.strokeStyle = live ? "rgba(124,196,255,.35)" : "rgba(91,107,140,.35)"; g.setLineDash(live ? [] : [4, 6]); g.lineWidth = 1.2; g.beginPath(); g.moveTo(xs[i] + 22, y); g.lineTo(xs[i + 1] - 22, y); g.stroke(); g.setLineDash([]);
        if (live) for (var p = 0; p < 3; p++) { var u = ((t / 2200) + p / 3 + i * 0.17) % 1, px = xs[i] + 22 + (xs[i + 1] - xs[i] - 44) * u; g.fillStyle = "#7cc4ff"; g.shadowColor = "#7cc4ff"; g.shadowBlur = 8; g.beginPath(); g.arc(px, y, 1.8, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0; }
      }
      NODES.forEach(function (nd, i) {
        var s = nodeState(nd.id), x = xs[i], pulse = 1 + 0.08 * Math.sin(t / 500 + i);
        g.strokeStyle = s.c + "55"; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 22 * pulse, 0, Math.PI * 2); g.stroke();
        var gr = g.createRadialGradient(x, y - 4, 2, x, y, 16); gr.addColorStop(0, "#10264a"); gr.addColorStop(1, "#071226"); g.fillStyle = gr; g.beginPath(); g.arc(x, y, 16, 0, Math.PI * 2); g.fill();
        g.strokeStyle = s.c; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, 16, 0, Math.PI * 2); g.stroke();
        g.fillStyle = s.c; g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill();
        g.textAlign = "center"; g.fillStyle = "#edf3ff"; g.font = "400 13px Inter, system-ui"; g.fillText(nd.label, x, y + 42);
        g.fillStyle = "rgba(214,226,246,.55)"; g.font = "400 11px Inter, system-ui"; var room = Math.max(18, Math.floor((W - 2 * pad) / (n - 1) / 6.2)), sub = s.sub.length > room ? s.sub.slice(0, room - 1) + "…" : s.sub; g.fillText(sub, x, y + 60);
      });
    }
    function frame(t) { if (box.isConnected) seen = true; else if (seen) return; drawMap(t); requestAnimationFrame(frame); }
    var refusal = function (r) { return h("div", { cls: "sk-refusal" }, h("b", { text: (r && r.message) || "Not read." }), h("p", { cls: "faint", text: r && (r.code === "off" || r.code === "no_token" || r.code === "no_account") ? "Turn it on and seal its token in Settings → Integrations; this page reads only." : "The answer did not come; nothing is shown in its place." })); };
    function ghPane() {
      var a = st.gh; if (!a) return h("p", { cls: "faint", text: "Reading GitHub…" }); if (!a.ok) return refusal(a);
      var d = a.data, ci = h("canvas", { cls: "sk-ci", role: "img", "aria-label": "CI runs over time" }), tip = h("div", { cls: "faint sk-citip" });
      var el = h("div", { cls: "sk-grid" },
        h("section", { cls: "sc-card sk-wide" }, h("div", { cls: "sc-h", text: "CI · LAST " + d.runs.length + " RUNS" }), ci, tip),
        h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "OPEN PULL REQUESTS · " + d.pulls.length }), d.pulls.length ? d.pulls.map(function (p) { return h("div", { cls: "sk-row" }, h("span", { cls: "mono sk-num", text: "#" + p.number }), h("div", null, h("b", { text: p.title }), h("span", { cls: "faint", text: p.branch + " · " + p.author + " · " + ago(p.updated) })), p.draft ? h("span", { cls: "sk-tag", text: "draft" }) : null); }) : h("p", { cls: "faint", text: "None open." })),
        h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "COMMITS · " + d.defaultBranch.toUpperCase() + " AND BEYOND" }), d.commits.map(function (c) { return h("div", { cls: "sk-row" }, h("span", { cls: "mono sk-num", text: c.sha }), h("div", null, h("b", { text: c.message }), h("span", { cls: "faint", text: c.author + " · " + ago(c.at) }))); })));
      requestAnimationFrame(function () {
        var f = fit(ci), g = f.g, W = f.W, H = f.H, runs = d.runs.slice().reverse(); if (!runs.length) return;
        var t0 = Date.parse(runs[0].at), t1 = Date.now(), span = Math.max(1, t1 - t0), names = []; runs.forEach(function (r) { if (names.indexOf(r.name) < 0) names.push(r.name); });
        var row = Math.min(22, (H - 24) / names.length);
        names.forEach(function (nm, i) { g.fillStyle = "rgba(214,226,246,.5)"; g.font = "400 11px Inter, system-ui"; g.textAlign = "left"; g.fillText(nm, 0, 14 + i * row + row / 2); g.strokeStyle = "rgba(124,196,255,.06)"; g.beginPath(); g.moveTo(130, 10 + i * row + row / 2); g.lineTo(W, 10 + i * row + row / 2); g.stroke(); });
        runs.forEach(function (r) { var i = names.indexOf(r.name), x = 130 + (W - 140) * (Date.parse(r.at) - t0) / span, w = Math.max(3, (W - 140) * ((r.seconds || 0) * 1000) / span), c = r.status !== "completed" ? INFO : r.conclusion === "success" ? OK : r.conclusion === "failure" ? BAD : OFF; g.fillStyle = c; g.globalAlpha = 0.85; g.fillRect(x, 10 + i * row + row / 2 - 4, w, 8); g.globalAlpha = 1; });
        g.fillStyle = "rgba(214,226,246,.4)"; g.textAlign = "right"; g.fillText("now", W, H - 2); g.textAlign = "left"; g.fillText(ago(runs[0].at), 130, H - 2);
        var fails = d.runs.filter(function (r) { return r.conclusion === "failure"; }).length, done = d.runs.filter(function (r) { return r.status === "completed"; }).length; tip.textContent = done ? Math.round(100 * (done - fails) / done) + "% of the completed runs green · " + fails + " red" : "";
      });
      return el;
    }
    function cfPane() {
      var a = st.cf, acc = h("input", { cls: "jr-in", placeholder: "Cloudflare account id (32 hex)", "aria-label": "Cloudflare account id" }), tok = h("input", { cls: "jr-in", type: "password", placeholder: "API token: Workers Scripts Read, D1 Read", "aria-label": "Cloudflare API token", autocomplete: "off" });
      var setup = h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "CONNECT (READ ONLY)" }), h("div", { cls: "row", style: "gap:8px;flex-wrap:wrap" }, acc, ui("pick", "Save account", function () { call("settings.set", { cloudflare: { account: acc.value.trim().toLowerCase(), enabled: true } }, function () { load("cf"); }); }), tok, ui("pick", "Seal token (PIN and key)", function () { var v = tok.value; tok.value = ""; call("settings.seal_secret", { name: "purser-cloudflare", value: v }, function () { load("cf"); }); })), h("p", { cls: "faint", text: "Make the token in Cloudflare with only Workers Scripts: Read and D1: Read. It is sealed to the TPM and never shown again." }));
      if (!a) return h("p", { cls: "faint", text: "Reading Cloudflare…" }); if (!a.ok) return h("div", null, refusal(a), setup);
      var d = a.data, maxB = Math.max.apply(null, d.d1.map(function (x) { return x.bytes || 0; }).concat([1]));
      return h("div", { cls: "sk-grid" },
        h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "WORKERS · " + d.scripts.length }), d.scripts.map(function (s) { return h("div", { cls: "sk-worker" }, h("div", { cls: "row", style: "justify-content:space-between" }, h("b", { cls: "mono", text: s.name }), h("span", { cls: "faint", text: "changed " + ago(s.modified) })), s.deployments === null ? h("span", { cls: "faint", text: "deployments not readable with this token" }) : h("div", { cls: "sk-deps" }, s.deployments.map(function (x, i) { return h("div", { cls: "sk-dep" + (i === 0 ? " live" : "") }, h("i"), h("span", { text: ago(x.at) }), h("span", { cls: "faint", text: x.source + " · " + x.versions.map(function (v) { return v.percent + "%"; }).join(" / ") })); }))); })),
        h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "D1 DATABASES · " + d.d1.length }), d.d1.map(function (x) { var s = h("s"); s.style.width = (100 * (x.bytes || 0) / maxB) + "%"; return h("div", { cls: "sk-d1" }, h("div", { cls: "row", style: "justify-content:space-between" }, h("b", { cls: "mono", text: x.name }), h("span", { cls: "faint", text: x.version })), h("i", null, s), h("span", { cls: "faint", text: bytes(x.bytes) + " · " + (x.tables === null ? "?" : x.tables) + " tables · since " + x.created.slice(0, 10) })); })),
        setup);
    }
    function dbPane() {
      var a = st.db; if (!a) return h("p", { cls: "faint", text: "Reading the migrations…" }); if (!a.ok) return refusal(a);
      var d = a.data, ten = d.tables.filter(function (t) { return t.tenant; }).length, q = h("input", { cls: "jr-in", placeholder: "Find a table or column", "aria-label": "Find a table or column" }), list = h("div", { cls: "sk-tables" }), detail = h("div", { cls: "sk-detail" }), graph = h("canvas", { cls: "sk-graph", role: "img", "aria-label": "Tables and their references" }), pick = null;
      var live = st.cf && st.cf.ok && st.cf.data.d1[0] ? st.cf.data.d1[0] : null;
      var show = function (t) { pick = t; detail.textContent = ""; detail.appendChild(h("div", null, h("h2", { cls: "mono", text: t.name }), h("p", { cls: "faint", text: "made in " + t.created + (t.tenant ? " · carries tenant_id: every query is scoped by it" : " · no tenant_id") }))); var tb = h("table", { cls: "nt-table" }, h("tr", null, ["Column", "Type", "", "Added in"].map(function (x) { return h("th", { text: x }); }))); t.columns.forEach(function (c) { var ref = t.refs.filter(function (r) { return r.column === c.name; })[0]; tb.appendChild(h("tr", { cls: c.name === "tenant_id" ? "sk-ten" : "" }, h("td", { cls: "mono" }, c.name, t.pk.indexOf(c.name) >= 0 ? h("span", { cls: "sk-pk", text: "PK" }) : null), h("td", { cls: "mono faint", text: c.type }), h("td", { cls: "faint", text: (c.notNull ? "not null" : "") + (ref ? " → " + ref.table : "") }), h("td", { cls: "faint mono", text: t.added[c.name] || "" }))); }); detail.appendChild(tb); if (t.indexes.length) detail.appendChild(h("p", { cls: "faint mono", text: "indexes: " + t.indexes.join(", ") })); drawGraph(); };
      var paintList = function () { var v = q.value.toLowerCase(); list.textContent = ""; d.tables.filter(function (t) { return !v || t.name.indexOf(v) >= 0 || t.columns.some(function (c) { return c.name.indexOf(v) >= 0; }); }).forEach(function (t) { list.appendChild(ui("pick", [h("span", { cls: "mono", text: t.name }), h("em", { text: t.columns.length + "" }), t.tenant ? h("i", { cls: "sk-tdot", title: "tenant_id" }) : null], function () { show(t); }, { cls: "sk-t" + (pick === t ? " on" : "") })); }); };
      function drawGraph() {
        var f = fit(graph), g = f.g, W = f.W, H = f.H, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 30, n = d.tables.length, pos = {}; g.clearRect(0, 0, W, H);
        d.tables.forEach(function (t, i) { var a = -Math.PI / 2 + Math.PI * 2 * i / n; pos[t.name] = t.name === "tenants" ? [cx, cy] : [cx + Math.cos(a) * R, cy + Math.sin(a) * R]; });
        d.tables.forEach(function (t) { t.refs.forEach(function (r) { var p = pos[t.name], q2 = pos[r.table]; if (!p || !q2) return; var hot = pick && (pick.name === t.name || pick.name === r.table); g.strokeStyle = hot ? "rgba(124,196,255,.8)" : r.table === "tenants" ? "rgba(45,212,191,.12)" : "rgba(124,196,255,.18)"; g.lineWidth = hot ? 1.4 : 0.8; g.beginPath(); g.moveTo(p[0], p[1]); g.quadraticCurveTo(cx, cy, q2[0], q2[1]); g.stroke(); }); });
        d.tables.forEach(function (t) { var p = pos[t.name], on = pick && pick.name === t.name; g.fillStyle = t.tenant ? "#2dd4bf" : "#7cc4ff"; g.beginPath(); g.arc(p[0], p[1], on ? 5 : t.name === "tenants" ? 7 : 3, 0, Math.PI * 2); g.fill(); if (on || t.name === "tenants") { g.fillStyle = "#edf3ff"; g.font = "400 11px ui-monospace, monospace"; g.textAlign = "center"; g.fillText(t.name, p[0], p[1] - 10); } });
      }
      q.addEventListener("input", paintList);
      var el = h("div", { cls: "sk-grid" },
        h("section", { cls: "sc-card sk-wide" }, h("div", { cls: "sk-dbhead" }, [["Tables", d.tables.length], ["Migrations", d.migrations], ["With tenant_id", ten + " of " + d.tables.length], ["Live in D1", live ? (live.tables === null ? "?" : live.tables) + " tables · " + bytes(live.bytes) : "not read"]].map(function (x) { return h("div", null, h("span", { text: x[0] }), h("b", { text: String(x[1]) })); })), h("p", { cls: "faint", text: "From " + d.dir + ". D1 also counts its own tables (d1_migrations, _cf_*), so its count is a few higher." })),
        h("section", { cls: "sc-card" }, q, list), h("section", { cls: "sc-card" }, graph, detail));
      paintList(); requestAnimationFrame(function () { show(d.tables.filter(function (t) { return t.name === "invoices"; })[0] || d.tables[0]); paintList(); });
      return el;
    }
    function termPane() {
      var el = h("div", { cls: "sk-grid" }), cmds = h("div", { cls: "sk-cmds" });
      el.appendChild(h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "TERMINAL" }), h("div", { cls: "row", style: "gap:10px" }, ui("pick", [k.icon("play"), "Open in home"], function () { call("terminal.open", { where: "home" }); }, { cls: "sc-run" }), ui("pick", "Open in the repository", function () { call("terminal.open", { where: "repo" }); }, { cls: "sc-ghost" }), ui("pick", "Claude Code in the repository", function () { call("terminal.open", { where: "repo", claude: true }); }, { cls: "sc-ghost" })), h("p", { cls: "faint", text: "Purser Terminal, the image's terminal. Claude Code runs there with your sealed Claude key (purser-claude), as you, in that folder; it never approves or pays. Anything that changes the system still asks for run0 and your key." })));
      el.appendChild(h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "PURSER'S COMMANDS ON THIS MACHINE" }), cmds));
      call("stack.commands", {}, function (r) { if (!r || !r.ok) return; var d = r.data; cmds.textContent = ""; if (!d.repo) cmds.appendChild(h("div", { cls: "sk-clone" }, h("b", { text: "The repository is not cloned yet: Pilot, Knowledge and the database's schema read it." }), h("code", { text: d.clone }), ui("pick", "Copy", function () { if (navigator.clipboard) navigator.clipboard.writeText(d.clone).catch(function () {}); }, { cls: "sc-ghost" }))); d.commands.forEach(function (c) { cmds.appendChild(h("div", { cls: "sk-cmd" }, h("code", { text: c }), ui("pick", "Copy", function () { if (navigator.clipboard) navigator.clipboard.writeText(c).catch(function () {}); }, { cls: "sc-ghost" }))); }); });
      return el;
    }
    var PANES = [["github", "GitHub", ghPane], ["cloudflare", "Cloudflare", cfPane], ["database", "Database", dbPane], ["terminal", "Terminal", termPane]];
    function paint() { tabs.textContent = ""; PANES.forEach(function (p) { tabs.appendChild(ui("pick", p[1], function () { tab = p[0]; paint(); }, { cls: "sk-tab" + (tab === p[0] ? " on" : "") })); }); pane.textContent = ""; pane.appendChild(PANES.filter(function (p) { return p[0] === tab; })[0][2]()); }
    function load(which) { var map2 = { gh: "stack.github", cf: "stack.cloudflare", db: "stack.schema" }; (which ? [which] : ["gh", "cf", "db"]).forEach(function (w) { k.peek(map2[w], {}, function (r) { st[w] = r || { ok: false, message: "no answer" }; if (tab === { gh: "github", cf: "cloudflare", db: "database" }[w] || (w === "cf" && tab === "database")) paint(); }); }); }
    paint(); load(); requestAnimationFrame(frame);
  }
  window.PurserStack = { mount: mount };
})();
