// The card art's builder (27 Nov, Max chose "Obsidian"; 24 Dec, "make the card theme like the one we have now": the same
// build in the colours of the site and the portal). It draws, once, every shape the agents' cards share, as one SVG
// <defs>: the night ground with the seal's own thin guilloche in it, each agent's relief (Sourcing's leaves, Treasury's
// sea, Support's night sky, a guilloche rosette for any other agent), the diagonal band of light, the silver medallion
// with the homepage's pen engraved in it, the chip, the wordmark, the frame and the sheen. Each card then is a few <use>
// of these plus its own words (cloud/src/agentCardArt.ts). Procedural, with fixed seeds: the same output every run, no
// randomness at run time. Not imported by the Worker: `npm run cloud:card-art` (cloud/scripts/cardArt.ts) writes its
// output to cloud/src/agentCardArt.gen.ts, and test/cloud-card-art.test.ts holds that file to this code.
import { FAMILY } from "../../src/ui/family.js";
import { ICONS } from "../../src/ui/icons.js";

const NIGHT = FAMILY.dark;
const W = 428, H = 270;
const f1 = (n: number) => String(+n.toFixed(1));
const rnd = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const poly = (pts: [number, number][], close = false) => pts.map(([x, y], i) => `${i ? "L" : "M"}${f1(x)} ${f1(y)}`).join("") + (close ? "Z" : "");

/** The metal: cool silver with a breath of the family's teal in its turn; the chip's, the words', VISA's. */
function metals(): string {
  const lin = (id: string, stops: [number, string][], x2 = 1, y2 = 0.35) =>
    `<linearGradient id="pc-${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("")}</linearGradient>`;
  return lin("ch", [[0, "#7f95a3"], [0.2, "#d3e0e6"], [0.38, "#ffffff"], [0.54, "#9fc4c6"], [0.74, "#e6eff3"], [1, "#8499a6"]])
    + lin("pw", [[0, "#93a5b1"], [0.3, "#dbe5ea"], [0.5, "#f6fafb"], [0.7, "#b6c5ce"], [1, "#9fb0bb"]])
    + lin("cg", [[0, "#8ea2ae"], [0.35, "#cddae1"], [0.55, "#f2f8fa"], [0.8, "#aebfc9"], [1, "#8297a4"]], 1, 0.9)
    + lin("vs", [[0, "#ffffff"], [0.55, "#d3dfe5"], [1, "#97a9b5"]], 0, 1);
}

/** A ring of guilloche as the seal has them (src/ui/seal.ts): one line that swings round a circle, and the others the
 *  same line a step further round, so that they cross as lace. Its numbers are chosen, not a payment's hash: a card is no
 *  signature and shows nobody's seal. */
function ring(id: string, g: { r: number; amp: number; n: number; lines: number }): string {
  const steps = g.n * 8, pts: [number, number][] = Array.from({ length: steps }, (_, k) => {
    const t = (k / steps) * 2 * Math.PI, z = g.r + 1.18 * g.amp * Math.sin(g.n * t);
    return [z * Math.cos(t), z * Math.sin(t)];
  });
  // Through the points as curves, each to the middle of the next two: smooth at any size.
  const mid = (i: number) => { const a = pts[i % steps]!, b = pts[(i + 1) % steps]!; return `${f1((a[0] + b[0]) / 2)} ${f1((a[1] + b[1]) / 2)}`; };
  const d = `M${mid(steps - 1)}` + pts.map(([x, y], i) => `Q${f1(x)} ${f1(y)} ${mid(i)}`).join("") + "Z";
  return `<defs><path id="pc-${id}" d="${d}"/></defs>` + Array.from({ length: g.lines }, (_, i) => `<use href="#pc-${id}" transform="rotate(${(i * 360 / g.lines / g.n).toFixed(2)})"/>`).join("");
}

/** The ground (night blue, a soft light from the upper left) with the guilloche round the medallion, the band of light, the fade toward the upper left with a
 *  calm pool round VISA, the sheen. */
