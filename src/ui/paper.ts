/**
 * Home's first screen (24 Dec 2026, "Paper"): a company's bills on a desk. The small ones leave the pile by themselves, paid;
 * the big one stays until the visitor takes the pen. Under it the same limit on a whole month, and one cent too many.
 * The page's words and rules: src/redesign/homePaper.ts. This file is what moves, served as one cached file.
 *
 * Two drawings of one desk, seen by one camera:
 * - the light one is the page's own HTML (sheets turned by CSS, the pen a picture, npx tsx scripts/paper-pen-stills.ts). It is
 *   the first paint, and it stays where WebGL2 is missing or slow, with a data saver, and where frames come late;
 * - the full one is WebGL2: sheets that bend, soft shadows, and the pen of src/ui/plate.ts, lit by one lamp.
 * The full one gives way to the light one by itself: frameJudge first takes sharpness away, and when three looks of 0.7 s in
 * a row still show late frames, the light drawing takes over (PACE below). A phone that shows 30 frames by its own choice is not slow.
 *
 * It decides nothing, asks no server and keeps nothing. The one-cent check signs with a key this browser makes for it and
 * forgets; it is never the visitor's passkey, and the page says so (test/home-paper.test.ts).
 * No backtick and no dollar-brace inside the scripts below: they are String.raw.
 */
import { createHash } from "node:crypto";
import { versioned } from "./assetVersions.js";
import { FRAME_JUDGE_JS } from "./frameJudge.js";
import { THREAD_INKS, THREAD_JS } from "./thread.js";
import { PEN_JS, PEN_QUILL, PLATE_SHADERS } from "./plate.js";

export const PAPER_FILE = "purser-paper.js";
const DEG = Math.PI / 180;
/** The camera and the desk: distance, lean and turn; the big sheet, and the part of it, from below, that takes ink. Lengths in the stage's own unit (--R). */
export const DESK = { cam: 11, tilt: 40, turn: 14, bigW: 1.36, bigH: 1.8, slipW: .92, slipH: .6, ink: .42 } as const;
/** How the pen waits: over the big sheet's line, leaning. */
export const PEN_REST = { x: -.0468, y: -.522, h: .097, turn: 2, lean: 43, roll: .12, size: 1.12, shrt: 1.35 } as const;
/** Late frames: a look of this many ms, this many in a row, and what counts as late (or 1.35 times the screen's own beat). No screen beats slower
 * than `beat` (30 frames a second): what looks slower is this drawing holding it up. */
export const PACE = { look: 700, looks: 3, late: 24, beat: 34 } as const;

/** The site's way of making a program, as the pen expects it: compiled beside the page where the browser can. */
export const PROGRAM_JS = String.raw`const program = (gl, src) => { const p = gl.createProgram(); [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER].forEach((t, i) => { const o = gl.createShader(t); gl.shaderSource(o, src[i]); gl.compileShader(o); gl.attachShader(p, o); }); gl.linkProgram(p); const side = gl.getExtension("KHR_parallel_shader_compile"), at = {}; let ok = false;
  return { p, u: (n) => (n in at ? at[n] : (at[n] = gl.getUniformLocation(p, n))), ready: () => { if (ok) return true; if (side && !gl.getProgramParameter(p, side.COMPLETION_STATUS_KHR)) return false; if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("paper: " + gl.getProgramInfoLog(p)); return (ok = true); } }; };`;
/** The desk turned, then leaning away: the columns of the camera's matrix. */
export const deskMatrix = (): number[] => { const c = Math.cos(DESK.turn * DEG), s = Math.sin(DESK.turn * DEG), a = Math.cos(DESK.tilt * DEG), b = Math.sin(DESK.tilt * DEG); return [c, s * a, -s * b, -s, c * a, -c * b, 0, b, a]; };
export const PEN_KIT_JS = `const PenKit = (() => {\n${PEN_JS}\n  return { Pen, sh: ${JSON.stringify({ penVs: PLATE_SHADERS.penVs, penFs: PLATE_SHADERS.penFs, shadeFs: PLATE_SHADERS.shadeFs })}, quill: ${JSON.stringify(PEN_QUILL)} };\n})();`;

