// /security's own hero background (4 December 2026, later; owner: the hero had "the same starry-space particle
// background as the main page"; it should "clearly fit the theme of security, post-quantum and passkeys"). In place of
// the site's wave (a canvas and a script), one inline SVG and no script:
//
// - a lattice of points, the picture of lattice cryptography (ML-KEM and ML-DSA rest on hard problems in a lattice): a
//   fine lattice with a skewed basis, every fourth point of it a brighter node joined by faint lines (the sublattice);
// - a hash chain hopping across the lattice's nodes to the shield, small blocks linked one to the next, a pulse running
//   along it now and then;
// - a glow around the shield, blue to green as the shield is, and one faint ring.
//
// It is drawn around the shield: a zero-size SVG at the centre of the mark (siteFigureHtml in ./securityHero.ts), its
// overflow visible, under everything else in the hero (the hero isolates its stacking, z-index -1), clipped by the hero.
// So it sits behind the shield on every width, in CSS pixels (no viewBox, so it never scales with the window). Decoration
// only: aria-hidden, no text, no claim. Colours are custom properties for light and dark (the site's selectors); under
// prefers-reduced-motion it stands still in its end state.

/** The lattice's basis in CSS pixels: b1 along, b2 across; skewed, as a lattice's basis is. */
export const BASIS = { b1: [44, -10], b2: [16, 38] } as const;
/** Every SUB-th point of the lattice is a node of the sublattice (brighter, joined by lines). */
const SUB = 4;
/**
 * The hash chain: lattice coordinates (i, j) of its blocks, each on a point of the lattice, rising along b1 to the right,
 * the last one (green, the head) by the shield. Drawn from 1280 px, where it runs in the open band between the hero's
 * links and its figures; narrower, the hero's text wraps where the chain would run.
 */
export const CHAIN: readonly (readonly [number, number])[] = [[-20, 6], [-16, 6], [-12, 6], [-8, 6]];

const at = ([i, j]: readonly [number, number]) => [i * BASIS.b1[0] + j * BASIS.b2[0], i * BASIS.b1[1] + j * BASIS.b2[1]] as const;
const n = (x: number) => +x.toFixed(2);
/** A pattern whose tile is one cell of the lattice scaled by k, centred so a lattice point sits at the origin. */
const cell = (k: number) => {
  const [a, b] = BASIS.b1.map((v) => v * k), [c, d] = BASIS.b2.map((v) => v * k);
  return `patternUnits="userSpaceOnUse" width="1" height="1" patternTransform="matrix(${a} ${b} ${c} ${d} ${n(-(a! + c!) / 2)} ${n(-(b! + d!) / 2)})"`;
};

/** The backdrop: one SVG, its origin at the centre of the shield. `id` prefixes its patterns, gradients and mask. */
export function backdropSvg(id = "sxb"): string {
  const pts = CHAIN.map(at);
  const line = pts.map(([x, y], k) => `${k ? "L" : "M"}${x} ${y}`).join(" ");
  const blocks = pts.map(([x, y], k) => `<rect class="sxb-blk${k === pts.length - 1 ? " sxb-head" : ""}" x="${x - 5}" y="${y - 5}" width="10" height="10" rx="2.5"/>`).join("");
  return `<svg class="sxb" width="1" height="1" overflow="visible" aria-hidden="true" focusable="false">
<defs>
<pattern id="${id}-p" ${cell(1)}><circle class="sxb-pt" cx=".5" cy=".5" r=".034"/></pattern>
<pattern id="${id}-q" ${cell(SUB)}><path class="sxb-ln" d="M0 .5H1M.5 0V1" stroke-width=".0055"/><circle class="sxb-nd" cx=".5" cy=".5" r=".0125"/></pattern>
<radialGradient id="${id}-f" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1150"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".1" stop-color="#fff" stop-opacity=".35"/><stop offset=".22" stop-color="#fff" stop-opacity="1"/><stop offset=".6" stop-color="#fff" stop-opacity=".45"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<mask id="${id}-m" maskUnits="userSpaceOnUse" x="-3000" y="-1600" width="6000" height="3200"><rect x="-3000" y="-1600" width="6000" height="3200" fill="url(#${id}-f)"/></mask>
<radialGradient id="${id}-g" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="300"><stop offset="0" stop-color="#6ea0ff" stop-opacity=".42"/><stop offset=".5" stop-color="#34d399" stop-opacity=".12"/><stop offset="1" stop-color="#34d399" stop-opacity="0"/></radialGradient>
<linearGradient id="${id}-c" gradientUnits="userSpaceOnUse" x1="${pts[0]![0] - 40}" y1="0" x2="0" y2="0"><stop offset="0" stop-color="#6ea0ff" stop-opacity="0"/><stop offset=".45" stop-color="#6ea0ff"/><stop offset="1" stop-color="#34d399"/></linearGradient>
</defs>
<g class="sxb-lat" mask="url(#${id}-m)"><rect x="-3000" y="-1600" width="6000" height="3200" fill="url(#${id}-p)"/><rect class="sxb-sub" x="-3000" y="-1600" width="6000" height="3200" fill="url(#${id}-q)"/></g>
<circle class="sxb-glow" r="300" fill="url(#${id}-g)"/>
<circle class="sxb-ring" r="176"/>
<g class="sxb-chain"><path class="sxb-link" d="${line}" stroke="url(#${id}-c)"/><path class="sxb-run" d="${line}" pathLength="100"/>${blocks}</g>
</svg>`;
}

