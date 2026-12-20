// Purser Brain, the agents' flow (BRAIN.md, "Flow"): which AI agent does what, live, with depth.
//   - Four lanes: agentic banking (invoice, Reader, Checker, Coder, Payer, Vault, the bank rail), Sentinel and the guard,
//     Knowledge, Ask and Purser's agent, Release. Each agent a card that lifts when pointed at: its state (a running one
//     breathes and sends sparks), what it does, what thinks in it (Claude, code, a person, the rail), runs, last activity.
//   - The hand-offs are curves with what flows; comets travel each, faster into a running agent. The money path's
//     checks stand as gates on the money lane and flash as a comet passes.
//   - A camera: click an agent or a gate and it flies there, the rest dims; Escape or the overview flies back. Arrow keys
//     walk from agent to agent, Enter opens one.
//   - The walk-through: one invoice, a glowing token, goes along the money lane step by step, the camera following;
//     each agent lights, each gate opens with its check; at the vault the CFO's signature is drawn. "One cent changed"
//     walks the same way and is refused at the execution guard. It is the design shown, not a payment: no figure.
//   - Underneath: one timeline of what the agents did, drifting past, each item clickable; per lane a line of activity.
// Under reduced motion nothing drifts: the walk-through steps without flight. Canvas only, built from data.
/* global window, requestAnimationFrame, cancelAnimationFrame, setTimeout, clearTimeout */
"use strict";
(function () {
  var LANE = { money: "#8ab4ff", security: "#5eead4", assist: "#b39dfc", ship: "#f0b45a" };
  var MIND = { claude: ["Claude", "#d6c8ff"], code: ["code", "#9aa7bd"], person: ["a person", "#f0b45a"], rail: ["the rail", "#7ee0b5"] };
  var STATE = { running: "#8ef0a0", ok: "#5eead4", ready: "#5eead4", waiting: "#f0b45a", failed: "#ff5c7a", unknown: "#6c7288" };
  var LEVEL = { ok: "#5eead4", warn: "#f0b45a", bad: "#ff5c7a" };
  var COL = { invoice: 0, reader: 1, checker: 2, coder: 3, payer: 4, vault: 5, rail: 6, sentinel: 1, guard: 3, defense: 5, knowledge: 2, ask: 4, osagent: 6, release: 1 };
  var ORDER = ["invoice", "reader", "checker", "coder", "payer", "vault", "rail", "sentinel", "guard", "defense", "knowledge", "ask", "osagent", "release"];

  function hash(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; }
  function rgba(hex, a) { var v = parseInt(hex.slice(1), 16); return "rgba(" + (v >> 16) + "," + ((v >> 8) & 255) + "," + (v & 255) + "," + a + ")"; }
  function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  function create(canvas, o) {
    var seen = false, ctx = canvas.getContext("2d"), W = 0, H = 0, dpr = 1, flow = null, pos = {}, links = [], comets = [], sparks = [], flashes = {}, lift = {};
    var raf = 0, running = false, last = 0, hover = null, picked = null, laneY = {}, ticker = 0, tickBoxes = [], CARD_W = 148, CARD_H = 66;
    var cam = { x: 0, y: 0, k: 1, tx: 0, ty: 0, tk: 1 }, mouse = [0, 0], stars = [];
    var walk = null, walkTimer = 0;
    canvas.tabIndex = 0;

    // ---- data and layout ----------------------------------------------------------------------------------------------
    function set(f) {
      flow = f; layout(); comets = [];
      links.forEach(function (k, i) { if (k) for (var j = 0; j < (k.l.gates.length ? 3 : 2); j++) comets.push({ l: i, t: hash(k.l.from + k.l.to + j), v: 0.11 + hash(k.l.to + j) * 0.08 }); });
      if (!stars.length) for (var s = 0; s < 140; s++) stars.push({ x: hash("x" + s), y: hash("y" + s), z: 0.2 + hash("z" + s) * 0.8 });
      if (!cam.set) { overview(true); cam.set = true; }
      if (o.reduced) draw(); else start();
    }
    function layout() {
      var r = rectOf(); dpr = window.devicePixelRatio || 1;
      W = r.width; H = r.height; canvas.width = Math.max(1, W * dpr); canvas.height = Math.max(1, H * dpr);
      if (!flow) return;
      var left = 26, right = 20, top = 80, bottom = 70, weights = { money: 1.25, security: 1, assist: 0.95, ship: 0.8 };
      var total = flow.lanes.reduce(function (s, l) { return s + weights[l.id]; }, 0), y = top, avail = H - top - bottom;
      flow.lanes.forEach(function (l) { var h = avail * weights[l.id] / total; laneY[l.id] = [y, y + h]; y += h; });
      var step = (W - left - right) / 7;
      CARD_W = Math.max(88, Math.min(172, step - 12));
      pos = {};
      flow.agents.forEach(function (a) { var b = laneY[a.lane]; pos[a.id] = { x: left + (COL[a.id] !== undefined ? COL[a.id] : 3) * step + (step - CARD_W) / 2, y: (b[0] + b[1]) / 2 - CARD_H / 2 + 8, a: a }; });
      links = flow.links.map(function (l) {
        var A = pos[l.from], B = pos[l.to]; if (!A || !B) return null;
        var p0, p3, c1, c2;
        if (A.a.lane === B.a.lane && B.x > A.x) { p0 = [A.x + CARD_W, A.y + CARD_H / 2]; p3 = [B.x, B.y + CARD_H / 2]; var dx = (p3[0] - p0[0]) * 0.5; c1 = [p0[0] + dx, p0[1]]; c2 = [p3[0] - dx, p3[1]]; }
        else if (A.a.lane === B.a.lane) { p0 = [A.x + CARD_W / 2, A.y + CARD_H]; p3 = [B.x + CARD_W / 2, B.y + CARD_H]; c1 = [p0[0], p0[1] + 112]; c2 = [p3[0], p3[1] + 112]; }
        else { var down = B.y > A.y; p0 = [A.x + CARD_W / 2 + 12, down ? A.y + CARD_H : A.y]; p3 = [B.x + CARD_W / 2 - 12, down ? B.y : B.y + CARD_H]; var dy = (p3[1] - p0[1]) * 0.5; c1 = [p0[0], p0[1] + dy]; c2 = [p3[0], p3[1] - dy]; }
        return { l: l, p: [p0, c1, c2, p3], col: LANE[A.a.lane] || "#9aa7bd" };
      });
    }
    function bez(p, t) { var u = 1 - t; return [u * u * u * p[0][0] + 3 * u * u * t * p[1][0] + 3 * u * t * t * p[2][0] + t * t * t * p[3][0], u * u * u * p[0][1] + 3 * u * u * t * p[1][1] + 3 * u * t * t * p[2][1] + t * t * t * p[3][1]]; }
    function gateT(k, i) { return (i + 1) / (k.l.gates.length + 1); }
    function strip(k) { return Math.abs(k.p[3][1] - k.p[0][1]) < 2 && k.p[3][0] - k.p[0][0] < 90; }
    function gatePos(k, i) { if (!strip(k)) return bez(k.p, gateT(k, i)); var n = k.l.gates.length, mid = (k.p[0][0] + k.p[3][0]) / 2; return [mid + (i - (n - 1) / 2) * 30, k.p[0][1] + CARD_H / 2 + 30]; }
    function gateWhere(id) { for (var j = 0; j < links.length; j++) { var k = links[j]; if (k) { var i = k.l.gates.indexOf(id); if (i >= 0) return { k: k, i: i, p: gatePos(k, i) }; } } return null; }
    function gateOf(id) { for (var i = 0; i < flow.gates.length; i++) if (flow.gates[i].id === id) return flow.gates[i]; return null; }
    function centre(id) { var p = pos[id]; return p ? [p.x + CARD_W / 2, p.y + CARD_H / 2] : null; }

    // ---- the camera ------------------------------------------------------------------------------------------------------
    function fly(x, y, k, now) { cam.tx = x; cam.ty = y; cam.tk = k; if (now || o.reduced) { cam.x = x; cam.y = y; cam.k = k; } }
    function overview(now) { picked = null; fly(W / 2, H / 2, 1, now); if (o.reduced) draw(); }
    function toWorld(x, y) { return [(x - W / 2) / cam.k + cam.x, (y - H / 2) / cam.k + cam.y]; }
    function focus(id) { var c = centre(id); if (!c) return; picked = id; fly(c[0], c[1] + 30, Math.min(1.9, Math.max(1.35, 260 / CARD_W)), false); if (o.reduced) draw(); }

    // ---- drawing ---------------------------------------------------------------------------------------------------------
    // The canvas's box, kept from a ResizeObserver: the frame loop never reads the layout (only until it first has a size).
    var box = null;
    function rectOf() { if (box && box.width) return box; var first = !box, r = canvas.getBoundingClientRect(); if (window.ResizeObserver) { box = { width: r.width, height: r.height }; if (first) new window.ResizeObserver(function (es) { var b = es[es.length - 1].contentRect; box = { width: b.width, height: b.height }; }).observe(canvas); } return r; }
    function draw() {
      if (!flow) return;
      var r = rectOf(); if (Math.abs(r.width - W) > 1 || Math.abs(r.height - H) > 1) { layout(); if (!picked && !walk) overview(true); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#020814"; ctx.fillRect(0, 0, W, H); // the network ground: navy (src/ui/netGlobe.ts)
      // depth: a starfield that moves less than the world, and a soft light that follows the pointer
      stars.forEach(function (s) {
        var px = (s.x * W - (cam.x - W / 2) * s.z * 0.25 - (mouse[0] - W / 2) * s.z * 0.02 + W * 4) % W, py = (s.y * H - (cam.y - H / 2) * s.z * 0.25 - (mouse[1] - H / 2) * s.z * 0.02 + H * 4) % H;
        ctx.fillStyle = "rgba(124,196,255," + (0.08 + 0.25 * s.z) + ")"; ctx.fillRect(px, py, s.z * 1.4, s.z * 1.4);
      });
      var bg = ctx.createRadialGradient(mouse[0] || W * 0.55, mouse[1] || H * 0.35, 0, mouse[0] || W * 0.55, mouse[1] || H * 0.35, Math.max(W, H) * 0.7); bg.addColorStop(0, "rgba(79,166,255,.14)"); bg.addColorStop(1, "rgba(2,8,20,0)"); ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

      // the world, through the camera
      ctx.setTransform(dpr * cam.k, 0, 0, dpr * cam.k, dpr * (W / 2 - cam.x * cam.k), dpr * (H / 2 - cam.y * cam.k));
      lanes(); edges(); motion(); gates(); flow.agents.forEach(function (a) { card(pos[a.id]); }); token();

      // fixed: the header and the timeline
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      header(); timeline();
    }
    function header() {
      var g = ctx.createLinearGradient(0, 0, 0, 72); g.addColorStop(0, "rgba(0,0,0,.92)"); g.addColorStop(1, "rgba(0,0,0,0)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, 72);
      ctx.font = "600 13px system-ui, sans-serif"; ctx.fillStyle = "rgba(236,238,248,.95)"; ctx.textAlign = "left"; ctx.fillText("Who does what", 20, 26);
      ctx.font = "11px system-ui, sans-serif"; ctx.fillStyle = "rgba(160,168,192,.78)"; ctx.fillText(fit(flow.sentence, W - 360), 20, 44);
      if (flow.cloud.decisions !== "readable") { ctx.fillStyle = "rgba(240,180,90,.8)"; ctx.fillText(fit("The money agents' own decisions are in Purser Cloud: not readable on this machine yet", W - 40), 20, 60); }
      var lx = W - 20; ctx.textAlign = "right";
      ["claude", "code", "person", "rail"].reverse().forEach(function (k) { var m = MIND[k], w = ctx.measureText(m[0]).width; ctx.fillStyle = "rgba(170,178,200,.8)"; ctx.fillText(m[0], lx, 26); ctx.fillStyle = m[1]; ctx.beginPath(); ctx.arc(lx - w - 8, 22, 3.5, 0, 6.2832); ctx.fill(); lx -= w + 26; });
    }
    function lanes() {
      flow.lanes.forEach(function (l) {
        var b = laneY[l.id]; if (!b) return;
        var g = ctx.createLinearGradient(0, b[0], 0, b[1]); g.addColorStop(0, rgba(LANE[l.id], 0.07)); g.addColorStop(1, rgba(LANE[l.id], 0)); ctx.fillStyle = g; round(16, b[0] + 4, W - 32, b[1] - b[0] - 8, 12); ctx.fill();
        ctx.strokeStyle = rgba(LANE[l.id], 0.12); ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = rgba(LANE[l.id], 0.95); ctx.fillRect(16, b[0] + 14, 2, b[1] - b[0] - 28);
        var n = flow.agents.filter(function (a) { return a.lane === l.id; }).length;
        ctx.font = "600 10px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.fillStyle = rgba(LANE[l.id], 0.95); var lab = l.label.toUpperCase(); ctx.fillText(lab, 28, b[0] + 22);
        var lw = ctx.measureText(lab).width;
        ctx.font = "10px system-ui, sans-serif"; ctx.fillStyle = "rgba(140,148,170,.75)"; ctx.fillText(n + " agent" + (n === 1 ? "" : "s"), 36 + lw, b[0] + 22);
        spark(l.id, 96 + lw, b[0] + 12, 90, 14);
      });
    }
    /** A lane's activity: its events by hour over the last day, as a small line. */
    function spark(lane, x, y, w, h) {
      var ids = {}; flow.agents.forEach(function (a) { if (a.lane === lane) ids[a.id] = 1; });
      var bins = [], i; for (i = 0; i < 24; i++) bins.push(0);
      var newest = 0; flow.events.forEach(function (e) { if (e.at.length > 5) newest = Math.max(newest, Date.parse(e.at) || 0); });
      flow.events.forEach(function (e) { if (!ids[e.agent] || e.at.length <= 5) return; var hrs = Math.floor((newest - Date.parse(e.at)) / 3600000); if (hrs >= 0 && hrs < 24) bins[23 - hrs]++; });
      var max = Math.max.apply(null, bins); if (!max) return;
      ctx.strokeStyle = rgba(LANE[lane], 0.7); ctx.lineWidth = 1; ctx.beginPath();
      bins.forEach(function (v, j) { var px = x + j * w / 23, py = y + h - v / max * h; if (j) ctx.lineTo(px, py); else ctx.moveTo(px, py); }); ctx.stroke();
    }
    function edges() {
      links.forEach(function (k) {
        if (!k) return;
        var dim = (picked && k.l.from !== picked && k.l.to !== picked) || (walk && !walkOn(k));
        var hot = !dim && (picked || walk);
        var g = ctx.createLinearGradient(k.p[0][0], k.p[0][1], k.p[3][0], k.p[3][1]); g.addColorStop(0, rgba(k.col, dim ? 0.08 : hot ? 0.8 : 0.32)); g.addColorStop(1, rgba(LANE[pos[k.l.to].a.lane] || k.col, dim ? 0.08 : hot ? 0.8 : 0.32));
        ctx.strokeStyle = g; ctx.lineWidth = hot ? 1.8 : 1.1; ctx.beginPath(); ctx.moveTo(k.p[0][0], k.p[0][1]); ctx.bezierCurveTo(k.p[1][0], k.p[1][1], k.p[2][0], k.p[2][1], k.p[3][0], k.p[3][1]); ctx.stroke();
        if (hover === "link:" + k.l.from + ">" + k.l.to || (hot || pos[k.l.from].a.lane === pos[k.l.to].a.lane) && !dim && k.l.gates.length === 0) { var mid = bez(k.p, 0.5); ctx.font = "10px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillStyle = "rgba(190,198,222,.78)"; ctx.fillText(short(k.l.data, 30), mid[0], mid[1] - 8); }
      });
    }
    function motion() {
      ctx.globalCompositeOperation = "lighter";
      comets.forEach(function (c) {
        var k = links[c.l]; if (!k) return;
        var dim = (picked && k.l.from !== picked && k.l.to !== picked) || (walk && !walkOn(k)), a = dim ? 0.15 : 1;
        for (var j = 7; j >= 0; j--) { var t = c.t - j * 0.012; if (t < 0) continue; var q = bez(k.p, t); ctx.fillStyle = rgba(j ? k.col : "#ffffff", a * (j ? 0.5 * (1 - j / 8) : 0.95)); ctx.beginPath(); ctx.arc(q[0], q[1], j ? 2.2 * (1 - j / 10) : 2.1, 0, 6.2832); ctx.fill(); }
        var h = bez(k.p, c.t), gl = ctx.createRadialGradient(h[0], h[1], 0, h[0], h[1], 10); gl.addColorStop(0, rgba(k.col, 0.55 * a)); gl.addColorStop(1, rgba(k.col, 0)); ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(h[0], h[1], 10, 0, 6.2832); ctx.fill();
      });
      sparks.forEach(function (s) { ctx.fillStyle = rgba(s.col, Math.max(0, s.life)); ctx.beginPath(); ctx.arc(s.x, s.y, 1.4, 0, 6.2832); ctx.fill(); });
      ctx.globalCompositeOperation = "source-over";
    }
    function gates() {
      links.forEach(function (k) {
        if (!k) return;
        k.l.gates.forEach(function (gid, i) {
          var p = gatePos(k, i), key = k.l.from + ">" + k.l.to + ":" + gid, f = flashes[key] || 0, g = gateOf(gid), bad = gid === "alarm" || (walk && walk.refused === gid);
          var dim = (picked && k.l.from !== picked && k.l.to !== picked && picked !== "gate:" + gid) || (walk && !walkOn(k) && (!walkStep() || walkStep().at !== gid));
          var col = bad ? "#ff5c7a" : "#5eead4", shake = walk && walk.refused === gid && !o.reduced ? Math.sin(last / 30) * 2 * Math.max(0, 1 - walk.since) : 0;
          ctx.globalAlpha = dim ? 0.25 : 1;
          if (strip(k)) { var m0 = bez(k.p, 0.5); ctx.strokeStyle = rgba(col, 0.25 + 0.6 * f); ctx.setLineDash([2, 3]); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(m0[0], m0[1]); ctx.lineTo(p[0], p[1] - 10); ctx.stroke(); ctx.setLineDash([]); }
          if (f > 0) { ctx.globalCompositeOperation = "lighter"; var gl = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], 30); gl.addColorStop(0, rgba(col, 0.6 * f)); gl.addColorStop(1, rgba(col, 0)); ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(p[0], p[1], 30, 0, 6.2832); ctx.fill(); ctx.strokeStyle = rgba(col, f); ctx.beginPath(); ctx.arc(p[0], p[1], 10 + (1 - f) * 22, 0, 6.2832); ctx.stroke(); ctx.globalCompositeOperation = "source-over"; }
          hex(p[0] + shake, p[1], 10); var hg = ctx.createLinearGradient(p[0], p[1] - 10, p[0], p[1] + 10); hg.addColorStop(0, "rgba(16,26,30,.98)"); hg.addColorStop(1, "rgba(6,10,12,.98)"); ctx.fillStyle = hg; ctx.fill(); ctx.lineWidth = 1.4; ctx.strokeStyle = rgba(col, 0.65 + 0.35 * f); ctx.stroke();
          ctx.fillStyle = col; ctx.font = "500 9px ui-monospace, monospace"; ctx.textAlign = "center"; ctx.fillText(walk && walk.refused === gid ? "✕" : "✓", p[0] + shake, p[1] + 3);
          if (g) { var sp = strip(k), ly = p[1] + 22 + (sp && i % 2 ? 11 : 0); ctx.font = "9.5px system-ui, sans-serif"; ctx.fillStyle = hover === "gate:" + gid || picked === "gate:" + gid ? "rgba(236,255,250,.98)" : rgba(col, 0.8); ctx.fillText(sp ? fit(g.label, 92) : short(g.label, 26), p[0], ly); }
          ctx.globalAlpha = 1;
        });
      });
    }
    function hex(x, y, r) { ctx.beginPath(); for (var i = 0; i < 6; i++) { var t = Math.PI / 6 + i * Math.PI / 3; if (i) ctx.lineTo(x + r * Math.cos(t), y + r * Math.sin(t)); else ctx.moveTo(x + r * Math.cos(t), y + r * Math.sin(t)); } ctx.closePath(); }
    function fit(s, w) { if (ctx.measureText(s).width <= w) return s; var lo = 0, hi = s.length; while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (ctx.measureText(s.slice(0, mid) + "…").width <= w) lo = mid; else hi = mid - 1; } return s.slice(0, lo) + "…"; }
    function short(s, n) { return s.length > n ? s.slice(0, n - 1) + "…" : s; }
    function round(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

    function card(p) {
      if (!p) return; var a = p.a, col = LANE[a.lane], sel = picked === a.id, hov = hover === "agent:" + a.id, run = a.state === "running";
      var step = walkStep(), here = step && step.kind === "agent" && step.at === a.id, dim = (picked && !sel && !near(a.id)) || (walk && !here && !walkVisited(a.id));
      var L = lift[a.id] || 0, breathe = run && !o.reduced ? (Math.sin(last / 380 + hash(a.id) * 6) + 1) / 2 : 0;
      var x = p.x, y = p.y - L * 4, w = CARD_W, h = CARD_H;
      ctx.globalAlpha = dim ? 0.28 : 1;
      // depth: a shadow that grows as the card lifts
      // Flat, a hairline (the enterprise layer): no shadow, no glow; a card that runs or is chosen gets a brighter edge.
      round(x, y, w, h, 6); ctx.fillStyle = "#0a1324"; ctx.fill();
      if (run || sel || here) { ctx.strokeStyle = rgba(here ? "#ffffff" : run ? "#4fd69c" : col, 0.35 + 0.25 * breathe); ctx.lineWidth = 1; round(x - 3, y - 3, w + 6, h + 6, 8); ctx.stroke(); }
      round(x, y, w, h, 6);
      ctx.lineWidth = 1; ctx.strokeStyle = rgba(here ? "#ffffff" : col, sel || here ? 0.8 : hov ? 0.6 : 0.22 + 0.2 * breathe); ctx.stroke();
      ctx.fillStyle = rgba(col, 0.95); ctx.fillRect(x + 12, y, w - 24, 1.5);
      var sc = STATE[a.state] || STATE.unknown;
      ctx.fillStyle = sc; ctx.beginPath(); ctx.arc(x + 14, y + 17, 3.6, 0, 6.2832); ctx.fill();
      if (run && !o.reduced) { ctx.strokeStyle = rgba(sc, 0.6 * (1 - breathe)); ctx.beginPath(); ctx.arc(x + 14, y + 17, 4 + 6 * breathe, 0, 6.2832); ctx.stroke(); }
      var m = MIND[a.mind] || MIND.code, wide = w >= 128, mw;
      ctx.font = "9.5px system-ui, sans-serif";
      if (wide) { mw = ctx.measureText(m[0]).width + 10; round(x + w - mw - 8, y + 9, mw, 15, 7); ctx.fillStyle = rgba(m[1], 0.14); ctx.fill(); ctx.fillStyle = m[1]; ctx.textAlign = "center"; ctx.fillText(m[0], x + w - mw / 2 - 8, y + 20); }
      else { ctx.strokeStyle = m[1]; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(x + w - 12, y + 17, 3.4, 0, 6.2832); ctx.stroke(); mw = 6; }
      ctx.textAlign = "left"; ctx.font = "600 12px system-ui, sans-serif"; ctx.fillStyle = "rgba(242,244,252,.97)"; ctx.fillText(fit(a.label, w - 34 - mw), x + 24, y + 21);
      ctx.font = "10px system-ui, sans-serif"; ctx.fillStyle = "rgba(172,180,202,.85)"; ctx.fillText(fit(a.does, w - 22), x + 12, y + 39);
      ctx.fillStyle = "rgba(130,138,160,.82)"; ctx.fillText(fit((a.state === "unknown" ? "" : a.state + " · ") + (a.runs ? a.runs + " runs" : a.tasks.length + " task" + (a.tasks.length === 1 ? "" : "s")) + (a.last ? " · " + a.last : ""), w - 22), x + 12, y + 55);
      // zoomed in on it: what it may run, under the card
      if (sel && cam.k > 1.2 && a.tasks.length) {
        ctx.font = "9.5px system-ui, sans-serif"; var ty = y + h + 14;
        a.tasks.slice(0, 4).forEach(function (t, i) { var lab = (t.gate === "pin+key" ? "PIN+KEY · " : "") + t.label, tw = Math.min(w + 40, ctx.measureText(lab).width + 14); round(x, ty + i * 19, tw, 16, 8); ctx.fillStyle = "rgba(24,28,42,.95)"; ctx.fill(); ctx.strokeStyle = rgba(col, 0.35); ctx.stroke(); ctx.fillStyle = "rgba(220,226,240,.9)"; ctx.fillText(fit(lab, tw - 12), x + 7, ty + i * 19 + 11); });
      }
      // the vault while the walk-through is there: the CFO's signature, drawn as rings closing
      if (here && a.id === "vault" && walk) { var k = Math.min(1, walk.since / 1.2); for (var r = 0; r < 3; r++) { ctx.strokeStyle = rgba("#f0b45a", 0.8 - r * 0.2); ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, 22 + r * 9, -Math.PI / 2 + r, -Math.PI / 2 + r + k * 6.2832 * (0.6 + r * 0.15)); ctx.stroke(); } if (k >= 1) { ctx.fillStyle = "#f0b45a"; ctx.font = "600 10px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillText("signed: SHA-256 of the exact terms", x + w / 2, y - 10); } }
      ctx.globalAlpha = 1;
    }
    function near(id) { return links.some(function (k) { return k && ((k.l.from === picked && k.l.to === id) || (k.l.to === picked && k.l.from === id)); }); }

    // ---- the walk-through ------------------------------------------------------------------------------------------------
    function walkStep() { return walk ? walk.steps[walk.i] : null; }
    function walkVisited(id) { if (!walk) return false; for (var i = 0; i <= walk.i; i++) if (walk.steps[i].kind === "agent" && walk.steps[i].at === id) return true; return false; }
    function walkOn(k) { if (!walk) return false; var prev = null, i; for (i = walk.i; i >= 0; i--) if (walk.steps[i].kind === "agent") { prev = walk.steps[i].at; break; } var next = null; for (i = walk.i; i < walk.steps.length; i++) if (walk.steps[i].kind === "agent") { next = walk.steps[i].at; break; } return (k.l.from === prev && k.l.to === next) || (k.l.from === prev && walkStep().kind === "gate" && k.l.gates.indexOf(walkStep().at) >= 0); }
    function stepPos(s) { if (s.kind === "agent") return centre(s.at); var w = gateWhere(s.at); return w ? w.p : null; }
    function journey(mode) {
      if (!flow) return; clearTimeout(walkTimer);
      walk = { steps: flow.journey[mode === "tamper" ? "tamper" : "pay"], i: 0, since: 0, from: null, refused: null, mode: mode, at: stepPos(flow.journey.pay[0]) };
      picked = null; enter();
      if (o.reduced) { var tickStep = function () { if (!walk) return; if (walk.i < walk.steps.length - 1) { walk.i++; walk.since = 9; enter(); draw(); walkTimer = setTimeout(tickStep, 2600); } }; draw(); walkTimer = setTimeout(tickStep, 2600); }
    }
    function enter() {
      var s = walkStep(), p = stepPos(s); walk.from = walk.at || p; walk.to = p; walk.since = o.reduced ? 9 : 0;
      if (s.kind === "gate" && s.outcome === "refuse") walk.refused = s.at;
      if (p) fly(p[0], p[1] + 20, Math.min(1.6, Math.max(1.25, 230 / CARD_W)), false);
      if (o.onStep) o.onStep(s, walk.i, walk.steps.length, walk.mode);
    }
    function token() {
      if (!walk || !walk.to) return;
      var t = Math.min(1, walk.since / 1.1), e = ease(t), from = walk.from || walk.to, x = from[0] + (walk.to[0] - from[0]) * e, y = from[1] + (walk.to[1] - from[1]) * e;
      walk.at = [x, y];
      var refused = walk.refused && t >= 1, col = refused ? "#ff5c7a" : "#ffffff";
      ctx.globalCompositeOperation = "lighter";
      var gl = ctx.createRadialGradient(x, y, 0, x, y, 26); gl.addColorStop(0, rgba(refused ? "#ff5c7a" : "#d6c8ff", 0.7)); gl.addColorStop(1, "rgba(0,0,0,0)"); ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(x, y, 26, 0, 6.2832); ctx.fill();
      ctx.globalCompositeOperation = "source-over";
      // the invoice: a small document with a folded corner
      round(x - 7, y - 9, 14, 18, 2); ctx.fillStyle = refused ? "rgba(60,10,20,.95)" : "rgba(250,250,255,.96)"; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = refused ? "#ff5c7a" : "rgba(80,70,140,.8)"; for (var i = 0; i < 3; i++) ctx.fillRect(x - 4, y - 4 + i * 4, i === 2 ? 5 : 8, 1.2);
      if (refused) { ctx.save(); ctx.translate(x, y - 26); ctx.rotate(-0.12); ctx.strokeStyle = "#ff5c7a"; ctx.lineWidth = 1.6; round(-34, -9, 68, 18, 3); ctx.stroke(); ctx.fillStyle = "#ff5c7a"; ctx.font = "700 10px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillText("REFUSED", 0, 4); ctx.restore(); }
    }

    function timeline() {
      var y = H - 44; ctx.fillStyle = "rgba(8,10,16,.94)"; ctx.fillRect(0, y - 16, W, 60); ctx.strokeStyle = "rgba(150,160,200,.12)"; ctx.beginPath(); ctx.moveTo(0, y - 16); ctx.lineTo(W, y - 16); ctx.stroke();
      ctx.font = "600 10px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.fillStyle = "rgba(150,158,180,.8)"; ctx.fillText("WHAT THEY DID", 20, y + 6);
      tickBoxes = [];
      if (!flow.events.length) { ctx.fillStyle = "rgba(130,138,160,.7)"; ctx.font = "11px system-ui, sans-serif"; ctx.fillText("Nothing yet on this machine.", 130, y + 6); return; }
      ctx.save(); ctx.beginPath(); ctx.rect(120, y - 16, W - 120, 60); ctx.clip();
      ctx.font = "11px system-ui, sans-serif";
      var widths = flow.events.map(function (e) { var who = pos[e.agent] ? pos[e.agent].a.label : e.agent, at = e.at.length > 5 ? e.at.slice(11, 16) : e.at; return 52 + ctx.measureText(at + who + short(e.text, 60)).width; });
      var span = widths.reduce(function (a, b) { return a + b; }, 0); if (span && ticker > span) ticker -= span;
      var x = 130 - (o.reduced ? 0 : ticker), i = 0;
      while (x < W && i < flow.events.length * 3) {
        var idx = i % flow.events.length, e = flow.events[idx], who = pos[e.agent] ? pos[e.agent].a.label : e.agent, at = e.at.length > 5 ? e.at.slice(11, 16) : e.at, txt = short(e.text, 60);
        if (x + widths[idx] > 120) {
          var hot = hover === "event:" + idx;
          if (hot) { round(x - 8, y - 9, widths[idx] - 10, 22, 11); ctx.fillStyle = "rgba(40,44,66,.9)"; ctx.fill(); }
          ctx.fillStyle = LEVEL[e.level] || LEVEL.ok; ctx.beginPath(); ctx.arc(x, y + 2, 3, 0, 6.2832); ctx.fill();
          ctx.fillStyle = "rgba(130,138,160,.85)"; ctx.fillText(at, x + 9, y + 6); var w1 = ctx.measureText(at).width;
          ctx.fillStyle = rgba(LANE[(pos[e.agent] || { a: { lane: "assist" } }).a.lane], 0.95); ctx.fillText(who, x + 15 + w1, y + 6); var w2 = ctx.measureText(who).width;
          ctx.fillStyle = "rgba(205,210,226,.9)"; ctx.fillText(txt, x + 21 + w1 + w2, y + 6);
          tickBoxes.push({ x0: x - 8, x1: x - 18 + widths[idx], y0: y - 9, y1: y + 13, idx: idx });
        }
        x += widths[idx]; i++;
      }
      ctx.restore();
    }

    // ---- motion ----------------------------------------------------------------------------------------------------------------
    function frame(t) {
      var dt = last ? Math.min(0.05, (t - last) / 1000) : 0.016; last = t;
      if (canvas.isConnected) seen = true; else if (seen) { stop(); return; }
      var c = 1 - Math.pow(0.002, dt); cam.x += (cam.tx - cam.x) * c; cam.y += (cam.ty - cam.y) * c; cam.k += (cam.tk - cam.k) * c;
      comets.forEach(function (cm) {
        var k = links[cm.l]; if (!k) return;
        var to = pos[k.l.to] && pos[k.l.to].a, before = cm.t;
        cm.t += cm.v * dt * (to && to.state === "running" ? 2.2 : 1);
        k.l.gates.forEach(function (gid, i) { var gt = gateT(k, i); if (before < gt && cm.t >= gt) flashes[k.l.from + ">" + k.l.to + ":" + gid] = Math.max(flashes[k.l.from + ">" + k.l.to + ":" + gid] || 0, 0.8); });
        if (cm.t > 1) cm.t -= 1;
      });
      for (var key in flashes) flashes[key] = Math.max(0, flashes[key] - dt * 1.5);
      flow.agents.forEach(function (a) { var target = hover === "agent:" + a.id || picked === a.id ? 1 : 0; lift[a.id] = (lift[a.id] || 0) + (target - (lift[a.id] || 0)) * Math.min(1, dt * 10); });
      // a running agent sends sparks
      flow.agents.forEach(function (a) { if (a.state === "running" && Math.random() < dt * 6) { var ce = centre(a.id); var ang = Math.random() * 6.2832; sparks.push({ x: ce[0] + Math.cos(ang) * CARD_W * 0.5, y: ce[1] + Math.sin(ang) * CARD_H * 0.5, vx: Math.cos(ang) * 18, vy: Math.sin(ang) * 18 - 6, life: 1, col: "#8ef0a0" }); } });
      sparks = sparks.filter(function (s) { s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt * 0.9; return s.life > 0; });
      if (walk) {
        var before2 = walk.since; walk.since += dt;
        var s = walkStep();
        if (before2 < 1.1 && walk.since >= 1.1 && s.kind === "gate") { var gw = gateWhere(s.at); if (gw) flashes[gw.k.l.from + ">" + gw.k.l.to + ":" + s.at] = 1; }
        if (walk.since > 3.2 && !walk.refused && walk.i < walk.steps.length - 1) { walk.i++; enter(); }
      }
      ticker += dt * 36;
      draw(); raf = requestAnimationFrame(frame);
    }
    function start() { if (running || o.reduced) return; running = true; last = 0; raf = requestAnimationFrame(frame); }
    function stop() { running = false; cancelAnimationFrame(raf); }

    // ---- interaction --------------------------------------------------------------------------------------------------------
    function hit(sx, sy) {
      if (!flow) return null;
      for (var b = 0; b < tickBoxes.length; b++) { var tb = tickBoxes[b]; if (sx >= tb.x0 && sx <= tb.x1 && sy >= tb.y0 && sy <= tb.y1) return { kind: "event", id: String(tb.idx), obj: flow.events[tb.idx] }; }
      if (sy > H - 60 || sy < 66) return null;
      var w = toWorld(sx, sy), x = w[0], y = w[1];
      for (var i = 0; i < flow.agents.length; i++) { var p = pos[flow.agents[i].id]; if (p && x >= p.x && x <= p.x + CARD_W && y >= p.y - 4 && y <= p.y + CARD_H) return { kind: "agent", id: p.a.id, obj: p.a }; }
      for (var j = 0; j < links.length; j++) { var k = links[j]; if (!k) continue; for (var g = 0; g < k.l.gates.length; g++) { var q = gatePos(k, g); if ((q[0] - x) * (q[0] - x) + (q[1] - y) * (q[1] - y) < 225) return { kind: "gate", id: k.l.gates[g], obj: gateOf(k.l.gates[g]) }; } }
      for (var m = 0; m < links.length; m++) { var l = links[m]; if (!l) continue; for (var s = 0; s <= 24; s++) { var bb = bez(l.p, s / 24); if ((bb[0] - x) * (bb[0] - x) + (bb[1] - y) * (bb[1] - y) < 64) return { kind: "link", id: l.l.from + ">" + l.l.to, obj: l.l }; } }
      return null;
    }
    var drag = null;
    canvas.addEventListener("mousedown", function (e) { drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false }; });
    window.addEventListener("mouseup", function () { var d = drag; setTimeout(function () { if (drag === d) drag = null; }, 0); });
    canvas.addEventListener("mousemove", function (e) {
      var r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; mouse = [x, y];
      if (drag && e.buttons) { drag.moved = drag.moved || Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 4; fly(drag.cx - (e.clientX - drag.x) / cam.k, drag.cy - (e.clientY - drag.y) / cam.k, cam.k, true); if (o.reduced) draw(); return; }
      var h = hit(x, y), key = h ? h.kind + ":" + h.id : null;
      canvas.style.cursor = h && h.kind !== "link" ? "pointer" : drag ? "grabbing" : "grab";
      if (key !== hover) { hover = key; if (o.reduced) draw(); }
      if (o.onHover) o.onHover(h, x, y);
    });
    canvas.addEventListener("mouseleave", function () { hover = null; if (o.onHover) o.onHover(null); if (o.reduced) draw(); });
    canvas.addEventListener("click", function (e) {
      if (drag && drag.moved) return;
      var r = canvas.getBoundingClientRect(), h = hit(e.clientX - r.left, e.clientY - r.top);
      if (!h) { stopWalk(); overview(false); if (o.onPick) o.onPick(null); return; }
      if (h.kind === "event") { var ag = h.obj.agent; if (pos[ag]) { focus(ag); if (o.onPick) o.onPick({ kind: "agent", id: ag, obj: pos[ag].a }); } return; }
      if (h.kind === "agent") focus(h.id);
      if (h.kind === "gate") { var gw = gateWhere(h.id); if (gw) { picked = "gate:" + h.id; fly(gw.p[0], gw.p[1], 1.8, false); flashes[gw.k.l.from + ">" + gw.k.l.to + ":" + h.id] = 1; } }
      if (o.onPick) o.onPick(h); if (o.reduced) draw();
    });
    // Wheel, pinch and touch (gestures.js): zoom about the pointer, eased by the clock in frame().
    if (window.PurserGestures) window.PurserGestures.attach(canvas, {
      zoomAt: function (f, x, y) { var k = Math.max(0.6, Math.min(3, cam.tk * f)), wx = cam.tx + (x - W / 2) / cam.tk, wy = cam.ty + (y - H / 2) / cam.tk; fly(wx - (x - W / 2) / k, wy - (y - H / 2) / k, k, o.reduced); if (o.reduced) draw(); },
      panBy: function (dx, dy) { fly(cam.tx - dx / cam.tk, cam.ty - dy / cam.tk, cam.tk, true); if (o.reduced) draw(); },
    });
    canvas.addEventListener("keydown", function (e) {
      if (!flow) return;
      if (e.key === "Escape") { stopWalk(); overview(false); if (o.onPick) o.onPick(null); return; }
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault(); var ids = ORDER.filter(function (id) { return pos[id]; }), i = ids.indexOf(picked), n = ids[(i + (e.key === "ArrowRight" ? 1 : ids.length - 1) + (i < 0 ? 1 : 0)) % ids.length];
        focus(n); if (o.onPick) o.onPick({ kind: "agent", id: n, obj: pos[n].a });
      }
    });
    window.addEventListener("resize", function () { if (flow) { layout(); if (!picked && !walk) overview(true); if (o.reduced) draw(); } });
    function stopWalk() { clearTimeout(walkTimer); walk = null; if (o.onStep) o.onStep(null); }

    return {
      set: set, start: start, stop: stop,
      redraw: function () { layout(); if (!picked && !walk) overview(true); draw(); },
      journey: journey, overview: function () { stopWalk(); overview(false); },
      pick: function (id) { if (pos[id]) focus(id); },
    };
  }

  window.PurserBrainFlow = { create: create };
})();
