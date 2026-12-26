/**
 * Home's first drawing (22 Dec 2026; the owner: "I like the first one, 3D is better", then "without this outer thing"): the
 * payment's seal, its ribbons standing off the page, round a calm middle where the page's own words stand. It waits as
 * empty rings. When the visitor has signed AND the engine has checked the signature, a fountain pen writes it, one pass for
 * each signature, and a thin teal ring closes. One changed cent, and the right half no longer fits: it comes apart.
 *
 * It decides nothing and claims nothing: the state comes from the page's demo (src/redesign/homeDemo.ts, root.seal), whose
 * approve() alone says "signing" (test/plate.test.ts). There are no words and no terms in the drawing: every line comes from the
 * payment's own fingerprint, by the site's own rule (PurserSeal.rings, src/ui/seal.ts; the wave is held to it by test).
 *
 * Smooth: it follows the screen (requestAnimationFrame, no cap: 120 frames a second where the screen has them), all movement
 * is told by elapsed time, and nothing in a frame makes an object, asks for the page's layout or writes a word unless it
 * changes. While the pen writes, only the piece of the map behind its point is drawn again. A device that cannot follow gets
 * fewer pixels, then the still picture: src/ui/frameJudge.ts decides, as for every drawing on the page (src/ui/sealMotion.ts,
 * which it joins). Without WebGL2, with less motion or a data saver, and before the drawing is there: the stills
 * (npx tsx scripts/plate-stills.ts), one for each state, theme and width.
 */
import { createHash } from "node:crypto";
import { versioned, type VersionedAsset } from "./assetVersions.js";

export const PLATE_FILE = "purser-plate.js";
/** In the seal's radius: the eye's distance, the map's half width, the ring and its half width, how far the middle stands up. */
export const PLATE_SIZES = { CAM: 11, EXT: 1.1, RING: 1.047, RINGW: .0062, HZ: .03 } as const;
/** Every number that goes into a shader goes through this: GLSL knows no whole number as a float. */
export const glslFloat = (v: number): string => { if (!Number.isFinite(v)) throw new Error(`plate: not a number for a shader: ${v}`); const t = String(v); return /[.e]/.test(t) ? t : `${t}.0`; };

