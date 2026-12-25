// The picture on /about (24 Dec 2026): what Purser does, in one drawing. Many invoices come in as engraved lines; fixed
// code checks each one at the same edge; most go straight on, within the company's limit; one with another account number
// stops there; the large one goes through a person's signature, the seal. It is drawn here, from numbers, as SVG: no photo,
// no script, no file to fetch. The seal is the site's own (src/ui/seal.ts, the same formula, printed and not copied) for the
// demo's example invoice. It says what happens in words too, so the lines carry no meaning alone.
//
// One layout for a wide screen, one for a phone; both stand on the night ground, in light and dark, so one set of inks.
import { SEAL_RINGS_JS } from "../ui/seal.js";
import { SAMPLE_SHA256 } from "./homeDemo.js";
import { esc } from "./ui.js";

interface Ring { ink: string; lines: number }
interface Rings { bytes(hex: string): number[] | null; rings(h: number[], which: string): Ring[]; radius(g: Ring, i: number, t: number): number }
const TAU = Math.PI * 2;
/** The site's own formula, evaluated here at build time from a constant of this repository; never on a page. */
const SEAL = new Function("TAU", `${SEAL_RINGS_JS}\nreturn { bytes, rings, radius };`)(TAU) as Rings;

export interface AboutPictureWords { /** The whole picture, for who cannot see it. */ label: string; read: string; check: string; paid: string; held: string; sign: string; amount: string; example: string; caption: string }

/** The inks on the night ground: the seal's dark ones (src/ui/seal.ts DARK), three each, line by line. */
const INKS = ["#7d95ff", "#b184ff", "#ff6fb0"] as const;
const SEAL_R = 200, GRID = 4, CURVES = 96, EVERY = 2;

const nums = (vs: number[]) => vs.map((v, i) => (i && v >= 0 ? ` ${v}` : String(v))).join("");

/** Every second line of the passkey's rings, as smooth curves in quarter units, one path for each ink. */
export function sealPaths(sha: string = SAMPLE_SHA256): string[] {
  const h = SEAL.bytes(sha);
  if (!h) throw new Error("a seal is drawn from 64 hex digits");
  const out = INKS.map(() => ""), step = TAU / CURVES, q = (v: number) => Math.round(v * GRID);
  for (const g of SEAL.rings(h, "a")) for (let i = 0; i < g.lines; i += EVERY) {
    const at = (t: number): [number, number] => { const r = SEAL_R * SEAL.radius(g, i, t); return [r * Math.cos(t), r * Math.sin(t)]; };
    const third = (t: number): [number, number] => { const a = at(t - 1e-4), b = at(t + 1e-4); return [((b[0] - a[0]) / 2e-4) * (step / 3), ((b[1] - a[1]) / 2e-4) * (step / 3)]; };
    const p0 = at(0), u = third(0);
    let x0 = q(p0[0]), y0 = q(p0[1]), d = `M${nums([x0, y0])}c${nums([q(u[0]), q(u[1])])}`;
    for (let j = 1; j <= CURVES; j++) {
      const p = at(j * step), v = third(j * step), x = q(p[0]), y = q(p[1]), n = nums([q(p[0] - v[0]) - x0, q(p[1] - v[1]) - y0, x - x0, y - y0]);
      d += j === 1 ? (n[0] === "-" ? n : ` ${n}`) : j === 2 ? `s${n}` : n[0] === "-" ? n : ` ${n}`;
      x0 = x; y0 = y;
    }
    out[Math.floor((i / g.lines) * INKS.length)] += d;
  }
  return out;
}

