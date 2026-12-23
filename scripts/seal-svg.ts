// Purser's seal as SVG, for the README's pictures: the same drawing as the site's (src/ui/seal.ts, one module, called here
// and not copied), written as lines in thirty sectors so that a picture in an <img>, which runs no script, can engrave it
// sector by sector with CSS opacity alone. In relief (22 Dec 2026, the owner: "3d or depth"): a sector's lines stand once
// in <defs> and are drawn three times, as a die presses them: the shadow side, the ink, the light side.
import { SEAL_JS } from "../src/ui/seal.js";

type Family = "a" | "b";
interface Ring { ink: Family; r: number; lines: number }
interface Inks { a: string[]; b: string[]; badA: string[]; badB: string[]; ink: string; bad: string; soft: string; blank: string; blankA: number }
interface Drawing {
  LIGHT: Inks; DARK: Inks; repeats(text: string, R: number, px: number): number; mix(cols: string[], u: number): string;
  bytes(hex: string): number[] | null; families(s: string): string; rings(h: number[], which: string): Ring[]; radius(g: Ring, i: number, t: number): number;
  micro(o: { payee: string; amount: string; invoice: string; due?: string }): string; kit: { blank: [number, number] };
}
const OUT = "return { bytes, families,";
if (!SEAL_JS.includes(OUT)) throw new Error("src/ui/seal.ts no longer returns what scripts/seal-svg.ts reads: update OUT");
// The page's own script, evaluated here: its pure parts, and the inks it keeps to itself.
export const SEAL = new Function(`${SEAL_JS.replace(OUT, "return { LIGHT, DARK, mix, repeats, bytes, families,")}\nreturn PurserSeal;`)() as Drawing;

const TAU = Math.PI * 2;
export type Theme = "dark" | "light";
export const SECTORS = 30;
/** Positions are whole numbers of a quarter pixel: finer than a line is wide, and short to write. */
export const GRID = 4;
export const inks = (theme: Theme): Inks => (theme === "dark" ? SEAL.DARK : SEAL.LIGHT);

/** How far a drawn line may stand from the site's, in pixels: a slow wave needs few curves, a quick one many. */
const OFF = 0.15;
type Pt = [number, number];
const at = (g: Ring, i: number, r: number, t: number): Pt => { const rr = r * SEAL.radius(g, i, t); return [rr * Math.cos(t), rr * Math.sin(t)]; };
/** A third of the way a line runs in one step h from t: where the curve's handles stand. */
const third = (g: Ring, i: number, r: number, t: number, h: number): Pt => { const e = 1e-4, a = at(g, i, r, t - e), b = at(g, i, r, t + e); return [((b[0] - a[0]) / (2 * e)) * (h / 3), ((b[1] - a[1]) / (2 * e)) * (h / 3)]; };
/** The fewest curves a full turn that keep a ring's lines within OFF of the site's. */
function curvesFor(g: Ring, r: number): number {
  const off = (n: number) => {
    const h = TAU / n;
    let worst = 0;
    for (const i of [0, g.lines >> 1]) for (let j = 0; j < n; j++) {
      const t = j * h, a = at(g, i, r, t), b = at(g, i, r, t + h), u = third(g, i, r, t, h), v = third(g, i, r, t + h, h);
      const curve = (s: number): Pt => { const m = 1 - s; return [0, 1].map((x) => m ** 3 * a[x]! + 3 * m * m * s * (a[x]! + u[x]!) + 3 * m * s * s * (b[x]! - v[x]!) + s ** 3 * b[x]!) as Pt; };
      for (const s of [0.25, 0.5, 0.75]) { const c = curve(s); worst = Math.max(worst, Math.abs(Math.hypot(...c) - r * SEAL.radius(g, i, Math.atan2(c[1], c[0])))); }
    }
    return worst;
  };
  return [30, 60, 90, 120, 150, 180, 210, 240, 300].find((n) => off(n) <= OFF) ?? 360;
}

/** Sector k (clockwise from the top) of a hash's seal of radius r: each family's lines (or one in every few, for a small one) as one path of smooth curves. */
export function sectorPaths(sha: string, r: number, k: number, signatures = "passkey,pq", every = 1): { ink: Family; d: string }[] {
  const h = SEAL.bytes(sha);
  if (!h) throw new Error("a seal is drawn from 64 hex digits");
  const q = (v: number) => Math.round(v * GRID), out: Record<Family, string> = { a: "", b: "" };
  const list = (vs: number[]) => vs.map((v, i) => (i && v >= 0 ? ` ${v}` : String(v))).join("");
  for (const g of SEAL.rings(h, SEAL.families(signatures))) {
    const n = curvesFor(g, r), per = n / SECTORS, step = TAU / n;
    for (let i = 0; i < g.lines; i += every) {
      const t0 = (k / SECTORS) * TAU - TAU / 4, p0 = at(g, i, r, t0), u = third(g, i, r, t0, step);
      let px = q(p0[0]), py = q(p0[1]), d = `M${list([px, py])}c${list([q(u[0]), q(u[1])])}`;
      for (let j = 1; j <= per; j++) {
        const p = at(g, i, r, t0 + j * step), v = third(g, i, r, t0 + j * step, step), x = q(p[0]), y = q(p[1]), nums = list([q(p[0] - v[0]) - px, q(p[1] - v[1]) - py, x - px, y - py]);
        d += j === 1 ? (nums[0] === "-" ? nums : ` ${nums}`) : j === 2 ? `s${nums}` : nums[0] === "-" ? nums : ` ${nums}`;
        px = x; py = y;
      }
      out[g.ink] += d;
    }
  }
  return (["b", "a"] as const).filter((f) => out[f]).map((ink) => ({ ink, d: out[ink] }));
}
/** A family's ink at sector k: the site's conic ink, one step a sector. */
export const sectorInk = (theme: Theme, ink: Family, k: number, refused = false): string => {
  const I = inks(theme);
  return SEAL.mix(refused ? (ink === "a" ? I.badA : I.badB) : I[ink], (k + 0.5) / SECTORS - 0.25);
};

/** What stands there before anyone signed: plain rings, one for every four lines of the seal that would come (fewer in a small one). */
export function blankRings(cx: number, cy: number, r: number, theme: Theme, signatures = "passkey,pq", every = 4): string {
  const h = SEAL.bytes("0".repeat(64))!, n = SEAL.rings(h, SEAL.families(signatures)).reduce((s, g) => s + g.lines, 0) / every, [from, to] = SEAL.kit.blank, I = inks(theme);
  return `<g fill="none" stroke="${I.blank}" stroke-width=".9" opacity="${I.blankA}">${Array.from({ length: n }, (_, k) => `<circle cx="${cx}" cy="${cy}" r="${(r * (from + ((to - from) * k) / (n - 1))).toFixed(1)}"/>`).join("")}</g>`;
}

/** A small still seal, for a card: one line in three, its colours turning as the big one's do. */
export function smallSeal(o: { sha: string; cx: number; cy: number; r: number; theme: Theme; signatures?: string; refused?: boolean; from?: number; to?: number; every?: number; stroke?: number }): string {
  const { sha, cx, cy, r, theme, signatures = "passkey,pq", refused = false, from = 0, to = SECTORS, every = 3, stroke = 0.9 } = o;
  let body = "";
  for (let k = from; k < to; k++) for (const f of sectorPaths(sha, r, k, signatures, every)) body += `<path stroke="${sectorInk(theme, f.ink, k, refused)}" d="${f.d}"/>`;
  return `<g transform="translate(${cx} ${cy})scale(${1 / GRID})" fill="none" stroke-width="${stroke * GRID}">${body}</g>`;
}
