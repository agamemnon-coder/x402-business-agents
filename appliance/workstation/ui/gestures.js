// Zoom and pan for the brain's canvases, one way everywhere: the wheel zooms at the pointer (smoothly, by how far it
// turned, not by a fixed step), a touchpad's pinch (a wheel with Ctrl, or WebKit's gesture events) zooms finer, and on a
// touch screen one finger pans and two pinch. The canvas's own code eases its camera to the new target by the clock.
/* global window */
"use strict";
(function () {
  /** o.zoomAt(factor, x, y): zoom by factor about (x, y) in the canvas's CSS pixels; o.panBy(dx, dy) in CSS pixels. */
  function attach(canvas, o) {
    var at = function (cx, cy) { var r = canvas.getBoundingClientRect(); return [cx - r.left, cy - r.top]; };
    canvas.addEventListener("wheel", function (e) {
      e.preventDefault();
      var p = at(e.clientX, e.clientY), dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      var f = Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0025));
      o.zoomAt(Math.max(0.5, Math.min(2, f)), p[0], p[1]);
    }, { passive: false });
    // WebKit's touchpad pinch.
    var g0 = 1;
    canvas.addEventListener("gesturestart", function (e) { e.preventDefault(); g0 = 1; });
    canvas.addEventListener("gesturechange", function (e) { e.preventDefault(); var p = at(e.clientX, e.clientY), s = e.scale || 1; o.zoomAt(Math.max(0.5, Math.min(2, s / g0)), p[0], p[1]); g0 = s; });
    // A touch screen: one finger pans, two pinch about their middle.
    var pts = {}, last = null;
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", function (e) { if (e.pointerType !== "touch") return; pts[e.pointerId] = [e.clientX, e.clientY]; last = null; try { canvas.setPointerCapture(e.pointerId); } catch (x) { void x; } });
    canvas.addEventListener("pointermove", function (e) {
      if (e.pointerType !== "touch" || !pts[e.pointerId]) return;
      pts[e.pointerId] = [e.clientX, e.clientY];
      var ids = Object.keys(pts), a = pts[ids[0]], b = pts[ids[1]] || a, mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (last && last.n === ids.length) { if (o.panBy) o.panBy(mx - last.x, my - last.y); if (ids.length > 1 && last.d > 4) { var p = at(mx, my); o.zoomAt(Math.max(0.5, Math.min(2, d / last.d)), p[0], p[1]); } }
      last = { x: mx, y: my, d: d, n: ids.length };
    });
    var up = function (e) { delete pts[e.pointerId]; last = null; };
    canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
  }
  window.PurserGestures = { attach: attach };
})();
