// The site's ground (11 Dec 2026, Max: "take this format over, for the whole site and Purser Cloud": navy, light blue, a
// network over a dotted earth). One module any page mounts on one canvas: a field of faint points, data streams running
// across, a dotted Earth turning slowly at the side (src/ui/globe.ts LAND, the land bright, the sea faint), a network of
// nodes over it (an agent, an invoice, a coin, a cloud, a bank, a shield, a key, a phone), straight lines between them
// with packets of light running along, and a few red and green points that blink. The nodes are a picture of the kind of
// parties Purser talks to, not places: no node stands for a city or a customer. Pauses off screen and in a hidden tab; one
// still frame under prefers-reduced-motion. No library, no image; the canvas never takes a click.
//
// netScript(o) is the script for one canvas (put it in the page's own script, under its CSP hash or nonce):
//   selector   the canvas
//   placement  "hero": the Earth large at the right, bleeding off; "page": fainter, fixed behind a page;
//              "stage": inside a panel, the Earth at the right and the field over the whole panel
//              "horizon": the Earth rising from the foot of the canvas, wide, as a horizon
//   intensity  brightness, as a share of the default; default 1
import { LAND } from "./globe.js";

export interface NetOptions { selector: string; placement?: "hero" | "page" | "stage" | "horizon"; intensity?: number }