const VIEW = "uniform mat3 M; uniform vec4 V; uniform vec2 res; vec4 seen(vec3 p) { vec3 v = M * p; float w = (V.w - v.z) / V.w; return vec4((V.xy * w + v.xy * V.z) / res * 2. - w, -v.z / 7. * w, w); }";
const SHADE = `uniform int nc; uniform vec4 cA[8], cB[8];
float edge(float x) { return .5 + .5 * tanh(clamp(1.2 * x, -6., 6.)); }
/* The shadow of flat sheets above this point: soft at once, by the gap between them. */
float shade(vec3 p) { float k = 1.; for (int i = 0; i < nc; i++) { float d = cB[i].z - p.z; if (d < .003) continue; for (int j = 0; j < 2; j++) { float s = j == 0 ? .010 + .20 * d : .05 + .62 * d; vec2 o = p.xy + (j == 0 ? vec2(-.62, .72) : vec2(-.15, .2)) * d - cA[i].xy, q = vec2(o.x * cA[i].z + o.y * cA[i].w, o.y * cA[i].z - o.x * cA[i].w), h = cB[i].xy; k *= 1. - cB[i].w * (j == 0 ? .30 : .26) * (edge((q.x + h.x) / s) - edge((q.x - h.x) / s)) * (edge((q.y + h.y) / s) - edge((q.y - h.y) / s)); } } return k; }`;
/** Exported for the tests. */
export const PAPER_SHADERS = {
  sheet: [`#version 300 es
precision highp float; layout(location=0) in vec2 uv; uniform vec3 T, rot; uniform vec2 size, bend; ${VIEW}
out vec2 u; out vec3 n, P;
vec3 turn(vec3 p) { float c = cos(rot.z), s = sin(rot.z); p = vec3(p.x * c + p.z * s, p.y, p.z * c - p.x * s); c = cos(rot.y); s = sin(rot.y); p = vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c); c = cos(rot.x); s = sin(rot.x); return vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z); }
void main() { vec2 q = (uv - .5) * size * vec2(1., -1.); float c = cos(bend.y), s = sin(bend.y), a = q.x * c + q.y * s, b = q.y * c - q.x * s, k = bend.x, t = a * k; vec3 p, m;
  if (abs(k) > 1e-3) { a = sin(t) / k; p.z = (1. - cos(t)) / k; m = vec3(-sin(t), 0., cos(t)); } else { p.z = 0.; m = vec3(0., 0., 1.); }
  p.xy = vec2(a * c - b * s, a * s + b * c); m.xy = vec2(m.x * c, m.x * s); P = turn(p) + T; n = turn(m); u = uv; gl_Position = seen(P); }`, `#version 300 es
precision highp float; uniform sampler2D tex, ink, mark; uniform vec4 cell, at; uniform float dark, inked, marked; in vec2 u; in vec3 n, P; out vec4 o; ${SHADE}
void main() { vec3 N = normalize(n), L = normalize(vec3(-.5, .58, .95)); bool back = !gl_FrontFacing; if (back) N = -N;
  vec3 k = back ? vec3(1.) : texture(tex, cell.xy + u * cell.zw).rgb;
  if (!back && inked > 0. && marked > .5) k = texture(mark, u).rgb;
  if (!back && inked > 0.) { vec2 q0 = vec2(u.x, (u.y - 1. + ${DESK.ink}) / ${DESK.ink}); if (q0.y > 0.) k = mix(k, vec3(.035, .10, .17), texture(ink, q0).a); }
  if (!back && inked == 0. && marked > 0.) { vec2 q = (u - at.xy) / at.zw; if (q.x > 0. && q.y > 0. && q.x < marked && q.y < 1.) { vec4 m = texture(mark, q); k = mix(k, vec3(0., .47, .44), m.a); } }
  float d = max(dot(N, L), 0.) / L.z, lit = mix(.70, 1., clamp(d, 0., 1.)) + .05 * max(d - 1., 0.); vec3 paper = mix(vec3(.984, .992, .994), vec3(.90, .945, .965), dark);
  float s = shade(P); vec3 cool = mix(vec3(.80, .90, .93), vec3(.36, .50, .60), dark); k *= paper * lit; k = mix(k * cool * mix(.62, .22, dark), k, s);
  /* At night the desk falls into the dark, away from the lamp. */
  k *= mix(1., .52 + .52 * exp(-dot(P.xy - vec2(-.25, .25), P.xy - vec2(-.25, .25)) * .22), dark);
  o = vec4(k, 1.); }`],
  floor: [`#version 300 es
precision highp float; ${VIEW} out vec3 P; void main() { P = vec3((vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.) * 3.6, 0.); gl_Position = seen(P); }`, `#version 300 es
precision highp float; uniform float dark; in vec3 P; out vec4 o; ${SHADE}
void main() { float a = 1. - shade(P); a *= mix(.62, .95, dark) * (1. - smoothstep(2.6, 3.5, max(abs(P.x), abs(P.y)))); o = vec4(mix(vec3(.10, .27, .34), vec3(0., .005, .01), dark), 1.) * a; }`],
} as const;