/** Where the seal breaks: x of the seam at height y. The same in the map and in the light. */
const BREAK = `float brk(float y) { float a = abs(fract(y * 2.3 + .21) * 2. - 1.) - .5, b = abs(fract(y * 6.1 + .4) * 2. - 1.) - .5, c = abs(fract(y * 15.7) * 2. - 1.) - .5; return a * .024 + b * .012 + c * .0045; }`;
/** The pen's own shape, in millimetres. */
const FORM = `float ss(float a, float b, float v) { v = clamp((v - a) / (b - a), 0., 1.); return v * v * (3. - 2. * v); }
float gauss(float x) { return exp(-x * x); }
${/* The turned parts: grip section, ring, barrel, end. */ ""}
float prof(float z) {
  float r = 4.12 + .42 * gauss((z - 28.7) / 1.25) + 1.22 * ss(33., 47.4, z);             // the section narrows to where the fingers hold it
  if (z > 46.7) { float m = 48.8 - z; r = mix(r, 5.80 - .10 * ss(.95, .65, abs(m)) - .02 * m * m, ss(46.75, 47.15, z)); }   // the ring, its inlay a hair lower
  if (z > 50.4) r = 5.66 + .30 * ss(50.6, 80., z) - 2.15 * pow(clamp((z - 88.) / 60., 0., 1.), 1.75);
  if (z > 138.) r += .10 * ss(138.2, 138.6, z) * (1. - ss(139.4, 139.8, z));
  return r;
}
${/* Half the nib's width: tipping, tines, shoulders, waist. */ ""}
float nibW(float z) {
  float s = clamp(z / 18.6, 0., 1.), w = .26 + 4.10 * sin(1.5707963 * pow(s, 1.28)); w -= .80 * ss(18.9, 25.5, z);
  float k = (.40 - z) / .40; return z < .40 ? .40 * sqrt(max(0., 1. - k * k)) : max(w, .40 * (1. - ss(.40, 1.7, z)));
}`;
/** Every line of the seal, placed in a flat map: its slope, which side of its ribbon it is on, and its ink. */
const CUT_VS = `#version 300 es
precision highp float;
layout(location=0) in vec4 a; layout(location=1) in vec4 b; layout(location=2) in vec4 d; layout(location=3) in vec4 e; layout(location=4) in vec4 g; // the signed terms' line (a, b), the asked terms' (d, e); its phase, its ink, its place in its band
uniform vec2 cut; uniform float mixr, seg, hole, wBlank, wCut, px, ext;
out vec2 nrm, er; out float sd, w, back, ang, md, hw, zz, tube, begin, near; flat out float ink;
const float TAU = 6.2831853, GROW = .055;
/*wave*/
float wave(vec4 A, vec4 B, float t, float f) {
  return A.y * (1. + 2. * B.x * sin(A.w * t + B.z)) * sin(A.z * t + f) * cos(B.y * f / 2. + floor(A.w * .5) * t + B.z) + .018 * sin(3. * A.z * t + f * 2.);
}
/*end*/
float open(float r) { return 1. - (1. - r) * hole; } // the seal's own drawing, its hole opened a little for the words
${/* How far the pen is past this point of the line, in turns. The passkey's lines run clockwise from the top, the second key's run back. */ ""}
float along(float t) { float u = t / TAU + .25; return g.y < .5 ? u : 1. - u; }
float front() { return g.y < .5 ? cut.x : cut.y; }
${/* Until the pen was there, a line is an empty ring. Behind the pen it opens to its wave; .22 of a turn later nothing moves any more (Plate.TAIL).
   At the top, where a pass starts and ends, both sides wait for the pen to come back and open together: so the seal closes without a seam. */ ""}
float engraved(float t) {
  float u = along(t), c = front(), x = c - u, q = max(x, 0.), on = smoothstep(0., GROW, x);
  on += .16 * exp(-9. * q) * sin(34. * q) * smoothstep(0., .02, x) * smoothstep(0., .08, 1. - u) * (1. - smoothstep(.14, .22, x));
  return on * mix(smoothstep(0., .06, u), 1., smoothstep(0., GROW, c - 1.));
}
vec2 at(float t) {
  float on = engraved(t), r = mix(open(a.x + g.z * a.y * .92), open(a.x + wave(a, b, t, g.x)), on); md = 0.;
  if (mixr > 0.) { float m = clamp(mixr * 1.5 - (t / TAU + .25), 0., 1.); m = m * m * (3. - 2. * m); r = mix(r, mix(open(a.x + g.z * a.y * .92), open(d.x + wave(d, e, t, g.x)), on), m); md = m; } // without ink the asked line is the same empty ring
  w = clamp(on, 0., 1.); return r * vec2(cos(t), -sin(t));
}
void main() {
  float t = (float(gl_VertexID >> 1) / seg - .25) * TAU; sd = float(gl_VertexID & 1) * 2. - 1.;
  vec2 q = at(t + .0015), p = at(t), n = normalize(q - p + 1e-9); n = vec2(-n.y, n.x); er = vec2(cos(t), -sin(t));
  ${/* The lines of a band lie round it like threads round a cord: at the side they turn away, and half of them pass behind. */""}
  vec4 A = md > .5 ? d : a, B = md > .5 ? e : b; float th = A.z * t + g.x, tw = cos(B.y * g.x / 2. + floor(A.w * .5) * t + B.z);
  zz = cos(th) * .5 + .5; tube = sin(th) * tw;
  hw = mix(wBlank, wCut * mix(.72, 1.30, zz), smoothstep(0., .42, w)); float full = hw * 1.7 + px;
  nrm = n; ang = t; ink = g.y; back = front() - along(t); near = along(t); begin = mix(smoothstep(0., .05, near) * smoothstep(0., .05, 1. - near), 1., smoothstep(0., GROW, front() - 1.)); sd *= full / hw; // both ends of a pass fade into the page until it closes
  gl_Position = vec4((p + n * sd * hw) / ext, 0, 1);
}`;
const CUT_FS = `#version 300 es
precision highp float;
in vec2 nrm, er; in float sd, w, back, ang, md, hw, zz, tube, begin, near; flat in float ink;
uniform vec3 A[3], B[3], X[3]; uniform vec2 wedge; uniform float px, side, layer, size, ext, dark, wet; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
${BREAK}
vec3 pal(vec3 k[3], float a) { a = fract(a) * 3.; int i = int(a); return mix(k[i], k[(i + 1) % 3], fract(a)); }
void main() {
  bool front = w > .3 && zz > .5; if (front != (layer > .5)) discard; // first what lies behind, then what lies before it
  vec2 at = (gl_FragCoord.xy / size * 2. - 1.) * ext; if (side * (at.x - brk(at.y)) < 0.) discard;
  if (wedge.y < 1. && fract(atan(at.x, at.y) / 6.2831853 - wedge.x) > wedge.y) discard; // only the part that changes
  float x = clamp(sd, -1., 1.), al = clamp((1. - abs(sd)) * hw / px + .5, 0., 1.), was = step(0., back), last = 1. - smoothstep(0., .06, 1. - near), set = max(smoothstep(.0, .16, back), last); // the last of a pass meets the first of it: the same ink on both sides of the top
  o0 = vec4((er * tube * .72 * w + nrm * x * mix(.8, .42, w)) * .45 + .5, mix(.2, zz, w), 1.) * al;
  float u = ang / 6.2831853; vec3 k = ink < .5 ? pal(A, u + .06) : pal(B, u + .31); k = mix(k, pal(X, u + ink * .3), md);
  k *= mix(mix(.62, 1., zz), mix(.50, 1., zz), dark) * mix(.82, 1., set); // what lies behind is deeper; so is wet ink
  k = mix(k, vec3(1.), wet * smoothstep(.002, .02, back) * exp(-max(back, 0.) / .035) * smoothstep(0., .07, near) * smoothstep(0., .07, 1. - near) * .34); // it shines behind the pen, on this pass alone, and not at the top, where the two ends meet
  float ia = al * was * max(smoothstep(.003, .012, back), last) * begin, rim = (1. - smoothstep(.9, 1.7, abs(sd))) * was * max(smoothstep(.02, .06, back), last) * begin * (front ? .42 : .18) * (1. - al);
  o1 = vec4(k * ia + mix(vec3(.02, .06, .14), vec3(0., .01, .02), dark) * rim, ia + rim); if (al + rim < .004) discard;
}`;
/** Wipes the part of the map that is drawn again. */
const CLEAR_FS = `#version 300 es
precision highp float;
uniform float size, ext, side; uniform vec2 wedge; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
${BREAK}
void main() { vec2 at = (gl_FragCoord.xy / size * 2. - 1.) * ext; if (fract(atan(at.x, at.y) / 6.2831853 - wedge.x) > wedge.y || side * (at.x - brk(at.y)) < 0.) discard; o0 = o1 = vec4(0.); }`;
/** The seal as it is seen: the ribbons with their shadow, the ring, the middle. */
const LIT = `precision highp sampler2D;
uniform sampler2D tN, tI, tD; uniform vec2 c, O0, O1; uniform float R, dark, lod, hub, split, crack, asked, enam, ahead, inked, wipe, blank, soft1;
uniform mat3 M0, M1, Mm; uniform vec3 Lw, inkC, badC, teal;
out vec4 o;
float px; // one pixel, in the seal's own unit
float hash(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
float gauss(float x) { return exp(-x * x); }
float over(float v) { return clamp(v / px + .5, 0., 1.); }
vec4 lay(vec4 a, vec4 b) { return a + b * (1. - a.a); } // a over b
${/* The map, softly: a cubic from four looks, so that no square of it shows in a shadow. */ ""}
float cover(vec2 uv, float l) {
  vec2 n = vec2(textureSize(tI, int(l))), q = uv * n - .5, i = floor(q), f = q - i, g = 1. - f, w0 = g * g * g, w1 = 4. - 6. * f * f + 3. * f * f * f, w3 = f * f * f, g0 = (w0 + w1) / 6., g1 = 1. - g0, h0 = (w1 / (w0 + w1) - .5 + i) / n, h1 = (w3 / 6. / g1 + 1.5 + i) / n;
  return (textureLod(tI, h0, l).a * g0.x + textureLod(tI, vec2(h1.x, h0.y), l).a * g1.x) * g0.y + (textureLod(tI, vec2(h0.x, h1.y), l).a * g0.x + textureLod(tI, h1, l).a * g1.x) * g1.y;
}
${/* A shadow has the paper's own tint, never a grey of its own. */""}
vec3 shade() { return dark < .5 ? vec3(.33, .60, .66) : vec3(0., .008, .018); }
vec3 pearl(float q, float up) { // porcelain by day, dark enamel at night
  return dark < .5 ? mix(vec3(.905, .935, .950), vec3(1.), clamp(.60 + .42 * q + up, 0., 1.)) : mix(vec3(.040, .080, .118), vec3(.098, .162, .215), clamp(.46 + .46 * q + up, 0., 1.));
}
${/* One sweep of light over finished work. */ ""}
float swept(vec2 p, vec2 li) { return wipe < 0. ? 0. : gauss((dot(p, li) - mix(1.6, -1.6, wipe)) / .17); }

${/* The seal's ribbons (or one half of them), with the shadow they throw on the page: nothing carries them. s: 0 whole, -1 left, 1 right. */ ""}
vec4 sheet(vec3 rd, mat3 M, vec2 O, float s) {
  mat3 T = transpose(M); vec3 a = T * (vec3(0., 0., CAM) - vec3(O, 0.)), d = T * rd, L = normalize(T * Lw), H = normalize(L + T * vec3(0., 0., 1.)); vec2 p = a.xy - d.xy * (a.z / d.z), li = normalize(L.xy); float r = length(p);
  if (r > 1.42) return vec4(0.);
  float an = fract(atan(p.x, p.y) / 6.2831853), rip = s * (p.x - brk(p.y)), keep = s == 0. ? 1. : over(rip); vec4 col = vec4(0.);
  ${/* Its shadow: tight at the top, where it lies on the page, wide below, where it stands off it. */""}
  float lean = clamp(.5 - p.y * .42 + p.x * .10, 0., 1.), h = mix(.030, .115, lean); vec2 q = a.xy - d.xy * ((a.z + h) / d.z) + L.xy / L.z * h; float qs = s == 0. ? 1. : smoothstep(-.02 - h * .5, .02 + h * .5, s * (q.x - brk(q.y)));
  { vec2 uv = q / EXT * .5 + .5; float c1 = cover(uv, soft1), c2 = cover(uv, soft1 + 1.), k = clamp(mix(c1, c2, lean) * 1.25, 0., 1.); k = k * k * (2.2 - 1.2 * k); col = vec4(shade(), 1.) * k * qs * mix(.50, .28, lean) * mix(1., 1.8, dark); }
  ${/* What the pen has written, read from the two maps. */""}
  vec2 uv = p / EXT * .5 + .5; vec4 n = textureLod(tN, uv, lod), ik = textureLod(tI, uv, lod); vec2 sl = (n.xy - .5 * n.a) / .45; vec3 N = normalize(vec3(sl, 1.)); float df = dot(N, L), sp = pow(max(dot(N, H), 0.), 34.), ia = ik.a, sw = swept(p, li);
  if (n.a > 0. || ia > 0.) {
    ${/* An empty ring: a hairline, let in a little, so that one side of it is in the light. It waits for the pen. */""}
    float blind = n.a * (1. - smoothstep(0., .3, ia)) * blank, e = dot(sl, li); vec3 b = dark < .5 ? mix(vec3(.37, .47, .54), vec3(1.), clamp(e * 1.3, 0., 1.)) : mix(vec3(.30, .41, .50), vec3(.70, .84, .92), clamp(e * 1.2, 0., 1.)); col = lay(vec4(b, 1.) * blind * mix(.66, .78, dark) * keep, col);
    vec3 k = ik.rgb / max(ia, .001);
    k *= dark < .5 ? .50 + .78 * df : .40 + .86 * df; k += (dark < .5 ? vec3(.62, .68, .74) : vec3(.55, .66, .74)) * sp * (.55 + .5 * n.z / max(n.a, .01)); k = mix(k, vec3(1.), clamp(sw * .5, 0., .8)); col = lay(vec4(k, 1.) * ia * keep, col);
  }
  ${/* The ring: a thin thread of enamel. It goes the way of the last pass (ahead: clockwise). It is not there before. */""}
  float x = (r - RING) / RINGW; if (enam > 0. && abs(x) < 2.) { float dd = (enam - (ahead > .5 ? an : 1. - an)) * 6.2831853 * r, on = over(RINGW - abs(r - RING)) * over(dd - x * x * .004) * keep, up = dot(p / r, li); vec3 k = (s > 0. ? mix(teal, badC, step(an, asked)) : teal) * (.86 - .34 * x * up); k += (dark < .5 ? .55 : .5) * gauss((x - up * .4) / .3) * (.25 + .75 * max(up, 0.) + sw); col = lay(vec4(k, 1.) * on, col); }
  if (crack > 0. && s == 0.) { float y = (1.1 - p.y) / 2.2, on = smoothstep(0., .03, crack * 1.04 - y); col *= 1. - on * (1. - smoothstep(.001, .0045, abs(p.x - brk(p.y)))); } // the crack: a hair of nothing
  return col;
}
${/* The middle, where the words stand: one calm disc, a little higher than the ribbons. */ ""}
vec4 middle(vec3 rd, vec4 below) {
  mat3 T = transpose(Mm); vec3 a = T * vec3(0., 0., CAM), d = T * rd, L = normalize(T * Lw); vec2 li = normalize(L.xy), p = a.xy - d.xy * ((a.z - HZ) / d.z), q = a.xy - d.xy * (a.z / d.z) + L.xy / L.z * HZ, q2 = a.xy - d.xy * ((a.z + .08) / d.z) + L.xy / L.z * (HZ + .08); float r = length(p), e = length(q) - hub, e2 = length(q2) - hub;
  float sh = 1. - (1. - (1. - smoothstep(-.012, .035, e)) * .30) * (1. - (1. - smoothstep(-.06, .13, e2)) * .20); below = lay(vec4(shade(), 1.) * sh * mix(1., 1.6, dark), below);
  float on = over(hub - r); if (on <= 0.) return below;
  float up = dot(p / max(r, .001), li), bev = smoothstep(hub - .030, hub - .004, r), sw = swept(p, li); vec3 k = pearl(dot(p, li) * .9, 0.);
  k = mix(k, dark < .5 ? mix(vec3(.80, .875, .91), vec3(1.), clamp(.55 + .75 * up, 0., 1.)) : mix(vec3(.035, .075, .11), vec3(.40, .54, .62), clamp(.35 + .65 * up, 0., 1.)), bev * mix(.75, .9, dark));
  vec2 w = vec2(p.x, -p.y) / hub * .5 + .5, dq = vec2(li.x, -li.y) * px / hub * .5; float m = texture(tD, w).r, m2 = m - texture(tD, w + dq).r; k = k * (1. - m * (dark < .5 ? .16 : -.8)) - m2 * (dark < .5 ? .22 : -.12); k = mix(k, inkC, m * inked * .92); k += sw * (dark < .5 ? .0 : .10);
  return lay(vec4(k, 1.) * on, below);
}
void main() {
  vec2 f = gl_FragCoord.xy, p = (f - c) / R; px = 1. / R; if (dot(p, p) > 2.1) { o = vec4(0.); return; }
  vec3 rd = normalize(vec3(p, -CAM)); vec4 s;
  if (split > 0.) { vec4 l = sheet(rd, M0, O0, -1.), r = sheet(rd, M1, O1, 1.); s = lay(l, r); } else s = sheet(rd, M0, vec2(0.), 0.);
  s = middle(rd, s); if (s.a > 0. && s.a < 1.) s.a = clamp(s.a + (hash(f + 7.) - .5) / 255., 0., 1.); s.rgb += (hash(f) - .5) / 255. * s.a; o = s;
}`;
const PEN_VS = `#version 300 es
uniform vec2 q[4], res; void main() { gl_Position = vec4(q[gl_VertexID] / res * 2. - 1., 0., 1.); }`;
/** The pen: a bent sheet and a turned body, met by a ray. */
const PEN_FS = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D tQ; uniform vec2 c; uniform float R, cam, dark, mm, press, on, shrt, mark; uniform mat3 F; uniform vec3 P0, lamp; // F: pen -> picture; P0: the point
out vec4 o;
const float LEN = 150.0, END = 144.8, DOME = 5.2;
${FORM}
float body(vec2 q) { // q: from the axis, along it; on a small plate the barrel is shorter, so that the nib is what one sees
  if (q.y > 51.) q.y = 51. + (q.y - 51.) * shrt;
  float d = (q.x - prof(min(q.y, END))) * .94;
  if (q.y > END) { float r = prof(END); d = (length(vec2(q.x / r, (q.y - END) / DOME)) - 1.) * r * .9 / shrt; }
  return max(d, 28. - q.y);
}
float box(float x, float w, float e) { return smoothstep(-w - e, -w + e, x) * (1. - smoothstep(w - e, w + e, x)); }
${/* What polished steel sees, told by the angle to the lamp: the lamp, one dark wall beside it, a pale room. rough widens every edge. */ ""}
vec3 room(vec3 r, vec3 l, float rough) {
  float a = dot(r, l), sky = mix(.42 + rough * .75, .92, ss(-.75, .80, a)) - (.50 - rough * 1.1) * gauss((a - .30) / (.13 + rough * .8)) - (.26 - rough * .5) * gauss((a + .42) / (.20 + rough));
  sky = clamp(sky + .50 * ss(.72 - rough, .86 + rough * .4, a), 0., 1.); sky = max(sky, .84 * ss(.42 - rough * .5, .80, dot(r, normalize(vec3(-.30, -.42, .86))))); // the page itself, seen when the pen leans away from the lamp
  vec3 day = mix(vec3(.17, .245, .305), vec3(.985, .995, 1.), sky), night = mix(vec3(.040, .066, .092), vec3(.86, .94, .98), sky * sqrt(sky));
  return mix(day, night, dark);
}
vec4 over(vec4 a, vec4 b) { return a + b * (1. - a.a); }