function grounds(): string {
  return `<radialGradient id="pc-gr" cx=".3" cy=".1" r="1.1"><stop offset="0" stop-color="#14283a"/><stop offset=".5" stop-color="${NIGHT.sheet}"/><stop offset="1" stop-color="#040b13"/></radialGradient>`
    + `<linearGradient id="pc-bd" x1="0" y1="0" x2="1" y2="1"><stop offset=".38" stop-color="#000"/><stop offset=".52" stop-color="#fff"/><stop offset=".66" stop-color="#000"/></linearGradient>`
    + `<linearGradient id="pc-fd" x1=".05" y1=".05" x2=".85" y2=".9"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".45" stop-color="#fff" stop-opacity=".15"/><stop offset=".75" stop-color="#fff" stop-opacity=".85"/><stop offset="1" stop-color="#fff"/></linearGradient>`
    + `<radialGradient id="pc-cz" cx=".5" cy=".5" r=".5"><stop offset=".35" stop-color="#000"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`
    + `<mask id="pc-band" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#pc-bd)"/></mask>`
    + `<mask id="pc-fade" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#pc-fd)"/><ellipse cx="${W - 64}" cy="${H - 40}" rx="76" ry="40" fill="url(#pc-cz)"/></mask>`
    + `<linearGradient id="pc-swg" x1="0" y1="0" x2="1" y2=".62"><stop offset=".32" stop-color="#fff" stop-opacity="0"/><stop offset=".46" stop-color="#dff6f4" stop-opacity=".075"/><stop offset=".56" stop-color="#fff" stop-opacity="0"/></linearGradient>`
    + `<radialGradient id="pc-gf" cx=".72" cy=".12" r=".95"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#fff" stop-opacity=".45"/><stop offset="1" stop-color="#fff" stop-opacity=".08"/></radialGradient><mask id="pc-gm" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#pc-gf)"/></mask>`
    + `<g id="pc-ground"><rect width="${W}" height="${H}" fill="url(#pc-gr)"/><g mask="url(#pc-gm)"><g transform="translate(214 128)" fill="none" stroke="#b5d3de" stroke-width=".38" stroke-opacity=".3"><g id="pc-r1">${ring("g1", { r: 146, amp: 27, n: 14, lines: 13 })}</g><use href="#pc-r1" transform="rotate(5) scale(1.58)" stroke-width=".25"/></g></g></g><g id="pc-sheen"><rect width="${W}" height="${H}" fill="url(#pc-swg)"/></g>`
    + `<g id="pc-frame"><rect x="8.5" y="8.5" width="${W - 17}" height="${H - 17}" rx="10" fill="none" stroke="url(#pc-ch)" stroke-width=".5" stroke-opacity=".28"/></g>`;
}

// ---- The reliefs: drawn in greys, so the card stays black on black; each card shows its relief twice, faintly and
// again where the band of light crosses it. ----