/** A signature as a line, 100 by 38: the one written for whoever only taps. */
export const PAPER_HAND = "M4 27C9 8 19 1 19 12C19 27 8 36 9 28C11 17 25 11 28 17C30 23 23 28 25 21C28 13 34 14 34 20C35 26 41 23 45 13C48 4 52 1 50 11C48 23 46 30 51 22C55 15 60 14 59 20C59 26 66 24 70 17C73 12 76 20 82 19C89 18 93 14 98 11";
/** What both drawings and both sections share: numbers, one loop, a hand that signs, and a real signature by a throwaway key. */
const KIT_JS = String.raw`  const html = document.documentElement, $ = (id) => document.getElementById(id), nl = W.lang === "nl", deg = Math.PI / 180;
  const calm = matchMedia("(prefers-reduced-motion: reduce)"), night = matchMedia("(prefers-color-scheme: dark)"), dark = () => (html.dataset.theme ? html.dataset.theme === "dark" : night.matches);
  const eur = (c) => "€" + (c / 100).toLocaleString(nl ? "nl-NL" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), euro = (c) => "€" + Math.round(c / 100).toLocaleString(nl ? "nl-NL" : "en-US");
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), mix = (a, b, k) => a + (b - a) * k, ss = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
  /** Follows a target by elapsed time, the same at 60 and 120 frames a second. */
  const near = (v, to, rate, dt) => to + (v - to) * Math.exp(-rate * dt);
  const themed = (f) => { new MutationObserver(f).observe(html, { attributes: true, attributeFilter: ["data-theme"] }); night.addEventListener("change", f); };

  /* A hand's signature, for whoever presses the button or only taps. */
  const HAND = HANDPATH; let hand = null;
  /** The signature in a box of w by h, as points at an even distance. */
  const autograph = (w, h) => { if (!hand) { const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", HAND); const L = p.getTotalLength(); hand = Array.from({ length: 150 }, (_, i) => { const q = p.getPointAtLength(L * i / 149); return [q.x / 100, q.y / 38]; }); } return hand.map((q) => [q[0] * w, q[1] * h]); };
  /**
   * Signing on an element: draw with mouse, pen or finger; a tap, Enter or a screen reader's press writes one for you.
   * on.point(x, y, first), on.up(), on.clear(), on.done(points), in the element's own pixels. box: where a tapped one goes.
   */
  const signs = (el, on, box) => {
    let strokes = [], cur = null, wait = 0, busy = false, drew = -1e4;
    const at = (e) => { const r = el.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * el.offsetWidth, (e.clientY - r.top) / r.height * el.offsetHeight]; };
    const len = (s) => s.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - s[i - 1][0], p[1] - s[i - 1][1]) : 0), 0);
    const finish = () => { const s = strokes.flat(); strokes = []; busy = true; on.done(s); };
    const write = () => { if (busy) return; busy = true; clearTimeout(wait); const pts = autograph(box[2], box[3]).map(([x, y]) => [box[0] + x, box[1] + y]); strokes = [pts];
      if (calm.matches) { pts.forEach((p, i) => on.point(p[0], p[1], !i)); on.up(); finish(); return; }
      const t0 = performance.now(); let i = 0; const f = (t) => { const k = clamp((t - t0) / 1150, 0, 1), to = Math.floor((k * k * (3 - 2 * k) * .5 + k * .5) * (pts.length - 1)); for (; i <= to; i++) on.point(pts[i][0], pts[i][1], !i); if (k < 1) requestAnimationFrame(f); else { on.up(); setTimeout(finish, 260); } }; requestAnimationFrame(f); };
    el.addEventListener("pointerdown", (e) => { if (busy || e.button) return; clearTimeout(wait); el.setPointerCapture(e.pointerId); cur = [at(e)]; on.point(cur[0][0], cur[0][1], true); });
    el.addEventListener("pointermove", (e) => { if (!cur) return; const all = e.getCoalescedEvents ? e.getCoalescedEvents() : []; for (const m of all.length ? all : [e]) { const p = at(m), q = cur[cur.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 1.2) { cur.push(p); on.point(p[0], p[1], false); } } });
    el.addEventListener("pointerup", () => { if (!cur) return; strokes.push(cur); cur = null; on.up(); drew = performance.now(); if (strokes.reduce((a, s) => a + len(s), 0) > 70) wait = setTimeout(finish, 620); else { on.clear(); strokes = []; write(); } });
    el.addEventListener("pointercancel", () => { cur = null; strokes = []; on.up(); on.clear(); });
    el.addEventListener("click", (e) => { if (e.detail === 0 || performance.now() - drew > 900) write(); });
    return { again: () => { busy = false; }, busy: () => busy || !!cur || strokes.length > 0 };
  };

  /** A real signature over the exact terms: this browser makes a key for it (P-256), signs, checks, and forgets it with the page. */
  const terms = (cents) => new TextEncoder().encode(JSON.stringify({ for: W.bills[W.bills.length - 1][0], amount_cents: cents, currency: "EUR" })), ALG = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" }; let kept = null;
  const seal = () => (kept = kept || (async () => { const k = await crypto.subtle.generateKey(ALG, false, ["sign", "verify"]); return { k, s: await crypto.subtle.sign(ALG, k.privateKey, terms(W.big)) }; })());
  const fits = async (cents) => { const { k, s } = await seal(); return crypto.subtle.verify(ALG, k.publicKey, s, terms(cents)); };
  let mine = null; // the visitor's own signature, 0..100 by 0..38, for the last section; it goes nowhere
  const keep = (all) => { const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), k = Math.min(100 / (Math.max(...xs) - x0 || 1), 38 / (Math.max(...ys) - y0 || 1)); mine = all.map((p) => [(p[0] - x0) * k, (p[1] - y0) * k]); };`;

/** The month: the limit's line over 24 bars, by hand, by a tap or by the keyboard. */
const MONTH_JS = String.raw`  { const box = $("p-month"), bars = [...box.querySelectorAll("i[data-c]")], cut = $("p-cut"), num = $("p-cutn"), range = $("p-range"), head = $("h-how"), grip = $("p-grip"), costs = bars.map((b) => Number(b.dataset.c));
    const part = (c) => 1.5 + 98.5 * Math.pow(clamp(c / W.big, 0, 1.09), .72) / 1.09, back = (p) => W.big * Math.pow(clamp((p - 1.5) * 1.09 / 98.5, 0, 1.09), 1 / .72); let high = box.clientHeight, was = -1;
    const set = (euros) => { const c = clamp(Math.round(euros / 50) * 50, 0, 2000) * 100; cut.style.transform = "translateY(" + (-part(c) / 100 * high).toFixed(1) + "px)"; if (c === was) return; was = c; let n = 0; bars.forEach((b, i) => { const me = costs[i] > c; b.classList.toggle("me", me); if (me) n++; }); num.textContent = euro(c); range.value = String(c / 100);
      const say = W.pays.replace("{n}", bars.length - n), sign = W.signs.replace("{n}", n); head.replaceChildren(say, document.createElement("br"), sign); range.setAttribute("aria-valuetext", euro(c) + ". " + say + " " + sign); };
    const to = (y) => { const r = box.getBoundingClientRect(); set(back(clamp((r.bottom - y) / r.height * 100, 0, 100)) / 100); }; let from = null;
    range.addEventListener("input", () => set(Number(range.value))); new ResizeObserver(() => { high = box.clientHeight; set(Number(range.value)); }).observe(box);
    grip.addEventListener("pointerdown", (e) => { if (e.button) return; e.preventDefault(); e.stopPropagation(); range.focus({ preventScroll: true }); grip.setPointerCapture(e.pointerId); from = { y: e.clientY, p: part(was) }; });
    grip.addEventListener("pointermove", (e) => { if (from) set(back(from.p + (from.y - e.clientY) / high * 100) / 100); }); for (const n of ["pointerup", "pointercancel"]) grip.addEventListener(n, () => { from = null; });
    let down = null; box.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; if (e.pointerType === "mouse" && !e.button) { box.setPointerCapture(e.pointerId); to(e.clientY); } }); box.addEventListener("pointermove", (e) => { if (down && e.pointerType === "mouse") to(e.clientY); });
    box.addEventListener("pointerup", (e) => { if (down && e.pointerType !== "mouse" && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 8) to(e.clientY); down = null; }); box.addEventListener("pointercancel", () => { down = null; }); set(Number(range.value)); }`;

