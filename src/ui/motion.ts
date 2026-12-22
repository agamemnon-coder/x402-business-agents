// The site's motion (21 Dec 2026, the owner's new design): only what explains a change, 150 to 200 ms, and none at all
// under prefers-reduced-motion. A row or an answer that has just changed fades in; nothing counts up, shakes, glows or
// slides on scroll.

/** The one motion: `mo-in` on what has just changed. */
export const MOTION_CSS = `
@media (prefers-reduced-motion: no-preference) { .mo-in { animation: mo-in .16s cubic-bezier(.2, .7, .2, 1) both; } }
@keyframes mo-in { from { opacity: 0; } to { opacity: 1; } }`;

/** The tick beside something signed with a passkey (lucide's circle-check, stroke only). */
export function faceIdTick(size = 20, label = "Signed with Face ID"): string {
  return `<svg role="img" aria-label="${label.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>`;
}
