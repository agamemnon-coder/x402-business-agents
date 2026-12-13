// The site's silk light (13 Dec 2026, the owner after the thin ribbons: "they look like a weird ripple"; his reference, a
// product page whose soft, thick strands of light flow like silk behind clean sections). One renderer for every page that
// shows it: Home and the site's pages (src/ui/siteFlow.ts) and the hands-on /try (cloud/src/tryPage.ts).
//
// What it draws: 3 to 5 long bezier strands on one <canvas> pinned behind the content (pointer-events: none, so it never
// takes a click). Each strand is a bundle of fine fibres with a wide, low-alpha glow under it; one strand has a thin
// bright core. The stroke runs from Purser's navy through #6ea0ff to #a8c6ff: Purser's own blues, no new hue.
//
// Motion: the strands drift slowly, in phase, and move with the scroll at their own depth (parallax). A frame is drawn on
// requestAnimationFrame only while the tab is shown; a hidden tab stops the loop. Under prefers-reduced-motion one still
// frame is drawn (again on resize), nothing moves. Everything is drawn here: no image, no markup from a string, no style
// attribute; the script goes into the page's one hashed (or nonced) script.

export interface SilkOptions {
  /** The canvas, a CSS selector. */
  selector: string;
  /** "hero": quiet over the top screen (Home's globe stands alone there), full once the page is scrolled past it. */
  fade?: "hero" | "none";
  /** Brightness, a share of the default. */
  intensity?: number;
  /** The strands move only while this selector matches something (/try: its start); otherwise they hold their frame, so
   * a page's working screens, under glass, cost no redraw. Default: always. */
  moveWhile?: string;
}

export const SILK_CLASS = "silk";
export const SILK_HTML = `<canvas class="${SILK_CLASS}" aria-hidden="true"></canvas>`;
export const SILK_CSS = `
/* The silk light (src/ui/silk.ts): pinned behind the content, never in the way of a click; not printed. */
canvas.${SILK_CLASS} { position: fixed; inset: 0; width: 100%; height: 100%; z-index: -1; pointer-events: none; }
@media print { canvas.${SILK_CLASS} { display: none; } }
`;

