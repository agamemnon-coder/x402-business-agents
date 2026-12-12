// Purser Brain, the agents' flow (BRAIN.md, "Flow"): which AI agent does what, live.
//   - Four lanes: agentic banking (invoice, Reader, Checker, Coder, Payer, Vault, the bank rail), Sentinel and the guard,
//     Knowledge and Ask, Release. Each agent a card: its state (running ones breathe), what it does, what thinks in it
//     (Claude, code, a person, the rail), its runs and its last activity.
//   - The hand-offs as curves with what flows along them; comets travel each one, faster into an agent that is running.
//   - On the money lane the money path's checks stand as gates; a gate flashes as a comet passes it. Hover a gate for
//     its invariant and the function that holds it.
//   - Underneath, one timeline of what the agents did (the hub's activity and logs, the audit log's runs, Sentinel's
//     findings), drifting past; under reduced motion it stands still and so do the comets.
// Canvas only, built from data (no markup strings, Trusted Types); names drawn are text, never parsed.
/* global document, window, requestAnimationFrame, cancelAnimationFrame */
"use strict";
(function () {
  var LANE = { money: "#8ab4ff", security: "#5eead4", assist: "#b39dfc", ship: "#f0b45a" };
  var MIND = { claude: ["Claude", "#d6c8ff"], code: ["code", "#9aa7bd"], person: ["a person", "#f0b45a"], rail: ["the rail", "#7ee0b5"] };
  var STATE = { running: "#8ef0a0", ok: "#5eead4", ready: "#5eead4", waiting: "#f0b45a", failed: "#ff5c7a", unknown: "#6c7288" };
  var LEVEL = { ok: "#5eead4", warn: "#f0b45a", bad: "#ff5c7a" };
  // Where each agent sits: its column on the money lane's grid of seven.
  var COL = { invoice: 0, reader: 1, checker: 2, coder: 3, payer: 4, vault: 5, rail: 6, sentinel: 1, guard: 3, defense: 5, knowledge: 2, ask: 4, osagent: 6, release: 1 };
  var CARD_W = 148, CARD_H = 66;

  function hash(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; }
  function rgba(hex, a) { var v = parseInt(hex.slice(1), 16); return "rgba(" + (v >> 16) + "," + ((v >> 8) & 255) + "," + (v & 255) + "," + a + ")"; }

  function create(canvas, o) {
    var ctx = canvas.getContext("2d"), W = 0, H = 0, dpr = 1, flow = null, pos = {}, links = [], comets = [], flashes = {}, raf = 0, running = false, last = 0, hover = null, picked = null;
    var laneY = {}, ticker = 0;

    function set(f) { flow = f; comets = []; links = []; layout(); f.links.forEach(function (l, i) { for (var k = 0; k < (l.gates.length ? 3 : 2); k++) comets.push({ l: i, t: hash(l.from + l.to + k), v: 0.12 + hash(l.to + k) * 0.08 }); }); if (o.reduced) draw(); else start(); }

    function layout() {
      var r = canvas.getBoundingClientRect(); dpr = window.devicePixelRatio || 1;
      W = r.width; H = r.height; canvas.width = Math.max(1, W * dpr); canvas.height = Math.max(1, H * dpr);
      if (!flow) return;
      var left = 26, right = 20, top = 76, bottom = 64, lanes = flow.lanes, weights = { money: 1.2, security: 1, assist: 0.9, ship: 0.85 };
      var total = lanes.reduce(function (s, l) { return s + weights[l.id]; }, 0), y = top, avail = H - top - bottom;
      lanes.forEach(function (l) { var h = avail * weights[l.id] / total; laneY[l.id] = [y, y + h]; y += h; });
      var step = (W - left - right) / 7;
      CARD_W = Math.max(88, Math.min(170, step - 12));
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
    function gateT(link, i) { return (i + 1) / (link.l.gates.length + 1); }
    /** Where gate i of a link is drawn: on the curve, or for a short hand-off on one lane, in a strip under the cards. */
    function strip(k) { return Math.abs(k.p[3][1] - k.p[0][1]) < 2 && k.p[3][0] - k.p[0][0] < 90; }
    function gatePos(k, i) {
      if (!strip(k)) return bez(k.p, gateT(k, i));
      var n = k.l.gates.length, mid = (k.p[0][0] + k.p[3][0]) / 2;
      return [mid + (i - (n - 1) / 2) * 30, k.p[0][1] + CARD_H / 2 + 30];
    }

    // ---- drawing --------------------------------------------------------------------------------------------------
    function draw() {
      if (!flow) return;
      var r = canvas.getBoundingClientRect(); if (Math.abs(r.width - W) > 1 || Math.abs(r.height - H) > 1) layout();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
      var bg = ctx.createRadialGradient(W * 0.55, H * 0.35, 0, W * 0.55, H * 0.35, Math.max(W, H) * 0.8); bg.addColorStop(0, "rgba(40,36,80,.20)"); bg.addColorStop(1, "rgba(0,0,0,0)"); ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
      // header
      ctx.font = "600 12px system-ui, sans-serif"; ctx.fillStyle = "rgba(236,238,248,.92)"; ctx.textAlign = "left"; ctx.fillText("Who does what", 20, 28);
      ctx.font = "11px system-ui, sans-serif"; ctx.fillStyle = "rgba(160,168,192,.75)"; ctx.fillText(flow.sentence, 20, 46);
      var lx = W - 20; ctx.textAlign = "right";
      ["claude", "code", "person", "rail"].reverse().forEach(function (k) { var m = MIND[k], w = ctx.measureText(m[0]).width; ctx.fillStyle = "rgba(170,178,200,.8)"; ctx.fillText(m[0], lx, 28); ctx.fillStyle = m[1]; ctx.beginPath(); ctx.arc(lx - w - 8, 24, 3.5, 0, 6.2832); ctx.fill(); lx -= w + 26; });
      if (flow.cloud.decisions !== "readable") { ctx.textAlign = "left"; ctx.fillStyle = "rgba(240,180,90,.8)"; ctx.fillText("The money agents' own decisions are in Purser Cloud: not readable on this machine yet", 20, 62); }
      // lanes
      flow.lanes.forEach(function (l, i) {
        var b = laneY[l.id]; if (!b) return;
        if (i) { ctx.strokeStyle = "rgba(150,160,200,.08)"; ctx.beginPath(); ctx.moveTo(16, b[0]); ctx.lineTo(W - 16, b[0]); ctx.stroke(); }
        var g = ctx.createLinearGradient(0, b[0], 0, b[1]); g.addColorStop(0, rgba(LANE[l.id], 0.06)); g.addColorStop(1, rgba(LANE[l.id], 0)); ctx.fillStyle = g; ctx.fillRect(16, b[0] + 4, W - 32, b[1] - b[0] - 8);
        ctx.fillStyle = rgba(LANE[l.id], 0.95); ctx.fillRect(16, b[0] + 8, 2, b[1] - b[0] - 16);
        var n = flow.agents.filter(function (a) { return a.lane === l.id; }).length;
        ctx.font = "600 10px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.fillStyle = rgba(LANE[l.id], 0.95); var lab = l.label.toUpperCase(); ctx.fillText(lab, 26, b[0] + 20);
        ctx.font = "10px system-ui, sans-serif"; ctx.fillStyle = "rgba(140,148,170,.7)"; ctx.fillText(n + " agent" + (n === 1 ? "" : "s"), 34 + ctx.measureText(lab).width * 1.08, b[0] + 20);
      });
      // links, then what is written on them, then the comets
      links.forEach(function (k) {
        if (!k) return;
        var hot = picked && (k.l.from === picked || k.l.to === picked);
        var g = ctx.createLinearGradient(k.p[0][0], k.p[0][1], k.p[3][0], k.p[3][1]); g.addColorStop(0, rgba(k.col, hot ? 0.75 : 0.32)); g.addColorStop(1, rgba(LANE[pos[k.l.to].a.lane] || k.col, hot ? 0.75 : 0.32));
        ctx.strokeStyle = g; ctx.lineWidth = hot ? 1.8 : 1.1; ctx.beginPath(); ctx.moveTo(k.p[0][0], k.p[0][1]); ctx.bezierCurveTo(k.p[1][0], k.p[1][1], k.p[2][0], k.p[2][1], k.p[3][0], k.p[3][1]); ctx.stroke();
        var mid = bez(k.p, k.l.gates.length ? 0.5 / (k.l.gates.length + 1) + 0.02 : 0.5);
        if (hover === "link:" + k.l.from + ">" + k.l.to || (hot || pos[k.l.from].a.lane === pos[k.l.to].a.lane) && k.l.gates.length === 0) { ctx.font = "10px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillStyle = "rgba(190,198,222,.72)"; ctx.fillText(short(k.l.data, 30), mid[0], mid[1] - 8); }
      });
      ctx.globalCompositeOperation = "lighter";
      comets.forEach(function (c) {
        var k = links[c.l]; if (!k) return;
        for (var j = 7; j >= 0; j--) { var t = c.t - j * 0.012; if (t < 0) continue; var q = bez(k.p, t); ctx.fillStyle = rgba(j ? k.col : "#ffffff", j ? 0.5 * (1 - j / 8) : 0.95); ctx.beginPath(); ctx.arc(q[0], q[1], j ? 2.2 * (1 - j / 10) : 2.1, 0, 6.2832); ctx.fill(); }
        var h = bez(k.p, c.t), gl = ctx.createRadialGradient(h[0], h[1], 0, h[0], h[1], 10); gl.addColorStop(0, rgba(k.col, 0.55)); gl.addColorStop(1, rgba(k.col, 0)); ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(h[0], h[1], 10, 0, 6.2832); ctx.fill();
      });
      ctx.globalCompositeOperation = "source-over";
      // gates on their links
      links.forEach(function (k) {
        if (!k) return;
        k.l.gates.forEach(function (gid, i) {
          var p = gatePos(k, i), f = flashes[k.l.from + ">" + k.l.to + ":" + gid] || 0, g = gateOf(gid);
          if (strip(k)) { var m0 = bez(k.p, 0.5); ctx.strokeStyle = "rgba(94,234,212," + (0.25 + 0.6 * f) + ")"; ctx.setLineDash([2, 3]); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(m0[0], m0[1]); ctx.lineTo(p[0], p[1] - 9); ctx.stroke(); ctx.setLineDash([]); }
          if (f > 0) { ctx.globalCompositeOperation = "lighter"; var gl = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], 26); gl.addColorStop(0, "rgba(94,234,212," + 0.55 * f + ")"); gl.addColorStop(1, "rgba(94,234,212,0)"); ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(p[0], p[1], 26, 0, 6.2832); ctx.fill(); ctx.globalCompositeOperation = "source-over"; }
          hex(p[0], p[1], 9); ctx.fillStyle = "rgba(8,14,18,.95)"; ctx.fill(); ctx.lineWidth = 1.4; ctx.strokeStyle = rgba(gid === "alarm" ? "#ff5c7a" : "#5eead4", 0.65 + 0.35 * f); ctx.stroke();
          ctx.fillStyle = gid === "alarm" ? "#ff8aa0" : "#5eead4"; ctx.font = "700 8px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillText("✓", p[0], p[1] + 3);
          if (g) { var sp = strip(k), ly = p[1] + 21 + (sp && i % 2 ? 11 : 0); ctx.font = "9.5px system-ui, sans-serif"; ctx.fillStyle = hover === "gate:" + gid ? "rgba(236,255,250,.98)" : "rgba(150,226,210,.78)"; ctx.fillText(sp ? fit(g.label, 92) : short(g.label, 26), p[0], ly); }
        });
      });
      // cards
      flow.agents.forEach(function (a) { card(pos[a.id]); });
      // the timeline
      timeline();
    }
    function hex(x, y, r) { ctx.beginPath(); for (var i = 0; i < 6; i++) { var t = Math.PI / 6 + i * Math.PI / 3; if (i) ctx.lineTo(x + r * Math.cos(t), y + r * Math.sin(t)); else ctx.moveTo(x + r * Math.cos(t), y + r * Math.sin(t)); } ctx.closePath(); }
    /** Text cut to a width in pixels, at the current font. */
    function fit(s, w) { if (ctx.measureText(s).width <= w) return s; var lo = 0, hi = s.length; while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (ctx.measureText(s.slice(0, mid) + "…").width <= w) lo = mid; else hi = mid - 1; } return s.slice(0, lo) + "…"; }
    function short(s, n) { return s.length > n ? s.slice(0, n - 1) + "…" : s; }
    function gateOf(id) { for (var i = 0; i < flow.gates.length; i++) if (flow.gates[i].id === id) return flow.gates[i]; return null; }
    function card(p) {
      if (!p) return; var a = p.a, col = LANE[a.lane], sel = picked === a.id, hov = hover === "agent:" + a.id, run = a.state === "running";
      var breathe = run && !o.reduced ? (Math.sin(last / 380) + 1) / 2 : 0;
      if (run || sel) { ctx.globalCompositeOperation = "lighter"; var g0 = ctx.createRadialGradient(p.x + CARD_W / 2, p.y + CARD_H / 2, 10, p.x + CARD_W / 2, p.y + CARD_H / 2, CARD_W * 0.8); g0.addColorStop(0, rgba(run ? "#8ef0a0" : col, 0.10 + 0.10 * breathe)); g0.addColorStop(1, rgba(col, 0)); ctx.fillStyle = g0; ctx.fillRect(p.x - 40, p.y - 40, CARD_W + 80, CARD_H + 80); ctx.globalCompositeOperation = "source-over"; }
      round(p.x, p.y, CARD_W, CARD_H, 10);
      var g = ctx.createLinearGradient(p.x, p.y, p.x, p.y + CARD_H); g.addColorStop(0, "rgba(22,25,38,.96)"); g.addColorStop(1, "rgba(10,12,18,.96)"); ctx.fillStyle = g; ctx.fill();
      ctx.lineWidth = sel ? 1.6 : 1; ctx.strokeStyle = rgba(col, sel ? 0.95 : hov ? 0.7 : 0.35 + 0.3 * breathe); ctx.stroke();
      ctx.fillStyle = rgba(col, 0.9); ctx.fillRect(p.x + 10, p.y, CARD_W - 20, 1.5);
      var sc = STATE[a.state] || STATE.unknown;
      ctx.fillStyle = sc; ctx.beginPath(); ctx.arc(p.x + 14, p.y + 17, 3.6, 0, 6.2832); ctx.fill();
      if (run && !o.reduced) { ctx.strokeStyle = rgba(sc, 0.6 * (1 - breathe)); ctx.beginPath(); ctx.arc(p.x + 14, p.y + 17, 4 + 6 * breathe, 0, 6.2832); ctx.stroke(); }
      var m = MIND[a.mind] || MIND.code, wide = CARD_W >= 128, mw;
      ctx.font = "9.5px system-ui, sans-serif";
      if (wide) { mw = ctx.measureText(m[0]).width + 10; round(p.x + CARD_W - mw - 8, p.y + 9, mw, 15, 7); ctx.fillStyle = rgba(m[1], 0.14); ctx.fill(); ctx.fillStyle = m[1]; ctx.textAlign = "center"; ctx.fillText(m[0], p.x + CARD_W - mw / 2 - 8, p.y + 20); }
      else { ctx.strokeStyle = m[1]; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(p.x + CARD_W - 12, p.y + 17, 3.4, 0, 6.2832); ctx.stroke(); mw = 6; }
      ctx.textAlign = "left"; ctx.font = "600 12px system-ui, sans-serif"; ctx.fillStyle = "rgba(240,242,250,.96)"; ctx.fillText(fit(a.label, CARD_W - 34 - mw), p.x + 24, p.y + 21);
      ctx.font = "10px system-ui, sans-serif"; ctx.fillStyle = "rgba(170,178,200,.82)"; ctx.fillText(fit(a.does, CARD_W - 22), p.x + 12, p.y + 39);
      ctx.fillStyle = "rgba(130,138,160,.8)"; ctx.fillText(fit((a.state === "unknown" ? "" : a.state + " · ") + (a.runs ? a.runs + " runs" : a.tasks.length + " task" + (a.tasks.length === 1 ? "" : "s")) + (a.last ? " · " + a.last : ""), CARD_W - 22), p.x + 12, p.y + 55);
    }
    function round(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
    function timeline() {
      var y = H - 40; ctx.fillStyle = "rgba(10,12,18,.9)"; ctx.fillRect(0, y - 14, W, 54); ctx.strokeStyle = "rgba(150,160,200,.10)"; ctx.beginPath(); ctx.moveTo(0, y - 14); ctx.lineTo(W, y - 14); ctx.stroke();
      ctx.font = "500 10px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.fillStyle = "rgba(150,158,180,.75)"; ctx.fillText("WHAT THEY DID", 20, y + 6);
      if (!flow.events.length) { ctx.fillStyle = "rgba(130,138,160,.7)"; ctx.font = "11px system-ui, sans-serif"; ctx.fillText("Nothing yet on this machine.", 130, y + 6); return; }
      ctx.save(); ctx.beginPath(); ctx.rect(120, y - 14, W - 120, 54); ctx.clip();
      var x = 130 - ticker, i = 0, span = 0, items = flow.events.map(function (e) { var ag = pos[e.agent]; return { e: e, who: ag ? ag.a.label : e.agent }; });
      ctx.font = "11px system-ui, sans-serif";
      items.forEach(function (it) { span += ctx.measureText(it.e.at.slice(-8, -3) + "  " + it.who + "  " + it.e.text).width + 48; });
      while (x < W && i < items.length * 3) {
        var it = items[i % items.length], at = it.e.at.length > 5 ? it.e.at.slice(11, 16) : it.e.at;
        ctx.fillStyle = LEVEL[it.e.level] || LEVEL.ok; ctx.beginPath(); ctx.arc(x, y + 2, 3, 0, 6.2832); ctx.fill();
        ctx.fillStyle = "rgba(130,138,160,.85)"; ctx.fillText(at, x + 9, y + 6); var w1 = ctx.measureText(at).width;
        ctx.fillStyle = rgba(LANE[(pos[it.e.agent] || { a: { lane: "assist" } }).a.lane], 0.95); ctx.fillText(it.who, x + 15 + w1, y + 6); var w2 = ctx.measureText(it.who).width;
        ctx.fillStyle = "rgba(205,210,226,.88)"; ctx.fillText(short(it.e.text, 60), x + 21 + w1 + w2, y + 6);
        x += 48 + w1 + w2 + ctx.measureText(short(it.e.text, 60)).width; i++;
      }
      ctx.restore();
      if (span && ticker > span) ticker -= span;
    }

    // ---- motion -------------------------------------------------------------------------------------------------------
    function frame(t) {
      var dt = last ? Math.min(0.05, (t - last) / 1000) : 0.016; last = t;
      if (!document.body.contains(canvas)) { stop(); return; }
      comets.forEach(function (c) {
        var k = links[c.l]; if (!k) return;
        var to = pos[k.l.to] && pos[k.l.to].a, before = c.t;
        c.t += c.v * dt * (to && to.state === "running" ? 2.2 : 1);
        k.l.gates.forEach(function (gid, i) { var gt = gateT(k, i); if (before < gt && c.t >= gt) flashes[k.l.from + ">" + k.l.to + ":" + gid] = 1; });
        if (c.t > 1) c.t -= 1;
      });
      for (var key in flashes) { flashes[key] = Math.max(0, flashes[key] - dt * 1.6); }
      ticker += dt * 38;
      draw(); raf = requestAnimationFrame(frame);
    }
    function start() { if (running || o.reduced) return; running = true; last = 0; raf = requestAnimationFrame(frame); }
    function stop() { running = false; cancelAnimationFrame(raf); }

    // ---- interaction: hover a card, a gate or a link; click a card or a gate --------------------------------------------
    function hit(x, y) {
      if (!flow) return null;
      for (var i = 0; i < flow.agents.length; i++) { var p = pos[flow.agents[i].id]; if (p && x >= p.x && x <= p.x + CARD_W && y >= p.y && y <= p.y + CARD_H) return { kind: "agent", id: p.a.id, obj: p.a }; }
      for (var j = 0; j < links.length; j++) { var k = links[j]; if (!k) continue; for (var g = 0; g < k.l.gates.length; g++) { var q = gatePos(k, g); if ((q[0] - x) * (q[0] - x) + (q[1] - y) * (q[1] - y) < 196) return { kind: "gate", id: k.l.gates[g], obj: gateOf(k.l.gates[g]) }; } }
      for (var m = 0; m < links.length; m++) { var l = links[m]; if (!l) continue; for (var s = 0; s <= 20; s++) { var b = bez(l.p, s / 20); if ((b[0] - x) * (b[0] - x) + (b[1] - y) * (b[1] - y) < 64) return { kind: "link", id: l.l.from + ">" + l.l.to, obj: l.l }; } }
      return null;
    }
    canvas.addEventListener("mousemove", function (e) {
      var r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, h = hit(x, y), key = h ? h.kind + ":" + h.id : null;
      canvas.style.cursor = h && h.kind !== "link" ? "pointer" : "default";
      if (key !== hover) { hover = key; if (o.reduced) draw(); }
      if (o.onHover) o.onHover(h, x, y);
    });
    canvas.addEventListener("mouseleave", function () { hover = null; if (o.onHover) o.onHover(null); if (o.reduced) draw(); });
    canvas.addEventListener("click", function (e) { var r = canvas.getBoundingClientRect(), h = hit(e.clientX - r.left, e.clientY - r.top); picked = h && h.kind === "agent" ? h.id : null; if (o.onPick) o.onPick(h); if (o.reduced) draw(); });
    window.addEventListener("resize", function () { if (flow) { layout(); if (o.reduced) draw(); } });

    return { set: set, start: start, stop: stop, redraw: function () { layout(); draw(); }, pick: function (id) { picked = id; if (o.reduced) draw(); } };
  }

  window.PurserBrainFlow = { create: create };
})();