/** One cent more: two sheets against the light, and whether the signature still fits. */
const CENT_JS = String.raw`  { const light = $("p-light"), path = $("p-mine"), am = $("p-over"), add = $("p-add"), say = $("p-fits"), key = $("p-key"); let off = false, seen = false, turn = 0;
    const mySign = () => { path.setAttribute("d", "M" + (mine || autograph(100, 38)).map((q) => q[0].toFixed(1) + " " + q[1].toFixed(1)).join("L")); }; html.addEventListener("purser-signed", mySign);
    const show = async () => { const mark = ++turn, cents = W.big + (off ? 1 : 0); let ok = cents === W.big, real = false; try { ok = await fits(cents); real = true; } catch { /* no WebCrypto here: the two amounts are compared, and no key is claimed */ } if (mark !== turn) return;
      light.dataset.fits = ok ? "1" : "0"; say.textContent = ok ? W.same : W.off; say.classList.toggle("no", !ok); key.hidden = !real; };
    const amount = () => { const t = eur(W.big + (off ? 1 : 0)), last = document.createElement("i"); last.textContent = t.slice(-1); am.replaceChildren(t.slice(0, -1), last); if (off && !calm.matches && last.animate) last.animate([{ transform: "translateY(-70%)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" }); };
    light.classList.remove("on"); light.dataset.fits = "1"; amount(); say.textContent = W.same; say.classList.remove("no"); add.hidden = false; add.addEventListener("click", () => { off = !off; add.textContent = off ? W.back : W.more; amount(); light.classList.add("on"); show(); });
    new IntersectionObserver((e, o) => { if (!e[0].isIntersecting || seen) return; seen = true; o.disconnect(); mySign(); light.classList.add("on"); show(); }, { threshold: .45 }).observe(light); }`;

/** The desk: where things lie, the pause, the hand, and the light drawing. */
const DESK_JS = String.raw`  const stage = $("p-stage"), hero = root.closest(".hero"), btn = $("p-sign"), real = $("p-real"), cv = $("p-desk"), halt = $("d-pause"), flat = $("p-flat"), sheet = $("p-big"), penEl = $("p-pen"), CAM = D.cam, INK = D.ink, BIGW = D.bigW, BIGH = D.bigH;
  const M = new Float32Array(MATRIX), g = { w: 0, h: 0, cx: 0, cy: 0, ox: 0, oy: 0, R: 1 }, BW = 300, BH = 140, strip = { x: BIGW * .86, y0: -BIGH * .5 + .06, y1: -BIGH * .5 + BIGH * INK * .92 }; let stopped = calm.matches, draw = null; const small = matchMedia("(max-width: 820px)");
  const place = () => { const a = hero.getBoundingClientRect(), b = stage.getBoundingClientRect(); g.w = cv.clientWidth; g.h = cv.clientHeight; const css = getComputedStyle(stage); g.R = parseFloat(css.getPropertyValue("--R")); g.ox = b.left - a.left; g.oy = b.top - a.top - cv.offsetTop; g.cx = g.ox + b.width / 2; g.cy = g.oy + b.height / 2 - parseFloat(css.getPropertyValue("--up")); button(); };
  /** A point of the desk on the screen, in the canvas's pixels; and the desk under a point of the screen. */
  const see = (x, y, z = 0) => { const k = CAM / (CAM - M[2] * x - M[5] * y - M[8] * z) * g.R; return [g.cx + (M[0] * x + M[3] * y + M[6] * z) * k, g.cy - (M[1] * x + M[4] * y + M[7] * z) * k]; };
  const desk = (px, py) => { const sx = (px - g.cx) / g.R, sy = -(py - g.cy) / g.R, T = (x, y, z, i) => M[i * 3] * x + M[i * 3 + 1] * y + M[i * 3 + 2] * z, t = -T(0, 0, CAM, 2) / T(sx, sy, -CAM, 2); return [T(0, 0, CAM, 0) + t * T(sx, sy, -CAM, 0), T(0, 0, CAM, 1) + t * T(sx, sy, -CAM, 1)]; };
  /** From the button's pixels to the desk. The button lies on the sheet's signing strip, in the same perspective: what one touches is what one sees. */
  const onDesk = (x, y) => [(x / BW - .5) * strip.x, mix(strip.y1, strip.y0, y / BH)];
  const button = () => { const [a, b, c, d] = [[-1, strip.y1], [1, strip.y1], [1, strip.y0], [-1, strip.y0]].map(([s, y]) => { const p = see(s * strip.x / 2, y); return [p[0] - g.ox, p[1] - g.oy]; });
    const dx1 = b[0] - c[0], dx2 = d[0] - c[0], dx3 = a[0] - b[0] + c[0] - d[0], dy1 = b[1] - c[1], dy2 = d[1] - c[1], dy3 = a[1] - b[1] + c[1] - d[1], E = dx1 * dy2 - dx2 * dy1, G = (dx3 * dy2 - dx2 * dy3) / E, H = (dx1 * dy3 - dx3 * dy1) / E;
    btn.style.transform = "matrix3d(" + [(b[0] - a[0] + G * b[0]) / BW, (b[1] - a[1] + G * b[1]) / BW, 0, G / BW, (d[0] - a[0] + H * d[0]) / BH, (d[1] - a[1] + H * d[1]) / BH, 0, H / BH, 0, 0, 1, 0, a[0], a[1], 0, 1].join(",") + ")"; };
  /** Where the pen waits while a signed bill goes: beside the words, and on a phone whole inside the screen. */
  const aside = () => (small.matches ? [.34, .28] : [.4, -.1]);
  const REST = () => onDesk(BW * .46, BH * .5), state = sheet.querySelector("em"), line = $("p-line"), HANDBOX = [BW * .12, BH * .12, BW * .62, BH * .60];

  /** The light drawing: the page's own sheets. Only transform and opacity move, so the browser moves them beside the page's script. */
  const light = () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS("http://www.w3.org/2000/svg", "path"), slips = [...flat.querySelectorAll(".p-slip")]; let d = "", timer = 0, next = slips.length, seen = true, off = false; svg.setAttribute("viewBox", "0 0 " + BW + " " + BH); svg.setAttribute("aria-hidden", "true"); svg.classList.add("p-dry"); svg.append(p); btn.append(svg);
    const depth = () => slips.forEach((s, i) => { s.style.setProperty("--z", String(slips.length - i)); });
    const pen = (at, down) => { if (!at) { penEl.style.transform = ""; return; } const a = see(at[0], at[1]), r = REST(), b = see(r[0], r[1]); penEl.style.transform = "translate(" + (a[0] - b[0]).toFixed(1) + "px," + (a[1] - b[1] + (down ? g.R * .055 : 0)).toFixed(1) + "px)"; };
    const fly = (el, ms, far) => { const R = g.R, now = getComputedStyle(el).transform, base = now === "none" ? "" : now; return el.animate([{ transform: base, easing: "cubic-bezier(.3,0,.6,1)" }, { transform: "translate3d(" + .05 * R + "px," + -.08 * R + "px," + .14 * R + "px) " + base + " rotateX(10deg)", offset: .3, easing: "cubic-bezier(.5,0,.9,.6)" }, { opacity: 1, offset: .86 }, { transform: "translate3d(" + far * R + "px," + -4.2 * R + "px," + 1.7 * R + "px) " + base + " rotateZ(-20deg)", opacity: 0 }], { duration: ms, fill: "forwards" }); };
    const top = () => { timer = 0; if (off || stopped || !seen || document.hidden) return; const s = slips.shift(); s.classList.add("paid"); depth(); const a = fly(s, 1500, .4); a.onfinish = () => { a.cancel(); if (off) return; s.classList.remove("paid"); const b = W.bills[ORDER[next++ % ORDER.length]]; s.querySelector("b").textContent = b[0]; s.querySelector("span").textContent = eur(b[1]); slips.push(s); depth(); }; go(); };
    const go = () => { if (!off && !timer) timer = setTimeout(top, 2300); }; depth(); const io = new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; if (seen) go(); }); io.observe(flat); document.addEventListener("visibilitychange", go); go();
    return { name: "light", go, move: (at) => pen(at, false), leave: () => pen(null),
      point: (x, y, first) => { d += (first ? "M" : "L") + x.toFixed(1) + " " + y.toFixed(1); p.setAttribute("d", d); pen(onDesk(x, y), true); }, up: () => pen(REST(), false), clear: () => { d = ""; p.setAttribute("d", ""); },
      signed: () => { const end = () => { d = ""; p.setAttribute("d", ""); state.textContent = W.waits; line.textContent = W.sign; line.classList.remove("done"); pen(null); setTimeout(() => penEl.classList.remove("away"), 600); hands.again(); }; state.textContent = W.paid; line.textContent = W.signed; line.classList.add("done"); penEl.classList.add("away"); pen(aside(), false); if (stopped) return; // with less motion the signed sheet stays
        const go2 = () => { svg.style.opacity = "0"; const ink = svg.cloneNode(true); ink.style.opacity = "1"; ink.classList.add("on"); sheet.append(ink); const a = fly(sheet, 1700, .3); a.onfinish = () => { ink.remove(); svg.style.opacity = ""; end(); a.cancel(); sheet.animate([{ transform: "translate3d(0," + 3.4 * g.R + "px," + .4 * g.R + "px) rotateZ(-14deg)" }, { transform: "none" }], { duration: 1300, easing: "cubic-bezier(.2,.8,.2,1)" }); }; }; setTimeout(go2, 1150); },
      end: () => { off = true; line.textContent = W.sign; line.classList.remove("done"); clearTimeout(timer); io.disconnect(); svg.remove(); penEl.classList.remove("away"); penEl.style.transform = ""; } };
  };`;