vec4 shot(vec2 f, out float place) {
  vec2 p = (f - c) / R; vec3 e = vec3(0., 0., cam), d = normalize(vec3(p, -cam)); mat3 T = transpose(F);
  vec3 ro = T * (e - P0) / mm, rd = T * d; ro -= rd * dot(ro, rd); // the ray, in the pen's own millimetres, from where it passes the point
  float px = 1. / (R * mm), al = length(rd.xy), pz = px / al;      // one pixel across, and along the axis
  vec3 V = -rd, L = normalize(T * (lamp - P0) / mm - vec3(0., 0., 40.)), H = normalize(L + V); vec4 col = vec4(0.);

  place = ro.z - rd.z * dot(ro.xy, rd.xy) / dot(rd.xy, rd.xy); // how far along the axis this ray passes

  ${/* ---- The nib: one bent sheet ---- */""}
  ${/* At each guess the sheet is a leaning round bar, which a ray meets exactly; three guesses are enough. */""}
  float t = (1.8 - ro.y) / rd.y, hs = 0., sq = 1., rim = 0.; vec3 q = ro + rd * t; float flex = .55 * press;
  for (int i = 0; i < 4; i++) { float z = clamp(q.z, 0., 32.), s = 1. - z / 32., Rc = mix(7.2, 5.0, ss(2., 19., z)); hs = 3.7 * 1.65 / 32. * pow(s, .65);
    float hh = 3.7 * (1. - pow(s, 1.65)) - flex * z / 32. * s * 3., A0 = ro.y - hh - hs * (ro.z - z) + Rc, A1 = rd.y - hs * rd.z, a = A1 * A1 + rd.x * rd.x, b = A0 * A1 + ro.x * rd.x, D = b * b - a * (A0 * A0 + ro.x * ro.x - Rc * Rc);
    rim = Rc - abs(A0 * rd.x - A1 * ro.x) / sqrt(a); t = (-b - sqrt(max(D, 0.))) / a; q = ro + rd * t; sq = max(A0 + A1 * t, .02); }
  float z = q.z, ax = abs(q.x);
  ${/* under it, the black feed that brings the ink */""}
  { float tf = (-.7 + .06 * z - ro.y) / rd.y; vec3 g = ro + rd * tf; float w = 3.0 * ss(4., 15., g.z) * step(0., g.z), a = clamp((w - abs(g.x)) / px + .5, 0., 1.) * ss(4., 5.5, g.z) * step(g.z, 30.);
    float fin = .5 + .5 * sin(g.z * 5.2); vec3 k = mix(vec3(.030, .050, .070), vec3(.11, .15, .18), fin * .5 * ss(.3, .9, abs(g.x) / max(w, .1))); col = vec4(k, 1.) * a; }
  if (z > -.6 && z < 30.5 ) {
    float w = nibW(z), ed = w - ax, slope = clamp((nibW(z + .2) - nibW(z - .2)) / .4, -2.5, 2.5), a = clamp(ed / (px * sqrt(1. + slope * slope)) + .5, 0., 1.) * clamp(rim / px + .5, 0., 1.) * step(1.4, sq) * step(-.05, z + px * .5);
    if (a > 0.) {
      float sx = sign(q.x), bev = 1. - ss(0., .42, ed); vec3 n = normalize(vec3(q.x / sq, 1., -hs)); n = normalize(n + vec3(sx * .75, -.1, -slope * .55) * bev);
      ${/* The border line the engraver draws inside the edge; within it the steel is satin, outside it is polished. */""}
      float inner = ed - (.66 + .10 * z / 18.) ; float in2 = ss(-.5, .5, inner / max(px, .10)), line = (1. - ss(.0, max(px * .75, .075), abs(inner))) * ss(2.6, 4.4, z);
      ${/* the slit, the breather hole, the quill */""}
      float sw = .055 + .20 * press * (1. - z / 16.5) * ss(0., 1.5, z), slit = clamp((sw - ax) / px + .5, 0., 1.) * min(1., .35 + sw * 2. / px) * step(z, 16.6);
      float hd = length(vec2(q.x, (z - 16.7) * .92)), hole = clamp((.92 - hd) / px + .5, 0., 1.), rimH = (1. - ss(.92, 1.42, hd)) * (1. - hole);
      vec2 uq = vec2(.5 - q.x / 7.6, (z - 21.9) / 7.6 + .5); vec4 k4 = vec4(0.); float qu = 0.;
      if (uq.y > 0. && uq.y < 1.) { vec2 dx = vec2(px / 7.6, 0.), dy = vec2(0., pz / 7.6); qu = textureGrad(tQ, uq, dx, dy).r; float ex = textureGrad(tQ, uq + vec2(.018, 0.), dx, dy).r - textureGrad(tQ, uq - vec2(.018, 0.), dx, dy).r, ey = textureGrad(tQ, uq + vec2(0., .018), dx, dy).r - textureGrad(tQ, uq - vec2(0., .018), dx, dy).r; n = normalize(n + vec3(-ex, 0., ey) * .55 * mark); }
      if (rimH > 0.) n = normalize(n - vec3(q.x, 0., (z - 16.7)) / max(hd, .1) * rimH * .8);
      n = normalize(n + vec3(-sx * line * .5 + (ax < .5 ? sx * -.35 * (1. - ss(.05, .30, ax)) * step(z, 16.) : 0.), 0., 0.));
      vec3 r = reflect(rd, n), wr = F * r, wl = F * L; float ndh = max(dot(n, H), 0.);
      ${/* Along the sheet runs the same window as in the barrel: broad on the satin, sharp on the polish, and never off the nib. */""}
      float at = atan(n.x, n.y) - clamp(atan(H.x, H.y), -.62, .62), sg = sign(H.x);
      vec3 pol = room(wr, wl, .02), sat = room(wr, wl, .34);
      sat = mix(sat, vec3(dot(sat, vec3(.3, .5, .2))), .3) * mix(vec3(.73, .785, .81), vec3(.54, .61, .66), dark) + pow(ndh, 18.) * mix(.22, .24, dark); // the second tone
      sat *= .86 + .10 * dot(n, L) - .20 * gauss((at + sg * .70) / .30); sat += gauss(at / .24) * mix(.24, .30, dark); pol += gauss(at / .10) * .35;
      float away = 1. - ss(.10, .78, dot(n, L)); float roof = ss(.62, .97, dot(F * n, normalize(vec3(-.50, .16, .85)))); sat = mix(sat, mix(vec3(.955, .975, .985), vec3(.86, .93, .965), dark), away * roof * mix(.72, .86, dark)) + away * .05; pol = mix(pol, vec3(.97), away * (.25 + .45 * bev)); // where the pen leans away from the lamp the page still lights it, and its edge
      vec3 k = mix(pol, sat, in2); k *= 1. - .42 * line * (1. - .5 * dark); k = mix(k, k * .34, qu * .88 * mark); k += rimH * .12;
      k = mix(k, mix(vec3(.05, .08, .11), vec3(.012, .02, .03), dark), max(slit * .92, hole)); k *= 1. - .46 * ss(25.8, 28.6, z); // where it goes into the section it is in its shade
      k += pow(ndh, 90.) * .5 * (1. - in2) + gauss((z - .42) / .35) * gauss(q.x / .3) * .18; col = over(vec4(k, 1.) * a, col);
    }
  }

  ${/* ---- The turned body ---- */""}
  { float A = rd.x * rd.x + rd.y * rd.y, B = dot(ro.xy, rd.xy), C = dot(ro.xy, ro.xy), D = B * B - A * (C - 38.), md = 1e3, th = -1.;
    if (D > 0.) { float s = (-B - sqrt(D)) / A, e2 = (-B + sqrt(D)) / A, best = s; 
      for (int i = 0; i < 26; i++) { vec3 g = ro + rd * s; float v = body(vec2(length(g.xy), g.z)); if (v < md) { md = v; best = s; } if (v < px * .12) { th = s; break; } s += v; if (s > e2) break; }
      float a = th > 0. || md < px * .12 ? 1. : clamp(1. - md / px, 0., 1.); if (th < 0. && md < px * .12) a = 1.; 
      if (a > 0.) { vec3 g = ro + rd * best; float rr = max(length(g.xy), 1e-3), zz = g.z, h = .03; vec2 gr = vec2(body(vec2(rr + h, max(zz, 28.2))) - body(vec2(rr - h, max(zz, 28.2))), body(vec2(rr, max(zz, 28.2) + h)) - body(vec2(rr, max(zz, 28.2) - h)));
        if (zz > 51.) zz = 51. + (zz - 51.) * shrt; vec2 rn = g.xy / rr; vec3 n = normalize(vec3(rn * gr.x, gr.y)); a *= clamp((zz - 28.) / pz + 1., 0., 1.);
        float nv = max(dot(n, V), 0.), fr = pow(1. - nv, 4.); vec3 r = reflect(rd, n), wr = F * r, wn = F * n, wl = F * L;
        ${/* Lacquer: nearly black ink with depth, and one long window in it. The window is found across the barrel, so it runs its whole length. */""}
        vec2 hx = normalize(H.xy); float dl = atan(hx.x * rn.y - hx.y * rn.x, dot(hx, rn)) + .10, along = zz > 50.6 ? ss(51.6, 55.5, zz) * (1. - ss(120., 137., zz)) : ss(30.6, 32.6, zz) * (1. - ss(44., 46.2, zz)), ww = zz > 50.6 ? .20 : .15, ap = px / rr * 1.1;
        float win = box(dl, ww * mix(.55, 1., along), max(ap, .035)) * along; win *= .62 + .38 * ss(-ww, ww, dl); float sheen = gauss((dl + .05) / .62) * .5;
        float df = .5 + .5 * dot(n, L); vec3 ink = mix(mix(vec3(.012, .034, .058), vec3(.050, .128, .190), df * df * df), mix(vec3(.010, .022, .034), vec3(.040, .084, .120), df * df * df), dark);
        vec3 lac = ink + sheen * mix(vec3(.070, .125, .165), vec3(.045, .080, .110), dark); lac = mix(lac, mix(vec3(.90, .955, .975), vec3(.70, .82, .90), dark), win * mix(.90, .74, dark));
        lac += box(dl - 1.22, .07, .055) * ss(51.6, 60., zz) * (1. - ss(108., 134., zz)) * mix(vec3(.13, .17, .19), vec3(.05, .085, .11), dark); // a second, faint window on the shaded side
        lac += pow(max(dot(n, H), 0.), 70.) * (1. - along) * mix(.75, .60, dark); // on the lip and the end the window is only a spot
        lac += fr * mix(vec3(.42, .50, .54), vec3(.13, .22, .28), dark); // the paper, mirrored along both edges
        lac = mix(lac, lac + vec3(.20, .42, .50) * pow(1. - nv, 2.2) * (.35 + .65 * ss(-.2, .8, dot(wn.xy, normalize(vec2(.75, -.35))))), dark); // at night a cool rim of light on the far side
        float pw = pz * .6; vec3 st = room(wr, wl, .05); st = mix(st, vec3(1.), box(dl, .13, .05) * .75);
        float inlay = box(zz - 48.8, .74, pw), ring = box(zz - 48.8, 1.8, pw), fine = box(zz - 139., .5, pw);
        vec3 teal = mix(vec3(0., .36, .345), vec3(.10, .62, .58), dark) * (.45 + .75 * df) + win * .0 + box(dl, .15, .06) * vec3(.45, .55, .54) + fr * .25;
        vec3 k = mix(lac, st, max(ring, fine)); k = mix(k, teal, inlay); 
        k *= 1. - .45 * gauss((zz - 50.75) / .28) - .45 * gauss((zz - 46.85) / .25) - .30 * gauss((abs(zz - 48.8) - .78) / .10); // the joints
        col = over(vec4(k, 1.) * a, col); } } }
  return col;
}
void main() { // one look along the barrel, four where there is fine work: nib, ring, end
  float z, y; vec2 f = gl_FragCoord.xy; vec4 a = vec4(0.); int n = 1;
  for (int i = 0; i < n; i++) { a += shot(f + (i == 0 ? vec2(-.125, -.375) : i == 1 ? vec2(.375, -.125) : i == 2 ? vec2(.125, .375) : vec2(-.375, .125)), y); if (i == 0) { z = y; if (R < 480. || z < 62. || z > 51. + 77. / shrt) n = 4; } }
  o = a / float(n) * on;
}`;
/** The shadow the pen throws on the page. */
const SHADE_FS = `#version 300 es
precision highp float;
uniform vec2 c; uniform float R, cam, dark, mm, on, hub, len; uniform mat3 M; uniform vec3 tip, ax, lampP; // tip, ax and the lamp in the seal's own axes
out vec4 o;
${FORM}
${/* How much of the pen stands between a point and what shines on it along l: the nearest the ray comes to the axis, against the pen's own width there. */ ""}
float hides(vec3 p, vec3 l, float wide) {
  vec3 w = p - tip; float b = dot(l, ax), d = dot(l, w), e = dot(ax, w), s = clamp((e - b * d) / max(1. - b * b, 1e-4), 0., len * mm); vec3 q = tip + ax * s; float t = max(dot(q - p, l), 0.);
  float z = s / mm, r = mix(max(nibW(min(z, 18.6)) * .9, .3), 5.6, ss(19., 60., z)) * mm, D = length(p + l * t - q), f = t * wide + 1.1 / R;
  return (1. - smoothstep(.10, .62, q.z)) * (1. - smoothstep(-f, f, D - r)) * min(1., r / f * .9 + .1);
}
void main() {
  vec2 s = (gl_FragCoord.xy - c) / R; mat3 T = transpose(M); vec3 a = T * vec3(0., 0., cam), r = T * normalize(vec3(s, -cam)), p = a - r * (a.z / r.z);
  float sh = hides(p, normalize(lampP - p), .12), sh2 = hides(p, normalize(lampP * vec3(.45, .45, 1.5) - p), .70); // the lamp, and the room around it
  float k = 1. - (1. - sh * mix(.24, .50, dark)) * (1. - sh2 * mix(.10, .22, dark)); k += (1. - k) * .55 * exp(-length(p - tip) / .012) * (1. - ss(.0, .05, tip.z)); // darkest where it touches
  k *= mix(.35, 1., smoothstep(hub - .02, hub + .06, length(p.xy))); o = vec4(mix(vec3(.16, .36, .42), vec3(0., .004, .008), dark), 1.) * k * on; // and light under the words
}`;
const QUAD_VS = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`;
const LIT_FS = `#version 300 es
precision highp float;
${Object.entries(PLATE_SIZES).map(([k, v]) => `const float ${k} = ${glslFloat(v)};`).join("\n")}
${BREAK}
${LIT}`;
export const PLATE_SHADERS = { cutVs: CUT_VS, cutFs: CUT_FS, clearFs: CLEAR_FS, quadVs: QUAD_VS, litFs: LIT_FS, penVs: PEN_VS, penFs: PEN_FS, shadeFs: SHADE_FS };
/** The seal's wave as the graphics card reckons it, so that a test can hold it to PurserSeal.radius. */
export const PLATE_WAVE_GLSL = CUT_VS.slice(CUT_VS.indexOf("/*wave*/") + 8, CUT_VS.indexOf("/*end*/")).trim();

