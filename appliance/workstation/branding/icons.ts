// Purser OS Workstation's icons, as SVG text (no rendering needed): the apps' icons (hicolor scalable), the top-bar
// mark (symbolic) and the companion's frames. One module, used by render.ts --assets and by the screenshots.
import { FEATHER, GRADIENT, markSvg, PALETTE, SHIELD } from "../../shell/src/brand.js";

/** Lucide-style glyphs (24 x 24, stroke 1.8), the same the apps' rail uses (ui/desk.js ICON). */
export const GLYPHS: Record<string, string[]> = {
  SecurityCenter: [SHIELD, "m9 12 2 2 4-4"],
  Approvals: ["M9 11l3 3L22 4", "M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"],
  Cloud: ["M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z"],
  Ask: ["M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z", "M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7", "M12 15.5h.01"],
  Agents: ["M12 3.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M5 16.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M19 16.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M12 7.5v4", "M12 11.5 6.2 16.8", "M12 11.5l5.8 5.3", "M7 18.5h10"],
  Releases: ["M6 3v12", "M18 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M18 12a9 9 0 0 1-9 9"],
  Knowledge: ["M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20", "M9 7h7", "M9 11h5"],
  Socials: ["M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z", "M2 9h4v12H2z", "M4 2.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"],
  Settings: ["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.82 1.17V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 8 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 3.6 14H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 8a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 3.6V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 2.82 1.17l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"],
  Welcome: ["M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 16.8l-6.2 4.5 2.4-7.4L2 9.4h7.6z"],
  Migrate: ["M4 4h7v7H4z", "M13 4h7v7h-7z", "M4 13h7v7H4z", "M15 17h6", "M18 14l3 3-3 3"],
  Audit: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M9 15l2 2 4-4"],
  Status: ["M3 12h4l3-8 4 16 3-8h4"],
};
const TINT: Record<string, string> = { SecurityCenter: PALETTE.ok, Approvals: PALETTE.warn, Cloud: PALETTE.info, Ask: "#a8c6ff", Agents: PALETTE.violet, Releases: PALETTE.warn, Knowledge: "#a8c6ff", Socials: PALETTE.info, Settings: PALETTE.muted, Welcome: PALETTE.ok, Migrate: PALETTE.info, Audit: PALETTE.ok };

/** An app icon: the Purser tile (deep navy, the mark's gradient on the rim), the app's glyph in white, a tint glow. */
export function appIcon(cls: string): string {
  const g = GLYPHS[cls]!, tint = TINT[cls] ?? PALETTE.info, id = `g${cls}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">` +
    `<defs><linearGradient id="${id}r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${GRADIENT[0]}"/><stop offset=".55" stop-color="${GRADIENT[1]}"/><stop offset="1" stop-color="${GRADIENT[2]}"/></linearGradient>` +
    `<linearGradient id="${id}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#16213b"/><stop offset="1" stop-color="#0a1020"/></linearGradient>` +
    `<radialGradient id="${id}t" cx=".5" cy=".42" r=".6"><stop offset="0" stop-color="${tint}" stop-opacity=".35"/><stop offset="1" stop-color="${tint}" stop-opacity="0"/></radialGradient></defs>` +
    `<rect x="8" y="8" width="112" height="112" rx="30" fill="url(#${id}b)"/><rect x="8" y="8" width="112" height="112" rx="30" fill="url(#${id}t)"/>` +
    `<rect x="9" y="9" width="110" height="110" rx="29" fill="none" stroke="url(#${id}r)" stroke-width="2" opacity=".8"/>` +
    `<g transform="translate(34 34) scale(2.5)" fill="none" stroke="#f3f6fc" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${g.map((d) => `<path d="${d}"/>`).join("")}</g></svg>`;
}

/** The top bar's mark (symbolic: one colour, GNOME tints it). */
export function symbolicMark(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><g fill="none" stroke="#bebebe" stroke-linecap="round" stroke-linejoin="round" transform="scale(.6667)"><path d="${SHIELD}" stroke-width="1.8"/><g transform="translate(6.25 6.6) scale(0.48)" stroke-width="3.4">${FEATHER.map((d) => `<path d="${d}"/>`).join("")}</g></g></svg>`;
}

export const MOODS = ["calm", "alert", "note", "nudge", "sleep"] as const;
const MOOD_COLOR: Record<(typeof MOODS)[number], string> = { calm: PALETTE.ok, alert: PALETTE.bad, note: PALETTE.warn, nudge: PALETTE.info, sleep: PALETTE.off };

/** The companion: the shield with a face and the feather as its tuft. Frame "b" differs a little: the breath, a blink,
 *  a bob, a wave of the feather. Two frames, swapped at the mood's period: a few redraws a minute. */
export function petSvg(mood: (typeof MOODS)[number], frame: "a" | "b", size = 32): string {
  const col = MOOD_COLOR[mood], b = frame === "b";
  const dy = mood === "note" && b ? -1.5 : 0, scale = mood === "calm" && b ? 1.04 : 1, alertRing = mood === "alert";
  const eyes = mood === "sleep" || (b && mood === "calm") ? `<path d="M17 23.5h4M27 23.5h4" stroke="#f3f6fc" stroke-width="1.8" stroke-linecap="round"/>` : `<circle cx="19" cy="23.5" r="2" fill="#f3f6fc"/><circle cx="29" cy="23.5" r="2" fill="#f3f6fc"/>`;
  const mouth = mood === "alert" ? "M19.5 31.5q4.5-3 9 0" : mood === "calm" || mood === "note" ? "M19.5 29.5q4.5 3.2 9 0" : mood === "sleep" ? "M21 30.5h6" : "M20 30.5h8";
  const feather = mood === "nudge" && b ? "rotate(-18 33 10)" : "rotate(0)";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="${size}" height="${size}">` +
    (alertRing ? `<circle cx="24" cy="25" r="${b ? 23 : 20}" fill="none" stroke="${col}" stroke-opacity="${b ? 0.25 : 0.6}" stroke-width="2"/>` : "") +
    `<g transform="translate(0 ${dy}) translate(24 25) scale(${scale}) translate(-24 -25)">` +
    `<path d="M38 26c0 8.4-5.9 12.6-12.9 15a1.7 1.7 0 0 1-1.1 0C17 38.6 10 34.4 10 26V13.8a1.7 1.7 0 0 1 1.7-1.7c3.4 0 7.6-2 10.5-4.6a2 2 0 0 1 2.6 0c2.9 2.6 7.1 4.6 10.5 4.6a1.7 1.7 0 0 1 1.7 1.7z" fill="#121a2e" stroke="${col}" stroke-width="2.2"/>` +
    eyes + `<path d="${mouth}" stroke="#f3f6fc" stroke-width="1.8" fill="none" stroke-linecap="round"/>` +
    `<g transform="${feather}"><path d="M31 10.5c3.8-1.2 6.6.4 7.6 3.2-2.9.1-4.8-.4-7.6-3.2z" fill="${col}"/></g>` +
    (mood === "sleep" && b ? `<text x="36" y="10" font-family="Inter" font-size="8" font-weight="700" fill="${col}">z</text>` : "") +
    (mood === "note" ? `<circle cx="37" cy="36" r="5.5" fill="${col}"/><path d="M35 36h4" stroke="#05070d" stroke-width="1.6" stroke-linecap="round"/>` : "") +
    `</g></svg>`;
}

export const logoSvg = (size = 128) => markSvg(size, "pl");
