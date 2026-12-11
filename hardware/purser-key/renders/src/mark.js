// The Purser Security mark: Purser's feather (the signature) inside a shield, on the Purser tile.
export const FEATHER = [
  "M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z",
  "M16 8 2 22",
  "M17.5 15H9M20.2 10.5h-6.7",
];
export const SHIELD =
  "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z";

// tile: background; ink: shield and feather colour; accent: optional gradient id for the shield
export function markSvg({ size = 30, tile = "#0b1220", ink = "#ffffff", shield = ink, id = "m" } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30" width="${size}" height="${size}" role="img" aria-label="Purser Security">
<defs><linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a8c6ff"/><stop offset=".55" stop-color="#6ea0ff"/><stop offset="1" stop-color="#34d399"/></linearGradient></defs>
<rect width="30" height="30" rx="9" fill="${tile}"/>
<g transform="translate(3 3)" fill="none" stroke-linecap="round" stroke-linejoin="round">
  <path d="${SHIELD}" stroke="${shield === "gradient" ? `url(#${id}g)` : shield}" stroke-width="1.6"/>
  <g transform="translate(6.25 6.6) scale(0.48)" stroke="${ink}" stroke-width="3.1">${FEATHER.map((d) => `<path d="${d}"/>`).join("")}</g>
</g></svg>`;
}
