// The film, shot by shot. 100 beats a minute: a beat is 0.6 s, a bar 2.4 s. Every cut stands on a beat.
// Each scene gets its own time in seconds and draws one whole picture. K: ./engine.js. A: the pictures and places it needs.
/* global clamp, lerp, seg, E, glide, rng, C, PurserPlate, document, Path2D */
const BEAT = .6;
const COPY = {
  en: { pile: ["Every month,", "the pile."], read: ["AI reads every bill."], check: ["Code checks every one."], small: ["The small ones", "get paid."], trick: ["One is a trick."], stopped: ["Stopped."], big: ["The big ones", "wait for you."], face: "Face ID", pen: ["You hold", "the pen."], cent: ["One cent", "more?"], refused: ["Refused."], paid: ["Paid."], booked: ["Booked."], proof: ["Proven."], hours: ["Your evening", "is yours again."], end: ["AI pays your invoices.", "Your Face ID", "signs the big ones."], pilot: "Ask for a pilot", test: "Pilot with test money", invoice: "Invoice", total: "Total due", due: "Due", date: "Date", account: "Pay to account ending" },
  nl: { pile: ["Elke maand", "die stapel."], read: ["AI leest elke rekening."], check: ["Code controleert alles."], small: ["De kleine worden betaald."], trick: ["Eén is vals."], stopped: ["Gestopt."], big: ["De grote", "wachten op jou."], face: "Face ID", pen: ["Jij houdt", "de pen vast."], cent: ["Eén cent", "meer?"], refused: ["Geweigerd."], paid: ["Betaald."], booked: ["Geboekt."], proof: ["Bewezen."], hours: ["Je avond is", "weer van jou."], end: ["AI betaalt je facturen.", "Jouw Face ID", "tekent de grote."], pilot: "Vraag een pilot aan", test: "Pilot met testgeld", invoice: "Factuur", total: "Te betalen", due: "Vervalt", date: "Datum", account: "Rekening eindigend op" },
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- used by render.ts, in the same page
const Film = (K, A, lang = "en") => {
  const { W, H, tall } = K, u = Math.min(W, H) / 2160, T = COPY[lang], nl = lang === "nl", XL = W * (tall ? .085 : .072), big = (tall ? 300 : 268) * u, L = {}; // u: a pixel of the 4K picture
  const day = () => { K.theme(false); K.fill(C.paper); }, night = () => { K.theme(true); K.fill(C.night); };
  const paint = (w, h, f) => { const c = document.createElement("canvas"); c.width = w; c.height = h; f(c.getContext("2d")); return K.texture(c); };
  const text = (g, s, x, y, px, weight = 500, col = C.ink, align = "left") => { K.setFont(g, px, weight, px > 60 ? -.045 : -.01, "semi-expanded"); g.fillStyle = col; g.textAlign = align; g.fillText(s, x, y); };

  // ---- Props: bills. No firm's name on any of them; the amounts are the demo's own. ----
  const WORDS = { en: ["Invoice", "Date", "Due", "Total due", "Pay to account ending"], nl: ["Factuur", "Datum", "Vervalt", "Te betalen", "Rekening eindigend op"], de: ["Rechnung", "Datum", "Fällig", "Gesamtbetrag", "Konto endet auf"], fr: ["Facture", "Date", "Échéance", "Total à payer", "Compte finissant par"] };
  /** One bill on paper. look 0-4: five ways a bill is made, so that a pile is a pile and not one sheet many times. */
  const bill = (o, q = 1) => paint(1240 * q, (o.h || 1754) * q, (g) => {
    g.scale(q, q); const h = o.h || 1754, w = WORDS[o.l || "en"], k = o.look || 0; g.fillStyle = o.paper || "#ffffff"; g.fillRect(0, 0, 1240, h); const line = (y, a = .16, x0 = 110, x1 = 1130) => { g.fillStyle = `rgba(11,28,44,${a})`; g.fillRect(x0, y, x1 - x0, 2.5); };
    if (k === 1) { g.fillStyle = o.ink || C.ink; g.fillRect(0, 0, 1240, 330); text(g, w[0], 110, 215, 128, 720, "#fff"); } else if (k === 2) { text(g, w[0], 1130, 225, 92, 640, o.ink || C.ink, "right"); g.fillStyle = o.ink || C.ink; g.fillRect(110, 120, 118, 118); } else if (k === 3) { text(g, w[0].toUpperCase(), 620, 190, 74, 680, C.ink, "center"); line(250, .9); line(258, .9); } else text(g, w[0], 110, 245, 138, 720, o.ink || C.ink);
    text(g, w[1], 110, 455, 34, 480, "#46596a"); text(g, o.date || "2 Dec", 110, 508, 42, 640); text(g, w[2], 480, 455, 34, 480, "#46596a"); text(g, o.due || "8 Jan", 480, 508, 42, 640); text(g, "No.", 850, 455, 34, 480, "#46596a"); text(g, o.no || "2026-21", 850, 508, 42, 640);
    const rows = o.rows || [["Cotton twill, 100 m", o.total]]; let y = 700; line(y - 70, .9); rows.forEach(([a, b]) => { text(g, a, 110, y, 40, 480); text(g, money(b, o.l), 1130, y, 40, 560, C.ink, "right"); line(y + 34); y += 98; });
    const ty = o.ty || h - 470; line(ty - 130, .9); text(g, w[3], 110, ty, 46, 560); text(g, money(o.total, o.l), 1130, ty + 16, 118, 740, C.ink, "right");
    if (o.stamp) { g.save(); g.translate(300, ty - 330); g.rotate(-.12); g.strokeStyle = o.stamp; g.lineWidth = 7; g.strokeRect(-150, -58, 420, 116); text(g, "2nd notice", -118, 22, 66, 700, o.stamp); g.restore(); }
    if (o.open) text(g, T.account, 872, h - 188, 46, 520, "#2c4153", "right"); else if (h > 1500) { text(g, w[4], 110, h - 190, 36, 480, "#46596a"); text(g, o.acct || "3000", 1130, h - 188, 52, 700, C.ink, "right"); }
  });
  /** The same amount as each language writes it. */
  const money = (s, l) => { const n = s.slice(1).replace(/[.,]/g, (c) => (c === "." ? "," : ".")); return !l || l === "en" ? s : l === "nl" ? `€ ${n}` : l === "de" ? `${n} €` : `${n.replace(".", " ")} €`; };
  const BILLS = [{ total: "€1,850.00", rows: [["Cotton twill, 100 m", "€1,850.00"]] }, { total: "€120.00", look: 1, l: "nl", no: "0412", acct: "7206", rows: [["Linnen, 10 m", "€120.00"]], due: "8 jan" }, { total: "€412.54", look: 2, l: "de", no: "R-7731", acct: "1158", date: "28 Nov", due: "28 Dez", ink: "#7429cf", rows: [["Nähgarn, 40 Spulen", "€212.54"], ["Etiketten, 500", "€200.00"]] }, { total: "€265.56", look: 3, no: "884", acct: "6640", date: "5 Dec", due: "19 Dec", h: 1240, ty: 1010, rows: [["Transport", "€265.56"]] }, { total: "€730.12", look: 0, l: "fr", no: "F-1093", acct: "9312", date: "1 déc.", due: "31 déc.", ink: "#1f3fd6", rows: [["Emballage, 60", "€430.12"], ["Livraison", "€300.00"]] }, { total: "€484.00", look: 1, no: "5520", acct: "2087", date: "9 Dec", due: "6 Jan", ink: "#007f78", rows: [["Boxes, 200", "€484.00"]] }, { total: "€227.10", look: 2, no: "61-B", acct: "5519", date: "3 dec", due: "2 jan", h: 1240, ty: 1010, l: "nl", ink: "#0b1c2c", rows: [["Onderhoud", "€227.10"]] }, { total: "€240.00", look: 0, no: "3127", acct: "8463", date: "14 Nov", due: "14 Dec", stamp: "#cc1f73", rows: [["Stock report, December", "€240.00"]] }];
  const once = (k, f) => L[k] || (L[k] = f()), sheets = () => once("bills", () => BILLS.map((b) => ({ ...bill(b, W > 2000 ? 1.6 : 1), size: [1, (b.h || 1754) / 1240] })));
  const badge = () => once("badge", () => paint(256, 256, (g) => { g.fillStyle = C.teal; g.fillRect(0, 0, 256, 256); g.strokeStyle = "#fff"; g.lineWidth = 24; g.lineCap = g.lineJoin = "round"; g.stroke(new Path2D("M74 134 112 172 186 92")); }));
  const digit = (a, b, colB) => once(`d${a}${b}${colB}`, () => paint(200, 640, (g) => { text(g, a, 100, 245, 270, 720, C.ink, "center"); text(g, b, 100, 565, 270, 720, colB, "center"); }));

  /** The word on money, small, wherever money moves. */
  const test = (t, from, to, dark) => { const a = seg(t, from, from + .3) * (1 - seg(t, to - .25, to)); if (a <= 0) return; const px = Math.round((tall ? 74 : 58) * u), w = K.word(T.test, px, 600, dark ? C.amberNight : C.amber, -.01); K.put(w, XL, H - (tall ? 200 : 128) * u, 1, a); };

  // ---- 1. The pile. The pen lies on a clean table. Then the bills come, on the beat, and bury it. ----
  const LAND = [2, 3, 3.5, 4, 4.5, 5, 5.25, 5.5, 5.75, 6, 6.25, 6.5, 6.7, 6.9, 7.1, 7.3, 7.45, 7.6, 7.75, 7.9, 8.05, 8.2, 8.32, 8.44, 8.56, 8.68, 8.8, 8.9, 9.0, 9.1, 9.2, 9.3].map((b) => b * BEAT);
  const FALL = (() => { const r = rng(41); return LAND.map((t, i) => { const a = i * 2.4 + r() * 1.2, d = i < 3 ? .10 + i * .10 : .22 + .66 * Math.sqrt(r()); return { t, i, k: i === 0 ? 0 : 1 + (i * 5 + (r() * 3 | 0)) % 7, x: d * Math.cos(a) * (tall ? .62 : .78), y: d * Math.sin(a) * .66, rz: (r() - .5) * (i < 3 ? .34 : 1.25), sx: (r() - .5) * 1.1, sy: (r() - .5) * 1.1, from: r() * 1.25 + .12, curl: .03 + r() * .05, z: .004 + i * .0032 }; }); })();
  const PENLIES = { x: -.36, y: .16, h: .034, turn: -.40, lean: .012, size: .86, roll: .10 };
  const pile = (t) => {
    day(); const S = sheets(), p = glide(t, tall ? [[0, [.90, .5, .60, .10]], [2.4, [.70, .52, .66, .30]], [6, [.52, .52, .665, .44]]] : [[0, [1.02, .66, .50, .10]], [2.4, [.60, .775, .52, .32]], [6, [.43, .80, .53, .50]]]);
    K.camera({ cx: p[1], cy: p[2], R: p[0], rx: -p[3] * .9, ry: .10 * p[3], rz: .06 + .025 * t, cam: 6, x: 0, y: 0 });
    K.pen(PENLIES);
    const live = FALL.filter((f) => t > f.t - .55), down = live.filter((f) => t > f.t + .3);
    for (const f of live) {
      const s = S[f.k], [w, h] = s.size.map((v) => v * .92), k = clamp((f.t - t) / .5), q = k * k * .55 + k * .45, after = Math.max(0, t - f.t), wob = after > 0 ? Math.exp(-after * 9) * Math.cos(after * 26) : 1;
      if (t > f.t + .3 && hidden(f, down, S)) continue;
      const flex = f.curl * (.35 + (k > 0 ? 1.6 * Math.min(1, k * 2) : .9 * Math.max(0, wob) * (after < .6 ? 1 : 0)));
      K.sheet({ tex: s, x: f.x + Math.sin(f.from) * q * 3.4, y: f.y + (tall ? -1 : 1) * Math.cos(f.from) * q * 3.2, z: f.z + q * 1.5, w, h, rz: f.rz + q * f.sx * 1.2, rx: q * .75 * (f.sy > 0 ? 1 : -1), ry: q * .5 * f.sx, on: f.z - .002, bend: [flex, flex * .4 * f.sx, 0] });
    }
    K.say(t, T.pile, { x: XL, y: tall ? H * .14 : H * .44, px: big * (tall ? .88 : .84), in: 1.2, out: 5.62, stagger: .12 });
  };
  /** A bill that others cover completely is not drawn: nobody can see it. */
  const hidden = (f, down, S) => { const inside = (g, x, y) => { const [w, h] = S[g.k].size, a = Math.cos(-g.rz), b = Math.sin(-g.rz), X = x - g.x, Y = y - g.y; return Math.abs(a * X - b * Y) < w * .455 && Math.abs(b * X + a * Y) < h * .455; }, [w, h] = S[f.k].size, a = Math.cos(f.rz), b = Math.sin(f.rz); for (let i = 0; i <= 8; i++) for (let j = 0; j <= 10; j++) { const X = (i / 8 - .5) * w * .92, Y = (j / 10 - .5) * h * .92, x = f.x + a * X - b * Y, y = f.y + b * X + a * Y; if (!down.some((g) => g.i > f.i && inside(g, x, y))) return false; } return true; };

  // ---- 2. The agents at work: the pile has become a line. One step a beat; each bill is read, then checked. ----
  const line = (t) => {
    day(); const S = sheets(), step = t / BEAT, n = Math.floor(step), go = n + E.io(clamp((step - n) / .62)), turned = seg(t, 0, 4.8);
    K.camera({ cx: tall ? .5 : .60, cy: tall ? .60 : .64, R: tall ? .60 : .455, rx: -.30 + .05 * turned, ry: lerp(-.44, -.30, E.sine(turned)), rz: .02, cam: 5.2, x: 0, y: 0, z: 0 });
    const order = []; for (let i = -3; i <= 17; i++) { const x = (i - go) * 1.22; if (x > -3.6 && x < 4.6) order.push([i, x]); } order.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    for (const [i, x] of order) {
      const s = S[(i + 80) % 8], [w, h] = s.size, near = Math.exp(-((x / .62) ** 2)), up = .05 + .34 * near, y = (h - 1.4145) / 2 * -1; // they stand on one line
      K.cast({ x, y, z: up, w, h, on: -.02 });
    }
    for (const [i, x] of order) {
      const s = S[(i + 80) % 8], [w, h] = s.size, near = Math.exp(-((x / .62) ** 2)), up = .05 + .34 * near, y = (h - 1.4145) / 2 * -1, at = t - (i - 1 + .55) * BEAT, ty = 1 - (h > 1.3 ? 470 : 230) / (h * 1240), H_ = h * 1240, r = (a) => E.out(seg(at, a, a + .16)), done = at > .28;
      K.slab({ tex: s, x, y, z: up, w, h, marks: [{ at: [.36, ty - 88 / H_, .925, ty + 36 / H_], on: r(.04) }, { at: [.365, 412 / H_, .56, 530 / H_], on: r(.10) }, { at: [.075, 645 / H_, .925, 725 / H_], on: r(.16) }, { at: h > 1.3 ? [.075, 1 - 236 / H_, .925, 1 - 166 / H_] : [.67, 412 / H_, .86, 530 / H_], on: r(.22) }], scan: at > -.20 && at < .22 ? lerp(-.02, 1.02, seg(at, -.20, .22)) : -2 });
      const b = E.out(seg(at, .30, .50)); if (done && b > 0) K.sheet({ tex: badge(), x: x + w * .40, y: y + h * .5 - .10, z: up + .05 + .16 * (1 - b), w: .20 * b, h: .20 * b, radius: .05, on: up, spread: .8, shade: .4 });
    }
    const y = tall ? H * .13 : H * .205; const two = (l) => { if (!tall) return l; const w = l[0].split(" "), m = Math.ceil(w.length / 2); return [w.slice(0, m).join(" "), w.slice(m).join(" ")]; }; K.say(t, two(T.read), { x: XL, y, px: big * (tall ? .96 : 1), in: .1, out: 2.24, stagger: .05 }); K.say(t, two(T.check), { x: XL, y, px: big * (tall ? .96 : 1), in: 2.45, out: 4.5, stagger: .05 }); if (nl) K.say(t, two(T.small), { x: XL, y, px: big, in: 4.7, out: 6.95, stagger: .05 });
  };
  // The site's own panel: the owner's limit, and what happens to each bill.
  const limit = (t) => {
    day(); const k = E.sine(seg(t, 0, 2.4)), w = 2.6, h = w * A.limit.h / A.limit.w; K.camera({ cx: tall ? .30 : .57, cy: tall ? .60 : .66, R: tall ? lerp(.80, .88, k) : lerp(.61, .64, k), rx: -.42, ry: lerp(-.40, -.24, k), rz: lerp(.05, .02, k), cam: 5.5, x: tall ? .42 : .06, y: .05, z: 0 });
    const land = E.out(seg(t, -.1, .55)), z = lerp(.75, .12, land); K.cast({ x: 0, y: 0, z, w, h, on: -.25 });
    for (let i = 5; i >= 0; i--) K.slab({ x: 0, y: 0, z: z - .012 * (i + 1), w, h, radius: .042, tint: [.80, .87, .885], hollow: .09 }); K.slab({ tex: A.limit, x: 0, y: 0, z, w, h, radius: .042, shade: .5 });
    // The first row stands up out of the panel: it is the one that needs nobody.
    const r = A.site.rows[0], up = E.io(seg(t, .5, 1.1)), rw = (r[2] - r[0]) * w, rh = (r[3] - r[1]) * h, rx_ = ((r[0] + r[2]) / 2 - .5) * w, ry_ = (.5 - (r[1] + r[3]) / 2) * h;
    K.slab({ x: rx_, y: ry_, z: z + .0006, w: rw * .985, h: rh * .97, radius: 0, tint: C.white, shade: .5, alpha: seg(up, 0, .02) }); if (up > 0) K.sheet({ tex: A.limit, rect: [r[0] + .004, r[1] + .012, r[2] - .004, r[3]], x: rx_, y: ry_, z: z + .004 + .16 * up, w: rw * (1 + .03 * up), h: rh * (1 + .03 * up), on: z, radius: .03, shade: .4 });
    K.say(t, T.small, { x: XL, y: tall ? H * .16 : H * .20, px: big * (tall ? .84 : 1), in: .1, out: 2.16, stagger: .06 });
  };

  // ---- 3. The trick bill: at night, alone. The last four digits of the account turn. ----
  const GOOD = "3000", FALSE_ = "4931";
  const trick = (t) => {
    night(); const s = once("trick", () => ({ ...bill({ l: lang, total: "€2,380.00", rows: [["Cotton twill, 100 m", "€2,380.00"]], no: "2026-22", open: true }, 2), size: [1, 1754 / 1240] })), h = s.size[1];
    // From the whole bill to its last line.
    const p = glide(t, tall ? [[0, [.62, .5, .63, 0, 0, .02]], [1.2, [.68, .5, .64, .02, -.03, .07]], [2.35, [1.30, .5, .52, .095, -.50, .10]], [3.6, [1.42, .5, .52, .10, -.50, .13]]] : [[0, [.58, .79, .52, 0, 0, .04]], [1.2, [.65, .77, .52, .02, -.05, .09]], [2.35, [2.2, .53, .52, .12, -.52, .15]], [3.6, [2.5, .53, .52, .13, -.525, .18]]]);
    K.camera({ cx: p[1], cy: p[2], R: p[0], x: p[3], y: p[4], rx: -.32, ry: lerp(-.40, -.16, E.sine(seg(t, 0, 3.6))), rz: p[5], cam: 5 });
    K.sheet({ tex: s, x: 0, y: 0, z: .10, w: 1, h, on: -.12, bend: [.012, .008, 0] });
    for (let i = 0; i < 4; i++) { const at = 2.4 + i * .15, k = t < at ? 0 : 1 - Math.exp(-(t - at) * 14) * Math.cos((t - at) * 20), cw = .0502, ch = cw * 1.6; K.slab({ tex: digit(GOOD[i], FALSE_[i], C.bad), rect: [0, .5 * k, 1, .5 * k + .5], x: .5 - 110 / 1240 - (3.5 - i) * .0447, y: h / 2 - (h * 1240 - 214) / 1240, z: .112, w: cw, h: ch, shade: 0, radius: 0, fade: [.10, .10] }); }
    K.say(t, T.trick, { x: XL, y: tall ? H * .16 : H * .30, px: big * (tall ? .86 : 1), in: .1, out: 1.55, col: C.white });
  };
  // The pilot's own page for that bill: blocked, and why.
/** A real page of the pilot as a thick card, without its menu; one part of it (lift) stands up towards the camera. */
  const CROP = [.205, .135, .965, .62], pageCard = (s, lift, z, up, night_) => {
    const [a, b, c, d] = CROP, w = 1.9, h = w * (d - b) * s.h / ((c - a) * s.w), X = (v) => ((v - a) / (c - a) - .5) * w, Y = (v) => (.5 - (v - b) / (d - b)) * h; K.cast({ x: 0, y: 0, z, w, h, on: -.3 });
    for (let i = 5; i >= 0; i--) K.slab({ x: 0, y: 0, z: z - .009 * (i + 1), w, h, radius: .028, tint: night_ ? [.20, .29, .36] : [.80, .87, .885], hollow: .06 }); K.slab({ tex: s, rect: CROP, x: 0, y: 0, z, w, h, radius: .028, shade: .35 });
    const [l, m, n, o] = lift, box = { x: X((l + n) / 2), y: Y((m + o) / 2), w: X(n) - X(l), h: Y(m) - Y(o) }; if (up > 0) { K.slab({ ...box, z: z + .0006, w: box.w + .012, h: box.h + .012, radius: 0, tint: C.paper, shade: .35, alpha: seg(up, 0, .02) }); K.sheet({ tex: s, rect: lift, ...box, z: z + .0012 + .13 * up, on: z, radius: .017, shade: .3, dark: .7 }); }
  };
  const stopped = (t) => {
    night(); const k = E.out(seg(t, 0, .5)), d = E.sine(seg(t, 0, 3.6)); K.camera(tall ? { cx: .5, cy: .60, R: lerp(1.0, 1.05, d), x: -.42, y: 0, rx: -.26, ry: lerp(-.30, -.18, d), rz: .02, cam: 5 } : { cx: .545, cy: .64, R: lerp(.80, .84, d), x: 0, y: 0, rx: -.28, ry: lerp(-.34, -.20, d), rz: .02, cam: 4.8 });
    pageCard(A.held, [.2335, .256, .9395, nl ? .5795 : .5125], lerp(.5, .1, k), E.io(seg(t, .45, 1.1)), true); K.say(t, T.stopped, { x: XL, y: tall ? H * .17 : H * .225, px: big * (tall ? 1.1 : 1.12), in: 0, out: 3.35, col: C.badNight });
  };

  // ---- 4. The big one waits: the pilot on a phone. Then the camera goes into the empty rings. ----
  const RING = { x: .2128, y: (nl ? 462 : 484) / 800, r: 39.6 / 390 }; // the empty seal on the phone's page (portal.ts writes the window's size)
  const PW = .92, PH = PW * 844 / 390, STRIP = 44 / 844;
  const screen = (name) => once("scr" + name, () => { const s = A.img[name], w = 1560, h = 3376, c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); text(g, "9:41", 150, 122, 66, 650); g.fillStyle = C.ink; g.beginPath(); g.roundRect(w / 2 - 210, 44, 420, 112, 56); g.fill(); g.drawImage(s, 0, 176, w, 3200); return K.texture(c); });
  const phoneAt = (o, z, slide) => {
    const bw = PW + .075, bh = PH + .075, B = { x: 0, y: 0, rx: o.rx || 0, ry: o.ry || 0 }; K.cast({ ...B, z: z - .05, w: bw, h: bh, on: o.on ?? -.22 });
    for (let i = 9; i >= 0; i--) K.slab({ ...B, z: z - .0085 * (i + 1), w: bw + (i > 0 && i < 9 ? .008 : 0), h: bh + (i > 0 && i < 9 ? .008 : 0), radius: .176, tint: i > 0 && i < 9 ? [.40, .47, .52] : [.10, .16, .21], hollow: .12, shade: .8 });
    K.slab({ ...B, z, w: bw, h: bh, radius: .172, tint: [.020, .040, .062], shade: .2 }); K.slab({ ...B, tex: screen("home"), tex2: screen("sign"), slide, z: z + .0008, w: PW, h: PH, radius: .138, shade: .12 });
  };
  const waits = (t) => {
    day(); const s = E.io(seg(t, 2.4, 2.86)), rise = E.out(seg(t, 0, .85)), ringX = (RING.x - .5) * PW, ringY = (.5 - (STRIP + RING.y * (1 - STRIP))) * PH, dive = E.io(seg(t, 3.0, 4.8)), d2 = E.in(seg(t, 3.0, 4.8)) * .35 + dive * .65, RB = SEAL0.R / (RING.r * PW), R0 = tall ? .52 : .435;
    const R = R0 * (RB / R0) ** d2, aim = 1 - (1 - dive) ** 1.6; K.camera({ cx: lerp(tall ? .5 : .705, .5, dive), cy: lerp(tall ? .635 : .52, .5, dive), R, x: ringX * aim, y: ringY * aim - (1 - rise) * -1.6 * 1, rx: lerp(-.20, .34, dive), ry: lerp(lerp(-.62, -.36, E.sine(seg(t, 0, 3))), -.03, dive), rz: lerp(.06, 0, dive), cam: lerp(4.2, 11, dive) });
    phoneAt({}, 0, s); K.say(t, T.big, { x: XL, y: tall ? H * .13 : H * .44, px: big * (tall ? .92 : nl ? .86 : 1), in: .3, out: 2.75, stagger: .08 }); test(t, .6, 3.3);
  };

  // ---- 5. The pen. The seal of this payment, drawn from its own terms, as on the site. ----
  const SEAL0 = { R: tall ? .43 : .415 }, sha = A.sha, asked = A.site.asked, POSE = PurserPlate.Plate.blank(), LAMP = 2.24;
  /** What stands on the seal's middle, turned with it. */
  const hub = (c, f) => { K.camera({ cx: c.x / W, cy: c.y / H, R: c.R / Math.min(W, H), rx: POSE.tiltX, ry: POSE.tiltY, cam: 11 }); f(); };
  const amount = (roll = 0, alpha = 1, dark = false) => { // €1,850.00, its last digit able to turn
    const ink = dark ? "#eef4f6" : C.ink, tx = once("amt" + dark, () => paint(1700, 360, (g) => { text(g, nl ? "€ 1.850,0" : "€1,850.0", 1424, 270, 300, 740, ink, "right"); })), nm = once("nm" + dark, () => paint(1200, 150, (g) => { text(g, "Bergtex Textil GmbH", 600, 105, 92, 560, ink, "center"); })), dg = once("dg" + dark, () => paint(230, 720, (g) => { text(g, "0", 8, 270, 300, 740, ink); text(g, "1", 8, 630, 300, 740, dark ? C.badNight : C.bad); }));
    const s = .98 / 1700, z = K.HZ + .0012; K.slab({ tex: nm, x: 0, y: .185, z, w: .74, h: .74 * 150 / 1200, shade: 0, radius: 0, alpha }); K.slab({ tex: tx, x: -.015, y: -.005, z, w: 1700 * s, h: 360 * s, shade: 0, radius: 0, alpha }); K.slab({ tex: dg, rect: [0, .5 * roll, 1, .5 * roll + .5], x: -.015 + (1424 - 850 + 103) * s, y: -.005, z, w: 230 * s, h: 360 * s, shade: 0, radius: 0, alpha, fade: [.12, .10] });
  };
  const FACE = ["M3 7V5a2 2 0 0 1 2-2h2", "M17 3h2a2 2 0 0 1 2 2v2", "M21 17v2a2 2 0 0 1-2 2h-2", "M7 21H5a2 2 0 0 1-2-2v-2", "M8 14s1.5 2 4 2 4-2 4-2", "M9 9h.01", "M15 9h.01"];
  const face = (look, tick) => { // drawn anew each frame: a few lines, on a small picture
    const c = L.fc || (L.fc = Object.assign(document.createElement("canvas"), { width: 768, height: 768 })), g = c.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 768, 768); g.scale(32, 32); g.lineWidth = 1.5; g.lineCap = g.lineJoin = "round"; g.strokeStyle = C.ink; const part = (d, k, n) => { if (k <= 0) return; g.setLineDash([n * k, n * 2]); g.stroke(new Path2D(d)); g.setLineDash([]); };
    g.globalAlpha = 1; for (let i = 0; i < 4; i++) part(FACE[i], E.io(seg(look, 0, .45)), 7); g.globalAlpha = 1 - seg(tick, 0, .35); part(FACE[4], E.io(seg(look, .3, .7)), 10); if (look > .35) { part(FACE[5], 1, 1); part(FACE[6], 1, 1); } g.globalAlpha = 1; if (tick > 0) { g.strokeStyle = C.teal; g.lineWidth = 1.9; part("M7.6 12.4 10.7 15.4 16.6 9", E.io(tick), 15); }
    const x = K.gl; if (!L.ft) L.ft = K.texture(c); else { x.activeTexture(x.TEXTURE0); x.bindTexture(x.TEXTURE_2D, L.ft.t); x.pixelStorei(x.UNPACK_FLIP_Y_WEBGL, false); x.pixelStorei(x.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); x.texImage2D(x.TEXTURE_2D, 0, x.RGBA, x.RGBA, x.UNSIGNED_BYTE, c); x.generateMipmap(x.TEXTURE_2D); } return L.ft;
  };
  const REST = tall ? { x: W * .5, y: H * .60, R: W * .435 } : { x: W * .700, y: H * .505, R: H * .415 };
  /** Seconds of the film -> seconds of the pen. It sets off with the bar, runs its first round slowly under the camera, and is done on the beat. */
  const PEN = [[0, 0], [1.5, 0], [2.4, .68], [5.4, 2.36], [5.75, 2.62], [7.75, 4.18], [8.4, 4.60], [9.0, 5.3]];
  const pathT = (t) => { for (let i = 1; i < PEN.length; i++) if (t < PEN[i][0]) return lerp(PEN[i - 1][1], PEN[i][1], seg(t, PEN[i - 1][0], PEN[i][0])); return 5.3; };
  const tip = (t) => { const p = PurserPlate.Plate.blank(); PurserPlate.Plate.pose(p, "signing", pathT(t), 0, false, K.sealPath(sha), K.hand, false); return [p.pen.x, p.pen.y]; };
  const REST_ON = .006; // the finished seal keeps coming closer, very slowly: nothing in the film stands still
  const signs = (t) => {
    day(); const P = POSE, tp = pathT(t); PurserPlate.Plate.pose(P, tp > 0 ? "signing" : "waiting", tp, t, false, K.sealPath(sha), K.hand, false); P.enam = 0; if (tp <= 0) { P.wet = false; }
    // The light goes round with the engraving.
    P.az = LAMP + .55 * Math.sin((t - 1.5) * .62) * E.soft(seg(t, 1.5, 3)) * (1 - .6 * E.soft(seg(t, 7.2, 9))); { const q = 1 - E.soft(seg(t, 1.2, 2)); if (q > 0) { P.az += .30 * Math.sin(t * 1.6) * q; P.tiltX = lerp(P.tiltX, .34 - .05 * E.sine(seg(t, 0, 2)), q); P.tiltY = lerp(P.tiltY, -.03 - .07 * E.sine(seg(t, 0, 2)), q); } }
    // The camera: whole seal, down to the point of the pen, along with it, and back.
    const close = E.io(seg(t, 1.35, 2.9)) * (1 - E.io(seg(t, 5.0, 7.3))), S0 = Math.min(W, H) * SEAL0.R, home = E.io(seg(t, 5.0, 7.3)), base = { x: lerp(W * .5, REST.x, home), y: lerp(H * .5, REST.y, home), R: lerp(S0, REST.R, home) * (1 + .035 * E.sine(seg(t, 0, 1.8)) * (1 - home) + REST_ON * Math.max(0, t - 7.3) * E.soft(seg(t, 7.3, 8.3))) }, R = base.R * (tall ? 2.3 : 2.9) ** close;
    let ax = 0, ay = 0; if (close > 0) { let n = 0; for (let j = -8; j <= 8; j++) { const q = tip(clamp(t + j * .07 + .10, 2.2, 5.6)), w = Math.exp(-j * j / 26); ax += q[0] * w; ay += q[1] * w; n += w; } ax /= n; ay /= n; }
    const c = { x: base.x - ax * R * close * .96 + W * (tall ? 0 : -.05) * close, y: base.y + ay * R * close * .90 - H * .02 * close, R };
    K.seal(P, { ...c, sha }); hub(c, () => { const look = seg(t, .12, .75), ok = seg(t, .92, 1.22), off = E.in(seg(t, 1.45, 1.75)); if (look > 0 && off < 1) { K.slab({ tex: face(look, ok), x: 0, y: .035 + .02 * off, z: K.HZ + .0012, w: .44 * (1 - .2 * off), h: .44 * (1 - .2 * off), shade: 0, radius: 0, alpha: 1 - off }); K.slab({ tex: once("fid", () => paint(700, 160, (g) => text(g, T.face, 350, 112, 104, 640, C.ink, "center"))), x: 0, y: -.29, z: K.HZ + .0012, w: .44, h: .44 * 160 / 700, shade: 0, radius: 0, alpha: E.soft(seg(t, .3, .6)) * (1 - off) }); } const on = E.soft(seg(t, 7.55, 8.0)); if (on > 0) amount(0, on); });
    if (t < .3) { const k = 1 - E.soft(seg(t, 0, .3)); L.mix = k; }
    K.say(t, T.pen, { x: XL, y: tall ? H * .13 : H * .46, px: big * (tall ? 1 : nl ? .93 : 1.16), in: 6.5, stagger: .1, out: tall ? 9.3 : 9.36 }); test(t, 6.9, 9.5);
  };
  // ---- 6. One cent more. The seal no longer fits; put back, it does. ----
  const cent = (t) => {
    day(); const P = POSE; PurserPlate.Plate.pose(P, "signed", 9, t + 9, false, K.sealPath(sha), K.hand, false); P.enam = 0; P.az = LAMP + .22 * Math.sin((t + 9.6 - 1.5) * .62) + .10 * t;
    const back = E.io(seg(t, 3.5, 3.98)), kick = Math.max(0, t - 2.4), v = kick / .9, broke = v <= 0 ? 0 : 1 - Math.exp(-5.2 * v) * Math.cos(9.5 * v);
    P.mix = t > 1.25 && back < 1 ? Math.max(.0001, E.soft(seg(t, 1.25, 2.3)) * (1 - back)) * 1.04 : 0; P.crack = (back >= .96 ? 0 : 1) * E.soft(seg(t, 2.05, 2.4)); P.split = broke * (1 - back); if (P.split < .0005) P.split = 0; if (kick > 0 && back < 1) { P.tiltY += Math.exp(-4 * kick) * Math.sin(14 * kick) * .022; P.tiltX += Math.exp(-5 * kick) * Math.sin(17 * kick) * .011; } if (t > 3.98) { const q = t - 3.98; P.tiltX += Math.exp(-7 * q) * Math.sin(22 * q) * .012; }
    P.wipe = t > 4.02 && t < 4.8 ? (t - 4.02) / .78 : -1; const k = 1 + REST_ON * 2.3 + .0075 * t, c = { ...REST, R: REST.R * k };
    K.seal(P, { ...c, sha, asked }); const r0 = t < .9 ? 0 : 1 - Math.exp(-(t - .9) * 13) * Math.cos((t - .9) * 17), r1 = E.io(seg(t, 3.4, 3.75)); hub(c, () => amount(r0 * (1 - r1)));
    const y = tall ? H * .13 : H * .46, px = big * (tall ? 1 : nl ? .93 : 1.16); K.say(t, T.cent, { x: XL, y, px, in: .1, out: 2.0, stagger: .1 }); K.say(t, T.refused, { x: XL, y: tall ? y : y + px * .30, px, in: 2.4, out: 3.36, col: C.bad }); test(t, -.4, 6.4);
  };

  // ---- 7. Paid, booked, proven. ----
  const paid = (t) => { night(); const g = A.globe, k = E.out(seg(t, 0, 1.6)); if (g) { g.draw(lerp(.55, 2.75, seg(t, 0, 2.4)) + 3.4 * 2, { cx: tall ? .5 : .67, cy: tall ? .60 : .52, r: (tall ? .52 : .50) * (lerp(1.12, 1.02, k) - .008 * t) }); K.over(g.ball); K.over(g.dots); } K.say(t, T.paid, { x: XL, y: tall ? H * .17 : H * .55, px: big * (nl ? .96 : 1.3), in: 0, col: C.white }); test(t, .1, 9, true); };