const PEN_JS = String.raw`${/* THE PEN. A fountain pen in true proportions (150 mm; 1 unit = 1 mm from the point back), drawn after the seal in the
   seal's own WebGL2 context and lit by its lamp, on two small quads: first its shadow, then the pen. Nothing in draw() or
   motion() makes an object: both run in every frame. */ ""}
const Pen = (() => {
  const TAU = Math.PI * 2, LEN = 150, clamp = (v, a, b) => (v < a ? a : v > b ? b : v), lerp = (a, b, k) => a + (b - a) * k;
  const ss = (a, b, v) => { const x = clamp((v - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
  const make = (gl, program, sh, quill) => {
    const A = program(gl, [sh.penVs, sh.shadeFs], true), B = program(gl, [sh.penVs, sh.penFs], true), vao = gl.createVertexArray(), tex = gl.createTexture();
    { const n = 256, k = document.createElement("canvas"); k.width = k.height = n; const g = k.getContext("2d"); g.fillStyle = "#000"; g.fillRect(0, 0, n, n); g.translate(n / 2, n / 2); g.scale(1, -1); g.rotate(-Math.PI / 4); g.scale(n / 27, n / 27); g.translate(-11.7, -12.3); g.strokeStyle = "#fff"; g.lineWidth = 1.45; g.lineCap = g.lineJoin = "round"; for (const d of quill) g.stroke(new Path2D(d));
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, k); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, w, gl.CLAMP_TO_EDGE); }
    ${/* Scratch, made once. F: the pen's own axes in the picture (side, up, along), as columns; q: a quad's four corners. */""}
    const F = new Float32Array(9), P0 = new Float32Array(3), lampP = new Float32Array(3), ax = new Float32Array(3), tip = new Float32Array(3), q = new Float32Array(8), box = new Float64Array(4), at = new Float64Array(2);
    const put = (j, M, x, y, z) => { F[j] = M[0] * x + M[3] * y + M[6] * z; F[j + 1] = M[1] * x + M[4] * y + M[7] * z; F[j + 2] = M[2] * x + M[5] * y + M[8] * z; };
    const grow = (x, y, g) => { if (x - g < box[0]) box[0] = x - g; if (y - g < box[1]) box[1] = y - g; if (x + g > box[2]) box[2] = x + g; if (y + g > box[3]) box[3] = y + g; };
    ${/** Where a point d along the pen is seen, in device pixels. */ ""}
    const see = (v, d) => { const k = v.cam / (v.cam - P0[2] - F[8] * d) * v.R; at[0] = v.cx + (P0[0] + F[6] * d) * k; at[1] = v.cy + (P0[1] + F[7] * d) * k; };
    const common = (g, v, s, mm, shrt) => { gl.uniform2f(g.u("res"), v.W, v.H); gl.uniform2f(g.u("c"), v.cx, v.cy); gl.uniform1f(g.u("R"), v.R); gl.uniform1f(g.u("cam"), v.cam); gl.uniform1f(g.u("dark"), v.dark); gl.uniform1f(g.u("mm"), mm); gl.uniform1f(g.u("on"), s.on); };
    ${/** v: the picture (W, H, R, cx, cy in device pixels, cam, dark), M the seal's turn, light its lamp in the picture's axes, hub; s: motion()'s pose. */ ""}
    const draw = (v, s) => {
      if (s.on <= .002) return; const shrt = s.shrt, LONG = 51 + (LEN - 51) / shrt, mm = s.size / LEN, ce = Math.cos(s.lean), M = v.M, l = v.light;
      const a0 = ax[0] = Math.cos(s.turn) * ce, a1 = ax[1] = Math.sin(s.turn) * ce, a2 = ax[2] = Math.sin(s.lean); tip[0] = s.x; tip[1] = s.y; tip[2] = s.h + .0005;
      ${/* up (the face of the nib, toward the eye) and side; then the roll about the axis */""}
      const ul = Math.hypot(a0 * a2, a1 * a2, 1 - a2 * a2) || 1, u0 = -a0 * a2 / ul, u1 = -a1 * a2 / ul, u2 = (1 - a2 * a2) / ul, s0 = u1 * a2 - u2 * a1, s1 = u2 * a0 - u0 * a2, s2 = u0 * a1 - u1 * a0, cr = Math.cos(s.roll), sr = Math.sin(s.roll);
      put(0, M, s0 * cr + u0 * sr, s1 * cr + u1 * sr, s2 * cr + u2 * sr); put(3, M, u0 * cr - s0 * sr, u1 * cr - s1 * sr, u2 * cr - s2 * sr); put(6, M, a0, a1, a2);
      for (let i = 0; i < 3; i++) { P0[i] = M[i] * tip[0] + M[3 + i] * tip[1] + M[6 + i] * tip[2]; lampP[i] = (M[i * 3] * l[0] + M[i * 3 + 1] * l[1] + M[i * 3 + 2] * l[2]) * (i < 2 ? .66 : 1.1); } // a little higher than the seal sees it: a short shadow under a pen at work
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.bindVertexArray(vao);
      ${/* The shadow: the box round where the point, the ring and the tail fall. */""}
      gl.useProgram(A.p); common(A, v, s, mm, shrt); box[0] = box[1] = 1e9; box[2] = box[3] = -1e9;
      for (let i = 0; i < 3; i++) { const d = (i === 0 ? 0 : i === 1 ? 50 : LONG) * mm, x = tip[0] + a0 * d, y = tip[1] + a1 * d, z = tip[2] + a2 * d, k = z / Math.max(lampP[2] - z, .2), X = x - (lampP[0] - x) * k, Y = y - (lampP[1] - y) * k, kk = v.cam / (v.cam - M[2] * X - M[5] * Y) * v.R; grow(v.cx + (M[0] * X + M[3] * Y) * kk, v.cy + (M[1] * X + M[4] * Y) * kk, (d * .30 + .05) * v.R); }
      see(v, 0); grow(at[0], at[1], 0); see(v, LONG * mm); grow(at[0], at[1], 0); const x0 = clamp(box[0], 0, v.W), y0 = clamp(box[1], 0, v.H), x1 = clamp(box[2], 0, v.W), y1 = clamp(box[3], 0, v.H);
      q[0] = q[4] = x0; q[1] = q[3] = y0; q[2] = q[6] = x1; q[5] = q[7] = y1; gl.uniform2fv(A.u("q"), q); gl.uniformMatrix3fv(A.u("M"), false, M); gl.uniform3fv(A.u("tip"), tip); gl.uniform3fv(A.u("ax"), ax); gl.uniform3fv(A.u("lampP"), lampP); gl.uniform1f(A.u("hub"), v.hub); gl.uniform1f(A.u("len"), LONG); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      ${/* The pen: a slim box along it. */""}
      gl.useProgram(B.p); common(B, v, s, mm, shrt); see(v, -1.5 * mm); const bx = at[0], by = at[1]; see(v, (LONG + 3) * mm); const ex = at[0], ey = at[1], dl = Math.hypot(ex - bx, ey - by) || 1, dx = (ex - bx) / dl, dy = (ey - by) / dl, w = 8.4 * mm * v.R * 1.15 + 2, o = 6 * mm * v.R;
      q[0] = bx - dx * o - dy * w; q[1] = by - dy * o + dx * w; q[2] = bx - dx * o + dy * w; q[3] = by - dy * o - dx * w; q[4] = ex + dx * o - dy * w; q[5] = ey + dy * o + dx * w; q[6] = ex + dx * o + dy * w; q[7] = ey + dy * o - dx * w;
      gl.uniform2fv(B.u("q"), q); gl.uniformMatrix3fv(B.u("F"), false, F); gl.uniform3fv(B.u("P0"), P0); gl.uniform3fv(B.u("lamp"), l); gl.uniform1f(B.u("press"), s.press); gl.uniform1f(B.u("shrt"), shrt); gl.uniform1f(B.u("mark"), s.mark);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(B.u("tQ"), 5); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.disable(gl.BLEND);
    };
    return { draw, ready: () => A.ready() && B.ready() };
  };

  ${/* ---- The hand. Seconds in, pose out: the same second gives the same pose. path(pass, u, out) gives the circle of a pass
     at u of its turn. The passkey's lines run clockwise from the top, the second key's run back, so the wrist unwinds. one: one signature, one pass. ---- */ ""}
  const T = { near: .46, set: .56, down: .68, one: 2.36, hop: 2.62, two: 4.18, gone: 4.78 };
  ${/* Along a pass: it starts and stops softly and keeps one even pace between. */""}
  const SOFT = .16, run = (a, b, t) => { const v = clamp((t - a) / (b - a), 0, 1), k = 2 * SOFT * (1 - SOFT); return v < SOFT ? v * v / k : v > 1 - SOFT ? 1 - (1 - v) ** 2 / k : (v - SOFT / 2) / (1 - SOFT); };
  const deg = Math.PI / 180, WIDE = [-12, -24, -42, -86, -128], SMALL = [-14, -20, -36, -94, -130]; // where the tail stands at each quarter of the turn: always outward, never across the words
  const spline = (K, u) => { const x = clamp(u, 0, 1) * 4, i = Math.min(3, Math.floor(x)), f = x - i, a = K[i ? i - 1 : 0], b = K[i], c = K[i + 1], d = K[i < 3 ? i + 2 : 4]; return (b + .5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)))) * deg; };
  const bez = (a, c, d, k) => a * (1 - k) * (1 - k) + 2 * c * k * (1 - k) + d * k * k, over = (z, t) => ss(z - .02, z + .46, t) * .3;
  const p = { x: 0, y: 0, r: 0, bend: 0, back: false }, b = { ...p }, HAND = { size: 1.4, lean: 41, shrt: 1, mark: 1, small: false };
  ${/** A pose to write in: motion() fills it again each time. */ ""}
  const blank = () => ({ on: 0, x: 0, y: 1, h: 0, turn: 0, lean: 0, roll: 0, press: 0, size: 1, shrt: 1, mark: 1, cutA: -.03, cutB: -.03, u: 0, pass: 0, back: false });
  const motion = (s, t, path, hand, one) => {
    const lean0 = (hand.lean || HAND.lean) * deg, end = one ? T.two : T.one, u0 = run(T.down, end, t), u1 = one ? 0 : run(T.hop, T.two, t);
    s.on = s.h = s.roll = s.press = s.u = s.pass = s.x = 0; s.y = 1; s.turn = 0; s.lean = lean0; s.back = false; s.size = hand.size || HAND.size; s.shrt = hand.shrt || 1; s.mark = hand.mark ?? 1;
    s.cutA = t < T.down ? -.03 : u0 + over(end, t); s.cutB = one || t < T.hop ? -.03 : u1 + over(T.two, t);
    if (t <= 0 || t >= T.gone) return s; const pass = one || t < (T.one + T.hop) / 2 ? 0 : 1, u = pass ? u1 : u0; path(pass, u, p); s.pass = pass; s.u = u; s.back = p.back; s.on = 1; s.x = p.x; s.y = p.y;
    const on0 = ss(T.set + .02, T.down, t) * (1 - ss(end, end + .10, t)), on1 = one ? 0 : ss(T.hop - .08, T.hop, t) * (1 - ss(T.two, T.two + .10, t)), down = Math.max(on0, on1), place = p.back ? 1 - u : u;
    s.turn = spline(hand.small ? SMALL : WIDE, place); s.lean = lean0 + 2 * deg * Math.sin(place * TAU + .6); s.roll = -.10 + .34 * Math.sin(place * TAU * .5 + .4) * ss(.2, .9, place) + .12 * Math.sin(place * TAU); s.press = down * (.35 + .65 * p.bend * ss(0, .03, u) * (1 - ss(.97, 1, u)));
    { // the fingers move, the hand hardly: the grip follows the ring, the point follows the line
      const r = Math.hypot(p.x, p.y), k = p.r / r, g = .46 * s.size, ce = Math.cos(s.lean), gx = p.x * (k - 1) * down + Math.cos(s.turn) * ce * g, gy = p.y * (k - 1) * down + Math.sin(s.turn) * ce * g; let a = Math.atan2(gy, gx) - s.turn; a -= Math.round(a / TAU) * TAU;
      s.turn += a; s.lean = Math.atan2(Math.sin(s.lean) * g, Math.hypot(gx, gy)) - s.press * 1.2 * deg; }
    if (t < T.down) { // in from the right, high, along a curve; a breath over the seal; down
      const v = clamp(t / T.near, 0, 1), k = 1 - (1 - v) ** 2.6, set = ss(T.set, T.down, t) ** 1.6;
      s.x = bez(2.05, 1.00, p.x, k); s.y = bez(.20, 1.16, p.y, k); s.h = bez(.62, .36, .058, k) * (1 - set); s.turn = lerp(-40 * deg, s.turn, k); s.lean = lerp(28 * deg, s.lean + 4 * deg * (1 - set), k); s.roll += (1 - k) * .5; s.on = ss(0, .10, t);
    } else if (!one && t > T.one && t < T.hop) { // over to the second key's circle
      const v = (t - T.one) / (T.hop - T.one), k = ss(0, 1, v); path(0, 1, p); path(1, 0, b); s.x = lerp(p.x, b.x, k); s.y = lerp(p.y, b.y, k); s.h = .052 * Math.sin(Math.PI * clamp(v, 0, 1)) ** 1.2; s.lean += .05 * Math.sin(Math.PI * v);
    } else if (t > T.two) { // up, and away
      const v = (t - T.two) / (T.gone - T.two), up = ss(0, .34, v), k = Math.max(0, (v - .16) / .84) ** 2; s.x = p.x + k * 2.2; s.y = p.y + .10 * up + .60 * k * (1 - k) - k * .30; s.h = .075 * up + .70 * k; s.turn = lerp(s.turn, -30 * deg, ss(.05, .9, v)); s.lean = lerp(s.lean, 30 * deg, k); s.on = 1 - ss(.88, 1, v);
    }
    return s;
  };
  return { make, motion, blank, T };
})();`;
const SEAL_JS = String.raw`${/* THE SEAL IN RELIEF. Two passes: (1) every line of the seal goes into a flat map, only where and while it changes; (2) one
   triangle lights that map, with the shadow it throws on the page. Then, only while it signs, the pen. It decides nothing:
   it draws the state it is given. Nothing in draw() or pose() makes an object: both run in every frame. */ ""}
const Plate = (() => {
  const TAU = Math.PI * 2, clamp = (v, a, b) => (v < a ? a : v > b ? b : v), lerp = (a, b, k) => a + (b - a) * k;
  const ss = (a, b, v) => { const x = clamp((v - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
  ${/** In the seal's radius: the map's half width, the ring and its half width, how far the middle stands up. TAIL: how much of a turn behind the pen still moves. */ ""}
  const G = ${JSON.stringify(PLATE_SIZES)}, TAIL = .23, TILT = [.34, -.03]; // it leans back, not aside: so the words on it stand straight
  const flat = (l) => new Float32Array(l.flatMap((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)));
  ${/** The colours of the page's theme, as the graphics card wants them. Made when the theme changes, not in a frame. */ ""}
  const look = (I) => ({ dark: I.dark ? 1 : 0, A: flat(I.a), B: flat(I.b), X: flat(I.badA), word: flat([I.dark ? "#cfe0e8" : "#22384a"]), bad: flat([I.dark ? "#ff7a52" : "#c42f08"]), teal: flat([I.dark ? "#3fd0bf" : "#007f78"]) });

  ${/** Four lines wait together in one empty ring: where that ring lies in its band, -1 to 1. */ ""}
  const ringAt = (n, i) => { const k = Math.max(1, Math.round(n / 4)); return k > 1 ? Math.min(k - 1, Math.floor(i / n * k)) / (k - 1) * 2 - 1 : 0; };
  ${/** The lines of the seal, as the site draws them. sig: "ab" both signatures, "a" the passkey alone, "b" a post-quantum passkey. */ ""}
  const familiesOf = (sha, sig) => PurserSeal.rings(PurserSeal.bytes(sha), sig);
  const rowsOf = (sha, asked, sig) => {
    const H = familiesOf(sha, sig), X = familiesOf(asked || sha, sig), out = [], put = (g) => [g.r, g.amp, g.n, g.p, g.pa, g.tw, g.ph, 0];
    H.forEach((g, k) => { for (let i = 0; i < g.lines; i++) out.push([...put(g), ...put(X[k]), i / g.lines * TAU, g.ink === "a" ? 0 : 1, ringAt(g.lines, i), 0]); }); return { rows: new Float32Array(out.flat()), count: out.length };
  };
  ${/** The circle the pen rides in each pass: the middle of the widest band of that signature, looked up from the payment's own lines. */ ""}
  const pathOf = (sha, sig, hole) => {
    const H = familiesOf(sha, sig), of = (ink) => H.filter((g) => g.ink === ink).sort((a, b) => b.amp * b.lines - a.amp * a.lines)[0], own = [of("a") || of("b"), of("b") || of("a")];
    return (pass, u, o) => { const b = own[pass], back = b.ink === "b", t = ((back ? 1 - u : u) - .25) * TAU, r = 1 - (1 - b.r) * hole, sway = .010 * Math.sin(5 * t + b.ph) * Math.sin(Math.PI * u) ** .5; o.x = (r + sway) * Math.cos(t); o.y = -(r + sway) * Math.sin(t); o.r = r; o.bend = Math.abs(Math.sin(5 * t + b.ph)); o.back = back; return o; };
  };
  ${/** seal -> picture, y up; the same turn as CSS rotateX(x) rotateY(y), as columns. */ ""}
  const turn = (m, x, y) => { const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y); m[0] = cy; m[1] = -sy * sx; m[2] = -sy * cx; m[3] = 0; m[4] = cx; m[5] = -sx; m[6] = sy; m[7] = cy * sx; m[8] = cy * cx; return m; };

  const make = (cv, gl, program, sh, quill) => {
    const P1 = program(gl, [sh.cutVs, sh.cutFs], true), P2 = program(gl, [sh.quadVs, sh.litFs], true), P3 = program(gl, [sh.quadVs, sh.clearFs], true), pen = Pen.make(gl, program, sh, quill), empty = gl.createVertexArray(), vao = gl.createVertexArray(), buf = gl.createBuffer(), fb = gl.createFramebuffer(), hubTex = gl.createTexture();
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); for (let i = 0; i < 5; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 80, i * 16); gl.vertexAttribDivisor(i, 1); }
    let size = 0, map0 = null, map1 = null, hubKey = "", count = 0, seg = 720;
    ${/* What the map holds now; whole: it must be drawn again from nothing. */""}
    const was = { a: -9, b: -9, mix: -9, dark: -1, R: 0, hole: 0, whole: true }, M0 = new Float32Array(9), M1 = new Float32Array(9), MM = new Float32Array(9), REST = turn(new Float32Array(9), TILT[0], TILT[1]), light = new Float32Array(3), view = { W: 0, H: 0, R: 0, cx: 0, cy: 0, cam: G.CAM, dark: 0, hub: 0, M: M0, light };
    ${/** Another payment, or the engine's own hash once it has written the terms. */ ""}
    const terms = (sha, asked, sig) => { const r = rowsOf(sha, asked, sig); count = r.count; gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, r.rows, gl.STATIC_DRAW); was.whole = true; };
    const sheet = (i, n) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(n)) + 1, gl.RGBA8, n, n); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, w, gl.CLAMP_TO_EDGE); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0); return t; };
    const setSize = (n) => { if (n === size) return; size = n; if (map0) { gl.deleteTexture(map0); gl.deleteTexture(map1); } gl.bindFramebuffer(gl.FRAMEBUFFER, fb); map0 = sheet(0, n); map1 = sheet(1, n); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]); was.whole = true; };
    ${/** On the middle: Purser's quill, blind until the payment is signed. No words: those are the page's own. */ ""}
    const setHub = (R, hub, small) => {
      const k = Math.round(R / 8) + "," + hub; if (k === hubKey) return; hubKey = k; const N = 1024, c = document.createElement("canvas"); c.width = c.height = N; const g = c.getContext("2d"); g.fillStyle = "#000"; g.fillRect(0, 0, N, N); g.strokeStyle = "#fff"; const rh = hub * R, s = N / 2 / rh; g.translate(N / 2, N / 2); g.scale(s, s); const q = small ? 15 : clamp(rh * .148, 16, 24);
      g.translate(0, -rh * (small ? .825 : .785)); g.scale(q / 24, q / 24); g.translate(-12, -12); g.lineWidth = small ? 2.2 : 1.8; g.lineCap = g.lineJoin = "round"; for (const d of quill) g.stroke(new Path2D(d));
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, hubTex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    ${/** The lines between two places of the turn, first those behind, then those before. */ ""}
    const strip = (from, to) => { const a = Math.max(0, Math.floor(from * seg) - 2), b = Math.min(seg, Math.ceil(to * seg) + 2); if (b <= a) return; for (let i = 0; i < 2; i++) { gl.uniform1f(P1.u("layer"), i); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, a * 2, (b - a + 1) * 2, count); } };
    ${/** One part of the map, from lo over wide of a turn (1: all of it), wiped and drawn again. side: 0 all, -1 the left half, 1 the right. */ ""}
    const part = (lo, wide, side, mixr, wipeIt) => {
      if (wipeIt) { if (wide >= 1) gl.clear(gl.COLOR_BUFFER_BIT); else { gl.disable(gl.BLEND); gl.useProgram(P3.p); gl.bindVertexArray(empty); gl.uniform1f(P3.u("size"), size); gl.uniform1f(P3.u("ext"), G.EXT); gl.uniform1f(P3.u("side"), side); gl.uniform2f(P3.u("wedge"), lo, wide); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.enable(gl.BLEND); } }
      gl.useProgram(P1.p); gl.bindVertexArray(vao); gl.uniform2f(P1.u("wedge"), lo, wide); gl.uniform1f(P1.u("side"), side); gl.uniform1f(P1.u("mixr"), mixr);
      if (wide >= 1) strip(0, 1); else { strip(lo, Math.min(1, lo + wide)); if (lo + wide > 1) strip(0, lo + wide - 1); }
    };
    ${/** Only what a pass changed since the last frame: a short piece at the pen and behind it, and the top, where the seal closes. */ ""}
    const passed = (from, to, back) => { const a = Math.max(0, from - TAIL), b = to > 1 || from > 1 ? 1.07 : Math.min(1, to + .006); part(back ? (2 - b) % 1 : a, Math.min(1, b - a), 0, 0, true); };
    const cutMap = (s, I, R, g) => {
      const whole = was.whole || was.dark !== I.dark || Math.abs(was.R - g.R) > .4 || was.hole !== g.hole || s.cutA < was.a || s.cutB < was.b || s.mix !== was.mix || s.mix > 0 && was.mix <= 0; if (!whole && s.cutA === was.a && s.cutB === was.b) return false;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, size, size); gl.clearColor(0, 0, 0, 0); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(P1.p); seg = R > 340 ? 1080 : 720;
      gl.uniform3fv(P1.u("A"), I.A); gl.uniform3fv(P1.u("B"), I.B); gl.uniform3fv(P1.u("X"), I.X); gl.uniform2f(P1.u("cut"), s.cutA, s.cutB); gl.uniform1f(P1.u("seg"), seg); gl.uniform1f(P1.u("hole"), g.hole); gl.uniform1f(P1.u("wBlank"), Math.max(.0015, .50 / g.R)); gl.uniform1f(P1.u("wCut"), Math.max(.00225, .50 / g.R)); gl.uniform1f(P1.u("px"), 2 * G.EXT / size * .75); gl.uniform1f(P1.u("ext"), G.EXT); gl.uniform1f(P1.u("size"), size); gl.uniform1f(P1.u("dark"), I.dark); gl.uniform1f(P1.u("wet"), s.wet ? 1 : 0);
      if (s.mix > 0) { if (whole && (was.whole || was.mix <= 0 || s.mix < was.mix || s.cutA !== was.a)) { part(0, 1, -1, 0, true); part(0, 1, 1, s.mix, false); } else part(.96, .58, 1, s.mix, true); } // the asked terms come down the right side: the left half stays as it is
      else if (whole) part(0, 1, 0, 0, true);
      else { if (s.cutA !== was.a && was.a < 1.29) passed(was.a, s.cutA, false); if (s.cutB !== was.b && was.b < 1.29) passed(was.b, s.cutB, true); }
      was.a = s.cutA; was.b = s.cutB; was.mix = s.mix; was.dark = I.dark; was.R = g.R; was.hole = g.hole; was.whole = false;
      gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, map0); gl.generateMipmap(gl.TEXTURE_2D); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, map1); gl.generateMipmap(gl.TEXTURE_2D); return true;
    };
    ${/** s: one pose (see pose); g: where the seal stands, in CSS pixels: {x, y, R, w, h, dpr, hub, hole, small}; I: look(). */ ""}
    const draw = (s, g, I) => {
      const k = g.dpr, R = g.R * k, W = Math.round(g.w * k), H = Math.round(g.h * k); if (!W || !H || !count) return; if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      setSize(R > 520 ? 2048 : R > 345 ? 1536 : 1024); setHub(g.R, g.hub, g.small); cutMap(s, I, R, g);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.disable(gl.BLEND); gl.useProgram(P2.p); gl.bindVertexArray(empty);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, map0); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, map1); gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, hubTex); gl.uniform1i(P2.u("tN"), 0); gl.uniform1i(P2.u("tI"), 1); gl.uniform1i(P2.u("tD"), 3);
      const sp = s.split, wide = g.small ? .046 : .060, tx = s.tiltX, ty = s.tiltY; turn(MM, tx, ty); turn(M0, tx + sp * .014, ty + sp * .100); turn(M1, tx - sp * .022, ty - sp * .095);
      gl.uniformMatrix3fv(P2.u("Mm"), false, MM); gl.uniformMatrix3fv(P2.u("M0"), false, M0); gl.uniformMatrix3fv(P2.u("M1"), false, M1); gl.uniform2f(P2.u("O0"), -sp * wide, sp * .026); gl.uniform2f(P2.u("O1"), sp * wide, -sp * .026);
      const lx = Math.cos(s.az) * s.el, ly = Math.sin(s.az) * s.el, lz = 3.7; for (let i = 0; i < 3; i++) light[i] = REST[i] * lx + REST[3 + i] * ly + REST[6 + i] * lz; // the lamp is set by the seal at rest, so the light is where it is meant to be
      const lod = Math.max(0, Math.log2(size / (2 * G.EXT * R)) - .25); gl.uniform3fv(P2.u("Lw"), light); gl.uniform2f(P2.u("c"), g.x * k, H - g.y * k); gl.uniform1f(P2.u("R"), R); gl.uniform1f(P2.u("dark"), I.dark); gl.uniform1f(P2.u("lod"), lod); gl.uniform1f(P2.u("soft1"), Math.round(Math.log2(size) - 6)); gl.uniform1f(P2.u("hub"), g.hub);
      gl.uniform1f(P2.u("split"), sp); gl.uniform1f(P2.u("crack"), s.crack); gl.uniform1f(P2.u("asked"), s.mix > 0 ? clamp(s.mix * .75, 0, .5) : 0); gl.uniform1f(P2.u("enam"), s.enam); gl.uniform1f(P2.u("ahead"), s.ahead); gl.uniform1f(P2.u("inked"), s.inked); gl.uniform1f(P2.u("wipe"), s.wipe); gl.uniform1f(P2.u("blank"), s.blank);
      gl.uniform3fv(P2.u("inkC"), I.word); gl.uniform3fv(P2.u("badC"), I.bad); gl.uniform3fv(P2.u("teal"), I.teal); gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (s.wet && s.pen.on > 0) { view.W = W; view.H = H; view.R = R; view.cx = g.x * k; view.cy = H - g.y * k; view.dark = I.dark; view.hub = g.hub; view.M = MM; pen.draw(view, s.pen); }
    };
    return { gl, terms, draw, ready: () => P1.ready() && P2.ready() && P3.ready() && pen.ready() };
  };

  ${/* ---- Time: a state and its own clock in, one pose out. The same moment gives the same pose, so a still is the same picture as the moment it shows. ---- */""}
  ${/* Signing, in seconds: the pen's own times (Pen.T), then the light goes once over the finished work (WIPE), then the word (WORD).
     Refusing: the right half is drawn again to the terms that were asked (MIX); the seal cracks (CRACK) and parts (SPLIT): only then the word. */ ""}
  const T = { WIPE: 4.22, WIPED: 5.02, WORD: 4.92, DONE: 5.30 }, B = { MIX0: .18, MIX1: 1.05, CRACK: .98, SPLIT: 1.30, SETTLED: 3.6 }, REST = 11, AGAIN = 1.3, FULL = 1.3;
  ${/** A pose to write in: pose() fills it again each time. */ ""}
  const blank = () => ({ cutA: -.03, cutB: -.03, mix: 0, crack: 0, split: 0, wipe: -1, blank: 1, enam: 0, ahead: 0, inked: 0, wet: false, pen: Pen.blank(), az: 0, el: 0, tiltX: 0, tiltY: 0 });
  ${/** path: pathOf(); hand: the pen's size on this seal; again: "Start again" was pressed t ago, the halves close and the ink goes;
      one: the payment has one signature, so there is one pass and the ring fills with that. */ ""}
  const pose = (s, state, t, idle, again, path, hand, one) => {
    const calm = 1 - ss(REST * .45, REST, idle); s.cutA = s.cutB = -.03; s.mix = s.crack = s.split = s.enam = s.inked = s.pen.on = 0; s.wipe = -1; s.blank = 1; s.wet = false; s.az = 2.24 + .42 * Math.sin(idle * TAU / 13) * calm; s.el = 4.4; s.tiltX = TILT[0] + .012 * Math.sin(idle * .55) * calm; s.tiltY = TILT[1] + .016 * Math.sin(idle * .43) * calm;
    if (state === "waiting") { if (!(again && t < AGAIN)) return s;
      const k = 1 - ss(.32, AGAIN - .1, t); s.split = 1 - ss(0, .42, t); if (s.split < .0005) s.split = 0; s.crack = s.split ? 1 : 0; s.mix = 1.04; s.cutA = s.cutB = lerp(-.03, 1.06, k); s.enam = k * 1.02; s.inked = k; return s; }
    if (state === "signing") {
      const P = Pen.T, p = Pen.motion(s.pen, t, path, hand, one), on = ss(P.set, P.down + .3, t), end = ss(P.two - .2, P.two + .2, t), u = p.back ? 1 - p.u : p.u; s.wet = true; s.cutA = p.cutA; s.cutB = one ? p.cutA : p.cutB; const last = clamp(one ? p.cutA : p.cutB, 0, 1);
      s.enam = last > 0 ? last * 1.004 : 0; s.inked = ss(P.two + .05, P.two + .45, t);
      ${/* It gives a degree under the point, follows it round, and comes to rest. The lamp stays. */""}
      const a = (u - .25) * TAU, w = on * (1 - end) * .022, set = Math.max(0, t - P.down), bite = Math.exp(-7 * set) * Math.sin(20 * set) * .008, off = Math.max(0, t - P.two), back = Math.exp(-3.2 * off) * Math.sin(8.5 * off) * .012;
      s.tiltX += -Math.sin(a) * w - back - bite; s.tiltY += Math.cos(a) * w + back * .7; const v = (t - T.WIPE) / (T.WIPED - T.WIPE); s.wipe = v > 0 && v < 1 ? v : -1; return s;
    }
    s.cutA = s.cutB = FULL; s.enam = 1.02; s.inked = 1; if (state === "signed") return s;
    const kick = Math.max(0, t - B.SPLIT), v = kick / .9; s.mix = t > B.MIX0 ? Math.max(.0001, ss(B.MIX0, B.MIX1, t)) * 1.04 : 0; s.crack = ss(B.CRACK, B.SPLIT, t); s.split = v <= 0 ? 0 : 1 - Math.exp(-5.2 * v) * Math.cos(9.5 * v); if (s.split < .0005) s.split = 0;
    s.tiltY += Math.exp(-4 * kick) * Math.sin(14 * kick) * .018; s.tiltX += Math.exp(-5 * kick) * Math.sin(17 * kick) * .009; return s;
  };
  return { make, pose, blank, look, pathOf, rowsOf, G, T, B, REST, AGAIN, TAIL };
})();`;
const JOIN_JS = String.raw`  // ---- On the page: it takes its place among the page's moving drawings (src/ui/sealMotion.ts), and keeps their rules. ----
  const main = (kit) => {
    const root = document.getElementById("demo"), box = document.getElementById("d-seal"), says = root && root.seal; if (!box || !says) return null;
    const night = matchMedia("(prefers-color-scheme: dark)"), it = { el: box.parentElement, rank: 0 }, p = Plate.blank(), eye = [0, 0], g = { x: 0, y: 0, R: 0, w: 0, h: 0, dpr: 1, hub: .585, hole: .725, small: false }, hand = { size: 1.5, shrt: 1.3, lean: 42, mark: 1, small: false };
    let cv = null, D = null, path = null, colours = null, live = false, o = null, state = "waiting", clock = 99, idle = 0, again = false, swap = 0, terms = "", hole = 0;
    ${/** Where it stands. Measured when the page's size changes, never in a frame. */ ""}
    const place = () => { const w = it.el.clientWidth, small = innerWidth <= 1180; g.w = box.clientWidth; g.h = box.clientHeight; g.x = w / 2 - box.offsetLeft; g.y = w / 2 - box.offsetTop; g.small = hand.small = small; g.R = w * (small ? .392 : .4035); g.hub = small ? .620 : .585; g.hole = small ? .69 : .725; hand.size = small ? (w < 420 ? 1.72 : 1.5) : 1.56; hand.shrt = small ? (w < 420 ? 2.3 : 1.5) : 1.28; hand.lean = small ? (w < 420 ? 45 : 46) : 42; hand.mark = w < 420 ? 0 : 1; if (it.loop) it.loop.go(); };
    const which = () => (o.signatures === "passkey" ? "a" : o.signatures === "pq-passkey" ? "b" : "ab");
    const load = () => { const k = [o.sha, o.asked, o.signatures].join(); if (k !== terms) { terms = k; D.terms(o.sha, o.asked, which()); hole = 0; } if (hole !== g.hole) { hole = g.hole; path = Plate.pathOf(o.sha, which(), hole); } };
    ${/** The page's word is told, with what the engine said. "signing" plays only when it comes after "waiting"; a page that opens on a signed payment shows it as it is. */ ""}
    const told = (n, first) => {
      const was = state; if (first) { o = n; state = n.state === "signing" ? "signed" : n.state; clock = 99; idle = 0; again = false; swap = 0; says.due = true; load(); return; }
      if (n.state === "signed" && was === "signing") n = { ...n, state: "signing" };
      const same = o && [n.sha, n.asked, n.signatures].join() === terms; o = n; if (n.state === was) { if (!same) { if (was === "waiting" && live && !again) swap = .001; else load(); } it.loop.go(); return; }
      if (n.state === "waiting") { again = live; if (!again) load(); idle = 0; } else { again = false; swap = 0; load(); } // after "Start again" the lines it had go first, then the new ones come
      state = n.state; clock = 0; says.due = !(state === "signing" || state === "refused"); it.loop.go();
    };
    const reached = () => { if (says.due) return; says.due = true; if (says.word) says.word(); };
    const fresh = () => { colours = null; it.loop.go(); };
    it.up = () => {
      if (!cv) { const c = document.createElement("canvas"); c.setAttribute("aria-hidden", "true"); const gl = c.getContext("webgl2", { antialias: false, premultipliedAlpha: true, depth: false, alpha: true, failIfMajorPerformanceCaveat: true }); if (!gl) return false; cv = c; box.append(cv); D = Plate.make(cv, gl, kit.program, SHADERS, QUILL); }
      if (!D.ready()) return 0; // the graphics card's driver is at work: the still stands there meanwhile, and the page asks again soon
      kit.guard(it, cv); terms = ""; hole = 0; place(); told(says.now, true); says.told = told; return true;
    };
    it.down = () => { says.told = null; reached(); live = false; delete root.dataset.live; if (cv) kit.drop(cv, D && D.gl); cv = D = null; };
    it.flat = () => { if (cv) it.down(); };
    it.print = (on) => { if (on) delete root.dataset.live; else if (live) root.dataset.live = "1"; cv.hidden = on; };
    it.paint = (dt) => {
      if (!g.R) return false; if (dt > .06) dt = .06; clock += dt; idle += dt; // a late frame delays the story, it never skips a part of it
      if (state === "signing" && clock >= Plate.T.DONE) { state = "signed"; clock = 0; }
      if (state !== "signing" && state !== "refused" || clock >= (state === "signing" ? Plate.T.WORD : Plate.B.SPLIT)) reached();
      const closing = state === "waiting" && again && clock < Plate.AGAIN; if (again && !closing) { again = false; swap = .001; }
      if (swap) { swap += dt; if (swap >= .2) load(); if (swap >= .45) swap = 0; } else if (hole !== g.hole) load();
      if (!colours) colours = Plate.look(PurserSeal.kit.inks()); g.dpr = kit.ratio();
      Plate.pose(p, state, clock, idle, again, path, hand, which() !== "ab"); p.ahead = which() === "a" ? 1 : 0; if (swap) p.blank = swap < .2 ? 1 - swap / .2 : (swap - .2) / .25;
      ${/* The pointer takes the light with it, and the seal a degree. The words stay where they are. */""}
      const swing = kit.follow(eye, kit.pointer.x, -kit.pointer.y, dt), far = Math.hypot(eye[0], eye[1]); if (far > .001) { const pull = state === "signing" ? .25 : 1, d = ((Math.atan2(eye[1], eye[0]) - p.az) % TAU + TAU * 1.5) % TAU - TAU / 2; p.az += Math.max(-.9, Math.min(.9, d)) * Math.min(1, far * 1.2) * .7 * pull; p.tiltX += eye[1] * .040 * pull; p.tiltY += eye[0] * .050 * pull; }
      D.draw(p, g, colours); if (!live) { live = true; root.dataset.live = "1"; }
      return swing || closing || swap > 0 || state === "signing" || state === "waiting" && idle < Plate.REST || state === "refused" && clock < Plate.B.SETTLED;
    };
    const size = new ResizeObserver(place); size.observe(it.el); size.observe(box); new MutationObserver(fresh).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] }); night.addEventListener("change", fresh);
    kit.add(it); return () => it.loop.go();
  };
  if (typeof PurserMotion === "object" && typeof ResizeObserver === "function") PurserMotion.join(main);`;

