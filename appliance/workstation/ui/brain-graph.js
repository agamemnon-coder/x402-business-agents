// Purser Brain, the living graph (BRAIN.md, "Graph" and "System"): every note a point, every link a line, laid out by
// a force simulation that keeps breathing; with System on, Purser OS itself joins it (the OS, its apps, defences, keys,
// Sentinel and its detectors, findings, agents, spaces) and what happens moves along the lines:
//   - Sentinel's sweep: a cyan pulse from Sentinel to each detector, round after round;
//   - an agent's write: an amber pulse from the agent to a note it wrote in the last two weeks, a ring where it lands;
//   - a finding: red pulses from the finding up to the OS, and a red ring that breathes on everything it lit;
//   - the OS's heartbeat to its apps, and faint traffic along the notes' own links.
// Under reduced motion the layout is computed once and drawn still: no pulse, no drift.
// Canvas only, built from data (no markup strings, Trusted Types); the names drawn are text, never parsed.
/* global document, window, requestAnimationFrame, cancelAnimationFrame, setTimeout */
"use strict";
(function () {
  var KIND = { os: "#ffffff", app: "#8ab4ff", vault: "#f0b45a", key: "#f0b45a", sentinel: "#5eead4", detector: "#5eead4", finding: "#ff5c7a", agent: "#f59f6b", space: "#b39dfc", defence: "#9fe3c3", task: "#d6c8ff", repo: "#e6e9f2", area: "#9ad0ff", site: "#7ee0b5", page: "#7ee0b5" };
  var MAJOR = { os: 4, sentinel: 3, agent: 3, repo: 3, site: 3, vault: 2, space: 2, finding: 3 };
  var OUTCOME = { done: "#8ef0a0", refused: "#f0b45a", failed: "#ff5c7a", started: "#8ab4ff" };
  var LEVEL = { bad: "#ff5c7a", warn: "#f0b45a" };
  var HUB_R = { os: 11, app: 6.5, vault: 6, sentinel: 8, space: 7, agent: 6.5, key: 3.5, detector: 3, finding: 4.5, defence: 4, task: 3.2, repo: 8, area: 5, site: 8, page: 3.5 };

  function hash(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; }

  function create(canvas, o) {
    var nodes = [], hubs = [], byId = {}, edges = [], writes = [], flows = [], runs = [], pulses = [], rings = [];
    var alpha = 1, raf = 0, last = 0, running = false, hidden = null, selected = null, trail = {}, hover = null, marks = {};
    var seen = false, cam = { x: 0, y: 0, k: 1, auto: true, tx: 0, ty: 0, tk: 1 }, sprites = {}, spawn = { sweep: 0, beat: 0, write: 0, find: 0, talk: 0, flow: 0.5, run: 1, site: 2, repo: 3 };
    var ctx = canvas.getContext("2d"), W = 0, H = 0, dpr = 1;

    function set(data) {
      var old = byId; nodes = []; byId = {}; edges = []; pulses = []; rings = [];
      data.nodes.forEach(function (d) {
        var p = old[d.id], a = hash(d.id) * 6.2832, rr = 40 + hash(d.id + "r") * Math.sqrt(data.nodes.length) * 14;
        var n = { id: d.id, label: d.label, group: d.group || null, kind: d.kind || "note", level: d.level || "ok", colour: d.colour || KIND[d.kind] || "#9aa7bd", deg: 0, r: 0, sys: !!d.kind,
          x: p ? p.x : (d.kind === "os" ? 0 : Math.cos(a) * rr), y: p ? p.y : (d.kind === "os" ? 0 : Math.sin(a) * rr), vx: 0, vy: 0, fixed: false };
        nodes.push(n); byId[d.id] = n;
      });
      data.edges.forEach(function (e) { var a = byId[e[0]], b = byId[e[1]]; if (a && b && a !== b) { edges.push([a, b]); a.deg++; b.deg++; } });
      writes = (data.writes || []).filter(function (w) { return byId[w[0]] && byId[w[1]]; });
      flows = (data.flows || []).filter(function (f) { return byId[f.from] && byId[f.to]; });
      runs = (data.runs || []).filter(function (r) { return byId[r.agent] && byId[r.task]; });
      hubs = nodes.filter(function (n) { return n.sys; });
      nodes.forEach(function (n) { n.r = n.sys ? (HUB_R[n.kind] || 4) : Math.min(9, 1.4 + Math.sqrt(n.deg) * 0.75); });
      alpha = 1; cam.auto = true;
      if (o.reduced) { for (var i = 0; i < 320; i++) step(); fit(1); draw(); } else start();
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
        var hf = Math.min(2, (big ? 90000 : 7000) / hd) * alpha; p.vx += hx / Math.sqrt(hd) * hf; p.vy += hy / Math.sqrt(hd) * hf; q.vx -= hx / Math.sqrt(hd) * hf; q.vy -= hy / Math.sqrt(hd) * hf;
      }
      for (i = 0; i < edges.length; i++) {
        var a = edges[i][0], b = edges[i][1], lx = b.x - a.x, ly = b.y - a.y, d = Math.sqrt(lx * lx + ly * ly) + 0.01;
        // A link across two spaces pulls gently, so each space gathers into its own cluster.
        var across = !a.sys && !b.sys && a.group !== b.group;
        var want = a.sys && b.sys ? 90 : a.sys || b.sys ? 40 : across ? 70 : 24, k = (d - want) / d * (across ? 0.012 : 0.05) * alpha;
        var wa = a.sys && !b.sys ? 0.15 : 1, wb = b.sys && !a.sys ? 0.15 : 1;
        a.vx += lx * k * wa; a.vy += ly * k * wa; b.vx -= lx * k * wb; b.vy -= ly * k * wb;
      }
      for (i = 0; i < nodes.length; i++) { n = nodes[i]; if (n.fixed) { n.vx = n.vy = 0; continue; } n.vx *= 0.82; n.vy *= 0.82; n.x += Math.max(-30, Math.min(30, n.vx)); n.y += Math.max(-30, Math.min(30, n.vy)); }
      alpha = Math.max(0.035, alpha * 0.985);
    }

    // ---- the camera follows the graph until the owner pans or zooms --------------------------------------------------------
    function fit(t) {
      if (!cam.auto || !nodes.length) return;
      var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      nodes.forEach(function (n) { if (visible(n)) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); } });
      if (x0 > x1) return;
      var k = Math.min((W - 60) / Math.max(40, x1 - x0), (H - 90) / Math.max(40, y1 - y0));
      cam.fitK = k; cam.k += (k - cam.k) * t; cam.x += ((x0 + x1) / 2 - cam.x) * t; cam.y += ((y0 + y1) / 2 - cam.y) * t;
    }
    /** Off the automatic fit, the camera eases to its target (a zoom, a pan, a focus) by the clock. */
    function glide(dt) { if (cam.auto) { cam.tx = cam.x; cam.ty = cam.y; cam.tk = cam.k; return; } var c = 1 - Math.exp(-dt * 9); cam.x += (cam.tx - cam.x) * c; cam.y += (cam.ty - cam.y) * c; cam.k += (cam.tk - cam.k) * c; }
    function aim(x, y, k) { cam.auto = false; cam.tx = x; cam.ty = y; cam.tk = k; if (o.reduced) { cam.x = x; cam.y = y; cam.k = k; draw(); } }
    function sx(n) { return W / 2 + (n.x - cam.x) * cam.k; }
    function sy(n) { return (H - 40) / 2 + (n.y - cam.y) * cam.k; }
    function visible(n) { return !hidden || n.sys || hidden(n.id); }

    function sprite(col, r) {
      var key = col + r; if (sprites[key]) return sprites[key];
      var s = document.createElement("canvas"), m = Math.ceil(r * 7) + 2; s.width = s.height = m;
      var c = s.getContext("2d"), g = c.createRadialGradient(m / 2, m / 2, 0, m / 2, m / 2, m / 2);
      g.addColorStop(0, rgba(col, 0.55)); g.addColorStop(0.25, rgba(col, 0.18)); g.addColorStop(1, rgba(col, 0));
      c.fillStyle = g; c.fillRect(0, 0, m, m); sprites[key] = s; return s;
    }
    function rgba(hex, a) { var v = parseInt(hex.slice(1), 16); return "rgba(" + (v >> 16) + "," + ((v >> 8) & 255) + "," + (v & 255) + "," + a + ")"; }

    // ---- what moves along the lines --------------------------------------------------------------------------------------------
    function pulse(a, b, col, speed, then, delay) { if (pulses.length < 500) pulses.push({ a: a, b: b, t: -(delay || 0) * speed, col: col, v: speed, then: then }); }
    function spawnAll(dt) {
      for (var k0 in spawn) spawn[k0] -= dt;
      // The agents' own pipeline, one hand-off after the other: invoice fields, a checked proposal, a coded bill, the terms.
      if (flows.length && spawn.flow <= 0) { spawn.flow = 2.6; flows.forEach(function (f, i) { pulse(byId[f.from], byId[f.to], "#e3d8ff", 0.9, null, i * 0.22); }); }
      // What they did: the audit log's runs, newest first, each in the colour of how it ended, a ring on its task.
      if (runs.length && spawn.run <= 0) { spawn.run = 3; runs.slice(0, 8).forEach(function (r, i) { pulse(byId[r.agent], byId[r.task], OUTCOME[r.outcome] || "#ffffff", 0.8, function (n) { rings.push({ n: n, t: 0, col: OUTCOME[r.outcome] || "#ffffff" }); }, i * 0.35); }); }
      var SITE = byId["sys:site"], REPO = byId["sys:repo"];
      if (SITE && spawn.site <= 0) { spawn.site = 4.2; edges.forEach(function (e) { if (e[0] === SITE) pulse(SITE, e[1], "#7ee0b5", 0.75, null, hash(e[1].id) * 0.8); }); }
      if (REPO && spawn.repo <= 0) { spawn.repo = 5; edges.forEach(function (e) { if (e[0] === REPO) pulse(REPO, e[1], "#e6e9f2", 0.6, null, hash(e[1].id)); }); }
      var S = byId["sys:sentinel"], OS = byId["sys:os"];
      if (S && spawn.sweep <= 0) { spawn.sweep = 2.2; edges.forEach(function (e) { if (e[0] === S && e[1].kind === "detector") pulse(S, e[1], "#5eead4", 0.9 + hash(e[1].id) * 0.5); }); }
      if (OS && spawn.beat <= 0) { spawn.beat = 3.4; edges.forEach(function (e) { if (e[0] === OS) pulse(OS, e[1], "#ffffff", 0.7); }); }
      if (writes.length && spawn.write <= 0) { spawn.write = 0.45; var w = writes[Math.floor(Math.random() * writes.length)]; pulse(byId[w[0]], byId[w[1]], "#f59f6b", 0.8, function (n) { rings.push({ n: n, t: 0, col: "#f59f6b" }); }); }
      if (spawn.find <= 0) {
        spawn.find = 1.8;
        nodes.forEach(function (n) { if (n.kind === "finding") climb(n); });
      }
      if (spawn.talk <= 0 && edges.length) {
        spawn.talk = 0.08;
        for (var k = 0; k < 3; k++) { var e = edges[Math.floor(Math.random() * edges.length)]; if (!e[0].sys && !e[1].sys) pulse(e[0], e[1], "#b8a6ff", 0.6 + Math.random() * 0.6); }
      }
    }
    // A finding's alarm climbs to the OS: finding -> its detector -> Sentinel -> Security -> the OS.
    function climb(n) {
      var up = null; edges.forEach(function (e) { if (e[1] === n && e[0].sys) up = e[0]; });
      if (up) pulse(n, up, "#ff5c7a", 1.4, function (m) { if (m.kind !== "os") climb(m); else rings.push({ n: m, t: 0, col: "#ff5c7a" }); });
    }

    // ---- drawing ----------------------------------------------------------------------------------------------------------------
    function draw() {
      var r = canvas.getBoundingClientRect(); dpr = window.devicePixelRatio || 1;
      if (Math.abs(r.width - W) > 1 || Math.abs(r.height - H) > 1) { W = r.width; H = r.height; canvas.width = Math.max(1, W * dpr); canvas.height = Math.max(1, H * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
      var bg = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.7); bg.addColorStop(0, "rgba(38,34,70,.22)"); bg.addColorStop(1, "rgba(0,0,0,0)"); ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
      var lit = hover || selected, i;
      // links: one path for the quiet ones, then the lit ones over them
      ctx.lineWidth = 0.6; ctx.strokeStyle = "rgba(190,200,235," + Math.max(0.05, Math.min(0.22, 900 / Math.max(1, edges.length))) + ")";
      ctx.beginPath();
      for (i = 0; i < edges.length; i++) { var a = edges[i][0], b = edges[i][1]; if (!visible(a) || !visible(b)) continue; ctx.moveTo(sx(a), sy(a)); ctx.lineTo(sx(b), sy(b)); }
      ctx.stroke();
      if (lit) {
        ctx.lineWidth = 1.2; ctx.beginPath();
        for (i = 0; i < edges.length; i++) { var c = edges[i][0], d = edges[i][1]; if ((c.id === lit || d.id === lit || (trail[c.id] !== undefined && trail[d.id] !== undefined)) && visible(c) && visible(d)) { ctx.moveTo(sx(c), sy(c)); ctx.lineTo(sx(d), sy(d)); } }
        ctx.strokeStyle = "rgba(225,215,255,.75)"; ctx.stroke();
      }
      // glow under the points, then the points
      ctx.globalCompositeOperation = "lighter";
      for (i = 0; i < nodes.length; i++) { var n = nodes[i]; if (!visible(n)) continue; var rad = n.r * Math.sqrt(cam.k), sp = sprite(n.colour, Math.max(2, Math.round(rad))), m = sp.width * rad / Math.max(2, Math.round(rad)); ctx.globalAlpha = lit && n.id !== lit && trail[n.id] === undefined ? 0.35 : 0.9; ctx.drawImage(sp, sx(n) - m / 2, sy(n) - m / 2, m, m); }
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
      for (i = 0; i < nodes.length; i++) {
        var q = nodes[i]; if (!visible(q)) continue;
        var rr = Math.max(0.9, q.r * Math.sqrt(cam.k) * 0.55), dim = lit && q.id !== lit && trail[q.id] === undefined;
        ctx.fillStyle = dim ? rgba(q.colour, 0.45) : q.colour; ctx.beginPath(); ctx.arc(sx(q), sy(q), rr, 0, 6.2832); ctx.fill();
        if (q.level === "bad" || q.level === "warn") { var ph = o.reduced ? 0.5 : (Math.sin(last / 260 + hash(q.id) * 6) + 1) / 2; ctx.strokeStyle = rgba(LEVEL[q.level], 0.35 + 0.5 * ph); ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(sx(q), sy(q), rr + 3 + ph * 4, 0, 6.2832); ctx.stroke(); }
      }
      // marks: the weak spots in their severity's colour, the dead zones in grey, each with a halo
      Object.keys(marks).forEach(function (id) {
        var m = byId[id]; if (!m || !visible(m)) return;
        var ph = o.reduced ? 0.6 : (Math.sin(last / 320 + hash(id) * 6) + 1) / 2, rr = Math.max(4, m.r * Math.sqrt(cam.k) * 0.55) + 5 + ph * 5;
        var g = ctx.createRadialGradient(sx(m), sy(m), 0, sx(m), sy(m), rr * 2.2); g.addColorStop(0, rgba(marks[id], 0.35)); g.addColorStop(1, rgba(marks[id], 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx(m), sy(m), rr * 2.2, 0, 6.2832); ctx.fill();
        ctx.strokeStyle = rgba(marks[id], 0.9); ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(sx(m), sy(m), rr, 0, 6.2832); ctx.stroke();
      });
      // what moves
      ctx.globalCompositeOperation = "lighter";
      // Each pulse is a comet: a bright head and a tail that fades behind it along its line.
      pulses.forEach(function (p) {
        if (p.t < 0) return;
        var ax = sx(p.a), ay = sy(p.a), dx = sx(p.b) - ax, dy = sy(p.b) - ay, t0 = Math.max(0, p.t - 0.16);
        var tg = ctx.createLinearGradient(ax + dx * t0, ay + dy * t0, ax + dx * p.t, ay + dy * p.t); tg.addColorStop(0, rgba(p.col, 0)); tg.addColorStop(1, rgba(p.col, 0.7));
        ctx.strokeStyle = tg; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(ax + dx * t0, ay + dy * t0); ctx.lineTo(ax + dx * p.t, ay + dy * p.t); ctx.stroke();
        var x = ax + dx * p.t, y = ay + dy * p.t, g = sprite(p.col, 3), z = g.width * 1.3; ctx.drawImage(g, x - z / 2, y - z / 2, z, z); ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(x, y, 1.3, 0, 6.2832); ctx.fill();
      });
      rings.forEach(function (g) { ctx.strokeStyle = rgba(g.col, 1 - g.t); ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(sx(g.n), sy(g.n), 3 + g.t * 18, 0, 6.2832); ctx.stroke(); });
      ctx.globalCompositeOperation = "source-over";
      // names: the system's own parts, the selected trail, then the most linked notes where there is room
      // Zoomed out, only the big parts are named; zoom in, or point at something, and its neighbours are named too.
      var near = {}, close = cam.k > (cam.fitK || cam.k) * 1.7;
      if (lit) edges.forEach(function (e) { if (e[0].id === lit) near[e[1].id] = 1; else if (e[1].id === lit) near[e[0].id] = 1; });
      var boxes = [], named = nodes.filter(function (n) { return visible(n) && (MAJOR[n.kind] || (n.sys && close) || n.kind === "finding" || n.id === lit || near[n.id] || trail[n.id] !== undefined || marks[n.id]); });
      named.sort(function (a, b) { return (b.id === lit ? 9 : near[b.id] ? 5 : MAJOR[b.kind] || 0) - (a.id === lit ? 9 : near[a.id] ? 5 : MAJOR[a.kind] || 0); });
      var notes = nodes.filter(function (n) { return visible(n) && !n.sys; }).sort(function (x, y) { return y.deg - x.deg; }).slice(0, Math.round(10 + 30 * Math.min(1, cam.k)));
      ctx.font = "10.5px system-ui, sans-serif"; ctx.textAlign = "left";
      named.concat(notes).forEach(function (n) {
        var t = n.label.length > 34 ? n.label.slice(0, 33) + "…" : n.label, x = sx(n) + n.r * 0.7 + 4, y = sy(n) + 3, w = ctx.measureText(t).width;
        var bx = [x, y - 10, x + w, y + 2]; if (bx[2] > W - 4 || bx[1] < 14 || bx[3] > H - 48) return;
        if (boxes.some(function (b) { return bx[0] < b[2] && b[0] < bx[2] && bx[1] < b[3] && b[1] < bx[3]; })) return;
        boxes.push(bx);
        ctx.fillStyle = n.id === lit || trail[n.id] !== undefined ? "rgba(240,234,255,.96)" : n.kind === "finding" ? "rgba(255,150,170,.95)" : n.sys ? "rgba(225,232,250,.86)" : "rgba(175,185,210,.6)";
        ctx.fillText(t, x, y);
      });
    }

    function frame(t) {
      var dt = last ? Math.min(0.05, (t - last) / 1000) : 0.016; last = t;
      // Stop only once it has been on the page and left it (a first frame can come before the page attaches it).
      if (canvas.isConnected) seen = true; else if (seen) { stop(); return; }
      step(); fit(0.08); glide(dt);
      spawnAll(dt);
      pulses = pulses.filter(function (p) { p.t += p.v * dt; if (p.t >= 1) { if (p.then) p.then(p.b); return false; } return true; });
      rings = rings.filter(function (g) { g.t += dt * 1.2; return g.t < 1; });
      draw(); raf = requestAnimationFrame(frame);
    }
    function start() { if (running) return; running = true; last = 0; raf = requestAnimationFrame(frame); }
    function stop() { running = false; cancelAnimationFrame(raf); }

    // ---- interaction: hover, click, drag a point, pan, zoom ------------------------------------------------------------------
    function pick(x, y) { var best = null, bd = 100; nodes.forEach(function (n) { if (!visible(n)) return; var d = (sx(n) - x) * (sx(n) - x) + (sy(n) - y) * (sy(n) - y); if (d < bd) { bd = d; best = n; } }); return best; }
    var drag = null;
    canvas.addEventListener("mousedown", function (e) { var r = canvas.getBoundingClientRect(), n = pick(e.clientX - r.left, e.clientY - r.top); drag = { n: n, x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false }; if (n) { n.fixed = true; alpha = Math.max(alpha, 0.3); } });
    window.addEventListener("mouseup", function () { if (drag && drag.n) drag.n.fixed = false; var d = drag; setTimeout(function () { if (drag === d) drag = null; }, 0); });
    canvas.addEventListener("mousemove", function (e) {
      var r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      if (drag && e.buttons) {
        drag.moved = drag.moved || Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 3;
        if (drag.n) { drag.n.x = cam.x + (x - W / 2) / cam.k; drag.n.y = cam.y + (y - (H - 40) / 2) / cam.k; }
        else { cam.auto = false; cam.x = cam.tx = drag.cx - (e.clientX - drag.x) / cam.k; cam.y = cam.ty = drag.cy - (e.clientY - drag.y) / cam.k; cam.tk = cam.k; }
        if (o.reduced) draw(); return;
      }
      var n = pick(x, y), id = n ? n.id : null;
      if (id !== hover) { hover = id; if (o.onHover) o.onHover(n, x, y); if (o.reduced) draw(); } else if (n && o.onHover) o.onHover(n, x, y);
    });
    canvas.addEventListener("mouseleave", function () { hover = null; if (o.onHover) o.onHover(null); if (o.reduced) draw(); });
    // A click on a point brings it to the middle, a little closer (eased); a double click on nothing fits the whole again.
    canvas.addEventListener("click", function (e) { if (drag && drag.moved) return; var r = canvas.getBoundingClientRect(), n = pick(e.clientX - r.left, e.clientY - r.top); if (n) aim(n.x, n.y, Math.max(cam.tk || cam.k, (cam.fitK || cam.k) * 1.8)); if (o.onPick) o.onPick(n); });
    canvas.addEventListener("dblclick", function (e) { var r = canvas.getBoundingClientRect(); if (!pick(e.clientX - r.left, e.clientY - r.top)) { cam.auto = true; if (o.reduced) { fit(1); draw(); } } });
    // Wheel, pinch and touch (gestures.js): zoom about the pointer, the point under it stays under it.
    if (window.PurserGestures) window.PurserGestures.attach(canvas, {
      zoomAt: function (f, x, y) { if (cam.auto) { cam.tx = cam.x; cam.ty = cam.y; cam.tk = cam.k; } var k = Math.max(0.05, Math.min(12, cam.tk * f)), wx = cam.tx + (x - W / 2) / cam.tk, wy = cam.ty + (y - (H - 40) / 2) / cam.tk; aim(wx - (x - W / 2) / k, wy - (y - (H - 40) / 2) / k, k); },
      panBy: function (dx, dy) { if (cam.auto) { cam.tx = cam.x; cam.ty = cam.y; cam.tk = cam.k; } cam.auto = false; cam.x -= dx / cam.k; cam.y -= dy / cam.k; cam.tx -= dx / cam.k; cam.ty -= dy / cam.k; if (o.reduced) draw(); },
    });

    return {
      set: set, stop: stop, start: function () { if (!o.reduced) start(); },
      select: function (id, t) { selected = id; trail = t || {}; if (o.reduced) draw(); },
      filter: function (fn) { hidden = fn; cam.auto = true; if (o.reduced) { fit(1); draw(); } },
      recentre: function () { cam.auto = true; if (o.reduced) { fit(1); draw(); } },
      redraw: function () { if (o.reduced) { fit(1); draw(); } },
      size: function () { return nodes.length; },
      /** Halos on nodes: {id: colour}. */
      mark: function (m) { marks = m || {}; if (o.reduced) draw(); },
      /** Bring one node to the middle, closer. */
      focus: function (id) { var n = byId[id]; if (!n) return false; selected = id; aim(n.x, n.y, Math.max(cam.k, (cam.fitK || cam.k) * 2.6)); return true; },
    };
  }

  window.PurserBrainGraph = { create: create };
})();
