/* eslint-disable no-undef -- a browser script: the page and the script before it define these */
"use strict";
/* Direction "Paper". One camera for everything: the sheets, their shadows, the pen, and the HTML sheet that stands there
   before WebGL does. Nothing signs by itself: the pen waits over the big bill until the visitor takes it. */
(() => {
  const { W, nl, calm, dark, eur, euro, clamp, mix, ss, near, loop, signs, seal, fits, roll, themed } = Lab, $ = (id) => document.getElementById(id), deg = Math.PI / 180;
  const stage = $("stage"), hero = $("hero"), btn = $("sign"), real = $("real"), cv = $("desk"), CAM = 11, TILT = 40 * deg, TURN = 14 * deg, BIGW = 1.36, BIGH = 1.8, SW = .92, SH = .6, INK = .42; // INK: the part of the big sheet, from below, that takes ink
  const word = nl ? { sign: "Teken hier", waits: "Wacht op jou", paid: "Betaald", signed: "Getekend" } : { sign: "Sign here", waits: "Waits for you", paid: "Paid", signed: "Signed" };
  let mine = null; // the visitor's own signature, 0..100 by 0..38, for the last section

  // ---- Section 2: the rack. Drag the tab; the bills above it stand up ----
  { const cards = [...document.querySelectorAll(".card3")], tab = $("tab"), range = $("range"), rack = $("rack"), costs = cards.map((c) => Number(c.dataset.c)), N = cards.length; let at = -1;
    const limitOf = (n) => (n === 9 ? W.limit : n === 0 ? 0 : n === N ? 200000 : Math.ceil((costs[n - 1] + 1) / 5000) * 5000);
    const set = (n) => { n = clamp(Math.round(n), 0, N); if (n === at) return; at = n; range.value = String(n); const lim = limitOf(n), up = costs.filter((c) => c > lim).length; range.setAttribute("aria-valuetext", euro(lim));
      cards.forEach((c, i) => c.classList.toggle("up", costs[i] > lim)); tab.style.transform = `translate3d(0, 0, ${(5.5 - (N - up) + .5) * 52}px) rotateX(-9deg) translateY(-40px)`; $("tabn").textContent = $("lim").textContent = euro(lim);
      $("says").textContent = nl ? `Purser betaalt er ${N - up}.\nJij tekent er ${up}.` : `Purser pays ${N - up}.\nYou sign ${up}.`; };
    set(9); range.addEventListener("input", () => set(Number(range.value)));
    let from = null; rack.addEventListener("pointerdown", (e) => { from = { y: e.clientY, x: e.clientX, n: at }; rack.setPointerCapture(e.pointerId); }); rack.addEventListener("pointermove", (e) => { if (from) set(from.n + ((from.y - e.clientY) + (e.clientX - from.x) * .9) / 34); }); for (const n of ["pointerup", "pointercancel"]) rack.addEventListener(n, () => { from = null; }); }

  // ---- Section 3: the two sheets against the light ----
  { const path = $("mysig"), over = document.querySelector(".over"), am = over.querySelector(".am"), add = $("add"), cs = $("cs"), light = $("light"); let off = false; roll(document.querySelector(".under .am"), eur(W.big)); roll(am, eur(W.big));
    const show = async () => { const ok = await fits(W.big + (off ? 1 : 0)); light.dataset.fits = ok ? "1" : "0"; cs.textContent = ok ? cs.dataset.ok : cs.dataset.no; cs.classList.toggle("no", !ok); };
    const mySign = () => { const p = mine ?? Lab.autograph(100, 38); path.setAttribute("d", "M" + p.map((q) => q[0].toFixed(1) + " " + q[1].toFixed(1)).join("L")); };
    mySign(); addEventListener("signed", mySign); let seenOnce = false; new IntersectionObserver((e) => { if (e[0].isIntersecting && !seenOnce) { seenOnce = true; light.classList.add("on"); show(); } }, { threshold: .45 }).observe(light);
    add.addEventListener("click", () => { off = !off; add.textContent = off ? add.dataset.back : add.dataset.more; roll(am, eur(W.big + (off ? 1 : 0))); show(); }); }

  // ---- Section 1: the desk ----
  const gl = cv.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true, depth: true, failIfMajorPerformanceCaveat: !/gl=soft/.test(location.search) });
  const M = new Float32Array(9); { const c = Math.cos(TURN), s = Math.sin(TURN), a = Math.cos(TILT), b = Math.sin(TILT); M.set([c, s * a, -s * b, -s, c * a, -c * b, 0, b, a]); } // the desk turned, then leaning away
  const g = { w: 0, h: 0, cx: 0, cy: 0, R: 1 };
  const place = () => { const a = hero.getBoundingClientRect(), b = stage.getBoundingClientRect(), top = cv.offsetTop; g.w = cv.clientWidth; g.h = cv.clientHeight; g.R = parseFloat(getComputedStyle(stage).getPropertyValue("--R")); g.cx = b.left - a.left + b.width / 2; g.cy = b.top - a.top - top + b.height / 2; button(); };
  /** A point of the desk on the screen, in the canvas's pixels. */
  const see = (x, y, z = 0) => { const vx = M[0] * x + M[3] * y + M[6] * z, vy = M[1] * x + M[4] * y + M[7] * z, vz = M[2] * x + M[5] * y + M[8] * z, k = CAM / (CAM - vz) * g.R; return [g.cx + vx * k, g.cy - vy * k]; };
  /** And back: the desk under a point of the screen. */
  const desk = (px, py) => { const sx = (px - g.cx) / g.R, sy = -(py - g.cy) / g.R, T = (x, y, z, i) => M[i * 3] * x + M[i * 3 + 1] * y + M[i * 3 + 2] * z, az = T(0, 0, CAM, 2), rz = T(sx, sy, -CAM, 2), t = -az / rz; return [T(0, 0, CAM, 0) + t * T(sx, sy, -CAM, 0), T(0, 0, CAM, 1) + t * T(sx, sy, -CAM, 1)]; };
  /** The button lies on the sheet's signing strip, in the same perspective, so what one touches is what one sees. */
  const BW = 300, BH = 140, strip = { x: BIGW * .86, y0: -BIGH * .5 + .06, y1: -BIGH * .5 + BIGH * INK * .92 };
  const button = () => { const P = [see(-strip.x / 2, strip.y1), see(strip.x / 2, strip.y1), see(strip.x / 2, strip.y0), see(-strip.x / 2, strip.y0)], ox = g.cx - stage.offsetWidth / 2, oy = g.cy - stage.offsetHeight / 2, [a, b, c, d] = P.map(([x, y]) => [x - ox, y - oy]);
    // the square's homography
    const dx1 = b[0] - c[0], dx2 = d[0] - c[0], dx3 = a[0] - b[0] + c[0] - d[0], dy1 = b[1] - c[1], dy2 = d[1] - c[1], dy3 = a[1] - b[1] + c[1] - d[1], D = dx1 * dy2 - dx2 * dy1, G = (dx3 * dy2 - dx2 * dy3) / D, H = (dx1 * dy3 - dx3 * dy1) / D;
    const m = [(b[0] - a[0] + G * b[0]) / BW, (b[1] - a[1] + G * b[1]) / BW, 0, G / BW, (d[0] - a[0] + H * d[0]) / BH, (d[1] - a[1] + H * d[1]) / BH, 0, H / BH, 0, 0, 1, 0, a[0], a[1], 0, 1];
    btn.style.width = BW + "px"; btn.style.height = BH + "px"; btn.style.transform = `matrix3d(${m.join(",")})`; };

  const keep = (s) => { const all = s.flat(), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), k = Math.min(100 / (Math.max(...xs) - x0 || 1), 60 / (Math.max(...ys) - y0 || 1)); mine = all.map((p) => [(p[0] - x0) * k, (p[1] - y0) * k * .8]); };
  const done = () => { real.hidden = false; dispatchEvent(new Event("signed")); seal(W.big); };
  if (!gl) { place(); addEventListener("resize", place); // the HTML sheet takes the ink itself: the button lies on it in the same perspective
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS("http://www.w3.org/2000/svg", "path"); let d = ""; svg.setAttribute("viewBox", `0 0 ${BW} ${BH}`); svg.classList.add("dry"); svg.append(p); btn.append(svg);
    signs(btn, { point: (x, y, first) => { d += `${first ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`; p.setAttribute("d", d); }, clear: () => { d = ""; p.setAttribute("d", d); }, done: (s) => { keep(s); $("flat").querySelector("em").textContent = word.signed; done(); } }, () => [BW * .12, BH * .12, BW * .62, BH * .60]); return; }

  // ---- What is printed: slips and the big bill, set in the page's own type ----
  const SLIPS = [2, 1, 4, 8, 7, 3, 5, 6, 0], CELL = [640, 418];
  const sheetOf = (w, h, draw) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.fillStyle = "#0b1c2c"; x.textBaseline = "alphabetic"; draw(x); return c; };
  const type = (x, size, weight, tight) => { x.font = `${weight} ${size}px "Mona Sans"`; x.fontStretch = tight ? "semi-expanded" : "normal"; x.letterSpacing = tight ? `${-size * .045}px` : "0px"; };
  const texture = (src, unit, mip = true) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, w, gl.CLAMP_TO_EDGE); if (mip) { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); const e = gl.getExtension("EXT_texture_filter_anisotropic"); if (e) gl.texParameteri(gl.TEXTURE_2D, e.TEXTURE_MAX_ANISOTROPY_EXT, 8); } else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); return t; };
  const slips = () => sheetOf(CELL[0] * 3, CELL[1] * 3, (x) => SLIPS.forEach((b, i) => { x.save(); x.translate(i % 3 * CELL[0], Math.floor(i / 3) * CELL[1]); const [who, c] = W.bills[b]; type(x, 52, 640); x.fillText(who, 48, 92); type(x, 104, 720, true); x.fillText(eur(c), 44, 360); x.restore(); }));
  const bigBill = (state) => sheetOf(1156, 1530, (x) => { const m = 92; type(x, 80, 640); x.fillText(W.bills[11][0], m, 164); type(x, 208, 720, true); x.fillText(eur(W.big), m - 10, 560); type(x, 60, 640); x.fillStyle = "#007f78"; x.fillText(state, m, 660); x.fillStyle = "#0b1c2c"; x.fillRect(m, 1330, 1156 - 2 * m, 4); type(x, 52, 640); x.fillStyle = "#007f78"; x.textAlign = "right"; x.fillText(word.sign, 1156 - m, 1402); });
  const stamp = (text) => { const c = document.createElement("canvas"); c.width = 512; c.height = 160; const x = c.getContext("2d"); type(x, 104, 720, true); x.fillStyle = "#007f78"; x.textAlign = "right"; x.fillText(text, 500, 112); return c; };

  const VIEW = "uniform mat3 M; uniform vec4 V; uniform vec2 res; vec4 seen(vec3 p) { vec3 v = M * p; float w = (V.w - v.z) / V.w; return vec4((V.xy * w + v.xy * V.z) / res * 2. - w, -v.z / 7. * w, w); }";
  const SHADE = `uniform int nc; uniform vec4 cA[8], cB[8];
float edge(float x) { return .5 + .5 * tanh(clamp(1.2 * x, -6., 6.)); }
/* The shadow of flat sheets above this point: soft at once, by the gap between them. */
float shade(vec3 p) { float k = 1.; for (int i = 0; i < nc; i++) { float d = cB[i].z - p.z; if (d < .003) continue; for (int j = 0; j < 2; j++) { float s = j == 0 ? .010 + .20 * d : .05 + .62 * d; vec2 o = p.xy + (j == 0 ? vec2(-.62, .72) : vec2(-.15, .2)) * d - cA[i].xy, q = vec2(o.x * cA[i].z + o.y * cA[i].w, o.y * cA[i].z - o.x * cA[i].w), h = cB[i].xy; k *= 1. - cB[i].w * (j == 0 ? .30 : .26) * (edge((q.x + h.x) / s) - edge((q.x - h.x) / s)) * (edge((q.y + h.y) / s) - edge((q.y - h.y) / s)); } } return k; }`;
  const SHEET = [`#version 300 es
precision highp float; layout(location=0) in vec2 uv; uniform vec3 T, rot; uniform vec2 size, bend; ${VIEW}
out vec2 u; out vec3 n, P;
vec3 turn(vec3 p) { float c = cos(rot.z), s = sin(rot.z); p = vec3(p.x * c + p.z * s, p.y, p.z * c - p.x * s); c = cos(rot.y); s = sin(rot.y); p = vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c); c = cos(rot.x); s = sin(rot.x); return vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z); }
void main() { vec2 q = (uv - .5) * size * vec2(1., -1.); float c = cos(bend.y), s = sin(bend.y), a = q.x * c + q.y * s, b = q.y * c - q.x * s, k = bend.x, t = a * k; vec3 p, m;
  if (abs(k) > 1e-3) { a = sin(t) / k; p.z = (1. - cos(t)) / k; m = vec3(-sin(t), 0., cos(t)); } else { p.z = 0.; m = vec3(0., 0., 1.); }
  p.xy = vec2(a * c - b * s, a * s + b * c); m.xy = vec2(m.x * c, m.x * s); P = turn(p) + T; n = turn(m); u = uv; gl_Position = seen(P); }`, `#version 300 es
precision highp float; uniform sampler2D tex, ink, mark; uniform vec4 cell, at; uniform float dark, inked, marked; in vec2 u; in vec3 n, P; out vec4 o; ${SHADE}
void main() { vec3 N = normalize(n), L = normalize(vec3(-.5, .58, .95)); bool back = !gl_FrontFacing; if (back) N = -N;
  vec3 k = back ? vec3(1.) : texture(tex, cell.xy + u * cell.zw).rgb;
  if (!back && inked > 0. && u.x < marked) k = texture(mark, u).rgb;
  if (!back && inked > 0.) { vec2 q0 = vec2(u.x, (u.y - 1. + ${INK}) / ${INK}); if (q0.y > 0.) k = mix(k, vec3(.035, .10, .17), texture(ink, q0).a); }
  if (!back && inked == 0. && marked > 0.) { vec2 q = (u - at.xy) / at.zw; if (q.x > 0. && q.y > 0. && q.x < marked && q.y < 1.) { vec4 m = texture(mark, q); k = mix(k, vec3(0., .47, .44), m.a); } }
  float d = max(dot(N, L), 0.) / L.z, lit = mix(.70, 1., clamp(d, 0., 1.)) + .05 * max(d - 1., 0.); vec3 paper = mix(vec3(.984, .992, .994), vec3(.90, .945, .965), dark);
  float s = shade(P); vec3 cool = mix(vec3(.80, .90, .93), vec3(.36, .50, .60), dark); k *= paper * lit; k = mix(k * cool * mix(.62, .22, dark), k, s);
  // away from the lamp the desk falls into the dark, at night
  k *= mix(1., .52 + .52 * exp(-dot(P.xy - vec2(-.25, .25), P.xy - vec2(-.25, .25)) * .22), dark);
  o = vec4(k, 1.); }`];
  const FLOOR = [`#version 300 es
precision highp float; ${VIEW} out vec3 P; void main() { P = vec3((vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.) * 3.6, 0.); gl_Position = seen(P); }`, `#version 300 es
precision highp float; uniform float dark; in vec3 P; out vec4 o; ${SHADE}
void main() { float a = 1. - shade(P); a *= mix(.62, .95, dark) * (1. - smoothstep(2.6, 3.5, max(abs(P.x), abs(P.y)))); o = vec4(mix(vec3(.10, .27, .34), vec3(0., .005, .01), dark), 1.) * a; }`];
  /** The site's own way of making a program (src/ui/sealMotion.ts), as its pen expects it. */
  const program = (G, [vs, fs]) => { const p = G.createProgram(); for (const [t, s] of [[G.VERTEX_SHADER, vs], [G.FRAGMENT_SHADER, fs]]) { const o = G.createShader(t); G.shaderSource(o, s); G.compileShader(o); G.attachShader(p, o); } G.linkProgram(p); const side = G.getExtension("KHR_parallel_shader_compile"), at = {}; let ok = false; return { p, u: (n) => (n in at ? at[n] : (at[n] = G.getUniformLocation(p, n))), ready: () => { if (ok) return true; if (side && !G.getProgramParameter(p, side.COMPLETION_STATUS_KHR)) return false; if (!G.getProgramParameter(p, G.LINK_STATUS)) throw new Error(G.getProgramInfoLog(p)); return (ok = true); } }; };
  const A = program(gl, SHEET), B = program(gl, FLOOR), pen = PenKit.Pen.make(gl, program, PenKit.sh, PenKit.quill), empty = gl.createVertexArray(), vao = gl.createVertexArray(); let count = 0;
  { const NX = 28, NY = 28, v = [], ix = []; for (let y = 0; y <= NY; y++) for (let x = 0; x <= NX; x++) v.push(x / NX, y / NY); for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) { const a = y * (NX + 1) + x; ix.push(a, a + NX + 1, a + 1, a + 1, a + NX + 1, a + NX + 2); } count = ix.length;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW); }

  // ---- The ink on the big sheet ----
  const IW = 1024, IH = Math.round(IW * BIGH * INK / BIGW), inkCv = document.createElement("canvas"); inkCv.width = IW; inkCv.height = IH; const ink = inkCv.getContext("2d"); let wet = false;
  /** From the button's pixels to the desk. */
  const onDesk = (x, y) => [(x / BW - .5) * strip.x, mix(strip.y1, strip.y0, y / BH)], toInk = ([x, y]) => [(x / BIGW + .5) * IW, (1 - (y + BIGH / 2) / (BIGH * INK)) * IH];

  // ---- The scene ----
  const pile = [], tip = { x: 0, y: 0, h: .2, tx: 0, ty: 0, down: 0, over: 0, on: 1, vx: 0 }, FLY = 1.55, EVERY = 2.3;
  let serial = 0, clock = -.6, big = { t: 0, state: "wait", mark: 0 }, last = null, G0 = null, dpr = 1, live = false, tex = null, judge = frameJudge(Math.min(devicePixelRatio || 1, 2)), still = false;
  const rnd = (n) => { const v = Math.sin(n * 127.1 + 3.7) * 43758.5453; return v - Math.floor(v); };
  const add = () => { const n = serial++; pile.unshift({ n, cell: n % 9, dx: (rnd(n) - .5) * .07, dy: (rnd(n + .5) - .5) * .06, r: 9 * deg + (rnd(n + .2) - .5) * .13, z: 0, fly: -1, born: 0 }); };
  for (let i = 0; i < 6; i++) add(); pile.forEach((p) => { p.born = 1; });
  const PILE = { get x() { return small() ? -.58 : -1.13; }, get y() { return small() ? -1.12 : -.66; } }, small = () => innerWidth <= 820, REST = () => onDesk(BW * .46, BH * .5); { const r = REST(); tip.x = tip.tx = r[0]; tip.y = tip.ty = r[1]; }

  const setCasters = (Q, list, own) => { let n = 0; const a = new Float32Array(32), b = new Float32Array(32); for (const c of list) { if (c === own || n > 7) continue; a.set([c.x, c.y, Math.cos(c.r), Math.sin(c.r)], n * 4); b.set([c.w / 2 * c.sx, c.h / 2 * c.sy, c.z, c.k], n * 4); n++; } gl.uniform1i(Q.u("nc"), n); gl.uniform4fv(Q.u("cA"), a); gl.uniform4fv(Q.u("cB"), b); };
  const pose = (o) => ({ sx: 1, sy: 1, k: 1, pitch: 0, roll: 0, bend: 0, dir: 0, mark: 0, inked: 0, tex: 0, cell: [0, 0, 1, 1], ...o });
  /** A bill that leaves: its far corner lifts, the sheet follows, and it goes over the top of the page. */
  const leave = (o, t, far) => { const lift = ss(0, .34, t), go = ss(.16, 1, t) ** 1.5; o.bend = 1.5 * Math.sin(Math.PI * clamp(t * 1.35, 0, 1)) ** 1 * (1 - .35 * go); o.dir = 58 * deg; o.z += .10 * lift + 1.7 * go; o.x += .16 * go + far * go; o.y += .06 * lift + 3.9 * go; o.pitch = .16 * lift - .5 * go; o.roll = -.10 * lift - .25 * go; o.r -= .34 * go; o.sx = 1 - .08 * lift; o.sy = 1 - .06 * lift; o.k = 1 - .55 * ss(.35, 1, t); return o; };

  const frame = (dt, word_) => {
    if (word_ === "stop") still = true; if (word_ === "ratio" || !G0) { dpr = judge.ratio(); G0 = true; }
    if (!tex || !A.ready() || !B.ready() || !pen.ready()) return true;
    const cw = Math.round(g.w * dpr), ch = Math.round(g.h * dpr); if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
    const quiet = calm.matches || still, D = dark() ? 1 : 0;
    // the pile: every so often the top one goes, paid
    if (!quiet) clock += dt; if (clock > EVERY && big.state !== "go") { clock = 0; const p = pile.findLast((q) => q.fly < 0); if (p) { p.fly = 0; add(); } }
    for (const p of pile) { if (p.fly >= 0) p.fly += dt / FLY; p.born = Math.min(1, p.born + dt * 1.4); } while (pile.length && pile[pile.length - 1].fly > 1) pile.pop();
    // the big one: signed, it goes the same way; a new one comes from below
    if (big.state !== "wait") big.t += dt; if (big.state === "signed" && big.t > .75) { big.state = quiet ? "stay" : "go"; big.t = 0; } if (big.state === "go" && big.t > 1.7) { big.state = "come"; big.t = 0; big.mark = 0; ink.clearRect(0, 0, IW, IH); wet = true; big.inked = 0; } if (big.state === "come" && big.t > 2.1) { big.state = "wait"; hands.again(); }
    big.mark = near(big.mark, big.state === "signed" || big.state === "go" || big.state === "stay" ? 1 : 0, 18, dt);

    const list = []; pile.forEach((p, i) => { const under = pile.length - 1 - i; p.z = near(p.z || .014 * (i + 1), .014 * (i + 1), 10, dt); const o = pose({ x: PILE.x + p.dx, y: PILE.y + p.dy, z: p.z, r: p.r, w: SW, h: SH, cell: [p.cell % 3 / 3, Math.floor(p.cell / 3) / 3, 1 / 3, 1 / 3], tex: 1, mark: 0, k: ss(0, 1, p.born) }); if (p.fly >= 0) { leave(o, p.fly, .35); o.mark = ss(0, .13, p.fly); } o.under = under; list.push(o); });
    const b = pose({ x: 0, y: 0, z: .012, r: 0, w: BIGW, h: BIGH, bend: .05, dir: 40 * deg, inked: 1, mark: big.mark, tex: 2 }); if (big.state === "go") leave(b, clamp(big.t / 1.65, 0, 1), .2); if (big.state === "come") { const k = 1 - (1 - clamp((big.t - .5) / 1.35, 0, 1)) ** 3; b.y -= 3.6 * (1 - k); b.x -= .5 * (1 - k); b.z += .5 * (1 - k); b.r = .3 * (1 - k); b.bend = .05 + .5 * (1 - k); } if (big.state !== "gone") list.push(b);

    // the pen: it follows the pointer; the ink follows the pen
    const free = big.state === "wait"; if (!tip.over && !tip.down) { const r = REST(); tip.tx = r[0] + .03; tip.ty = r[1]; } const rate = tip.down ? 60 : 14, ox = tip.x; tip.x = near(tip.x, free ? tip.tx : 1.25, free ? rate : 5, dt); tip.y = near(tip.y, free ? tip.ty : -.35, free ? rate : 5, dt); tip.h = near(tip.h, tip.down ? 0 : free ? .085 : .34, tip.down ? 40 : 9, dt); tip.vx = near(tip.vx, clamp((tip.x - ox) / Math.max(dt, .004), -3, 3), 8, dt);

    gl.viewport(0, 0, cw, ch); gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const view = (Q) => { gl.useProgram(Q.p); gl.uniformMatrix3fv(Q.u("M"), false, M); gl.uniform4f(Q.u("V"), g.cx * dpr, ch - g.cy * dpr, g.R * dpr, CAM); gl.uniform2f(Q.u("res"), cw, ch); gl.uniform1f(Q.u("dark"), D); };
    gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); view(B); setCasters(B, list); gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); view(A); gl.bindVertexArray(vao); if (wet) { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tex.ink); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, inkCv); wet = false; }
    gl.uniform1i(A.u("ink"), 2); list.sort((p, q) => p.z - q.z);
    for (const o of list) { gl.uniform3f(A.u("T"), o.x, o.y, o.z); gl.uniform3f(A.u("rot"), o.r, o.pitch, o.roll); gl.uniform2f(A.u("size"), o.w, o.h); gl.uniform2f(A.u("bend"), o.bend, o.dir); gl.uniform4f(A.u("cell"), ...o.cell); gl.uniform1i(A.u("tex"), o.tex === 1 ? 0 : 1); gl.uniform1i(A.u("mark"), o.tex === 1 ? 3 : 4); gl.uniform1f(A.u("inked"), o.inked); gl.uniform1f(A.u("marked"), o.mark); gl.uniform4f(A.u("at"), .50, .06, .46, .22); setCasters(A, list.filter((c) => c.z > o.z + .02), o); gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0); }
    gl.disable(gl.DEPTH_TEST);
    const P = penAt; P.x = tip.x; P.y = tip.y; P.h = tip.h + .012; P.turn = (2 + tip.vx * 4) * deg; P.lean = (43 - tip.vx * 3) * deg; P.press = tip.down ? .5 : 0; P.on = near(P.on, 1, 6, dt); vw.W = cw; vw.H = ch; vw.R = g.R * dpr; vw.cx = g.cx * dpr; vw.cy = ch - g.cy * dpr; vw.dark = D; pen.draw(vw, P);
    if (!live) { live = true; document.documentElement.dataset.gl = "1"; }
    return !quiet || tip.down || Math.abs(tip.x - tip.tx) + Math.abs(tip.y - tip.ty) > .002 || big.state === "signed" || P.on < .99 || Math.abs(big.mark - 1) > .02 && big.mark > .02;
  };
  const penAt = { on: calm.matches ? 1 : 0, shrt: 1.35, size: 1.12, lean: 0, turn: 0, roll: .12, x: 0, y: 0, h: 0, press: 0, mark: 1 }, vw = { W: 0, H: 0, R: 0, cx: 0, cy: 0, cam: CAM, dark: 0, hub: -1, M, light: [-2.7, 3.4, 3.7] };
  const go = loop(cv, frame, judge);

  const hands = signs(btn, {
    point: (x, y, first) => { const p = onDesk(x, y), q = toInk(p); tip.down = 1; tip.tx = p[0]; tip.ty = p[1]; if (first) { tip.x = p[0]; tip.y = p[1]; tip.h = 0; last = null; ink.lineCap = ink.lineJoin = "round"; ink.strokeStyle = "#000"; }
      if (last) { const d = Math.hypot(q[0] - last[0], q[1] - last[1]); last.w = mix(last.w ?? 7, clamp(11.5 - d * .16, 5, 11), .35); ink.lineWidth = last.w; ink.beginPath(); ink.moveTo(last[0], last[1]); ink.lineTo(q[0], q[1]); ink.stroke(); q.w = last.w; } last = q; wet = true; go(); },
    up: () => { tip.down = 0; }, clear: () => { ink.clearRect(0, 0, IW, IH); wet = true; go(); },
    done: (s) => { tip.down = 0; keep(s); big.state = "signed"; big.t = 0; done(); go(); },
  }, () => [BW * .12, BH * .12, BW * .62, BH * .60]);
  hero.addEventListener("pointermove", (e) => { if (e.pointerType === "touch") return; const r = cv.getBoundingClientRect(), p = desk(e.clientX - r.left, e.clientY - r.top); tip.over = Math.abs(p[0]) < 1.1 && Math.abs(p[1]) < 1.15; if (tip.over && !tip.down) { tip.tx = p[0]; tip.ty = p[1]; } go(); }); hero.addEventListener("pointerleave", () => { tip.over = 0; go(); });

  const print = () => { tex = { slips: texture(slips(), 0), big: texture(bigBill(word.waits), 1), ink: texture(inkCv, 2, false), paid: texture(stamp(word.paid), 3), signed: texture(bigBill(word.signed), 4) }; go(); };
  place(); new ResizeObserver(() => { place(); go(); }).observe(hero); themed(go); judge.probe();
  Promise.all(['720 40px "Mona Sans"', '450 40px "Mona Sans"'].map((f) => document.fonts.load(f))).then(() => requestAnimationFrame(print));
})();
