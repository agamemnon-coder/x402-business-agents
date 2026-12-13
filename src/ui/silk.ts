// The site's silk light (13 Dec 2026, the owner after the thin ribbons: "they look like a weird ripple"; his reference, a
// product page whose soft, thick strands of light flow like silk behind clean sections; then, the same day: "the
// background must be 4K with much more detail ... keep 120 fps, my website must be very fast"). One renderer for every
// page that shows it: Home and the site's pages (src/ui/siteFlow.ts) and the hands-on /try (cloud/src/tryPage.ts).
//
// What it draws, on one <canvas> pinned behind the content (pointer-events: none, so it never takes a click):
// - Depth: far strands only as soft light, near strands crisp. The soft light is drawn on a canvas of its own at the
//   size of half the screen's CSS pixels, in many wide, faint layers so the haze has neither edge nor band; the browser
//   scales it up smoothly. (13 Dec 2026, the owner: "I can count the pixels of the strands": a quarter-size canvas
//   scaled eight times at DPR 2 showed its blocks; four times, over nine finer layers, is smooth.) No ctx.filter, no
//   shadowBlur, ever.
// - Each near strand: a bundle of fine fibres, and beside them many hair-thin filaments (half a CSS pixel), all of one
//   brightness band drawn as one path with one stroke; two strands carry a crisp, bright core line.
// - Fine dust drifting along the strands, and a still film grain: a third canvas, drawn once (again on resize) from a
//   small noise tile, never redrawn while the strands move. The two extra canvases are made here with the DOM, behind
//   the page's own canvas; the page's markup holds only that one.
// - At the device's pixel ratio (at most 3), the canvas's backing store kept at most about 4K's pixel count on a huge
//   screen. Purser's own colours: navy, #5996f9, #6ea0ff, #a8c6ff, white highlights; no other hue.
//
// Motion: the strands drift slowly, in phase, and move with the scroll at their own depth (parallax). A frame is drawn on
// every requestAnimationFrame (a 120 Hz screen gets 120), only while the tab is shown and the canvas on screen
// (IntersectionObserver); a hidden tab or a canvas off screen stops the loop. Under prefers-reduced-motion one still
// frame is drawn (again on resize), nothing moves. Everything is drawn here: no image, no markup from a string, no style
// attribute; the script goes into the page's one hashed (or nonced) script.

export interface SilkOptions {
  /** The canvas, a CSS selector. */
  selector: string;
  /** "hero": a little quieter over the top screen (Home's globe is drawn over the strands there), full once scrolled past it. */
  fade?: "hero" | "none";
  /** Brightness, a share of the default. */
  intensity?: number;
  /** The strands move only while this selector matches something (/try: its start); otherwise they hold their frame, so
   * a page's working screens, under glass, cost no redraw. Default: always. */
  moveWhile?: string;
  /** Two selectors: while the first matches something the light leans left, the second right (/try's start: its two
   * cards under :hover or :focus-within). Read each frame; no listener. */
  lean?: readonly [string, string];
}

export const SILK_CLASS = "silk";
export const SILK_HTML = `<canvas class="${SILK_CLASS}" aria-hidden="true"></canvas>`;
export const SILK_CSS = `
/* The silk light (src/ui/silk.ts): pinned behind the content, never in the way of a click; not printed. */
canvas.${SILK_CLASS}, canvas.${SILK_CLASS}-soft, canvas.${SILK_CLASS}-grain { position: fixed; inset: 0; width: 100%; height: 100%; z-index: -1; pointer-events: none; }
canvas.${SILK_CLASS}-grain { opacity: .5; }
@media print { canvas.${SILK_CLASS}, canvas.${SILK_CLASS}-soft, canvas.${SILK_CLASS}-grain { display: none; } }
`;

/** The device pixel ratio the silk renders at: the screen's, at most 3, and lower where the backing store would pass about 4K's pixels. */
export const SILK_MAX_DPR = 3;
// 13 Dec 2026 (the owner: "it feels 30 fps; make it 120 fps when you scroll"): about 5 million pixels (a 2880 x 1800
// laptop at its own ratio), half the earlier 4K budget; the strands stay crisp, every frame costs half the fill.
export const SILK_MAX_PIXELS = 3840 * 2160 * 0.62;

