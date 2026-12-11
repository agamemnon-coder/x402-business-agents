// The Purser Security look for Purser OS: the mark (Purser's feather, the CFO's signature, inside a shield, on the
// Purser tile, the shield in the blue-to-green gradient) and the palette of docs/assets/security/*.svg (branch
// security-visuals: the trust architecture's background, cards, ink and status colours). The geometry is the one
// docs/assets/brand/purser-security-mark.svg draws (Lucide's shield, the header's feather). One module, used by the
// shell's UI (/mark.svg), the Plymouth assets and the screenshots (appliance/branding/render.ts).
export const FEATHER = [
  "M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z",
  "M16 8 2 22",
  "M17.5 15H9M20.2 10.5h-6.7",
] as const;
export const SHIELD =
  "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z";
export const GRADIENT = ["#a8c6ff", "#6ea0ff", "#34d399"] as const;

/** The palette (dark only: Purser OS has one theme). Status colours as in docs/assets/security/README.md. */
export const PALETTE = {
  bgTop: "#05070d", bgBottom: "#0a1020", tile: "#121a2e", card: "#0f1729", cardLow: "#0b1222",
  ink: "#f3f6fc", muted: "#a3aec4", faint: "#8b95aa", line: "rgba(157,184,255,.14)",
  ok: "#34d399", info: "#6ea8ff", warn: "#f5b544", bad: "#f87171", off: "#94a3b8", violet: "#8b93ff",
} as const;

/** The mark as a standalone SVG, `size` pixels wide. */
export function markSvg(size: number, id = "psm"): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30" width="${size}" height="${size}" role="img" aria-label="Purser Security">` +
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${GRADIENT[0]}"/><stop offset=".55" stop-color="${GRADIENT[1]}"/><stop offset="1" stop-color="${GRADIENT[2]}"/></linearGradient></defs>` +
    `<rect width="30" height="30" rx="9" fill="${PALETTE.tile}"/>` +
    `<g transform="translate(3 3)" fill="none" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="${SHIELD}" stroke="url(#${id})" stroke-width="1.6"/>` +
    `<g transform="translate(6.25 6.6) scale(0.48)" stroke="#ffffff" stroke-width="3.1">${FEATHER.map((d) => `<path d="${d}"/>`).join("")}</g>` +
    `</g></svg>`;
}