/** A line of invoices from the outer edge to the check: loose waves that come to rest at their own place on the edge. */
function weave(o: { len: number; from: (k: number) => number; to: (k: number) => number; n: number; swing: number; across: boolean }): string {
  const S = 22;
  return Array.from({ length: o.n }, (_, k) => {
    const pts = Array.from({ length: S + 1 }, (_, j): [number, number] => {
      const u = j / S, e = u * u * (3 - 2 * u), phase = (k / o.n) * TAU;
      const v = o.from(k) + (o.to(k) - o.from(k)) * e + o.swing * (1 - e) * (Math.sin(u * 7.2 + phase) + 0.45 * Math.sin(u * 15.1 - 2 * phase));
      return o.across ? [v, u * o.len] : [u * o.len, v];
    });
    const r = (v: number) => Math.round(v * 10) / 10;
    // Catmull-Rom through the points, as cubic curves.
    let d = `M${r(pts[0]![0])} ${r(pts[0]![1])}`;
    for (let j = 0; j < S; j++) {
      const a = pts[Math.max(0, j - 1)]!, b = pts[j]!, c = pts[j + 1]!, e = pts[Math.min(S, j + 2)]!;
      d += `C${r(b[0] + (c[0] - a[0]) / 6)} ${r(b[1] + (c[1] - a[1]) / 6)} ${r(c[0] - (e[0] - b[0]) / 6)} ${r(c[1] - (e[1] - b[1]) / 6)} ${r(c[0])} ${r(c[1])}`;
    }
    return d;
  }).join("");
}

const text = (x: number, y: number, s: string, cls = "", end = false) => `<text x="${x}" y="${y}"${cls ? ` class="${cls}"` : ""}${end ? ' text-anchor="middle"' : ""}>${esc(s)}</text>`;
const seal = (x: number, y: number, r: number) => `<use href="#ab-seal" transform="translate(${x} ${y}) scale(${Math.round((r / SEAL_R / GRID) * 1e4) / 1e4})"/>`;
/** The mark of a refusal: a ring and a cross, always beside its word. */
const stop = (x: number, y: number) => `<circle class="ab-no" cx="${x}" cy="${y}" r="15"/><path class="ab-no" d="M${x - 5.5} ${y - 5.5}l11 11m0-11l-11 11"/>`;

/** What is being signed, inside the seal: the demo's example invoice, and that it is an example. */
const amount = (x: number, y: number, w: AboutPictureWords) => `${text(x, y + 2, w.amount, "am", true)}${text(x, y + 30, w.example, "ex", true)}`;

const N = 34, PAID = 24;

/** The lines' places on the edge: one above for the signature, one held, the rest close together. */
const edge = (sign: number, held: number, first: number, gap: number) => (k: number) => (k < 5 ? sign + (k - 2) * 2.2 : k < 10 ? held + (k - 7) * 2.2 : first + (k - 10) * gap);

function wide(w: AboutPictureWords): string {
  const W = 1320, H = 640, g = 470, sign = 262, held = 408, first = 466, gap = 4.4, cx = 1020, r = 200;
  const paid = Array.from({ length: PAID }, (_, k) => `M${g} ${Math.round((first + k * gap) * 10) / 10}H${W}`).join("");
  return `<svg class="w" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(w.label)}">
<path class="ab-in" d="${weave({ len: g, n: N, from: (k) => 90 + (k / (N - 1)) * 480, to: edge(sign, held, first, gap), swing: 24, across: false })}"/>
<path class="ab-ok" d="${paid}"/>
<path class="ab-big" d="M${g} ${sign}H${cx - r - 4}M${cx + r + 4} ${sign}H${W}"/>
${seal(cx, sign, r)}
<path class="ab-gate" d="M${g} 196V584M${g - 7} 196V584"/>${stop(g, held)}
${amount(cx, sign, w)}
${text(40, 52, w.read)}${text(g - 6, 176, w.check, "", true)}${text(g + 32, held + 8, w.held, "no")}${text(g + 32, sign - 18, w.sign)}${text(g + 32, 606, w.paid, "ok")}</svg>`;
}

