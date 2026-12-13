// The signature instrument (13 Dec 2026, Max: "it needs to look like a finance security layer ... make the visuals more
// sophisticated"; his reference: a wireframe strand torus with HUD telemetry around it). One Canvas 2D drawing, no
// library, no image: a torus made of fine strands that wind round its tube, turning slowly; a bright cross-section ring
// travels round it (the execution guard re-checking the terms before money moves); a tick scale rings it. Purser's blues
// only: electric #5996f9, sky #7cc4ff, periwinkle #8b9dff, ice #a8c6ff and white.
//
// What it costs: the strands are made once (a Float32Array of points); a frame turns and projects them and strokes them
// in four depth bands, four paths in all, plus the scale and the ring. At the screen's pixel ratio (at most 2). The loop
// runs only while the tab is shown and the canvas is on screen (IntersectionObserver); under prefers-reduced-motion one
// still frame is drawn, again on resize. It reaches nothing outside the page and takes no click.
//
// torusScript(o) is the script for one canvas (put it in the page's own script, under its CSP hash or nonce).

export interface TorusOptions {
  /** The canvas, a CSS selector. */
  selector: string;
  /** Strands round the tube; default 84 (a phone gets two thirds). */
  strands?: number;
}

/** A JSON literal no text can break out of inside a <script>. */
const lit = (v: unknown): string => JSON.stringify(v).replace(/[<>/&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

export function torusScript(o: TorusOptions): string {
  const n = o.strands ?? 84;
  if (!Number.isInteger(n) || n < 8 || n > 400) throw new TypeError("torusScript: strands must be a whole number from 8 to 400");
  return `(function () {
  var cv = document.querySelector(${lit(o.selector)});
  if (!cv || !cv.getContext) return;
  var x = cv.getContext("2d"); if (!x) return;
  var calm = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  var S0 = ${n}, SEG = 88, TAU = 6.283185307179586;
  var W = 0, H = 0, D = 1, S = S0, P = null, raf = 0, seen = true, t0 = 0;
  // A seeded random: the same torus on every visit.
  var seed = 11; function rnd() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
  // The strands, made once per count: for each, SEG points (u round the ring, v round the tube, a small offset of its own).
  function make() {
    seed = 11; P = new Float32Array(S * SEG * 3);
    for (var s = 0; s < S; s++) {
      var v0 = TAU * s / S + rnd() * 0.05, dr = (rnd() - 0.5) * 0.05, w = s % 7 === 0 ? 3 : 2;
      for (var i = 0; i < SEG; i++) {
        var u = TAU * i / SEG, v = v0 + w * u;
        var R = 1 + 0.09 * Math.cos(3 * u), r = 0.34 + 0.05 * Math.sin(2 * u + 0.6) + dr;
        var k = (s * SEG + i) * 3;
        P[k] = (R + r * Math.cos(v)) * Math.cos(u); P[k + 1] = (R + r * Math.cos(v)) * Math.sin(u); P[k + 2] = r * Math.sin(v);
      }
    }
  }
  var X = null, Y = null, Z = null;
  function size() {
    var b = cv.getBoundingClientRect(); W = Math.max(1, b.width); H = Math.max(1, b.height);
    D = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(W * D); cv.height = Math.round(H * D);
    var want = W < 520 ? Math.round(S0 * 2 / 3) : S0;
    if (want !== S || !P) { S = want; make(); }
    X = new Float32Array(S * SEG); Y = new Float32Array(S * SEG); Z = new Float32Array(S * SEG);
  }
  var BANDS = [[89, 150, 249, 0.10], [89, 150, 249, 0.22], [124, 196, 255, 0.42], [168, 198, 255, 0.72]];
  function draw(now) {
    var t = calm ? 7 : (now - t0) / 1000;
    x.setTransform(D, 0, 0, D, 0, 0); x.clearRect(0, 0, W, H);
    var cx = W / 2, cy = H * 0.6, sc = Math.min(W * 0.26, H * 0.36);
    // The turn: a slow spin round the torus's own axis, a tilt that breathes a little.
    var a = t * 0.12, b = -1.02 + 0.06 * Math.sin(t * 0.21), ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    var N = S * SEG, i, k, px, py, pz, y1, z1, f;
    for (i = 0; i < N; i++) {
      k = i * 3; px = P[k] * ca - P[k + 1] * sa; py = P[k] * sa + P[k + 1] * ca; pz = P[k + 2];
      y1 = py * cb - pz * sb; z1 = py * sb + pz * cb;
      f = 3.2 / (3.2 + z1);
      X[i] = cx + px * sc * f; Y[i] = cy + y1 * sc * f; Z[i] = z1;
    }
    // The scale: 120 ticks round the torus, every tenth long, turning the other way.
    x.lineWidth = 1; x.strokeStyle = "rgba(124,196,255,0.22)"; x.beginPath();
    var rr = sc * 1.5, rot = -t * 0.03;
    for (i = 0; i < 120; i++) { var g = rot + TAU * i / 120, l = i % 10 === 0 ? 9 : 4, cg = Math.cos(g), sg = Math.sin(g) * 0.92; x.moveTo(cx + cg * rr, cy + sg * rr); x.lineTo(cx + cg * (rr + l), cy + sg * (rr + l)); }
    x.stroke();
    x.strokeStyle = "rgba(124,196,255,0.10)"; x.beginPath(); x.ellipse(cx, cy, rr - 6, (rr - 6) * 0.92, 0, 0, TAU); x.stroke();
    // The strands, in four depth bands (far faint, near bright): one pass, four paths, four strokes.
    x.lineWidth = 0.7;
    var ps = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
    for (var s = 0; s < S; s++) {
      var base = s * SEG, prev = base + SEG - 1;
      for (i = 0; i < SEG; i++) {
        var j = base + i, q = (0.95 - (Z[j] + Z[prev]) * 0.5) / 0.62 | 0, p = ps[q < 0 ? 0 : q > 3 ? 3 : q];
        p.moveTo(X[prev], Y[prev]); p.lineTo(X[j], Y[j]); prev = j;
      }
    }
    for (var band = 0; band < 4; band++) { var c = BANDS[band]; x.strokeStyle = "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + c[3] + ")"; x.stroke(ps[band]); }
    // A few strands in periwinkle, a little brighter: the agents' proposals running through.
    x.lineWidth = 1; x.strokeStyle = "rgba(139,157,255,0.55)"; x.beginPath();
    for (s = 3; s < S; s += 13) { base = s * SEG; x.moveTo(X[base], Y[base]); for (i = 1; i <= SEG; i++) { j = base + (i % SEG); if (Z[j] < 0.1) x.lineTo(X[j], Y[j]); else x.moveTo(X[j], Y[j]); } }
    x.stroke();
    // The guard's ring: a cross-section of the tube that travels round the torus, white and crisp.
    var gu = (t * 0.09) % 1, gi = Math.floor(gu * SEG), gR = 1 + 0.09 * Math.cos(3 * TAU * gi / SEG), gr = 0.37 + 0.05 * Math.sin(2 * TAU * gi / SEG + 0.6);
    var ug = TAU * gi / SEG, cu = Math.cos(ug), su = Math.sin(ug);
    x.lineWidth = 1; x.strokeStyle = "rgba(255,255,255,0.7)"; x.beginPath();
    for (i = 0; i <= 48; i++) {
      var vv = TAU * i / 48, qx = (gR + gr * Math.cos(vv)) * cu, qy = (gR + gr * Math.cos(vv)) * su, qz = gr * Math.sin(vv);
      var rx = qx * ca - qy * sa, ry = qx * sa + qy * ca, yy = ry * cb - qz * sb, zz = ry * sb + qz * cb, ff = 3.2 / (3.2 + zz);
      if (i) x.lineTo(cx + rx * sc * ff, cy + yy * sc * ff); else x.moveTo(cx + rx * sc * ff, cy + yy * sc * ff);
    }
    x.stroke();
    // Its mark on the scale.
    var ang = Math.atan2(Y[gi] - cy, X[gi] - cx);
    x.fillStyle = "rgba(255,255,255,0.9)"; x.beginPath(); x.arc(cx + Math.cos(ang) * (rr - 6), cy + Math.sin(ang) * (rr - 6) * 1, 2.2, 0, TAU); x.fill();
  }
  function loop(now) { raf = 0; draw(now); if (!document.hidden && seen) raf = requestAnimationFrame(loop); }
  function start() { if (!raf && !calm && !document.hidden && seen) raf = requestAnimationFrame(loop); }
  function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; }
  size(); t0 = (window.performance && performance.now()) || 0; draw(t0); start();
  window.addEventListener("resize", function () { size(); draw((window.performance && performance.now()) || 0); });
  document.addEventListener("visibilitychange", function () { if (document.hidden) stop(); else start(); });
  if ("IntersectionObserver" in window) new IntersectionObserver(function (es) { seen = es[es.length - 1].isIntersecting; if (seen) start(); else stop(); }).observe(cv);
})();`;
}
