// Purser Brain, the command centre (BRAIN.md, "Command"): the whole posture on one screen, from brain.command.
//   - The threat gauge: the level and its posture, with the reasons that make it, largest first.
//   - The radar: every weak spot a blip in its sector (money path, keys, agents, OS, network, operations), nearer the
//     centre the worse it is; the sweep lights each blip as it passes. Point at one for what and where; click to pin it.
//   - Tiles: counts read here, each with what it says. The pulse: what the notes learned and changed, 28 days.
//   - The feed: what the agents did, newest first, scrolling. The gates: the money path's checks, standing.
// Under reduced motion it stands still. Canvas only, from data; every text is drawn as text, never parsed.
/* global window, requestAnimationFrame, cancelAnimationFrame */
"use strict";
(function () {
  var SEV = { critical: "#ff5d6c", high: "#f59f6b", medium: "#f0d45a", low: "#8ab4ff" };
  var LVL = { ok: "#5eead4", warn: "#f0b45a", bad: "#ff5d6c" };
  var POST = { calm: "#5eead4", guarded: "#8ab4ff", elevated: "#f0d45a", high: "#f59f6b", severe: "#ff5d6c" };
  function rgba(hex, a) { var v = parseInt(hex.slice(1), 16); return "rgba(" + (v >> 16) + "," + ((v >> 8) & 255) + "," + (v & 255) + "," + a + ")"; }

  function create(canvas, o) {
    var ctx = canvas.getContext("2d"), W = 0, H = 0, dpr = 1, d = null, raf = 0, running = false, t0 = 0, t = 0, seen = false;
    var shown = 0, sweep = 0, hover = null, pinned = null, spots = [], lit = {}, feedY = 0;

    function set(data) { d = data; lit = {}; if (o.reduced) { shown = d.threat.level; draw(); } else start(); }
    function size() { var r = canvas.getBoundingClientRect(); dpr = window.devicePixelRatio || 1; if (Math.abs(r.width - W) > 1 || Math.abs(r.height - H) > 1) { W = r.width; H = r.height; canvas.width = Math.max(1, W * dpr); canvas.height = Math.max(1, H * dpr); } }
    function text(s, x, y, font, col, align) { ctx.font = font; ctx.fillStyle = col; ctx.textAlign = align || "left"; ctx.fillText(s, x, y); }
    function clip(s, w, font) { ctx.font = font; if (ctx.measureText(s).width <= w) return s; while (s.length > 1 && ctx.measureText(s + "…").width > w) s = s.slice(0, -1); return s + "…"; }
    function panel(x, y, w, h, title) {
      ctx.fillStyle = "rgba(14,18,34,.72)"; ctx.strokeStyle = "rgba(138,180,255,.18)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x + 10, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h - 10); ctx.lineTo(x + w - 10, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + 10); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = "rgba(138,180,255,.6)"; ctx.beginPath(); ctx.moveTo(x, y + 18); ctx.lineTo(x, y + 10); ctx.lineTo(x + 10, y); ctx.lineTo(x + 28, y); ctx.stroke();
      if (title) text(clip(title.toUpperCase(), w - 40, "600 10px system-ui, sans-serif"), x + 14, y + 18, "600 10px system-ui, sans-serif", "rgba(160,190,255,.75)");
    }
    function grid() {
      ctx.fillStyle = "#03050c"; ctx.fillRect(0, 0, W, H);
      var g = ctx.createRadialGradient(W * 0.42, H * 0.45, 0, W * 0.42, H * 0.45, Math.max(W, H) * 0.75); g.addColorStop(0, "rgba(40,50,110,.30)"); g.addColorStop(1, "rgba(0,0,0,0)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = "rgba(120,150,255,.05)"; ctx.lineWidth = 1; var s = 28;
      for (var y = 0, row = 0; y < H + s; y += s * 0.866, row++) for (var x = (row % 2) * s / 2; x < W + s; x += s) { ctx.beginPath(); for (var k = 0; k < 6; k++) { var a = Math.PI / 3 * k + Math.PI / 6; ctx.lineTo(x + Math.cos(a) * s * 0.5, y + Math.sin(a) * s * 0.5); } ctx.closePath(); ctx.stroke(); }
      if (!o.reduced) { var sy = (t * 60) % H; var sl = ctx.createLinearGradient(0, sy - 40, 0, sy); sl.addColorStop(0, "rgba(120,160,255,0)"); sl.addColorStop(1, "rgba(120,160,255,.05)"); ctx.fillStyle = sl; ctx.fillRect(0, sy - 40, W, 40); }
    }

    // ---- the threat gauge ---------------------------------------------------------------------------------------------
    function gauge(x, y, w, h) {
      panel(x, y, w, h, "Threat level");
      var cx = x + w / 2, cy = y + 30 + Math.min(w * 0.42, h * 0.36), r = Math.min(w * 0.38, h * 0.32), a0 = Math.PI * 0.8, a1 = Math.PI * 2.2;
      var col = POST[d.threat.posture];
      for (var i = 0; i < 50; i++) {
        var f = i / 50, a = a0 + (a1 - a0) * f, on = f * 100 < shown;
        var cc = f < 0.12 ? POST.calm : f < 0.35 ? POST.guarded : f < 0.6 ? POST.elevated : f < 0.8 ? POST.high : POST.severe;
        ctx.strokeStyle = on ? cc : "rgba(255,255,255,.07)"; ctx.lineWidth = 7;
        ctx.beginPath(); ctx.arc(cx, cy, r, a + 0.01, a + (a1 - a0) / 50 - 0.02); ctx.stroke();
      }
      ctx.strokeStyle = rgba(col, 0.25); ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, r - 14, a0, a1); ctx.stroke();
      if (!o.reduced) { ctx.strokeStyle = rgba(col, 0.5); ctx.setLineDash([2, 8]); ctx.lineDashOffset = -t * 20; ctx.beginPath(); ctx.arc(cx, cy, r + 12, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
      var na = a0 + (a1 - a0) * shown / 100;
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx + Math.cos(na) * (r - 22), cy + Math.sin(na) * (r - 22)); ctx.lineTo(cx + Math.cos(na) * (r + 6), cy + Math.sin(na) * (r + 6)); ctx.stroke();
      ctx.shadowColor = col; ctx.shadowBlur = 18;
      text(String(Math.round(shown)), cx, cy + 10, "700 " + Math.round(r * 0.62) + "px system-ui, sans-serif", "#fff", "center");
      ctx.shadowBlur = 0;
      text(d.threat.posture.toUpperCase(), cx, cy + 10 + r * 0.42, "700 13px system-ui, sans-serif", col, "center");
      var ly = cy + r + 26;
      text("What makes it", x + 14, ly, "600 11px system-ui, sans-serif", "rgba(255,255,255,.6)");
      d.threat.why.slice(0, 5).forEach(function (s, i) { text("› " + clip(s, w - 34, "12px system-ui, sans-serif"), x + 14, ly + 18 + i * 17, "12px system-ui, sans-serif", i === 0 ? "#fff" : "rgba(255,255,255,.7)"); });
      if (!d.threat.why.length) text("Nothing weak read.", x + 14, ly + 18, "12px system-ui, sans-serif", LVL.ok);
    }

    // ---- the radar ----------------------------------------------------------------------------------------------------
    function radar(x, y, w, h) {
      panel(x, y, w, h, "Radar · weak spots by sector");
      var cx = x + w / 2, cy = y + h / 2 + 10, R = Math.max(40, Math.min(w / 2 - 92, h / 2 - 44)), n = d.sectors.length, span = Math.PI * 2 / n;
      var rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, R); rg.addColorStop(0, "rgba(40,80,160,.20)"); rg.addColorStop(1, "rgba(10,20,50,.05)"); ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(138,180,255,.16)"; ctx.lineWidth = 1;
      [0.25, 0.45, 0.68, 0.88, 1].forEach(function (f) { ctx.beginPath(); ctx.arc(cx, cy, R * f, 0, Math.PI * 2); ctx.stroke(); });
      ["critical", "high", "medium", "low"].forEach(function (s, i) { text(s, cx + 4, cy - R * [0.25, 0.45, 0.68, 0.88][i] + 12, "9px system-ui, sans-serif", rgba(SEV[s], 0.55)); });
      d.sectors.forEach(function (s, i) {
        var a = i * span - Math.PI / 2;
        ctx.strokeStyle = "rgba(138,180,255,.14)"; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); ctx.stroke();
        if (s.worst) { ctx.strokeStyle = rgba(SEV[s.worst], 0.7); ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(cx, cy, R + 6, a + 0.04, a + span - 0.04); ctx.stroke(); ctx.lineWidth = 1; }
        var m = a + span / 2, lx = cx + Math.cos(m) * (R + 22), ly = cy + Math.sin(m) * (R + 22);
        text(s.label, lx, ly, "600 11px system-ui, sans-serif", "rgba(255,255,255,.8)", Math.cos(m) > 0.3 ? "left" : Math.cos(m) < -0.3 ? "right" : "center");
        text(s.weak + " weak", lx, ly + 13, "10px system-ui, sans-serif", s.worst ? SEV[s.worst] : "rgba(255,255,255,.4)", Math.cos(m) > 0.3 ? "left" : Math.cos(m) < -0.3 ? "right" : "center");
      });
      // The sweep: a fading wedge behind the beam.
      var sa = sweep - Math.PI / 2;
      if (!o.reduced) {
        for (var k = 0; k < 24; k++) { ctx.fillStyle = "rgba(94,234,212," + (0.12 * (1 - k / 24)) + ")"; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, sa - (k + 1) * 0.03, sa - k * 0.03); ctx.closePath(); ctx.fill(); }
        ctx.strokeStyle = "rgba(94,234,212,.8)"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(sa) * R, cy + Math.sin(sa) * R); ctx.stroke();
      }
      spots = [];
      d.blips.forEach(function (b) {
        var a = b.angle - Math.PI / 2, px = cx + Math.cos(a) * R * b.r, py = cy + Math.sin(a) * R * b.r;
        var diff = ((sweep - b.angle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
        if (diff < 0.05) lit[b.id] = t;
        var glow = o.reduced ? 0.7 : Math.max(0.25, 1 - (t - (lit[b.id] || -99)) / 2.5);
        var col = SEV[b.severity], rr = b.severity === "critical" ? 5 : b.severity === "high" ? 4 : 3;
        if (glow > 0.6 && !o.reduced) { ctx.strokeStyle = rgba(col, (glow - 0.6) * 1.6); ctx.beginPath(); ctx.arc(px, py, rr + (1 - glow) * 30, 0, Math.PI * 2); ctx.stroke(); }
        ctx.shadowColor = col; ctx.shadowBlur = 10 * glow; ctx.fillStyle = rgba(col, glow); ctx.beginPath(); ctx.arc(px, py, rr, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
        if (pinned === b.id || (hover && hover.id === b.id)) { ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(px, py, rr + 5, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1; }
        spots.push({ b: b, x: px, y: py });
      });
      ctx.fillStyle = "#5eead4"; ctx.beginPath(); ctx.arc(cx, cy, 3, 0, Math.PI * 2); ctx.fill();
      var pin = pinned && d.blips.filter(function (b) { return b.id === pinned; })[0];
      if (pin) {
        var bw = Math.min(w - 28, 420);
        ctx.fillStyle = "rgba(6,10,22,.92)"; ctx.fillRect(x + 14, y + h - 62, bw, 48); ctx.strokeStyle = rgba(SEV[pin.severity], 0.7); ctx.strokeRect(x + 14, y + h - 62, bw, 48);
        text(pin.severity.toUpperCase() + " · " + clip(pin.at, bw - 110, "600 11px system-ui, sans-serif"), x + 24, y + h - 44, "600 11px system-ui, sans-serif", SEV[pin.severity]);
        text(clip(pin.title, bw - 20, "12px system-ui, sans-serif"), x + 24, y + h - 26, "12px system-ui, sans-serif", "#fff");
      }
    }

    // ---- tiles, pulse, gates, feed -----------------------------------------------------------------------------------
    function tiles(x, y, w, h, cols) {
      cols = cols || 2; var rows = Math.ceil(d.tiles.length / cols), tw = (w - 10) / cols, th = (h - (rows - 1) * 10) / rows;
      d.tiles.forEach(function (tl, i) {
        var tx = x + (i % cols) * (tw + 10), ty = y + Math.floor(i / cols) * (th + 10), col = LVL[tl.level];
        panel(tx, ty, tw, th, tl.label);
        var v = o.reduced ? tl.value : Math.round(tl.value * Math.min(1, t / 1.2));
        var vy = th > 110 ? ty + th / 2 + 14 : ty + th - 26;
        text(String(v), tx + 14, vy, "700 " + Math.min(30, th * 0.42) + "px system-ui, sans-serif", "#fff");
        if (tl.of !== null) { ctx.font = "700 " + Math.min(30, th * 0.42) + "px system-ui, sans-serif"; text("/ " + tl.of, tx + 18 + ctx.measureText(String(v)).width, vy, "13px system-ui, sans-serif", "rgba(255,255,255,.5)"); }
        text(clip(tl.says, tw - 28, "11px system-ui, sans-serif"), tx + 14, ty + th - 10, "11px system-ui, sans-serif", "rgba(255,255,255,.55)");
        ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = o.reduced ? 0 : 6 + 4 * Math.sin(t * 3 + i); ctx.beginPath(); ctx.arc(tx + tw - 16, ty + 16, 4, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
        if (tl.of) { ctx.fillStyle = "rgba(255,255,255,.08)"; ctx.fillRect(tx + 14, ty + th - 4, tw - 28, 2); ctx.fillStyle = col; ctx.fillRect(tx + 14, ty + th - 4, (tw - 28) * Math.min(1, tl.value / tl.of), 2); }
      });
    }
    function pulse(x, y, w, h) {
      panel(x, y, w, h, "Pulse · notes, 28 days");
      var max = Math.max(1, Math.max.apply(null, d.pulse.map(function (p) { return p.learned + p.changed; }))), n = d.pulse.length, bw = (w - 28) / n, base = y + h - 22;
      d.pulse.forEach(function (p, i) {
        var bx = x + 14 + i * bw, hl = (h - 50) * p.learned / max, hc = (h - 50) * p.changed / max;
        ctx.fillStyle = "rgba(138,180,255,.85)"; ctx.fillRect(bx + 1, base - hl, bw - 2, hl);
        ctx.fillStyle = "rgba(94,234,212,.7)"; ctx.fillRect(bx + 1, base - hl - hc, bw - 2, hc);
        if (i % 7 === 0) text(p.day.slice(5), bx, base + 14, "9px system-ui, sans-serif", "rgba(255,255,255,.4)");
      });
      if (!d.pulse.some(function (p) { return p.learned + p.changed; })) text("No note learned or changed in 28 days.", x + w / 2, y + h / 2, "12px system-ui, sans-serif", "rgba(255,255,255,.45)", "center");
      ctx.strokeStyle = "rgba(255,255,255,.12)"; ctx.beginPath(); ctx.moveTo(x + 14, base); ctx.lineTo(x + w - 14, base); ctx.stroke();
      if (w > 360) text("■ learned", x + w - 150, y + 18, "10px system-ui, sans-serif", "rgba(138,180,255,.9)"); text("■ changed", x + w - 80, y + 18, "10px system-ui, sans-serif", "rgba(94,234,212,.9)");
    }
    function gates(x, y, w, h) {
      panel(x, y, w, h, "Money-path gates · standing");
      var rows = Math.max(1, Math.floor((h - 34) / 30));
      d.gates.slice(0, rows).forEach(function (g, i) {
        var gy = y + 40 + i * 30, on = o.reduced ? 1 : 0.6 + 0.4 * Math.sin(t * 2 + i);
        ctx.fillStyle = rgba(LVL.ok, on); ctx.fillRect(x + 14, gy - 8, 8, 8);
        text(clip(g.label, w - 48, "12px system-ui, sans-serif"), x + 30, gy, "12px system-ui, sans-serif", "#fff");
        text(clip(g.fn, w - 48, "10px ui-monospace, monospace"), x + 30, gy + 13, "10px ui-monospace, monospace", "rgba(255,255,255,.45)");
      });
    }
    function feed(x, y, w, h) {
      panel(x, y, w, h, "Feed · what the agents did");
      if (!d.feed.length) { text("Nothing read yet.", x + 14, y + 40, "12px system-ui, sans-serif", "rgba(255,255,255,.5)"); return; }
      var line = 30, total = d.feed.length * line;
      ctx.save(); ctx.beginPath(); ctx.rect(x + 1, y + 26, w - 2, h - 30); ctx.clip();
      var off = o.reduced || total < h - 30 ? 0 : feedY % total;
      for (var rep = 0; rep < (off ? 2 : 1); rep++) d.feed.forEach(function (e, i) {
        var fy = y + 44 + i * line - off + rep * total; if (fy < y + 20 || fy > y + h + line) return;
        ctx.fillStyle = LVL[e.level]; ctx.fillRect(x + 14, fy - 9, 3, 22);
        text(clip(e.who, w * 0.4, "600 11px system-ui, sans-serif") + "  " + (e.at || "").slice(0, 16).replace("T", " "), x + 24, fy, "600 11px system-ui, sans-serif", "rgba(255,255,255,.85)");
        text(clip(e.text, w - 40, "11px system-ui, sans-serif"), x + 24, fy + 13, "11px system-ui, sans-serif", "rgba(255,255,255,.55)");
      });
      ctx.restore();
    }

    function draw() {
      if (!d) return; size();
      if (W < 2 || H < 2) return; // hidden or not laid out yet: nothing to draw
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      grid();
      var m = 14, top = 14;
      text("PURSER · COMMAND", m, top + 12, "700 12px system-ui, sans-serif", "rgba(160,190,255,.9)");
      text(clip(d.sentence, W - 200, "12px system-ui, sans-serif"), m + 140, top + 12, "12px system-ui, sans-serif", "rgba(255,255,255,.75)");
      var y0 = top + 26, avail = H - y0 - m, g2 = 10;
      if (W >= 1250) {
        // Wide: gauge, radar, tiles over pulse, gates, feed.
        var upper = avail * 0.62, lower = avail - upper - g2, gw = W * 0.22, rw = W * 0.4, tw = W - gw - rw - m * 4;
        gauge(m, y0, gw, upper); radar(m * 2 + gw, y0, rw, upper); tiles(m * 3 + gw + rw, y0, tw, upper, 2);
        var ly = y0 + upper + g2;
        pulse(m, ly, gw + rw * 0.55, lower); gates(m * 2 + gw + rw * 0.55, ly, rw * 0.45, lower); feed(m * 3 + gw + rw, ly, tw, lower);
      } else {
        // Narrow: gauge and radar, the tiles in a band of four, then pulse, gates and feed side by side.
        var r1 = avail * 0.46, r2 = avail * 0.2, r3 = avail - r1 - r2 - g2 * 2, cw = W - m * 2, gw2 = Math.max(190, cw * 0.34);
        gauge(m, y0, gw2, r1); radar(m * 2 + gw2, y0, cw - gw2 - m, r1);
        tiles(m, y0 + r1 + g2, cw, r2, 4);
        var y3 = y0 + r1 + r2 + g2 * 2, w3 = (cw - m * 2) / 3;
        pulse(m, y3, w3, r3); gates(m * 2 + w3, y3, w3, r3); feed(m * 3 + w3 * 2, y3, w3, r3);
      }
    }
    function frame(now) {
      if (!running) return;
      // Stop only once it has been on screen and left it: the first frames can come before the page attaches it
      // (the gauge then stayed at 0 for good).
      if (canvas.isConnected) seen = true; else if (seen) { stop(); return; } else { raf = requestAnimationFrame(frame); return; }
      var dt = t0 ? Math.min(0.05, (now - t0) / 1000) : 0; t0 = now; t += dt;
      shown += (d.threat.level - shown) * (1 - Math.pow(0.94, dt * 60)); // by the clock: the same at 60 or 120 Hz sweep = (sweep + Math.PI * 2 * dt / 4) % (Math.PI * 2); feedY += 14 * dt;
      draw(); raf = requestAnimationFrame(frame);
    }
    function start() { if (running || o.reduced) { draw(); return; } running = true; raf = requestAnimationFrame(frame); }
    function stop() { running = false; cancelAnimationFrame(raf); }
    function at(e) { var r = canvas.getBoundingClientRect(); var x = e.clientX - r.left, y = e.clientY - r.top, best = null, bd = 12; spots.forEach(function (s) { var dd = Math.hypot(s.x - x, s.y - y); if (dd < bd) { bd = dd; best = s.b; } }); return best; }
    canvas.addEventListener("mousemove", function (e) { var b = at(e); hover = b; canvas.style.cursor = b ? "pointer" : "default"; if (o.onHover) o.onHover(b, e.clientX - canvas.getBoundingClientRect().left, e.clientY - canvas.getBoundingClientRect().top); if (o.reduced) draw(); });
    canvas.addEventListener("mouseleave", function () { hover = null; if (o.onHover) o.onHover(null); });
    canvas.addEventListener("click", function (e) { var b = at(e); pinned = b ? b.id : null; if (o.onPick) o.onPick(b); if (o.reduced) draw(); });
    /** New reads in place: the gauge eases to the new level, blips the sweep already lit stay lit. */
    function update(data) { d = data; if (o.reduced) draw(); }
    return { set: set, update: update, start: start, stop: stop, redraw: draw, data: function () { return d; } };
  }

  window.PurserBrainCommand = { create: create };
})();