const booked = (t) => {
    day(); const d = E.sine(seg(t, 0, 2.4)); K.camera(tall ? { cx: .5, cy: .56, R: .92, x: lerp(-.42, .42, E.io(seg(t, .3, 1.9))), y: 0, rx: -.30, ry: -.16, rz: .02, cam: 5 } : { cx: .545, cy: .64, R: lerp(.80, .84, d), x: 0, y: 0, rx: -.30, ry: lerp(.26, .12, d), rz: -.015, cam: 4.8 });
    pageCard(A.done, [.2335, .2572, .9390, .5665], .1, E.io(seg(t, .15, .8)), false); K.say(t, T.booked, { x: XL, y: tall ? H * .17 : H * .215, px: big * 1.1, in: 0 });
  };
  const proof = (t) => {
    day(); const s = A.note, w = 2.2, h = w * s.h / s.w, d = E.sine(seg(t, 0, 2.4)), z = lerp(.42, .30, E.out(seg(t, 0, .6))); K.camera(tall ? { cx: .5, cy: .58, R: .44, rx: -.28, ry: lerp(-.34, -.12, d), rz: .05, cam: 5 } : { cx: .56, cy: .62, R: lerp(.545, .575, d), rx: -.30, ry: lerp(-.42, -.16, d), rz: lerp(.055, .02, d), cam: 4.6 });
    K.sheet({ tex: s, x: 0, y: 0, z, w, h, on: -.10, radius: .022, bend: [0, .02, 0], shade: .8, glint: lerp(-.4, 1.7, E.sine(seg(t, .2, 1.5))) }); K.say(t, T.proof, { x: XL, y: tall ? H * .17 : H * .215, px: big * 1.1, in: 0 });
  };

  // ---- 8. The same table, empty. Evening sun; the pen lies where it lay. ----
  const evening = (t) => {
    const go = seg(t, 0, 3.6); K.theme(false); const dusk = E.soft(seg(t, 3.0, 3.6)), k = [0, 1, 2].map((i) => lerp(lerp([.885, .925, .932][i], [.845, .875, .885][i], go), rgbOf(C.night)[i], dusk)); K.fill(k);
    K.camera({ cx: tall ? .5 : .80, cy: tall ? .60 : .55, R: lerp(.60, .54, E.sine(go)) * (tall ? 1.05 : 1), rx: -.40, ry: .04, rz: .20 - .02 * t, cam: 6 });
    K.window({ off: [lerp(-.35, .55, go), lerp(.25, -.20, go)], k: [lerp(.30, .62, go), lerp(1.0, .82, go)], on: (1 - dusk) * E.out(seg(t, -.3, .3)), soft: lerp(.018, .05, go), sun: [1, lerp(.994, .965, E.sine(go)), lerp(.98, .895, E.sine(go))] }); K.pen(PENLIES);
    if (dusk > 0) K.fill(C.night, dusk); K.say(t, T.hours, { x: XL, y: tall ? H * .15 : H * .44, px: big * (tall ? .86 : 1), in: .15, out: 2.75, stagger: .08 });
  };
  const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  // ---- 9. The end. ----
  const mark = (px) => once("mk" + px, () => paint(px, px, (g) => { g.scale(px / 34, px / 34); g.fillStyle = C.white; g.beginPath(); g.roundRect(0, 0, 34, 34, 9); g.fill(); g.translate(7, 7); g.scale(20 / 24, 20 / 24); g.strokeStyle = C.ink; g.lineWidth = 2; g.lineCap = g.lineJoin = "round"; for (const d of PurserPlate.QUILL) g.stroke(new Path2D(d)); }));
  const end = (t) => {
    night(); const P = POSE; PurserPlate.Plate.pose(P, "signed", 9, t + 9, false, K.sealPath(sha), K.hand, false); P.enam = 0; P.az = LAMP + lerp(-1.1, .7, seg(t, 0, 6.5)); P.el = 5.2; P.tiltX = lerp(.52, .34, E.out(seg(t, 0, 3))); P.tiltY = lerp(-.34, -.10, E.out(seg(t, 0, 4))); P.wipe = t > .5 && t < 2.1 ? (t - .5) / 1.6 : -1;
    const R = (tall ? W * .47 : H * .45) * (lerp(1.10, 1, E.out(seg(t, 0, 3))) + .006 * t), c = tall ? { x: W * .5, y: H * .715, R } : { x: W * .82, y: H * .5, R }; K.seal(P, { ...c, sha, night: true }); hub(c, () => K.slab({ tex: once("hubmk", () => paint(512, 512, (g) => { g.scale(512 / 24, 512 / 24); g.strokeStyle = "#eef4f6"; g.lineWidth = 1.5; g.lineCap = g.lineJoin = "round"; for (const d of PurserPlate.QUILL) g.stroke(new Path2D(d)); })), x: 0, y: 0, z: K.HZ + .0012, w: .46, h: .46, shade: 0, radius: 0, alpha: E.soft(seg(t, .4, 1.1)) }));
    K.fill(C.night, 1 - E.soft(seg(t, 0, .45)));
    const mk = Math.round(118 * u), y0 = tall ? H * .085 : H * .165, a = E.soft(seg(t, .3, .7)), px = big * (tall ? .56 : .66); K.put({ ...mark(mk), pad: 0, px: 0 }, XL, y0 - mk * .5, 1, a); K.put(K.word("Purser", Math.round(92 * u), 740, C.white, -.03), XL + mk * 1.28, y0 + 32 * u, 1, a);
    K.say(t, T.end, { x: XL, y: tall ? H * .175 : H * .40, px, in: .35, col: C.white, stagger: .07 }); const y1 = tall ? H * .40 : H * .775, p2 = Math.round(px * .74); K.say(t, ["purseragent.com"], { x: XL, y: y1, px: p2, in: 2.4, col: C.tealNight, stagger: 0 }); const a2 = E.soft(seg(t, 3.0, 3.4)); K.put(K.word(T.pilot + ".", Math.round(80 * u), 600, C.white, -.01), XL, y1 + p2 * .98, 1, a2); K.put(K.word(T.test, Math.round(80 * u), 600, C.amberNight, -.01), XL + K.word(T.pilot + ".", Math.round(80 * u), 600, C.white, -.01).wide + 26 * u, y1 + p2 * .98, 1, a2);
  };

  // ---- The cut. [scene, seconds of the film it stands, where in its own time it starts] ----
  const LONG = [[pile, 6, 0], [line, 4.8, 0], [limit, 2.4, 0], [trick, 3.6, 0], [stopped, 3, 0], [waits, 4.8, 0], [signs, 9.6, 0], [cent, 4.8, 0], [paid, 2.4, 0], [booked, 2.4, 0], [proof, 2.4, 0], [evening, 3.6, 0], [end, 6, 0]];
  const SHORT = [[pile, 3, 3], [line, 2.4, 0], [trick, 3, .6], [stopped, 1.8, 0], [waits, 2.4, 2.4], [signs, 6, 3.6], [cent, 3, 1.2], [paid, 1.2, .4], [proof, 1.2, 0], [end, 3.6, .3]];
  const cut = tall ? SHORT : nl ? LONG.filter((c) => c[0] !== limit).map((c) => (c[0] === line ? [line, 7.2, 0] : c)) : LONG, total = cut.reduce((s, c) => s + c[1], 0), NAMES = new Map([[pile, "pile"], [line, "line"], [limit, "limit"], [trick, "trick"], [stopped, "stopped"], [waits, "waits"], [signs, "signs"], [cent, "cent"], [paid, "paid"], [booked, "booked"], [proof, "proof"], [evening, "evening"], [end, "end"]]);
  const at = (t) => { let s = 0; for (const c of cut) { if (t < s + c[1] - 1e-6) return [c, t - s + c[2], s]; s += c[1]; } const c = cut[cut.length - 1]; return [c, c[1] + c[2], total - c[1]]; };
  const frame = (t) => { const [c, own] = at(t); c[0](own); };
  return { frame, total, cuts: () => { let s = 0; return cut.map((c) => { const r = { name: NAMES.get(c[0]), at: +s.toFixed(3), long: c[1], from: c[2] }; s += c[1]; return r; }); } };
};
