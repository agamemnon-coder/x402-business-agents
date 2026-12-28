/**
 * The thread (24 Dec 2026, the owner's design): one payment is one yarn through six steps, always the same six in the same
 * order: invoice, checked, signed, paid, booked, proof. Whoever handled it bends the yarn into their own drawing. The site,
 * the portal, the demo and Purser OS draw it with this one module, so a person learns one picture.
 *
 * THREAD_JS is plain script for a page's own inline <script>, after SEAL_JS (it draws the seal with PurserSeal); it defines
 * one name, PurserThread, and touches nothing until it is called. It makes elements and text nodes only, so it runs under
 * the portal's CSP and Trusted Types, and a supplier's name in it is never markup.
 *
 *   p = { steps: [six of "done|wait|held|refused|bank|back|failed|next|unknown"], by: "you" | "alone" | "other" | null, sha, signatures, checks }
 *
 * WHAT IT MAY NOT DO: claim a step the record does not hold. The caller says of each step what its record says of that
 * step, never what a later one lets it guess; a step that has not happened is dots, one that is not known is dots and the
 * word for unknown. A payment inside the limit was signed by nobody: it goes through one plain ring and says so. A check
 * that refused breaks no seal, for there was none; and without the hash of the terms no pattern is drawn.
 *
 *   PurserThread.big(el, p)          lying, from 640 px: the drawing over the step names of steps()
 *   PurserThread.tall(el, p)         standing, for a phone: down the side of rows()
 *   PurserThread.mini(el, p, label)  one line in a list, ink with the seal as its only colour; label is its sentence
 *   PurserThread.steps(p, words, { tabs, on, href, subs })   the six names under big: tabs, links or plain
 *   PurserThread.rows(p, words, { href, subs })              the six names beside tall: buttons that open, or links
 *   PurserThread.on(el, form, p, label)   draws "big", "tall" or "mini" in el, and again when its width changes
 *   PurserThread.tabs(list, pick)    the arrow keys on the tabs; answers a function that chooses one
 *   PurserThread.tiny / glyph / name / say / seal            the small seal, an agent's drawing, and the words
 *
 * words: { steps: [6 names], head, you, to_sign, half, alone, held, refused, bank, unknown, not_yet, not_done, steps_of }. `head` is the third step
 * where nobody has signed, and in the head of a list: it has to be true of a signature and of a limit alike.
 */
import { familyTokens } from "./family.js";
import { scriptJson } from "../lib/scriptJson.js";

/** The six steps in an address: #/invoices/<id>/<step>. */
export const THREAD_STEPS = ["invoice", "checked", "signed", "paid", "booked", "proof"] as const;