/** The renderer for one canvas, as a self-contained script (ES5 syntax, so any page's script can hold it). */
export function silkScript(o: SilkOptions): string {
  const cfg = JSON.stringify({ sel: o.selector, fade: o.fade ?? "none", k: o.intensity ?? 1, move: o.moveWhile ?? "" }).replace(/</g, "\\u003c");
  return `(function () {
  var O = ${cfg};
  var cv = document.querySelector(O.sel);
  if (!cv || !cv.getContext) return;
  var cx = cv.getContext("2d"); if (!cx) return;
  var calm = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var w = 0, h = 0, raf = 0, t0 = 0;
  // Navy, then Purser's light blues; one bright core on the second strand.
  var NAVY = "30,58,110", MID = "110,160,255", PALE = "168,198,255";
  // Each strand: where it enters on the left and leaves on the right (shares of the height), how far its two control
  // points pull it (an S as it crosses), its depth for the scroll's parallax, its phase, how wide its fibres fan out.
  var STRANDS = [
    { y0: 0.98, y1: 0.02, a: 0.70, b: -0.42, depth: 0.9, phase: 0.0, spread: 54, fibres: 11 },
    { y0: 0.86, y1: 0.20, a: 0.48, b: -0.30, depth: 1.4, phase: 1.7, spread: 34, fibres: 9, core: true },
    { y0: 1.10, y1: 0.40, a: 0.80, b: -0.62, depth: 0.6, phase: 3.1, spread: 70, fibres: 12 },
    { y0: 0.60, y1: -0.06, a: 0.30, b: -0.36, depth: 1.8, phase: 4.4, spread: 28, fibres: 8 },
    { y0: 1.16, y1: 0.66, a: 0.62, b: -0.20, depth: 1.1, phase: 5.6, spread: 44, fibres: 9 }
  ];
  function light() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t === "light") return true; if (t === "dark") return false;
    return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches);
  }
  function size() {
    var d = Math.min(1.5, window.devicePixelRatio || 1); w = window.innerWidth; h = window.innerHeight;
    cv.width = Math.round(w * d); cv.height = Math.round(h * d); cx.setTransform(d, 0, 0, d, 0, 0); G = null;
  }
  // One strand: a cubic bezier across the screen, its two control points swaying in phase; the fibres fan out around it.
  function path(s, t, sy, off) {
    // The scroll moves each strand at its own depth, as a slow sway, so a long page never scrolls it off the screen.
    var q = sy / Math.max(h, 1), lift = h * 0.16 * Math.sin(q * 0.9 * s.depth + s.phase), tt = t + q * 0.35 * s.depth;
    var sway = Math.sin(tt + s.phase), sway2 = Math.cos(tt * 0.8 + s.phase * 1.3);
    var x0 = -0.15 * w, x3 = 1.15 * w;
    var y0 = h * s.y0 + lift + off, y3 = h * s.y1 + lift * 0.6 - off * 0.4;
    var c1x = w * (0.30 + 0.06 * sway2), c1y = h * (s.y0 - s.a) + h * 0.10 * sway + lift + off * 1.8;
    var c2x = w * (0.64 - 0.06 * sway), c2y = h * (s.y1 - s.b) + h * 0.10 * sway2 + lift * 0.8 - off * 1.3;
    cx.beginPath(); cx.moveTo(x0, y0); cx.bezierCurveTo(c1x, c1y, c2x, c2y, x3, y3);
  }
  // One gradient for every stroke (made again only on resize); each stroke's strength is its globalAlpha.
  var G = null;
  function grad() {
    if (G) return G;
    G = cx.createLinearGradient(0, h, w, 0);
    G.addColorStop(0, "rgba(" + NAVY + ",0)");
    G.addColorStop(0.3, "rgba(" + NAVY + ",0.7)");
    G.addColorStop(0.62, "rgba(" + MID + ",1)");
    G.addColorStop(1, "rgba(" + PALE + ",0.85)");
    return G;
  }
  var GLOW = [[110, 0.022], [64, 0.04], [30, 0.07], [12, 0.1]];
  function stroke(alpha, width) { cx.globalAlpha = Math.max(0, Math.min(1, alpha)); cx.lineWidth = width; cx.stroke(); }
  function draw(now) {
    var t = calm ? 0.9 : (now - t0) * 0.00011, sy = calm ? 0 : window.scrollY || 0;
    var lit = light(), n = w < 640 ? 3 : 5;
    var dim = O.k * (lit ? 0.55 : 1);
    if (O.fade === "hero" && !calm) dim *= 0.28 + 0.72 * Math.min(1, sy / (h * 0.85));
    else if (O.fade === "hero") dim *= 0.5;
    cx.clearRect(0, 0, w, h);
    cx.globalCompositeOperation = lit ? "source-over" : "lighter";
    cx.lineCap = "round"; cx.strokeStyle = grad();
    for (var i = 0; i < n; i++) {
      var s = STRANDS[i];
      // The glow: wide, soft passes under the strand.
      for (var g = 0; g < GLOW.length; g++) { path(s, t, sy, 0); stroke(GLOW[g][1] * dim, GLOW[g][0]); }
      // The fibres: fine lines fanned around the strand, stronger towards its middle, like silk.
      for (var f = 0; f < s.fibres; f++) {
        var u = s.fibres > 1 ? f / (s.fibres - 1) - 0.5 : 0;
        path(s, t, sy, u * s.spread * (1 + 0.35 * Math.sin(t * 1.3 + s.phase + f)));
        stroke((0.3 - Math.abs(u) * 0.36) * dim, 1.2);
      }
      if (s.core) { path(s, t, sy, 0); stroke(0.5 * dim, 5); stroke(dim, 1.5); }
    }
    cx.globalAlpha = 1; cx.globalCompositeOperation = "source-over";
  }
  // About 30 frames a second: the strands drift slowly, and the page's own work keeps the rest of each second.
  var last = 0;
  function loop(now) { raf = 0; if (now - last >= 32 && (!O.move || document.querySelector(O.move))) { last = now; draw(now); } if (!document.hidden) raf = requestAnimationFrame(loop); }
  function start() { if (!raf && !calm && !document.hidden) raf = requestAnimationFrame(loop); }
  function still() { draw(0); }
  size(); t0 = (window.performance && performance.now()) || 0;
  if (calm) still(); else start();
  window.addEventListener("resize", function () { size(); if (calm) still(); else draw((window.performance && performance.now()) || 0); });
  document.addEventListener("visibilitychange", function () { if (document.hidden) { if (raf) cancelAnimationFrame(raf); raf = 0; } else start(); });
})();`;
}