/** Purser's mark, as the pen carries it on its nib. */
const PEN_QUILL = ["M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z", "M16 8 2 22", "M17.5 15H9M20.2 10.5h-6.7"] as const;
export const PLATE_JS = String.raw`"use strict";
const PurserPlate = (() => {
  const TAU = Math.PI * 2, SHADERS = ${JSON.stringify(PLATE_SHADERS)}, QUILL = ["${PEN_QUILL.join('", "')}"]; // Purser's mark, on the middle and on the nib
${PEN_JS}
${SEAL_JS}
${JOIN_JS}
  return { Plate, Pen };
})();
`;
export const PLATE_BODY = Buffer.from(PLATE_JS);
export const PLATE_SRI = `sha256-${createHash("sha256").update(PLATE_BODY).digest("base64")}`;
/** After the motion's own tag (src/ui/sealMotion.ts motionTag), whose drawings it joins. */
export const plateTag = (): string => `<script src="/assets/${versioned(PLATE_FILE)}" integrity="${PLATE_SRI}" crossorigin="anonymous" defer></script>`;

/** The stills: the same scene, one for each state, theme and width (small: a window of 1180 px or less). Signed and refused have
 *  the families of the signatures that were given, as the drawing has: both, the passkey alone, a post-quantum passkey. */
