/**
 * Home's motion (21 Dec 2026, the owner: "let that bill design move"): the hero's seal engraves itself when the visitor
 * signs and breaks when one cent changes, the payment note is paper that unrolls and bends, and a seal unwinds into the
 * globe. Three WebGL2 drawings, no library, one cached file (/assets/purser-motion.js) that the page loads by its hash:
 * the policy names the hash and no address, so nothing else can be loaded in its place.
 *
 * It decides nothing. It draws the states src/ui/seal.ts hands it (PurserSeal.at(el).live), from that module's own
 * families, inks and plates: there is no second formula for the hash here (test/motion-seal.test.ts). Where it cannot
 * run (no WebGL2, a lost context, a slow machine, reduced motion, data saver) the flat drawing is back, and on paper it stands in.
 *
 * What it costs: at most two drawings are alive at once, each made when its section comes near and dropped for a nearer
 * one; frames stop off screen, in a hidden tab and when nothing changes.
 */
import { createHash } from "node:crypto";
import { versioned } from "./assetVersions.js";
import { FRAME_JUDGE_JS } from "./frameJudge.js";

export const MOTION_FILE = "purser-motion.js";

/** Every line of the seal, placed on the graphics card: a line's two sets of terms, and where it stands in the rings. */
const SEAL_VS = `#version 300 es
precision highp float;
layout(location=0) in vec4 a; layout(location=1) in vec4 b; layout(location=2) in vec4 d; layout(location=3) in vec4 e; // the signed terms' family (a, b), the asked terms' (d, e)
layout(location=4) in vec4 g; // the line's own phase, its family's ink, its blank ring 0..1, its rank 0..1
uniform vec2 c, res, tilt, blankAt; uniform float R, wd, cut, mixr, ball, lat, turn, unw, relief, seg;
out float sd, w, ang, hot, zz, lx, md; flat out float ink;
const float TAU = 6.2831853;
/*wave*/
float wave(vec4 A, vec4 B, float t, float f) {
  return A.y * (1. + 2. * B.x * sin(A.w * t + B.z)) * sin(A.z * t + f) * cos(B.y * f / 2. + floor(A.w * .5) * t + B.z) + .018 * sin(3. * A.z * t + f * 2.);
}
/*end*/
vec3 ros(vec4 A, vec4 B, float t, float on, float ring) {
  float r = mix(ring, A.x + wave(A, B, t, g.x), on);
  return vec3(r * cos(t), -r * sin(t), relief * on * A.y * (1. + 2. * B.x * sin(A.w * t + B.z)) * cos(A.z * t + g.x));
}
// How far this point of the line is engraved; just behind the pen the line still trembles.
float engraved(float t) {
  float u = t / TAU + .25, x = cut * 1.45 - .45 * g.w - u * .999;
  hot = smoothstep(-.012, .0, x) * (1. - smoothstep(.0, .05, x)) * step(cut, 1.02);
  float on = smoothstep(0., .05, x), q = max(x, 0.); on += .55 * exp(-9. * q) * sin(34. * q) * step(0., x);
  on *= mix(smoothstep(0., .05, u), 1., smoothstep(.92, 1., cut)); return on * (1. - unw);
}
vec3 at(float t) {
  float on = engraved(t), ring = mix(blankAt.x, blankAt.y, g.z); vec3 p = ros(a, b, t, on, ring); md = 0.;
  if (mixr > 0.) { float m = clamp(mixr * 1.5 - (t / TAU + .25), 0., 1.); m = m * m * (3. - 2. * m); p = mix(p, ros(d, e, t, on, ring), m); md = m; }
  w = on;
  // The globe: a ring becomes a line of latitude. The pole looks at you first, then turns up.
  float k = smoothstep(.12, .8, ball), ph = mix(ring * 1.35, .10 + 2.5 * g.w, smoothstep(0., .7, ball));
  p = mix(p, vec3(sin(ph) * cos(t + turn), sin(ph) * sin(t + turn), cos(ph)), k);
  float T = ball <= 0. ? 0. : -smoothstep(.2, 1., ball) * (1.5707963 - lat);
  return vec3(p.x, p.y * cos(T) - p.z * sin(T), p.y * sin(T) + p.z * cos(T));
}
vec2 seen2(vec3 p) {
  vec3 q = vec3(p.x * cos(tilt.x) + p.z * sin(tilt.x), p.y, -p.x * sin(tilt.x) + p.z * cos(tilt.x));
  q = vec3(q.x, q.y * cos(tilt.y) - q.z * sin(tilt.y), q.y * sin(tilt.y) + q.z * cos(tilt.y)); return q.xy * (1. + q.z * .10);
}
void main() {
  float t = (float(gl_VertexID >> 1) / seg - .25) * TAU; sd = float(gl_VertexID & 1) * 2. - 1.;
  vec2 next = seen2(at(t + .0015)); vec3 p = at(t); vec2 o = seen2(p), n = normalize(next - o + 1e-9);
  zz = p.z; lx = p.x; ang = t; ink = g.y;
  gl_Position = vec4((c + o * R + vec2(-n.y, n.x) * sd * (wd * .5 + 1.)) / res * 2. - 1., 0, 1);
}`;
const SEAL_FS = `#version 300 es
precision highp float;
in float sd, w, ang, hot, zz, lx, md; flat in float ink; uniform vec3 A[3], B[3], X[3], blank, tip; uniform float wd, shift, side, ball, seen, blankA, unw; out vec4 o;
vec3 pal(vec3 k[3], float a) { a = fract(a) * 3.; int i = int(a); return mix(k[i], k[(i + 1) % 3], fract(a)); }
void main() {
  if (side * lx < 0.) discard;
  float al = 1. - smoothstep(wd * .5 - .6, wd * .5 + .6, abs(sd) * (wd * .5 + 1.)), u = ang / 6.2831853;
  vec3 k = ink < .5 ? pal(A, u + shift) : pal(B, u + .35 - shift * .7); k = mix(k, pal(X, u + shift + ink * .3), md);
  // No ink before the pen was there; only a seal that is unwinding into the globe keeps the ink it has.
  float on = max(clamp(w, 0., 1.), unw > 0. ? 1. : 0.); k = mix(blank, k, on);
  float a = al * mix(blankA, .85, on) * mix(1., smoothstep(-.12, .10, zz), smoothstep(.3, .8, ball));
  k = mix(k, tip, hot); a = mix(a, al * .92, hot); o = vec4(k * a, a) * seen;
}`;
/** The note as paper. Its plates come from PurserSeal.kit: red the waves and the quill, green and blue the two keys' lines. */
const NOTE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 q; uniform vec2 c, res; uniform vec4 box; uniform float W, time, amp, roll; uniform mat3 rot; out vec2 uv; out vec3 nn;
vec3 at(vec2 u) {
  float x = u.x - .5, y = (.5 - u.y) * box.y / box.x, z = 0.;
  z += amp * (.050 * sin(6. * x - 1.5 * time + 1.2 * y) + .020 * sin(13. * x + 5. * y - 2.3 * time) + .030 * sin(5. * y + 2. * x + 1.1 * time)); y += amp * .010 * sin(7. * x - 1.5 * time);
  float xr = .5 - roll * 1.02, s = xr - x; // what is still on the roll
  if (s > 0. && roll < .999) { float r = max(.012, .050 - .010 * s), th = s / r; x = xr - r * sin(th); z = z * exp(-s * 30.) + r * (1. - cos(th)); }
  return rot * vec3(x, y, z);
}
void main() {
  uv = q; float e = .002; vec3 p = at(q), a = at(q + vec2(e, 0.)) - at(q - vec2(e, 0.)), b = at(q + vec2(0., e)) - at(q - vec2(0., e));
  nn = normalize(cross(b, a)); gl_Position = vec4((c + p.xy / (1. - p.z * .55) * W) / res * 2. - 1., -p.z * .5, 1);
}`;
const NOTE_FS = `#version 300 es
precision highp float;
in vec2 uv; in vec3 nn; uniform sampler2D lines, words; uniform vec4 box; uniform vec3 A[3], B[3], P[4], Q[3], paper; uniform float shift, dark, br; out vec4 o;
vec3 p3(vec3 k[3], float a) { a = fract(a) * 3.; int i = int(a); return mix(k[i], k[(i + 1) % 3], fract(a)); }
vec3 p4(float a) { a = fract(a) * 4.; int i = int(a); return mix(P[i], P[(i + 1) % 4], smoothstep(0., 1., fract(a))); }
void main() {
  vec3 n = normalize(nn); bool back = n.z < 0.; if (back) n = -n; vec4 m = texture(lines, uv);
  float ir = n.x * 1.15 + n.y * .8; // the ink turns with the paper
  vec2 g = uv * box.xy - box.zw; float r = length(g) / br, an = atan(g.y, g.x) / 6.2831853, disc = smoothstep(1.075, 1.085, r), ink = 0.; vec3 k = paper;
  if (back) k = mix(k, p4(uv.x * .9 + shift + ir), m.r * disc * mix(.30, .26, dark));
  else {
    k = mix(k, p4(uv.x + shift + ir * .8), m.r * disc * mix(.46, .42, dark) * mix(.12, 1., smoothstep(.30, .62, uv.x)));
    k = mix(k, p3(B, an + .35 - shift * .7 - ir), m.b * .95); k = mix(k, p3(A, an + shift + ir), m.g * .95); k = mix(k, p3(Q, uv.x * 3. + ir * 2. + shift), m.r * (1. - disc));
    vec4 t = texture(words, uv); k = mix(k, t.rgb / max(t.a, .001), t.a); ink = t.a;
    // The thread in the paper: a strip with a new colour at every angle.
    float w = step(abs(uv.x - .552) / .0048, 1.) * step(.34, fract(uv.y * 7. + .17)), gl = pow(.5 + .5 * sin(6.2831853 * (uv.y * 1.6 + ir * 3. - shift * 3.)), 3.);
    k = mix(k, mix(p4(uv.y * .8 + ir * 2.2 + shift * 2.), mix(vec3(.62, .69, .74), vec3(.90, .95, 1.), dark), .25 + .6 * gl), w * .96);
  }
  vec3 L = normalize(vec3(-.42, .60, .68)), H = normalize(L + vec3(0., 0., 1.)); float df = dot(n, L), sp = pow(max(dot(n, H), 0.), 46.);
  k *= mix(mix(.72, .66, dark) + mix(.46, .50, dark) * max(df, 0.), 1., ink * .7); k += sp * mix(vec3(.10), vec3(.13, .17, .22), dark);
  vec2 e = min(uv, 1. - uv) * box.xy; k = mix(k, mix(vec3(.72, .78, .80), vec3(.22, .33, .43), dark), (1. - smoothstep(.6, 1.6, min(e.x, e.y))) * .8);
  o = vec4(k, 1.);
}`;

/** The seal's wave as the graphics card reckons it, so that a test can hold it to PurserSeal.radius. */
export const SEAL_WAVE_GLSL = SEAL_VS.slice(SEAL_VS.indexOf("/*wave*/") + 8, SEAL_VS.indexOf("/*end*/")).trim();

export const MOTION_JS = String.raw`"use strict";
const PurserMotion = (() => {
  const TAU = Math.PI * 2, SHADERS = ${JSON.stringify({ seal: [SEAL_VS, SEAL_FS], note: [NOTE_VS, NOTE_FS] })};
  ${FRAME_JUDGE_JS}
  const clamp = (v) => Math.max(0, Math.min(1, v)), io = (v) => (v < .5 ? 4 * v * v * v : 1 - (-2 * v + 2) ** 3 / 2), out = (v) => 1 - (1 - v) ** 3;
  const spring = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : 1 - Math.exp(-7 * v) * Math.cos(16 * v)), same = (v) => v;
  const flat = (list) => list.flatMap((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255));

  /** One seal's lines, a row of 20 numbers each, in the order the pen takes them; the rings are PurserSeal's own. */
  const rowsOf = (sha, asked, which) => {
    const S = PurserSeal, H = S.rings(S.bytes(sha), which), X = S.rings(S.bytes(asked) || S.bytes(sha), which), order = [], EACH = 4;
    H.forEach((g, k) => { for (let i = 0; i < g.lines; i++) order.push([g.r + g.amp * .9 * (i / g.lines - .5) * 2, k, i]); }); order.sort((u, v) => u[0] - v[0]);
    const N = order.length, rows = new Float32Array(N * 20), put = (g) => [g.r, g.amp, g.n, g.p, g.pa, g.tw, g.ph, 0];
    order.forEach(([, k, i], n) => rows.set([...put(H[k]), ...put(X[k]), i / H[k].lines * TAU, H[k].ink === "a" ? 0 : 1, Math.floor(n / EACH) / (N / EACH - 1), n / (N - 1)], n * 20));
    return { rows, count: N };
  };
  const program = (gl, [vs, fs], wait) => {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); gl.attachShader(p, o); }
    gl.linkProgram(p); const check = () => { if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error("motion: " + gl.getProgramInfoLog(p)); return true; }; if (!wait) check();
    // wait: the graphics card's driver may take its time; ask ready() again rather than hold the page up for it.
    const side = wait && gl.getExtension("KHR_parallel_shader_compile"), at = {}; return { p, ready: () => (!side || gl.getProgramParameter(p, side.COMPLETION_STATUS_KHR) ? check() : false), u: (n) => (n in at ? at[n] : (at[n] = gl.getUniformLocation(p, n))) };
  };
  /** Only where a graphics card draws it: in software every frame would hold the page up, and the flat drawing is as good. */
  const context = (cv, depth) => cv.getContext("webgl2", { antialias: true, premultipliedAlpha: true, depth, alpha: true, failIfMajorPerformanceCaveat: true });
  const fit = (gl, cv) => { const w = cv.clientWidth, h = cv.clientHeight, k = Math.min(ratio, 4096 / Math.max(w, h, 1)), W = Math.round(w * k), H = Math.round(h * k); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; } gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); return [h, k]; };

  /** cut: 0 empty rings, 1 engraved, 2 settled. mix: 0 the signed terms, 1 the asked ones, on the right half. split: how far the halves are apart. unwind, ball: from the seal to a globe. */
  const makeSeal = (cv) => {
    const gl = context(cv, false); if (!gl) return null;
    const { p, u } = program(gl, SHADERS.seal), seg = innerWidth < 700 ? 480 : 900, buf = gl.createBuffer(); let count = 0;
    gl.bindVertexArray(gl.createVertexArray()); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    for (let i = 0; i < 5; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 80, i * 16); gl.vertexAttribDivisor(i, 1); }
    const terms = (sha, asked, which) => { const t = rowsOf(sha, asked, which); count = t.count; gl.bufferData(gl.ARRAY_BUFFER, t.rows, gl.STATIC_DRAW); };
    const draw = ({ x, y, R, cut = 2, mix = 0, split = 0, ball = 0, lat = .7156, turn = 0, unwind = 0, shift = 0, tilt = [0, 0], relief = .55, seen = 1, width = .9 }) => {
      const [h, k] = fit(gl, cv); gl.clear(gl.COLOR_BUFFER_BIT); if (seen <= 0 || !count) return;
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(p);
      const I = PurserSeal.kit.inks(); for (const [n, c] of [["A", I.a], ["B", I.b], ["X", I.badA], ["blank", [I.blank]], ["tip", [I.dark ? "#ffffff" : I.ink]]]) gl.uniform3fv(u(n), flat(c));
      for (const [n, v] of Object.entries({ R: R * k, wd: width * k, cut, unw: unwind, ball, lat, turn, relief, shift, seen, seg, blankA: I.blankA })) gl.uniform1f(u(n), v);
      gl.uniform2f(u("res"), cv.width, cv.height); gl.uniform2f(u("tilt"), tilt[0], tilt[1]); gl.uniform2f(u("blankAt"), ...PurserSeal.kit.blank);
      const go = (side, dx, dy, m) => { gl.uniform1f(u("side"), side); gl.uniform1f(u("mixr"), m); gl.uniform2f(u("c"), (x + dx) * k, (h - y - dy) * k); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (seg + 1) * 2, count); };
      if (split || mix > 0) { go(-1, -split * R * .055, -split * R * .03, 0); go(1, split * R * .055, split * R * .03, mix); } else go(0, 0, 0, 0);
    };
    return { gl, terms, draw };
  };
  /** The note as paper. roll: 0 rolled up, 1 flat. amp: how much it moves in the air. turn: around x, y and z, in radians. */
  const makeNote = (cv) => {
    const gl = context(cv, true); if (!gl) return null;
    const { p, u } = program(gl, SHADERS.note), NX = innerWidth < 700 ? 160 : 240, NY = NX / 4, v = [], ix = [], [BW, BH, CX, CY, BR] = PurserSeal.kit.box;
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) v.push(i / NX, j / NY);
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i, b = a + NX + 1; ix.push(a, b, a + 1, a + 1, b, b + 1); }
    gl.bindVertexArray(gl.createVertexArray()); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW);
    const fine = gl.getExtension("EXT_texture_filter_anisotropic"), tex = [gl.createTexture(), gl.createTexture()]; let ready = false;
    const art = (plates) => [plates.lines, plates.text].forEach((c, i) => {
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex[i]); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, w, gl.CLAMP_TO_EDGE); if (fine) gl.texParameterf(gl.TEXTURE_2D, fine.TEXTURE_MAX_ANISOTROPY_EXT, 8); ready = true;
    });
    const draw = ({ x, y, width, time = 0, roll = 1, amp = 1, turn = [0, 0, 0], shift = 0 }) => {
      const [h, k] = fit(gl, cv); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); if (!ready) return; gl.enable(gl.DEPTH_TEST); gl.useProgram(p);
      const [ca, cb, cc] = turn.map(Math.cos), [sa, sb, sc] = turn.map(Math.sin), I = PurserSeal.kit.inks();
      gl.uniformMatrix3fv(u("rot"), false, [cb * cc, sa * sb * cc + ca * sc, -ca * sb * cc + sa * sc, -cb * sc, -sa * sb * sc + ca * cc, ca * sb * sc + sa * cc, sb, -sa * cb, ca * cb]);
      gl.uniform1i(u("lines"), 0); gl.uniform1i(u("words"), 1); gl.uniform2f(u("c"), x * k, (h - y) * k); gl.uniform2f(u("res"), cv.width, cv.height); gl.uniform4f(u("box"), BW, BH, CX, CY);
      for (const [n, z] of Object.entries({ W: width * k, time, amp, roll, shift, dark: I.dark ? 1 : 0, br: BR })) gl.uniform1f(u(n), z);
      for (const [n, c] of [["A", I.a], ["B", I.b], ["P", I.weave], ["Q", I.quill]]) gl.uniform3fv(u(n), flat(c));
      gl.uniform3fv(u("paper"), I.dark ? [14 / 255, 31 / 255, 48 / 255] : [.985, .99, .988]); gl.drawElements(gl.TRIANGLES, ix.length, gl.UNSIGNED_SHORT, 0);
    };
    return { gl, art, draw };
  };

  // ---- Who may draw: at most two, the nearest; and nobody where the visitor or the machine would rather not ----

  let ratio = 1, judge = null, weak = false, printing = false; const items = new Set(), MOST = 2;
  const calm = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: true, addEventListener() {} };
  const quiet = () => weak || calm.matches || !!(navigator.connection && navigator.connection.saveData);
  const pointer = { x: 0, y: 0 };
  const canvas = (el, first) => { const c = document.createElement("canvas"); c.setAttribute("aria-hidden", "true"); c.className = "p-motion"; if (first) el.prepend(c); else el.append(c); return c; };
  /** Gives a drawing's memory back at once, not when the browser gets to it. */
  const drop = (cv, gl) => { const x = gl && !gl.isContextLost() && gl.getExtension("WEBGL_lose_context"); cv.remove(); if (x) x.loseContext(); };
  const far = (it) => { const b = it.el.getBoundingClientRect(); return b.bottom < 0 ? -b.bottom : b.top > innerHeight ? b.top - innerHeight : 0; };
  let later = 0;
  const settle = () => {
    clearTimeout(later); later = 0; if (quiet()) return;
    const near = [...items].filter((i) => i.near).sort((a, b) => far(a) - far(b) || a.rank - b.rank).slice(0, MOST);
    for (const it of near) if (!it.alive) {
      const alive = [...items].filter((i) => i.alive);
      if (alive.length >= MOST) { const go = alive.filter((i) => !near.includes(i)).sort((a, b) => far(b) - far(a))[0]; if (!go) continue; go.alive = false; go.down(); }
      let up; try { up = it.up(); } catch { up = false; }
      if (up) { it.alive = true; it.loop.go(); } else if (up === false) end(it); else later = setTimeout(settle, 150);
    }
  };
  /** This drawing cannot go on, or is done: the flat one is back, for good, and its place is free for another. */
  const end = (it) => { items.delete(it); if (it.alive) { it.alive = false; it.down(); } it.flat(); if (!later) later = setTimeout(settle, 150); };
  const endAll = () => { for (const it of [...items]) end(it); };
  /** Frames only while paint says there is more to come, the element is on screen and the tab is open. */
  const loop = (it) => {
    let id = 0, last = 0;
    const tick = (at) => {
      id = 0; if (!it.alive || !it.seen || document.hidden || printing) return;
      const ms = last ? at - last : 16;
      // Frames that keep coming late: fewer pixels first; a machine that still cannot follow gets the flat drawings.
      if (last) { if (judge.see(ms) === "stop") { weak = true; endAll(); return; } ratio = judge.ratio(); } last = at;
      if (it.paint(Math.min(ms, 100) / 1000)) id = requestAnimationFrame(tick); else last = 0;
    };
    return { go: () => { if (!id && it.alive && it.seen && !document.hidden && !printing) { last = 0; id = requestAnimationFrame(tick); } } };
  };
  const add = (it) => {
    it.near = it.seen = it.alive = false; it.loop = loop(it); items.add(it);
    new IntersectionObserver((l) => { it.near = l[l.length - 1].isIntersecting; if (items.has(it)) settle(); }, { rootMargin: "500px" }).observe(it.el);
    new IntersectionObserver((l) => { const e = l[l.length - 1]; it.seen = e.isIntersecting; it.share = e.intersectionRatio; it.loop.go(); }, { threshold: [0, .35, .6] }).observe(it.el); return it;
  };
  const guard = (it, cv) => cv.addEventListener("webglcontextlost", () => { if (it.alive) end(it); });
  /** A run of values: each step takes the values from where they are to where they should be. */
  const player = (now) => {
    let plan = [], at = 0, from = null;
    return {
      now, busy: () => plan.length > 0,
      finish: () => { for (const s of plan) { if (s.first) s.first(); Object.assign(now, s.to); } plan = []; },
      play: (steps) => { plan = steps; at = 0; from = null; },
      run: (dt) => {
        if (!plan.length) return; const s = plan[0]; if (!from) { if (s.first) s.first(); from = { ...now }; } at += dt * 1000;
        for (const n in s.to) { const [ease, wait, ms] = (s.each && s.each[n]) || [s.ease || io, 0, s.ms]; now[n] = from[n] + (s.to[n] - from[n]) * ease(clamp((at - wait) / ms)); }
        if (at >= s.ms) { Object.assign(now, s.to); plan.shift(); at = 0; from = null; }
      },
    };
  };
  /** Follows the pointer with some weight; says whether it still moves. */
  const follow = (v, x, y, dt) => { const k = 1 - Math.exp(-dt * 6); v[0] += (x - v[0]) * k; v[1] += (y - v[1]) * k; if (Math.hypot(x - v[0], y - v[1]) < .002) { v[0] = x; v[1] = y; return false; } return true; };

  // ---- The hero's seal ----

  const hero = (el) => {
    const kit = PurserSeal.kit, eye = [0, 0], P = player({ cut: 0, mix: 0, split: 0 }), it = { el, rank: 0 };
    let cv = null, words = null, S = null, o = null, was = "", art = "", texts = [];
    const which = () => kit.noteFamilies({ signatures: o.signatures }), terms = () => S.terms(o.sha, o.state === "refused" ? o.asked : null, which());
    /** A state from the page. It moves only on the page's word (print), and back to empty when the visitor starts again. */
    const told = (next, print) => {
      const key = JSON.stringify(next); o = { ...next }; if (!S) { was = ""; return; } if (key === was) { it.loop.go(); return; }
      const fresh = !was; was = key; P.finish(); const n = P.now, to = o.state === "waiting" ? { cut: 0, mix: 0, split: 0 } : o.state === "signed" ? { cut: 2, mix: 0, split: 0 } : { cut: 2, mix: 1, split: 1 };
      if (o.state === "waiting" && n.cut > 0 && !fresh) P.play([...(n.split ? [{ ms: 700, to: { split: 0, mix: 0 } }] : []), { ms: 900, first: () => { n.cut = Math.min(1, n.cut); }, to: { cut: 0 } }, { ms: 1, first: terms, to: {} }]);
      else if (print && o.state === "signed") { terms(); Object.assign(n, { cut: 0, mix: 0, split: 0 }); P.play([{ ms: 2900, to: { cut: 1 } }, { ms: 800, ease: same, to: { cut: 2 } }]); }
      else if (print && o.state === "refused") { terms(); Object.assign(n, { cut: 2, mix: 0, split: 0 }); P.play([{ ms: 1400, to: { split: 1, mix: 1 }, each: { split: [spring, 0, 1400], mix: [same, 250, 1000] } }]); }
      else { terms(); Object.assign(n, to); }
      it.loop.go();
    };
    /** The microprint round the edge is type, not lines: a flat sheet, uncovered by the pen and broken with the seal. */
    const print = (w, h, R, tilt) => {
      const d = ratio, key = [w, h, d, kit.inks().dark, o.text, o.askedText].join(), n = P.now, g = words.getContext("2d");
      if (key !== art) { art = key; const I = kit.inks(); texts = [[o.text, I.ink], [o.askedText || o.text, I.bad]].map(([t, c]) => { const [s, q] = kit.sheet(w, h, d); if (t && R > 130) kit.strokeMicro(q, t, w / 2, h / 2, R * 1.04, R > 300 ? 8.5 : 7.5, c); return s; }); }
      const W = Math.round(w * d), H = Math.round(h * d); if (words.width !== W || words.height !== H) { words.width = W; words.height = H; } g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h);
      const open = Math.min(1, n.cut * 1.45 - .45); if (open <= 0) return;
      const half = (s, sheet, a) => { if (a <= 0) return; g.save(); g.globalAlpha = a * .8; g.translate(w / 2 + s * n.split * R * .055, h / 2 + s * n.split * R * .03); g.scale(Math.cos(tilt[0]), Math.cos(tilt[1])); g.beginPath(); if (open < 1) { g.moveTo(0, 0); g.arc(0, 0, R * 1.3, -TAU / 4, -TAU / 4 + TAU * open); g.closePath(); } else g.rect(s > 0 ? 0 : -w, -h, s ? w : 2 * w, 2 * h); g.clip(); g.drawImage(sheet, -w / 2, -h / 2, w, h); g.restore(); };
      if (n.split || n.mix > 0) { half(-1, texts[0], 1); half(1, texts[0], 1 - n.mix); half(1, texts[1], n.mix); } else half(0, texts[0], 1);
    };
    it.up = () => { const at = PurserSeal.at(el); if (!at) return null; cv = canvas(el, true); words = canvas(el, true); cv.after(words); S = makeSeal(cv); if (!S) { cv.remove(); words.remove(); return false; } guard(it, cv); was = art = ""; P.finish(); at.live(told); return true; };
    it.down = () => { if (cv) drop(cv, S && S.gl); if (words) words.remove(); cv = words = S = null; };
    it.flat = () => { const at = PurserSeal.at(el); if (at) at.live(null); };
    it.paint = (dt) => {
      const w = el.clientWidth, h = el.clientHeight, R = Math.min(w, h) * .436; if (!w) return false;
      P.run(dt); const swing = follow(eye, pointer.x * .15, -pointer.y * .15, dt), tilt = [eye[0], eye[1]];
      S.draw({ x: w / 2, y: h / 2, R, ...P.now, tilt, shift: (eye[0] - eye[1] * .5) * 1.4 - .4 / TAU, width: R > 300 ? .9 : .8 }); print(w, h, R, tilt); return swing || P.busy();
    };
    it.print = (on) => { cv.hidden = words.hidden = on; PurserSeal.at(el).live(on ? null : told); };
    it.state = () => o; return add(it);
  };

  // ---- The note ----

  const paper = (el, stop) => {
    const kit = PurserSeal.kit, eye = [0, 0], it = { el, rank: 1 }; let cv = null, shade = null, N = null, f = null, key = "", roll = 0, lift = 0, time = 0, paused = false, stir = 0, life = 5, pace = 1, label = false;
    /** Pause while it moves, Play once it lies still. */
    const tell = () => { const on = paused || life <= 0; if (on !== label) { label = on; stop.textContent = on ? stop.dataset.play : stop.dataset.pause; } };
    const press = async () => { const k = f && JSON.stringify(f) + kit.inks().dark; if (!N || !f || k === key) return; key = k; await kit.fontsReady(); if (!N || key !== k) return; const p = kit.plates(f, Math.max(1.4, Math.min(2.56, el.clientWidth * ratio / 1200 * 1.25)), kit.inks()); if (p) { N.art(p); it.ready = true; } it.loop.go(); };
    const told = (next) => { f = { ...next }; press(); it.loop.go(); };
    it.ready = false;
    it.up = () => {
      const at = PurserSeal.at(el); if (!at) return null; shade = document.createElement("div"); shade.className = "p-shade"; shade.setAttribute("aria-hidden", "true"); cv = canvas(el); cv.before(shade); N = makeNote(cv);
      if (!N) { cv.remove(); shade.remove(); return false; } guard(it, cv); key = ""; it.ready = false; el.classList.add("p-live"); at.live(told); stop.hidden = false; return true;
    };
    it.down = () => { if (cv) drop(cv, N && N.gl); if (shade) shade.remove(); cv = shade = N = null; el.classList.remove("p-live"); };
    it.flat = () => { stop.hidden = true; const at = PurserSeal.at(el); if (at) at.live(null); };
    it.paint = (dt) => {
      const w = el.clientWidth, h = el.clientHeight; if (!w || !it.ready) return false;
      // As far past the paper's edges as the page has room: never wider than the window.
      const room = Math.max(0, Math.min(w * .1, el.getBoundingClientRect().left)), tall = h * .3, W = w * (room < w * .08 ? .95 : 1); Object.assign(cv.style, { left: -room + "px", top: -tall + "px", width: w + 2 * room + "px", height: h + 2 * tall + "px" });
      if (roll < 1 && (it.share || 0) >= .35) roll = Math.min(1, roll + dt / 1.3);
      const held = paused && roll >= 1; if (!held) {
        // It moves for five seconds after it has unrolled, then the air goes still; the pointer stirs it for a moment.
        if (roll >= 1) life = Math.max(0, life - dt); pace += ((life > 0 || stir > 0 ? 1 : 0) - pace) * (1 - Math.exp(-dt * 1.6)); time += dt * pace; stir = Math.max(0, stir - dt / 1.6); lift += ((roll >= 1 ? .5 + .5 * Math.min(1, stir) : 0) - lift) * (1 - Math.exp(-dt * 2.2)); follow(eye, pointer.x, pointer.y, dt * .5); }
      const small = W < w ? .5 : 1, r = io(roll);
      N.draw({ x: room + w / 2, y: tall + h / 2 - 8 * lift, width: W, time, roll: r, amp: lift, shift: time * .03, turn: [(-.05 * Math.cos(time * .9) + eye[1] * .10) * lift * 2 * small, (.09 * Math.sin(time * .8) + eye[0] * .16) * lift * 2 * small, .012 * Math.sin(time * .7) * lift * 2] });
      shade.style.transform = "scaleX(" + Math.min(1, r * 1.02).toFixed(3) + ")"; shade.style.opacity = r.toFixed(3); tell(); return !held && (roll < 1 ? (it.share || 0) >= .35 : life > 0 || stir > 0 || pace > .01);
    };
    it.print = (on) => { cv.hidden = shade.hidden = on; el.classList.toggle("p-live", !on); PurserSeal.at(el).live(on ? null : told); };
    it.nudge = () => { if (paused || roll < 1) return; stir = 1; it.loop.go(); }; stop.addEventListener("click", () => { if (paused || life <= 0) { paused = false; life = 5; } else paused = true; tell(); it.loop.go(); }); return add(it);
  };

  // ---- From the seal to the globe, once ----

  const entry = (el, from) => {
    const it = { el, rank: 2 }, last = 3.5; let cv = null, S = null, t = 0;
    const done = () => { PurserGlobe.hold(false); el.classList.remove("g-wait"); };
    const draw = () => {
      const w = el.clientWidth, h = el.clientHeight, p = PurserGlobe.place(), G = Math.min(w, h) * p.r, seg = (a, b) => clamp((t - a) / (b - a));
      S.draw({ x: w * p.cx, y: h * p.cy, R: G * (.9 + .1 * io(seg(.5, 2.8))), unwind: io(seg(.4, 1.8)), ball: io(seg(.5, 3)), turn: -t * .05, shift: t * .045, seen: 1 - seg(2.8, 3.45), width: 1 });
    };
    it.up = () => {
      if (!PurserGlobe || PurserGlobe.failed()) return false; const o = from() || {}; if (!o.sha) return null; cv = canvas(el); S = makeSeal(cv); if (!S) { cv.remove(); return false; }
      guard(it, cv); S.terms(o.sha, null, o.state === "waiting" ? "ab" : PurserSeal.kit.noteFamilies({ signatures: o.signatures })); PurserGlobe.hold(true);
      // The seal stands there before what it covers goes: both in one frame, so the place is never empty.
      draw(); el.classList.add("g-wait"); return true;
    };
    it.down = () => { if (cv) drop(cv, S && S.gl); cv = S = null; }; it.flat = done;
    // It plays once; a page that is printed meanwhile gets the globe.
    it.print = (on) => { if (on) end(it); };
    it.paint = (dt) => {
      if (t > 0 || (it.share || 0) >= .35) t += dt; if (t >= last) { end(it); return false; }
      if (t > 2.7) done(); draw(); return t > 0;
    };
    return add(it);
  };

  /** Another file's drawings (src/ui/railScenes.ts) keep this one's rules: who may draw, how fine, and when to stop. */
  const guests = [], join = (g) => { guests.push(g); };
  const start = () => {
    if (typeof IntersectionObserver !== "function" || quiet()) return;
    const by = (id) => (typeof PurserSeal === "object" ? document.getElementById(id) : null), seal = by("d-seal"), note = by("h-paper"), pic = by("g-pic"), stop = by("h-note-stop"); ratio = Math.min(2, devicePixelRatio || 1); judge = frameJudge(ratio);
    const h = seal && hero(seal), n = note && stop && paper(note, stop), joined = guests.map((g) => g({ add, end, context, program, drop, guard, follow, pointer, ratio: () => ratio })).filter(Boolean);
    if (typeof PurserGlobe === "object" && PurserGlobe && pic) { if (h) entry(pic, h.state); add({ el: pic, rank: 3, up: () => (PurserGlobe.wake(), true), down: () => PurserGlobe.rest(), flat: () => PurserGlobe.flat(), paint: () => false }); }
    addEventListener("pointermove", (e) => { if (e.pointerType === "touch") return; pointer.x = e.clientX / innerWidth * 2 - 1; pointer.y = e.clientY / innerHeight * 2 - 1; if (h) h.loop.go(); if (n) n.nudge(); for (const go of joined) go(); }, { passive: true });
    document.addEventListener("visibilitychange", () => { for (const it of items) it.loop.go(); }); addEventListener("resize", () => { for (const it of items) it.loop.go(); });
    calm.addEventListener("change", () => { if (quiet()) endAll(); });
    // On paper the flat drawings stand in for the moving ones, which a printer may find empty; afterwards they go on where they were.
    const paperwork = (on) => { printing = on; for (const it of [...items]) if (it.alive) { if (it.print) it.print(on); if (!on) it.loop.go(); } };
    addEventListener("beforeprint", () => paperwork(true)); addEventListener("afterprint", () => paperwork(false));
  };
  if (typeof document === "object") { const go = () => (typeof requestIdleCallback === "function" ? requestIdleCallback(start, { timeout: 1500 }) : setTimeout(start, 200)); if (document.readyState === "complete") go(); else addEventListener("load", go, { once: true }); }
  return { rowsOf, join };
})();
`;

export const MOTION_BODY = Buffer.from(MOTION_JS);
/** The file's own hash: what the page's tag asks for, and the one thing its policy allows beside the page's own script. */
export const MOTION_SRI = `sha256-${createHash("sha256").update(MOTION_BODY).digest("base64")}`;
export const motionTag = (): string => `<script src="/assets/${versioned(MOTION_FILE)}" integrity="${MOTION_SRI}" crossorigin="anonymous" defer></script>`;

/** The moving drawings' boxes. */
export const MOVING_CSS = `
.p-motion { position: absolute; left: 0; top: 0; width: 100%; height: 100%; pointer-events: none; }
.purser-note.p-live { overflow: visible; background: none !important; box-shadow: none !important; }
/* One shadow, the paper's own: a box shadow is one smooth fall-off, where a blurred box showed its steps on a phone. */
.p-shade { position: absolute; inset: 9% 5%; border-radius: 8px; box-shadow: 0 26px 52px 2px rgba(11, 28, 44, .24); transform-origin: 100% 50%; opacity: 0; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .p-shade { box-shadow: 0 26px 52px 2px rgba(0, 0, 0, .6); } } :root[data-theme="dark"] .p-shade { box-shadow: 0 26px 52px 2px rgba(0, 0, 0, .6); }
/* The drawing fades in under the seal; the still picture, which stands in when a drawing ends, is there at once. */
.g-pic > :is(#g-gl, #g-ov), .g-pic.g-wait > img { transition: opacity .7s; } .g-pic.g-wait > :is(#g-gl, #g-ov, img) { opacity: 0 !important; }
`;