/** Sourcing: leaves of three shapes, a midrib and veins, growing in from the right and the bottom; the back ones softer. */
function leaves(): string {
  const r = rnd(5);
  let s = `<linearGradient id="pc-lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8fa3ae"/><stop offset=".45" stop-color="#43586a"/><stop offset="1" stop-color="#12222f"/></linearGradient>`;
  s += [11, 18, 7].map((w, i) => `<g id="pc-l${i}"><path d="M0 0C14 -${w} 44 -${w + 2} 64 0C44 ${w - 1} 14 ${w} 0 0Z" fill="url(#pc-lg)"/>`
    + `<path d="M0 0Q32 -2 64 0M14 -1L20 -${f1(w * .55)}M26 -1.4L33 -${f1(w * .6)}M38 -1.4L45 -${f1(w * .55)}M14 0L20 ${f1(w * .5)}M26 .2L33 ${f1(w * .55)}M38 .2L45 ${f1(w * .5)}" fill="none" stroke="#cfdde4" stroke-opacity=".45" stroke-width=".4"/></g>`).join("");
  const leaf = (back: boolean) => {
    const fromRight = r() < 0.55;
    const x = fromRight ? W + 8 - r() * 64 : W * (0.3 + r() * 0.42), y = fromRight ? H * (0.08 + r() * 0.62) : H + 6 - r() * 34;
    const ang = fromRight ? 190 + r() * 60 : 215 + r() * 75, sc = 0.55 + r() * 0.75, k = (r() * 3) | 0, sy = sc * (0.8 + r() * 0.4);
    return `<use href="#pc-l${k}" transform="translate(${f1(x)} ${f1(y)}) rotate(${f1(ang)}) scale(${f1(sc)} ${f1(sy)})"${back ? ` opacity="${f1(0.4 + r() * 0.3)}"` : ""}/>`;
  };
  return s + `<g id="pc-rel-leaves">${Array.from({ length: 24 }, () => leaf(true)).join("")}${Array.from({ length: 14 }, () => leaf(false)).join("")}</g>`;
}

/** Treasury: a sea of trochoid swells from the bottom right, each crest cut in a fine line with engraved lines beneath. */
function sea(): string {
  const r = rnd(3);
  let s = `<linearGradient id="pc-sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6b8596"/><stop offset=".35" stop-color="#2c4153"/><stop offset="1" stop-color="#0a1621"/></linearGradient><g id="pc-rel-sea">`;
  for (let b = 0; b < 7; b++) {
    const base = H * 0.44 + b * 21, amp = 6 + r() * 3.5, lam = W / (2.3 + r() * 1.3), ph = r() * Math.PI * 2;
    const pts: [number, number][] = [];
    for (let u = -Math.PI * 2; u <= (W / lam + 1) * Math.PI * 2; u += 0.3) {
      const x = (lam / (2 * Math.PI)) * (u - 0.62 * Math.sin(u + ph)) - lam * 0.3 * b / 7, y = base + amp * Math.cos(u + ph);
      if (x > -14 && x < W + 14) pts.push([x, y]);
    }
    const crest = poly(pts);
    s += `<path d="${crest}L${W + 14} ${H + 10}L-14 ${H + 10}Z" fill="url(#pc-sg)" opacity="${f1(0.55 + b * 0.06)}"/>`
      + `<defs><path id="pc-c${b}" d="${crest}"/></defs><g fill="none" stroke="#cfe0e7"><use href="#pc-c${b}" stroke-width=".8" stroke-opacity=".7"/>`
      + [2.4, 4.8, 7.4, 10.2, 13.2].map((o, i) => `<use href="#pc-c${b}" y="${o}" stroke-width=".4" stroke-opacity="${f1(0.4 - i * 0.07)}"/>`).join("") + `</g>`;
  }
  return s + `</g>`;
}

/** Support: a night sky: a soft glow, stars in three sizes (round dots of one path each), a few with a halo, a
 *  constellation in hairlines and an engraved crescent. */