/** The full drawing, in WebGL2. */
const GL_JS = String.raw`  const threadY = THREADY, INKS = ["INK0", "INK1", "INK2", "INK3"];
  const full = (gl, lighten) => {
    const SLIPS = [2, 1, 4, 8, 7, 3, 5, 6, 0], CELL = [640, 418];
    const sheetOf = (w, h, f) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.fillStyle = "#0b1c2c"; f(x); return c; };
    const type = (x, size, weight, tight) => { x.font = weight + " " + size + "px \"Mona Sans\""; x.fontStretch = tight ? "semi-expanded" : "normal"; x.letterSpacing = tight ? -size * .045 + "px" : "0px"; };
    const texture = (src, unit, mip) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, w, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); if (mip) { gl.generateMipmap(gl.TEXTURE_2D); const e = gl.getExtension("EXT_texture_filter_anisotropic"); if (e) gl.texParameteri(gl.TEXTURE_2D, e.TEXTURE_MAX_ANISOTROPY_EXT, 8); } return t; };
    const slips = () => sheetOf(CELL[0] * 3, CELL[1] * 3, (x) => SLIPS.forEach((b, i) => { x.save(); x.translate(i % 3 * CELL[0], Math.floor(i / 3) * CELL[1]); type(x, 52, 640); x.fillText(W.bills[b][0], 48, 92); type(x, 44, 640); x.fillStyle = "#007f78"; x.fillText(W.alone, 48, 154); x.fillStyle = "#0b1c2c"; type(x, 104, 720, true); x.fillText(eur(W.bills[b][1]), 44, 360); x.restore(); }));
    const bigBill = (words, foot) => sheetOf(1156, 1530, (x) => { const m = 92, wave = x.createLinearGradient(0, 0, 1156, 0); INKS.forEach((c, i) => wave.addColorStop(i / 3, c)); x.strokeStyle = wave; x.lineWidth = 1.7; for (let i = 0; i < 20; i++) { x.beginPath(); for (let j = 0; j <= 160; j++) x.lineTo(j / 160 * 1156, 290 + .9 * threadY(j / 160, i, 20)); x.stroke(); } type(x, 80, 640); x.fillText(W.bills[W.bills.length - 1][0], m, 164); type(x, 208, 720, true); x.fillText(eur(W.big), m - 10, 560); type(x, 60, 640); x.fillStyle = "#007f78"; x.fillText(words, m, 660); x.fillStyle = "#0b1c2c"; x.fillRect(m, 1330, 1156 - 2 * m, 4); type(x, 52, 640); x.fillStyle = "#007f78"; x.textAlign = "right"; x.fillText(foot, 1156 - m, 1402); });
    const stamp = (text) => { const c = document.createElement("canvas"); c.width = 512; c.height = 160; const x = c.getContext("2d"); type(x, 104, 720, true); x.fillStyle = "#007f78"; x.textAlign = "right"; x.fillText(text, 500, 112); return c; };
    const A = program(gl, SH.sheet), B = program(gl, SH.floor), pen = PenKit.Pen.make(gl, program, PenKit.sh, PenKit.quill), empty = gl.createVertexArray(), vao = gl.createVertexArray(); let count = 0;
    { const N = 28, v = [], ix = []; for (let y = 0; y <= N; y++) for (let x = 0; x <= N; x++) v.push(x / N, y / N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const a = y * (N + 1) + x; ix.push(a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2); } count = ix.length;
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW); }
    const IW = 1024, IH = Math.round(IW * BIGH * INK / BIGW), inkCv = document.createElement("canvas"); inkCv.width = IW; inkCv.height = IH; const ink = inkCv.getContext("2d"); let wet = false; const toInk = ([x, y]) => [(x / BIGW + .5) * IW, (1 - (y + BIGH / 2) / (BIGH * INK)) * IH];

    /** The tick beside "Signed", in the pen's own ink, as far as k. */
    const tick = (k) => { ink.font = "640 52px \"Mona Sans\""; const at = 1064 - ink.measureText(W.signed).width - 84, p = [[at, 1386], [at + 20, 1408], [at + 60, 1360]].map(([x, y]) => [x / 1156 * IW, (y / 1530 - 1 + INK) / INK * IH]); ink.lineCap = ink.lineJoin = "round"; ink.strokeStyle = "#000"; ink.lineWidth = 8; ink.beginPath(); ink.moveTo(...p[0]); const a = Math.min(1, k / .35), b = Math.max(0, (k - .35) / .65); ink.lineTo(mix(p[0][0], p[1][0], a), mix(p[0][1], p[1][1], a)); if (b) ink.lineTo(mix(p[1][0], p[2][0], b), mix(p[1][1], p[2][1], b)); ink.stroke(); wet = true; };
    const pile = [], tip = { x: 0, y: 0, h: .2, tx: 0, ty: 0, down: 0, over: 0, vx: 0 }, FLY = 1.55, EVERY = 2.3, big = { t: 0, state: "wait", mark: 0 }, judge = frameJudge(Math.min(devicePixelRatio || 1, 2));
    let serial = 0, clock = -.6, last = null, dpr = judge.ratio(), live = false, tex = null, off = false, id = 0, before = 0, seen = true, gaps = [], sum = 0, late = 0;
    const rnd = (n) => { const v = Math.sin(n * 127.1 + 3.7) * 43758.5453; return v - Math.floor(v); }, add = () => { const n = serial++; pile.unshift({ cell: n % 9, dx: (rnd(n) - .5) * .07, dy: (rnd(n + .5) - .5) * .06, r: 9 * deg + (rnd(n + .2) - .5) * .13, z: 0, fly: -1, born: 0 }); };
    for (let i = 0; i < 6; i++) add(); pile.forEach((p) => { p.born = 1; }); { const r = REST(); tip.x = tip.tx = r[0]; tip.y = tip.ty = r[1]; }
    const cA = new Float32Array(32), cB = new Float32Array(32), casters = (Q, list, own) => { let n = 0; for (const c of list) { if (own && (c === own || c.z <= own.z + .02) || n > 7) continue; cA[n * 4] = c.x; cA[n * 4 + 1] = c.y; cA[n * 4 + 2] = Math.cos(c.r); cA[n * 4 + 3] = Math.sin(c.r); cB[n * 4] = c.w / 2 * c.sx; cB[n * 4 + 1] = c.h / 2 * c.sy; cB[n * 4 + 2] = c.z; cB[n * 4 + 3] = c.k; n++; } gl.uniform1i(Q.u("nc"), n); gl.uniform4fv(Q.u("cA"), cA); gl.uniform4fv(Q.u("cB"), cB); };
    const pose = (o) => ({ sx: 1, sy: 1, k: 1, pitch: 0, roll: 0, bend: 0, dir: 0, mark: 0, inked: 0, tex: 0, cell: [0, 0, 1, 1], ...o });
    /** A bill that leaves: its far corner lifts, the sheet follows, and it goes over the top of the page. */
    const leave = (o, t, far) => { const lift = ss(0, .34, t), go = ss(.16, 1, t) ** 1.5; o.bend = 1.5 * Math.sin(Math.PI * clamp(t * 1.35, 0, 1)) * (1 - .35 * go); o.dir = 58 * deg; o.z += .10 * lift + 1.7 * go; o.x += .16 * go + far * go; o.y += .06 * lift + 3.9 * go; o.pitch = .16 * lift - .5 * go; o.roll = -.10 * lift - .25 * go; o.r -= .34 * go; o.sx = 1 - .08 * lift; o.sy = 1 - .06 * lift; o.k = 1 - .55 * ss(.35, 1, t); };
    const penAt = { on: stopped ? 1 : 0, shrt: P.shrt, size: P.size, lean: 0, turn: 0, roll: P.roll, x: 0, y: 0, h: 0, press: 0, mark: 1 }, vw = { W: 0, H: 0, R: 0, cx: 0, cy: 0, cam: CAM, dark: 0, hub: -1, M, light: [-2.7, 3.4, 3.7] };

    const frame = (dt) => {
      if (!tex || !A.ready() || !B.ready() || !pen.ready()) return true;
      const cw = Math.round(g.w * dpr), ch = Math.round(g.h * dpr); if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
      const quiet = stopped, N = dark() ? 1 : 0;
      if (!quiet) clock += dt; if (clock > EVERY && big.state !== "go") { clock = 0; const p = pile.findLast((q) => q.fly < 0); if (p) { p.fly = 0; add(); } }
      for (const p of pile) { if (p.fly >= 0) p.fly += dt / FLY; p.born = Math.min(1, p.born + dt * 1.4); } while (pile.length && pile[pile.length - 1].fly > 1) pile.pop();
      // the big one: signed, it goes the same way; a new one comes from below
      if (big.state !== "wait") big.t += dt; if (big.state === "signed") tick(quiet ? 1 : ss(.2, .65, big.t)); if (big.state === "signed" && big.t > 1.15) { big.state = quiet ? "stay" : "go"; big.t = 0; } if (big.state === "stay" && !quiet) { big.state = "go"; big.t = 0; } if (big.state === "go" && big.t > 1.7) { big.state = "come"; big.t = 0; big.mark = 0; ink.clearRect(0, 0, IW, IH); wet = true; } if (big.state === "come" && big.t > 2.1) { big.state = "wait"; hands.again(); }
      big.mark = big.state === "come" ? 0 : near(big.mark, big.state === "wait" ? 0 : 1, 18, dt);
      const list = []; pile.forEach((p, i) => { p.z = near(p.z || .014 * (i + 1), .014 * (i + 1), 10, dt); const o = pose({ x: (small.matches ? -.58 : -1.13) + p.dx, y: (small.matches ? -1.06 : -.66) + p.dy, z: p.z, r: p.r, w: D.slipW, h: D.slipH, cell: [p.cell % 3 / 3, Math.floor(p.cell / 3) / 3, 1 / 3, 1 / 3], tex: 1, k: ss(0, 1, p.born) }); if (p.fly >= 0) { leave(o, p.fly, .35); o.mark = ss(0, .13, p.fly); } list.push(o); });
      const b = pose({ x: 0, y: 0, z: .012, r: 0, w: BIGW, h: BIGH, bend: .05, dir: 40 * deg, inked: 1, mark: big.mark, tex: 2 }); if (big.state === "go") leave(b, clamp(big.t / 1.65, 0, 1), .2); if (big.state === "come") { const k = (1 - clamp((big.t - .5) / 1.35, 0, 1)) ** 3; b.y -= 3.6 * k; b.x -= .5 * k; b.z += .5 * k; b.r = .3 * k; b.bend = .05 + .5 * k; } list.push(b);
      // the pen follows the pointer; the ink follows the pen
      const free = big.state === "wait"; if (!tip.over && !tip.down) { const r = REST(); tip.tx = r[0]; tip.ty = r[1]; } const rate = tip.down ? 60 : 14, ox = tip.x; tip.x = near(tip.x, free ? tip.tx : aside()[0], free ? rate : 5, dt); tip.y = near(tip.y, free ? tip.ty : aside()[1], free ? rate : 5, dt); tip.h = near(tip.h, tip.down ? 0 : free ? P.h - .012 : .34, tip.down ? 40 : 9, dt); tip.vx = near(tip.vx, clamp((tip.x - ox) / Math.max(dt, .004), -3, 3), 8, dt);
      gl.viewport(0, 0, cw, ch); gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const view = (Q) => { gl.useProgram(Q.p); gl.uniformMatrix3fv(Q.u("M"), false, M); gl.uniform4f(Q.u("V"), g.cx * dpr, ch - g.cy * dpr, g.R * dpr, CAM); gl.uniform2f(Q.u("res"), cw, ch); gl.uniform1f(Q.u("dark"), N); };
      gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); view(B); casters(B, list); gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); view(A); gl.bindVertexArray(vao); if (wet) { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tex.ink); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, inkCv); wet = false; }
      gl.uniform1i(A.u("ink"), 2); gl.uniform4f(A.u("at"), .50, .06, .46, .22); list.sort((p, q) => p.z - q.z);
      for (const o of list) { gl.uniform3f(A.u("T"), o.x, o.y, o.z); gl.uniform3f(A.u("rot"), o.r, o.pitch, o.roll); gl.uniform2f(A.u("size"), o.w, o.h); gl.uniform2f(A.u("bend"), o.bend, o.dir); gl.uniform4fv(A.u("cell"), o.cell); gl.uniform1i(A.u("tex"), o.tex === 1 ? 0 : 1); gl.uniform1i(A.u("mark"), o.tex === 1 ? 3 : 4); gl.uniform1f(A.u("inked"), o.inked); gl.uniform1f(A.u("marked"), o.mark); casters(A, list, o); gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0); }
      gl.disable(gl.DEPTH_TEST); penAt.x = tip.x; penAt.y = tip.y; penAt.h = tip.h + .012; penAt.turn = (P.turn + tip.vx * 4) * deg; penAt.lean = (P.lean - tip.vx * 3) * deg; penAt.press = tip.down ? .5 : 0; penAt.on = near(penAt.on, 1, 6, dt); vw.W = cw; vw.H = ch; vw.R = g.R * dpr; vw.cx = g.cx * dpr; vw.cy = ch - g.cy * dpr; vw.dark = N; pen.draw(vw, penAt);
      if (!live) { live = true; root.dataset.live = "full"; }
      return !quiet || tip.down || Math.abs(tip.x - tip.tx) + Math.abs(tip.y - tip.ty) > .002 || big.state === "signed" || penAt.on < .99 || big.mark > .02 && big.mark < .98;
    };
    /** Frames that stay late after the judge took its sharpness away: the light drawing takes over, never in the middle of a signature. */
    const pace = (ms) => { gaps.push(ms); sum += ms; if (sum < PACE.look) return; const mid = gaps.sort((a, b) => a - b)[gaps.length >> 1], most = Math.max(PACE.late, Math.min(judge.screen() || 0, PACE.beat) * 1.35); late = mid > most ? late + 1 : 0; gaps = []; sum = 0; };
    const step = (at) => { id = 0; if (off) return; const ms = before ? at - before : 16; before = at; if (live && ms < 1000) { const word = judge.see(ms); if (word === "ratio") dpr = judge.ratio(); if (word === "stop") late = PACE.looks; pace(ms); if (late >= PACE.looks && big.state === "wait" && !hands.busy()) { lighten(); return; } } let more; try { more = frame(Math.min(ms, 50) / 1000); } catch { lighten(); return; } if (more && seen && !document.hidden) id = requestAnimationFrame(step); else before = 0; };
    const go = () => { if (!id && !off && seen && !document.hidden) id = requestAnimationFrame(step); }, io = new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; if (seen) go(); }); io.observe(cv); document.addEventListener("visibilitychange", go); themed(go); cv.addEventListener("webglcontextlost", () => { if (!off) lighten(); });
    judge.probe(); Promise.all(["720 40px \"Mona Sans\"", "450 40px \"Mona Sans\""].map((f) => document.fonts.load(f))).then(() => requestAnimationFrame(() => { if (off) return; tex = { slips: texture(slips(), 0, true), big: texture(bigBill(W.waits, W.sign), 1, true), ink: texture(inkCv, 2, false), paid: texture(stamp(W.paid), 3, true), signed: texture(bigBill(W.paid, W.signed), 4, true) }; go(); }), lighten);
    return { name: "full", go, move: (p) => { tip.over = 1; if (!tip.down) { tip.tx = p[0]; tip.ty = p[1]; } go(); }, leave: () => { tip.over = 0; go(); },
      point: (x, y, first) => { const p = onDesk(x, y), q = toInk(p); tip.down = 1; tip.tx = p[0]; tip.ty = p[1]; if (first) { tip.x = p[0]; tip.y = p[1]; tip.h = 0; last = null; ink.lineCap = ink.lineJoin = "round"; ink.strokeStyle = "#000"; }
        if (last) { const d = Math.hypot(q[0] - last[0], q[1] - last[1]); q.w = mix(last.w || 7, clamp(11.5 - d * .16, 5, 11), .35); ink.lineWidth = q.w; ink.beginPath(); ink.moveTo(last[0], last[1]); ink.lineTo(q[0], q[1]); ink.stroke(); } last = q; wet = true; go(); },
      up: () => { tip.down = 0; }, clear: () => { ink.clearRect(0, 0, IW, IH); wet = true; go(); }, signed: () => { tip.down = 0; big.state = "signed"; big.t = 0; go(); },
      end: () => { off = true; cancelAnimationFrame(id); io.disconnect(); delete root.dataset.live; const x = gl.getExtension("WEBGL_lose_context"); if (x) x.loseContext(); } };
  };`;

