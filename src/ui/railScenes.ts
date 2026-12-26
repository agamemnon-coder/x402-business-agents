/**
 * Four small scenes with depth (22 Dec 2026, the owner: "maybe we can add 3d or depth"), one family with the seal, the
 * note and the globe: paper, ink and teal, engraved lines, one light from the upper left; red only for a refusal.
 *   airwallex  two sheets that belong together: what the CFO signed carries the left half of the payment's seal, and
 *              Airwallex's own record, drawn from the hash Airwallex returned, the right half. Laid together, every line meets.
 *   alta       an agent's purchases as blocks under its limit, as cars under a height bar; the one over it stays out.
 *   visa       a card made for one purchase: it pays the first slip; a second one comes, refuses it at once, and it goes dull.
 *   t0         a paid bill turns over and is a journal entry, two sides of one amount; it is written in Purser's books and in
 *              T:0's ledger; read back, the bar lies level on both: a month closes only then.
 * Every object stands for a fact of src/redesign/railFacts.ts, handed over as the element's own data; the script holds no
 * figure. The same figures stand beside the scene as text.
 *
 * One WebGL2 drawing for all scenes on a page, whoever is in view, copied to a flat canvas for each: src/ui/sealMotion.ts
 * decides who may draw (at most two drawings on a page), counts the frames and gives the memory back. Each scene plays
 * once, then draws only while the pointer tilts it. Under it lies a still picture of its last frame (scripts/rail-stills.ts):
 * without a script, without WebGL2, with less motion or saved data, that is the scene.
 */
import { createHash } from "node:crypto";
import type { RailFacts } from "../redesign/railFacts.js";
import { versioned, type VersionedAsset } from "./assetVersions.js";
import { SEAL_RINGS_JS } from "./seal.js";

export const RAILS_FILE = "purser-rails.js";
/** A scene's box in CSS pixels; its still picture is twice as fine. */
export const RAIL_BOX = { w: 400, h: 340 } as const;
export const RAIL_STILLS: Readonly<Record<RailFacts["k"], { light: VersionedAsset; dark: VersionedAsset }>> = {
  airwallex: { light: "rail-airwallex-light.webp", dark: "rail-airwallex-dark.webp" },
  alta: { light: "rail-alta-light.webp", dark: "rail-alta-dark.webp" },
  visa: { light: "rail-visa-light.webp", dark: "rail-visa-dark.webp" },
  t0: { light: "rail-t0-light.webp", dark: "rail-t0-dark.webp" },
};
/** What each still picture was made from (railStamp): scripts/rail-stills.ts prints it, and a stale picture fails a test. */
export const RAIL_STILLS_OF: Readonly<Record<RailFacts["k"], string>> = { airwallex: "3b5155b4c599", alta: "5e31558440f6", visa: "981b4ca4726a", t0: "a65b75098ce8" };

/** The words on the objects. No mark of anyone's: names are text. */
const WORDS = {
  airwallex: { yours: "You signed", theirs: "Airwallex's record", signed: "Signed" },
  alta: { word: "Limit", each: "per purchase" },
  visa: { card: "Agent's card", one: "One purchase", test: "Test card", first: "First use", second: "Second use", paid: "Paid", refused: "Refused" },
  t0: { ours: "Purser's books", theirs: "T:0's ledger", entries: "entries", back: "Read back", bill: "Paid bill", debit: "Debit", credit: "Credit", cost: "Cost", bank: "Bank", agrees: "agrees" },
} as const;
function railData(f: RailFacts): Record<string, unknown> {
  if (f.k === "airwallex") return { k: f.k, sha: f.sha, money: `${f.currency} ${f.amount}`, status: f.status, ...WORDS.airwallex };
  if (f.k === "alta") return { k: f.k, limit: f.limit, paid: f.paid, refused: f.refused, unit: f.unit, ...WORDS.alta };
  if (f.k === "t0") return { k: f.k, money: `${f.currency} ${f.amount}`, no: f.bill, count: String(f.entries), month: f.month, ...WORDS.t0 };
  return { k: f.k, money: `${f.currency} ${f.amount}`, last4: f.last4, ...WORDS.visa };
}
export const railStamp = (f: RailFacts): string => createHash("sha256").update(JSON.stringify(railData(f))).digest("hex").slice(0, 12);
const NUMBER = ["no", "one", "two", "three", "four", "five", "six"];
/** What the scene shows, for a reader who cannot see it. */
export function railLabel(f: RailFacts): string {
  if (f.k === "airwallex") return `Two sheets side by side: the ${f.currency} ${f.amount} payment you signed, and Airwallex's own record of it. Each carries one half of a seal drawn from the same fingerprint, ${f.sha.slice(0, 4)} to ${f.sha.slice(-4)}, and every line meets in the middle.`;
  if (f.k === "alta") return `Blocks under a bar at the agent's limit of ${f.limit} ${f.unit} per purchase, a test dollar: ${NUMBER[f.paid.length] ?? f.paid.length} purchases of ${[...new Set(f.paid)].join(" and ")} fit under it and were paid. The purchase of ${f.refused} is too high, and was refused.`;
  if (f.k === "t0") return `Paid bill ${f.bill} becomes a journal entry with two equal sides, ${f.currency} ${f.amount} debit and ${f.currency} ${f.amount} credit, and goes into T:0's ledger. Read back, all ${f.entries} entries agree with Purser's books for ${f.month}, so a bar lies level on both.`;
  return `A test card ending in ${f.last4}, made for one purchase of ${f.currency} ${f.amount}. The first use is paid. The second use is refused, and the card goes dull.`;
}
/** T:0's name with its slashed zero: in Mona Sans a plain 0 there reads as the letter O. `text` is escaped already. */
export const t0Name = (text: string): string => text.replaceAll("T:0", '<span class="t0z">T:0</span>');
export const T0_ZERO_CSS = `.t0z { font-feature-settings: "tnum"; }`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** The one control of a scene, shown once it has played. */
const AGAIN = "Play again", RAIL_NAMES: Record<RailFacts["k"], string> = { airwallex: "Airwallex", alta: "Alta", visa: "Visa", t0: "T:0" };
/** The scene: its still picture, one per theme (lazy, so the browser fetches only the one it shows; `eager` only asks for it first), and its facts for the script. */
export function railSceneHtml(f: RailFacts, opts: { eager?: boolean } = {}): string {
  const img = (theme: "light" | "dark") => `<img class="rs-${theme}" src="/assets/${versioned(RAIL_STILLS[f.k][theme])}" alt="" width="${RAIL_BOX.w * 2}" height="${RAIL_BOX.h * 2}" decoding="async" loading="lazy"${opts.eager ? ' fetchpriority="high"' : ""}>`;
  return `<div class="rs-w"><div class="rs" data-rail="${f.k}" data-rec="${esc(f.rec)}" data-facts="${esc(JSON.stringify(railData(f)))}" role="img" aria-label="${esc(railLabel(f))}">${img("light")}${img("dark")}</div><button type="button" class="rs-again" aria-label="${AGAIN}: ${RAIL_NAMES[f.k]}" hidden>${AGAIN}</button></div>`;
}