export const PLATE_KEYS = { ab: "passkey,pq", a: "passkey", b: "pq-passkey" } as const;
const SCENES = [{ state: "waiting", keys: "ab", name: "waiting" }, ...(["signed", "refused"] as const).flatMap((state) => (["ab", "a", "b"] as const).map((keys) => ({ state, keys, name: `${state}-${keys}` })))] as const;
export const PLATE_STILLS = SCENES.flatMap((s) => (["light", "dark"] as const).flatMap((theme) => [false, true].map((small) => ({ ...s, theme, small, file: `plate-${s.name}-${theme}${small ? "-small" : ""}.webp` as VersionedAsset }))));
/** The stills the site serves: Home's example always signs with both signatures (src/redesign/homeDemo.ts), so the pictures of a
 *  payment signed with one alone stay in the repository and out of the site's bundle (24 Dec 2026: 1.7 MB of it). */
export const PLATE_SERVED = PLATE_STILLS.filter((x) => x.keys === "ab");
/** How far a still reaches past the stage's square, in the stage's width: left and right, top, bottom. */
export const STILL_ROOM = { side: .14, top: .14, bottom: .20 } as const;
const vars = (theme: string, small: boolean) => `{ ${PLATE_SERVED.filter((x) => x.theme === theme && x.small === small).map((x) => `--s-${x.name}: url("/assets/${versioned(x.file)}");`).join(" ")} }`;
export const PLATE_CSS = `
${/* The still stands there from the first paint, goes in the same frame as the first drawing, and comes back when that is lost.
   The browser fetches the one it needs; the other two when the visitor has started without a drawing, so that nothing flashes. */ ""}
:root .demo ${vars("light", false)} :root[data-theme="dark"] .demo ${vars("dark", false)}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .demo ${vars("dark", false)} }
@media (max-width: 1180px) { :root .demo ${vars("light", true)} :root[data-theme="dark"] .demo ${vars("dark", true)} }
@media (max-width: 1180px) and (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .demo ${vars("dark", true)} }
.demo { --s-signed: var(--s-signed-ab); --s-refused: var(--s-refused-ab); }
.d-stage::before { content: ""; position: absolute; inset: -14% -14% -20%; background: var(--s-waiting) center / 100% 100% no-repeat; pointer-events: none; }
.demo:is([data-seal="signed"], [data-seal="signing"]) .d-stage::before { background-image: var(--s-signed); } .demo[data-seal="refused"] .d-stage::before { background-image: var(--s-refused); }
.demo:not([data-live], [data-state="idle"]) .d-stage::after { content: ""; position: absolute; width: 1px; height: 1px; opacity: .01; background: var(--s-signed), var(--s-refused); pointer-events: none; }
.demo[data-live] .d-stage::before { background: none; }
${/* The drawing has more room than its square, for the shadow and the pen; it takes no room in the page and no clicks. */ ""}
.d-seal { position: absolute; z-index: 1; inset: -14% calc(-14% - max(0px, (100vw - 1440px) / 2)) -30% -14%; pointer-events: none; } .d-seal canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; } .d-seal canvas[hidden] { display: none; }
@media (max-width: 1180px) { .d-seal { inset: -14% calc(-1 * min(14%, (100vw - 100%) / 2)) -26%; } }
`;