const START_JS = String.raw`  const ORDER = [1, 4, 8, 7, 3, 5, 6, 0, 2];
  const lighten = () => { if (draw && draw.name === "light") return; const was = draw; draw = null; if (was) was.end(); draw = light(); root.dataset.live = "light"; };
  btn.hidden = false; place(); const slow = navigator.connection && navigator.connection.saveData, gl = slow ? null : cv.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true, depth: true, failIfMajorPerformanceCaveat: true });
  const hands = signs(btn, { point: (x, y, f) => draw.point(x, y, f), up: () => draw.up(), clear: () => draw.clear(), done: (all) => { keep(all); if (small.matches) { const go = $("d-go"); if (go) { go.textContent = W.real; go.classList.add("primary"); } } else real.hidden = false; html.dispatchEvent(new Event("purser-signed")); draw.signed(); } }, HANDBOX);
  if (gl) { try { draw = full(gl, lighten); } catch { lighten(); } } else lighten();
  new ResizeObserver(() => { place(); if (draw) draw.go(); }).observe(hero);
  hero.addEventListener("pointermove", (e) => { if (e.pointerType === "touch" || hands.busy()) return; const r = cv.getBoundingClientRect(), p = desk(e.clientX - r.left, e.clientY - r.top); if (Math.abs(p[0]) < 1.1 && Math.abs(p[1]) < 1.15) draw.move(p); else draw.leave(); }); hero.addEventListener("pointerleave", () => { if (!hands.busy()) draw.leave(); });
  // What moves by itself can be stopped; the names under the buttons stop with it (src/redesign/integrations.ts).
  const face = () => { halt.setAttribute("aria-label", stopped ? W.play : W.pause); halt.toggleAttribute("data-stopped", stopped); }; halt.hidden = false; face();
  halt.addEventListener("click", () => { stopped = !stopped; face(); html.toggleAttribute("data-still", stopped); draw.go(); });`;