export const THREAD_JS = String.raw`
const PurserThread = (() => {
  const NS = "http://www.w3.org/2000/svg", PI = Math.PI, TAU = PI * 2, KEYS = ` + scriptJson(THREAD_STEPS) + String.raw`;
  const svg = (t, a, kids) => { const e = document.createElementNS(NS, t); for (const k of Object.keys(a || {})) if (a[k] != null) e.setAttribute(k, a[k]); e.append(...(kids || [])); return e; };
  const path = (d, c, more) => svg("path", { d, class: c, ...more });
  const html = (t, c, kids) => { const e = document.createElement(t); if (c) e.className = c; e.append(...(kids || [])); return e; };

  ${/* A pen that only makes points: [x, y, f], f is 1 on the open yarn and 0 inside a drawing. */""}
  class Pen {
    constructor() { this.pts = []; this.o = [0, 0, 1]; this.f = 1; }
    at(x, y, s) { this.o = [x, y, s || 1]; return this; }
    tr(x, y) { const [a, b, s] = this.o; return [a + x * s, b + y * s]; }
    raw(x, y) { const p = this.p, n = p ? Math.max(1, Math.round(Math.hypot(x - p[0], y - p[1]) / 1.6)) : 1; for (let i = 1; i <= n; i++) this.pts.push(p ? [p[0] + (x - p[0]) * i / n, p[1] + (y - p[1]) * i / n, this.f] : [x, y, this.f]); this.p = [x, y]; return this; }
    l(...c) { for (let i = 0; i < c.length; i += 2) this.raw(...this.tr(c[i], c[i + 1])); return this; }
    e(cx, cy, rx, ry, a, b) { const n = Math.max(6, Math.ceil(Math.abs(b - a) * Math.max(rx, ry) * this.o[2] / 1.6)); for (let i = 0; i <= n; i++) { const t = a + (b - a) * i / n; this.l(cx + rx * Math.cos(t), cy + ry * Math.sin(t)); } return this; }
    b(...c) { const [ax, ay] = this.p, q = [0, 2, 4].map((i) => this.tr(c[i], c[i + 1])), far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), n = Math.max(8, Math.ceil((far(q[0], [ax, ay]) + far(q[1], q[0]) + far(q[2], q[1])) / 2)); for (let i = 1; i <= n; i++) { const t = i / n, u = 1 - t, m = (k, p) => u * u * u * p + 3 * u * u * t * q[0][k] + 3 * u * t * t * q[1][k] + t * t * t * q[2][k]; this.raw(m(0, ax), m(1, ay)); } return this; }
  }
  ${/* Each drawing is 56 wide and stands on the yarn (y is 0, up is minus): d the line that comes in and goes out, b its */""}
  ${/* body, s its one solid part, l lines on the body, c lines cut out of the solid part. */""}
  const C = (x, y, r) => "M" + (x - r) + " " + y + "a" + r + " " + r + " 0 1 0 " + 2 * r + " 0a" + r + " " + r + " 0 1 0 " + -2 * r + " 0z";
  const DRAW = {
    invoice: { d: (p) => p.l(13, 0, 13, -37, 34, -37, 43, -28, 43, 0, 13, 0, 56, 0), b: "M13 0V-37H34L43 -28V0z", s: "M34 -37V-28H43z", l: "M19 -27h9M19 -19h18M19 -11h12" },
    reader: { d: (p) => p.b(5, 0, 2, -17, 7, -17).e(17, -17, 10, 10, PI, 3 * PI).e(17, -17, 10, 10, PI, TAU).b(27.5, -21, 28.5, -21, 29, -17).e(39, -17, 10, 10, PI, 3 * PI).e(39, -17, 10, 10, PI, TAU).b(54, -17, 51, 0, 56, 0), b: C(17, -17, 10) + C(39, -17, 10), s: "M9 -11a10 10 0 0 0 16 0zM31 -11a10 10 0 0 0 16 0z", l: "M11.500 -18.500l3.500 -3.500M33.500 -18.500l3.500 -3.500" },
    checker: { d: (p) => p.l(28, 0, 28, -38, 28, -33, 10, -33, 2, -15).e(10, -15, 8, 8, PI, 0).l(2, -15, 18, -15, 10, -33, 46, -33, 38, -15).e(46, -15, 8, 8, PI, 0).l(38, -15, 54, -15, 46, -33, 28, -33, 28, 0, 56, 0), s: "M2 -15a8 8 0 0 0 16 0zM38 -15a8 8 0 0 0 16 0z" },
    coder: { d: (p) => p.l(22, 0).b(26, 0, 28, -2, 28, -5).l(28, -29).b(22, -35, 12, -35, 4, -33).l(4, -8).b(12, -10, 22, -10, 28, -5).b(34, -10, 44, -10, 52, -8).l(52, -33).b(44, -35, 34, -35, 28, -29).l(28, -5).b(28, -2, 30, 0, 34, 0).l(56, 0), b: "M28 -5V-29C22 -35 12 -35 4 -33V-8C12 -10 22 -10 28 -5z", s: "M28 -5V-29C34 -35 44 -35 52 -33V-8C44 -10 34 -10 28 -5z", l: "M10 -26c4 -.5 8 0 12 2M10 -18c4 -.5 8 0 12 2", c: "M34 -24c4 -2 8 -2.500 12 -2M34 -16c4 -2 8 -2.500 12 -2" },
    payer: { d: (p) => p.l(28, 0).e(28, -18, 18, 18, PI / 2, PI / 2 + TAU).l(56, 0), s: C(28, -18, 18), c: "M34.500 -24.300A8.500 8.500 0 1 0 34.500 -11.700M17 -20.500h11M17 -15.500h10" },
    books: { d: (p) => p.l(7, 0, 7, -34, 49, -34, 49, 0, 7, 0, 56, 0), b: "M7 0V-34H49V0z", s: "M7 -34H49V-25H7z", l: "M28 -25V0M13 -17h9M34 -9h9" },
    proof: { d: (p) => p.l(3, 0, 3, -30, 53, -30, 53, 0, 3, 0, 56, 0), b: "M3 0V-30H53V0z", s: C(40, -15, 8), l: "M10 -20h13M10 -11h9", c: "M36.500 -15l2.600 2.600 4.600 -5" },
    you: { d: (p) => p.l(14, 0).l(17, -5, 17, -18).b(17, -24, 32, -41, 39, -41).b(48, -41, 52, -34, 47, -27).b(42, -20, 34, -9, 28, -7).l(18, -5, 14, 0, 56, 0), s: "M17 -5V-18C17 -24 32 -41 39 -41C48 -41 52 -34 47 -27C42 -20 34 -9 28 -7z", c: "M20 -8L41 -33M29 -18.500h9.500" },
    knot: { d: (p) => p.b(36, 0, 52, -32, 28, -32).b(4, -32, 20, 0, 56, 0) },
  };
  const layer = (places, keys) => svg("g", {}, places.map(([n, x, y, s]) => svg("g", { transform: "translate(" + x.toFixed(1) + " " + y + ") scale(" + s.toFixed(3) + ")", class: n === "you" ? "pt-you" : null }, keys.filter((k) => DRAW[n][k]).map((k) => path(DRAW[n][k], "pt-" + k)))));

  ${/* ---- From points to strands ------------------------------------------------------------------------------------ */""}
  const D = (pts) => "M" + pts.map((p) => +p[0].toFixed(1) + " " + +p[1].toFixed(1)).join("L");
  const strands = (pts, n, amp, wl, ease) => {
    const N = pts.length, w = Math.max(1, Math.round(ease / 1.6)), sum = [0]; for (const p of pts) sum.push(sum[sum.length - 1] + p[2]);
    const env = pts.map((_, i) => { const a = Math.max(0, i - w), b = Math.min(N, i + w + 1); return Math.max(0, (sum[b] - sum[a]) / (b - a) * 2 - 1); });
    return Array.from({ length: n }, (_, k) => { let s = 0; return D(pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(N - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1; if (i) s += Math.hypot(p[0] - a[0], p[1] - a[1]); const o = amp * env[i] * Math.sin(s / wl * TAU + k * TAU / n); return [p[0] - dy / L * o, p[1] + dx / L * o]; })); });
  };
  const INK = ["pt-y", "pt-y", "pt-y"], SEAL = ["pt-1", "pt-2", "pt-3"];
  ${/** One yarn with its drawings: bodies under it, solid parts over it. late: what follows the seal, drawn on once after a signature. */ ""}
  const yarn = (pen, places, inks, late, amp, wl) => {
    const g = svg("g"), c = late ? " pt-late" : "", one = { pathLength: 1 }; g.append(layer(places, ["b"]));
    strands(pen.pts, 3, amp || 2.7, wl || 46, 13).forEach((d, i) => g.append(path(d, inks[i] + c, one)));
    let seg = []; for (const p of [...pen.pts, [0, 0, 1]]) if (p[2] === 0) seg.push(p); else { if (seg.length > 2) g.append(path(D(seg), "pt-o" + c, one)); seg = []; }
    const top = layer(places, ["s", "l", "c"]); if (late) top.setAttribute("class", "pt-late-d"); g.append(top); return g;
  };
  const fray = (x, y, len, k) => [-9, -3.5, 2.5, 8].map((o, i) => "M" + x + " " + y + "C" + (x + len * .4) + " " + y + " " + (x + len * .5) + " " + (y + o * k * .4) + " " + (x + len * (.82 + .06 * (i % 3))) + " " + (y + o * k)).join("");
  ${/** What lies between the drawn pieces [from, to] of a line of length W. */ ""}
  const gaps = (solid, W) => { const out = []; let x = 0; for (const [a, b] of [...solid].sort((p, q) => p[0] - q[0])) { if (a - x > 20) out.push([x, a]); x = Math.max(x, b); } if (W - x > 6) out.push([x, W]); return out; };

  ${/* ---- What the record says ---------------------------------------------------------------------------------------- */""}
  ${/** A step's state. A third step that is done, and nobody said by whom, is not known. */ ""}
  ${/** Money that did not stay with the supplier: it came back, or it never went through. Open at its end, never cut: a cut is a no. */ ""}
  const OFF = ["back", "failed"], hook = (x, y, k) => "M" + x.toFixed(1) + " " + y + "h" + 14 * k + "c" + 15 * k + " 0 " + 15 * k + " " + 20 * k + " 0 " + 20 * k + "h" + -26 * k, ends = (s) => OFF.includes(s) || s === "bank";
  const at = (p, i) => (i === 2 && p.steps[2] === "done" && !p.by ? "unknown" : p.steps[i] || "unknown");
  const seal = (p) => ({ done: p.by === "alone" || p.by === "other" ? "alone" : "signed", refused: "broken", unknown: "unknown" })[at(p, 2)] || (p.part ? "half" : "empty");
  const name = (p, i, w) => { const s = at(p, i); return s === "held" && p.fresh && w.fresh ? w.fresh : s === "wait" ? (p.part ? w.half : p.yours === false ? w.to_sign : w.you) : w[s] && s !== "unknown" ? w[s] : i !== 2 ? w.steps[i] : s !== "done" ? w.head : p.by === "alone" ? w.alone : p.by === "you" ? w.steps[2] : w.head; };
  const say = (p, w) => KEYS.map((_, i) => { const s = at(p, i); return s === "next" ? "" : name(p, i, w) + (s === "unknown" ? ": " + w.unknown.toLowerCase() : ""); }).filter(Boolean).join(", ");

  ${/* ---- The seal, small: a few of its own lines. Above 40 px PurserSeal draws it --------------------------------------- */""}
  const tiny = (sha, state, s) => {
    const c = s / 2, R = s * .47, S = svg("svg", { width: s, height: s, viewBox: "0 0 " + s + " " + s, "aria-hidden": "true", class: "pt-tiny" }), ring = (r, k) => S.append(svg("circle", { cx: c, cy: c, r: +(R * r).toFixed(1), class: k })), hash = PurserSeal.bytes(sha), half = state === "half", bad = state === "broken";
    if (state === "alone") { ring(.62, "pt-gate"); return S; } if (state === "unknown") { ring(.78, "pt-dots"); return S; }
    if (state === "empty" || !hash) { const k = state === "empty" || half ? null : bad ? "pt-gate pt-bad" : "pt-gate"; ring(.94, k); ring(.6, k); return S; }
    if (half) for (const r of [.94, .6]) S.append(path("M" + (c + 1) + " " + (c - R * r) + "A" + R * r + " " + R * r + " 0 0 1 " + (c + 1) + " " + (c + R * r), "pt-edge"));
    const big = s > 40, many = bad ? (big ? [6, 5] : [3, 2]) : big ? [8, 7] : [4, 3], N = big ? 150 : 76, w = big ? 2.4 : 1.7;
    const line = (q, i, a, b, dx) => { const pts = [], n = Math.ceil(N * (b - a) / TAU); for (let k = 0; k <= n; k++) { const t = a + (b - a) * k / n, r = PurserSeal.radius(q, i, t) * R; pts.push([c + dx + r * Math.cos(t), c + dx * .6 + r * Math.sin(t)]); } return D(pts); };
    PurserSeal.rings(hash, "a").forEach((q, j) => { for (let i = 0; i < many[j]; i++) { const k = i * q.lines / many[j]; if (bad) S.append(path(line(q, k, PI / 2, 1.5 * PI, -w) + line(q, k, -PI / 2, PI / 2, w), "pt-cut")); else S.append(path(line(q, k, half ? PI / 2 : 0, half ? 1.5 * PI : TAU, half ? -1 : 0), SEAL[(i + j) % 3])); } });
    return S;
  };
  ${/** The seal at its own size in el: the real drawing for a signature, plain rings for anything else. */ ""}
  const sealIn = (el, p, size) => {
    const st = seal(p), real = (st === "signed" || st === "half") && size > 40 && PurserSeal.bytes(p.sha); let m = PurserSeal.at(el);
    if (!real) { if (m) m.stop(); el.replaceChildren(tiny(p.sha, st, size)); return; }
    if (!m) el.replaceChildren(); const o = { sha: p.sha, signatures: p.signatures || "passkey", state: st === "half" ? "waiting" : "signed", part: st === "half" };
    if (m) m.set(o); else PurserSeal.seal(el, o); el.removeAttribute("role"); el.removeAttribute("aria-label");
  };
  const hang = (el, S, p, x, y, size) => {
    const kids = [...el.children]; kids.filter((e) => e.getAttribute("class") === "pt-svg").forEach((e) => e.remove()); let h = kids.find((e) => e.className === "pt-seal"); if (!h) { h = html("i", "pt-seal"); h.setAttribute("aria-hidden", "true"); el.prepend(h); } el.prepend(S);
    h.style.left = x - size / 2 + "px"; h.style.top = y - size / 2 + "px"; h.style.width = h.style.height = size + "px"; const k = [seal(p), p.sha, p.signatures, Math.round(size)].join(); if (h.dataset.k !== k) { h.dataset.k = k; sealIn(h, p, size); }
  };

  ${/* ---- Lying --------------------------------------------------------------------------------------------------------- */""}
  const COLS = [1, 2.5, 1.45, 1, 1, 1], SUM = 7.95;
  const big = (el, p, wide) => {
    const W = wide || el.clientWidth; if (!W) return; const u = W / SUM, y = 88, s = Math.min(1.22, W / 900 * 1.22), gw = 56 * s, R = Math.min(56, u * .52);
    const mid = COLS.map((c, i) => (COLS.slice(0, i).reduce((a, b) => a + b, 0) + c / 2) * u), S = svg("svg", { width: W, height: 146, viewBox: "0 0 " + W + " 146", class: "pt-svg", "aria-hidden": "true" }), solid = [[mid[2] - R - 4, mid[2] + R]], over = [], alone = seal(p) === "alone", rim = R * (seal(p) === "alone" ? .58 : seal(p) === "empty" ? .93 : .9);
    let run = null; const open = (x, inks, late) => { run = { pen: new Pen().raw(x, y), places: [], inks: inks || INK, late, x }; };
    const close = (x) => { if (!run) return; run.pen.raw(x, y); S.append(yarn(run.pen, run.places, run.inks, run.late)); solid.push([run.x, x]); run = null; };
    const put = (n, cx) => { const x = cx - gw / 2, q = run.pen; q.raw(x, y); q.at(x, y, s); q.f = 0; DRAW[n].d(q); q.f = 1; q.at(0, 0); run.places.push([n, x, y, s]); return x + gw; };
    const drawn = (i) => i < 6 && at(p, i) !== "next" && at(p, i) !== "unknown", signed = at(p, 2) === "done";
    for (let i = 0; i < 6; i++) {
      const st = at(p, i); if (!drawn(i)) continue;
      if (i === 2) { close(mid[2] - rim); if (signed) { open(mid[2] + rim, alone ? INK : SEAL, true); if (!drawn(3)) close(mid[2] + R + 16); } else if (st === "refused") { const x = mid[2] + rim, e = mid[2] + R + 34; over.push(path("M" + x + " " + y + "H" + (x + 12) + fray(x + 12, y, 24, 1), "pt-cut")); solid.push([x, e]); } continue; }
      if (!run) open(i ? mid[i] - gw / 2 - 12 : 0, i > 2 && signed && !alone ? SEAL : INK, i > 2); let end;
      if (i === 1) { const a = (p.checks || ["reader", "checker", "coder"]).filter((n) => st === "done" || n !== "coder"), n = a.length + (st === "done" ? 0 : 1), x = (k) => mid[1] + (k - (n - 1) / 2) * u * .84; a.forEach((c, k) => { end = put(c, x(k)); }); if (st === "held") end = put("knot", x(n - 1)); if (st === "refused") { const f = x(n - 1) - 12; close(f); over.push(path(fray(f, y, 24, 1), "pt-cut")); solid.push([f, f + 26]); } }
      else end = put(["invoice", 0, 0, "payer", "books", "proof"][i], mid[i]);
      if (st === "bank") over.push(svg("circle", { cx: end + 12, cy: y, r: 5, class: "pt-live" })); if (st === "back") { over.push(path(hook(end + 12, y, 1), "pt-y pt-back")); solid.push([end, end + 40]); } if (st === "failed") { over.push(svg("circle", { cx: end + 17, cy: y, r: 5, class: "pt-wait pt-off" })); solid.push([end, end + 24]); } if (i === 5) end = W - 12; if (run && !(st === "done" && drawn(i + 1))) close(end + 12);
    }
    const free = gaps(solid, W); if (free.length) S.prepend(path(free.map(([a, b]) => "M" + (a + 10).toFixed(1) + " " + y + "H" + b.toFixed(1)).join(""), "pt-next"));
    S.append(...over); if (at(p, 2) === "wait") S.append(layer([["you", mid[2] - R * .34, y + 5, R / 36]], ["s", "c"])); hang(el, S, p, mid[2], y, R * 2);
  };

  ${/* ---- Standing: the same yarn on a phone, straight down with the drawings on it ---------------------------------------- */""}
  const tall = (el, p, _w, high) => {
    const rows = [...el.children].filter((e) => e.tagName.toLowerCase() === "li"), H = high || el.clientHeight; if (!H || rows.length < 6) return; const x = 36, s = .88, R = 31, NAMES = ["invoice", "checker", 0, "payer", "books", "proof"], base = rows.map((r) => r.offsetTop + 52), S = svg("svg", { width: 72, height: H, class: "pt-svg", "aria-hidden": "true" }), top = svg("g"), c2 = base[2] - 10, solid = [[c2 - R, c2 + R]];
    let run = null; const open = (y, inks, late) => { run = { pen: new Pen().raw(x, y), inks: inks || INK, late, y }; }, close = (y) => { if (!run) return; run.pen.raw(x, y); S.append(yarn(run.pen, [], run.inks, run.late, 2.4, 38)); solid.push([run.y, y]); run = null; };
    const drawn = (i) => i < 6 && at(p, i) !== "next" && at(p, i) !== "unknown", signed = at(p, 2) === "done", alone = seal(p) === "alone", rim = R * (seal(p) === "alone" ? .6 : .88);
    for (let i = 0; i < 6; i++) {
      const st = at(p, i), y = base[i]; if (!drawn(i)) { if (i !== 2) top.append(svg("circle", { cx: x, cy: y - 8, r: 4.5, class: "pt-wait" })), solid.push([y - 14, y - 2]); continue; }
      if (i === 2) { close(c2 - rim); if (signed) { open(c2 + rim, alone ? INK : SEAL, true); if (!drawn(3)) close(c2 + R + 10); } else if (st === "refused") { solid.push([c2, c2 + R + 14]); top.append(svg("g", { transform: "translate(" + x + " " + (c2 + R - 3) + ") rotate(90)" }, [path(fray(0, 0, 18, .8), "pt-cut")])); } continue; }
      if (!run) open(i ? y - 46 : 0, i > 2 && signed && !alone ? SEAL : INK, i > 2); run.pen.raw(x, y - 44 * s); run.pen.f = 0; run.pen.raw(x, y); run.pen.f = 1;
      const g = glyph(NAMES[i], 44 * s, true); g.setAttribute("x", x - 28 * s); g.setAttribute("y", y - 42.5 * s); top.append(g);
      if (st === "held") { close(y + 4); S.append(path("M" + x + " " + (y + 3) + "c0 20 26 26 26 12c0 -12 -26 -9 -26 14", "pt-y")); solid.push([y, y + 30]); } else if (st === "refused") { close(y + 6); top.append(svg("g", { transform: "translate(" + x + " " + (y + 5) + ") rotate(90)" }, [path(fray(0, 0, 22, .9), "pt-cut")])); solid.push([y, y + 26]); }
      else if (st === "bank") { close(y + 14); top.append(svg("circle", { cx: x, cy: y + 14, r: 5, class: "pt-live" })); } else if (st === "back") { close(y + 8); top.append(svg("g", { transform: "translate(" + x + " " + (y + 8) + ") rotate(90)" }, [path(hook(0, 0, .8), "pt-y pt-back")])); solid.push([y, y + 32]); } else if (st === "failed") { close(y + 10); top.append(svg("circle", { cx: x, cy: y + 15, r: 5, class: "pt-wait pt-off" })); solid.push([y, y + 22]); } else if (!drawn(i + 1)) close(i === 5 ? y + 2 : y + 14);
    }
    const free = gaps(solid, base[5]); if (free.length) S.prepend(path(free.map(([a, b]) => "M" + x + " " + (a + 8) + "V" + (b - 4)).join(""), "pt-next")); S.append(top); hang(el, S, p, x, c2, R * 2);
  };

  ${/* ---- In a row: one plain line; the only colour is the seal -------------------------------------------------------------- */""}
  const mini = (el, p, label, wide) => {
    const W = wide || el.clientWidth, y = 16; if (!W) return; const X = KEYS.map((_, i) => (W < 330 ? 5 + i * (W - 10) / 5 : W / 6 * (i + .5))), S = svg("svg", { width: W, height: 32, viewBox: "0 0 " + W + " 32", class: "pt-svg pt-mini", role: "img", "aria-label": label }), st = KEYS.map((_, i) => at(p, i)), drawn = (i) => i < 6 && st[i] !== "next" && st[i] !== "unknown", r = seal(p) === "alone" ? 7.5 : 12.5, solid = [[0, X[0]], [X[2] - 13, X[2] + 13]], over = []; let d = "";
    for (let i = 0; i < 6; i++) {
      const x = X[i]; if (!drawn(i)) continue; const f = i === 2 ? x + r : x, on = drawn(i + 1) && (i !== 2 || st[2] === "done") && st[i] !== "held" && st[i] !== "refused" && !ends(st[i]);
      if (on) { const b = X[i + 1] - (i === 1 ? r : 0); d += "M" + f.toFixed(1) + " " + y + "H" + b.toFixed(1); solid.push([f, b]); }
      if (st[i] === "held") { d += "M" + x + " " + y + "c14 0 18 -13 7 -13s-9 13 12 13"; solid.push([x, x + 20]); } if (st[i] === "refused") { over.push(path(fray(+f.toFixed(1), y, 16, .65), "pt-cut")); solid.push([f, f + 16]); }
      if (st[i] === "back") { d += hook(x, y, .55); solid.push([x, x + 16]); }
      if (i !== 2) { over.push(svg("circle", { cx: x.toFixed(1), cy: y, r: st[i] === "bank" ? 5 : st[i] === "failed" ? 4.2 : 3.4, class: st[i] === "bank" ? "pt-live" : st[i] === "failed" ? "pt-wait pt-off" : "pt-dot" })); solid.push([x - 4, x + 4]); }
    }
    const free = gaps(solid, X[5]); if (free.length) S.append(path(free.map(([a, b]) => "M" + (a + 7).toFixed(1) + " " + y + "H" + b.toFixed(1)).join(""), "pt-next")); if (d) S.append(path(d, "pt-y")); S.append(...over);
    const t = tiny(p.sha, seal(p), 26); t.setAttribute("x", (X[2] - 13).toFixed(1)); t.setAttribute("y", y - 13); S.append(t); el.replaceChildren(S);
  };

  ${/** A drawing on its own, off the yarn: h high; full: with the yarn's room on both sides. */ ""}
  const glyph = (n, h, full) => {
    const p = new Pen(); p.raw(0, 0); DRAW[n].d(p); const q = p.pts, up = q.filter((c) => c[1] < -.6).map((c) => c[0]), lo = Math.min(...up) - .8, hi = Math.max(...up) + .8; let a = 0, b = q.length - 1; while (a < b && q[a][1] > -.6 && q[a][0] < lo) a++; while (b > a && q[b][1] > -.6 && q[b][0] > hi) b--;
    const x0 = full ? 0 : lo - .6, w = full ? 56 : hi - lo + 1.2, g = DRAW[n], S = svg("svg", { width: (w * h / 44).toFixed(1), height: h, viewBox: x0.toFixed(1) + " -42.500 " + w.toFixed(1) + " 44", class: "pt-gl" + (n === "you" ? " pt-you" : ""), "aria-hidden": "true" }), one = (k) => { if (g[k]) S.append(path(g[k], "pt-" + k)); }; one("b"); S.append(path(D(q.slice(a, b + 1)), "pt-o")); ["s", "l", "c"].forEach(one); return S;
  };

  ${/* ---- The names of the steps ---------------------------------------------------------------------------------------------- */""}
  ${/* "Not yet" is in sight once, at the first step to come. The later ones have their dots, and the same words for a screen reader. */""}
  const under = (p, i, w, o) => { const s = at(p, i), t = (o.subs || [])[i] || (s === "unknown" ? w.unknown : s === "next" ? (p.closed || p.steps.some((x) => x === "refused" || OFF.includes(x)) ? w.not_done : w.not_yet) : ""); return [html("b", "", [name(p, i, w)]), html("span", s === "next" && i > p.steps.indexOf("next") && !(o.subs || [])[i] ? "pt-sr" : "", [t])]; };
  const part = (e, p, i) => { e.dataset.step = KEYS[i]; e.dataset.state = at(p, i); return e; };
  const steps = (p, w, o) => {
    o = o || {}; const box = html("div", "pt-steps", KEYS.map((k, i) => { const e = part(html(o.tabs ? "button" : o.href ? "a" : "div", "pt-step is-" + at(p, i), under(p, i, w, o)), p, i); if (o.tabs) { e.type = "button"; e.id = o.tabs + "-" + k; e.setAttribute("role", "tab"); e.setAttribute("aria-selected", String(i === o.on)); if (o.panel) e.setAttribute("aria-controls", o.panel); e.tabIndex = i === o.on ? 0 : -1; } else if (o.href) e.href = o.href(k); return e; }));
    box.setAttribute("role", o.tabs ? "tablist" : "group"); box.setAttribute("aria-label", w.steps_of); return box;
  };
  const rows = (p, w, o) => {
    o = o || {}; const box = html("ol", "pt-tall", KEYS.map((k, i) => { const b = html(o.href ? "a" : "button", "pt-row", [html("span", "", under(p, i, w, o)), svg("svg", { width: 18, height: 18, viewBox: "0 0 24 24", class: "pt-more", "aria-hidden": "true" }, [path(o.href ? "M9 6l6 6-6 6" : "M6 9l6 6 6-6")])]), li = part(html("li", "is-" + at(p, i), [b]), p, i); if (o.href) b.href = o.href(k); else { b.type = "button"; b.setAttribute("aria-expanded", "false"); const d = html("div", "pt-in"); d.hidden = true; li.append(d); } return li; }));
    box.setAttribute("aria-label", w.steps_of); return box;
  };
  ${/** One tab in the tab order; Left, Right, Home and End move. */ ""}
  const tabs = (list, pick) => { const t = [...list.children], set = (i, move) => { t.forEach((b, k) => { b.setAttribute("aria-selected", String(k === i)); b.tabIndex = k === i ? 0 : -1; }); if (move) t[i].focus(); if (pick) pick(i, move); }; t.forEach((b, i) => { b.addEventListener("click", () => set(i)); b.addEventListener("keydown", (e) => { const k = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: t.length - 1 }[e.key]; if (k === undefined) return; e.preventDefault(); set((k + t.length) % t.length, true); }); }); return set; };

  ${/* ---- Draws what stands on a page, again when its size changes. One watcher for all, told the sizes, so a long list is one layout -- */""}
  const FORMS = { big, tall, mini: (el, p, w, _h, label) => mini(el, p, label, w) }, mounted = new WeakMap(); let watcher = null;
  const paint = (el, w, h) => { const m = mounted.get(el); if (!m || (m.w === w && (m.form !== "tall" || m.h === h))) return; m.w = w; m.h = h; FORMS[m.form](el, m.p, w, h, m.label); };
  const on = (el, form, p, label) => { mounted.set(el, { form, p, label, w: 0, h: 0 }); if (typeof ResizeObserver !== "function") { paint(el, el.clientWidth, el.clientHeight); return el; } if (!watcher) watcher = new ResizeObserver((es) => es.forEach((e) => paint(e.target, Math.round(e.contentRect.width), Math.round(e.contentRect.height)))); watcher.unobserve(el); watcher.observe(el); return el; };
  return { KEYS, big, tall, mini, steps, rows, tabs, on, tiny, sealIn, glyph, at, seal, name, say };
})();
`;

