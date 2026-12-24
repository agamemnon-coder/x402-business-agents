// The thread (24 Dec 2026, the owner's taste: "a white card with a thin border and one coloured engraved wave"): one wave
// of fine lines, blue to violet to pink to teal, that runs through Home. It stands on the big bill, crosses the page under
// the first screen, passes over the approval's note, breaks on the red team's wall, one line for each attack, and ends in the
// pen. Plain SVG paths, the same on every build: no script, no picture to fetch. It drifts a little with the reader's own
// scrolling, where the browser can tie the two, and stands still for less motion.
export const THREAD_INKS = { light: ["#1f3fd6", "#7429cf", "#cc1f73", "#007f78"], dark: ["#7d95ff", "#b184ff", "#ff6fb0", "#2fd0c0"] } as const;
const TAU = Math.PI * 2, ease = (a: number, b: number, v: number): number => { const k = Math.min(1, Math.max(0, (v - a) / (b - a))); return k * k * (3 - 2 * k); };
/** Points joined by smooth curves: a quadratic through the middle of each pair, so a few points make a clean line. */
const smooth = (p: readonly (readonly [number, number])[]): string => {
  const n = (v: number) => String(Number(v.toFixed(1)));
  return `M${n(p[0]![0])} ${n(p[0]![1])}${p.slice(1, -1).map((a, i) => { const b = p[i + 2]!, end = i === p.length - 3; return `Q${n(a[0])} ${n(a[1])} ${n(end ? b[0] : (a[0] + b[0]) / 2)} ${n(end ? b[1] : (a[1] + b[1]) / 2)}`; }).join("")}`;
};
const line = (steps: number, at: (u: number) => readonly [number, number]): string => smooth(Array.from({ length: steps + 1 }, (_, j) => at(j / steps)));

/** The wave, 1600 by 160 round its middle: how high thread i of n stands at u. As text too: src/ui/paper.ts draws the same one on the big bill. */
export const THREAD_JS = "(u, i, n) => { const f = i / n * 2 * Math.PI; return 62 * (.3 + .7 * Math.sin(u * 5.2 + .6) ** 2) * Math.sin(u * 15.2 + f * .55) * Math.cos(f * .5 + u * 2.6); }";
export const threadY = (u: number, i: number, n: number): number => { const f = i / n * TAU; return 62 * (.3 + .7 * Math.sin(u * 5.2 + .6) ** 2) * Math.sin(u * 15.2 + f * .55) * Math.cos(f * .5 + u * 2.6); };
const WAVE_N = 20;
const waveD = Array.from({ length: WAVE_N }, (_, i) => line(44, (u) => [u * 1600, threadY(u, i, WAVE_N)])).join("");
const stops = THREAD_INKS.light.map((_, i) => `<stop offset="${(i / 3).toFixed(3)}" class="th${i}"/>`).join("");
/** Once in a page, before the first thread. */
export const threadDefs = (): string => `<svg class="th-defs" aria-hidden="true" width="0" height="0"><defs><linearGradient id="th-ink" gradientUnits="userSpaceOnUse" x1="0" x2="1600" y1="0" y2="0">${stops}</linearGradient><linearGradient id="th-paper" href="#th-ink">${THREAD_INKS.light.map((c, i) => `<stop offset="${(i / 3).toFixed(3)}" stop-color="${c}"/>`).join("")}</linearGradient><path id="th-wave" d="${waveD}"/></defs></svg>`;
/** The thread across the page (or, as `bill`, across a sheet). */
export const threadHtml = (cls = ""): string => `<svg class="th${cls ? ` ${cls}` : ""}" viewBox="0 -80 1600 160" preserveAspectRatio="none" aria-hidden="true"><use href="#th-wave"/></svg>`;

/** The red team's wall, 900 by 420: a line for each attack comes in from the right as one wave, spreads, and stops at the wall. */
export const wallSlot = (i: number, n: number): number => 14 + 392 * (i + .5) / n;
export function wallHtml(n: number, hot: number): string {
  const d = (i: number) => line(20, (u) => { const x = 900 - u * 872, f = i / n * TAU, k = ease(.12, .94, u), loose = 210 + 74 * Math.sin(u * 7.4 + f * .5 + .4) * Math.cos(f * .5 + u * 2.2); return [x, loose + (wallSlot(i, n) - loose) * k]; });
  return `<svg viewBox="0 0 900 420" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="th-wall" gradientUnits="userSpaceOnUse" x1="900" x2="28" y1="0" y2="0">${stops}</linearGradient></defs><g>${Array.from({ length: n }, (_, i) => `<path d="${d(i)}"${i === hot ? ' class="hot"' : ""}/>`).join("")}</g><path class="th-stop" d="M22 4V416"/></svg>`;
}

/** The end: every thread runs into one line, and the line into the pen's nib, 1200 of 1600 along. */
const END_X = 1200;
const endD = Array.from({ length: WAVE_N }, (_, i) => line(34, (u) => { const x = u * END_X; return [x, threadY(x / 1600, i, WAVE_N) * (1 - ease(.42, .96, u))]; })).join("");
export const penEndHtml = (): string => `<div class="th-end" aria-hidden="true"><svg viewBox="0 -80 1600 160" preserveAspectRatio="none"><path d="${endD}"/></svg><i></i></div>`;

const inDark = (rules: string): string => `:root[data-theme="dark"] { ${rules} } @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${rules} } }`;
export const THREAD_CSS = `
${THREAD_INKS.light.map((_, i) => `.th${i} { stop-color: var(--th${i}); }`).join(" ")} :root { ${THREAD_INKS.light.map((c, i) => `--th${i}: ${c};`).join(" ")} } ${inDark(THREAD_INKS.dark.map((c, i) => `--th${i}: ${c};`).join(" "))}
.th-defs { position: absolute; } .th { display: block; width: 100%; height: 150px; overflow: visible; fill: none; stroke: url(#th-ink); stroke-width: 1; } .th use, .th-end path, .th-wall path { vector-effect: non-scaling-stroke; } #th-wave { vector-effect: non-scaling-stroke; }
/* On a sheet, which is pale paper by day and by night. */
.th-bill { stroke: url(#th-paper); stroke-width: .55; }
/* From one edge of the window to the other, a little past both, so that it can drift. */
.th-across { position: relative; left: 50%; width: 112vw; margin-left: -56vw; pointer-events: none; }
.th-end { position: relative; height: 230px; } .th-end svg { display: block; position: absolute; left: 0; top: 40px; width: 100%; height: 190px; fill: none; stroke: url(#th-ink); stroke-width: 1; overflow: visible; }
@supports (animation-timeline: view()) { @media (prefers-reduced-motion: no-preference) { .th-across { animation: th-drift linear both; animation-timeline: view(); } @keyframes th-drift { from { transform: translateX(4.5vw); } to { transform: translateX(-4.5vw); } } } }
`;