export const PAPER_JS = `"use strict";
(() => {
  const root = document.getElementById("demo"), words = root && root.dataset.paper; if (!words || typeof IntersectionObserver !== "function" || typeof ResizeObserver !== "function") return;
  const W = JSON.parse(words), D = ${JSON.stringify(DESK)}, P = ${JSON.stringify(PEN_REST)}, PACE = ${JSON.stringify(PACE)}, MATRIX = ${JSON.stringify(deskMatrix().map((v) => Number(v.toFixed(7))))}, SH = ${JSON.stringify(PAPER_SHADERS)}, HANDPATH = ${JSON.stringify(PAPER_HAND)};
${FRAME_JUDGE_JS}
${PEN_KIT_JS}
${PROGRAM_JS}
${KIT_JS}
${MONTH_JS}
${CENT_JS}
${DESK_JS}
${GL_JS.replace("THREADY", THREAD_JS).replace(/INK([0-3])/g, (_, i: string) => THREAD_INKS.light[Number(i) as 0]!)}
${START_JS}
})();
`;
export const PAPER_BODY = Buffer.from(PAPER_JS);
export const PAPER_SRI = `sha256-${createHash("sha256").update(PAPER_BODY).digest("base64")}`;
export const paperTag = (): string => `<script src="/assets/${versioned(PAPER_FILE)}" integrity="${PAPER_SRI}" crossorigin="anonymous" defer></script>`;
/** The pen as a picture, one for each theme: where its nib is, and how large it stands, in the stage's unit. Written by scripts/paper-pen-stills.ts. */
export const PEN_STILL = { w: 0.725, h: 0.705, x: 0.0034, y: 0.6607, light: "paper-pen-light.webp", dark: "paper-pen-dark.webp" } as const;
