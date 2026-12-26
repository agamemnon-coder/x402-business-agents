/**
 * The seal and the payment note (21 Dec 2026, the owner's design: banknote security printing). One module for Home, the
 * trial's signing step and report, and the portal's payment page. SEAL_JS is plain script for a page's own inline
 * <script>; it defines one name, PurserSeal, and touches nothing until it is called. No library, no request, no storage.
 *
 * The seal is a line pattern drawn from the SHA-256 of a payment's exact terms: the same terms, the same drawing; one
 * cent more, another drawing. It has one family of rings per signature that exists: the passkey's (cobalt, violet, rose)
 * and the post-quantum key's (teal, cyan, cobalt). It stands for a payment's terms and is no proof by itself: the engine
 * compares the hashes, the drawing only shows them, and the page always says the state in words too.
 *
 * The note is what a signed approval leaves: amount, payee, invoice, the account's last four digits, which signatures it
 * carries, when, and the first twelve digits of the fingerprint. It says what /verify checks from the payment's proof
 * file and no more, so "a passkey", never "Face ID" (a proof file does not show which way the device asked). It always
 * says it is test money (NOTE_SANDBOX); no caller can leave that out.
 *
 *   PurserSeal.seal(el, { sha, signatures, state, asked, text, askedText, rest })  draws into el; answers { set, print, stop }
 *   PurserSeal.note(el, fields)       draws the note into el; answers { set, png, print, stop }
 *   PurserSeal.detail(canvas, sha)    a large detail of the seal, for a night ground
 *   PurserSeal.slots(root)            fills every <div data-purser-seal data-terms-sha256 data-state="waiting|signed|refused"
 *                                     data-signatures="passkey[,pq]" data-asked-sha256>
 *   PurserSeal.noteSvg(fields)        the note as an SVG text (vector: 1200 by 530 units)
 *   PurserSeal.rings / radius / micro the pure drawing, for tests and other renderers
 *   PurserSeal.at(el)                 the seal or the note that stands in el; its live(fn) hands the drawing to fn (a
 *                                     moving one, src/ui/sealMotion.ts) and live(null) takes it back
 *   PurserSeal.kit                    the drawing's own parts, so that a moving drawing has no copy of them
 *   signatures: "passkey", "passkey,pq", or "pq-passkey" (one signature, by a passkey that is itself post-quantum)
 *
 * It follows the ground it stands on: the nearest data-theme, then the page's, then the system setting. What is shared or printed is on white paper.
 *
 * A payment nobody signed has no pattern yet: the waiting state is plain rings, one for every four lines of the seal that
 * would come (fewer on a small one). An engraved seal always means a signature that was verified. While it waits for the
 * second of two people, part: true draws the left half from the first one's recorded signature; the right half stays plain.
 *
 * What moves, and what it costs: every line is stroked once, into a few stacked canvases. The colour-shifting ink is two
 * printings of the same lines whose opacity trades places, and the two families drift a few pixels apart: opacity and
 * transform only, so a frame repaints nothing. Nothing runs while idle, off screen or for someone who asked for less
 * motion. Canvases are capped at two device pixels a CSS pixel and SEAL_MAX_PX a side.
 */

/** On every note, always: there is no setting for it. */
import { scriptJson } from "../lib/scriptJson.js";
export const NOTE_SANDBOX = "Sandbox. Test money, not legal tender.";
export const NOTE_CHECK = "Check it with its proof file at purseragent.com/verify";
/** Which signatures a note may name, in the words of what a proof file shows. */
export const NOTE_SIGNED = { passkey: "Signed with a passkey", "passkey,pq": "Signed with a passkey and a post-quantum key", "pq-passkey": "Signed with a post-quantum passkey" } as const;
export type SealSignatures = keyof typeof NOTE_SIGNED;

/** What a note shows. Every value is text from the signed terms or the proof file; the module escapes it. */
export interface NoteFields {
  /** terms_sha256, 64 hex digits. */ sha: string;
  signatures: SealSignatures;
  /** As it is written, e.g. "€1,850.00". */ amount: string;
  payee: string; invoice: string;
  /** In words, e.g. "8 January 2027". */ due?: string;
  /** The account's last four digits, no more. */ account?: string;
  /** When the proof file was made, in words. */ at: string;
  /** How the reader checks the note, where that is not the site's /verify (the portal's payment page); default NOTE_CHECK. */ check?: string;
}

/** A canvas's longest side, in device pixels. */
export const SEAL_MAX_PX = 1700;

/** From a hash to the rings and lines of its seal, and nothing else. A drawing elsewhere (src/ui/railScenes.ts) prints this same text, so there is one formula. It needs TAU. */
export const SEAL_RINGS_JS = String.raw`  ${/** A SHA-256 in hex as 32 numbers; anything else is null: no drawing rather than a wrong one. */ ""}
  const bytes = (hex) => (/^[0-9a-f]{64}$/.test(String(hex)) ? String(hex).match(/../g).map((x) => parseInt(x, 16)) : null);
  ${/** The families a payment's signatures draw: "a" the passkey's, "b" the post-quantum key's. */ ""}
  const families = (signatures) => { const s = String(signatures || "passkey").split(","); return s.includes("pq") ? (s.includes("passkey") ? "ab" : "b") : "a"; };
  ${/** The rings of a hash: ink, radius, swing, lobes, lines. Every frequency is a whole number, so each line closes on itself. */ ""}
  const rings = (h, which) => {
    const q = (i) => h[i] / 255, out = [];
    const add = (ink, r, amp, n, p, pa, lines, tw, ph) => out.push({ ink, r, amp, n, p, pa, lines, tw, ph });
    if (which !== "b") {
      add("a", .80, .125, 7 + h[0] % 6, 5 + h[1] % 4, .05 + .04 * q(2), 34, 1 + h[3] % 2, q(4) * TAU);
      add("a", .55, .07, 11 + h[5] % 7, 6 + h[6] % 5, .03 + .03 * q(7), 22, 1, q(8) * TAU);
    }
    if (which !== "a") {
      add("b", .68, .135, 8 + h[9] % 6, 4 + h[10] % 4, .05 + .045 * q(11), 34, -1 - h[12] % 2, q(13) * TAU);
      add("b", .93, .05, 16 + h[14] % 9, 9 + h[15] % 5, .02 + .02 * q(16), 18, -1, q(17) * TAU);
    }
    return out;
  };
  ${/** How far line i of a ring is from the middle at angle t, as a share of the seal's radius. */ ""}
  const radius = (g, i, t) => {
    const f = i / g.lines * TAU;
    return g.r + g.amp * (1 + 2 * g.pa * Math.sin(g.p * t + g.ph)) * Math.sin(g.n * t + f) * Math.cos(g.tw * f / 2 + (g.p >> 1) * t + g.ph) + .018 * Math.sin(3 * g.n * t + f * 2);
  };
  ${/** The same for all lines of a ring at once: what does not depend on the line is reckoned once a ring, so a line costs sums and no sines. line(i) fills xy with x and y at each step, for a radius of 1. */ ""}
  const tracer = (g, steps) => {
    const n = steps + 1, T = new Float64Array(n * 8), xy = new Float64Array(n * 2);
    for (let k = 0; k < n; k++) { const t = k / steps * TAU, m = (g.p >> 1) * t + g.ph; T.set([Math.cos(t), Math.sin(t), g.amp * (1 + 2 * g.pa * Math.sin(g.p * t + g.ph)), Math.sin(g.n * t), Math.cos(g.n * t), Math.cos(m), Math.sin(m), Math.sin(3 * g.n * t)], k * 8); }
    const c3 = Float64Array.from({ length: n }, (_, k) => Math.cos(3 * g.n * k / steps * TAU));
    return (i) => {
      const f = i / g.lines * TAU, sf = Math.sin(f), cf = Math.cos(f), sh = Math.sin(g.tw * f / 2), ch = Math.cos(g.tw * f / 2), s2 = .018 * Math.sin(2 * f), c2 = .018 * Math.cos(2 * f);
      for (let k = 0, j = 0; k < n; k++, j += 8) { const z = g.r + T[j + 2] * (T[j + 3] * cf + T[j + 4] * sf) * (ch * T[j + 5] - sh * T[j + 6]) + T[j + 7] * c2 + c3[k] * s2; xy[k * 2] = z * T[j]; xy[k * 2 + 1] = z * T[j + 1]; }
      return xy;
    };
  };`;