function night(): string {
  const r = rnd(11);
  const dots = (n: number, x0: number, w: number) => Array.from({ length: n }, () => `M${f1(x0 + r() * w)} ${f1(r() * H)}h0`).join("");
  const C: [number, number][] = [[300, 70], [334, 92], [362, 84], [384, 112], [356, 140], [322, 128], [392, 160], [340, 190]];
  const glint = `<path id="pc-gl" d="M0 -4.5L.45 -.45L4.5 0L.45 .45L0 4.5L-.45 .45L-4.5 0L-.45 -.45Z" fill="#f2fafc"/>`;
  return `<radialGradient id="pc-ng" cx=".82" cy=".62" r=".7"><stop offset="0" stop-color="#4f7088" stop-opacity=".7"/><stop offset=".5" stop-color="#1d3246" stop-opacity=".5"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`
    + `<pattern id="pc-mh" width="1.4" height="1.4" patternUnits="userSpaceOnUse" patternTransform="rotate(-30)"><path d="M0 .7H1.4" stroke="#dbe8ee" stroke-width=".45"/></pattern>`
    + `<mask id="pc-cm"><circle cx="372" cy="48" r="17" fill="#fff"/><circle cx="380" cy="42" r="15" fill="#000"/></mask>`
    + `<g id="pc-rel-night"><rect width="${W}" height="${H}" fill="url(#pc-ng)"/>`
    + `<path d="${dots(130, 0, W)}" stroke="#e2eef3" stroke-width=".6" stroke-linecap="round" stroke-opacity=".7"/>`
    + `<path d="${dots(28, W * 0.45, W * 0.55)}" stroke="#f2fafc" stroke-width="1.3" stroke-linecap="round"/>`
    + `<path d="${poly(C.slice(0, 6))}L${C[1]}M${C[4]}L${C[6]}L${C[7]}" fill="none" stroke="#cfdfe7" stroke-width=".4" stroke-opacity=".6"/>`
    + `<defs>${glint}</defs>` + C.map(([x, y], i) => `<use href="#pc-gl" transform="translate(${x} ${y}) scale(${f1(0.6 + (i % 3) * 0.25)})"/>`).join("")
    + `<g mask="url(#pc-cm)"><circle cx="372" cy="48" r="17" fill="url(#pc-mh)"/><circle cx="372" cy="48" r="17" fill="none" stroke="#dbe8ee" stroke-width=".6"/></g></g>`;
}

/** Any other agent: the ground's guilloche again as a rosette of its own, off the lower right corner. */
function lines(): string {
  return `<g id="pc-rel-lines" transform="translate(372 214)" fill="none" stroke="#cfe0e7" stroke-width=".55"><use href="#pc-r1" transform="scale(.82)"/><use href="#pc-r1" transform="rotate(9) scale(.4)" stroke-width=".9"/></g>`;
}

// ---- The medallion and its pen ----

const ss = (a: number, b: number, v: number) => { const x = Math.min(1, Math.max(0, (v - a) / (b - a))); return x * x * (3 - 2 * x); };
/** Half the pen's width at z millimetres from its point: the nib, the section, the ring and the barrel of the homepage's
 *  pen (src/ui/plate.ts, FORM: nibW and prof), so that it is the same pen. */
const nibW = (z: number) => { const s = Math.min(1, z / 18.6); return z < .4 ? .4 * Math.sqrt(Math.max(0, 1 - ((.4 - z) / .4) ** 2)) : Math.max(.26 + 4.1 * Math.sin(Math.PI / 2 * s ** 1.28) - .8 * ss(18.9, 25.5, z), .4 * (1 - ss(.4, 1.7, z))); };
const barrel = (z: number) => (z > 46.7 && z < 50.4 ? 5.8 : z >= 50.4 ? 5.66 + .3 * ss(50.6, 80, z) - 2.15 * Math.max(0, (z - 88) / 60) ** 1.75 : 4.12 + .42 * Math.exp(-(((z - 28.7) / 1.25) ** 2)) + 1.22 * ss(33, 47.4, z));
/** The pen as an engraver cuts it: fine lines across the metal, bowed as the round body is, thinner where the light falls;
 *  the nib with its border line, slit, breather hole and Purser's quill. mm: one millimetre in the card's units. */
