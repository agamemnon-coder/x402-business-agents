// Purser Brain, the living graph (BRAIN.md, "Graph" and "System"): every note a point, every link a line, laid out by
// a force simulation that keeps breathing; with System on, Purser OS itself joins it (the OS, its apps, defences, keys,
// Sentinel and its detectors, findings, agents, spaces) and what happens moves along the lines:
//   - Sentinel's sweep: a light-blue pulse from Sentinel to each detector, round after round;
//   - an agent's write: an amber pulse from the agent to a note it wrote in the last two weeks, a ring where it lands;
//   - a finding: red pulses from the finding up to the OS, and a red ring that breathes on everything it lit;
//   - the OS's heartbeat to its apps, and faint packets of light along the notes' own links.
// The look is the website's network ground (src/ui/netGlobe.ts): navy, a dotted field, light-blue lines, packets of light.
// Detail that keeps 120 Hz (level of detail):
//   - one screen position per node per frame; what is off screen is culled (nodes, links, labels, packets);
//   - links batched by weight (a link both ways, and the neighbours both ends share, weigh more) into three paths;
//     points batched by colour into one path each; glows only while few points are on screen, or for the lit ones;
//   - zoomed out, each space is a cluster with its name; zoomed in, the notes are named; lit links carry their label;
//   - the simulation slows once it has settled, the loop pauses while the page is hidden, and the work per frame
//     shrinks when frames run long (the budget), grows back when they are quick again.
// Search lights the matches and steps through them; focus keeps a node and its neighbours (1 to 3 steps), dims the rest.
// Keys on the canvas: + and - zoom, the arrows pan, 0 fits, n / N step through matches, Enter opens, Escape clears.
// Under reduced motion the layout is computed once and drawn still: no packet, no drift; every action redraws once.
// Canvas only, built from data (no markup strings, Trusted Types); the names drawn are text, never parsed.
/* global document, window, requestAnimationFrame, cancelAnimationFrame, setTimeout */
"use strict";
(function () {
  var KIND = { os: "#ffffff", app: "#7cc4ff", vault: "#f0b45a", key: "#f0b45a", sentinel: "#5eead4", detector: "#5eead4", finding: "#ff6b70", agent: "#f59f6b", space: "#a9d4ff", defence: "#9fe3c3", task: "#c6e2ff", repo: "#e6efff", area: "#9ad0ff", site: "#7ee0b5", page: "#7ee0b5" };
  var MAJOR = { os: 4, sentinel: 3, agent: 3, repo: 3, site: 3, vault: 2, space: 2, finding: 3 };
  var OUTCOME = { done: "#8ef0a0", refused: "#f0b45a", failed: "#ff6b70", started: "#7cc4ff" };
  var LEVEL = { bad: "#ff6b70", warn: "#f0b45a" };
  var HUB_R = { os: 11, app: 6.5, vault: 6, sentinel: 8, space: 7, agent: 6.5, key: 3.5, detector: 3, finding: 4.5, defence: 4, task: 3.2, repo: 8, area: 5, site: 8, page: 3.5 };
  var LINE = "124,196,255";
  var FOOT = 40;

  function hash(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; }
  function words(s) { return String(s || "").toLowerCase().split(/\s+/).filter(Boolean); }

  function create(canvas, o) {
    var nodes = [], hubs = [], byId = {}, edges = [], writes = [], flows = [], runs = [], pulses = [], rings = [], groups = [];
    var alpha = 1, raf = 0, last = 0, running = false, hidden = null, selected = null, trail = {}, hover = null, marks = {};
    var seen = false, cam = { x: 0, y: 0, k: 1, auto: true, tx: 0, ty: 0, tk: 1 }, sprites = {}, spawn = { sweep: 0, beat: 0, write: 0, find: 0, talk: 0, flow: 0.5, run: 1, site: 2, repo: 3 };
    var ctx = canvas.getContext("2d"), W = 0, H = 0, dpr = 1, frameNo = 0, dotField = null;
    var layers = { clusters: true, labels: true, edgeLabels: true, time: true, minimap: true, hud: true };
    var matches = [], matchSet = null, matchAt = -1, focusSet = null, focusDepth = 0, newest = "";
    var budget = 1, slow = 0, fps = 0, drawn = { nodes: 0, edges: 0 }, lod = "overview";
    var flowLabel = {}, byDeg = [];

    function set(data) {
      var old = byId; nodes = []; byId = {}; edges = []; pulses = []; rings = []; newest = "";
      data.nodes.forEach(function (d) {
        var p = old[d.id], a = hash(d.id) * 6.2832, rr = 40 + hash(d.id + "r") * Math.sqrt(data.nodes.length) * 14;
        var n = { id: d.id, label: String(d.label || d.id), group: d.group || null, kind: d.kind || "note", level: d.level || "ok", colour: d.colour || KIND[d.kind] || "#9fb4d6", deg: 0, r: 0, sys: !!d.kind,
          date: typeof d.date === "string" ? d.date : null, status: d.status || "current", untrusted: d.untrusted || null, low: d.label ? words(d.label).join(" ") : String(d.id).toLowerCase(),
          x: p ? p.x : (d.kind === "os" ? 0 : Math.cos(a) * rr), y: p ? p.y : (d.kind === "os" ? 0 : Math.sin(a) * rr), vx: 0, vy: 0, fixed: false, px: 0, py: 0, on: false, nb: [] };
        if (n.date && n.date > newest) newest = n.date;
        nodes.push(n); byId[d.id] = n;
      });
      // Links: one per pair; a link written both ways weighs 2; neighbours both ends share add to it (up to 3).
      var pair = {};
      data.edges.forEach(function (e) {
        var a = byId[e[0]], b = byId[e[1]]; if (!a || !b || a === b) return;
        var key = a.id < b.id ? a.id + "\u0000" + b.id : b.id + "\u0000" + a.id, was = pair[key];
        if (was) { if (was.a === b) { was.mutual = true; } return; }
        var ed = { a: a, b: b, w: 1, mutual: false, label: typeof e[2] === "string" ? e[2] : null };
        pair[key] = ed; edges.push(ed); a.deg++; b.deg++; a.nb.push(b); b.nb.push(a);
      });
      edges.forEach(function (ed) {
        var shared = 0, small = ed.a.nb.length < ed.b.nb.length ? ed.a : ed.b, other = small === ed.a ? ed.b : ed.a;
        if (small.nb.length < 200) { var mark = {}; other.nb.forEach(function (x) { mark[x.id] = 1; }); small.nb.forEach(function (x) { if (mark[x.id]) shared++; }); }
        ed.w = 1 + (ed.mutual ? 1 : 0) + Math.min(3, shared); ed.shared = shared;
      });
      writes = (data.writes || []).filter(function (w) { return byId[w[0]] && byId[w[1]]; });
      flows = (data.flows || []).filter(function (f) { return byId[f.from] && byId[f.to]; });
      flowLabel = {}; flows.forEach(function (f) { flowLabel[f.from + "\u0000" + f.to] = String(f.data || ""); });
      runs = (data.runs || []).filter(function (r) { return byId[r.agent] && byId[r.task]; });
      hubs = nodes.filter(function (n) { return n.sys; });
      nodes.forEach(function (n) { n.r = n.sys ? (HUB_R[n.kind] || 4) : Math.min(9, 1.4 + Math.sqrt(n.deg) * 0.75); n.age = n.date && newest ? monthsBetween(n.date, newest) : null; });
      byDeg = nodes.filter(function (n) { return !n.sys; }).sort(function (x, y) { return y.deg - x.deg; });
      regroup();
      if (matchSet) search(lastQuery);
      if (focusSet && selected) focusOn(selected, focusDepth);
      alpha = 1; cam.auto = true;
      if (o.reduced) { for (var i = 0; i < 320; i++) step(); regroup(); fit(1); draw(); } else start();
    }

    // ---- clusters: each space's notes, their middle and spread, kept fresh every few frames ---------------------------
    function regroup() {
      var by = {};
      nodes.forEach(function (n) { if (n.sys || !n.group || !visible(n)) return; var g = by[n.group] || (by[n.group] = { name: n.group, x: 0, y: 0, n: 0, r: 0, colour: n.colour }); g.x += n.x; g.y += n.y; g.n++; });
      groups = Object.keys(by).map(function (k) { var g = by[k]; g.x /= g.n; g.y /= g.n; return g; });
      nodes.forEach(function (n) { var g = !n.sys && n.group && by[n.group]; if (g) { var d = Math.sqrt((n.x - g.x) * (n.x - g.x) + (n.y - g.y) * (n.y - g.y)); if (d > g.r) g.r = d; } });
      groups.sort(function (a, b) { return b.n - a.n; });
    }

    // ---- the simulation: repulsion through a grid of cells, springs on links, a pull to the centre -----------------------
    var CELL = 70;
    function step() {
      var grid = {}, i, n;
      for (i = 0; i < nodes.length; i++) { n = nodes[i]; var key = Math.floor(n.x / CELL) + ":" + Math.floor(n.y / CELL); (grid[key] || (grid[key] = [])).push(n); }
      for (i = 0; i < nodes.length; i++) {
        n = nodes[i]; var cx = Math.floor(n.x / CELL), cy = Math.floor(n.y / CELL);
        for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) {
          var cell = grid[(cx + dx) + ":" + (cy + dy)]; if (!cell) continue;
          for (var j = 0; j < cell.length; j++) {
            var m = cell[j]; if (m === n) continue;
            var ex = n.x - m.x, ey = n.y - m.y, d2 = ex * ex + ey * ey + 0.01; if (d2 > CELL * CELL) continue;
            var f = (n.sys || m.sys ? 900 : 260) / d2 * alpha; n.vx += ex * f; n.vy += ey * f;
          }
        }
        n.vx -= n.x * 0.0035 * alpha * (n.sys ? 2 : 1); n.vy -= n.y * 0.0035 * alpha * (n.sys ? 2 : 1);
      }
      // The system's own parts push each other apart from afar, so the spaces, Sentinel and the OS find their places.
      for (i = 0; i < hubs.length; i++) for (var h2 = i + 1; h2 < hubs.length; h2++) {
        var p = hubs[i], q = hubs[h2], hx = p.x - q.x, hy = p.y - q.y, hd = hx * hx + hy * hy + 1, big = (p.kind === "space" || p.kind === "os" || p.kind === "sentinel") && (q.kind === "space" || q.kind === "os" || q.kind === "sentinel");
        var hf = Math.min(2, (big ? 90000 : 7000) / hd) * alpha, sq = Math.sqrt(hd); p.vx += hx / sq * hf; p.vy += hy / sq * hf; q.vx -= hx / sq * hf; q.vy -= hy / sq * hf;
      }
      for (i = 0; i < edges.length; i++) {
        var a = edges[i].a, b = edges[i].b, lx = b.x - a.x, ly = b.y - a.y, d = Math.sqrt(lx * lx + ly * ly) + 0.01;
        // A link across two spaces pulls gently, so each space gathers into its own cluster; a heavier link pulls closer.
        var across = !a.sys && !b.sys && a.group !== b.group;
        var want = a.sys && b.sys ? 90 : a.sys || b.sys ? 40 : across ? 70 : 24 / Math.sqrt(edges[i].w), k = (d - want) / d * (across ? 0.012 : 0.05) * alpha;
        var wa = a.sys && !b.sys ? 0.15 : 1, wb = b.sys && !a.sys ? 0.15 : 1;
        a.vx += lx * k * wa; a.vy += ly * k * wa; b.vx -= lx * k * wb; b.vy -= ly * k * wb;
      }
      for (i = 0; i < nodes.length; i++) { n = nodes[i]; if (n.fixed) { n.vx = n.vy = 0; continue; } n.vx *= 0.82; n.vy *= 0.82; n.x += Math.max(-30, Math.min(30, n.vx)); n.y += Math.max(-30, Math.min(30, n.vy)); }
      alpha = Math.max(0.035, alpha * 0.985);
    }

    // ---- the camera follows the graph until the owner pans or zooms --------------------------------------------------------
    function fit(t) {
      if (!cam.auto || !nodes.length) return;
      measure(); if (W < 80 || H < 120) return; // not on the page yet (hidden): fit once it has a size
      var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      nodes.forEach(function (n) { if (visible(n)) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); } });
      if (x0 > x1) return;
      var k = Math.min((W - 60) / Math.max(40, x1 - x0), (H - 90) / Math.max(40, y1 - y0));
      cam.fitK = k; cam.k += (k - cam.k) * t; cam.x += ((x0 + x1) / 2 - cam.x) * t; cam.y += ((y0 + y1) / 2 - cam.y) * t;
    }
    /** Off the automatic fit, the camera eases to its target (a zoom, a pan, a focus) by the clock. */
    function glide(dt) { if (cam.auto) { cam.tx = cam.x; cam.ty = cam.y; cam.tk = cam.k; return; } var c = 1 - Math.exp(-dt * 9); cam.x += (cam.tx - cam.x) * c; cam.y += (cam.ty - cam.y) * c; cam.k += (cam.tk - cam.k) * c; }
    function aim(x, y, k) { cam.auto = false; cam.tx = x; cam.ty = y; cam.tk = Math.max(0.05, Math.min(12, k)); if (o.reduced) { cam.x = x; cam.y = y; cam.k = cam.tk; draw(); } }
    function hold() { if (cam.auto) { cam.tx = cam.x; cam.ty = cam.y; cam.tk = cam.k; } }
    function sx(n) { return W / 2 + (n.x - cam.x) * cam.k; }
    function sy(n) { return (H - FOOT) / 2 + (n.y - cam.y) * cam.k; }
    function visible(n) { return !hidden || n.sys || hidden(n.id); }
    /** How lit a node is: the pointed or selected one and its trail full, a search's or a focus's others dimmed. */
    function dimmed(n, lit) {
      if (focusSet && !focusSet[n.id]) return 2;
      if (matchSet && !matchSet[n.id] && n.id !== lit) return 1;
      return lit && n.id !== lit && trail[n.id] === undefined ? 1 : 0;
    }

    function sprite(col, r) {
      var key = col + r; if (sprites[key]) return sprites[key];
      var s = document.createElement("canvas"), m = Math.ceil(r * 7) + 2; s.width = s.height = m;
      var c = s.getContext("2d"), g = c.createRadialGradient(m / 2, m / 2, 0, m / 2, m / 2, m / 2);
      g.addColorStop(0, rgba(col, 0.55)); g.addColorStop(0.25, rgba(col, 0.18)); g.addColorStop(1, rgba(col, 0));
      c.fillStyle = g; c.fillRect(0, 0, m, m); sprites[key] = s; return s;
    }
    function rgba(hex, a) { var v = parseInt(String(hex).slice(1), 16); return "rgba(" + (v >> 16) + "," + ((v >> 8) & 255) + "," + (v & 255) + "," + a + ")"; }
    /** The dotted ground, drawn once into a tile and laid as a pattern. */
    function ground() {
      if (dotField) return dotField;
      var s = document.createElement("canvas"); s.width = s.height = 22;
      var c = s.getContext("2d"); c.fillStyle = "rgba(" + LINE + ",0.16)"; c.beginPath(); c.arc(11, 11, 0.8, 0, 6.2832); c.fill();
      dotField = ctx.createPattern(s, "repeat"); return dotField;
    }

    // ---- what moves along the lines --------------------------------------------------------------------------------------------
    function pulse(a, b, col, speed, then, delay) { if (pulses.length < 500 * budget) pulses.push({ a: a, b: b, t: -(delay || 0) * speed, col: col, v: speed, then: then }); }
    function spawnAll(dt) {
      for (var k0 in spawn) spawn[k0] -= dt;
      // The agents' own pipeline, one hand-off after the other: invoice fields, a checked proposal, a coded bill, the terms.
      if (flows.length && spawn.flow <= 0) { spawn.flow = 2.6; flows.forEach(function (f, i) { pulse(byId[f.from], byId[f.to], "#e3eeff", 0.9, null, i * 0.22); }); }
      // What they did: the audit log's runs, newest first, each in the colour of how it ended, a ring on its task.
      if (runs.length && spawn.run <= 0) { spawn.run = 3; runs.slice(0, 8).forEach(function (r, i) { pulse(byId[r.agent], byId[r.task], OUTCOME[r.outcome] || "#ffffff", 0.8, function (n) { rings.push({ n: n, t: 0, col: OUTCOME[r.outcome] || "#ffffff" }); }, i * 0.35); }); }
      var SITE = byId["sys:site"], REPO = byId["sys:repo"];
      if (SITE && spawn.site <= 0) { spawn.site = 4.2; edges.forEach(function (e) { if (e.a === SITE) pulse(SITE, e.b, "#7ee0b5", 0.75, null, hash(e.b.id) * 0.8); }); }
      if (REPO && spawn.repo <= 0) { spawn.repo = 5; edges.forEach(function (e) { if (e.a === REPO) pulse(REPO, e.b, "#e6efff", 0.6, null, hash(e.b.id)); }); }
      var S = byId["sys:sentinel"], OS = byId["sys:os"];
      if (S && spawn.sweep <= 0) { spawn.sweep = 2.2; edges.forEach(function (e) { if (e.a === S && e.b.kind === "detector") pulse(S, e.b, "#7cc4ff", 0.9 + hash(e.b.id) * 0.5); }); }
      if (OS && spawn.beat <= 0) { spawn.beat = 3.4; edges.forEach(function (e) { if (e.a === OS) pulse(OS, e.b, "#ffffff", 0.7); }); }
      if (writes.length && spawn.write <= 0) { spawn.write = 0.45; var w = writes[Math.floor(Math.random() * writes.length)]; pulse(byId[w[0]], byId[w[1]], "#f59f6b", 0.8, function (n) { rings.push({ n: n, t: 0, col: "#f59f6b" }); }); }
      if (spawn.find <= 0) { spawn.find = 1.8; nodes.forEach(function (n) { if (n.kind === "finding") climb(n); }); }
      // Packets of light along the notes' own links: fewer when the budget is tight, only between points on screen.
      if (spawn.talk <= 0 && edges.length) {
        spawn.talk = 0.08 / budget;
        for (var k = 0; k < 3; k++) { var e = edges[Math.floor(Math.random() * edges.length)]; if (!e.a.sys && !e.b.sys && (e.a.on || e.b.on)) pulse(e.a, e.b, "#a9d4ff", 0.6 + Math.random() * 0.6); }
      }
    }
    // A finding's alarm climbs to the OS: finding -> its detector -> Sentinel -> Security -> the OS.
    function climb(n) {
      var up = null; edges.forEach(function (e) { if (e.b === n && e.a.sys) up = e.a; });
      if (up) pulse(n, up, "#ff6b70", 1.4, function (m) { if (m.kind !== "os") climb(m); else rings.push({ n: m, t: 0, col: "#ff6b70" }); });
    }

    // ---- drawing ----------------------------------------------------------------------------------------------------------------
    function place() {
      var M = 40, i, n, cnt = 0;
      for (i = 0; i < nodes.length; i++) { n = nodes[i]; n.px = sx(n); n.py = sy(n); n.on = visible(n) && n.px > -M && n.px < W + M && n.py > -M && n.py < H + M; if (n.on) cnt++; }
      return cnt;
    }
    function draw() {
      measure(); if (W < 2 || H < 2 || !(cam.k > 0)) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // The ground: navy, a glow of light blue up high, the dotted field.
      ctx.fillStyle = "#020814"; ctx.fillRect(0, 0, W, H);
      var bg = ctx.createRadialGradient(W * 0.7, H * 0.1, 0, W * 0.7, H * 0.1, Math.max(W, H) * 0.8); bg.addColorStop(0, "rgba(79,166,255,.14)"); bg.addColorStop(1, "rgba(2,8,20,0)"); ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
      var dots = ground(); if (dots) { ctx.fillStyle = dots; ctx.fillRect(0, 0, W, H); }
      var lit = hover || selected, i, n, onScreen = place(), fitK = cam.fitK || cam.k;
      lod = cam.auto ? "overview" : cam.k > fitK * 1.7 ? "detail" : cam.k > fitK * 1.15 ? "middle" : "overview";
      // Clusters under everything: a soft halo per space, its name when zoomed out.
      if (layers.clusters && groups.length > 1) {
        for (i = 0; i < groups.length; i++) {
          var g = groups[i], gx = W / 2 + (g.x - cam.x) * cam.k, gy = (H - FOOT) / 2 + (g.y - cam.y) * cam.k, gr = Math.max(18, g.r * cam.k * 0.9);
          if (!isFinite(gx + gy + gr) || gx + gr < 0 || gx - gr > W || gy + gr < 0 || gy - gr > H) continue;
          var hg = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr); hg.addColorStop(0, rgba(g.colour, 0.07)); hg.addColorStop(1, rgba(g.colour, 0));
          ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(gx, gy, gr, 0, 6.2832); ctx.fill();
        }
      }
      // Links in three paths by weight; a link with both ends off screen is not drawn. Over the budget, the lightest
      // links between unlit points thin out (the same ones each frame, by their hash), never the lit ones.
      var cap = Math.round(9000 * budget), thin = edges.length > cap ? cap / edges.length : 1, ne = 0;
      var paths = [[], [], []];
      for (i = 0; i < edges.length; i++) {
        var e = edges[i], a = e.a, b = e.b; if (!visible(a) || !visible(b) || (!a.on && !b.on)) continue;
        if (focusSet && (!focusSet[a.id] || !focusSet[b.id])) continue;
        if (thin < 1 && e.w === 1 && hash(a.id + b.id) > thin) continue;
        paths[e.w >= 3 ? 2 : e.w - 1].push(e); ne++;
      }
      var base = Math.max(0.06, Math.min(0.26, 900 / Math.max(1, ne)));
      [[0.6, base], [1, base * 1.5], [1.6, base * 2.1]].forEach(function (st, pi) {
        var list = paths[pi]; if (!list.length) return;
        ctx.lineWidth = st[0]; ctx.strokeStyle = "rgba(" + LINE + "," + Math.min(0.55, st[1]) + ")"; ctx.beginPath();
        for (var j = 0; j < list.length; j++) { ctx.moveTo(list[j].a.px, list[j].a.py); ctx.lineTo(list[j].b.px, list[j].b.py); }
        ctx.stroke();
      });
      drawn.edges = ne;
      var litEdges = [];
      if (lit) {
        for (i = 0; i < edges.length; i++) { var c = edges[i]; if ((c.a.id === lit || c.b.id === lit || (trail[c.a.id] !== undefined && trail[c.b.id] !== undefined)) && visible(c.a) && visible(c.b) && (c.a.on || c.b.on)) litEdges.push(c); }
        ctx.lineWidth = 1.3; ctx.strokeStyle = "rgba(214,236,255,.8)"; ctx.beginPath();
        litEdges.forEach(function (x) { ctx.moveTo(x.a.px, x.a.py); ctx.lineTo(x.b.px, x.b.py); });
        ctx.stroke();
      }
      // Glows only while few points are on screen (or for the lit, the matched, the system's own parts).
      var glowAll = onScreen < 1400 * budget;
      ctx.globalCompositeOperation = "lighter";
      for (i = 0; i < nodes.length; i++) {
        n = nodes[i]; if (!n.on) continue; var dm = dimmed(n, lit);
        if (dm === 2 || (!glowAll && !n.sys && n.id !== lit && !(matchSet && matchSet[n.id]))) continue;
        var rad = n.r * Math.sqrt(cam.k), ri = Math.max(2, Math.round(rad)), sp = sprite(n.colour, ri), m = sp.width * rad / ri;
        ctx.globalAlpha = dm ? 0.3 : 0.9; ctx.drawImage(sp, n.px - m / 2, n.py - m / 2, m, m);
      }
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
      // Points: one path per colour (and per dim level), so a thousand points are a handful of fills.
      var batch = {}, keys = [];
      for (i = 0; i < nodes.length; i++) {
        n = nodes[i]; if (!n.on) continue; var dl = dimmed(n, lit);
        var rr = Math.max(0.9, n.r * Math.sqrt(cam.k) * 0.55);
        var age = layers.time && n.age !== null && !n.sys ? Math.max(0.55, 1 - n.age / 36) : 1;
        var al = dl === 2 ? 0.12 : dl ? 0.42 : n.status === "superseded" ? 0.45 : age;
        var key = n.colour + "|" + al.toFixed(2);
        if (!batch[key]) { batch[key] = { col: n.colour, a: al, pts: [] }; keys.push(key); }
        batch[key].pts.push(n.px, n.py, rr);
      }
      keys.forEach(function (k2) { var bt = batch[k2]; ctx.fillStyle = rgba(bt.col, bt.a); ctx.beginPath(); for (var j = 0; j < bt.pts.length; j += 3) { ctx.moveTo(bt.pts[j] + bt.pts[j + 2], bt.pts[j + 1]); ctx.arc(bt.pts[j], bt.pts[j + 1], bt.pts[j + 2], 0, 6.2832); } ctx.fill(); });
      drawn.nodes = onScreen;
      // Rings: a level (warn, bad) breathes; a note written by a model or from outside wears a broken ring (read as data);
      // a fresh note (the last two weeks of the record) a thin bright one; the matches of a search a light-blue one.
      for (i = 0; i < nodes.length; i++) {
        n = nodes[i]; if (!n.on || dimmed(n, lit) === 2) continue;
        var rq = Math.max(0.9, n.r * Math.sqrt(cam.k) * 0.55);
        if (n.level === "bad" || n.level === "warn") { var ph = o.reduced ? 0.5 : (Math.sin(last / 260 + hash(n.id) * 6) + 1) / 2; ctx.strokeStyle = rgba(LEVEL[n.level], 0.35 + 0.5 * ph); ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(n.px, n.py, rq + 3 + ph * 4, 0, 6.2832); ctx.stroke(); }
        if (lod !== "overview" && n.untrusted) { ctx.strokeStyle = "rgba(240,180,90,.85)"; ctx.lineWidth = 1; for (var s2 = 0; s2 < 4; s2++) { ctx.beginPath(); ctx.arc(n.px, n.py, rq + 2.5, s2 * 1.5708, s2 * 1.5708 + 0.9); ctx.stroke(); } }
        if (layers.time && lod !== "overview" && n.age !== null && n.age < 0.5) { ctx.strokeStyle = "rgba(230,244,255,.7)"; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.arc(n.px, n.py, rq + 1.6, 0, 6.2832); ctx.stroke(); }
        if (matchSet && matchSet[n.id]) { ctx.strokeStyle = n.id === matches[matchAt] ? "rgba(255,255,255,.95)" : "rgba(124,196,255,.9)"; ctx.lineWidth = n.id === matches[matchAt] ? 2 : 1.2; ctx.beginPath(); ctx.arc(n.px, n.py, rq + 4.5, 0, 6.2832); ctx.stroke(); }
      }
      // marks: the weak spots in their severity's colour, the dead zones in grey, each with a halo
      Object.keys(marks).forEach(function (id) {
        var mk = byId[id]; if (!mk || !mk.on) return;
        var ph2 = o.reduced ? 0.6 : (Math.sin(last / 320 + hash(id) * 6) + 1) / 2, rm = Math.max(4, mk.r * Math.sqrt(cam.k) * 0.55) + 5 + ph2 * 5;
        var gm = ctx.createRadialGradient(mk.px, mk.py, 0, mk.px, mk.py, rm * 2.2); gm.addColorStop(0, rgba(marks[id], 0.35)); gm.addColorStop(1, rgba(marks[id], 0));
        ctx.fillStyle = gm; ctx.beginPath(); ctx.arc(mk.px, mk.py, rm * 2.2, 0, 6.2832); ctx.fill();
        ctx.strokeStyle = rgba(marks[id], 0.9); ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(mk.px, mk.py, rm, 0, 6.2832); ctx.stroke();
      });
      // what moves: each packet a comet, a bright head and a tail that fades behind it along its line; off screen, skipped
      ctx.globalCompositeOperation = "lighter";
      pulses.forEach(function (p) {
        if (p.t < 0 || (!p.a.on && !p.b.on)) return;
        var ax = p.a.px, ay = p.a.py, dx = p.b.px - ax, dy = p.b.py - ay, t0 = Math.max(0, p.t - 0.16);
        var tg = ctx.createLinearGradient(ax + dx * t0, ay + dy * t0, ax + dx * p.t, ay + dy * p.t); tg.addColorStop(0, rgba(p.col, 0)); tg.addColorStop(1, rgba(p.col, 0.7));
        ctx.strokeStyle = tg; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(ax + dx * t0, ay + dy * t0); ctx.lineTo(ax + dx * p.t, ay + dy * p.t); ctx.stroke();
        var x = ax + dx * p.t, y = ay + dy * p.t, gs = sprite(p.col, 3), z = gs.width * 1.3; ctx.drawImage(gs, x - z / 2, y - z / 2, z, z); ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(x, y, 1.3, 0, 6.2832); ctx.fill();
      });
      rings.forEach(function (rg) { if (!rg.n.on) return; ctx.strokeStyle = rgba(rg.col, 1 - rg.t); ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(rg.n.px, rg.n.py, 3 + rg.t * 18, 0, 6.2832); ctx.stroke(); });
      ctx.globalCompositeOperation = "source-over";
      if (layers.edgeLabels && lit && litEdges.length && litEdges.length <= 28) edgeLabels(litEdges, lit);
      if (layers.labels) names(lit);
      if (layers.minimap && lod === "detail" && nodes.length > 1) minimap();
      if (layers.hud) hud();
    }
    // The canvas's box, kept from a ResizeObserver: the frame loop never reads the layout (only until it first has a size).
    var box = null;
    function rectOf() { if (box && box.width) return box; var first = !box, r = canvas.getBoundingClientRect(); if (window.ResizeObserver) { box = { width: r.width, height: r.height }; if (first) new window.ResizeObserver(function (es) { var b = es[es.length - 1].contentRect; box = { width: b.width, height: b.height }; }).observe(canvas); } return r; }
    function measure() { var r = rectOf(); dpr = window.devicePixelRatio || 1; if (Math.abs(r.width - W) > 1 || Math.abs(r.height - H) > 1) { W = r.width; H = r.height; canvas.width = Math.max(1, W * dpr); canvas.height = Math.max(1, H * dpr); if (cam.auto) fit(1); } }
    function monthsBetween(a, b) { return Math.abs((Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + (Number(b.slice(5, 7)) - Number(a.slice(5, 7))) + (Number(b.slice(8, 10) || 1) - Number(a.slice(8, 10) || 1)) / 30); }
    /** The label of each lit link at its middle: what flows along it, or how the notes link (both ways, shared). */
    function edgeLabels(list, lit) {
      ctx.font = "9.5px system-ui, sans-serif"; ctx.textAlign = "center";
      list.forEach(function (e) {
        var mx = (e.a.px + e.b.px) / 2, my = (e.a.py + e.b.py) / 2, len = Math.hypot(e.b.px - e.a.px, e.b.py - e.a.py); if (len < 60) return;
        var t = e.label || flowLabel[e.a.id + "\u0000" + e.b.id] || flowLabel[e.b.id + "\u0000" + e.a.id] || (e.a.sys || e.b.sys ? "" : e.mutual ? "both ways" + (e.shared ? " · " + e.shared + " shared" : "") : (e.a.id === lit ? "links to" : "linked from") + (e.shared ? " · " + e.shared + " shared" : ""));
        if (!t) return; t = t.length > 40 ? t.slice(0, 39) + "…" : t;
        var w = ctx.measureText(t).width + 8;
        ctx.fillStyle = "rgba(5,13,31,.86)"; ctx.fillRect(mx - w / 2, my - 7, w, 13);
        ctx.strokeStyle = "rgba(" + LINE + ",.35)"; ctx.lineWidth = 0.6; ctx.strokeRect(mx - w / 2, my - 7, w, 13);
        ctx.fillStyle = "rgba(198,226,255,.95)"; ctx.fillText(t, mx, my + 3);
        // a small arrow at the far end, to say which way the link was written
        if (!e.mutual) { var ux = (e.b.px - e.a.px) / len, uy = (e.b.py - e.a.py) / len, bx = e.b.px - ux * (e.b.r * Math.sqrt(cam.k) * 0.55 + 4), by = e.b.py - uy * (e.b.r * Math.sqrt(cam.k) * 0.55 + 4); ctx.fillStyle = "rgba(214,236,255,.85)"; ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx - ux * 6 - uy * 3, by - uy * 6 + ux * 3); ctx.lineTo(bx - ux * 6 + uy * 3, by - uy * 6 - ux * 3); ctx.fill(); }
      });
      ctx.textAlign = "left";
    }
    // names: zoomed out, the spaces' names over their clusters and the system's big parts; zoomed in, the notes too, the
    // most linked first where there is room; the pointed, selected, matched and focused always.
    function names(lit) {
      var near = {}, boxes = [];
      if (lit) edges.forEach(function (e) { if (e.a.id === lit) near[e.b.id] = 1; else if (e.b.id === lit) near[e.a.id] = 1; });
      ctx.font = "10.5px system-ui, sans-serif"; ctx.textAlign = "left";
      function put(t, x, y, fill, font) {
        if (font) ctx.font = font;
        var w = ctx.measureText(t).width, bx = [x, y - 10, x + w, y + 2];
        if (bx[2] > W - 4 || bx[1] < 14 || bx[3] > H - 48) return false;
        for (var j = 0; j < boxes.length; j++) { var b = boxes[j]; if (bx[0] < b[2] && b[0] < bx[2] && bx[1] < b[3] && b[1] < bx[3]) return false; }
        boxes.push(bx); ctx.fillStyle = fill; ctx.fillText(t, x, y); return true;
      }
      var must = nodes.filter(function (n) { return n.on && dimmed(n, lit) !== 2 && (n.id === lit || near[n.id] || trail[n.id] !== undefined || marks[n.id] || (matchSet && matchSet[n.id]) || (focusSet && focusSet[n.id])); });
      must.sort(function (a, b) { return (b.id === lit ? 9 : near[b.id] ? 5 : 0) - (a.id === lit ? 9 : near[a.id] ? 5 : 0); });
      must.forEach(function (n) { put(clip(n.label), n.px + n.r * 0.7 + 4, n.py + 3, n.id === lit || trail[n.id] !== undefined ? "rgba(240,248,255,.97)" : "rgba(198,226,255,.9)"); });
      if (layers.clusters && lod === "overview" && groups.length > 1) {
        groups.slice(0, 24).forEach(function (g) { var gx = W / 2 + (g.x - cam.x) * cam.k, gy = (H - FOOT) / 2 + (g.y - cam.y) * cam.k; var t = g.name + " · " + g.n; ctx.font = "600 11px system-ui, sans-serif"; var w = ctx.measureText(t).width; put(t, gx - w / 2, gy, rgba(g.colour, 0.95)); });
        ctx.font = "10.5px system-ui, sans-serif";
      }
      var big = nodes.filter(function (n) { return n.on && n.sys && dimmed(n, lit) !== 2 && (MAJOR[n.kind] || lod !== "overview" || n.kind === "finding"); });
      big.sort(function (a, b) { return (MAJOR[b.kind] || 0) - (MAJOR[a.kind] || 0); });
      big.forEach(function (n) { put(clip(n.label), n.px + n.r * 0.7 + 4, n.py + 3, n.kind === "finding" ? "rgba(255,150,160,.95)" : "rgba(225,236,255,.88)"); });
      if (lod === "overview" && layers.clusters && groups.length > 1) return;
      var room = Math.round((lod === "detail" ? 120 : 40) * budget);
      for (var i = 0, tried = 0; i < byDeg.length && tried < room; i++) { var n = byDeg[i]; if (!n.on) continue; var dm = dimmed(n, lit); if (dm === 2) continue; tried++; put(clip(n.label), n.px + n.r * 0.7 + 4, n.py + 3, dm ? "rgba(150,170,205,.45)" : "rgba(175,195,228,.7)"); }
    }
    function clip(t) { return t.length > 34 ? t.slice(0, 33) + "…" : t; }
    /** Zoomed in: a small map of the whole in the corner, with the part on screen framed. */
    function minimap() {
      var mw = 150, mh = 96, mx = W - mw - 12, my = H - FOOT - mh - 14, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, i, n;
      for (i = 0; i < nodes.length; i++) { n = nodes[i]; if (!visible(n)) continue; if (n.x < x0) x0 = n.x; if (n.x > x1) x1 = n.x; if (n.y < y0) y0 = n.y; if (n.y > y1) y1 = n.y; }
      if (x0 >= x1 || y0 >= y1) return;
      var s = Math.min((mw - 8) / (x1 - x0), (mh - 8) / (y1 - y0)), ox = mx + (mw - (x1 - x0) * s) / 2, oy = my + (mh - (y1 - y0) * s) / 2;
      ctx.fillStyle = "rgba(5,13,31,.82)"; ctx.fillRect(mx, my, mw, mh); ctx.strokeStyle = "rgba(" + LINE + ",.3)"; ctx.lineWidth = 0.8; ctx.strokeRect(mx, my, mw, mh);
      ctx.fillStyle = "rgba(" + LINE + ",.75)"; ctx.beginPath();
      var stride = Math.max(1, Math.floor(nodes.length / 1500));
      for (i = 0; i < nodes.length; i += stride) { n = nodes[i]; if (!visible(n)) continue; ctx.rect(ox + (n.x - x0) * s, oy + (n.y - y0) * s, 1.2, 1.2); }
      ctx.fill();
      var vx0 = cam.x - (W / 2) / cam.k, vy0 = cam.y - ((H - FOOT) / 2) / cam.k;
      ctx.strokeStyle = "rgba(240,248,255,.9)"; ctx.lineWidth = 1; ctx.strokeRect(ox + (vx0 - x0) * s, oy + (vy0 - y0) * s, (W / cam.k) * s, ((H - FOOT) / cam.k) * s);
    }
    /** What is drawn of what there is, and how quick: the level of detail shown, not hidden. */
    function hud() {
      var t = lod + " · " + drawn.nodes + " of " + nodes.length + " points · " + drawn.edges + " of " + edges.length + " links" + (fps ? " · " + Math.round(fps) + " fps" : "") + (budget < 1 ? " · budget " + Math.round(budget * 100) + "%" : "") + (matchSet ? " · " + matches.length + " match" + (matches.length === 1 ? "" : "es") : "") + (focusSet ? " · focus " + focusDepth + " step" + (focusDepth === 1 ? "" : "s") : "");
      ctx.font = "10px ui-monospace, 'JetBrains Mono', monospace"; ctx.textAlign = "right"; ctx.fillStyle = "rgba(168,183,212,.7)"; ctx.fillText(t, W - 12, 18); ctx.textAlign = "left";
    }

    function frame(t) {
      var dt = last ? Math.min(0.05, (t - last) / 1000) : 0.016; last = t; frameNo++;
      // Stop only once it has been on the page and left it (a first frame can come before the page attaches it).
      if (canvas.isConnected) seen = true; else if (seen) { stop(); return; }
      // Paused while the page is hidden: the visibility handler starts it again.
      if (document.hidden) { running = false; return; }
      // The budget: frames that run long (under 50 per second) lower the work; quick ones raise it back.
      if (dt > 0) fps = fps ? fps * 0.92 + (1 / dt) * 0.08 : 1 / dt;
      if (dt > 0.02) { slow++; if (slow > 20) { budget = Math.max(0.35, budget * 0.8); slow = 0; } } else if (slow > 0) slow--; else if (budget < 1 && frameNo % 90 === 0) budget = Math.min(1, budget * 1.15);
      // A settled layout steps every other frame; a big one too.
      if (alpha > 0.05 || (nodes.length < 2500 && frameNo % 2 === 0) || frameNo % 3 === 0) step();
      if (frameNo % 12 === 0) regroup();
      fit(0.08); glide(dt);
      spawnAll(dt);
      pulses = pulses.filter(function (p) { p.t += p.v * dt; if (p.t >= 1) { if (p.then) p.then(p.b); return false; } return true; });
      rings = rings.filter(function (g) { g.t += dt * 1.2; return g.t < 1; });
      draw(); raf = requestAnimationFrame(frame);
    }
    function start() { if (running || o.reduced) return; running = true; last = 0; raf = requestAnimationFrame(frame); }
    function stop() { running = false; cancelAnimationFrame(raf); }
    var wanted = false;
    if (document.addEventListener) document.addEventListener("visibilitychange", function () { if (!document.hidden && wanted && !running) start(); });
    function redrawStill() { if (o.reduced) { regroup(); draw(); } }

    // ---- search and focus ------------------------------------------------------------------------------------------------------
    var lastQuery = "";
    /** Light the nodes whose name holds every word of q; returns how many. An empty q clears it. */
    function search(q) {
      lastQuery = String(q || ""); var ws = words(lastQuery);
      if (!ws.length) { matches = []; matchSet = null; matchAt = -1; redrawStill(); return 0; }
      matches = nodes.filter(function (n) { if (!visible(n)) return false; var l = n.label.toLowerCase(); return ws.every(function (w) { return l.indexOf(w) >= 0; }); })
        .sort(function (a, b) { return b.deg - a.deg || (a.label < b.label ? -1 : 1); }).map(function (n) { return n.id; });
      matchSet = {}; matches.forEach(function (id) { matchSet[id] = 1; }); matchAt = -1;
      redrawStill(); return matches.length;
    }
    /** The next (dir 1) or previous (dir -1) match, brought to the middle; returns its id. */
    function next(dir) {
      if (!matches.length) return null;
      matchAt = (matchAt + (dir < 0 ? -1 : 1) + matches.length) % matches.length;
      var n = byId[matches[matchAt]]; aim(n.x, n.y, Math.max(cam.tk || cam.k, (cam.fitK || cam.k) * 2.2)); return n.id;
    }
    /** Keep one node and what lies within `depth` links of it; the rest dims away. depth 0 lets all back. */
    function focusOn(id, depth) {
      var n = byId[id]; if (!n || !depth) { focusSet = null; focusDepth = 0; redrawStill(); return 0; }
      focusSet = {}; focusSet[id] = 1; focusDepth = depth; var ring = [n];
      for (var d = 0; d < depth; d++) { var nx = []; ring.forEach(function (m) { m.nb.forEach(function (x) { if (!focusSet[x.id]) { focusSet[x.id] = 1; nx.push(x); } }); }); ring = nx; }
      selected = id; aim(n.x, n.y, Math.max(cam.k, (cam.fitK || cam.k) * (depth === 1 ? 2.6 : depth === 2 ? 1.8 : 1.3)));
      return Object.keys(focusSet).length;
    }
    function zoomBy(f) { hold(); aim(cam.tx, cam.ty, cam.tk * f); }
    function panBy(dx, dy) { hold(); cam.auto = false; cam.x -= dx / cam.k; cam.y -= dy / cam.k; cam.tx -= dx / cam.k; cam.ty -= dy / cam.k; if (o.reduced) draw(); }
    function fitAll() { cam.auto = true; if (o.reduced) { fit(1); draw(); } }

    // ---- interaction: hover, click, drag a point, pan, zoom, keys ------------------------------------------------------------
    function pick(x, y) { var best = null, bd = 100; for (var i = 0; i < nodes.length; i++) { var n = nodes[i]; if (!n.on || (focusSet && !focusSet[n.id])) continue; var d = (n.px - x) * (n.px - x) + (n.py - y) * (n.py - y); if (d < bd) { bd = d; best = n; } } return best; }
    var drag = null;
    canvas.addEventListener("mousedown", function (e) { var r = canvas.getBoundingClientRect(), n = pick(e.clientX - r.left, e.clientY - r.top); drag = { n: n, x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false }; if (n) { n.fixed = true; alpha = Math.max(alpha, 0.3); } });
    window.addEventListener("mouseup", function () { if (drag && drag.n) drag.n.fixed = false; var d = drag; setTimeout(function () { if (drag === d) drag = null; }, 0); });
    canvas.addEventListener("mousemove", function (e) {
      var r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      if (drag && e.buttons) {
        drag.moved = drag.moved || Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 3;
        if (drag.n) { drag.n.x = cam.x + (x - W / 2) / cam.k; drag.n.y = cam.y + (y - (H - FOOT) / 2) / cam.k; }
        else { cam.auto = false; cam.x = cam.tx = drag.cx - (e.clientX - drag.x) / cam.k; cam.y = cam.ty = drag.cy - (e.clientY - drag.y) / cam.k; cam.tk = cam.k; }
        if (o.reduced) draw(); return;
      }
      var n = pick(x, y), id = n ? n.id : null;
      if (id !== hover) { hover = id; if (o.onHover) o.onHover(n, x, y); if (o.reduced) draw(); } else if (n && o.onHover) o.onHover(n, x, y);
    });
    canvas.addEventListener("mouseleave", function () { hover = null; if (o.onHover) o.onHover(null); if (o.reduced) draw(); });
    // A click on a point brings it to the middle, a little closer (eased); a double click on nothing fits the whole again.
    canvas.addEventListener("click", function (e) { if (drag && drag.moved) return; var r = canvas.getBoundingClientRect(), n = pick(e.clientX - r.left, e.clientY - r.top); if (n) aim(n.x, n.y, Math.max(cam.tk || cam.k, (cam.fitK || cam.k) * 1.8)); if (o.onPick) o.onPick(n); });
    canvas.addEventListener("dblclick", function (e) { var r = canvas.getBoundingClientRect(); if (!pick(e.clientX - r.left, e.clientY - r.top)) fitAll(); });
    canvas.addEventListener("keydown", function (e) {
      var k = e.key, done = true;
      if (k === "+" || k === "=") zoomBy(1.25); else if (k === "-" || k === "_") zoomBy(0.8);
      else if (k === "ArrowLeft") panBy(60, 0); else if (k === "ArrowRight") panBy(-60, 0); else if (k === "ArrowUp") panBy(0, 60); else if (k === "ArrowDown") panBy(0, -60);
      else if (k === "0") fitAll();
      else if (k === "n" || k === "N") { var id = next(k === "N" ? -1 : 1); if (id && o.onStep) o.onStep(byId[id]); }
      else if (k === "Enter") { var t = byId[hover || selected || matches[matchAt]]; if (t && o.onPick) o.onPick(t); }
      else if (k === "Escape") { focusSet = null; focusDepth = 0; search(""); selected = null; trail = {}; if (o.onPick) o.onPick(null); redrawStill(); }
      else done = false;
      if (done && e.preventDefault) e.preventDefault();
    });
    // Wheel, pinch and touch (gestures.js): zoom about the pointer, the point under it stays under it.
    if (window.PurserGestures) window.PurserGestures.attach(canvas, {
      zoomAt: function (f, x, y) { hold(); var k = Math.max(0.05, Math.min(12, cam.tk * f)), wx = cam.tx + (x - W / 2) / cam.tk, wy = cam.ty + (y - (H - FOOT) / 2) / cam.tk; aim(wx - (x - W / 2) / k, wy - (y - (H - FOOT) / 2) / k, k); },
      panBy: panBy,
    });

    return {
      set: set, stop: function () { wanted = false; stop(); }, start: function () { wanted = true; if (!o.reduced) start(); else draw(); },
      select: function (id, t) { selected = id; trail = t || {}; redrawStill(); },
      filter: function (fn) { hidden = fn; cam.auto = true; regroup(); if (matchSet) search(lastQuery); if (o.reduced) { fit(1); draw(); } },
      recentre: fitAll, fit: fitAll,
      redraw: function () { if (o.reduced) { fit(1); regroup(); draw(); } },
      size: function () { return nodes.length; },
      /** Halos on nodes: {id: colour}. */
      mark: function (m) { marks = m || {}; redrawStill(); },
      /** Bring one node to the middle, closer. */
      focus: function (id) { var n = byId[id]; if (!n) return false; selected = id; aim(n.x, n.y, Math.max(cam.k, (cam.fitK || cam.k) * 2.6)); return true; },
      focusDepth: focusOn,
      search: search, next: next, zoomBy: zoomBy, panBy: panBy,
      /** Layers on or off: clusters, labels, edgeLabels, time, minimap, hud. */
      layer: function (name, on) { if (name in layers) { layers[name] = !!on; redrawStill(); } return Object.assign({}, layers); },
      /** What is drawn, at which level of detail, how quick, and under what budget. */
      stats: function () { return { nodes: nodes.length, edges: edges.length, drawnNodes: drawn.nodes, drawnEdges: drawn.edges, lod: lod, fps: Math.round(fps), budget: budget, running: running, clusters: groups.length, matches: matches.length, focus: focusSet ? Object.keys(focusSet).length : 0 }; },
      /** The node as the graph holds it: its neighbours and the weight of each link. */
      neighbours: function (id) { var n = byId[id]; if (!n) return []; return edges.filter(function (e) { return e.a === n || e.b === n; }).map(function (e) { var m = e.a === n ? e.b : e.a; return { id: m.id, label: m.label, kind: m.kind, w: e.w, mutual: e.mutual, out: e.a === n }; }).sort(function (a, b) { return b.w - a.w; }); },
    };
  }

  window.PurserBrainGraph = { create: create };
})();
