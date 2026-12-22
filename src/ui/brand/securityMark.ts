// Purser Security's mark: the feather inside the shield, on its tile. Its own small module, with no import, so the
// Purser Cloud Worker can draw it (the admin passkey page) without pulling the site's pages into its bundle
// (test/cloud-engine-bundle.test.ts holds the Worker's eager imports).

/** The feather: Lucide's feather (ISC, src/ui/lucide-LICENSE.txt), the same paths as the site header's MARK. */
export const FEATHER = [
  "M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z",
  "M16 8 2 22",
  "M17.5 15H9M20.2 10.5h-6.7",
] as const;
/** The shield: Lucide's shield (ISC), drawn around the feather. */
export const SHIELD = "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z";

/**
 * The geometry, in the tile's 30-unit box. `purser` is Purser's own mark (docs/assets/brand/purser-mark.svg: the feather
 * 16 of 30 units wide, centred); `security` is the security mark's (the shield in a translate(3 3) group, the feather
 * scaled into it). The animation moves the feather from the one to the other.
 */
export const GEOMETRY = {
  box: 30, rx: 9,
  purser: { at: [7, 7], scale: 0.6666667, stroke: 2 },
  /** The feather's `at` is inside the shield's translate(3 3) group, as the reference draws it (in the tile: 9.25, 9.6). */
  security: { shieldAt: [3, 3], shieldStroke: 1.6, at: [6.25, 6.6], scale: 0.48, stroke: 3.1 },
} as const;
/** The shield's stroke (22 Dec 2026: the design's teal, one colour; kept as stops so the drawing code stays as it was). */
export const GRADIENT = [["0", "#3fd0bf"], [".55", "#3fd0bf"], ["1", "#3fd0bf"]] as const;
/** The tile: Purser's dark tile on a light page; a navy one a step lighter on a dark page, so it stands off the background. */
export const TILE = { light: "#0b1c2c", dark: "#132536" } as const;
const S = GEOMETRY.security;
const tr = (at: readonly number[], scale: number) => `translate(${at[0]} ${at[1]}) scale(${scale})`;
const featherGroup = (attrs: string) => `<g ${attrs}>${FEATHER.map((d) => `<path d="${d}"/>`).join("")}</g>`;
/** The security mark as a still file: the tile, the gradient shield, the white feather. `line` outlines the tile (for a dark page). */
export function securityMarkSvg(theme: "light" | "dark", size = 30): string {
  const id = `psm${theme === "dark" ? "d" : "l"}`;
  const line = theme === "dark" ? `<rect x=".25" y=".25" width="29.5" height="29.5" rx="8.75" fill="none" stroke="#3fd0bf" stroke-opacity=".22" stroke-width=".5"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30" width="${size}" height="${size}" role="img" aria-label="Purser Security: Purser's feather inside a shield">` +
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">${GRADIENT.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("")}</linearGradient></defs>` +
    `<rect width="30" height="30" rx="9" fill="${TILE[theme]}"/>${line}` +
    `<g transform="${tr(S.shieldAt, 1)}" fill="none" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="${SHIELD}" stroke="url(#${id})" stroke-width="${S.shieldStroke}"/>` +
    featherGroup(`transform="${tr(S.at, S.scale)}" stroke="#ffffff" stroke-width="${S.stroke}"`) +
    `</g></svg>\n`;
}