export function pen(o: { x: number; y: number; mm: number; rot: number; quill: readonly string[] }): string {
  const k = o.mm, P = (x: number, z: number): [number, number] => [x * k, -z * k], n2 = (v: number) => String(+v.toFixed(2));
  const range = (a: number, b: number, st: number) => Array.from({ length: Math.round((b - a) / st) + 1 }, (_, i) => a + i * st);
  const shape = (w: (z: number) => number, zs: number[]) => poly([...zs.map((z) => P(-w(z), z)), ...zs.slice().reverse().map((z) => P(w(z), z))], true);
  const hatch = (w: (z: number) => number, a: number, b: number, st: number, from: number, to: number) => range(a, b, st).map((z) => { const h = w(z); return `M${n2(h * from * k)} ${n2(-z * k)}Q${n2(h * (from + to) / 2 * k)} ${n2((-z + 1.1) * k)} ${n2(h * to * k)} ${n2(-z * k)}`; }).join("");
  const nib = shape(nibW, range(0, 27, .75)), body = shape(barrel, [27, 28, 28.7, 30, 34, 38, 42, 46.6, 46.8, 50.3, 50.5, 60, 70, 82]);
  const inner = range(4, 26, 1).map((z): [number, number] => P(Math.max(0, nibW(z) - 1), z)), left = inner.map(([x, y]): [number, number] => [-x, y]);
  return `<g transform="translate(${f1(o.x)} ${f1(o.y)}) rotate(${o.rot})" fill="none" stroke-linecap="round" stroke-linejoin="round">`
    + `<path d="${body}" fill="#0a1723"/><path d="${hatch(barrel, 28, 46, 1.3, -.92, .55)}${hatch(barrel, 51.5, 78, 1.3, -.92, .55)}" stroke="url(#pc-pe)" stroke-width=".62"/>`
    + `<path d="${hatch(barrel, 28.6, 46, 2.6, .66, .92)}${hatch(barrel, 52, 78, 2.6, .66, .92)}" stroke="#7f95a3" stroke-width=".35"/><path d="${body}" stroke="#dfe9ee" stroke-width=".55"/>`
    + `<path d="${shape(barrel, [46.8, 50.3])}" fill="#eef5f8"/><path d="M${n2(-5.6 * k)} ${n2(-48.6 * k)}H${n2(5.6 * k)}" stroke="${NIGHT.teal}" stroke-width=".7"/>`
    + `<path d="${nib}" fill="url(#pc-pe)" stroke="#ffffff" stroke-width=".4"/><path d="${poly(left)}${poly(inner)}" stroke="#33495a" stroke-width=".4"/>`
    + `<path d="M0 ${n2(-1.2 * k)}V${n2(-16 * k)}" stroke="#0a1723" stroke-width=".55"/><circle cx="0" cy="${n2(-16.8 * k)}" r="${n2(.95 * k)}" fill="#0a1723"/>`
    + `<g transform="translate(0 ${n2(-22 * k)}) scale(${n2(.235 * k)}) rotate(45) translate(-11.7 -12.3)" stroke="#1d3448" stroke-width="2.1">${o.quill.map((d) => `<path d="${d}"/>`).join("")}</g></g>`;
}

/** The medallion (an oval at the card's centre): a dark halo, the oval, a faint tint (the agent's accent, from the page's
 *  style: .pc-tint), a fine vignette of ovals, a pearled double rim in silver; the pen on its own (pc-quill), so a
 *  company's own mark can take its place. */
