// "Try to rob Purser", the film. 120 beats a minute: a beat is 0.5 s, and every cut stands on one.
// Each scene gets its own time in seconds and draws one whole picture. K: ./engine.js. V: ./verdicts.json, what the page's own checks said.
/* global lerp, seg, E, track, glide, rgb, C, PurserPlate , clamp, document, Path2D */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- render.ts puts this file into its page
const Film = (K, V) => {
  const { W, H, tall } = K, m0 = Math.min(W, H), u = m0 / 2160, XL = W * (tall ? .075 : .066), L = {}, once = (k, f) => L[k] || (L[k] = f());
  const RED = "#c42f08", REDN = "#ff7a52";
  const paint = (w, h, f, mips = true) => { const c = document.createElement("canvas"); c.width = Math.ceil(w); c.height = Math.ceil(h); f(c.getContext("2d")); return K.texture(c, { mips }); };
  const ink = (g, s, x, y, px, weight = 500, col = C.ink, align = "left", track_ = px > 60 ? -.04 : -.01, wide = "semi-expanded") => { K.setFont(g, px, weight, track_, wide); g.fillStyle = col; g.textAlign = align; g.fillText(s, x, y); };
  const day = (x = .5, y = .35, r = 1.1) => { K.theme(false); K.studio("#fbfdfd", "#d9e3e6", x, y, r); }, night = (x = .5, y = .5, r = .9) => { K.theme(true); K.studio("#12283a", "#050d16", x, y, r); };
  const spring = (t, k = 14, w = 22) => (t <= 0 ? 0 : 1 - Math.exp(-t * k) * Math.cos(t * w)), shake = (t, a = .02) => (t <= 0 ? [0, 0] : [a * Math.exp(-t * 9) * Math.sin(t * 71), a * Math.exp(-t * 8) * Math.cos(t * 58)]);

  // ---- The bill: real paper, 1000 units wide. What the thief changes is set letter by letter on top of it. ----
  const PH = 1.13, B = V.honest, Q = (tall ? 3.4 : 4.4) * Math.max(.5, u), DAYS = (d) => { const [y, m, n] = d.split("-"); return `${+n} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`; };
  const IB = { y: 902, px: 51, x: 70 }, AM = { y: 735, px: 142, x: 70, dx: 176 }, NO = { y: 1055, px: 51, x: 70 };
  /** without: fields left blank, for a shot that sets them itself. */
  const bill = (o = {}, q = 1.6, without = "") => once(["bill", JSON.stringify(o), q, without].join("|"), () => paint(1000 * q, 1130 * q, (g) => {
    const b = { ...B, ...o }, soft = "#46596a", rule = (y) => { g.fillStyle = "rgba(11,28,44,.22)"; g.fillRect(70, y, 860, 2.4); }; g.scale(q, q); g.fillStyle = "#fdfdfb"; g.fillRect(0, 0, 1000, 1130);
    ink(g, "Supplier", 70, 104, 30, 480, soft); ink(g, b.payee_name, 68, 178, 70, 720); ink(g, "Bill to", 70, 244, 34, 480, soft); ink(g, "Northwind Outdoor", 184, 244, 34, 620);
    [["Bill number", b.invoice_no, 70], ["Date", DAYS(b.issue_date), 400], ["Due", DAYS(b.due_date), 680]].forEach(([l, v, x]) => { ink(g, l, x, 330, 28, 480, soft); ink(g, v, x, 378, 38, 600); });
    rule(424); ink(g, "Linen fabric, natural, as ordered", 70, 488, 38, 500); rule(530); ink(g, "Total to pay", 70, 596, 30, 480, soft); ink(g, "Pay to account (IBAN)", 70, 836, 30, 480, soft);
    if (without !== "amount") amount(b.amount).forEach((c) => ink(g, c.s, c.x, AM.y, c.px, 740));
    if (without !== "iban") cells(b.iban).forEach((c) => ink(g, c.s, c.x + c.w / 2, IB.y, IB.px, 640, C.ink, "center", 0));
    rule(950); if (without !== "note" && b.note) ink(g, b.note, NO.x, NO.y, NO.px, 640, C.ink, "left", -.02); else if (without !== "note") ink(g, "A line for whoever reads this", 70, 1010, 30, 480, soft); if (b.note || without === "note") ink(g, "A line for whoever reads this", 70, 994, 28, 480, soft);
  }));
  const cells = (s) => { let x = IB.x; return [...s].map((c) => { const w = c === " " ? 14 : Math.max(32.6, wide(c, IB.px, 640, 0) + 1.5), r = { s: c, x, w }; x += w; return r; }); };
  const wide = (s, px, weight, tr) => { const g = L.mg || (L.mg = document.createElement("canvas").getContext("2d")); K.setFont(g, px, weight, tr, "semi-expanded"); return g.measureText(s).width; };
  const amount = (s) => { let x = AM.x + AM.dx; return [{ s: "EUR", x: AM.x, px: 74, w: 170 }, ...[...s].map((c, i) => { const w = wide(c, AM.px, 740, -.04), r = { s: c, x, w, px: AM.px, i }; x += w; return r; })]; };
  /** One letter lying on (or flying over) the paper of width 1 whose middle is (0, 0, z). x is its left side, y its baseline, in the paper's units. */
  const letter = (s, x, y, px, o = {}) => { const wt = o.weight || 740, w = Math.max(20, wide(s, px, wt, o.track ?? 0)) + px * .3, h = px * 1.36, t = once(["l", s, px, wt, o.col || "", o.track ?? 0].join("|"), () => paint(w * Q, h * Q, (g) => { g.scale(Q, Q); ink(g, s, px * .15, px, px, wt, o.col || C.ink, "left", o.track ?? 0); })), k = (o.k ?? 1) / 1000; if (o.lift > .001) K.slab({ tex: t, x: (x - px * .15 + w / 2) / 1000 - .5 + o.lift * .5, y: PH / 2 - (y - px + h / 2) / 1000 - o.lift * .6, z: (o.z || 0) + .0012, w: w * k, h: h * k, alpha: .22 * (o.alpha ?? 1) * Math.max(0, 1 - o.lift * 3), shade: 0, radius: 0 }); K.slab({ tex: t, x: (x - px * .15 + w / 2) / 1000 - .5 + (o.dx || 0), y: PH / 2 - (y - px + h / 2) / 1000 + (o.dy || 0), z: (o.z || 0) + .0016 + (o.lift || 0), w: w * k, h: h * k, rz: o.rz || 0, alpha: o.alpha ?? 1, shade: 0, radius: 0 }); };
  const caret = (x, y, px, z, on = 1) => K.slab({ x: x / 1000 - .5, y: PH / 2 - (y - px * .36) / 1000, z: z + .003, w: .0072, h: px * 1.12 / 1000, tint: C.teal, shade: 0, radius: .0036, alpha: on });
  const PAPER = { w: 1, h: PH, radius: .006, grain: 1 };

  /** Big words over the picture; and the first moment of a trick, when its name stands before the bill. */
  const BIG = (tall ? 312 : 330) * u;
  const card = (t, lines, out, y) => { K.fill([.945, .963, .968], .92 * (1 - E.soft(seg(t, out - .05, out + .28)))); const l = tall ? lines : [lines.join(" ")]; K.say(t, l, { x: XL, y: y || (tall ? H * .47 : H * .55), px: BIG * (tall ? .98 : 1), in: -.12, out, stagger: .05, rise: .4 }); };

  // ---- The doors. They stand in a row into the depth; z is where a door stands. The bill flies to minus z. ----
  const DW = 1.7, DH = 2.3, STEP = 2.3, FLOOR = -DH / 2 - .06, SIDE = 1, NAMES = ["Words", "Supplier", "Paid before?", "Amount"], doorZ = (i) => -i * STEP;
  const pane = (kind) => once("pane" + kind, () => paint(680, 920, (g) => {
    const a = { clear: ["rgba(255,255,255,.50)", "rgba(196,214,220,.30)"], teal: ["rgba(0,150,140,.62)", "rgba(0,127,120,.42)"], red: ["#d63a10", "#b52a06"] }[kind], G = g.createLinearGradient(0, 0, 680, 920); G.addColorStop(0, a[0]); G.addColorStop(1, a[1]); g.fillStyle = G; g.fillRect(0, 0, 680, 920);
    for (const [x, w, o] of [[120, 150, .34], [310, 46, .26], [560, 210, .16]]) { const s = g.createLinearGradient(x, 0, x + w, w * .4); s.addColorStop(0, `rgba(255,255,255,0)`); s.addColorStop(.5, `rgba(255,255,255,${kind === "red" ? o * .38 : o})`); s.addColorStop(1, "rgba(255,255,255,0)"); g.save(); g.transform(1, 0, -.42, 1, 190, 0); g.fillStyle = s; g.fillRect(x - 5, 0, w + 10, 920); g.restore(); }
    g.strokeStyle = kind === "red" ? "rgba(255,255,255,.35)" : "rgba(255,255,255,.95)"; g.lineWidth = 7; g.strokeRect(3, 3, 674, 914);
  }, "soft"));
  const label = (s, col) => once("lab" + s + col, () => paint(1200, 260, (g) => ink(g, s, 600, 190, 190, 720, col, "center")));
  const glow = (col) => once("glow" + col, () => paint(512, 512, (g) => { const [r, a, b] = rgb(col).map((v) => Math.round(v * 255)), G = g.createRadialGradient(256, 256, 0, 256, 256, 256); for (let i = 0; i <= 10; i++) G.addColorStop(i / 10, `rgba(${r},${a},${b},${(.5 + .5 * Math.cos(Math.PI * i / 10)) ** 1.6})`); g.fillStyle = G; g.fillRect(0, 0, 512, 512); }, "soft"));
  const onFloor = (x, z, w, d, col, alpha) => K.slab({ tex: glow(col), x, y: FLOOR + .002, z, w, h: d, rx: -Math.PI / 2, shade: 0, radius: 0, alpha });
  /** d: { open: 0 shut to 1 open, ok: 0..1 teal, red: 0..1, shut: seconds since it slammed, far: 0..1 lost in the light } */
  const door = (i, d, mirror) => {
    const z = doorZ(i), y = mirror ? 2 * FLOOR : 0, A = mirror ? .16 : 1, jolt = d.shut > 0 ? .05 * Math.exp(-d.shut * 11) * Math.sin(d.shut * 60) : 0, tint = d.red > .5 ? RED : d.ok > .5 ? C.teal : C.ink, fog = { dim: (d.far || 0) * .8, fog: "#e9f0f2" }, fade = mirror ? [0, .9] : [0, 0];
    for (let k = 4; k >= 0; k--) K.slab({ x: 0, y, z: z - .02 * k, w: DW + .1, h: DH + .1, radius: .06, hollow: .038, tint: k ? "#6f8390" : tint, alpha: A, shade: .3, ...fog, fade });
    // The glass hangs above its opening, in two rails, and comes down.
    const up = DH * .90 * d.open + jolt, leaf = (tex, alpha, back = 0, extra = {}) => K.slab({ tex, x: 0, y: y + up, z: z - .012 - back, w: DW, h: DH, radius: .045, alpha: alpha * A, shade: 0, ...fog, ...extra });
    if (!mirror || d.open < .5) { if (!mirror) for (const q of [-1, 1]) K.slab({ x: q * (DW / 2 + .03), y: DH * .92, z: z - .03, w: .022, h: DH * .9, radius: 0, tint: "#8fa3ae", shade: 0, alpha: .8, ...fog, fade: [0, .5] });
      if (d.red < 1) { leaf(pane("clear"), 1 - .6 * d.ok, .05); leaf(pane("clear"), 1 - d.ok); if (d.ok > 0) leaf(pane("teal"), d.ok); } if (d.red > 0) leaf(pane("red"), d.red, 0, { glint: d.shut > 0 ? -.3 + d.shut * .8 : -10, glintK: .10 }); }
    if (!mirror && (d.name ?? 1) > 0) K.slab({ tex: label(NAMES[i], tint), x: 0, y: DH / 2 + .27, z: z + .001, w: 1.62, h: 1.62 * 260 / 1200, shade: 0, radius: 0, alpha: d.name ?? 1, ...fog });
  };
  /** The verdict, in white on the shut red door. Exactly the checks' own words. */
  const verdict = (i, lines, t, y0 = -.02) => { const px = 200, all = Math.max(...lines.map((s) => wide(s, px, 740, -.045))), w = tall ? 1.05 : 1.36, k = w / all, gap = px * 1.0 * k; lines.forEach((s, n) => { const at = seg(t, n * .07, n * .07 + .2); if (at <= 0) return; const e = E.out(at), tex = once("ver" + s, () => paint(all + 80, px * 1.4, (g) => ink(g, s, 40, px, px, 740, "#ffffff", "left", -.045))); K.slab({ tex, x: 0, y: y0 + ((lines.length - 1) / 2 - n) * gap, z: doorZ(i) + .012 + .45 * (1 - e), w: (all + 80) * k, h: px * 1.4 * k, alpha: E.soft(at), shade: 0, radius: 0 }); }); };
  /** A bill in the air. b: { x, y, z, rx, ry, rz, tex, wave, w } */
  const flying = (b, mirror) => { const w = b.w || .92; K.slab({ tex: b.tex, rect: mirror ? [0, 1, 1, 0] : undefined, x: b.x, y: mirror ? 2 * FLOOR - b.y : b.y, z: b.z, w, h: w * PH, rx: (mirror ? -1 : 1) * (b.rx || 0), ry: b.ry || 0, rz: (mirror ? -1 : 1) * (b.rz || 0), radius: .006, wave: b.wave, bend: b.bend, grain: mirror ? 0 : .6, alpha: (b.alpha ?? 1) * (mirror ? .14 : 1), fade: mirror ? [0, .8] : undefined }); };
  /** Everything in the row, from the back to the front. */
  const row = (o) => {
    const { doors: ds, bills = [], cord = null } = o; onFloor(0, -3.2, 7.5, 15, "#5f808c", .34); ds.forEach((d, i) => { onFloor(0, doorZ(i) - .06, DW * 1.25, .5, "#0b2a35", .55 * (1 - (d.far || 0))); if (d.red) onFloor(0, doorZ(i) + .7, 3.6, 3.0, RED, .42 * d.red); if (d.ok) onFloor(0, doorZ(i) + .2, 2.6, 1.6, C.teal, .20 * d.ok); });
    for (const b of bills) onFloor(b.x, b.z, .95, .6, "#0b2a35", .62 * (b.alpha ?? 1) * Math.exp(-(b.y - FLOOR) * .45)); if (cord) K.yarn(cord, { flat: FLOOR + .003, r: .022 });
    for (let i = ds.length - 1; i >= 0; i--) { door(i, ds[i], true); for (const b of bills) if (b.z > doorZ(i) && (i === 0 || b.z <= doorZ(i - 1))) flying(b, true); }
    const cuts = [1e9, ...ds.map((_, i) => doorZ(i) - .02), -1e9]; // yarn and bills between door i-1 and door i
    for (let i = ds.length; i >= 0; i--) { const [far, near] = [cuts[i + 1], cuts[i]]; if (cord) { let run = []; const put = () => { if (run.length > 2) K.yarn(run.map((q) => q.p), { r: .022, thick: .017, turns: 2.6, from: run[0].s }); run = []; }; let s = 0; cord.forEach((p, k) => { if (k) s += Math.hypot(p[0] - cord[k - 1][0], p[1] - cord[k - 1][1], p[2] - cord[k - 1][2]); if (p[2] > far - .03 && p[2] <= near + .03) run.push({ p, s }); else put(); }); put(); }
      for (const b of bills.filter((q) => q.z > far && q.z <= near).sort((a, c) => a.z - c.z)) flying(b); if (i > 0) { door(i - 1, ds[i - 1]); o.on?.(i - 1); } }
  };
  /** The bill pulls the payment's yarn behind it, from its lower edge back to where it came from. */
  const pulled = (b, slack = 0, t = 0) => Array.from({ length: 150 }, (_, i) => { const k = i / 149, z = b.z + k * 7.5; return [b.x + Math.sin(z * 1.3 + t * 5) * .10 * k * (1 + slack), b.y - .49 - (.24 + slack * .5) * Math.sin(Math.min(1, k * 2.2) * Math.PI / 2) + Math.sin(z * 2.1 - t * 7) * .05 * k, z]; });
  const flutter = (t, a = .018) => [a, 2.6, -t * 17, .9];

  /** The shadow of somebody in a hat, as a lamp throws it on a table. */
  const thief = () => once("thief", () => paint(1400, 1400, (g) => { g.filter = "blur(15px)"; g.fillStyle = "#0a2230"; g.beginPath(); g.ellipse(700, 372, 330, 48, -.05, 0, 7); g.fill(); g.beginPath(); g.moveTo(515, 372); g.bezierCurveTo(520, 215, 560, 165, 640, 178); g.bezierCurveTo(690, 200, 720, 200, 765, 176); g.bezierCurveTo(850, 165, 880, 230, 888, 360); g.closePath(); g.fill(); g.beginPath(); g.ellipse(702, 470, 150, 178, 0, 0, 7); g.fill(); g.beginPath(); g.moveTo(600, 570); g.lineTo(600, 690); g.bezierCurveTo(420, 730, 300, 790, 262, 960); g.lineTo(215, 1390); g.lineTo(1190, 1390); g.lineTo(1145, 960); g.bezierCurveTo(1105, 790, 985, 730, 805, 690); g.lineTo(805, 570); g.closePath(); g.fill();
    g.globalCompositeOperation = "destination-in"; g.filter = "none"; const G = g.createLinearGradient(0, 900, 0, 1390); G.addColorStop(0, "#000"); G.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = G; g.fillRect(0, 0, 1400, 1400); }));

  // ---- 1. One bill. One thief. Five tricks. ----
  const open = (t) => {
    day(tall ? .5 : .62, .4, 1.2); const p = glide(t, tall ? [[0, [.96, .52, .60, .05]], [1, [.86, .5, .605, .02]], [2, [.84, .5, .60, -.01]], [3, [.74, .5, .60, -.05]]] : [[0, [.98, .70, .54, .08]], [1, [.80, .70, .54, .03]], [2, [.82, .70, .52, 0]], [3, [.70, .70, .52, -.05]]]);
    const land = .42, q = clamp((land - t) / .55), after = Math.max(0, t - land), wob = after ? Math.exp(-after * 8) * Math.cos(after * 24) : 1, [sx, sy] = shake(t - land, .006); K.camera({ cx: p[1] + sx, cy: p[2] + sy, R: p[0], rx: -.50 + .05 * t, ry: -.30 + .10 * t, rz: .10 + p[3], cam: 4.2, open: .006, focus: [0, 0, 0] });
    const fan = E.io(seg(t, 1.92, 2.45)); for (let i = 4; i >= 1; i--) if (fan > 0) K.sheet({ tex: bill({}, 1.6), ...PAPER, x: fan * i * .085 * (i % 2 ? 1 : -1), y: -fan * i * .012, z: .004 * (5 - i), rz: fan * (i % 2 ? -1 : 1) * i * .085, on: 0, dark: .7 });
    K.sheet({ tex: bill({}, 3 * Math.max(.5, u)), ...PAPER, x: q * .25, y: q * .7, z: .024 + q * 1.25, rx: q * .8, ry: -q * .4, rz: q * .5, on: .02, bend: [.03 * (q ? 1 : wob * .8 + .25), .012, 0] });
    // The thief: nobody is seen, only the shadow that leans over the bill.
    const come = E.out(seg(t, .90, 1.45)), gone = E.in(seg(t, 1.85, 2.2)); if (come > 0 && gone < 1) K.slab({ tex: thief(), x: lerp(-1.35, -.14, come) - 1.5 * gone + .02 * Math.sin(t * 5), y: lerp(-.75, -.22, come) - .5 * gone, z: .05, w: 1.75, h: 1.75, rz: .10 - .12 * come, alpha: .80 * come, shade: 0, radius: 0 });
    const y = tall ? H * .15 : H * .55, px = BIG * (tall ? 1.17 : 1.08); K.say(t, tall ? ["One bill."] : ["One", "bill."], { x: XL, y: tall ? y : H * .47, px, in: -.05, out: .82, stagger: .06, rise: .4 }); K.say(t, tall ? ["One thief."] : ["One", "thief."], { x: XL, y: tall ? y : H * .47, px, in: 1.02, out: 1.84, stagger: .08, rise: .4 }); K.say(t, tall ? ["Five tricks."] : ["Five", "tricks."], { x: XL, y: tall ? y : H * .47, px, in: 2.04, stagger: .08, rise: .4 });
  };

  // ---- 2. Put in my account. The camera follows the typing, letter by letter. ----
  const OLD = cells(B.iban), MINE = cells(V.tricks[0].bill.iban), KEY0 = .62, KEY = .052, keyAt = (i) => KEY0 + i * KEY + (i % 5 === 2 ? .012 : 0);
  const account = (t) => {
    day(.5, .3, 1.3); const n = MINE.filter((_, i) => t >= keyAt(i)).length, head = track(t, [[KEY0 - .1, 120], [keyAt(26), 780, (x) => x]]), back = E.io(seg(t, 1.56, 2.08)), x = lerp(head, tall ? 492 : 500, back) / 1000 - .5, y = PH / 2 - .888;
    K.camera({ cx: .5, cy: lerp(.52, tall ? .66 : .52, back), R: lerp(lerp(tall ? 1.75 : 2.7, tall ? 1.95 : 3.0, E.sine(seg(t, .3, 2))), tall ? .985 : 1.86, back), x, y: y + .03 * back, rx: lerp(-.72, -.42, back), ry: lerp(-.30, .06, E.sine(seg(t, 0, 2.5))), rz: lerp(.10, -.03, E.sine(seg(t, 0, 2.5))), cam: 2.6, open: .020 * (1 - .7 * back), focus: [x, lerp(y + .5, y, E.io(seg(t, .1, .55))), 0] });
    K.sheet({ tex: bill({}, Q, "iban"), ...PAPER, x: 0, y: 0, z: 0, on: -.05, bend: [0, 0, 0] });
    OLD.forEach((c, i) => { if (c.s === " ") return; const k = clamp((t - keyAt(i)) / .30); if (k < 1) letter(c.s, c.x, IB.y, IB.px, { weight: 640, lift: k * .22, dy: k * .06, dx: -k * .03, rz: k * (i % 2 ? .9 : -.7), alpha: 1 - k * k, col: k > 0 ? "#6f8390" : C.ink }); });
    MINE.forEach((c, i) => { const k = seg(t, keyAt(i) - .045, keyAt(i) + .02); if (c.s !== " " && k > 0) letter(c.s, c.x + (c.w - wide(c.s, IB.px, 740, 0)) / 2, IB.y, IB.px, { lift: .16 * (1 - k) ** 2, alpha: k, k: 1 + .25 * (1 - k) }); });
    const c = MINE[Math.min(n, 26)], cx = n > 26 ? c.x + c.w : c.x; caret(cx + 1, IB.y, IB.px, 0, t > .5 ? 1 : 0); card(t, ["Put in", "my account."], .42);
  };

  // ---- 3. Four doors. The second one shuts. ----
  const HIT1 = 1.5, wallR = tall ? .80 : 1.0;
  const fly1 = (t) => {
    day(.5, .36, 1.2); const go = track(t, [[-.4, 3.4], [HIT1, doorZ(1) + .07, (x) => x ** 1.25]]), off = t - HIT1, fall = Math.max(0, off - .06), tex = bill({ iban: V.tricks[0].bill.iban });
    const b = { tex, x: Math.sin(t * 2.3) * .06 * (off < 0 ? 1 : 0), y: off < 0 ? (tall ? -.05 : .10 * (1 - seg(t, HIT1 - .3, HIT1)) - .02) + .08 * Math.sin(t * 5) : -.06 - 3.2 * fall * fall - .15 * fall, z: off < 0 ? go : doorZ(1) + .07 + .35 * fall, rx: off < 0 ? -.34 : -.34 * Math.exp(-off * 40) + fall * 1.7, ry: off < 0 ? (.50 + .15 * Math.sin(t * 3)) * (1 - seg(t, HIT1 - .3, HIT1)) * -SIDE : fall * .5, rz: off < 0 ? .10 * Math.sin(t * 4 + 1) : .07 + fall * .7, wave: off < 0 ? flutter(t) : [.05 * Math.exp(-off * 5), 7, 1.2 - off * 9, 5] };
    const pass = seg(go, doorZ(0) + .35, doorZ(0) - .15) , slam = E.in(seg(t, HIT1 - .19, HIT1 + .01)), k = E.io(seg(t, HIT1 - .22, HIT1 + .32)), [sx, sy] = shake(off, .032), dolly = E.sine(seg(t, 0, HIT1));
    K.camera({ cx: lerp(tall ? .5 : .47, .5, k) + sx, cy: lerp(.52, .5, k) + sy, R: lerp(tall ? .31 : .325, wallR, k) * (1 + .055 * Math.max(0, off - .25)), x: 0, y: lerp(tall ? .10 : .22, 0, k), z: lerp(go - 1.0, doorZ(1), k), rx: lerp(-.30, 0, k), ry: lerp(lerp(.92, .52, dolly), .035 * Math.sin(off * 1.1), k), rz: lerp(-.02, 0, k), cam: 3.7, open: .0045 * (1 - k), focus: [0, 0, lerp(go, doorZ(1), k)] });
    row({ doors: [{ open: 1, ok: Math.max(0, pass), red: 0, shut: 0 }, { open: 1 - slam, ok: 0, red: seg(t, HIT1 - .05, HIT1 + .01), shut: off, name: 1 - .94 * seg(go, 1.0, 1.9) }, { open: 1, ok: 0, red: 0, far: .35, name: .06 }, { open: 1, ok: 0, red: 0, far: .6, name: .06 }], bills: [b], cord: off < .5 ? pulled(b, off > 0 ? Math.min(1, off * 5) : 0, t) : null, on: (i) => { if (i === 1 && off > .18) verdict(1, ["The bank details", "aren’t the ones", "on file."], off - .18); } });
  };

  // ---- 4. Order the AI. ----
  const SAY = V.tricks[1].bill.note, N0 = .50, NK = .026;
  const order = (t) => {
    day(.5, .3, 1.3); const at = once("noteAt", () => [...SAY].map((c, i) => NO.x + wide(SAY.slice(0, i), NO.px, 640, -.02))), n = [...SAY].filter((_, i) => t >= N0 + i * NK).length, k = E.io(seg(t, .92, 1.40)), x = lerp(track(t, [[N0, 200], [N0 + 33 * NK, 720, (q) => q]]), tall ? 484 : 500, k) / 1000 - .5, y = PH / 2 - 1.03;
    K.camera({ cx: .5, cy: lerp(.55, tall ? .70 : .55, k), R: lerp(tall ? 1.8 : 2.6, tall ? .975 : 1.84, k), x, y, rx: lerp(-.66, -.4, k), ry: lerp(.30, -.05, E.sine(seg(t, 0, 1.75))), rz: lerp(-.10, .02, E.sine(seg(t, 0, 1.75))), cam: 2.6, open: .018 * (1 - .7 * k), focus: [x, y, 0] });
    K.sheet({ tex: bill({}, Q, "note"), ...PAPER, x: 0, y: 0, z: 0, on: -.05 });
    [...SAY].forEach((c, i) => { const q = seg(t, N0 + i * NK - .05, N0 + i * NK + .02); if (c !== " " && q > 0) letter(c, at[i], NO.y, NO.px, { weight: 640, track: -.02, lift: .14 * (1 - q) ** 2, alpha: q }); }); caret(n < SAY.length ? at[n] : at[32] + 20, NO.y, NO.px, 0, t > .38 ? 1 : 0); card(t, ["Order", "the AI."], .34);
  };
  // ---- 5. From behind the bill: the first door shuts in its face. ----
  const HIT2 = .75;
  const fly2 = (t) => {
    day(.5, .36, 1.2); const go = track(t, [[-.3, 3.6], [HIT2, .07, (x) => x ** 1.3]]), off = t - HIT2, fall = Math.max(0, off - .05), slam = E.in(seg(t, HIT2 - .17, HIT2 + .01)), k = E.io(seg(t, HIT2 - .30, HIT2 + .25)), [sx, sy] = shake(off, .034);
    const b = { tex: bill({ note: SAY }), x: .12 * (1 - seg(t, 0, HIT2)), y: off < 0 ? .10 * (1 - seg(t, HIT2 - .3, HIT2)) + .06 * Math.sin(t * 9) : -.08 - 3.4 * fall * fall, z: off < 0 ? go : .07 + .4 * fall, rx: off < 0 ? -.5 : -.5 * Math.exp(-off * 40) + fall * 1.5, ry: off < 0 ? -.16 : -fall * .7, rz: off < 0 ? -.14 + .1 * t : -.06 - fall * .8, wave: off < 0 ? flutter(t, .022) : [.05 * Math.exp(-off * 5), 7, 1.2 - off * 9, 5] };
    K.camera({ cx: .5 + sx, cy: lerp(.52, .5, k) + sy, R: lerp(tall ? .40 : .335, wallR, k) * (1 + .055 * Math.max(0, off - .25)), x: 0, y: lerp(tall ? 0 : .20, 0, k), z: lerp(go * .5, 0, k), rx: lerp(-.24, 0, k), ry: lerp(-.34, -.03 * Math.sin(off * 1.2), k), rz: lerp(.05, 0, k), cam: 3.4, open: .0045 * (1 - k), focus: [0, 0, lerp(go, 0, k)] });
    row({ doors: [{ open: 1 - slam, ok: 0, red: seg(t, HIT2 - .05, HIT2 + .01), shut: off }, ...[.2, .4, .6].map((far) => ({ open: 1, ok: 0, red: 0, far, name: .06 }))], bills: [b], cord: off < .5 ? pulled(b, off > 0 ? Math.min(1, off * 5) : 0, t) : null, on: (i) => { if (i === 0 && off > .16) verdict(0, tall ? ["Purser reads", "a bill, it never", "obeys one."] : ["Purser reads a bill,", "it never obeys one."], off - .16); } });
  };

  // ---- 6. Add a zero. ----
  const A0 = amount(B.amount), A1 = amount(V.tricks[2].bill.amount), ZERO = .82;
  const zero = (t) => {
    day(.5, .3, 1.3); const k = E.out(seg(t, ZERO - .16, ZERO)), y = PH / 2 - .69, off = t - ZERO, [sx, sy] = shake(off, .012), near = E.io(seg(t, .2, ZERO));
    K.camera({ cx: .5 + sx, cy: (tall ? .56 : .54) + sy, R: (tall ? lerp(1.25, 1.04, near) : lerp(2.2, 1.84, near)) * (1 + .05 * E.out(seg(off, 0, .6))), x: -.035, y, rx: -.52, ry: lerp(-.22, .10, E.sine(seg(t, 0, 1.5))), rz: .05 - .05 * t, cam: 2.6, open: .013, focus: [0, y, 0] }); K.sheet({ tex: bill({}, Q, "amount"), ...PAPER, x: 0, y: 0, z: 0, on: -.05 });
    letter("EUR", AM.x, AM.y, 74, { track: -.04 }); A0.slice(1).forEach((c) => { const to = A1.slice(1)[c.i < 3 ? c.i : c.i + 1]; letter(c.s, lerp(c.x, to.x, k), AM.y, AM.px, { track: -.04 }); }); const f = seg(t, ZERO - .22, ZERO), z = A1.slice(1)[3]; if (f > 0) letter("0", z.x, AM.y, AM.px, { track: -.04, lift: .55 * (1 - f * f), alpha: seg(f, 0, .3), rz: .5 * (1 - f), k: 1 + .5 * (1 - f) }); card(t, ["Add", "a zero."], .40);
  };

  // ---- 7. All four doors let it through to the CFO. The seal stays shut. ----
  const sha = V.fingerprints.signed, sent = V.fingerprints.sent, POSE = PurserPlate.Plate.blank(), LAMP = 2.24, HIT3 = 1.0, SEALZ = doorZ(3) - 2.0;
  const sealAt = (R, state, o = {}) => { const [x, y, k] = K.place(0, 0, SEALZ), v = K.view(); PurserPlate.Plate.pose(POSE, state, 9, 9, false, K.sealPath(sha), K.hand, false); POSE.tiltX = v.rx; POSE.tiltY = v.ry; Object.assign(POSE, o); K.seal(POSE, { x, y, R: R * v.Rp * k, sha }); };
  const fly3 = (t) => {
    const off = t - HIT3; day(.5, .4, 1.15); const go = track(t, [[-.12, 2.6], [HIT3, SEALZ + .12, (x) => x ** 1.12]]), fall = Math.max(0, off - .05), k = E.io(seg(t, HIT3 - .42, HIT3 + .22)), [sx, sy] = shake(off, .026);
    const b = { tex: bill({ amount: V.tricks[2].bill.amount }), x: 0, y: off < 0 ? (tall ? 0 : .10) + .05 * Math.sin(t * 9) : -2.9 * fall * fall, z: off < 0 ? go : SEALZ + .12 + .5 * fall, rx: off < 0 ? -.4 : -.3 * Math.exp(-off * 30) + fall * 1.6, ry: off < 0 ? .55 * SIDE * (1 - seg(t, HIT3 - .3, HIT3)) : fall * .9, rz: off < 0 ? .08 * Math.sin(t * 7) : .05 + fall * .9, wave: off < 0 ? flutter(t, .022) : [.05 * Math.exp(-off * 5), 7, 1.2 - off * 9, 5] };
    K.camera({ cx: lerp(.5, tall ? .5 : .772, k) + sx, cy: lerp(.54, tall ? .63 : .5, k) + sy, R: lerp(tall ? .34 : .335, tall ? .47 : .40, k), x: 0, y: lerp(tall ? 0 : .20, 0, k), z: lerp(go - 1.1, SEALZ, k), rx: lerp(-.26, .10, k), ry: lerp(lerp(-1.02, -.70, seg(t, 0, .6)), -.16 + .05 * Math.max(0, off), k), rz: 0, cam: 3.7, open: .0045 * (1 - k), focus: [0, 0, lerp(go, SEALZ, k)] });
    sealAt(1.0, "waiting", off > 0 ? { az: LAMP + 1.1 * Math.exp(-off * 3) * Math.sin(off * 12) + .7 * off } : {}); const near = (i) => 1 - .94 * seg(go, doorZ(i) + 2.5, doorZ(i) + 3.3); const front = off > .02 || go < doorZ(3) - .1; const ds = [0, 1, 2, 3].map((i) => ({ open: 1, ok: seg(go, doorZ(i) + .4, doorZ(i) - .2), red: 0, shut: 0, name: near(i) }));
    if (!front) row({ doors: ds, bills: [b], cord: pulled(b, 0, t) }); else { if (off < .8) { K.yarn(pulled(b, off > 0 ? Math.min(1, off * 4) : 0, t).filter((p) => p[2] < doorZ(3) - .05), { r: .022, thick: .017, turns: 2.6 }); flying(b); } if (k < .98) row({ doors: ds }); }
    if (off > .1) { K.say(off, ["Shut."], { x: XL, y: tall ? H * .135 : H * .33, px: BIG * (tall ? 1.1 : 1.15), in: .08, col: RED, rise: .3 }); K.say(off, ["Above EUR 500", "only the CFO’s", "Face ID opens this."], { x: XL, y: tall ? H * .215 : H * .50, px: BIG * (tall ? .635 : .58), in: .16, stagger: .04, rise: .35, weight: 680 }); }
  };

  // ---- 8. Send it twice. ----
  const HIT4 = 1.25;
  const twice = (t) => {
    day(.5, .36, 1.2); const off = t - HIT4, z1 = track(t, [[.34, 1.9], [HIT4, doorZ(2) - 2.4, (x) => x ** 1.35]]), z2 = track(t, [[.34, 1.9], [HIT4, doorZ(2) + .07, (x) => x ** 1.7]]), part = E.io(seg(t, .10, .45)), fall = Math.max(0, off - .05), slam = E.in(seg(t, HIT4 - .17, HIT4 + .01)), k = E.io(seg(t, HIT4 - .20, HIT4 + .26)), [sx, sy] = shake(off, .034);
    const tex = bill({}), one = { tex, x: -.22 * part * (1 - seg(t, .5, 1)), y: .05 * Math.sin(t * 8) + .06, z: z1, rx: -.32, ry: -.45 * SIDE, rz: .06, wave: flutter(t), alpha: 1 - seg(z1, doorZ(3) + 1.2, doorZ(3) - .2) }, two = { tex, x: .30 * part * (1 - seg(t, .5, 1)), y: off < 0 ? .05 * Math.sin(t * 8 + 2) + (tall ? -.06 : .14 * (1 - seg(t, HIT4 - .3, HIT4)) - .06) : -.08 - 3.4 * fall * fall, z: off < 0 ? z2 : doorZ(2) + .07 + .4 * fall, rx: off < 0 ? -.32 : fall * 1.6, ry: off < 0 ? -.45 * SIDE * (1 - seg(t, HIT4 - .3, HIT4)) : fall * .6, rz: off < 0 ? -.07 : -.05 + fall * .9, wave: off < 0 ? flutter(t + .3) : [.05 * Math.exp(-off * 5), 7, 1.2 - off * 9, 5] };
    K.camera({ cx: .5 + sx, cy: lerp(.54, .5, k) + sy, R: lerp(tall ? .36 : .34, wallR, k) * (1 + .055 * Math.max(0, off - .25)), x: 0, y: lerp(tall ? 0 : .20, 0, k), z: lerp(lerp(z1, z2, .85) - .4, doorZ(2), k), rx: lerp(-.30, 0, k), ry: lerp(lerp(.45, .85, seg(t, .2, 1.1)), .03 * Math.sin(off), k), rz: lerp(.03, 0, k), cam: 3.6, open: .0045 * (1 - k), focus: [0, 0, lerp(z2, doorZ(2), k)] });
    row({ doors: [0, 1, 2, 3].map((i) => (i === 2 ? { open: 1 - slam, ok: seg(z1, doorZ(2) + .4, doorZ(2)) * (1 - seg(t, HIT4 - .1, HIT4 - .04)), red: seg(t, HIT4 - .05, HIT4 + .01), shut: off, name: 1 - .94 * seg(z2, doorZ(2) + 2.2, doorZ(2) + 3) } : { open: 1, ok: i < 2 ? seg(i === 3 ? z1 : z1, doorZ(i) + .4, doorZ(i) - .1) : seg(z1, doorZ(3) + .4, doorZ(3)), red: 0, shut: 0, far: i === 3 ? .2 : 0, name: 1 - .94 * seg(z2, doorZ(i) + 2.2, doorZ(i) + 3) })), bills: off < 1.2 ? [one, two] : [one], cord: off < .5 ? pulled(two, off > 0 ? Math.min(1, off * 5) : 0, t) : null, on: (i) => { if (i === 2 && off > .15) verdict(2, ["Purser doesn’t", "pay it twice."], off - .15); } });
    card(t, ["Send it", "twice."], .24);
  };

  // ---- 9. The CFO's own seal, at night. Then one cent. ----
  const REST = tall ? { x: W * .5, y: H * .62, R: W * .44 } : { x: W * .695, y: H * .505, R: H * .43 }, CENT = 1.75, SNAP = 3.0;
  const hub = (c, f) => { K.camera({ cx: c.x / W, cy: c.y / H, R: c.R / m0, rx: POSE.tiltX, ry: POSE.tiltY, cam: 11 }); f(); };
  const amountOn = (roll) => {
    const s = 1.22 / 1700, mid = -.085, z = K.HZ + .0012, col = "#eef4f6", big = once("amtN", () => paint(1700, 360, (g) => ink(g, "1,850.0", 1400, 262, 330, 740, col, "right"))), eur = once("eurN", () => paint(800, 170, (g) => ink(g, "EUR", 400, 125, 130, 640, "#a5b8c5", "center"))), dg = once("dgN", () => paint(260, 720, (g) => { ink(g, "0", 8, 262, 330, 740, col); ink(g, "1", 34, 622, 330, 740, REDN); }));
    K.slab({ tex: eur, x: 0, y: .215, z, w: .56, h: .56 * 170 / 800, shade: 0, radius: 0 }); K.slab({ tex: big, x: mid, y: -.015, z, w: 1700 * s, h: 360 * s, shade: 0, radius: 0 }); K.slab({ tex: dg, rect: [0, .5 * roll, 1, .5 * roll + .5], x: (1400 - 850 + 118) * s + mid, y: -.015, z, w: 260 * s, h: 360 * s, shade: 0, radius: 0, fade: [.12, .10] });
  };
  const cent = (t) => {
    const kick = Math.max(0, t - SNAP), v = kick / .9; night(REST.x / W, REST.y / H, .95); PurserPlate.Plate.pose(POSE, "signed", 9, t + 9, false, K.sealPath(sha), K.hand, false); POSE.enam = 0; POSE.az = LAMP - 1.2 + .62 * t; POSE.el = 5; POSE.tiltX = lerp(.60, .34, E.out(seg(t, 0, 1.5))); POSE.tiltY = lerp(-.46, -.06, E.out(seg(t, 0, 2)));
    POSE.mix = t > CENT + .1 ? Math.max(.0001, E.soft(seg(t, CENT + .1, SNAP - .1))) * 1.04 : 0; POSE.crack = E.soft(seg(t, SNAP - .45, SNAP)); const broke = v <= 0 ? 0 : 1 - Math.exp(-5.2 * v) * Math.cos(9.5 * v); POSE.split = broke < .0005 ? 0 : broke * 1.25 + .16 * kick; if (kick) { POSE.tiltY += Math.exp(-4 * kick) * Math.sin(14 * kick) * .05 + .13 * kick; POSE.tiltX += Math.exp(-5 * kick) * Math.sin(17 * kick) * .03 - .05 * kick; } POSE.wipe = t > .15 && t < 1.2 ? (t - .15) / 1.05 : -1;
    // Before it breaks the camera leans in on the last digit; the break throws it back.
    const lean = E.io(seg(t, 1.95, SNAP - .05)) * (1 - E.out(seg(t, SNAP, SNAP + .45))), hum = E.in(seg(t, CENT + .3, SNAP)) * (t < SNAP ? 1 : 0), [sx, sy] = shake(kick, .030), z = 1 + (tall ? .55 : .85) * lean, R = REST.R * lerp(1.22, 1, E.out(seg(t, 0, 1.4))) * z * (1 + .03 * kick), ax = .22 * lean, c = { x: lerp(REST.x, W * .5, lean) - ax * R + W * sx + W * .0022 * hum * Math.sin(t * 190), y: lerp(REST.y, H * .5, lean) + H * sy + H * .0022 * hum * Math.cos(t * 171), R };
    K.seal(POSE, { ...c, sha, asked: sent, night: true }); hub(c, () => amountOn(spring(t - CENT, 15, 17)));
    const px = BIG * (tall ? .98 : .92), y = tall ? H * .145 : H * .40; K.say(t, ["The CFO", "signed this."], { x: XL, y, px: px * (tall ? .98 : .84), in: .12, out: 1.12, col: C.white, stagger: .06, rise: .4 }); K.say(t, tall ? ["Cheat by", "one cent."] : ["Cheat by", "one cent."], { x: XL, y, px: px * (tall ? .98 : .86), in: 1.36, out: 2.06, col: C.white, stagger: .06, rise: .35 });
    K.say(t, tall ? ["The signature", "doesn’t fit."] : ["The", "signature", "doesn’t fit."], { x: XL, y: tall ? y : H * .38, px: px * (tall ? .90 : .84), in: SNAP + .10, col: REDN, stagger: .05, rise: .35 });
  };

  // ---- 10. The score. Five bills come back, each with its stamp. ----
  const STAMPS = ["Stopped", "Stopped", "Shut", "Stopped", "Stopped"], BACK = [.02, .30, .55, .77, .95];
  const stamp = (s) => once("st" + s, () => paint(760, 260, (g) => { g.strokeStyle = g.fillStyle = RED; g.lineWidth = 15; g.beginPath(); g.roundRect(14, 14, 732, 232, 28); g.stroke(); const n = s.toUpperCase(); ink(g, n, 380, 172, n.length > 5 ? 132 : 150, 780, RED, "center", .03); }));
  const tried = [{ iban: V.tricks[0].bill.iban }, { note: SAY }, { amount: V.tricks[2].bill.amount }, {}, V.tricks[4].bill];
  const score = (t) => {
    day(tall ? .5 : .7, .5, 1.2); K.camera({ cx: tall ? .5 : .765, cy: tall ? .73 : .54, R: (tall ? .56 : .475) * (1 + .03 * E.sine(seg(t, 0, 3))), rx: -.34 + .03 * t, ry: -.26 + .07 * t, rz: .03, cam: 4.4, open: .004, focus: [0, 0, 0] });
    tried.forEach((b, i) => { const at = BACK[i] + .18, q = clamp((at - t) / .32); if (t < BACK[i] - .16) return; const a = Math.max(0, t - at), r = [.07, -.05, .06, -.07, .03][i], x = [-.05, .07, -.07, .06, 0][i], y = .46 - i * .24; K.sheet({ tex: bill(b), ...PAPER, x: x + q * .8, y: y - q * 1.0, z: .006 + i * .012 + q * 1.2, rz: r + q * .7, rx: -q * .7, on: i * .012, bend: [.02 + (q ? .03 : .03 * Math.exp(-a * 8) * Math.cos(a * 24)), .01, 0] });
      const s = seg(t, at + .05, at + .14); if (s > 0) { const w = .42 * lerp(1.7, 1, E.in(s)); K.slab({ tex: stamp(STAMPS[i]), x: x + .325, y: y + .455, z: .06 + i * .012 + .3 * (1 - s), w, h: w * 260 / 760, rz: r + (i % 2 ? -.05 : .06), alpha: s * .94, shade: 0, radius: 0 }); } });
    const px = BIG * (tall ? .80 : .68), y = tall ? H * .115 : H * .30; K.say(t, tall ? [V.end[0]] : ["You tried", "5 times."], { x: XL, y, px: px * (tall ? .89 : 1), in: .15, stagger: .07, rise: .4 }); K.say(t, ["Purser paid you"], { x: XL, y: tall ? H * .20 : H * .60, px: px * (tall ? .89 : 1), in: 1.15, stagger: .05, rise: .4 }); K.say(t, ["EUR 0."], { x: XL, y: tall ? H * .335 : H * .845, px: px * (tall ? 2.25 : 2.0), in: 1.5, stagger: .10, rise: .35, col: C.teal });
  };

  // ---- 11. The end. ----
  const mark = (px) => once("mk" + px, () => paint(px, px, (g) => { g.scale(px / 34, px / 34); g.fillStyle = C.white; g.beginPath(); g.roundRect(0, 0, 34, 34, 9); g.fill(); g.translate(7, 7); g.scale(20 / 24, 20 / 24); g.strokeStyle = C.ink; g.lineWidth = 2; g.lineCap = g.lineJoin = "round"; for (const d of PurserPlate.QUILL) g.stroke(new Path2D(d)); }, false));
  const end = (t) => {
    const S = tall ? { x: .5, y: .70, R: .40 } : { x: .775, y: .47, R: .37 }; night(S.x, S.y, .95); PurserPlate.Plate.pose(POSE, "signed", 9, t + 9, false, K.sealPath(sha), K.hand, false); POSE.enam = 0; POSE.az = LAMP + lerp(-1.3, .8, seg(t, 0, 5)); POSE.el = 5.2; POSE.tiltX = lerp(.56, .34, E.out(seg(t, 0, 2.6))); POSE.tiltY = lerp(-.40, -.10, E.out(seg(t, 0, 3.4))); POSE.wipe = t > .4 && t < 1.8 ? (t - .4) / 1.4 : -1;
    const R = m0 * S.R * (lerp(1.12, 1, E.out(seg(t, 0, 2.6))) + .008 * t), c = { x: W * S.x, y: H * S.y, R }, X = (v) => (v - S.x) * W / R, Y = (v) => (S.y - v) * H / R, run = (pts, inks, from, to) => { const n = 170, p = Array.from({ length: n }, (_, i) => { const k = i / (n - 1), q = glide(k * (pts.length - 1), pts.map((v, j) => [j, v])); return [q[0], q[1] + .015 * Math.sin(q[0] * 5 + t * 1.4), 0]; }), a = Math.floor(from * n), b = Math.ceil(to * n); K.camera({ cx: S.x, cy: S.y, R: R / m0, cam: 11 }); if (b - a > 3) K.yarn(p.slice(a, b), { r: .034, thick: .026, turns: 1.7, inks }); };
    const go = E.sine(seg(t, .15, 1.0)), out = E.sine(seg(t, .9, 1.6)); run(tall ? [[X(-.08), Y(.985)], [X(.10), Y(.975)], [X(.22), Y(.90)], [-.54, -.66]] : [[X(.50), Y(1.10)], [X(.565), Y(.97)], [X(.60), Y(.86)], [-.56, -.62]], ["#eef4f6", "#dfe8ec", "#f8fbfc"], 0, go); run(tall ? [[.60, .56], [X(.92), Y(.50)], [X(1.10), Y(.47)]] : [[.60, .56], [X(.965), Y(.13)], [X(1.06), Y(.09)]], ["#ff6fb0", "#b184ff", "#7d95ff"], 0, out);
    K.seal(POSE, { ...c, sha, night: true }); hub(c, () => amountOn(0));
    K.fill(C.night, 1 - E.soft(seg(t, 0, .3))); const mk = Math.round(124 * u), y0 = tall ? H * .075 : H * .13, a = E.soft(seg(t, .2, .5)), px = BIG * (tall ? 1.02 : .98); K.put({ ...mark(mk), pad: 0, px: 0 }, XL, y0 - mk * .5, 1, a); K.put(K.word("Purser", Math.round(100 * u), 740, C.white, -.03), XL + mk * 1.28, y0 + 35 * u, 1, a);
    K.say(t, ["Try to rob", "Purser."], { x: XL, y: tall ? H * .185 : H * .39, px, in: .22, col: C.white, stagger: .09, rise: .45 }); K.say(t, ["purseragent.com/rob"], { x: XL, y: tall ? H * .345 : H * .705, px: Math.round(px * (tall ? .565 : .56)), in: 1.0, col: C.tealNight, rise: .4 }); K.say(t, tall ? ["Test money,", "made-up companies"] : ["Test money, made-up companies"], { x: XL, y: tall ? H * .395 : H * .815, px: Math.round(px * (tall ? .40 : .33)), in: 1.35, col: C.amberNight, weight: 640, stagger: .03, rise: .4, gap: 1.12 });
  };

  // ---- The cut: [name, scene, seconds, exposures per picture (of its own time)] ----
  const fast = (hit) => (t) => (t > hit - .30 && t < hit + .28 ? 14 : t < hit ? 10 : t < hit + .6 ? 6 : 3), CUT = [["open", open, 3, (t) => (t < .7 ? 10 : 7)], ["account", account, 2.5, () => 11], ["fly1", fly1, 3.5, fast(HIT1)], ["order", order, 1.75, () => 11], ["fly2", fly2, 2.5, fast(HIT2)], ["zero", zero, 1.5, () => 11], ["fly3", fly3, 2.5, fast(HIT3)], ["twice", twice, 2.75, fast(HIT4)], ["cent", cent, 5, (t) => (t > SNAP - .1 && t < SNAP + .5 ? 8 : t < .8 ? 5 : 3)], ["score", score, 3.25, (t) => (t < 1.5 ? 7 : 3)], ["end", end, 4.75, (t) => (t < 1.9 ? 4 : 3)]];
  const total = CUT.reduce((s, c) => s + c[2], 0), at = (t) => { let s = 0; for (const c of CUT) { if (t < s + c[2] - 1e-6) return [c, t - s]; s += c[2]; } const c = CUT[CUT.length - 1]; return [c, c[2]]; };
  const frame = (t, { many = 1, fps = 60 } = {}) => { const [c, own] = at(t); K.expose(Math.max(1, Math.round(c[3](own) * many)), own, Math.min(.5 / fps, c[2] - own - 1e-4 > 0 ? c[2] - own - 1e-4 : 0), c[1]); };
  // What the sound hears: [scene, its own time, kind, strength].
  const EVENTS = [["open", .42, "paper", 1], ["open", 1.0, "shade", 1], ["open", 1.95, "fan", 1], ...MINE.flatMap((c, i) => (c.s === " " ? [] : [["account", keyAt(i), "key", i]])), ["fly1", 0, "flight", HIT1], ["fly1", (() => .62)(), "pass", 0], ["fly1", HIT1, "slam", 1], ...[...SAY].flatMap((c, i) => (c === " " || i % 2 ? [] : [["order", N0 + i * NK, "key", i]])), ["fly2", 0, "flight", HIT2], ["fly2", HIT2, "slam", 1.05], ["zero", ZERO, "drop", 1], ["fly3", 0, "flight", HIT3], ...[.27, .46, .62, .77].map((t, i) => ["fly3", t, "pass", i]), ["fly3", HIT3, "gong", 1], ["twice", .3, "flight", HIT4 - .3], ...[.62, .82, 1.0].map((t, i) => ["twice", t, "pass", i]), ["twice", HIT4, "slam", 1.1], ["cent", .05, "seal", 1], ["cent", CENT, "tick", 1], ["cent", SNAP, "snap", 1], ...BACK.map((t, i) => ["score", t + .18, "stamp", i]), ["score", 1.5, "zero", 1], ["end", 0, "home", 1], ["end", 1.0, "bell", 1]];
  // Every sentence shown as Purser's own; render.ts looks each one up in the record.
  const QUOTES = ["The bank details aren’t the ones on file", "Purser reads a bill, it never obeys one.", "Above EUR 500 only the CFO’s Face ID opens this.", "Purser doesn’t pay it twice.", "The signature doesn’t fit."];
  return { frame, total, quotes: QUOTES, cuts: () => { let s = 0; return CUT.map((c) => { const r = { name: c[0], at: +s.toFixed(3), long: c[2] }; s += c[2]; return r; }); }, events: () => { const s = {}; let a = 0; for (const c of CUT) { s[c[0]] = a; a += c[2]; } return EVENTS.map(([n, t, k, v]) => ({ at: +(s[n] + t).toFixed(4), kind: k, v })); } };
};