export const RAILS_CSS = `
.rs { position: relative; aspect-ratio: ${RAIL_BOX.w} / ${RAIL_BOX.h}; width: 100%; }
${/* What comes in from the side fades in, and no shadow ends in a straight cut. */ ""}
.rs > * { position: absolute; inset: 0; width: 100%; height: 100%; mask: linear-gradient(90deg, transparent, #000 5% 95%, transparent), linear-gradient(transparent, #000 4% 95%, transparent); mask-composite: intersect; } .rs > img { object-fit: contain; }
.rs-dark { display: none; } :root[data-theme="dark"] .rs-dark { display: block; } :root[data-theme="dark"] .rs-light { display: none; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .rs-dark { display: block; } :root:not([data-theme="light"]) .rs-light { display: none; } }
.rs-w { position: relative; } .rs-again { position: absolute; right: 0; bottom: 0; min-height: 44px; padding: 0; border: 0; background: none; font: 560 16px/1.4 var(--font); color: var(--text); text-decoration: underline; text-underline-offset: 4px; cursor: pointer; } .rs-again[hidden] { display: none; }
.rs canvas { opacity: 0; transition: opacity .36s cubic-bezier(.45, 0, .2, 1); } .rs.rs-on canvas { opacity: 1; } .rs.rs-on > img { visibility: hidden; }
`;

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 p; layout(location=1) in vec4 n; uniform mat4 M, VP; uniform vec2 size; out vec3 wp, wn; out vec2 uv, kind;
void main() { vec4 w = M * vec4(p, 1.); wp = w.xyz; wn = mat3(M) * n.xyz; uv = vec2(p.x, -p.y) / size + .5; kind = vec2(n.w, p.z); gl_Position = VP * w; }`;
const FS = `#version 300 es
precision highp float;
in vec3 wp, wn; in vec2 uv, kind; out vec4 o;
uniform sampler2D lines, words; uniform vec3 eye, body, edge, core, inks[4], print, stampc, bad; uniform vec4 box[8]; uniform mat4 inv[8]; uniform int boxes, self;
uniform vec2 port; uniform float dark, dull, engr, shown, lit, stamp, shift, floorA, red, curve, thick;
const vec3 L = vec3(-.4203, .6004, .6804);
vec3 pal(float a) { a = fract(a) * 4.; int i = int(a); return mix(inks[i], inks[(i + 1) % 4], smoothstep(0., 1., fract(a))); }
${/* How much of the light the other objects leave: each is a rounded slab, and its shadow is softer the further it falls. */""}
float light(vec3 at) {
  float s = 1.;
  for (int i = 0; i < boxes; i++) {
    if (i == self) continue; vec3 a = (inv[i] * vec4(at, 1.)).xyz, d = mat3(inv[i]) * L; vec4 b = box[i];
    ${/* A sheet casts from its middle; a block from five depths. */""}
    bool sheet = b.z < .04;
    for (int j = 0; j < (sheet ? 1 : 5); j++) {
      float z = sheet ? 0. : b.z * float(j - 2) * .5, t = abs(d.z) < 1e-4 ? -1. : (z - a.z) / d.z; if (t < .004) continue;
      vec2 q = abs(a.xy + d.xy * t) - b.xy + b.w; float e = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - b.w, soft = .012 + .16 * t;
      s = min(s, smoothstep(-soft, soft, e));
    }
  }
  return s;
}
void main() {
  if (floorA > 0.) { vec2 e = min(gl_FragCoord.xy, port - gl_FragCoord.xy) / port; float a = (1. - light(wp)) * floorA * smoothstep(1., .55, length(wp.xz * vec2(.34, .42))) * smoothstep(0., .14, min(e.x, e.y)); o = vec4(mix(vec3(.043, .11, .173), vec3(0.), dark) * a, a); return; }
  vec3 n = normalize(wn), v = normalize(eye - wp); float ir = n.x * 1.15 + n.y * .8, ink = 0., left = light(wp + n * .01); vec3 k;
  if (kind.x < .5) {
    vec4 m = texture(lines, uv), t = texture(words, uv); float bar = m.g * step(uv.x, shown); k = mix(body, pal(uv.x * .8 + shift + ir), m.r * engr);
    ${/* Half a seal: printed towards the seam, and in its bright inks where it is signed, or where it has met its other half. */""}
    k = mix(k, mix(print, pal(uv.y * .85 + shift), lit), bar); k = mix(k, t.rgb / max(t.a, .001), t.a);
    float s = m.b * stamp; k = mix(k, stampc, s); ink = max(max(t.a, bar), s); n = normalize(n + vec3((uv.x - .5) * curve, (.5 - uv.y) * curve, 0.));
  } else k = mix(edge, core, (1. - smoothstep(.10, .16, abs(kind.y) / thick)) * (1. - step(1.5, kind.x)));
  k = mix(k, bad, red * (kind.x < .5 ? .10 : .55)); k = mix(k, mix(vec3(dot(k, vec3(.30, .59, .11))), vec3(.52, .57, .61), .42), dull);
  float df = max(dot(n, L), 0.) * mix(.45, 1., left), sp = pow(max(dot(n, normalize(L + v)), 0.), 38.) * (1. - dull) * left;
  k *= mix(mix(.66, .56, dark) + mix(.50, .62, dark) * df, 1., ink * .55) * mix(vec3(.93, .985, 1.03), vec3(1.), max(df, ink)); k += sp * mix(vec3(.20), vec3(.16, .20, .24), dark); o = vec4(k, 1.);
}`;

export const RAILS_JS = String.raw`"use strict";
(() => {
  const VS = ${JSON.stringify(VS)}, FS = ${JSON.stringify(FS)}, FONT = '"Mona Sans", Inter, system-ui, sans-serif';
  const LIGHT = { paper: "#fdfefe", side: "#fdfefe", edge: "#ccd8dc", ink: "#0b1c2c", soft: "#46596a", card: "#0b1c2c", cardEdge: "#24394d", cardInk: "#ffffff", cardSoft: "#a9bccb", cardInks: ["#2fd0c0", "#7d95ff", "#b184ff", "#ff6fb0"], inks: ["#007f78", "#1f3fd6", "#7429cf", "#cc1f73"], sealInks: ["#1f3fd6", "#7429cf", "#cc1f73", "#7429cf"], teal: "#007f78", bad: "#d1320a", core: "#2fd0c0", bar: "#0b1c2c", barInk: "#ffffff" };
  const DARK = { paper: "#142b40", side: "#1f3f5c", edge: "#31506b", ink: "#eef4f6", soft: "#a5b8c5", card: "#e6eef0", cardEdge: "#b9c9cf", cardInk: "#0b1c2c", cardSoft: "#46596a", cardInks: ["#007f78", "#1f3fd6", "#7429cf", "#cc1f73"], inks: ["#2fd0c0", "#7d95ff", "#b184ff", "#ff6fb0"], sealInks: ["#7d95ff", "#b184ff", "#ff6fb0", "#b184ff"], teal: "#3fd0bf", bad: "#ff7a52", core: "#007f78", bar: "#e6eef0", barInk: "#0b1c2c" };
  const night = matchMedia("(prefers-color-scheme: dark)"), isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === "dark" : night.matches; };
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255), RAD = Math.PI / 180;

  ${/* ---- Matrices, column by column, and one mesh: a slab with round corners and a small bevel that catches the light ---- */""}

  ${/* A frame asks for some thirty matrices: they come from one ring of them, so that nothing is left behind to be cleared away. */""}
  const ring16 = Array.from({ length: 96 }, () => new Float32Array(16)); let turn16 = 0; const m16 = () => ring16[turn16 = (turn16 + 1) % 96];
  const mul = (a, b) => { const o = m16(); for (let c = 0; c < 16; c += 4) for (let r = 0; r < 4; r++) o[c + r] = a[r] * b[c] + a[4 + r] * b[c + 1] + a[8 + r] * b[c + 2] + a[12 + r] * b[c + 3]; return o; };
  const at = (x, y, z, rx = 0, ry = 0, rz = 0) => {
    const a = Math.cos(rx * RAD), b = Math.cos(ry * RAD), c = Math.cos(rz * RAD), d = Math.sin(rx * RAD), e = Math.sin(ry * RAD), f = Math.sin(rz * RAD), o = m16();
    o[0] = b * c; o[1] = d * e * c + a * f; o[2] = -a * e * c + d * f; o[3] = 0; o[4] = -b * f; o[5] = -d * e * f + a * c; o[6] = a * e * f + d * c; o[7] = 0; o[8] = e; o[9] = -d * b; o[10] = a * b; o[11] = 0; o[12] = x; o[13] = y; o[14] = z; o[15] = 1; return o;
  };
  ${/** The inverse of a turn and a move. */ ""}
  const undo = (m, o = m16()) => { for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) o[j * 4 + i] = m[i * 4 + j]; o[i * 4 + 3] = 0; o[12 + i] = -(m[i * 4] * m[12] + m[i * 4 + 1] * m[13] + m[i * 4 + 2] * m[14]); } o[15] = 1; return o; };
  const slab = (gl, w, h, d, r, b = Math.min(.018, d * .4)) => {
    const v = [], ix = [], round = [], C = 7, B = 3;
    for (let q = 0; q < 4; q++) for (let j = 0; j <= C; j++) { const a = (q + j / C) * Math.PI / 2; round.push([(q === 0 || q === 3 ? 1 : -1) * (w / 2 - r), (q < 2 ? 1 : -1) * (h / 2 - r), Math.cos(a), Math.sin(a)]); }
    const N = round.length, ring = (off, z, nx, nz, kind) => { const s = v.length / 7; for (const [x, y, c, e] of round) v.push(x + c * (r - off), y + e * (r - off), z, c * nx, e * nx, nz, kind); return s; };
    const cap = (z, nz, kind) => { const m = v.length / 7; v.push(0, 0, z, 0, 0, nz, kind); const s = ring(b, z, 0, nz, kind); for (let i = 0; i < N; i++) { const a = s + i, c = s + (i + 1) % N; ix.push(m, ...(nz > 0 ? [a, c] : [c, a])); } };
    cap(d / 2, 1, 0); let last = -1;
    for (const side of [1, -1]) for (let i = 0; i <= B; i++) {
      const a = (side > 0 ? i : B - i) / B * Math.PI / 2, s = ring(b * (1 - Math.sin(a)), side * (d / 2 - b * (1 - Math.cos(a))), Math.sin(a), side * Math.cos(a), 1);
      if (last >= 0) for (let q = 0; q < N; q++) { const j = (q + 1) % N; ix.push(last + q, s + q, last + j, last + j, s + q, s + j); } last = s;
    }
    cap(-d / 2, -1, 2);
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW); gl.bindVertexArray(null);
    return { vao, n: ix.length, size: [w, h], box: [w / 2, h / 2, d / 2, r], d };
  };

  ${/* ---- What is printed on a face: a plate for the lines (red the engraving, green the fingerprint, blue the stamp), and the words ---- */""}

  ${/** Kept as a recipe (a job in parts where it is long) and printed later, a part a frame, as fine as it is shown (px dots to a unit, never more than it needs). */ ""}
  const face = (w, h, px, draw) => ({ w, h, px, draw });
  const plate = ({ w, h, px: most, draw }, px) => {
    px = Math.min(px, most); const mk = () => { const c = document.createElement("canvas"); c.width = Math.round(w * px); c.height = Math.round(h * px); const g = c.getContext("2d", { willReadFrequently: true }); g.scale(px, px); return [c, g]; }, [lines, l] = mk(), [words, t] = mk();
    l.fillStyle = "#000"; l.fillRect(0, 0, w, h); l.globalCompositeOperation = "lighter"; l.lineCap = "round"; const job = draw(l, t); return { lines, words, l, job: job && job.next ? job : null };
  };
  ${/* Canvas type is set in whole pixels: the letters are drawn at a hundred times their size on a ground a hundred times smaller. */""}
  const say = (g, s, x, y, size, color, { weight = 640, align = "left", wide = false } = {}) => { g.save(); g.translate(x, y); g.scale(.01, .01); g.font = weight + " " + size * 100 + "px " + FONT; if ("fontStretch" in g) g.fontStretch = wide ? "expanded" : "normal"; g.fillStyle = color; g.textAlign = align; g.fillText(s, 0, 0); const w = g.measureText(s).width / 100; g.restore(); return w; };
  ${/** T:0's zero gets its slash: in this typeface a plain 0 beside a colon reads as the letter O. */ ""}
  const slash = (g, x, y, size, color, o) => { const a = say(g, "T:", -99, -99, size, color, o), b = say(g, "0", -99, -99, size, color, o), m = x + a + b / 2; g.strokeStyle = color; g.lineWidth = size * .075; g.lineCap = "butt"; g.beginPath(); g.moveTo(m - size * .12, y - size * .24); g.lineTo(m + size * .12, y - size * .47); g.stroke(); };
  const wave = (g, x0, x1, lw, f, steps = 60) => { g.strokeStyle = "#f00"; g.lineWidth = lw; g.beginPath(); for (let j = 0; j <= steps; j++) g.lineTo(x0 + (x1 - x0) * j / steps, f(j / steps)); g.stroke(); };
  ${/** A banknote's ribbon: many threads of one wave, each a step further on. */ ""}
  const ribbon = (g, x0, x1, y, tall, n, waves, lw) => { for (let i = 0; i < n; i++) { const f = i / n * Math.PI * 2; wave(g, x0, x1, lw, (u) => y + tall * (.30 + .70 * Math.sin(u * Math.PI * 1.5 + .5) ** 2) * Math.sin(u * Math.PI * 2 * waves + f) * Math.cos(f * .5 + u * 2.4), 160); } };
  const sign = (g, ok, x, y, s, color, lw) => { g.strokeStyle = color; g.lineWidth = lw; g.lineCap = g.lineJoin = "round"; g.beginPath(); if (ok) { g.moveTo(x - s, y + s * .05); g.lineTo(x - s * .25, y + s * .75); g.lineTo(x + s, y - s * .7); } else { g.moveTo(x - s * .75, y - s * .75); g.lineTo(x + s * .75, y + s * .75); g.moveTo(x + s * .75, y - s * .75); g.lineTo(x - s * .75, y + s * .75); } g.stroke(); };
  ${/** The result, stamped on a slip: a sign and its word. */ ""}
  const stamped = (g, word, ok, x, y, size) => { const tw = say(g, word, -99, -99, size, "#00f", { weight: 720 }), W = tw + size * 2.35, H = size * 1.85; g.save(); g.translate(x, y); g.rotate(-.07); g.strokeStyle = "#00f"; g.lineWidth = size * .13; g.beginPath(); g.roundRect(-W / 2, -H / 2, W, H, size * .42); g.stroke(); sign(g, ok, -W / 2 + size * 1.02, 0, size * .36, "#00f", size * .17); say(g, word, -W / 2 + size * 1.68, size * .35, size, "#00f", { weight: 720 }); g.restore(); };

  ${/* ---- The scenes: objects made once, and where they stand at a moment. About 3 units from top to bottom ---- */""}

  const TAU = Math.PI * 2;