const MX = 214, MY = 128, RX = 46, RY = 56;
const FEATHER = (ICONS.feather ?? []).map(([, a]) => a.d).filter((d): d is string => typeof d === "string");
function medallion(): string {
  const vign = Array.from({ length: 30 }, (_, i) => `<ellipse cx="${MX}" cy="${MY}" rx="${f1(RX - 5 - i * 1.35)}" ry="${f1(RY - 5 - i * 1.65)}"/>`).join("");
  return `<linearGradient id="pc-pe" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8ea2ae"/><stop offset=".3" stop-color="#ffffff"/><stop offset=".55" stop-color="#c5d6de"/><stop offset="1" stop-color="#6b8391"/></linearGradient><radialGradient id="pc-ha" cx=".5" cy=".5" r=".5"><stop offset=".72" stop-color="#000" stop-opacity=".7"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`
    + `<radialGradient id="pc-vg" cx=".5" cy=".45" r=".6"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".75"/></radialGradient>`
    + `<clipPath id="pc-mo"><ellipse cx="${MX}" cy="${MY}" rx="${RX - 5}" ry="${RY - 5}"/></clipPath>`
    + `<g id="pc-medal"><ellipse cx="${MX}" cy="${MY}" rx="${RX + 22}" ry="${RY + 22}" fill="url(#pc-ha)"/><ellipse cx="${MX}" cy="${MY}" rx="${RX}" ry="${RY}" fill="${NIGHT.ground}"/>`
    + `<ellipse class="pc-tint" cx="${MX}" cy="${MY}" rx="${RX}" ry="${RY}"/>`
    + `<g clip-path="url(#pc-mo)"><g fill="none" stroke="#8fb0bd" stroke-width=".2" stroke-opacity=".3">${vign}</g><ellipse cx="${MX}" cy="${MY}" rx="${RX}" ry="${RY}" fill="url(#pc-vg)"/></g>`
    + `<g fill="none" stroke="url(#pc-ch)"><ellipse cx="${MX}" cy="${MY}" rx="${RX}" ry="${RY}" stroke-width="1.2"/><ellipse cx="${MX}" cy="${MY}" rx="${RX - 5}" ry="${RY - 5}" stroke-width=".5"/>`
    + `<ellipse cx="${MX}" cy="${MY}" rx="${RX - 2.5}" ry="${RY - 2.5}" stroke-width="1.2" stroke-dasharray=".01 2.35" stroke-linecap="round"/></g></g>`
    + `<g id="pc-quill"><g clip-path="url(#pc-mo)">${pen({ x: MX - 22, y: MY + 33, mm: 1.5, rot: 33, quill: FEATHER })}</g></g>`;
}

/** The chip: small, flat silver, a subtle gradient, thin contact lines; the wordmark; VISA as text. */
function chipAndWords(): string {
  const w = 36, h = 27, cx = w / 2, cy = h / 2, c = "rgba(16,36,52,.55)";
  return `<g id="pc-chip"><rect width="${w}" height="${h}" rx="5" fill="url(#pc-cg)"/><rect x=".3" y=".3" width="${w - .6}" height="${h - .6}" rx="4.8" fill="none" stroke="rgba(255,255,255,.6)" stroke-width=".4"/>`
    + `<g fill="none" stroke="${c}" stroke-width=".45"><rect x="${cx - 6}" y="${cy - 5}" width="12" height="10" rx="2.2"/>`
    + `<path d="M0 ${f1(h * .34)}H${cx - 6}M0 ${f1(h * .66)}H${cx - 6}M${cx + 6} ${f1(h * .34)}H${w}M${cx + 6} ${f1(h * .66)}H${w}M${cx} 0V${cy - 5}M${cx} ${cy + 5}V${h}"/>`
    + `<path d="M${cx - 6} ${cy}C${cx - 10} ${cy} ${cx - 11} ${f1(h * .34)} ${cx - 13} ${f1(h * .34)}M${cx + 6} ${cy}C${cx + 10} ${cy} ${cx + 11} ${f1(h * .66)} ${cx + 13} ${f1(h * .66)}" stroke-opacity=".7"/></g></g>`
    + `<g id="pc-word"><text x="${W / 2}" y="34" text-anchor="middle" font-family="Mona Sans,Inter,Helvetica Neue,Arial,sans-serif" font-weight="600" font-size="10.5" letter-spacing="5.8" fill="url(#pc-ch)">PURSER</text></g>`;
}

/** Frost for a frozen card: ice ferns growing in from the edges over a pale haze that leaves the middle clear, so the
 *  metal and the pen stay readable under it. One fern (a stem, side needles at sixty degrees, their own
 *  small needles), drawn once and set round the edge with a fixed seed. */
