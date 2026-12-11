// The Purser Security mark: Purser's feather (the CFO's signature) inside a shield, on the Purser tile, the shield in
// the blue-to-green gradient. The reference geometry (Lucide's shield, the header's feather) is the one
// docs/assets/brand/purser-security-mark.svg draws; this module draws it inline in the security visuals.
export const FEATHER = [
  "M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z",
  "M16 8 2 22",
  "M17.5 15H9M20.2 10.5h-6.7",
];
export const SHIELD =
  "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z";
export const GRADIENT = ["#a8c6ff", "#6ea0ff", "#34d399"] as const;
export const TILE = "#121a2e";

/** The gradient's <linearGradient>, to put in <defs> once. */
export const markGradient = (id: string) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${GRADIENT[0]}"/><stop offset=".55" stop-color="${GRADIENT[1]}"/><stop offset="1" stop-color="${GRADIENT[2]}"/></linearGradient>`;

/** The mark as a <g> at (x, y), `size` wide, using a gradient already in <defs>. */
export function markGroup(x: number, y: number, size: number, gradId: string, opts: { tile?: string; ink?: string; ring?: string } = {}): string {
  const s = size / 30;
  return `<g transform="translate(${x} ${y}) scale(${s.toFixed(4)})">` +
    `<rect width="30" height="30" rx="9" fill="${opts.tile ?? TILE}"/>` +
    (opts.ring ? `<rect x=".5" y=".5" width="29" height="29" rx="8.5" fill="none" stroke="${opts.ring}" stroke-width="1"/>` : "") +
    `<g transform="translate(3 3)" fill="none" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="${SHIELD}" stroke="url(#${gradId})" stroke-width="1.6"/>` +
    `<g transform="translate(6.25 6.6) scale(0.48)" stroke="${opts.ink ?? "#ffffff"}" stroke-width="3.1">${FEATHER.map((d) => `<path d="${d}"/>`).join("")}</g>` +
    `</g></g>`;
}

/** A standalone mark SVG (for HTML pages). */
export function markSvg(size: number, id = "psm"): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30" width="${size}" height="${size}" role="img" aria-label="Purser Security"><defs>${markGradient(id)}</defs>${markGroup(0, 0, 30, id)}</svg>`;
}