const DARK = (rule: string) => `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) ${rule} }\n:root[data-theme="dark"] ${rule}`;

/** Its style: where it sits, its colours for each theme, its few motions. */
export const BACKDROP_CSS = `.sxm-sv { position: relative; display: block; flex: none; }
.sxm-sv > svg.sxb { position: absolute; left: 50%; top: 50%; z-index: -1; width: 1px; height: 1px; overflow: visible; pointer-events: none;
  --sxb-pt: rgba(36,105,219,.36); --sxb-nd: rgba(14,159,110,.55); --sxb-ln: rgba(36,105,219,.1); --sxb-glow: .75; --sxb-ring: rgba(36,105,219,.16); --sxb-blk: #ffffff; --sxb-chain: .55;
  animation: sxb-in 1.2s .3s ease-out both; }
${DARK(`.sxm-sv > svg.sxb { --sxb-pt: rgba(168,198,255,.42); --sxb-nd: rgba(52,211,153,.6); --sxb-ln: rgba(168,198,255,.075); --sxb-glow: 1; --sxb-ring: rgba(168,198,255,.13); --sxb-blk: #0d1526; --sxb-chain: .7; }`)}
.sxb-pt { fill: var(--sxb-pt); }
.sxb-nd { fill: var(--sxb-nd); }
.sxb-ln { fill: none; stroke: var(--sxb-ln); }
.sxb-glow { opacity: var(--sxb-glow); animation: sxb-breathe 7s 2.6s ease-in-out infinite; }
.sxb-ring { fill: none; stroke: var(--sxb-ring); stroke-width: 1; stroke-dasharray: 1 5; }
.sxb-chain { opacity: var(--sxb-chain); }
.sxb-link { fill: none; stroke-width: 1.2; }
.sxb-run { fill: none; stroke: #34d399; stroke-width: 1.6; stroke-linecap: round; stroke-dasharray: 6 94; stroke-dashoffset: 6; opacity: 0; animation: sxb-run 8s 3s cubic-bezier(.5,0,.3,1) infinite; }
.sxb-blk { fill: var(--sxb-blk); stroke: #6ea0ff; stroke-width: 1.2; }
.sxb-blk.sxb-head { stroke: #34d399; }
@keyframes sxb-in { from { opacity: 0; } }
@keyframes sxb-breathe { 0%, 100% { opacity: var(--sxb-glow); } 50% { opacity: calc(var(--sxb-glow) * .7); } }
@keyframes sxb-run { 0% { stroke-dashoffset: 6; opacity: 0; } 4% { opacity: 1; } 40% { opacity: 1; } 44%, 100% { stroke-dashoffset: -94; opacity: 0; } }
@media (max-width: 1279px) { .sxb-chain { display: none; } }
/* Narrower, the mark sits under the heading, so the lattice runs behind the text: quieter there. */
@media (max-width: 999px) { .sxb-lat { opacity: .55; } }
@media (prefers-reduced-motion: reduce) { .sxm-sv > svg.sxb, .sxb-glow, .sxb-run { animation: none; } }`;
