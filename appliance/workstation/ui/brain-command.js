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
    var shown = 0, sweep = 0, hover = null, pinned = null, spots = [], lit = {}, feedY = 0, vals = {}, flash = {}, fresh = {}, F = "Inter, system-ui, sans-serif", M = "ui-monospace, SFMono-Regular, Menlo, monospace";

    function set(data) { d = data; lit = {}; if (o.reduced) { shown = d.threat.level; draw(); } else start(); }
    function size() { var r = (window.__purserBox ? window.__purserBox(canvas) : canvas.getBoundingClientRect()); dpr = window.devicePixelRatio || 1; if (Math.abs(r.width - W) > 1 || Math.abs(r.height - H) > 1) { W = r.width; H = r.height; canvas.width = Math.max(1, W * dpr); canvas.height = Math.max(1, H * dpr); } }
    function text(s, x, y, font, col, align) { ctx.font = font; ctx.fillStyle = col; ctx.textAlign = align || "left"; ctx.fillText(s, x, y); }
    function clip(s, w, font) { ctx.font = font; if (ctx.measureText(s).width <= w) return s; while (s.length > 1 && ctx.measureText(s + "…").width > w) s = s.slice(0, -1); return s + "…"; }
    function panel(x, y, w, h, title) {
      // Flat, a hairline, no brackets (the enterprise layer); a panel whose figure just changed shows it for a moment.
      var fl = flash["p:" + title] !== undefined ? Math.max(0, 1 - (t - flash["p:" + title]) / 1.8) : 0;
      ctx.fillStyle = "#0a1324"; ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = fl ? "rgba(124,196,255," + (0.12 + 0.45 * fl).toFixed(3) + ")" : "rgba(148,178,222,.12)"; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      if (title) text(clip(title.toUpperCase(), w - 40, "500 10px " + M), x + 14, y + 20, "500 10px " + M, "rgba(214,226,246,.45)");
    }
    function grid() {
      ctx.fillStyle = "#050b17"; ctx.fillRect(0, 0, W, H);
    }

    // ---- the threat gauge ---------------------------------------------------------------------------------------------
    function gauge(x, y, w, h) {
      panel(x, y, w, h, "Threat level");
      var cx = x + w / 2, cy = y + 30 + Math.min(w * 0.42, h * 0.36), r = Math.min(w * 0.38, h * 0.32), a0 = Math.PI * 0.8, a1 = Math.PI * 2.2;
      var col = POST[d.threat.posture];
      for (var i = 0; i < 50; i++) {
        var f = i / 50, a = a0 + (a1 - a0) * f, on = f * 100 < shown;
        var cc = f < 0.12 ? POST.calm : f < 0.35 ? POST.guarded : f < 0.6 ? POST.elevated : f < 0.8 ? POST.high : POST.severe;
        ctx.strokeStyle = on ? cc : "rgba(255,255,255,.07)"; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(cx, cy, r, a + 0.01, a + (a1 - a0) / 50 - 0.02); ctx.stroke();
      }
      ctx.strokeStyle = rgba(col, 0.25); ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, r - 14, a0, a1); ctx.stroke();
      var na = a0 + (a1 - a0) * shown / 100;
      ctx.strokeStyle = "#e6edf8"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(cx + Math.cos(na) * (r - 22), cy + Math.sin(na) * (r - 22)); ctx.lineTo(cx + Math.cos(na) * (r + 6), cy + Math.sin(na) * (r + 6)); ctx.stroke();
      text(String(Math.round(shown)), cx, cy + 10, "300 " + Math.round(r * 0.6) + "px " + F, "#e6edf8", "center");
      text(d.threat.posture.toUpperCase(), cx, cy + 10 + r * 0.42, "500 11px " + M, col, "center");
      var ly = cy + r + 26;
      text("WHAT MAKES IT", x + 14, ly, "500 10px " + M, "rgba(214,226,246,.45)");
      d.threat.why.slice(0, 5).forEach(function (s, i) { text(clip(s, w - 34, "400 12px " + F), x + 14, ly + 18 + i * 17, "400 12px " + F, i === 0 ? "#e6edf8" : "rgba(214,226,246,.66)"); });
      if (!d.threat.why.length) text("Nothing weak read.", x + 14, ly + 18, "400 12px " + F, LVL.ok);
    }

    // ---- the radar ----------------------------------------------------------------------------------------------------
    function radar(x, y, w, h) {
      panel(x, y, w, h, "Radar · weak spots by sector");
      var cx = x + w / 2, cy = y + h / 2 + 10, R = Math.max(40, Math.min(w / 2 - 92, h / 2 - 44)), n = d.sectors.length, span = Math.PI * 2 / n;
      ctx.strokeStyle = "rgba(124,196,255,.14)"; ctx.lineWidth = 1;
      [0.25, 0.45, 0.68, 0.88, 1].forEach(function (f) { ctx.beginPath(); ctx.arc(cx, cy, R * f, 0, Math.PI * 2); ctx.stroke(); });
      ["critical", "high", "medium", "low"].forEach(function (s, i) { text(s.toUpperCase(), cx + 4, cy - R * [0.25, 0.45, 0.68, 0.88][i] + 12, "400 9px " + M, rgba(SEV[s], 0.5)); });
      d.sectors.forEach(function (s, i) {
        var a = i * span - Math.PI / 2;
        ctx.strokeStyle = "rgba(138,180,255,.14)"; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); ctx.stroke();
        if (s.worst) { ctx.strokeStyle = rgba(SEV[s.worst], 0.6); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(cx, cy, R + 6, a + 0.04, a + span - 0.04); ctx.stroke(); ctx.lineWidth = 1; }
        var m = a + span / 2, lx = cx + Math.cos(m) * (R + 22), ly = cy + Math.sin(m) * (R + 22);
        text(s.label, lx, ly, "500 11.5px " + F, "rgba(230,237,248,.86)", Math.cos(m) > 0.3 ? "left" : Math.cos(m) < -0.3 ? "right" : "center");
        text(s.weak + " WEAK", lx, ly + 14, "400 10px " + M, s.worst ? rgba(SEV[s.worst], 0.85) : "rgba(214,226,246,.4)", Math.cos(m) > 0.3 ? "left" : Math.cos(m) < -0.3 ? "right" : "center");
      });
      // The sweep: a fading wedge behind the beam.
      var sa = sweep - Math.PI / 2;
      if (!o.reduced) {
        for (var k = 0; k < 24; k++) { ctx.fillStyle = "rgba(124,196,255," + (0.045 * (1 - k / 24)).toFixed(4) + ")"; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, sa - (k + 1) * 0.03, sa - k * 0.03); ctx.closePath(); ctx.fill(); }
        ctx.strokeStyle = "rgba(124,196,255,.5)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(sa) * R, cy + Math.sin(sa) * R); ctx.stroke();
      }
      spots = [];
      d.blips.forEach(function (b) {
        var a = b.angle - Math.PI / 2, px = cx + Math.cos(a) * R * b.r, py = cy + Math.sin(a) * R * b.r;
        var diff = ((sweep - b.angle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
        if (diff < 0.05) lit[b.id] = t;
        var glow = o.reduced ? 0.7 : Math.max(0.25, 1 - (t - (lit[b.id] || -99)) / 2.5);
        var col = SEV[b.severity], rr = b.severity === "critical" ? 5 : b.severity === "high" ? 4 : 3;
        if (glow > 0.6 && !o.reduced) { ctx.strokeStyle = rgba(col, (glow - 0.6) * 1.6); ctx.beginPath(); ctx.arc(px, py, rr + (1 - glow) * 30, 0, Math.PI * 2); ctx.stroke(); }
        ctx.fillStyle = rgba(col, glow); ctx.beginPath(); ctx.arc(px, py, rr, 0, Math.PI * 2); ctx.fill();
        if (pinned === b.id || (hover && hover.id === b.id)) { ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(px, py, rr + 5, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1; }
        spots.push({ b: b, x: px, y: py });
      });
      ctx.fillStyle = "#7cc4ff"; ctx.beginPath(); ctx.arc(cx, cy, 2.5, 0, Math.PI * 2); ctx.fill();
      var pin = pinned && d.blips.filter(function (b) { return b.id === pinned; })[0];
      if (pin) {
        var bw = Math.min(w - 28, 420);
        ctx.fillStyle = "#071022"; ctx.fillRect(x + 14, y + h - 62, bw, 48); ctx.strokeStyle = rgba(SEV[pin.severity], 0.5); ctx.strokeRect(x + 14.5, y + h - 61.5, bw - 1, 47);
        text(pin.severity.toUpperCase() + " · " + clip(pin.at, bw - 110, "500 10px " + M), x + 24, y + h - 44, "500 10px " + M, SEV[pin.severity]);
        text(clip(pin.title, bw - 20, "400 12px " + F), x + 24, y + h - 26, "400 12px " + F, "#e6edf8");
      }
    }

    // ---- tiles, pulse, gates, feed -----------------------------------------------------------------------------------
    function tiles(x, y, w, h, cols) {
      cols = cols || 2; var rows = Math.ceil(d.tiles.length / cols), tw = (w - 10) / cols, th = (h - (rows - 1) * 10) / rows;
      d.tiles.forEach(function (tl, i) {
        var tx = x + (i % cols) * (tw + 10), ty = y + Math.floor(i / cols) * (th + 10), col = LVL[tl.level];
        panel(tx, ty, tw, th, tl.label);
        // The figure eases to each new read by the clock (vals, in frame()); a change shows its difference for a moment.
        var v = tl.value === null ? "\u2026" : Math.round(vals[tl.label] === undefined || o.reduced ? tl.value : vals[tl.label]), fz = Math.min(30, th * 0.42);
        var vy = th > 110 ? ty + th / 2 + 14 : ty + th - 26;
        text(String(v), tx + 14, vy, "300 " + fz + "px " + F, "#e6edf8");
        ctx.font = "300 " + fz + "px " + F; var vw = ctx.measureText(String(v)).width;
        if (tl.of !== null) text("/ " + tl.of, tx + 18 + vw, vy, "400 12px " + F, "rgba(214,226,246,.45)");
        var ch = flash["p:" + tl.label]; if (ch !== undefined && fresh[tl.label] && t - ch < 2.4) text((fresh[tl.label] > 0 ? "+" : "") + fresh[tl.label], tx + tw - 16, vy, "500 10px " + M, "rgba(124,196,255," + Math.max(0, 1 - (t - ch) / 2.4).toFixed(3) + ")", "right");
        text(clip(tl.says, tw - 28, "400 11px " + F), tx + 14, ty + th - 10, "400 11px " + F, "rgba(214,226,246,.55)");
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(tx + tw - 16, ty + 16, 3, 0, Math.PI * 2); ctx.fill();
        if (tl.of) { ctx.fillStyle = "rgba(255,255,255,.08)"; ctx.fillRect(tx + 14, ty + th - 4, tw - 28, 2); ctx.fillStyle = col; ctx.fillRect(tx + 14, ty + th - 4, (tw - 28) * Math.min(1, tl.value / tl.of), 2); }
      });
    }
    function pulse(x, y, w, h) {
      panel(x, y, w, h, "Pulse · notes, 28 days");
      var max = Math.max(1, Math.max.apply(null, d.pulse.map(function (p) { return p.learned + p.changed; }))), n = d.pulse.length, bw = (w - 28) / n, base = y + h - 22;
      d.pulse.forEach(function (p, i) {
        var bx = x + 14 + i * bw, hl = (h - 50) * p.learned / max, hc = (h - 50) * p.changed / max;
        ctx.fillStyle = "rgba(124,196,255,.7)"; ctx.fillRect(bx + 1, base - hl, bw - 2, hl);
        ctx.fillStyle = "rgba(45,212,191,.6)"; ctx.fillRect(bx + 1, base - hl - hc, bw - 2, hc);
        if (i % 7 === 0) text(p.day.slice(5), bx, base + 14, "400 9px " + M, "rgba(214,226,246,.4)");
      });
      if (!d.pulse.some(function (p) { return p.learned + p.changed; })) text("No note learned or changed in 28 days.", x + w / 2, y + h / 2, "400 12px " + F, "rgba(214,226,246,.45)", "center");
      ctx.strokeStyle = "rgba(255,255,255,.12)"; ctx.beginPath(); ctx.moveTo(x + 14, base); ctx.lineTo(x + w - 14, base); ctx.stroke();
      if (w > 360) { text("LEARNED", x + w - 140, y + 20, "500 9.5px " + M, "rgba(124,196,255,.85)"); text("CHANGED", x + w - 72, y + 20, "500 9.5px " + M, "rgba(45,212,191,.85)"); }
    }
    function gates(x, y, w, h) {
      panel(x, y, w, h, "Money-path gates · standing");
      var rows = Math.max(1, Math.floor((h - 34) / 30));
      d.gates.slice(0, rows).forEach(function (g, i) {
        var gy = y + 42 + i * 30;
        ctx.fillStyle = LVL.ok; ctx.beginPath(); ctx.arc(x + 18, gy - 4, 2.5, 0, Math.PI * 2); ctx.fill();
        text(clip(g.label, w - 48, "400 12px " + F), x + 30, gy, "400 12px " + F, "#e6edf8");
        text(clip(g.fn, w - 48, "400 10px " + M), x + 30, gy + 13, "400 10px " + M, "rgba(214,226,246,.45)");
      });
    }
    function feed(x, y, w, h) {
      panel(x, y, w, h, "Feed · what the agents did");
      if (!d.feed.length) { text("Nothing read yet.", x + 14, y + 40, "400 12px " + F, "rgba(214,226,246,.5)"); return; }
      var line = 30, total = d.feed.length * line;
      ctx.save(); ctx.beginPath(); ctx.rect(x + 1, y + 30, w - 2, h - 34); ctx.clip();
      var off = o.reduced || total < h - 30 ? 0 : feedY % total;
      for (var rep = 0; rep < (off ? 2 : 1); rep++) d.feed.forEach(function (e, i) {
        var fy = y + 44 + i * line - off + rep * total; if (fy < y + 20 || fy > y + h + line) return;
        var nf = fresh["f:" + feedKey(e)], na = nf !== undefined ? Math.max(0, 1 - (t - nf) / 3) : 0;
        if (na) { ctx.fillStyle = "rgba(124,196,255," + (0.08 * na).toFixed(3) + ")"; ctx.fillRect(x + 1, fy - 12, w - 2, 28); }
        ctx.fillStyle = LVL[e.level]; ctx.fillRect(x + 14, fy - 9, 2, 22);
        text(clip(e.who, w * 0.4, "500 11px " + F) + "  " + (e.at || "").slice(0, 16).replace("T", " "), x + 24, fy, "500 11px " + F, "rgba(230,237,248,.88)");
        text(clip(e.text, w - 40, "400 11px " + F), x + 24, fy + 13, "400 11px " + F, "rgba(214,226,246,.55)");
      });
      ctx.restore();
    }

    function draw() {
      if (!d) return; size();
      if (W < 2 || H < 2) return; // hidden or not laid out yet: nothing to draw
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      grid();
      var m = 14, top = 14;
      text("PURSER · COMMAND", m, top + 12, "500 10.5px " + M, "rgba(124,196,255,.85)");
      text(clip(d.sentence, W - 200, "400 12px " + F), m + 140, top + 12, "400 12px " + F, "rgba(214,226,246,.72)");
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
      // By the clock, the same at 60 or 120 Hz (the sweep and the feed once sat inside this comment, and stood still).
      var k = 1 - Math.pow(0.94, dt * 60);
      shown += (d.threat.level - shown) * k;
      d.tiles.forEach(function (tl) { if (tl.value === null) { delete vals[tl.label]; return; } var v = vals[tl.label]; vals[tl.label] = v === undefined ? 0 : v + (tl.value - v) * k; });
      sweep = (sweep + Math.PI * 2 * dt / 4) % (Math.PI * 2); feedY += 14 * dt;
      draw(); raf = requestAnimationFrame(frame);
    }
    function start() { if (running || o.reduced) { draw(); return; } running = true; raf = requestAnimationFrame(frame); }
    function stop() { running = false; cancelAnimationFrame(raf); }
    function at(e) { var r = canvas.getBoundingClientRect(); var x = e.clientX - r.left, y = e.clientY - r.top, best = null, bd = 12; spots.forEach(function (s) { var dd = Math.hypot(s.x - x, s.y - y); if (dd < bd) { bd = dd; best = s.b; } }); return best; }
    canvas.addEventListener("mousemove", function (e) { var b = at(e); hover = b; canvas.style.cursor = b ? "pointer" : "default"; if (o.onHover) o.onHover(b, e.clientX - canvas.getBoundingClientRect().left, e.clientY - canvas.getBoundingClientRect().top); if (o.reduced) draw(); });
    canvas.addEventListener("mouseleave", function () { hover = null; if (o.onHover) o.onHover(null); });
    canvas.addEventListener("click", function (e) { var b = at(e); pinned = b ? b.id : null; if (o.onPick) o.onPick(b); if (o.reduced) draw(); });
    /** New reads in place: the gauge eases to the new level, blips the sweep already lit stay lit. */
    function update(data) {
      var old = d; d = data;
      if (old) {
        var was = {}; old.tiles.forEach(function (tl) { was[tl.label] = tl.value; });
        d.tiles.forEach(function (tl) { if (was[tl.label] !== undefined && was[tl.label] !== null && tl.value !== null && was[tl.label] !== tl.value) { flash["p:" + tl.label] = t; fresh[tl.label] = tl.value - was[tl.label]; } });
        if (old.threat.level !== d.threat.level) flash["p:Threat level"] = t;
        var seenF = {}; old.feed.forEach(function (e) { seenF[feedKey(e)] = 1; });
        d.feed.forEach(function (e) { if (!seenF[feedKey(e)]) fresh["f:" + feedKey(e)] = t; });
      }
      if (o.reduced) draw();
    }
    function feedKey(e) { return (e.who || "") + "|" + (e.at || "") + "|" + (e.text || "").slice(0, 60); }
    return { set: set, update: update, start: start, stop: stop, redraw: draw, data: function () { return d; } };
  }

  window.PurserBrainCommand = { create: create };
})();