function frost(): string {
  const r = rnd(23), rad = Math.PI / 180;
  let d = "";
  const needle = (x: number, y: number, a: number, len: number, depth: number) => {
    const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
    d += `M${f1(x)} ${f1(y)}L${f1(ex)} ${f1(ey)}`;
    if (!depth) return;
    const n = depth === 2 ? 11 : 4;
    for (let i = 1; i <= n; i++) {
      const t = i / (n + 1), px = x + (ex - x) * t, py = y + (ey - y) * t, l = len * (depth === 2 ? 0.36 : 0.34) * (1 - t * 0.75);
      for (const side of [-1, 1]) needle(px, py, a + side * (52 + r() * 14) * rad, l * (0.45 + r() * 0.85), depth - 1);
    }
  };
  needle(0, 0, 0, 60, 2);
  const at: string[] = [];
  const put = (x: number, y: number, a: number) => at.push(`<use href="#pc-fern" transform="translate(${f1(x)} ${f1(y)}) rotate(${f1(a + (r() - 0.5) * 84)}) scale(${(0.3 + r() * r() * 1.05).toFixed(2)})" opacity="${f1(0.3 + r() * 0.5)}"/>`);
  for (let i = 0; i < 19; i++) put(((i + r()) * W) / 19, -3, 90);
  for (let i = 0; i < 19; i++) put(((i + r()) * W) / 19, H + 3, -90);
  for (let i = 0; i < 11; i++) put(-3, ((i + r()) * H) / 11, 0);
  for (let i = 0; i < 11; i++) put(W + 3, ((i + r()) * H) / 11, 180);
  return `<radialGradient id="pc-hz" cx=".5" cy=".48" r=".72"><stop offset=".3" stop-color="#cfe2ee" stop-opacity=".1"/><stop offset=".62" stop-color="#cfe2ee" stop-opacity=".26"/><stop offset="1" stop-color="#eaf4fa" stop-opacity=".74"/></radialGradient>`
    + `<path id="pc-fern" d="${d}" fill="none" stroke="#f4faff" stroke-width=".42" stroke-linecap="round"/>`
    // Wiped clear, as with a thumb, over the last four and the network: what a frozen card says stays readable.
    + `<mask id="pc-fm" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fff"/><ellipse cx="92" cy="219" rx="104" ry="36" fill="url(#pc-cz)"/><ellipse cx="${W - 58}" cy="${H - 41}" rx="54" ry="32" fill="url(#pc-cz)"/></mask>`
    + `<g id="pc-frost" mask="url(#pc-fm)"><rect width="${W}" height="${H}" fill="url(#pc-hz)"/>${at.join("")}</g>`;
}

/** The back: the same night metal, the dark strip, the silver frame. The words are the page's own. */
function back(): string {
  return `<g id="pc-back"><rect width="${W}" height="${H}" fill="url(#pc-gr)"/><use href="#pc-rel-lines" opacity=".1"/><rect y="24" width="${W}" height="36" fill="#02070c"/><path d="M0 24H${W}M0 60H${W}" stroke="#fff" stroke-opacity=".07" stroke-width=".6"/><use href="#pc-frame"/></g>`;
}

/** Every shape the cards share, as one hidden SVG of <defs>: put on a page once, used by every card on it. */
export function cardArtDefs(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" id="pc-defs" class="pc-defs" width="0" height="0" aria-hidden="true" focusable="false"><defs>`
    + metals() + grounds() + leaves() + sea() + night() + lines() + medallion() + chipAndWords() + frost() + back() + `</defs></svg>`;
}

/** The generated module's text (cloud/src/agentCardArt.gen.ts). */
export function cardArtGenSource(): string {
  return `// Generated by npm run cloud:card-art (cloud/scripts/cardArt.ts) from cloud/src/cardArtBuild.ts. Do not edit.
// The card art's shared shapes (one hidden SVG of <defs>, fixed seeds): the ground, each agent's relief, the
// band of light, the medallion and its engraved pen, the chip, the wordmark, the frame, the sheen, the frost and the back. A card is a few
// <use> of these and its own words (cloud/src/agentCardArt.ts).
export const CARD_ART_DEFS = ${JSON.stringify(cardArtDefs())};
`;
}