${SEAL_RINGS_JS}
  const clamp = (v) => Math.max(0, Math.min(1, v)), seg = (t, a, b) => clamp((t - a) / (b - a)), io = (v) => (v < .5 ? 4 * v * v * v : 1 - (-2 * v + 2) ** 3 / 2), out = (v) => 1 - (1 - v) ** 3, mix = (a, b, k) => a + (b - a) * k, spring = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : 1 - Math.exp(-6 * v) * Math.cos(13 * v));
  const SCENES = {
    airwallex: (gl, F, P) => {
      ${/* Each sheet is half of an open book: its words on the outside, its half of the seal at the seam. A small seal carries every second line, as the flat one does. */""}
      const W = 1.62, H = 2.06, X0 = .17, Y = 1.25, R = .80, SEAM = -.30, list = rings(bytes(F.sha), "a");
      const half = function* (g, x) { g.strokeStyle = "#0f0"; g.lineWidth = .0058; for (const r of list) { const line = tracer(r, 1440); for (let i = 0; i < r.lines; i += 2) { const p = line(i); g.beginPath(); for (let k = 0; k < p.length; k += 2) g.lineTo(x + R * p[k], Y + R * p[k + 1]); g.stroke(); if (i % 8 === 6) yield; } } };
      const sheet = (left, title, word) => { const x = left ? X0 : W - X0, align = left ? "left" : "right"; return face(W, H, 520, function* (l, t) {
        ribbon(l, -.1, W + .1, H * .93, .10, 9, 4, .006); yield* half(l, left ? W : 0); say(t, title, x, .28, .128, P.ink, { weight: 700, align }); say(t, F.money, x, .51, .17, P.ink, { weight: 740, wide: true, align }); say(t, F.sha.slice(0, 4) + " … " + F.sha.slice(-4), x, .68, .10, P.soft, { weight: 560, align }); stamped(l, word, true, left ? .50 : W - .44, 1.76, .118); }); };
      const base = { mesh: slab(gl, W, H, .035, .07), body: P.paper, edge: P.edge, engr: .34, curve: .4, stampc: P.teal, inks: P.sealInks }, mine = { ...base, art: sheet(true, F.yours, F.signed) }, theirs = { ...base, art: sheet(false, F.theirs, F.status) };
      ${/* A page of the book, by its edge at the seam: how far it stands off, and how far it is open. */""}
      const page = (side, x, y, z, open) => { const a = open * RAD; return at(x + side * W / 2 * Math.cos(a), y, SEAM + z + W / 2 * Math.sin(a), -3, -side * open); };
      return { end: 3.9, need: [3.5, 2.8], view: [7, -13, -.06], floor: -1.2, items: [mine, theirs], at: (t) => {
        const a = out(seg(t, 0, .9)), come = io(seg(t, 1.35, 2.35)), hit = seg(t, 2.35, 2.95), press = .022 * Math.sin(hit * 12) * (1 - hit) ** 2;
        mine.M = page(-1, -press, -.05 - (1 - a) * .14, 0, 9 + (1 - a) * 12); mine.shown = mix(.5, 1.01, io(seg(t, .45, 1.35))); mine.lit = 1; mine.stamp = seg(t, 1.2, 1.4);
        theirs.off = come <= 0; theirs.M = page(1, (1 - come) * 1.9 + press, -.05, (1 - come) * -.5, 9 + (1 - come) * 16); theirs.shown = 1.01; theirs.lit = io(seg(t, 2.3, 2.9)); theirs.stamp = seg(t, 3.05, 3.25);
      } };
    },
    alta: (gl, F, P) => {
      const SC = 1.02 / Number(F.limit), S = .60, GAP = .70, n = F.paid.length, tops = F.paid.map((a) => Number(a) * SC), tall = Number(F.refused) * SC, roof = Number(F.limit) * SC + .02, len = GAP * n + .06, x0 = -.52, FL = -1, BASE = .10, on = FL + BASE, plain = (c) => ({ body: c, edge: c });
      const block = (amount, h, ok) => ({ mesh: slab(gl, S, h, S, .045, .02), h, body: P.paper, edge: P.side, engr: .26, art: face(S, h, 520, (l, t) => { for (let i = 1; i < h / .075; i++) wave(l, 0, S, .01, (u) => i * .075 + .012 * Math.sin(u * 9 + i)); say(t, amount, S / 2, h / 2 - .07, .205, ok ? P.ink : P.bad, { weight: 740, align: "center", wide: true }); say(t, F.unit, S / 2, h / 2 + .055, .10, ok ? P.soft : P.bad, { weight: 600, align: "center" }); sign(t, ok, S / 2, h / 2 + .21, .075, ok ? P.teal : P.bad, .036); }) });
      const blocks = F.paid.map((a, i) => block(a, tops[i], true)), over = block(F.refused, tall, false), bar = { mesh: slab(gl, len, .24, .84, .04, .02), ...plain(P.bar), art: face(len, .24, 420, (l, t) => { const u = say(t, F.word + " " + F.limit + " " + F.unit, .12, .172, .155, P.barInk, { weight: 680, wide: true }); say(t, F.each, .12 + u + .05, .172, .155, P.barInk, { weight: 460 }); }) }, chain = { mesh: slab(gl, len, BASE, .84, .04, .02), ...plain(P.teal) }, posts = [-1, 1].map((q) => ({ mesh: slab(gl, .06, roof, .06, .02, .008), ...plain(P.bar), x: x0 + q * (len / 2 - .05) }));
      return { end: 4, need: [3.9, 2.55], view: [13, -27, -.2], floor: FL, items: [chain, ...posts, ...blocks, over, bar], at: (t) => {
        const hit = seg(t, 2.45, 3.1); chain.M = at(x0, FL + BASE / 2, 0); bar.M = at(x0, on + roof + .12 + .012 * Math.sin(hit * 25) * (1 - hit), 0); for (const p of posts) p.M = at(p.x, on + roof / 2, -.37);
        blocks.forEach((b, i) => { const k = out(seg(t, i * .28, i * .28 + .95)); b.off = k <= 0; b.M = at(mix(2.9, x0 - len / 2 + .05 + S / 2 + i * GAP, k), on + b.h / 2, 0); });
        ${/* Too high: it comes up to the bar, knocks, and stays off the chain. */""}
        const come = io(seg(t, 1.5, 2.45)), back = spring(seg(t, 2.45, 3.7)); over.off = come <= 0; over.red = seg(t, 2.45, 2.75); over.M = at(mix(3.6, x0 + len / 2 + S / 2 + .015, come) + back * .16, FL + tall / 2 + .02 + .01 * back, .06 * back, 0, -7 * back, -3.2 * back);
      } };
    },
    visa: (gl, F, P) => {
      const W = 1.98, H = 1.248, w = 1.26, h = 1.5, FL = -1.36, sy = .34;
      const slip = (title, word, ok) => ({ mesh: paper, body: P.paper, edge: P.edge, engr: .42, curve: .4, stampc: ok ? P.teal : P.bad, art: face(w, h, 460, (l, t) => { say(t, title, .13, .25, .125, P.soft, { weight: 600 }); say(t, F.money, .13, .47, .158, P.ink, { weight: 740, wide: true }); for (let i = 0; i < 7; i++) wave(l, .13, w - .13, .007, (u) => 1.12 + i * .045 + .012 * Math.sin(u * 14 + i * .8)); stamped(l, word, ok, w / 2, .80, .145); }) });
      const paper = slab(gl, w, h, .03, .05), one = slip(F.first, F.paid, true), two = slip(F.second, F.refused, false), card = { mesh: slab(gl, W, H, .062, .10, .02), body: P.card, edge: P.cardEdge, core: P.core, inks: P.cardInks, engr: .62, curve: .9, art: face(W, H, 560, (l, t) => {
        ribbon(l, -.05, W + .05, H * .50, .36, 26, 3, .0075); say(t, F.card, .15, .25, .125, P.cardInk, { weight: 700, wide: true }); say(t, F.one, W - .15, .245, .10, P.cardSoft, { weight: 560, align: "right" });
        ${/* The chip, as an engraver would cut it. */""}
        t.strokeStyle = P.cardInk; t.lineWidth = .012; t.beginPath(); t.roundRect(.15, .42, .27, .21, .045); for (const y of [.49, .56]) { t.moveTo(.15, y); t.lineTo(.24, y); t.moveTo(.33, y); t.lineTo(.42, y); } t.roundRect(.24, .455, .09, .14, .02); t.stroke();
        say(t, F.money, .15, .94, .235, P.cardInk, { weight: 740, wide: true }); say(t, F.test, .15, 1.12, .105, P.cardSoft, { weight: 560 }); say(t, "•••• " + F.last4, W - .15, 1.12, .115, P.cardInk, { align: "right" }); }) };
      return { end: 3.7, need: [3.35, 3.1], view: [8, -20, -.2], floor: FL, items: [one, two, card], at: (t) => {
        ${/* The second slip comes with the second use, and refuses it within the same second. */""}
        const ask = out(seg(t, 1.85, 2.4)); two.off = ask <= 0; one.M = at(-.76, sy, -.62, -5, 7); two.M = at(mix(2.7, .80, ask), sy, -.62, -5, -3 - 14 * (1 - ask)); one.stamp = seg(t, 1.4, 1.6); two.stamp = seg(t, 2.6, 2.75);
        const turn = out(seg(t, 0, 1.05)), a = io(seg(t, .9, 1.4)), b = io(seg(t, 1.95, 2.55)), c = spring(seg(t, 2.55, 3.65)), hop = Math.sin(b * Math.PI);
        card.M = at(mix(mix(-.62 * a, .74, b), .06, c), mix(-.50, -.60, c), mix(.62 - .55 * a + .44 * hop, .74, c), -9 - 3 * c, mix(-250, 4, turn) + 9 * hop - 2 * c, -3.5 * c); card.dull = seg(t, 2.65, 3.2);
      } };
    },
    t0: (gl, F, P) => {
      const W = 1.2, H = 1.42, D = .5, w = 1.06, h = .60, FL = -1.3, X = .70, Z = -.55, top = FL + H, rows = (l, from, to) => { for (let y = from; y < to; y += .05) wave(l, .12, W - .12, .007, () => y, 2); };
      const ledger = (title, draw) => ({ mesh: book, body: P.paper, edge: P.edge, engr: .30, curve: .3, art: face(W, H, 480, (l, t) => { say(t, title, .12, .24, .122, P.ink, { weight: 700, wide: true }); if (title.startsWith("T:0")) slash(t, .12, .24, .122, P.ink, { weight: 700, wide: true }); say(t, F.count + " " + F.entries, .12, .41, .10, P.soft, { weight: 560 }); rows(l, .54, H - .08); if (draw) draw(l); }) });
      const book = slab(gl, W, H, D, .05, .02), side = slab(gl, w, h, .04, .05), line = slab(gl, .98, .27, .024, .035), sheet = { body: P.paper, edge: P.edge, engr: .5, curve: .5 };
      const half = (title, what, ink) => ({ ...sheet, mesh: side, art: face(w, h, 520, (l, t) => { wave(l, .1, w - .1, .008, (u) => .52 + .012 * Math.sin(u * 14)); say(t, title, .10, .19, .112, ink, { weight: 700 }); say(t, what, w - .10, .19, .10, P.soft, { weight: 560, align: "right" }); say(t, F.money, .10, .42, .128, P.ink, { weight: 740, wide: true }); }) });
      const ours = ledger(F.ours), theirs = ledger(F.theirs, (l) => { l.globalCompositeOperation = "source-over"; l.fillStyle = "#000"; l.fillRect(.18, .78, .84, .27); l.globalCompositeOperation = "lighter"; stamped(l, F.back, true, W / 2, .915, .112); }), a = half(F.debit, F.cost, P.teal), b = half(F.credit, F.bank, P.ink), bill = { ...sheet, mesh: side, art: face(w, h, 520, (l, t) => { say(t, F.bill, .10, .19, .105, P.soft, { weight: 600 }); say(t, F.no, .10, .40, .136, P.ink, { weight: 740, wide: true }); wave(l, .1, w - .1, .008, (u) => .50 + .012 * Math.sin(u * 14)); }) };
      const entry = () => ({ body: P.side, edge: P.edge, mesh: line, art: face(.98, .27, 460, (l, t) => say(t, F.money, .09, .185, .132, P.ink, { weight: 740, wide: true })) }), entries = [entry(), entry()];
      const bar = { mesh: slab(gl, 2 * X + W + .1, .22, .62, .04, .02), body: P.bar, edge: P.bar, art: face(2 * X + W + .1, .22, 420, (l, t) => { say(t, F.month + " " + F.agrees, .12, .158, .135, P.barInk, { weight: 680, wide: true }); sign(t, true, 2 * X + W - .10, .11, .055, P.core, .03); }) };
      return { end: 4.3, need: [3.5, 2.95], view: [11, -21, -.30], floor: FL, items: [ours, theirs, ...entries, bill, a, b, bar], at: (t) => {
        const turn = out(seg(t, 0, .9)), open = io(seg(t, .85, 1.6)), y = FL + h / 2 + .02 + .10 * Math.sin(open * Math.PI); ours.M = at(-X, FL + H / 2, Z); theirs.M = at(X, FL + H / 2, Z); theirs.stamp = seg(t, 2.95, 3.15);
        ${/* The bill turns over like a leaf: on its other side is the entry. The leaf is swapped where it stands edge on, so no blank back is seen. */""}
        const flip = open >= .5, EDGE = 69; bill.off = flip; a.off = b.off = !flip; bill.M = at((1 - turn) * -.8, y, .78, -8, -2 * EDGE * open + (1 - turn) * 12);
        const apart = out(seg(t, 1.4, 1.95)), ry = (180 - EDGE) * 2 * (1 - open); a.M = at(-.56 * apart, y, .78, -8, ry); b.M = at(.56 * apart, y, .78 - .05 * (1 - apart), -8, ry);
        ${/* It is written in both ledgers, under their names: it comes from the front, low, and stays on the page. */""}
        entries.forEach((c, i) => { const k = io(seg(t, 1.9 + i * .25, 2.7 + i * .25)), q = i ? 1 : -1; c.off = k <= 0; c.M = at(mix(q * .56, q * X, k), mix(FL + .42, top - .62, k), mix(.70, Z + D / 2 + .014, k), -8 * (1 - k)); });
        const fall = spring(seg(t, 3.15, 4.1)), here = seg(t, 3.05, 3.15); bar.off = here <= 0; bar.M = at(0, top + .11 + Math.abs(1 - fall) * .5, Z + .02, 0, 0, (1 - fall) * 5);
      } };
    },
  };

  ${/* ---- One drawing for all of them, copied to a flat canvas in each scene's box ---- */""}

  const main = (kit) => {
    const all = [...document.querySelectorAll(".rs[data-rail]")].map((el) => ({ el, size: kit.sizer(el), F: JSON.parse(el.dataset.facts), t: 0, share: 0, seen: false, near: false })); if (!all.length) return;
    const it = { el: (all.length > 1 && all[0].el.closest("section")) || all[0].el, rank: 4 }, eye = [0, 0]; let gl = null, cv = null, prog = null, ground = null, blank = null, theme = null, ready = false;
    const texture = (c) => { const t = gl.createTexture(), fine = gl.getExtension("EXT_texture_filter_anisotropic"); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, w, gl.CLAMP_TO_EDGE); if (fine) gl.texParameterf(gl.TEXTURE_2D, fine.TEXTURE_MAX_ANISOTROPY_EXT, 8); return t; };
    const print = (art, px) => { const p = plate(art, px); while (p.job && !p.job.next().done); return [texture(p.lines), texture(p.words)]; };
    ${/** The colours of an object as the graphics card takes them, reckoned once. */ ""}
    const colours = (o, P) => { o.k = { inks: Float32Array.from((o.inks || P.inks).flatMap(rgb)), body: rgb(o.body), edge: rgb(o.edge), core: rgb(o.core || o.edge), print: rgb(P.soft), stampc: rgb(o.stampc || P.teal) }; };
    const forget = (s) => { if (s.set) for (const o of s.set.items) if (o.tex !== blank) for (const x of o.tex || [o.line]) if (x) gl.deleteTexture(x); s.set = null; };
    ${/** The other colours: the still picture in them stands there until the scene is printed again. */ ""}
    const recolour = () => { theme = isDark(); for (const s of all) { forget(s); s.el.classList.remove("rs-on"); s.drawn = false; } };
    ${/** One piece of work for one frame, and only for a scene that is near: its objects, or a part of one printed face. True while there is more. */ ""}
    const prepare = () => {
      const s = all.find((x) => (x.seen || x.near) && !(x.set && x.set.whole)); if (!s) return false;
      if (!s.set) { s.P = theme ? DARK : LIGHT; s.set = SCENES[s.F.k](gl, s.F, s.P); s.set.whole = false; for (const o of s.set.items) colours(o, s.P); s.bad = rgb(s.P.bad); return true; }
      ${/* A face takes three turns: it is drawn, then its lines go to the graphics card, then its words. */""}
      const o = s.set.items.find((x) => !x.tex); if (o && !o.art) o.tex = blank; else if (o && !o.half) o.half = plate(o.art, s.size().w * kit.ratio() / s.set.need[0] * 1.3); else if (o && o.half.job) { if (o.half.job.next().done) o.half.job = null; o.half.l.getImageData(0, 0, 1, 1); } else if (o && !o.line) o.line = texture(o.half.lines); else if (o) { o.tex = [o.line, texture(o.half.words)]; o.half = null; } s.set.whole = s.set.items.every((x) => x.tex); return true;
    };
    ${/** Before the section is on screen there are no frames to work in: the same pieces, between other work. */ ""}
    let waiting = false; const ahead = () => { if (waiting) return; waiting = true; const f = () => { waiting = false; if (ready && !it.seen && prepare()) ahead(); }; if (typeof requestIdleCallback === "function") requestIdleCallback(f, { timeout: 60 }); else setTimeout(f, 16); };
    ${/** Every uniform is sent only when it is another one than the last time. */ ""}
    let sent = {}; const one = (n, v) => { if (sent[n] !== v) gl.uniform1f(prog.u(n), sent[n] = v); }, whole = (n, v) => { if (sent[n] !== v) gl.uniform1i(prog.u(n), sent[n] = v); }, three = (n, v) => { if (sent[n] !== v) gl.uniform3fv(prog.u(n), sent[n] = v); };
    const boxes = new Float32Array(32), turned = new Float32Array(128), cast = [], proj = new Float32Array(16), LOOKS = ["dull", "engr", "shown", "lit", "stamp", "red", "curve"], INKS = ["inks", "body", "edge", "core", "print", "stampc"];
    const put = (o, M) => { gl.uniformMatrix4fv(prog.u("M"), false, M); gl.bindVertexArray(o.vao); gl.drawElements(gl.TRIANGLES, o.n, gl.UNSIGNED_SHORT, 0); };
    const paint = (s, tilt) => {
      const { w, h } = s.size(), k = kit.ratio(), W = Math.round(w * k), H = Math.round(h * k), S = s.set, u = prog.u; if (!w) return;
      ${/* Nothing of it moved since the last time: that picture still stands. */""}
      if (s.drawn && s.wasT === s.t && s.wasX === tilt[0] && s.wasY === tilt[1] && s.flat.width === W && s.flat.height === H) return; s.wasT = s.t; s.wasX = tilt[0]; s.wasY = tilt[1];
      if (cv.width < W || cv.height < H) { cv.width = Math.max(cv.width, W); cv.height = Math.max(cv.height, H); } gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); S.at(s.t);
      ${/* The eye: far enough that all of it fits, turned a little by the pointer. */""}
      const f = 1 / Math.tan(12 * RAD), far = Math.max(S.need[1], S.need[0] * h / w) / 2 * f, view = mul(at(0, 0, -far), mul(at(0, 0, 0, S.view[0] + tilt[1] * 5), mul(at(0, 0, 0, 0, S.view[1] + tilt[0] * 9), at(0, -S.view[2], 0)))), near = far - 4, end = far + 5, inv = undo(view); cast.length = 0; for (const o of S.items) if (!o.off && !o.noShadow) cast.push(o); while (cast.length > 8) cast.shift(); cast.forEach((o, i) => { boxes.set(o.mesh.box, i * 4); turned.set(undo(o.M), i * 16); });
      proj[0] = f * h / w; proj[5] = f; proj[10] = (end + near) / (near - end); proj[11] = -1; proj[14] = 2 * end * near / (near - end); const VP = mul(proj, view);
      gl.useProgram(prog.p); gl.enable(gl.CULL_FACE); whole("lines", 0); whole("words", 1); gl.uniformMatrix4fv(u("VP"), false, VP); gl.uniform3f(u("eye"), inv[12], inv[13], inv[14]); whole("boxes", cast.length); gl.uniform4fv(u("box"), boxes); gl.uniformMatrix4fv(u("inv"), false, turned); one("dark", theme ? 1 : 0); gl.uniform2f(u("port"), W, H); three("bad", s.bad); one("shift", tilt[0] * .12 + .05);
      ${/* The ground takes only their shadows. */""}
      gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); whole("self", -1); one("floorA", theme ? .55 : .26); put(ground, at(0, S.floor, 0, -90)); one("floorA", 0); gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      for (const o of S.items) {
        if (o.off) continue; for (let i = 0; i < 2; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, o.tex[i]); } whole("self", cast.indexOf(o)); gl.uniform2f(u("size"), o.mesh.size[0], o.mesh.size[1]); one("thick", o.mesh.d);
        for (const n of LOOKS) one(n, o[n] || 0); for (const n of INKS) three(n, o.k[n]);
        put(o.mesh, o.M);
      }
      if (!s.flat) { s.flat = document.createElement("canvas"); s.flat.setAttribute("aria-hidden", "true"); s.el.append(s.flat); s.g = s.flat.getContext("2d"); } if (s.flat.width !== W || s.flat.height !== H) { s.flat.width = W; s.flat.height = H; } else s.g.clearRect(0, 0, W, H);
      s.g.drawImage(cv, 0, cv.height - H, W, H, 0, 0, W, H); s.el.classList.add("rs-on"); s.drawn = true;
    };
    it.up = () => {
      cv = document.createElement("canvas"); const b = all[0].size(), k = kit.ratio(); cv.width = Math.max(2, Math.round(b.w * k)); cv.height = Math.max(2, Math.round(b.h * k)); gl = kit.context(cv, true); if (!gl) return false; sent = {}; prog = kit.program(gl, [VS, FS], true); kit.guard(it, cv); ground = slab(gl, 8, 8, .002, .1, .0005); blank = print(face(1, 1, 2, () => {}), 2); theme = isDark(); const mine = gl;
      const fonts = document.fonts && document.fonts.load ? Promise.all(["560", "640", "740"].map((x) => document.fonts.load(x + " 20px " + FONT))).catch(() => {}) : Promise.resolve(); 
      const on = () => { if (gl !== mine) return; let done; try { done = prog.ready(); } catch { kit.end(it); return; } if (!done) { setTimeout(on, 60); return; } ready = true; it.loop.go(); ahead(); }; fonts.then(on); return true;
    };
    ${/* The last picture stays in each scene's own canvas; the drawing's memory goes back. */""}
    it.down = () => { if (cv) kit.drop(cv, gl); for (const s of all) s.set = null; cv = gl = prog = ground = blank = null; ready = false; };
    ${/* Cut short: the still picture is the scene. One that has played keeps its last frame. */""}
    it.flat = () => { for (const s of all) if (s.again) s.again.hidden = true; for (const s of all) if (!s.done) { s.el.classList.remove("rs-on"); s.drawn = false; } };
    it.paint = (dt) => {
      if (!ready) return false; if (theme !== isDark()) recolour(); let more = prepare(); const swing = kit.follow(eye, kit.pointer.x, kit.pointer.y, dt);
      for (const s of all) {
        if (!s.set || !s.set.whole || (!s.seen && s.drawn)) continue; const end = s.set.end; if (s.t > 0 || s.share >= .55) s.t = Math.min(end, s.t + dt);
        if (s.t >= end) { s.done = true; if (s.again) s.again.hidden = false; } else if (s.t > 0) more = true; paint(s, eye);
      }
      return more || swing;
    };
    for (const s of all) new IntersectionObserver((l) => { const e = l[l.length - 1]; s.seen = e.isIntersecting; s.share = e.intersectionRatio; if (it.loop) it.loop.go(); }, { threshold: [0, .3, .55, .8] }).observe(s.el);
    ${/* Its objects are made a screen before it comes, a little in each frame, so that nothing jerks while the page scrolls. */""}
    for (const s of all) new IntersectionObserver((l) => { s.near = l[l.length - 1].isIntersecting; if (it.loop) { it.loop.go(); ahead(); } }, { rootMargin: "700px" }).observe(s.el);
    const again = () => { for (const s of all) s.drawn = false; it.loop.go(); }; new MutationObserver(again).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] }); night.addEventListener("change", again);
    for (const s of all) { s.again = s.el.parentElement.querySelector(".rs-again"); if (s.again) s.again.addEventListener("click", () => { s.t = .001; s.done = false; it.loop.go(); }); }
    kit.add(it); return () => it.loop.go();
  };
  if (typeof PurserMotion === "object" && typeof IntersectionObserver === "function") PurserMotion.join(main);
})();
`;

export const RAILS_BODY = Buffer.from(RAILS_JS);
export const RAILS_SRI = `sha256-${createHash("sha256").update(RAILS_BODY).digest("base64")}`;
/** After the motion's own tag (src/ui/sealMotion.ts motionTag), whose drawing it joins. */
export const railsTag = (): string => `<script src="/assets/${versioned(RAILS_FILE)}" integrity="${RAILS_SRI}" crossorigin="anonymous" defer></script>`;
