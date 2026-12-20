// Purser Brain, the vector space (BRAIN.md, "Space"): every note an embedding made on this machine (512-d hashed TF-IDF),
// shown in 3-D along its first three principal components, with its clusters and its nearest neighbours.
//   - A slow orbit (drag to turn it, scroll to come closer); depth by perspective: near points larger and brighter, far
//     ones fade into the fog; drawn back to front.
//   - Each cluster a nebula around its centroid, named by the words that weigh most in it, with a leader line.
//   - Nearest-neighbour lines, faint; point at a note and its neighbours light, with their cosine similarity.
//   - The axes as a gizmo with the share of variance each explains; the method in the legend, as it is.
// Under reduced motion the orbit stands still. Canvas only, built from data; titles drawn as text, never parsed.
/* global document, window, requestAnimationFrame, cancelAnimationFrame */
"use strict";
(function () {
  var PALETTE = ["#8ab4ff", "#5eead4", "#f0b45a", "#f48fb1", "#b39dfc", "#67d3f0", "#f59f6b", "#b5e36b", "#e59bf5", "#9aa7bd", "#ffd27a", "#7ee0b5", "#c6a7ff", "#ff9b9b"];
  function rgba(hex, a) { var v = parseInt(hex.slice(1), 16); return "rgba(" + (v >> 16) + "," + ((v >> 8) & 255) + "," + (v & 255) + "," + a + ")"; }

  function create(canvas, o) {
    var ctx = canvas.getContext("2d"), W = 0, H = 0, dpr = 1, data = null, byId = {}, nb = {}, proj = [], raf = 0, running = false, last = 0;
    var seen = false, yaw = 0.6, pitch = -0.35, dist = 3.1, tdist = 3.1, hover = null, picked = null, drag = null, auto = !o.reduced, sprites = {}, globe = null;

    function set(d) {
      data = d; byId = {}; nb = {};
      d.points.forEach(function (p) { byId[p.id] = p; });
      d.neighbours.forEach(function (e) { (nb[e[0]] = nb[e[0]] || []).push([e[1], e[2]]); (nb[e[1]] = nb[e[1]] || []).push([e[0], e[2]]); });
      if (o.reduced) draw(); else start();
    }
    // The canvas's box, kept from a ResizeObserver: the frame loop never reads the layout (only until it first has a size).
    var box = null;
    function rectOf() { if (box && box.width) return box; var first = !box, r = canvas.getBoundingClientRect(); if (window.ResizeObserver) { box = { width: r.width, height: r.height }; if (first) new window.ResizeObserver(function (es) { var b = es[es.length - 1].contentRect; box = { width: b.width, height: b.height }; }).observe(canvas); } return r; }
    function size() { var r = rectOf(); dpr = window.devicePixelRatio || 1; if (Math.abs(r.width - W) > 1 || Math.abs(r.height - H) > 1) { W = r.width; H = r.height; canvas.width = Math.max(1, W * dpr); canvas.height = Math.max(1, H * dpr); } }
    /** World (x, y, z in [-1, 1]) to screen, with depth: orbit by yaw and pitch, then perspective. */
    function project(x, y, z) {
      var cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      var x1 = x * cy - z * sy, z1 = x * sy + z * cy, y1 = y * cp - z1 * sp, z2 = y * sp + z1 * cp;
      var f = Math.min(W, H) * 0.9 / (dist + z2), s = 1 / (dist + z2);
      return [W / 2 + x1 * f, H / 2 + 10 + y1 * f, z2, s * dist];
    }
    function sprite(col) { if (sprites[col]) return sprites[col]; var c = document.createElement("canvas"); c.width = c.height = 32; var g = c.getContext("2d"), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.18, col); gr.addColorStop(0.5, rgba(col, 0.25)); gr.addColorStop(1, rgba(col, 0)); g.fillStyle = gr; g.fillRect(0, 0, 32, 32); sprites[col] = c; return c; }
    function col(p) { return PALETTE[p.cluster % PALETTE.length]; }

    function draw() {
      if (!data) return; size();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // The website's network ground (src/ui/netGlobe.ts): navy, light blue from above, a dotted globe that turns with the space.
      ctx.fillStyle = "#020814"; ctx.fillRect(0, 0, W, H);
      var bg = ctx.createRadialGradient(W * 0.7, H * 0.1, 0, W * 0.7, H * 0.1, Math.max(W, H) * 0.8); bg.addColorStop(0, "rgba(79,166,255,.16)"); bg.addColorStop(1, "rgba(2,8,20,0)"); ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
      if (!globe) { globe = []; for (var gi = 0; gi < 720; gi++) { var gy = 1 - (gi + 0.5) * 2 / 720, gr = Math.sqrt(1 - gy * gy), ga = gi * 2.39996; globe.push([Math.cos(ga) * gr * 1.35, gy * 1.35, Math.sin(ga) * gr * 1.35]); } }
      [["rgba(124,196,255,.10)", true], ["rgba(124,196,255,.30)", false]].forEach(function (pass) {
        ctx.fillStyle = pass[0]; ctx.beginPath();
        globe.forEach(function (g) { var q = project(g[0], g[1], g[2]); if ((q[2] > 0) === pass[1]) ctx.rect(q[0] - 0.7, q[1] - 0.7, 1.4, 1.4); });
        ctx.fill();
      });
      // the frame: a unit cube's edges, very faint, so the turning reads as space
      ctx.strokeStyle = "rgba(124,196,255,.07)"; ctx.lineWidth = 1;
      var C = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], E = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
      var cp = C.map(function (c) { return project(c[0], c[1], c[2]); });
      ctx.beginPath(); E.forEach(function (e) { ctx.moveTo(cp[e[0]][0], cp[e[0]][1]); ctx.lineTo(cp[e[1]][0], cp[e[1]][1]); }); ctx.stroke();
      // the clusters as nebulae
      ctx.globalCompositeOperation = "lighter";
      data.clusters.forEach(function (c) { var q = project(c.x, c.y, c.z), r = Math.max(30, c.spread * Math.min(W, H) * 0.55 * q[3]), cc = PALETTE[c.id % PALETTE.length], g = ctx.createRadialGradient(q[0], q[1], 0, q[0], q[1], r); g.addColorStop(0, rgba(cc, 0.10)); g.addColorStop(1, rgba(cc, 0)); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, 6.2832); ctx.fill(); });
      // the points, back to front
      proj = data.points.map(function (p) { var q = project(p.x, p.y, p.z); return { p: p, x: q[0], y: q[1], z: q[2], s: q[3] }; }).sort(function (a, b) { return b.z - a.z; });
      var lit = hover || picked, near = {};
      if (lit) (nb[lit] || []).forEach(function (n) { near[n[0]] = n[1]; });
      var at = {}; proj.forEach(function (q) { at[q.p.id] = q; });
      // neighbour lines
      ctx.lineWidth = 0.6;
      var faint = Math.max(0.03, Math.min(0.12, 400 / Math.max(1, data.neighbours.length)));
      ctx.beginPath(); ctx.strokeStyle = "rgba(124,196,255," + faint + ")";
      data.neighbours.forEach(function (e) { var a = at[e[0]], b = at[e[1]]; if (a && b) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); } }); ctx.stroke();
      if (lit && at[lit]) { (nb[lit] || []).forEach(function (n) { var b = at[n[0]], a = at[lit]; if (!b) return; ctx.strokeStyle = "rgba(236,226,255," + (0.3 + n[1] * 0.7) + ")"; ctx.lineWidth = 1 + n[1] * 2; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }); }
      proj.forEach(function (q) {
        var fog = Math.max(0.12, Math.min(1, 1.25 - (q.z + 1) * 0.42)), r = Math.max(1.2, 3.2 * q.s), dim = lit && q.p.id !== lit && near[q.p.id] === undefined;
        ctx.globalAlpha = fog * (dim ? 0.35 : 1);
        var sp = sprite(col(q.p)), d = r * 5; ctx.drawImage(sp, q.x - d / 2, q.y - d / 2, d, d);
      });
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
      if (lit && at[lit]) { var a = at[lit]; ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(a.x, a.y, 7, 0, 6.2832); ctx.stroke(); }
      // cluster names with leader lines, placed to the outside, never on top of each other (biggest first)
      ctx.font = "600 11px system-ui, sans-serif";
      var boxes = [];
      data.clusters.slice().sort(function (a, b) { return b.size - a.size; }).forEach(function (c) {
        var q = project(c.x, c.y, c.z), dx = q[0] - W / 2, dy = q[1] - H / 2, len = Math.sqrt(dx * dx + dy * dy) || 1, lx = q[0] + dx / len * 46, ly = q[1] + dy / len * 30, cc = PALETTE[c.id % PALETTE.length];
        var label = c.terms.slice(0, 3).join(" · ") || "cluster " + c.id, tw = ctx.measureText(label).width, bx = dx >= 0 ? [lx, ly - 12, lx + tw + 8, ly + 16] : [lx - tw - 8, ly - 12, lx, ly + 16];
        if (boxes.some(function (o2) { return bx[0] < o2[2] && o2[0] < bx[2] && bx[1] < o2[3] && o2[1] < bx[3]; })) { ctx.fillStyle = cc; ctx.beginPath(); ctx.arc(q[0], q[1], 2, 0, 6.2832); ctx.fill(); return; }
        boxes.push(bx);
        ctx.strokeStyle = rgba(cc, 0.45); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.lineTo(lx, ly); ctx.stroke();
        ctx.fillStyle = cc; ctx.beginPath(); ctx.arc(q[0], q[1], 2.2, 0, 6.2832); ctx.fill();
        ctx.textAlign = dx >= 0 ? "left" : "right"; ctx.fillStyle = rgba(cc, 0.95); ctx.fillText(label, lx + (dx >= 0 ? 4 : -4), ly);
        ctx.font = "10px system-ui, sans-serif"; ctx.fillStyle = "rgba(150,158,180,.75)"; ctx.fillText(c.size + " notes", lx + (dx >= 0 ? 4 : -4), ly + 13); ctx.font = "600 11px system-ui, sans-serif";
      });
      // the lit note and its neighbours, named
      if (lit && at[lit] && data.notes[lit]) {
        ctx.font = "600 11.5px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.fillStyle = "#ffffff"; ctx.fillText(data.notes[lit].title, at[lit].x + 10, at[lit].y - 8);
        ctx.font = "10.5px system-ui, sans-serif";
        var nbox = [[at[lit].x + 6, at[lit].y - 20, at[lit].x + 200, at[lit].y - 4]];
        (nb[lit] || []).slice().sort(function (a2, b2) { return b2[1] - a2[1]; }).slice(0, 5).forEach(function (n) { var b = at[n[0]]; if (!b || !data.notes[n[0]]) return; var t = data.notes[n[0]].title + "  " + n[1].toFixed(2), bx = [b.x + 6, b.y - 8, b.x + 12 + ctx.measureText(t).width, b.y + 6]; if (nbox.some(function (o2) { return bx[0] < o2[2] && o2[0] < bx[2] && bx[1] < o2[3] && o2[1] < bx[3]; })) return; nbox.push(bx); ctx.fillStyle = "rgba(220,214,255,.9)"; ctx.fillText(t, b.x + 8, b.y + 4); });
      }
      gizmo(); legend();
    }
    function gizmo() {
      var ox = W - 80, oy = 110, L = 30, ax = [[1, 0, 0, "PC1", data.variance[0]], [0, 1, 0, "PC2", data.variance[1]], [0, 0, 1, "PC3", data.variance[2]]];
      var o0 = project(0, 0, 0);
      ax.forEach(function (a, i) {
        var q = project(a[0] * 0.3, a[1] * 0.3, a[2] * 0.3), dx = q[0] - o0[0], dy = q[1] - o0[1], len = Math.sqrt(dx * dx + dy * dy) || 1, c = ["#ff8a8a", "#8ef0a0", "#8ab4ff"][i];
        ctx.strokeStyle = c; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ox + dx / len * L, oy + dy / len * L); ctx.stroke();
        ctx.fillStyle = c; ctx.font = "10px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillText(a[3] + " " + (a[4] * 100).toFixed(1) + "%", ox + dx / len * (L + 18), oy + dy / len * (L + 12) + 3);
      });
    }
    function legend() {
      ctx.textAlign = "left"; ctx.font = "600 12px system-ui, sans-serif"; ctx.fillStyle = "rgba(236,238,248,.95)"; ctx.fillText("The brain's vector space", 20, 26);
      ctx.font = "10.5px system-ui, sans-serif"; ctx.fillStyle = "rgba(160,168,192,.8)"; ctx.fillText(data.points.length + " notes · " + data.method, 20, 44);
      ctx.fillStyle = "rgba(130,138,160,.75)"; ctx.fillText("Made on this machine; nothing is sent. Close points share rare words and phrasings, not paraphrase.", 20, 60);
    }

    function frame(t) {
      var dt = last ? Math.min(0.05, (t - last) / 1000) : 0.016; last = t;
      // Stop only once it has been on the page and left it (a first frame can come before the page attaches it).
      if (canvas.isConnected) seen = true; else if (seen) { stop(); return; }
      if (auto && !drag) yaw += dt * 0.08;
      dist += (tdist - dist) * Math.min(1, dt * 6);
      draw(); raf = requestAnimationFrame(frame);
    }
    function start() { if (running || o.reduced) return; running = true; last = 0; raf = requestAnimationFrame(frame); }
    function stop() { running = false; cancelAnimationFrame(raf); }

    function pick(x, y) { var best = null, bd = 120; for (var i = proj.length - 1; i >= 0; i--) { var q = proj[i], d = (q.x - x) * (q.x - x) + (q.y - y) * (q.y - y); if (d < bd) { bd = d; best = q.p.id; } } return best; }
    canvas.addEventListener("mousedown", function (e) { drag = { x: e.clientX, y: e.clientY, yaw: yaw, pitch: pitch, moved: false }; });
    window.addEventListener("mouseup", function () { var d = drag; window.setTimeout(function () { if (drag === d) drag = null; }, 0); });
    canvas.addEventListener("mousemove", function (e) {
      var r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      if (drag && e.buttons) { drag.moved = drag.moved || Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 3; yaw = drag.yaw + (e.clientX - drag.x) * 0.006; pitch = Math.max(-1.4, Math.min(1.4, drag.pitch + (e.clientY - drag.y) * 0.006)); if (o.reduced) draw(); return; }
      var id = pick(x, y); canvas.style.cursor = id ? "pointer" : "grab";
      if (id !== hover) { hover = id; if (o.reduced) draw(); }
      if (o.onHover) o.onHover(id ? { id: id, note: data.notes[id], cluster: byId[id] && data.clusters.filter(function (c) { return c.id === byId[id].cluster; })[0], near: nb[id] || [] } : null, x, y);
    });
    canvas.addEventListener("mouseleave", function () { hover = null; if (o.onHover) o.onHover(null); if (o.reduced) draw(); });
    canvas.addEventListener("click", function (e) { if (drag && drag.moved) return; var r = canvas.getBoundingClientRect(), id = pick(e.clientX - r.left, e.clientY - r.top); picked = id; if (o.onPick) o.onPick(id); if (o.reduced) draw(); });
    // Wheel, pinch and touch (gestures.js): closer or further, eased by the clock in frame(); one finger turns it.
    if (window.PurserGestures) window.PurserGestures.attach(canvas, { zoomAt: function (f) { tdist = Math.max(1.4, Math.min(6, tdist / f)); if (o.reduced) { dist = tdist; draw(); } }, panBy: function (dx, dy) { auto = false; yaw += dx * 0.006; pitch = Math.max(-1.4, Math.min(1.4, pitch + dy * 0.006)); if (o.reduced) draw(); } });
    canvas.addEventListener("dblclick", function () { auto = !auto && !o.reduced; });

    return { set: set, start: start, stop: stop, redraw: draw, select: function (id) { picked = id; if (o.reduced) draw(); } };
  }

  window.PurserBrainSpace = { create: create };
})();