/** The renderer for one canvas, as a self-contained script (ES5 syntax, so any page's script can hold it). */
export function silkScript(o: SilkOptions): string {
  const cfg = JSON.stringify({ sel: o.selector, fade: o.fade ?? "none", k: o.intensity ?? 1, move: o.moveWhile ?? "", lean: o.lean ?? null, dpr: SILK_MAX_DPR, px: SILK_MAX_PIXELS }).replace(/</g, "\\u003c");
  return `(function () {
  var O = ${cfg};
  var cv = document.querySelector(O.sel);
  if (!cv || !cv.getContext) return;
  var cx = cv.getContext("2d", { alpha: true }); if (!cx) return;
  var calm = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var w = 0, h = 0, d = 1, raf = 0, t0 = 0, seen = true, G = null, GC = null, lean = 0, frame = 0;
  // The soft light's own small canvas and the grain's, made here with the DOM, just before the page's canvas.
  var soft = document.createElement("canvas"), sx = soft.getContext("2d"), SK = 2;
  var gr = document.createElement("canvas"), gx = gr.getContext("2d");
  soft.className = "${SILK_CLASS}-soft"; gr.className = "${SILK_CLASS}-grain";
  soft.setAttribute("aria-hidden", "true"); gr.setAttribute("aria-hidden", "true");
  if (!sx || !gx || !cv.parentNode) return;
  cv.parentNode.insertBefore(soft, cv); cv.parentNode.insertBefore(gr, cv.nextSibling);
  // Navy, Purser's blues, white for the highlights.
  var NAVY = "30,58,110", DEEP = "89,150,249", MID = "110,160,255", PALE = "168,198,255";
  // Each strand: where it enters on the left and leaves on the right (shares of the height), how far its two control
  // points pull it, its depth (parallax; a far strand is soft light only), its phase, how wide its fibres fan out, its
  // fibres and hair-thin filaments, and whether it has a bright core.
  var STRANDS = [
    { y0: 0.98, y1: 0.02, a: 0.70, b: -0.42, depth: 0.9, phase: 0.0, spread: 58, fibres: 9, hairs: 26, core: true },
    { y0: 0.86, y1: 0.20, a: 0.48, b: -0.30, depth: 1.4, phase: 1.7, spread: 36, fibres: 7, hairs: 20, core: true },
    { y0: 1.10, y1: 0.40, a: 0.80, b: -0.62, depth: 0.6, phase: 3.1, spread: 74, fibres: 8, hairs: 22, far: true },
    { y0: 0.60, y1: -0.06, a: 0.30, b: -0.36, depth: 1.8, phase: 4.4, spread: 30, fibres: 6, hairs: 16 },
    { y0: 1.16, y1: 0.66, a: 0.62, b: -0.20, depth: 1.1, phase: 5.6, spread: 46, fibres: 7, hairs: 18, far: true },
    { y0: 0.40, y1: 0.92, a: -0.30, b: 0.44, depth: 0.5, phase: 2.4, spread: 56, fibres: 6, hairs: 0, far: true }
  ];
  // Each filament's own place in the bundle and its own slow wobble, fixed once (no random number per frame).
  for (var si = 0; si < STRANDS.length; si++) {
    var S0 = STRANDS[si], hs = [];
    for (var j = 0; j < S0.hairs; j++) hs.push({ u: (Math.sin(j * 12.9898 + si * 78.233) * 43758.5453) % 1, f: 0.6 + ((j * 7 + si * 3) % 11) / 10 });
    S0.hs = hs;
  }
  // Dust: specks that drift along the near strands, each its own place, speed and brightness (fixed once).
  var DUST = [];
  for (var k = 0; k < 160; k++) DUST.push({ s: k % 4 === 3 ? 3 : k % 3, u: (k * 0.61803398875) % 1, off: ((k * 37) % 100) / 100 - 0.5, v: 0.004 + (k % 7) * 0.0016, a: 0.25 + ((k * 13) % 10) / 14, r: k % 5 === 0 ? 1.6 : 0.9 });
  function light() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t === "light") return true; if (t === "dark") return false;
    return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches);
  }
  function size() {
    w = window.innerWidth; h = window.innerHeight;
    d = Math.min(O.dpr, window.devicePixelRatio || 1);
    // A huge screen at a high ratio: the backing store stays near 4K's pixel count, the canvas is scaled up by CSS.
    if (w * h * d * d > O.px) d = Math.max(1, Math.sqrt(O.px / Math.max(1, w * h)));
    cv.width = Math.round(w * d); cv.height = Math.round(h * d); cx.setTransform(d, 0, 0, d, 0, 0);
    soft.width = Math.max(1, Math.round(w / SK)); soft.height = Math.max(1, Math.round(h / SK));
    sx.setTransform(1 / SK, 0, 0, 1 / SK, 0, 0);
    G = null; GC = null;
    grainOnce();
  }
  // The grain: a tile of fine specks, laid over its own canvas once (on resize), at the screen's own pixels.
  function grainOnce() {
    gr.width = cv.width; gr.height = cv.height;
    var n = 192, tile = document.createElement("canvas"); tile.width = n; tile.height = n;
    var tx = tile.getContext("2d"), seed = 7; if (!tx) return;
    function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    for (var i = 0; i < 1400; i++) { tx.fillStyle = "rgba(" + (i % 3 ? PALE : "255,255,255") + "," + (0.18 + rnd() * 0.5).toFixed(3) + ")"; tx.fillRect(Math.floor(rnd() * n), Math.floor(rnd() * n), 1, 1); }
    var pat = gx.createPattern(tile, "repeat"); if (!pat) return;
    gx.clearRect(0, 0, gr.width, gr.height); gx.globalAlpha = (light() ? 0.05 : 0.09) * O.k; gx.fillStyle = pat; gx.fillRect(0, 0, gr.width, gr.height);
  }
  // One strand's curve at time t and scroll sy: a cubic bezier across the screen, its control points swaying in phase.
  // "hero" (Home): over the top screen the strands lie lower, under the globe, and rise into place as the page scrolls
  // (13 Dec 2026, the owner: "it is in front of the globe, making it busy: a bit below").
  function curve(s, t, sy) {
    var q = sy / Math.max(h, 1), lift = h * 0.16 * Math.sin(q * 0.9 * s.depth + s.phase) + (O.fade === "hero" ? h * 0.18 * Math.max(0, 1 - q / 0.9) : 0), tt = t + q * 0.35 * s.depth;
    var sway = Math.sin(tt + s.phase), sway2 = Math.cos(tt * 0.8 + s.phase * 1.3);
    // On Home's hero (13 Dec 2026, the owner: "it is in front of the globe; a bit below"): the strands' right ends, which
    // climb to the top right corner, drop under the globe at the top of the page, and rise to their place as you scroll.
    var low = O.fade === "hero" ? h * 0.4 * Math.max(0, 1 - q / 0.9) : 0;
    return { x0: -0.15 * w, y0: h * s.y0 + lift, x3: 1.15 * w, y3: h * s.y1 + lift * 0.6 + low,
      c1x: w * (0.30 + 0.06 * sway2 + 0.07 * lean), c1y: h * (s.y0 - s.a) + h * 0.10 * sway + lift - h * 0.03 * Math.abs(lean) + low * 0.55,
      c2x: w * (0.64 - 0.06 * sway + 0.07 * lean), c2y: h * (s.y1 - s.b) + h * 0.10 * sway2 + lift * 0.8 + low * 0.9 };
  }
  // One fibre of the bundle, offset from the strand's line, as a subpath of the current path.
  function sub(g, C, off) {
    g.moveTo(C.x0, C.y0 + off); g.bezierCurveTo(C.c1x, C.c1y + off * 1.8, C.c2x, C.c2y - off * 1.3, C.x3, C.y3 - off * 0.4);
  }
  function at(C, u, off) {
    var v = 1 - u, a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, e = u * u * u;
    return [a * C.x0 + b * C.c1x + c * C.c2x + e * C.x3, a * (C.y0 + off) + b * (C.c1y + off * 1.8) + c * (C.c2y - off * 1.3) + e * (C.y3 - off * 0.4)];
  }
  // The gradients, made again only on resize: the strands' (navy to pale) and the core's (to white).
  function grads() {
    if (G) return;
    G = cx.createLinearGradient(0, h, w, 0);
    G.addColorStop(0, "rgba(" + NAVY + ",0)"); G.addColorStop(0.28, "rgba(" + NAVY + ",0.75)"); G.addColorStop(0.5, "rgba(" + DEEP + ",1)");
    G.addColorStop(0.7, "rgba(" + MID + ",1)"); G.addColorStop(1, "rgba(" + PALE + ",0.9)");
    GC = cx.createLinearGradient(0, h, w, 0);
    GC.addColorStop(0, "rgba(" + MID + ",0)"); GC.addColorStop(0.35, "rgba(" + PALE + ",0.7)"); GC.addColorStop(0.62, "rgba(255,255,255,1)"); GC.addColorStop(1, "rgba(" + PALE + ",0.4)");
  }
  function draw(now) {
    var t = calm ? 0.9 : (now - t0) * 0.00011, sy = calm ? 0 : window.scrollY || 0;
    var lit = light(), narrow = w < 640, n = narrow ? 4 : STRANDS.length;
    // A page may lean the light toward what the pointer is on (O.lean, /try's start: a card hovered or in focus): the
    // strands bend a little that way and brighten, eased over about half a second.
    var want = calm || !O.lean ? 0 : document.querySelector(O.lean[0]) ? -1 : document.querySelector(O.lean[1]) ? 1 : 0;
    lean += (want - lean) * 0.06; if (Math.abs(want - lean) < 0.001) lean = want;
    var dim = O.k * (lit ? 0.5 : 1) * (1 + 0.22 * Math.abs(lean));
    // "hero": a little quieter over the top screen (Home's globe is drawn over the strands there), full once scrolled.
    if (O.fade === "hero" && !calm) dim *= 0.62 + 0.38 * Math.min(1, sy / (h * 0.85));
    else if (O.fade === "hero") dim *= 0.8;
    grads();
    var C = [];
    for (var i = 0; i < n; i++) C.push(curve(STRANDS[i], t, sy));
    // 1. The soft light, small: wide passes under every strand (a far strand is only this); the browser scales it up.
    // A haze that drifts this slowly is redrawn every second frame (60 on a 120 Hz screen); the crisp strands every frame.
    frame++;
    if (calm || frame % 2 === 1) {
    sx.setTransform(1, 0, 0, 1, 0, 0); sx.clearRect(0, 0, soft.width, soft.height); sx.setTransform(1 / SK, 0, 0, 1 / SK, 0, 0);
    sx.globalCompositeOperation = "lighter"; sx.lineCap = "round";
    // Solid colours here, never a gradient: a gradient is dithered pixel by pixel, and the scaled-up dither shows as a grid.
    for (i = 0; i < n; i++) {
      var s = STRANDS[i], far = !!s.far;
      // A soft falloff: nine passes, wide and faint to narrow, each adding a little, so the haze has no edge and no band.
      sx.strokeStyle = far ? "rgb(" + DEEP + ")" : "rgb(" + MID + ")";
      sx.beginPath(); sub(sx, C[i], 0);
      for (var g = 0; g < 6; g++) { sx.globalAlpha = 0.018 * (far ? 1.35 : 1) * dim; sx.lineWidth = s.spread * (3.6 - g * 0.56); sx.stroke(); }
      if (far) { sx.beginPath(); for (var f = 0; f < s.fibres; f++) sub(sx, C[i], (f / (s.fibres - 1) - 0.5) * s.spread * (1 + 0.3 * Math.sin(t * 1.3 + s.phase + f))); sx.globalAlpha = 0.12 * dim; sx.lineWidth = 6; sx.stroke(); }
      if (s.core) { sx.strokeStyle = "rgb(" + PALE + ")"; sx.beginPath(); sub(sx, C[i], 0); sx.globalAlpha = 0.22 * dim; sx.lineWidth = 12; sx.stroke(); sx.globalAlpha = 0.3 * dim; sx.lineWidth = 5; sx.stroke(); }
    }
    }
    cx.setTransform(1, 0, 0, 1, 0, 0); cx.clearRect(0, 0, cv.width, cv.height);
    cx.globalCompositeOperation = lit ? "source-over" : "lighter";
    cx.setTransform(d, 0, 0, d, 0, 0);
    // 2. The near strands, crisp: fibres in three brightness bands, then the hair-thin filaments, then the core.
    cx.lineCap = "round"; cx.strokeStyle = G;
    for (i = 0; i < n; i++) {
      s = STRANDS[i]; if (s.far) continue;
      var c = C[i];
      for (var band = 0; band < 3; band++) {
        cx.beginPath();
        for (f = 0; f < s.fibres; f++) {
          var u = s.fibres > 1 ? f / (s.fibres - 1) - 0.5 : 0, au = Math.abs(u);
          if ((au < 0.17 ? 0 : au < 0.34 ? 1 : 2) !== band) continue;
          sub(cx, c, u * s.spread * (1 + 0.35 * Math.sin(t * 1.3 + s.phase + f)));
        }
        cx.globalAlpha = [0.34, 0.22, 0.11][band] * dim; cx.lineWidth = [1.15, 0.95, 0.8][band]; cx.stroke();
      }
      if (s.hairs) {
        cx.beginPath();
        for (f = 0; f < s.hs.length; f++) { var hh = s.hs[f]; sub(cx, c, (hh.u - 0.5) * s.spread * 1.5 * (1 + 0.45 * Math.sin(t * hh.f + s.phase * 2 + f))); }
        cx.globalAlpha = 0.16 * dim; cx.lineWidth = 0.5; cx.stroke();
      }
      if (s.core) { cx.beginPath(); sub(cx, c, 0); cx.strokeStyle = GC; cx.globalAlpha = 0.9 * dim; cx.lineWidth = 1.1; cx.stroke(); cx.strokeStyle = G; }
    }
    // 3. Dust along the near strands, drifting, in two brightness groups (one path each).
    for (var grp = 0; grp < 2; grp++) {
      cx.beginPath();
      for (k = 0; k < DUST.length; k++) {
        var p = DUST[k], ss = STRANDS[p.s];
        if (p.s >= n || ss.far || (p.a > 0.6 ? 1 : 0) !== grp) continue;
        var uu = (p.u + (calm ? 0 : t * p.v * 9)) % 1, xy = at(C[p.s], uu, p.off * ss.spread * 1.6);
        cx.moveTo(xy[0] + p.r * 0.6, xy[1]); cx.arc(xy[0], xy[1], p.r * 0.6, 0, 6.2832);
      }
      cx.fillStyle = grp ? "rgba(255,255,255,1)" : "rgba(" + PALE + ",1)"; cx.globalAlpha = (grp ? 0.55 : 0.3) * dim; cx.fill();
    }
    cx.globalCompositeOperation = "source-over"; cx.globalAlpha = 1;
  }
  // Every frame the display shows (60, 120 Hz), while the tab is shown, the canvas on screen and the page wants motion.
  function loop(now) { raf = 0; if (!O.move || document.querySelector(O.move)) draw(now); if (!document.hidden && seen) raf = requestAnimationFrame(loop); }
  function start() { if (!raf && !calm && !document.hidden && seen) raf = requestAnimationFrame(loop); }
  function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; }
  function still() { draw(0); }
  size(); t0 = (window.performance && performance.now()) || 0;
  if (calm) still(); else { draw(t0); start(); }
  window.addEventListener("resize", function () { size(); if (calm) still(); else draw((window.performance && performance.now()) || 0); });
  document.addEventListener("visibilitychange", function () { if (document.hidden) stop(); else start(); });
  if ("IntersectionObserver" in window) new IntersectionObserver(function (es) { seen = es[es.length - 1].isIntersecting; if (seen) start(); else stop(); }).observe(cv);
})();`;
}