const NIGHT = '[data-theme="dark"] .pt', own = familyTokens(".pt", NIGHT);
/** The thread's own look. Its colours are the family's, set on .pt, the class of the element the thread stands in. */
export const THREAD_CSS = own + `@media screen and (prefers-color-scheme: dark) { ${own.slice(own.indexOf(NIGHT)).trim().replace(NIGHT, ":root:not([data-theme]) .pt")} }
@media (forced-colors: active) { :root .pt.pt { --ink: CanvasText; --ink-a: CanvasText; --ink-b: CanvasText; --ink-c: CanvasText; --teal: CanvasText; --teal-t: CanvasText; --red: CanvasText; --edge: CanvasText; --next: CanvasText; --soft: CanvasText; --sheet: Canvas; } }
.pt { position: relative; color: var(--ink); }
.pt .pt-sr.pt-sr { position: absolute; width: 1px; height: 1px; margin: 0; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.pt-svg, .pt-gl, .pt-tiny { display: block; overflow: visible; max-width: none; flex: none; } .pt-svg path, .pt-gl path, .pt-tiny path { fill: none; stroke-linecap: round; stroke-linejoin: round; }
.pt-y { stroke: var(--ink); stroke-width: 1.5; } .pt-1, .pt-2, .pt-3 { stroke: var(--ink-a); stroke-width: 1.7; } .pt-2 { stroke: var(--ink-b); } .pt-3 { stroke: var(--ink-c); }
.pt-o { stroke: var(--ink); stroke-width: 2; } :is(.pt-svg, .pt-gl) .pt-b { fill: var(--sheet); } :is(.pt-svg, .pt-gl) .pt-s { fill: var(--ink); } .pt-l { stroke: var(--ink); } .pt-c { stroke: var(--sheet); } .pt-l, .pt-c { stroke-width: 1.8; vector-effect: non-scaling-stroke; } .pt-gl .pt-o { vector-effect: non-scaling-stroke; }
.pt-you .pt-o { stroke: var(--teal); } :is(.pt-svg, .pt-gl) .pt-you .pt-s, .pt-gl.pt-you .pt-s { fill: var(--teal); }
.pt-next { stroke: var(--next); stroke-width: 2.4; stroke-dasharray: .1 9; } .pt-cut { stroke: var(--red); stroke-width: 1.7; } .pt-live, .pt-dot { fill: var(--ink); } .pt-wait { fill: var(--sheet); stroke: var(--next); stroke-width: 1.6; } .pt-wait.pt-off { stroke: var(--ink); } .pt-svg .pt-back { stroke-width: 2; } .pt-mini .pt-y { stroke-width: 1.7; } .pt-mini .pt-next { stroke-width: 2; stroke-dasharray: .1 7; }
.pt-tiny circle { fill: none; stroke: var(--edge); stroke-width: 1.3; } .pt-tiny .pt-gate { stroke: var(--ink); stroke-width: 1.7; } .pt-tiny .pt-bad { stroke: var(--red); } .pt-tiny .pt-dots { stroke-width: 1.8; stroke-dasharray: .1 4; stroke-linecap: round; } .pt-tiny path { stroke-width: 1; } .pt-edge { stroke: var(--edge); }
.pt-seal { position: absolute; display: block; pointer-events: none; } .pt-seal > canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.pt-steps { position: relative; display: grid; grid-template-columns: 1fr 2.5fr 1.45fr 1fr 1fr 1fr; margin-top: -146px; }
.pt-step { position: relative; display: grid; justify-items: center; align-content: start; min-width: 0; padding: 146px 2px 14px; border: 0; background: none; color: var(--soft); font: inherit; font-size: 17px; line-height: 1.4; text-align: center; text-decoration: none; } .pt-step b { color: var(--ink); font-weight: 640; } .pt-step span { font-size: 15px; }
:is(button, a).pt-step { cursor: pointer; } :is(button, a).pt-step:hover b { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 5px; } .pt :is(button, a):focus-visible { outline: 3px solid var(--teal); outline-offset: -3px; border-radius: 12px; }
.pt :is(.is-next, .is-unknown) b { color: var(--soft); font-weight: 520; } .pt .is-wait b { color: var(--teal-t); } .pt .is-refused b { color: var(--red); }
.pt-step[aria-selected="true"]::after { content: ""; position: absolute; left: calc(50% - 32px); bottom: 0; width: 64px; height: 3px; background: var(--ink); }
.pt-tall { list-style: none; margin: 0; padding: 0; } .pt-tall > li { position: relative; padding: 0 0 0 88px; } .pt-row { display: grid; grid-template-columns: minmax(0, 1fr) 18px; gap: 12px; align-items: center; width: 100%; min-height: 84px; padding: 6px 0 0; border: 0; background: none; color: var(--soft); font: inherit; font-size: 17px; line-height: 1.4; text-align: left; text-decoration: none; cursor: pointer; } .pt-row b { display: block; color: var(--ink); font-weight: 640; } .pt-row span span { display: block; font-size: 15px; } .pt-more path { fill: none; stroke: var(--edge); stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; } [aria-expanded="true"] .pt-more { transform: rotate(180deg); } .pt .is-wait .pt-row b { font-size: 20px; } .pt-tall > .pt-svg { position: absolute; left: 0; top: 0; pointer-events: none; }
@media (prefers-reduced-motion: no-preference) { .is-drawing .pt-late { stroke-dasharray: 1; stroke-dashoffset: 1; animation: pt-draw 2.2s .7s cubic-bezier(.5, 0, .2, 1) forwards; } @keyframes pt-draw { to { stroke-dashoffset: 0; } } .is-drawing .pt-late-d { opacity: 0; animation: pt-come .5s 1.8s forwards; } @keyframes pt-come { to { opacity: 1; } } .pt-live { animation: pt-live 2.4s ease-in-out infinite; } @keyframes pt-live { 50% { opacity: .45; } } }
`;