export const SEAL_JS = String.raw`
const PurserSeal = (() => {
  const TAU = Math.PI * 2, MAX = ${SEAL_MAX_PX}, STEPS = 720, FONT = '"Mona Sans", Inter, system-ui, sans-serif';
  const LIGHT = { a: ["#1f3fd6", "#7429cf", "#cc1f73"], b: ["#007f78", "#0e8fb3", "#1f3fd6"], badA: ["#d1320a", "#e8590c", "#b0184a"], badB: ["#e8590c", "#d1320a", "#f08c00"], ink: "#0b1c2c", bad: "#d1320a", soft: "#46596a", paper: "251,253,252", weave: ["#007f78", "#1f3fd6", "#7429cf", "#cc1f73"], quill: ["#1f3fd6", "#0b1c2c", "#7429cf"], faint: .42, blank: "#7b909d", blankA: .5 };
  ${/* In the dark the inks glow, and so does the note, like a banknote under ultraviolet light. */""}
  const DARK = { a: ["#7d95ff", "#b184ff", "#ff6fb0"], b: ["#2fd0c0", "#4cc4ee", "#7d95ff"], badA: ["#ff6a3d", "#ff9152", "#ff5c86"], badB: ["#ff9152", "#ff6a3d", "#ffb45c"], ink: "#eef4f6", bad: "#ff7a52", soft: "#a5b8c5", paper: "10,23,36", weave: ["#2fd0c0", "#7d95ff", "#b184ff", "#ff6fb0"], quill: ["#7d95ff", "#ffffff", "#b184ff"], faint: .34, blank: "#6d879c", blankA: .55 };
  const NIGHT = ["#ffffff", "#9fd8ff", "#c9b6ff"];
  const SIGNED = ${scriptJson(NOTE_SIGNED)}, SANDBOX = ${scriptJson(NOTE_SANDBOX)}, CHECK = ${scriptJson(NOTE_CHECK)};

  ${/* ---- The drawing, pure: a hash in, numbers out ---- */""}

${SEAL_RINGS_JS}
  ${/** The microprint's words: the payment's own terms, in capitals. The same words stand as text beside the seal. */ ""}
  const micro = (o) => [o.payee, o.amount, o.invoice, o.due && "due " + o.due, "test money"].filter(Boolean).join("  ").toUpperCase();
  ${/** How many whole times the words go round: an estimate from their length is enough, the letters are spaced to close. */ ""}
  const repeats = (text, R, px) => Math.max(1, Math.round(TAU * R / ((text.length + 5) * px * .74)));
  ${/** A ring's lines in its quarter turns' colours are one conic gradient on a canvas; in SVG, short arcs of one colour each. */ ""}
  const mix = (cols, u) => { const n = cols.length, x = ((u % 1) + 1) % 1 * n, i = Math.floor(x), k = x - i, c = (z) => [1, 3, 5].map((j) => parseInt(cols[z % n].slice(j, j + 2), 16)), a = c(i), b = c(i + 1); return "#" + a.map((v, j) => Math.round(v + (b[j] - v) * k).toString(16).padStart(2, "0")).join(""); };

  ${/* ---- The note's own parts, in units of 1200 by 530 ---- */""}

  const NW = 1200, NH = 530, NR = NH * .405, NX = NW - NH * .5, NY = NH * .5;
  ${/** Two sets of waves that cross, in the hash's own rhythm: y at x of each line. */ ""}
  const weave = (h) => {
    const f1 = 2 + h[20] % 3, f2 = 5 + h[21] % 4, f3 = 3 + h[23] % 4, out = [];
    for (const dir of [1, -1]) for (let y = -60; y < NH + 60; y += 8.4) {
      const line = [];
      for (let x = 0; x <= NW; x += 8) line.push([x, y + dir * (15 * Math.sin(x / NW * TAU * f1 + y / NH * 3 + h[22]) + 7 * Math.sin(x / NW * TAU * f2 + y / NH * 5) + 4 * Math.sin(x / NW * TAU * f3 * 3))]);
      out.push(line);
    }
    return out;
  };
  ${/* Purser's quill (the feather of the mark), as a shape: its outline, its stem, the lines left white. */""}
  const Q = [12.67,19,12.9,18.99,13.12,18.95,13.34,18.89,13.55,18.8,13.74,18.69,13.93,18.56,20.48,11.98,20.9,11.45,21.26,10.87,21.55,10.26,21.77,9.62,21.92,8.96,21.99,8.28,21.98,7.6,21.9,6.93,21.74,6.27,21.51,5.63,21.21,5.02,20.84,4.45,20.41,3.93,19.92,3.45,19.38,3.04,18.8,2.69,18.18,2.41,17.54,2.19,16.87,2.06,16.2,2,15.52,2.01,14.85,2.1,14.19,2.27,13.55,2.51,12.95,2.82,12.38,3.2,11.87,3.64,5.46,10.05,5.33,10.23,5.22,10.42,5.13,10.63,5.06,10.85,5.02,11.07,5,18.09,5.05,18.31,5.14,18.52,5.28,18.69,5.46,18.84,5.66,18.94,5.88,18.99];
  const CUT = [[16, 8, 6.5, 17.5, .275], [17.5, 14.6, 10, 14.6, .2], [20.2, 10.2, 14.6, 10.2, .2], [12.5, 8.8, 12.5, 11.6, .2], [9.3, 11.8, 9.3, 14.4, .2]];
  const near = (x, y, [a, b, c, d, r]) => { const l = (c - a) ** 2 + (d - b) ** 2, t = Math.max(0, Math.min(1, ((x - a) * (c - a) + (y - b) * (d - b)) / l)); return Math.hypot(x - a - t * (c - a), y - b - t * (d - b)) <= r; };
  const inQuill = (x, y) => {
    if (CUT.some((s) => near(x, y, s))) return false;
    if (near(x, y, [7, 17, 2, 22, .5])) return true;
    let on = false;
    for (let i = 0, j = Q.length - 2; i < Q.length; j = i, i += 2) if ((Q[i + 1] > y) !== (Q[j + 1] > y) && x < (Q[j] - Q[i]) * (y - Q[i + 1]) / (Q[j + 1] - Q[i + 1]) + Q[i]) on = !on;
    return on;
  };
  ${/** The portrait: engraved lines that swell inside the quill. Closed shapes, around (0, 0). */ ""}
  let engraved = null;
  const engraving = () => {
    if (engraved) return engraved; const S = 5.6, out = [];
    for (let y = -13 * S; y < 13 * S; y += 2.7) {
      let up = [], dn = [];
      const flush = () => { if (up.length > 1) out.push(up.concat(dn.reverse())); up = []; dn = []; };
      for (let x = -13 * S; x <= 13 * S; x += .8) {
        const Y = y + 1.7 * Math.sin((x + 13 * S) / (26 * S) * TAU * 2 + (y + NY) * .03);
        if (!inQuill(x / S + 12, Y / S + 12.2)) { flush(); continue; }
        const t = 1.12 * (.62 + .38 * Math.sin((x + Y) / (9 * S))); up.push([x, Y - t]); dn.push([x, Y + t]);
      }
      flush();
    }
    return (engraved = out);
  };
  const wide = (text) => [...String(text)].reduce((n, ch) => n + (/[.,:;'il|I1 -]/.test(ch) ? .32 : /[mwMW@]/.test(ch) ? .9 : /[A-Z0-9€$£]/.test(ch) ? .68 : .56), 0);
  const fits = (text, size, room) => Math.min(size, room / Math.max(1, wide(text)));
  ${/** The note's words, each with its place; the same list for the canvas and for the SVG. */ ""}
  const words = (f) => {
    const line = "Invoice " + f.invoice + (f.due ? ", due " + f.due : "") + (/^[0-9A-Z]{4}$/.test(f.account || "") ? ", account ending " + f.account : "");
    const h = bytes(f.sha) ? f.sha.slice(0, 12).toUpperCase().replace(/(.{4})(?=.)/g, "$1 ") : "";
    return [
      { t: "Purser", x: 58, y: 72, s: 25, w: 740, c: "ink" }, { t: h, x: 602, y: 72, s: 19, w: 720, c: "ink", end: true, sp: 1.8 },
      { t: f.amount, x: 52, y: 206, s: fits(f.amount, 112, 600), w: 760, c: "ink", sp: -3.8 }, { t: "to " + f.payee, x: 58, y: 264, s: fits("to " + f.payee, 29, 540), w: 660, c: "ink" },
      { t: line, x: 58, y: 300, s: fits(line, 18, 560), w: 500, c: "soft" }, { t: SIGNED[f.signatures] || SIGNED.passkey, x: 58, y: 400, s: 20, w: 680, c: "ink" }, { t: f.at, x: 58, y: 428, s: 18, w: 500, c: "soft" },
      { t: SANDBOX, x: 58, y: 470, s: 16, w: 620, c: "ink" }, { t: f.check || CHECK, x: 58, y: 494, s: 16, w: 500, c: "soft" },
    ];
  };
  const noteFamilies = (f) => families(f.signatures === "pq-passkey" ? "passkey" : f.signatures);
  const noteLabel = (f) => "Payment note: " + f.amount + " to " + f.payee + ", invoice " + f.invoice + ". " + (SIGNED[f.signatures] || SIGNED.passkey) + ", " + f.at + ". " + SANDBOX;

  ${/* ---- The note as SVG: a small tree, written as text or built as elements (a page under Trusted Types parses no markup) ---- */""}

  const noteTree = (f) => {
    const h = bytes(f.sha); if (!h) return null;
    const n1 = (v) => String(Math.round(v * 10) / 10), path = (pts) => pts.map(([x, y], i) => (i ? "L" : "M") + n1(x) + " " + n1(y)).join("");
    const arcs = 30, steps = 360, ringPaths = rings(h, noteFamilies(f)).flatMap((g) => Array.from({ length: arcs }, (_, k) => {
      const from = k * steps / arcs, to = from + steps / arcs; let d = "";
      for (let i = 0; i < g.lines; i++) d += path(Array.from({ length: to - from + 1 }, (_, j) => { const t = (from + j) / steps * TAU, r = NR * radius(g, i, t); return [NX + r * Math.cos(t), NY + r * Math.sin(t)]; }));
      return ["path", { d, stroke: mix(LIGHT[g.ink], (k + .5) / arcs - .9 / TAU) }];
    }));
    const text = micro(f), R = NR * 1.05, n = repeats(text, R, 8.2), long = TAU * R;
    const PAPER = LIGHT.paper, weaveInk = LIGHT.weave.concat(LIGHT.weave, LIGHT.weave[0]).map((c, i, all) => ["stop", { offset: n1(i / (all.length - 1) * 100) + "%", "stop-color": c }]);
    return ["svg", { xmlns: "http://www.w3.org/2000/svg", viewBox: "0 0 1200 530", width: "180mm", height: "79.5mm", role: "img", "aria-label": noteLabel(f), "font-family": FONT }, [
      ["defs", {}, [["linearGradient", { id: "pn-w", gradientUnits: "userSpaceOnUse", x1: 0, x2: 2400, y1: 0, y2: 0 }, weaveInk], ["linearGradient", { id: "pn-p" }, [[0, .95], [.72, .86], [1, 0]].map(([o, a]) => ["stop", { offset: o, "stop-color": "rgb(" + PAPER + ")", "stop-opacity": a }])], ["path", { id: "pn-c", d: "M" + n1(NX) + " " + n1(NY - R) + "a" + n1(R) + " " + n1(R) + " 0 1 1 -.01 0" }], ["clipPath", { id: "pn-e" }, [["rect", { width: 1200, height: 530, rx: 10 }]]]]],
      ["g", { "clip-path": "url(#pn-e)" }, [
        ["rect", { width: 1200, height: 530, fill: "rgb(" + PAPER + ")" }],
        ["path", { d: weave(h).map(path).join(""), fill: "none", stroke: "url(#pn-w)", "stroke-width": .8, opacity: .42 }],
        ["rect", { width: 720, height: 530, fill: "url(#pn-p)" }], ["circle", { cx: NX, cy: NY, r: n1(NR * 1.105), fill: "rgb(" + PAPER + ")", opacity: .96 }],
        ["g", { fill: "none", "stroke-width": .75, opacity: .94 }, ringPaths],
        ["path", { d: engraving().map((p) => path(p.map(([x, y]) => [x + NX, y + NY])) + "Z").join(""), fill: "#3b2f9c" }],
        ["text", { "font-size": 8.2, "font-weight": 600, fill: LIGHT.ink, "aria-hidden": "true" }, [["textPath", { href: "#pn-c", textLength: n1(long), lengthAdjust: "spacing" }, Array.from({ length: n }, () => text + "\u00a0\u00a0\u00a0").join("")]]],
        ...words(f).map((w) => ["text", { x: w.x, y: w.y, "font-size": n1(w.s), "font-weight": w.w, fill: LIGHT[w.c], ...(w.end ? { "text-anchor": "end" } : {}), ...(w.sp ? { "letter-spacing": w.sp } : {}) }, w.t]),
      ]],
    ]];
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
  const treeText = ([tag, attrs, kids]) => "<" + tag + Object.entries(attrs).map(([k, v]) => " " + k + '="' + esc(v) + '"').join("") + (kids === undefined ? "/>" : ">" + (typeof kids === "string" ? esc(kids) : kids.map(treeText).join("")) + "</" + tag + ">");
  const treeEl = ([tag, attrs, kids]) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(attrs)) if (k !== "xmlns") e.setAttribute(k, v); if (typeof kids === "string") e.textContent = kids; else if (kids) e.append(...kids.map(treeEl)); return e; };
  const noteSvg = (f) => { const t = noteTree(f); return t ? treeText(t) : ""; };

  ${/* ---- Canvas ---- */""}

  ${/** What stands in an element: its seal or its note. */ ""}
  const mounted = new WeakMap();
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const inks = (el) => { const t = ((el && el.closest && el.closest("[data-theme]")) || document.documentElement).dataset.theme; return (t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches) ? DARK : LIGHT; };
  const scale = (w, h) => Math.min(2, devicePixelRatio || 1, MAX / Math.max(w, h));
  ${/* A sheet that is only drawn on, then copied or handed to a drawing, is inked by the processor (willReadFrequently): thousands of long fine lines hold the graphics card up for longer than a frame, and every other movement on the page with it. */""}
  const sheet = (w, h, d, cv) => { const c = cv || document.createElement("canvas"); c.width = Math.round(w * d); c.height = Math.round(h * d); const g = c.getContext("2d", { willReadFrequently: !cv }); g.setTransform(d, 0, 0, d, 0, 0); return [c, g]; };
  ${/** The rings' lines in black, around (x, y): the mask the ink is laid over. */ ""}
  const drain = (job) => { let x; do x = job.next(); while (!x.done); return x.value; };
  ${/* Drawing that nobody waits for goes in slices of a few milliseconds between two frames, so that a page being scrolled never stands still for it. */""}
  const jobs = [], SLICE = 4; let working = false, slicing = false;
  ${/** A canvas keeps a list of what it is told and draws it all later, at once: in slices each one draws its own part, so that the clock sees it. */ ""}
  const ink = (g) => { if (slicing) g.getImageData(0, 0, 1, 1); };
  const between = (f) => { if (typeof requestIdleCallback === "function") requestIdleCallback(f, { timeout: 100 }); else setTimeout(f, 8); };
  const work = () => { const until = performance.now() + SLICE; slicing = true; while (jobs.length && performance.now() < until) { const j = jobs[0]; let x; try { x = j.off() ? { done: true } : j.job.next(); } catch (e) { jobs.shift(); j.no(e); continue; } if (x.done) { jobs.splice(jobs.indexOf(j), 1); j.ok(x.value); } } slicing = false; if (jobs.length) between(work); else working = false; };
  ${/** Runs a job (a generator) in slices; answers its value, or undefined once off() says that nobody wants it. */ ""}
  const slowly = (job, off = () => false) => new Promise((ok, no) => { jobs.push({ job, off, ok, no }); if (!working) { working = true; between(work); } });
  const strokeRings = (...a) => drain(ringSteps(...a));
  const ringSteps = function* (g, list, x, y, R, width, colour = "#000") {
    ${/* A small seal carries fewer of the same lines, or they would run together into a blot. */""}
    g.save(); g.translate(x, y); g.lineWidth = width; g.strokeStyle = colour; const steps = R < 130 ? 360 : STEPS, every = R < 60 ? 5 : R < 130 ? 2 : 1;
    for (const r of list) { const line = tracer(r, steps); for (let i = 0, m = 0; i < r.lines; i += every) { const p = line(i); g.beginPath(); g.moveTo(R * p[0], R * p[1]); for (let k = 2; k < p.length; k += 2) g.lineTo(R * p[k], R * p[k + 1]); g.stroke(); if (++m % 3 === 0) { ink(g); yield; } } ink(g); yield; }
    g.restore();
  };
  ${/** The empty rings of a payment nobody signed: evenly spaced, one for every four lines, the same whatever the
   *  hash. A small seal carries as many as stay apart (2.6 px), or they would run together into a grey disc. */ ""}
  const BLANK = [.43, .985];
  const strokeBlanks = (g, lines, x, y, R, I) => { const n = Math.max(4, Math.min(Math.round(lines / 4), Math.floor(R * (BLANK[1] - BLANK[0]) / 2.6) + 1)); g.save(); g.lineWidth = R < 60 ? .7 : .9; g.strokeStyle = I.blank; g.globalAlpha = I.blankA; for (let k = 0; k < n; k++) { g.beginPath(); g.arc(x, y, R * (BLANK[0] + (BLANK[1] - BLANK[0]) * k / (n - 1)), 0, TAU); g.stroke(); } g.restore(); };
  ${/** Ink over whatever is drawn: a turn of colours around (x, y), from angle ph. */ ""}
  const lay = (g, cols, x, y, w, h, ph) => {
    let s = cols[0];
    if (g.createConicGradient) { s = g.createConicGradient(ph, x, y); cols.concat(cols[0]).forEach((k, i) => s.addColorStop(i / cols.length, k)); }
    g.save(); g.globalCompositeOperation = "source-in"; g.fillStyle = s; g.fillRect(0, 0, w, h); g.restore();
  };
  const strokeMicro = (g, text, x, y, R, px, colour) => {
    g.save(); g.translate(x, y); g.font = "600 " + px + "px " + FONT; g.fillStyle = colour; g.textAlign = "center";
    const n = repeats(text, R, px), all = [...Array.from({ length: n }, () => text + "     ").join("")], widths = all.map((c) => g.measureText(c).width), space = (TAU * R - widths.reduce((a, b) => a + b, 0)) / all.length;
    let t = -Math.PI / 2; all.forEach((c, i) => { const w = (widths[i] + space) / R; g.save(); g.rotate(t + w / 2 + Math.PI / 2); g.fillText(c, 0, -R); g.restore(); t += w; });
    g.restore();
  };

  ${/* ---- The light: one listener for the page, moving only what is on screen ---- */""}

  const lit = new Set(); let eye = null, wired = false, asked = 0, lx = 0, ly = 0;
  const shine = () => { asked = 0; const s = (1 - Math.cos((lx + ly * .5) * 2.1)) / 2; for (const o of lit) if (o.near) o.light(s, lx, ly); };
  const move = (x, y) => { lx = x; ly = y; if (!asked) asked = requestAnimationFrame(shine); };
  ${/** Without a pointer the light moves with the scroll. Where the browser can tie a movement to the scroll itself, it does so without this script and at the screen's own rate. */ ""}
  const ties = () => typeof ViewTimeline === "function" && matchMedia("(hover: none)").matches && !still();
  ${/** Ties each [element, frames] to el's way across the screen; answers how to let go. */ ""}
  const tie = (el, list) => { const timeline = new ViewTimeline({ subject: el, axis: "block" }), all = list.map(([c, frames]) => { c.style.transition = "none"; return c.animate(frames, { timeline, fill: "both", easing: "linear" }); }); return () => all.forEach((x) => x.cancel()); };
  const light = (el, fn) => {
    if (still() || ties() || typeof IntersectionObserver !== "function") return () => {};
    const o = { el, near: false, light: fn };
    if (!eye) eye = new IntersectionObserver((list) => { for (const e of list) for (const l of lit) if (l.el === e.target) l.near = e.isIntersecting; });
    if (!wired) {
      wired = true;
      addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") move(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1); }, { passive: true });
      if (matchMedia("(hover: none)").matches) addEventListener("scroll", () => move(0, Math.sin(scrollY / 240)), { passive: true });
    }
    lit.add(o); eye.observe(el); return () => { lit.delete(o); eye.unobserve(el); };
  };
  const EASE = "transform .36s cubic-bezier(.2,.7,.2,1), opacity .36s cubic-bezier(.2,.7,.2,1)";
  const layer = (el, moves) => { const c = document.createElement("canvas"); c.setAttribute("aria-hidden", "true"); Object.assign(c.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", pointerEvents: "none" }); if (moves && !still()) c.style.transition = EASE; el.append(c); return c; };
  ${/** Redraw after the element's own size, the theme or the typeface changed. */ ""}
  const watch = (el, draw) => {
    let id = 0, w = el.clientWidth, h = el.clientHeight; const later = () => { cancelAnimationFrame(id); id = requestAnimationFrame(draw); }, dark = matchMedia("(prefers-color-scheme: dark)");
    const size = typeof ResizeObserver === "function" ? new ResizeObserver(() => { if (el.clientWidth !== w || el.clientHeight !== h) { w = el.clientWidth; h = el.clientHeight; later(); } }) : null;
    if (size) size.observe(el); dark.addEventListener("change", later);
    const theme = new MutationObserver(later); theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] }); if (document.fonts && document.fonts.status !== "loaded") document.fonts.ready.then(later);
    return () => { if (size) size.disconnect(); dark.removeEventListener("change", later); theme.disconnect(); cancelAnimationFrame(id); };
  };

  ${/** One payment's seal in el, a square box with a position of its own; what already stands in el stays above it. */ ""}
  const seal = (el, first, lazy) => {
    const base = layer(el), fam = { b: [layer(el, true), layer(el, true)], a: [layer(el, true), layer(el, true)] }, all = [base, ...fam.b, ...fam.a]; el.prepend(...all);
    let o = {}, stopRun = null, living = null, turn = 0, loose = null;
    const untie = () => { if (loose) loose(); loose = null; };
    ${/** The scroll's own way to move the light: the two families drift apart and the second printing shows a little halfway. */ ""}
    const tieAll = () => { untie(); if (!ties() || living || o.state === "waiting") return; const far = o.state === "refused" ? 0 : Math.min(5, el.clientWidth / 90), list = []; for (const [k, dir] of [["a", 1], ["b", -1]]) fam[k].forEach((c, i) => { const go = (q) => "translateY(" + (q * far * dir).toFixed(2) + "px)"; list.push([c, i ? [{ transform: go(-1), opacity: 0 }, { opacity: .4 }, { transform: go(1), opacity: 0 }] : [{ transform: go(-1) }, { transform: go(1) }]]); }); loose = tie(el, list); };
    ${/* A few pixels on a large seal, less on a small one, and none on a refused one: its halves belong on their own side. */""}
    const shift = (s, x, y) => { const far = o.state === "refused" ? 0 : Math.min(5, el.clientWidth / 90); for (const [k, dir] of [["a", 1], ["b", -1]]) { fam[k].forEach((c) => { c.style.transform = "translate(" + (x * far * dir).toFixed(2) + "px," + (y * far * dir).toFixed(2) + "px)"; }); fam[k][1].style.opacity = s.toFixed(3); } };
    fam.a[1].style.opacity = fam.b[1].style.opacity = "0";
    ${/** Draws the state as it stands; print: the ink arrives. */ ""}
    const draw = (print) => { turn++; drain(drawing(print)); };
    ${/** The same between two frames, for a seal nobody waits for; one drawn at once meanwhile stands. */ ""}
    const drawLater = () => { const mine = ++turn; slowly(drawing(false), () => mine !== turn); };
    const drawing = function* (print) {
      if (stopRun) stopRun(); stopRun = null; untie(); if (living) { living(o, false); return; }
      const w = el.clientWidth, h = el.clientHeight, sha = bytes(o.sha), no = o.state === "refused" ? bytes(o.asked) : null; if (!w || !h || !sha) return;
      const d = scale(w, h), cx = w / 2, cy = h / 2, R = Math.min(w, h) * .436, I = inks(el), which = families(o.signatures === "pq-passkey" ? "passkey" : o.signatures), big = R > 130, width = big ? .8 : .7, rest = o.state === "waiting";
      const [, g] = sheet(w, h, d, base);
      const half = (q, right, fn) => { q.save(); q.beginPath(); q.rect(right ? cx + 1 : 0, 0, cx - 1, h); q.clip(); fn(); q.restore(); };
      ${/** One family's lines, stroked once: the two printings are the same lines in other inks. */ ""}
      const lines = function* (b, k) { const [c, q] = sheet(w, h, d); yield* ringSteps(q, rings(b, which).filter((r) => r.ink === k), cx, cy, R, width); return c; };
      const inked = (c, cols, ph) => { const [e, q] = sheet(w, h, d); q.drawImage(c, 0, 0, w, h); lay(q, cols, cx, cy, w, h, ph); return e; };
      ${/** One family in one printing; ph turns its colours. */ ""}
      const printing = (k, ph) => {
        const c = inked(plain[k][0], I[k], ph); if (!no) return c;
        const c2 = inked(plain[k][1], I[k === "a" ? "badA" : "badB"], ph), [c3, q3] = sheet(w, h, d); half(q3, false, () => q3.drawImage(c, 0, 0, w, h)); half(q3, true, () => q3.drawImage(c2, 0, 0, w, h)); return c3;
      };
      const kinds = ["b", "a"].filter((k) => which.includes(k)), sheets = {}, plain = {}; if (!rest || o.part) for (const k of kinds) { plain[k] = [yield* lines(sha, k), no && (yield* lines(no, k))]; sheets[k] = printing(k, .4); yield; }
      const paperwork = (faint) => {
        g.clearRect(0, 0, w, h); if (rest) { const plain = () => strokeBlanks(g, rings(sha, which).reduce((n, r) => n + r.lines, 0), cx, cy, R, I); if (!o.part) { plain(); return; } half(g, true, plain); half(g, false, () => { g.globalAlpha = .92; for (const k of kinds) g.drawImage(printing(k, .4), 0, 0, w, h); }); return; } if (faint) { g.globalAlpha = I === DARK ? .4 : .26; for (const k of kinds) g.drawImage(sheets[k], 0, 0, w, h); g.globalAlpha = 1; }
        if (big && o.text) { g.globalAlpha = .8; const px = R > 300 ? 8.5 : 7.5; if (no) { half(g, false, () => strokeMicro(g, o.text, cx, cy, R * 1.04, px, I.ink)); half(g, true, () => strokeMicro(g, o.askedText || o.text, cx, cy, R * 1.04, px, I.bad)); } else strokeMicro(g, o.text, cx, cy, R * 1.04, px, I.ink); g.globalAlpha = 1; }
        if (no) { g.strokeStyle = I.ink; g.lineWidth = 1.5; for (const y of [-1, 1]) { g.beginPath(); g.moveTo(cx, cy + y * R * .42); g.lineTo(cx, cy + y * R * (y < 0 ? 1.02 : 1.1)); g.stroke(); } }
      };
      const put = (c, from, clip) => { const q = c.getContext("2d"); q.save(); q.setTransform(d, 0, 0, d, 0, 0); if (clip) { q.beginPath(); clip(q); q.clip(); } else q.clearRect(0, 0, w, h); q.globalAlpha = .92; q.drawImage(from, 0, 0, w, h); q.restore(); };
      const settle = () => { stopRun = null; paperwork(rest); for (const k of ["a", "b"]) for (const i of [0, 1]) { const c = fam[k][i], on = !rest && kinds.includes(k); if (!on) { c.width = c.height = 0; continue; } const [, q] = sheet(w, h, d, c); q.globalAlpha = .92; if (i === 0) q.drawImage(sheets[k], 0, 0, w, h); else q.drawImage(printing(k, k === "a" ? 2.3 : 2.7), 0, 0, w, h); } if (lit.size) move(lx, ly); tieAll(); };
      if (!print || rest || still() || document.hidden) { settle(); return; }
      ${/* The ink arrives in slices, each painted once: the seal turns in, a refusal comes down on its own half. */""}
      paperwork(true); for (const k of kinds) { sheet(w, h, d, fam[k][0]); fam[k][1].style.opacity = "0"; if (no) { half(fam[k][0].getContext("2d"), false, () => { const q = fam[k][0].getContext("2d"); q.globalAlpha = .92; q.drawImage(sheets[k], 0, 0, w, h); }); } }
      let id = 0, was = 0; const t0 = performance.now(), ms = no ? 650 : 1500;
      const step = (now) => {
        const t = Math.min(1, Math.max(0, now - t0) / ms), p = 1 - (1 - t) ** 2.2; if (t >= 1) { settle(); return; }
        for (const k of kinds) put(fam[k][0], sheets[k], no ? (q) => q.rect(cx + 1, Math.floor(was * h * d) / d, cx, Math.ceil((p - was) * h * d) / d) : (q) => { q.moveTo(cx, cy); q.arc(cx, cy, R * 1.5, was * TAU - Math.PI / 2, p * TAU - Math.PI / 2); q.closePath(); });
        was = p; id = requestAnimationFrame(step);
      };
      id = requestAnimationFrame(step); stopRun = () => cancelAnimationFrame(id);
    };
    const set = (next, print) => { const was = JSON.stringify(o); o = { ...o, ...next }; if (print && was === JSON.stringify(o)) return; if (living) living(o, !!print); else draw(print); };
    const unlight = light(el, shift), unwatch = watch(el, () => draw()); if (lazy) { o = { ...first }; drawLater(); } else set(first || {});
    ${/** Another drawing in this one's place: told every state, now and from now on; null: this one again. */ ""}
    const live = (fn) => { living = fn; if (stopRun) stopRun(); stopRun = null; untie(); for (const c of all) c.style.display = fn ? "none" : ""; if (fn) fn(o, false); else draw(); };
    const api = { set, live, print: (next) => set(next || {}, true), stop: () => { turn++; if (stopRun) stopRun(); untie(); unlight(); unwatch(); mounted.delete(el); all.forEach((c) => c.remove()); } };
    mounted.set(el, api); return api;
  };

  const writeWords = (g, f, I) => { g.textBaseline = "alphabetic"; for (const t of words(f)) { g.font = t.w + " " + t.s + "px " + FONT; g.fillStyle = I[t.c]; g.textAlign = t.end ? "right" : "left"; if ("letterSpacing" in g) g.letterSpacing = (t.sp || 0) + "px"; g.fillText(t.t, t.x, t.y); } };
  ${/** The whole note on one canvas of w by h; ph turns its inks. White paper unless the page asks for its dark inks: a picture that leaves the page and a print always are. */ ""}
  const paintNote = (...a) => drain(noteSteps(...a));
  const noteSteps = function* (g, f, w, h, d, ph, I = LIGHT) {
    const PAPER = I.paper, b = bytes(f.sha), k = w / NW; if (!b) return;
    const part = (fn, ink) => { const [c, q] = sheet(w, h, d); q.scale(k, k); fn(q); ink(q); return c; }, turn = (cols) => (q) => lay(q, cols, NX, NY, NW, NH, ph), put = (c, a) => { g.globalAlpha = a; g.drawImage(c, 0, 0, w, h); g.globalAlpha = 1; };
    g.fillStyle = "rgb(" + PAPER + ")"; g.fillRect(0, 0, w, h);
    put(part((q) => { q.lineWidth = .8; for (const l of weave(b)) { q.beginPath(); l.forEach(([x, y], i) => (i ? q.lineTo(x, y) : q.moveTo(x, y))); q.stroke(); } }, (q) => { const off = ph * 180, s = q.createLinearGradient(-off, 0, 2400 - off, 0), c = I.weave.concat(I.weave, I.weave[0]); c.forEach((z, i) => s.addColorStop(i / (c.length - 1), z)); q.globalCompositeOperation = "source-in"; q.fillStyle = s; q.fillRect(0, 0, NW, NH); }), I.faint); yield;
    g.save(); g.scale(k, k);
    const fade = g.createLinearGradient(0, 0, 720, 0); [[0, .95], [.72, .86], [1, 0]].forEach(([o, a]) => fade.addColorStop(o, "rgba(" + PAPER + "," + a + ")")); g.fillStyle = fade; g.fillRect(0, 0, 720, NH);
    g.beginPath(); g.arc(NX, NY, NR * 1.105, 0, TAU); g.fillStyle = "rgba(" + PAPER + ",.96)"; g.fill(); g.restore();
    const list = rings(b, noteFamilies(f)); for (const n of ["b", "a"]) { const mine = list.filter((r) => r.ink === n); if (!mine.length) continue; const [c, q] = sheet(w, h, d); q.scale(k, k); yield* ringSteps(q, mine, NX, NY, NR, Math.max(.75, .6 / k)); turn(I[n])(q); put(c, .94); yield; }
    put(part((q) => { q.translate(NX, NY); q.fillStyle = "#000"; for (const s of engraving()) { q.beginPath(); s.forEach(([x, y], i) => (i ? q.lineTo(x, y) : q.moveTo(x, y))); q.closePath(); q.fill(); } q.translate(-NX, -NY); }, turn(I.quill)), 1); yield;
    g.save(); g.scale(k, k); strokeMicro(g, micro(f), NX, NY, NR * 1.05, 8.2, I.ink); yield;
    writeWords(g, f, I); g.restore();
  };
  ${/**
   * The note's plates, for a drawing that inks and lights it itself: one sheet with the lines (red: the waves, and the
   * quill inside the seal; green: the passkey's family; blue: the post-quantum key's) and one with the words.
   */ ""}
  const plates = (...a) => drain(plateSteps(...a));
  const plateSteps = function* (f, k, I) {
    const b = bytes(f.sha), [lines, q] = sheet(NW, NH, k), [text, g] = sheet(NW, NH, k); if (!b) return null;
    q.fillStyle = "#000"; q.fillRect(0, 0, NW, NH); q.globalCompositeOperation = "lighter";
    q.save(); q.beginPath(); q.rect(0, 0, NW, NH); q.arc(NX, NY, NR * 1.08, 0, TAU, true); q.clip(); q.strokeStyle = "#f00"; q.lineWidth = .8;
    { let m = 0; for (const l of weave(b)) { q.beginPath(); l.forEach(([x, y], i) => (i ? q.lineTo(x, y) : q.moveTo(x, y))); q.stroke(); if (++m % 6 === 0) { ink(q); yield; } } } q.restore();
    const list = rings(b, noteFamilies(f)); for (const [n, c] of [["a", "#0f0"], ["b", "#00f"]]) yield* ringSteps(q, list.filter((r) => r.ink === n), NX, NY, NR, Math.max(.62, .6 / k), c);
    q.save(); q.translate(NX, NY); q.fillStyle = "#f00"; { let m = 0; for (const s of engraving()) { q.beginPath(); s.forEach(([x, y], i) => (i ? q.lineTo(x, y) : q.moveTo(x, y))); q.closePath(); q.fill(); if (++m % 40 === 0) { ink(q); yield; } } } q.restore(); ink(q); yield;
    strokeMicro(g, micro(f), NX, NY, NR * 1.05, 8.2, I.ink); writeWords(g, f, I); return { lines, text };
  };
  const fontsReady = () => (document.fonts && document.fonts.load ? Promise.all(["640 20px", "760 112px"].map((s) => document.fonts.load(s + " " + FONT))).catch(() => {}) : Promise.resolve());
  ${/** The note in el: two printings on top of each other, whose opacity trades places as the light moves; the paper tilts a little. */ ""}
  const note = (el, first) => {
    let f = first, living = null, turn = 0, loose = null; const untie = () => { if (loose) loose(); loose = null; }; const sheets = [layer(el), layer(el, true)]; sheets[1].style.opacity = "0"; el.setAttribute("role", "img");
    if (!still()) el.style.transition = EASE;
    const drawing = function* (w, h) { const d = scale(w, h), I = inks(el); for (const i of [0, 1]) { const [c, g] = sheet(w, h, d); yield* noteSteps(g, f, w, h, d, .9 + i * 1.7, I); const [, q] = sheet(w, h, d, sheets[i]); q.drawImage(c, 0, 0, w, h); yield; } untie(); if (ties()) { const tilt = (a) => "perspective(1600px) rotateX(" + a + "deg)"; loose = tie(el, [[sheets[1], [{ opacity: 0 }, { opacity: .4 }, { opacity: 0 }]], [el, [{ transform: tilt(3) }, { transform: tilt(-3) }]]]); } };
    const draw = (now) => { const w = el.clientWidth, h = w * NH / NW, mine = ++turn; if (!w || !f) return; el.setAttribute("aria-label", noteLabel(f)); if (living) { living(f); return; } if (now === true) drain(drawing(w, h)); else slowly(drawing(w, h), () => mine !== turn); };
    const unlight = light(el, (s, x, y) => { if (living) return; sheets[1].style.opacity = s.toFixed(3); el.style.transform = "perspective(1600px) rotateX(" + (-y * 3).toFixed(2) + "deg) rotateY(" + (x * 4).toFixed(2) + "deg)"; });
    const unwatch = watch(el, draw); draw();
    const api = {
      set: (next) => { f = { ...f, ...next }; draw(); },
      ${/** Another drawing in this one's place (told the fields, now and at each change); null: this one again. What is saved and printed stays this one's. */ ""}
      live: (fn) => { living = fn; untie(); el.style.transform = ""; for (const c of sheets) c.style.display = fn ? "none" : ""; draw(!fn); },
      ${/** A picture of it, 180 mm wide at 300 dots an inch and a little more. */ ""}
      png: async () => { await fontsReady(); const [c, g] = sheet(NW, NH, 2); paintNote(g, f, NW, NH, 2, .9); return new Promise((done) => c.toBlob(done, "image/png")); },
      ${/** The browser's own print window, with the note alone on the page, as vectors. */ ""}
      print: () => { const t = noteTree(f); if (!t) return; const box = document.createElement("div"); box.className = "purser-print"; box.append(treeEl(t)); document.body.append(box); document.body.classList.add("purser-printing"); const end = () => { box.remove(); document.body.classList.remove("purser-printing"); }; addEventListener("afterprint", end, { once: true }); print(); },
      stop: () => { turn++; untie(); unlight(); unwatch(); mounted.delete(el); sheets.forEach((c) => c.remove()); },
    };
    mounted.set(el, api); return api;
  };

  ${/** A large detail of a payment's seal in one night ink, still. */ ""}
  const detail = (cv, sha) => { const b = bytes(sha); if (!b) return () => {}; let turn = 0; const draw = () => { const w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return; const d = scale(w, h), x = w * .5, y = h * 1.02; const mine = ++turn, [c, q] = sheet(w, h, d); slowly((function* () { yield* ringSteps(q, rings(b, "ab"), x, y, Math.max(w * .62, 620), .8); lay(q, NIGHT, x, y, w, h, 0); const [, g] = sheet(w, h, d, cv); g.drawImage(c, 0, 0, w, h); })(), () => mine !== turn); }; draw(); return watch(cv, draw); };

  ${/**
   * Many small seals on one canvas, each broken in two: one for every hash, in rows of cols, in the night inks (it stands
   * on a dark band in both themes). Drawn once, a few between two frames; hot(i) moves one seal's halves further apart and redraws
   * only the two cells that change. at(x, y) is the seal under a point of the canvas, or -1.
   */ ""}
  const broken = (cv, hashes, cols = 9) => {
    const list = hashes.map(bytes).filter(Boolean); let on = -1, turn = 0, g = null, side = 0, d = 1, cells = [];
    const cell = function* (i) { const [c, q] = sheet(side, side, d); yield* ringSteps(q, rings(list[i], "ab"), side / 2, side / 2, side * .4, .6); lay(q, DARK.badA, side / 2, side / 2, side, side, i); return c; };
    const put = (i) => {
      const x = i % cols * side, y = Math.floor(i / cols) * side, gap = side * (i === on ? .085 : .03); if (!cells[i]) cells[i] = drain(cell(i));
      g.save(); g.beginPath(); g.rect(x, y, side, side); g.clip(); g.clearRect(x, y, side, side); g.globalAlpha = i === on ? 1 : .85;
      for (const dir of [-1, 1]) { g.save(); g.translate(x + dir * gap, y + dir * gap * .7); g.beginPath(); g.rect(dir < 0 ? -side : side / 2, -side, dir < 0 ? side * 1.5 : side, side * 3); g.clip(); g.drawImage(cells[i], 0, 0, side, side); g.restore(); }
      g.restore();
    };
    const draw = () => {
      const mine = ++turn, w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return; side = w / cols; d = scale(w, h); cells = []; [, g] = sheet(w, h, d, cv);
      slowly((function* () { for (let i = 0; i < list.length; i++) { if (!cells[i]) cells[i] = yield* cell(i); put(i); yield; } })(), () => mine !== turn);
    };
    draw(); const unwatch = watch(cv, draw);
    return {
      hot: (i) => { if (i === on) return; const was = on; on = i; if (was >= 0) put(was); if (on >= 0) put(on); },
      at: (x, y) => { const i = Math.floor(y / side) * cols + Math.floor(x / side); return x >= 0 && y >= 0 && x < side * cols && i < list.length ? i : -1; },
      stop: () => { turn++; unwatch(); },
    };
  };

  ${/** Fills or refills every slot under root. The words beside a slot say what it shows. */ ""}
  const slots = (root = document) => {
    for (const el of root.querySelectorAll("[data-purser-seal]")) {
      const s = el.dataset, o = { sha: s.termsSha256, signatures: s.signatures || "passkey", state: s.state || "signed", asked: s.askedSha256, text: s.text };
      const at = mounted.get(el); if (at) at.set(o); else seal(el, o, true);
    }
  };
  const kit = { blank: BLANK, box: [NW, NH, NX, NY, NR], inks: () => { const I = inks(); return { ...I, dark: I === DARK }; }, sheet, strokeMicro, plates, slowly, platesSlowly: (f, k, I, off) => slowly(plateSteps(f, k, I), off), fontsReady, noteFamilies, still };
  return { bytes, families, rings, radius, micro, noteSvg, seal, note, detail, broken, slots, kit, at: (el) => mounted.get(el) || null };
})();
`;

/** The boxes the drawings live in, and the printed page. A page adds it once. */
export const SEAL_CSS = `
[data-purser-seal] { position: relative; aspect-ratio: 1; }
.purser-note { position: relative; aspect-ratio: 1200 / 530; border-radius: 10px; overflow: hidden; background: rgb(251,253,252); }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .purser-note { background: rgb(10,23,36); } }
:root[data-theme="dark"] .purser-note { background: rgb(10,23,36); }
.purser-print { display: none; }
@media print { body.purser-printing > :not(.purser-print) { display: none !important; } body.purser-printing > .purser-print { display: block; } body.purser-printing > .purser-print svg { width: 180mm; height: auto; } }
`;