function narrow(w: AboutPictureWords): string {
  const W = 390, H = 800, g = 268, sign = 262, held = 168, first = 20, gap = 3.6, cy = 476, r = 116;
  const to = (k: number) => (k < PAID ? first + k * gap : k < PAID + 5 ? held + (k - PAID - 2) * 2 : sign + (k - PAID - 7) * 2);
  const paid = Array.from({ length: PAID }, (_, k) => `M${Math.round((first + k * gap) * 10) / 10} ${g}V700`).join("");
  return `<svg class="n" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(w.label)}">
<g transform="translate(0 44)"><path class="ab-in" d="${weave({ len: g - 44, n: N, from: (k) => 8 + (k / (N - 1)) * 374, to, swing: 15, across: true })}"/></g>
<path class="ab-ok" d="${paid}"/>
<path class="ab-big" d="M${sign} ${g}V${cy - r - 5}M${sign} ${cy + r + 5}V700"/>
${seal(sign, cy, r)}
<path class="ab-gate" d="M16 ${g}H374M16 ${g - 6}H374"/>${stop(held, g)}
${amount(sign, cy - 4, w)}
${text(20, 26, w.read)}${w.check.split(" ").map((s, i) => text(276, g + 26 + i * 21, s)).join("")}${w.held.split(": ").map((s, i) => text(held + 6, g + 42 + i * 21, i ? s : `${s}:`, "no", true)).join("")}${w.sign.split(": ").map((s, i) => text(sign, 728 + i * 22, i ? s : `${s}:`, "", true)).join("")}${w.paid.split(": ").map((s, i) => text(20, 728 + i * 22, i ? s : `${s}:`, "ok")).join("")}</svg>`;
}

/** The picture with its caption, on the full width of the page. */
export function aboutPictureHtml(w: AboutPictureWords): string {
  const defs = `<svg class="ab-defs" width="0" height="0" aria-hidden="true"><defs><g id="ab-seal">${sealPaths().map((d, i) => `<path class="k${i}" d="${d}"/>`).join("")}</g></defs></svg>`;
  return `<figure class="ab-pic">${defs}${wide(w)}${narrow(w)}<figcaption><div class="wrap">${esc(w.caption)}</div></figcaption></figure>`;
}

export const ABOUT_PICTURE_CSS = `.ab-pic { margin: 0; background: var(--night); color: var(--on-night); overflow: hidden; }
.ab-pic > svg { display: block; width: 100%; max-width: 1560px; height: auto; margin: 0 auto; } .ab-pic > svg.n, .ab-pic > svg.ab-defs { display: none; } .ab-pic > svg.ab-defs { display: block; position: absolute; width: 0; height: 0; }
.ab-pic path, #ab-seal path { fill: none; } .ab-in { stroke: #8fa6b8; stroke-width: 1; opacity: .75; } .ab-ok { stroke: #2fd0c0; stroke-width: 1.5; } .ab-big { stroke: #ffffff; stroke-width: 5; } .ab-gate { stroke: #ffffff; stroke-width: 2; }
${INKS.map((c, i) => `#ab-seal .k${i} { stroke: ${c}; stroke-width: 4.6; }`).join(" ")}
.ab-no { fill: var(--night); stroke: #ff7a52; stroke-width: 2.5; stroke-linecap: round; }
.ab-pic text { font: 640 22px/1 var(--font); letter-spacing: -.01em; fill: currentColor; } .ab-pic text.ok { fill: #2fd0c0; } .ab-pic text.no { fill: #ff7a52; } .ab-pic svg.n text { font-size: 16px; } .ab-pic text.am { font-size: 36px; } .ab-pic text.ex { font-size: 20px; font-weight: 500; fill: var(--night-soft); } .ab-pic svg.n text.am { font-size: 22px; } .ab-pic svg.n text.ex { font-size: 15px; } .ab-pic svg.n .ab-ok { stroke-width: 1.1; } .ab-pic svg.n .ab-big { stroke-width: 4; } .ab-pic svg.n .ab-in { stroke-width: .8; }
.ab-pic figcaption { padding: 0 0 40px; color: var(--night-soft); font-size: 16px; line-height: 1.5; } .ab-pic figcaption .wrap { max-width: 1320px; }
@media (max-width: 960px) { .ab-pic > svg.w { display: none; } .ab-pic > svg.n { display: block; max-width: 520px; } .ab-pic figcaption { padding-bottom: 30px; } }
`;
