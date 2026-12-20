/* Purser OS Workstation: the frame governor and the motion system's script (ROADMAP P4 Performance, 120 Hz and 4K;
   P1 motion). It runs first, before every app's script, so each animation loop asks this page for its frames:
   - Every requestAnimationFrame callback of the page runs in one frame of the engine (as the engine itself does).
     While the window has no focus, those frames come at most 4 times a second: a background window costs almost
     nothing, whatever an app animates. A hidden window gets no frame at all (the engine's own rule).
   - An element's box for a frame without reading the layout: window.__purserBox(el) (kept from a ResizeObserver).
   - Whether motion is wanted (prefers-reduced-motion), for a script that animates: window.__purserMotion.reduced().
   It reads no layout in a frame, starts no timer of its own while the window has focus, and changes no data. */
/* global window, document, performance, setTimeout, clearTimeout */
"use strict";
(function () {
  if (window.__purserFrame) return;
  var UNFOCUSED_GAP = 250; // ms between frames while the window has no focus: at most 4 a second

  // ---- The frame governor ---------------------------------------------------------------------------------------
  var nativeRaf = typeof window.requestAnimationFrame === "function" ? window.requestAnimationFrame.bind(window) : null;
  var focused = typeof document.hasFocus === "function" ? document.hasFocus() : true;
  var cbs = new Map(), nextId = 1, pending = 0, timer = 0, lastFlush = 0;
  function flush(t) {
    pending = 0; lastFlush = performance.now();
    var run = cbs; cbs = new Map();
    run.forEach(function (cb) { try { cb(t); } catch (e) { setTimeout(function () { throw e; }, 0); } });
  }
  function schedule() {
    if (pending || timer || !nativeRaf) return;
    var wait = focused ? 0 : lastFlush + UNFOCUSED_GAP - performance.now();
    if (wait > 1) timer = setTimeout(function () { timer = 0; if (cbs.size) pending = nativeRaf(flush); }, wait);
    else pending = nativeRaf(flush);
  }
  if (nativeRaf) {
    window.requestAnimationFrame = function (cb) { var id = nextId++; cbs.set(id, cb); schedule(); return id; };
    window.cancelAnimationFrame = function (id) { cbs.delete(id); };
  }
  window.addEventListener("blur", function () { focused = false; });
  window.addEventListener("focus", function () { focused = true; if (timer) { clearTimeout(timer); timer = 0; schedule(); } });

  // ---- Boxes without layout reads --------------------------------------------------------------------------------
  // An element's width and height as a ResizeObserver last gave them (its border box, as getBoundingClientRect would):
  // an animation loop asks here and never reads the layout in a frame (only until the element first has a size).
  var boxes = typeof WeakMap === "function" ? new WeakMap() : null;
  var ro = boxes && typeof window.ResizeObserver === "function" ? new window.ResizeObserver(function (es) {
    es.forEach(function (e) { var b = e.borderBoxSize && e.borderBoxSize[0]; boxes.set(e.target, b ? { width: b.inlineSize, height: b.blockSize } : { width: e.contentRect.width, height: e.contentRect.height }); });
  }) : null;
  function box(el) {
    var b = boxes && boxes.get(el); if (b && b.width) return b;
    var r = el.getBoundingClientRect(); if (ro) { if (!b) ro.observe(el); boxes.set(el, { width: r.width, height: r.height }); }
    return r;
  }
  window.__purserBox = box;

  // ---- Motion ---------------------------------------------------------------------------------------------------
  // The views ease in from motion.css alone (the router's swap stays synchronous, so an app's first frame always finds
  // its canvas on the page); a script that animates asks here whether motion is wanted.
  var mq = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  function reduced() { return !!(mq && mq.matches); }

  window.__purserFrame = { gap: UNFOCUSED_GAP, focused: function () { return focused; } };
  window.__purserMotion = { reduced: reduced };
})();