/** A JSON literal no text can break out of inside a <script>: </script, <!--, & and the line separators escaped. */
const lit = (v: unknown): string => JSON.stringify(v).replace(/[<>/&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

const num = (n: number): string => {
  if (!Number.isFinite(n)) throw new TypeError("netScript: a number that is not finite");
  return String(n);
};

export const netScript = (o: NetOptions): string => `
(function () {
  var c = document.querySelector(${lit(o.selector)});
  if (!c || !c.getContext) return;
  var x = c.getContext("2d"); if (!x) return;
  var PLACE = ${lit(o.placement ?? "hero")}, INT = ${num(o.intensity ?? 1)};
  var LAND = ${JSON.stringify(LAND)};
  var still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var cs = getComputedStyle(document.documentElement);
  var NET = (cs.getPropertyValue("--net") || "").trim() || "#3fd0bf";
  function rgb(h) { var m = /^#?([0-9a-f]{6})$/i.exec(h); if (!m) return [124, 196, 255]; var v = parseInt(m[1], 16); return [v >> 16, (v >> 8) & 255, v & 255]; }
  var C = rgb(NET), RED = [255, 93, 108], GRN = [168, 198, 255];
  function col(c3, a) { return "rgba(" + c3[0] + "," + c3[1] + "," + c3[2] + "," + Math.max(0, Math.min(1, a * INT)).toFixed(3) + ")"; }
  function inPoly(lo, la, p) { var ins = false; for (var i = 0, j = p.length - 1; i < p.length; j = i++) { var a = p[i], b = p[j]; if ((a[1] > la) !== (b[1] > la) && lo < (b[0] - a[0]) * (la - a[1]) / (b[1] - a[1]) + a[0]) ins = !ins; } return ins; }
  ${/* Each outline's box first, so a point far from it costs four comparisons, not a walk round its edge. */""}
  var BOX = LAND.map(function (p) { var b = [999, 999, -999, -999]; p.forEach(function (q) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); }); return b; });
  function isLand(lo, la) { for (var k = 0; k < LAND.length; k++) { var b = BOX[k]; if (lo < b[0] || lo > b[2] || la < b[1] || la > b[3]) continue; if (inPoly(lo, la, LAND[k])) return true; } return false; }
  ${/* The Earth's points depend only on how many there are: made once per count, never again on a resize. */""}
  var made = {};
  ${/* A seeded random, so the picture is the same on every visit. */""}
  var seed = 7; function rnd() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
  var W = 0, H = 0, D = 1, pts = [], PT = null, BK = [], grid = null, streams = [], blinks = [], bokeh = [], G = { cx: 0, cy: 0, r: 0 };
  ${/* The network: kinds of parties, on a shell a little above the Earth. */""}
  var KINDS = ["spark", "doc", "coin", "cloud", "bank", "shield", "user", "phone", "globe", "wifi", "spark", "coin", "lock", "cloud", "user", "shield", "doc", "key", "bank", "user", "wifi", "spark"];
  ${/* What the network carries, said on a few nodes as a console would: Purser's own mechanisms, no figure and no place. */""}
  var TAGS = { 0: "AI agent · proposes", 5: "ML-DSA-65 + Ed25519", 12: "terms_sha256 signed", 4: "SUBMITTING → PAID", 19: "CFO · signs above limit", 9: "webhook · HMAC checked", 21: "AI agent · reads invoice" };
  ${/* Pings: places on land where a payment is checked, a ring rising from each in turn. */""}
  var PINGS = [[4.9, 52.4], [-0.1, 51.5], [13.4, 52.5], [-74, 40.7], [103.8, 1.3], [151.2, -33.9], [139.7, 35.7], [-46.6, -23.5], [28, -26.2], [55.3, 25.2], [-122.4, 37.8], [77.2, 28.6]];
  var nodes = KINDS.map(function (k, i) { var lo = -170 + i * 360 / KINDS.length + (rnd() - .5) * 18, la = (rnd() - .5) * 120; return { k: k, lo: lo * Math.PI / 180, la: la * Math.PI / 180 }; });
  var edges = [];
  (function () {
    function v(n) { return [Math.cos(n.la) * Math.cos(n.lo), Math.sin(n.la), Math.cos(n.la) * Math.sin(n.lo)]; }
    var seen = {};
    nodes.forEach(function (a, i) {
      var d = nodes.map(function (b, j) { var p = v(a), q = v(b); return [j, (p[0] - q[0]) * (p[0] - q[0]) + (p[1] - q[1]) * (p[1] - q[1]) + (p[2] - q[2]) * (p[2] - q[2])]; }).filter(function (e) { return e[0] !== i; }).sort(function (p, q) { return p[1] - q[1]; });
      for (var n = 0; n < 4; n++) { var j = d[n][0], key = Math.min(i, j) + "-" + Math.max(i, j); if (!seen[key]) { seen[key] = 1; edges.push([i, j, rnd()]); } }
    });
  })();
  function layout() {
    var r = c.getBoundingClientRect(); D = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    c.width = Math.round(W * D); c.height = Math.round(H * D);
    var phone = W < 700;
    if (PLACE === "stage") G = { cx: W * (phone ? .72 : .86), cy: H * .58, r: Math.min(H * .62, W * (phone ? .5 : .3)) };
    else if (PLACE === "horizon") G = { cx: W * .5, cy: H + Math.min(W, H * 1.6) * .42, r: Math.min(W, H * 1.6) * .7 };
    else if (PLACE === "page") G = { cx: W * .86, cy: H * .42, r: Math.min(H * .5, W * .36) };
    else G = phone ? { cx: W * .74, cy: H * .8, r: W * .62 } : { cx: W * .79, cy: H * .5, r: Math.min(H * .58, W * .34) };
    ${/* The Earth's points: an even spiral; land kept bright, every third sea point kept faint. */""}
    seed = 7;
    var N = phone ? 9000 : 22000, ga = Math.PI * (3 - Math.sqrt(5));
    if (!made[N]) { var out = [];
      for (var i = 0; i < N; i++) {
        var y = 1 - (i / (N - 1)) * 2, rr = Math.sqrt(1 - y * y), th = ga * i;
        var la = Math.asin(y), lo = Math.atan2(Math.sin(th) * rr, Math.cos(th) * rr);
        var land = isLand(lo * 180 / Math.PI, la * 180 / Math.PI);
        if (land || i % 4 === 0) out.push([lo, la, land ? 1 : 0]);
      }
      ${/* As typed arrays too: the cosine and sine of each point's latitude and longitude, so a frame turns the Earth */""}
      ${/* with multiplications only (no trigonometry and no allocation per point). */""}
      var n0 = out.length, T = { n: n0, cla: new Float32Array(n0), sla: new Float32Array(n0), clo: new Float32Array(n0), slo: new Float32Array(n0), land: new Uint8Array(n0) };
      for (var k0 = 0; k0 < n0; k0++) { var o0 = out[k0]; T.cla[k0] = Math.cos(o0[1]); T.sla[k0] = Math.sin(o0[1]); T.clo[k0] = Math.cos(o0[0]); T.slo[k0] = Math.sin(o0[0]); T.land[k0] = o0[2]; }
      made[N] = out; made["t" + N] = T; }
    pts = made[N]; PT = made["t" + N];
    ${/* The still field: a grid of faint points, drawn once. */""}
    grid = document.createElement("canvas"); grid.width = c.width; grid.height = c.height;
    var g = grid.getContext("2d"), step = Math.round(18 * D);
    g.fillStyle = col(C, PLACE === "page" ? .05 : .07);
    for (var gy = step / 2; gy < grid.height; gy += step) for (var gx = step / 2; gx < grid.width; gx += step) g.fillRect(gx, gy, D, D);
    streams = []; for (var s = 0; s < (phone ? 8 : 22); s++) streams.push({ y: rnd() * H, v: 14 + rnd() * 46, len: 60 + rnd() * 260, o: rnd() * W, a: .06 + rnd() * .14, g: rnd() < .3 });
    bokeh = []; for (var bk = 0; bk < (phone ? 4 : 9); bk++) bokeh.push({ x: rnd() * W, y: rnd() * H, r: 14 + rnd() * 46, a: .025 + rnd() * .05, p: rnd() * 6 });
    blinks = []; for (var b = 0; b < (phone ? 8 : 16); b++) blinks.push({ x: rnd() * W * .7, y: rnd() * H, p: rnd() * 6, red: rnd() < .55 });
  }
  var TILT = .38, ROT0 = -.4;
  ${/* On a hero the words stand at the left: the network fades out before it reaches them. */""}
  function fade(px) { if (PLACE !== "hero" || W < 700) return 1; var a = (px - W * .44) / (W * .12); return a <= 0 ? 0 : a >= 1 ? 1 : a * a * (3 - 2 * a); }
  ${/* A projected point is written into an array made once (a node's own, or one scratch array read at once), so a */""}
  ${/* frame at 120 Hz allocates no point: [x, y, depth]. */""}
  var PQ = [0, 0, 0], NP = nodes.map(function () { return [0, 0, 0]; });
  var ORBITS = [[1.32, .28, -.35, .09], [1.5, .2, .42, -.06]], RAYS = [[0, .08], [3, .02], [6, .3], [9, .9]];
  function proj(lo, la, rot, k, o) {
    var l = lo + rot, cx = Math.cos(la);
    var X = cx * Math.sin(l), Y0 = Math.sin(la), Z0 = cx * Math.cos(l);
    var Y = Y0 * Math.cos(TILT) - Z0 * Math.sin(TILT), Z = Y0 * Math.sin(TILT) + Z0 * Math.cos(TILT);
    o = o || PQ; o[0] = G.cx + X * G.r * k; o[1] = G.cy - Y * G.r * k; o[2] = Z;
    return o;
  }
  ${/* The pictograms: filled silhouettes in the light colour, a fine outline over them. */""}
  function glyph(k, px, py, s, a) {
    x.save(); x.translate(px, py); x.strokeStyle = col(C, a); x.fillStyle = col(C, a * .55); x.lineWidth = Math.max(1, 1.4); x.lineJoin = "round"; x.lineCap = "round";
    var F = function () { x.fill(); x.stroke(); };
    x.beginPath();
    ${/* The AI: a spark of eight rays, long and short in turn, round ended. */""}
    if (k === "spark") { x.lineWidth = Math.max(1.6, s * .11); x.strokeStyle = col(C, a);
      for (var ry = 0; ry < 8; ry++) { var an2 = ry * Math.PI / 4 + .2, ln = ry % 2 ? s * .36 : s * .6; x.moveTo(Math.cos(an2) * s * .1, Math.sin(an2) * s * .1); x.lineTo(Math.cos(an2) * ln, Math.sin(an2) * ln); }
      x.stroke(); }
    else if (k === "user") { x.arc(0, -s * .3, s * .24, 0, 7); F(); x.beginPath(); x.moveTo(-s * .5, s * .55); x.quadraticCurveTo(-s * .48, s * .02, 0, s * .02); x.quadraticCurveTo(s * .48, s * .02, s * .5, s * .55); x.closePath(); F(); }
    else if (k === "doc") { x.moveTo(-s * .36, -s * .5); x.lineTo(s * .18, -s * .5); x.lineTo(s * .36, -s * .32); x.lineTo(s * .36, s * .5); x.lineTo(-s * .36, s * .5); x.closePath(); F(); x.beginPath(); x.strokeStyle = "rgba(2,8,20," + a.toFixed(3) + ")"; for (var r = -2; r <= 2; r++) { x.moveTo(-s * .22, r * s * .14); x.lineTo(s * .22, r * s * .14); } x.stroke(); }
    else if (k === "coin") { x.font = "300 " + Math.round(s * 1.25) + "px Inter, system-ui, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillStyle = col(C, a); x.fillText("$", 0, s * .04); }
    else if (k === "cloud") { x.moveTo(-s * .5, s * .3); x.arc(-s * .28, s * .08, s * .24, Math.PI * .5, Math.PI * 1.35); x.arc(s * .02, -s * .12, s * .32, Math.PI * 1.1, Math.PI * 1.95); x.arc(s * .32, s * .1, s * .22, Math.PI * 1.5, Math.PI * .5); x.lineTo(-s * .28, s * .32); x.closePath(); F(); }
    else if (k === "bank") { x.moveTo(-s * .55, -s * .15); x.lineTo(0, -s * .55); x.lineTo(s * .55, -s * .15); x.closePath(); F(); x.beginPath(); for (var q = -2; q <= 2; q++) x.rect(q * s * .2 - s * .05, -s * .05, s * .1, s * .42); x.rect(-s * .58, s * .42, s * 1.16, s * .1); F(); }
    else if (k === "shield") { x.moveTo(0, -s * .58); x.lineTo(s * .48, -s * .38); x.quadraticCurveTo(s * .48, s * .35, 0, s * .6); x.quadraticCurveTo(-s * .48, s * .35, -s * .48, -s * .38); x.closePath(); F(); x.beginPath(); x.strokeStyle = "rgba(2,8,20," + a.toFixed(3) + ")"; x.lineWidth = 2; x.moveTo(-s * .18, 0); x.lineTo(-s * .03, s * .16); x.lineTo(s * .22, -s * .14); x.stroke(); }
    else if (k === "lock") { x.rect(-s * .38, -s * .05, s * .76, s * .58); F(); x.beginPath(); x.arc(0, -s * .08, s * .26, Math.PI, 0); x.stroke(); }
    else if (k === "key") { x.arc(-s * .24, 0, s * .22, 0, 7); F(); x.beginPath(); x.lineWidth = 2.2; x.moveTo(0, 0); x.lineTo(s * .58, 0); x.moveTo(s * .44, 0); x.lineTo(s * .44, s * .2); x.moveTo(s * .28, 0); x.lineTo(s * .28, s * .15); x.stroke(); }
    else if (k === "phone") { x.rect(-s * .28, -s * .55, s * .56, s * 1.1); F(); x.beginPath(); x.strokeStyle = "rgba(2,8,20," + a.toFixed(3) + ")"; x.moveTo(-s * .08, s * .4); x.lineTo(s * .08, s * .4); x.stroke(); }
    else if (k === "globe") { x.arc(0, 0, s * .52, 0, 7); F(); x.beginPath(); x.strokeStyle = "rgba(2,8,20," + a.toFixed(3) + ")"; x.moveTo(-s * .52, 0); x.lineTo(s * .52, 0); x.moveTo(-s * .45, -s * .26); x.lineTo(s * .45, -s * .26); x.moveTo(-s * .45, s * .26); x.lineTo(s * .45, s * .26); x.ellipse(0, 0, s * .22, s * .52, 0, 0, 7); x.stroke(); }
    else if (k === "wifi") { x.lineWidth = 2.4; for (var w = 1; w <= 3; w++) { x.beginPath(); x.arc(0, s * .4, s * .22 * w, Math.PI * 1.25, Math.PI * 1.75); x.stroke(); } x.beginPath(); x.arc(0, s * .4, s * .07, 0, 7); x.fill(); }
    else if (k === "gear") { for (var tt = 0; tt < 8; tt++) { var an = tt * Math.PI / 4; x.rect(Math.cos(an) * s * .42 - s * .08, Math.sin(an) * s * .42 - s * .08, s * .16, s * .16); } x.moveTo(s * .34, 0); x.arc(0, 0, s * .34, 0, 7); F(); x.beginPath(); x.fillStyle = "rgba(2,8,20," + a.toFixed(3) + ")"; x.arc(0, 0, s * .13, 0, 7); x.fill(); }
    else { x.rect(-s * .32, -s * .32, s * .64, s * .64); F(); x.beginPath(); for (var p = -1; p <= 1; p++) { x.moveTo(p * s * .16, -s * .32); x.lineTo(p * s * .16, -s * .5); x.moveTo(p * s * .16, s * .32); x.lineTo(p * s * .16, s * .5); x.moveTo(-s * .32, p * s * .16); x.lineTo(-s * .5, p * s * .16); x.moveTo(s * .32, p * s * .16); x.lineTo(s * .5, p * s * .16); } x.stroke(); }
    x.restore();
  }
  function frame(t) {
    var s = t / 1000;
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height);
    if (grid) x.drawImage(grid, 0, 0);
    x.setTransform(D, 0, 0, D, 0, 0);
    ${/* Data streams: dashed lines drifting right across the field. */""}
    streams.forEach(function (st) {
      var off = (st.o + s * st.v) % (W + st.len) - st.len, cc = st.g ? GRN : C;
      var gr = x.createLinearGradient(off, 0, off + st.len, 0); gr.addColorStop(0, col(cc, 0)); gr.addColorStop(1, col(cc, st.a));
      x.strokeStyle = gr; x.lineWidth = 1; x.setLineDash([2, 5]); x.beginPath(); x.moveTo(off, st.y); x.lineTo(off + st.len, st.y); x.stroke();
      x.setLineDash([]); x.fillStyle = col(cc, st.a * 2.2); x.beginPath(); x.moveTo(off + st.len + 6, st.y); x.lineTo(off + st.len, st.y - 3.5); x.lineTo(off + st.len, st.y + 3.5); x.closePath(); x.fill();
    });
    ${/* Depth: a few soft lights out of focus, drifting. */""}
    bokeh.forEach(function (b) { var yy = b.y + Math.sin(s * .2 + b.p) * 10, bg = x.createRadialGradient(b.x, yy, 0, b.x, yy, b.r);
      bg.addColorStop(0, col(C, b.a)); bg.addColorStop(.6, col(C, b.a * .5)); bg.addColorStop(1, col(C, 0)); x.fillStyle = bg; x.beginPath(); x.arc(b.x, yy, b.r, 0, 7); x.fill(); });
    x.setLineDash([]);
    ${/* The Earth: a soft body, the rim lit, the points shaded by depth. */""}
    var rot = ROT0 + s * .05;
    var body = x.createRadialGradient(G.cx - G.r * .3, G.cy - G.r * .35, G.r * .1, G.cx, G.cy, G.r * 1.05);
    body.addColorStop(0, col(C, .07)); body.addColorStop(.75, col(C, .025)); body.addColorStop(1, col(C, 0));
    x.fillStyle = body; x.beginPath(); x.arc(G.cx, G.cy, G.r * 1.05, 0, 7); x.fill();
    var rim = x.createRadialGradient(G.cx, G.cy, G.r * .9, G.cx, G.cy, G.r * 1.12);
    rim.addColorStop(0, col(C, 0)); rim.addColorStop(.45, col(C, .12)); rim.addColorStop(1, col(C, 0));
    x.fillStyle = rim; x.beginPath(); x.arc(G.cx, G.cy, G.r * 1.12, 0, 7); x.fill();
    ${/* The points in 32 batches (sea and land, 16 depths each): the colour is set once per batch, not once per point. */""}
    var cR = Math.cos(rot), sR = Math.sin(rot), cT = Math.cos(TILT), sT = Math.sin(TILT);
    for (var bq = 0; bq < 32; bq++) { if (BK[bq]) BK[bq].length = 0; else BK[bq] = []; }
    for (var i = 0; i < PT.n; i++) {
      var sl = PT.slo[i] * cR + PT.clo[i] * sR, cl = PT.clo[i] * cR - PT.slo[i] * sR, Y0 = PT.sla[i], Z0 = PT.cla[i] * cl;
      var z = Y0 * sT + Z0 * cT; if (z < 0) continue;
      var bb = BK[(PT.land[i] ? 16 : 0) + Math.min(15, (z * 16) | 0)]; bb.push(G.cx + PT.cla[i] * sl * G.r, G.cy - (Y0 * cT - Z0 * sT) * G.r);
    }
    for (var bj = 0; bj < 32; bj++) { var lst = BK[bj]; if (!lst.length) continue;
      var lnd = bj >= 16, zc = ((bj % 16) + .5) / 16, sz = (lnd ? 1.9 : 1.2) * (.5 + .5 * zc), hs = sz / 2;
      x.fillStyle = col(C, lnd ? .3 + .65 * zc : .07 + .13 * zc);
      for (var bi = 0; bi < lst.length; bi += 2) x.fillRect(lst[bi] - hs, lst[bi + 1] - hs, sz, sz); }
    ${/* A fine graticule on the front of the Earth. */""}
    x.lineWidth = .6;
    for (var gl = -60; gl <= 60; gl += 30) { x.beginPath(); var on0 = false;
      for (var gL = 0; gL <= 360; gL += 4) { var gq = proj(gL * Math.PI / 180, gl * Math.PI / 180, rot, 1); if (gq[2] < 0) { on0 = false; continue; } if (!on0) x.moveTo(gq[0], gq[1]); else x.lineTo(gq[0], gq[1]); on0 = true; }
      x.strokeStyle = col(C, .1); x.stroke(); }
    for (var gm = 0; gm < 360; gm += 30) { x.beginPath(); var on1 = false;
      for (var gA = -80; gA <= 80; gA += 4) { var gr2 = proj(gm * Math.PI / 180, gA * Math.PI / 180, rot, 1); if (gr2[2] < 0) { on1 = false; continue; } if (!on1) x.moveTo(gr2[0], gr2[1]); else x.lineTo(gr2[0], gr2[1]); on1 = true; }
      x.strokeStyle = col(C, .08); x.stroke(); }
    ${/* Two orbits around it, each with a light running along. */""}
    ORBITS.forEach(function (o, i) {
      x.save(); x.translate(G.cx, G.cy); x.rotate(o[2]); x.strokeStyle = col(C, .24); x.lineWidth = .9; x.setLineDash([1, 4]);
      x.beginPath(); x.ellipse(0, 0, G.r * o[0], G.r * o[0] * o[1], 0, 0, 7); x.stroke(); x.setLineDash([]);
      var an = s * o[3] * 3 + i * 2, sx = Math.cos(an) * G.r * o[0], sy = Math.sin(an) * G.r * o[0] * o[1];
      x.fillStyle = col(C, .95); x.beginPath(); x.arc(sx, sy, 2, 0, 7); x.fill(); x.fillStyle = col(C, .2); x.beginPath(); x.arc(sx, sy, 7, 0, 7); x.fill();
      x.restore(); });
    ${/* Pings. */""}
    PINGS.forEach(function (pp, i) { var q = proj(pp[0] * Math.PI / 180, pp[1] * Math.PI / 180, rot, 1); if (q[2] < .1) return;
      var red = i % 3 === 1, cc = red ? RED : GRN, ph = ((s * .45 + i * .37) % 2.2), fq = fade(q[0]) * q[2];
      x.fillStyle = col(cc, .95 * fq); x.beginPath(); x.arc(q[0], q[1], 2.4, 0, 7); x.fill();
      if (ph < 1) { x.strokeStyle = col(cc, (1 - ph) * .9 * fq); x.lineWidth = 1.5; x.beginPath(); x.arc(q[0], q[1], 3 + ph * 30, 0, 7); x.stroke();
        x.strokeStyle = col(cc, (1 - ph) * .4 * fq); x.beginPath(); x.arc(q[0], q[1], 3 + ph * 14, 0, 7); x.stroke(); x.lineWidth = 1;
        if (red && ph < .8 && W >= 700 && fq > .3 && PLACE !== "stage" && PLACE !== "page") { x.font = "500 10px ui-monospace, SFMono-Regular, Menlo, monospace"; x.textAlign = "left"; x.textBaseline = "middle";
          var lb = "stopped · Purser Security", lw = x.measureText(lb).width; if (q[0] + 12 + lw + 10 < W - 4) {
          x.fillStyle = col(RED, (1 - ph) * fq + .2); x.fillText(lb, q[0] + 15, q[1] - 10.5); } } } });
    ${/* The network over it. */""}
    for (var ni = 0; ni < nodes.length; ni++) proj(nodes[ni].lo, nodes[ni].la, rot * .8, 1.14, NP[ni]);
    x.lineWidth = 1;
    edges.forEach(function (e) {
      var a = NP[e[0]], b = NP[e[1]], z = (a[2] + b[2]) / 2, fd = Math.min(fade(a[0]), fade(b[0])); if (z < -.35 || fd <= 0) return;
      x.strokeStyle = col(C, (.08 + .24 * Math.max(0, z + .35)) * fd); x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke();
      if (z > -.1) {
        ${/* A packet runs each line; about one in four is stopped half way by Purser Security (red), the rest arrive (green). */""}
        var f = (s * .22 + e[2]) % 1, stop = e[2] < .27, ff = stop ? Math.min(f, .52) : f, px = a[0] + (b[0] - a[0]) * ff, py = a[1] + (b[1] - a[1]) * ff;
        if (stop && f > .52) { var k2 = Math.min(1, (f - .52) / .1), al = (1 - Math.max(0, (f - .8) / .2)) * fd;
          x.strokeStyle = col(RED, .95 * al); x.lineWidth = 1.6; x.beginPath(); x.moveTo(px - 4, py - 4); x.lineTo(px + 4, py + 4); x.moveTo(px + 4, py - 4); x.lineTo(px - 4, py + 4); x.stroke();
          x.strokeStyle = col(RED, .5 * (1 - k2) * al); x.beginPath(); x.arc(px, py, 4 + k2 * 16, 0, 7); x.stroke(); x.lineWidth = 1; }
        else { x.fillStyle = col(C, .95 * fd); x.beginPath(); x.arc(px, py, 1.7, 0, 7); x.fill(); x.fillStyle = col(C, .2 * fd); x.beginPath(); x.arc(px, py, 5, 0, 7); x.fill();
          if (!stop && f > .9) { var g2 = (f - .9) / .1; x.strokeStyle = col(GRN, .8 * (1 - g2) * fd); x.lineWidth = 1.4; x.beginPath(); x.arc(b[0], b[1], 6 + g2 * 14, 0, 7); x.stroke(); x.lineWidth = 1; } } }
    });
    ${/* Rays out of the Earth into the field, as the network reaches the page. */""}
    if (PLACE !== "hero") RAYS.forEach(function (r, i) { var a = NP[r[0]]; if (a[2] < 0) return;
      var gr = x.createLinearGradient(a[0], a[1], W * .05 * i, H * r[1]); gr.addColorStop(0, col(C, .28)); gr.addColorStop(1, col(C, 0));
      x.strokeStyle = gr; x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(W * .05 * i, H * r[1]); x.stroke(); });
    NP.forEach(function (p, i) { var fd = fade(p[0]); if (p[2] < -.15 || fd <= 0) return; var a = (.3 + .7 * Math.max(0, p[2])) * fd, sz = (PLACE === "stage" ? 17 : 30) * (.7 + .4 * Math.max(0, p[2]));
      var hl = x.createRadialGradient(p[0], p[1], 0, p[0], p[1], sz * 1.6); hl.addColorStop(0, col(C, .16 * a)); hl.addColorStop(1, col(C, 0));
      x.fillStyle = hl; x.beginPath(); x.arc(p[0], p[1], sz * 1.6, 0, 7); x.fill();
      if (nodes[i].k === "spark") { sz *= 1.15; var pr = (s * .6 + i * .3) % 1; x.strokeStyle = col(C, (1 - pr) * .35 * a); x.lineWidth = .8; x.beginPath(); x.arc(p[0], p[1], sz * (.8 + pr * .9), 0, 7); x.stroke(); x.lineWidth = 1; }
      glyph(nodes[i].k, p[0], p[1], sz, a);
      var tg = PLACE === "stage" ? null : TAGS[i]; if (tg && p[2] > .05 && W >= 700) {
        x.font = "400 10px ui-monospace, SFMono-Regular, Menlo, monospace"; x.textBaseline = "middle"; var tw = x.measureText(tg).width;
        var lf = p[0] + sz * 1.1 + 22 + tw + 12 > W - 8, dir = lf ? -1 : 1, lx = p[0] + dir * sz * 1.1, ly = p[1] - sz * .9, bx = lf ? lx - 10 - tw - 12 : lx + 10;
        if (bx < 8 || bx + tw + 12 > W - 4 || p[0] > W - 6) return;
        x.strokeStyle = col(C, .22 * a); x.lineWidth = .7; x.beginPath(); x.moveTo(p[0] + dir * sz * .55, p[1] - sz * .45); x.lineTo(lx, ly); x.lineTo(lx + dir * 10, ly); x.stroke();
        x.textAlign = "left"; x.fillStyle = col(C, .62 * a); x.fillText(tg, bx + 6, ly + .5); } });
    ${/* Blinks: a few red and green points, as alerts and confirmations far off. */""}
    blinks.forEach(function (b) { var v = .5 + .5 * Math.sin(s * 1.4 + b.p); if (v < .2) return;
      x.fillStyle = col(b.red ? RED : GRN, .55 * v); x.beginPath(); x.arc(b.x, b.y, 1.6, 0, 7); x.fill();
      x.fillStyle = col(b.red ? RED : GRN, .12 * v); x.beginPath(); x.arc(b.x, b.y, 5, 0, 7); x.fill(); });
  }
  ${/* The cost cap: a backdrop never takes more than about a sixth of the main thread. A frame that cost k ms waits at least */""}
  ${/* 6k ms for the next (never under 32 ms: about 30 a second at 60, 120 or 144 Hz; never over half a second), and a */""}
  ${/* window without focus draws at most 4 frames a second. */""}
  var on = true, raf = 0, last = 0, gap = 32, focused = !document.hasFocus || document.hasFocus();
  function loop(t) { raf = 0; if (!on) return; if (t - last > (focused ? gap : Math.max(gap, 250))) { last = t; var c0 = performance.now(); frame(t); gap = Math.max(32, Math.min(500, gap * .8 + (performance.now() - c0) * 6 * .2)); } raf = requestAnimationFrame(loop); }
  window.addEventListener("blur", function () { focused = false; });
  window.addEventListener("focus", function () { focused = true; });
  var ready = false;
  function start() { if (!ready) return; if (still) { frame(9000); return; } if (!raf && on) raf = requestAnimationFrame(loop); }
  ${/* The first picture waits for the page to finish loading, so the Earth's points never hold up its load event. */""}
  var go = function () { ready = true; layout(); frame(9000); start(); };
  if (document.readyState === "complete") go(); else window.addEventListener("load", go, { once: true });
  if (window.ResizeObserver) new ResizeObserver(function () { if (!ready) return; layout(); frame(last || 9000); }).observe(c);
  if (window.IntersectionObserver) new IntersectionObserver(function (es) { on = es[0].isIntersecting && !document.hidden; start(); }).observe(c);
  document.addEventListener("visibilitychange", function () { on = !document.hidden; start(); });
  start();
})();`;
