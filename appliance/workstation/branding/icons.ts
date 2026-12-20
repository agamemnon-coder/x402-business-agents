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

/** The system apps GNOME and Fedora bring, drawn as Purser tiles (the "Purser" icon theme, which inherits Adwaita for
 *  everything else): the app grid and the dock show one family of icons, no stock ones. Keyed by the icon name the
 *  app's .desktop file asks for; the same glyph style (Lucide, 24 x 24) as the apps' rail. */
export const SYSTEM_ICONS: Record<string, { glyph: string[]; tint: string }> = {
  "org.gnome.Settings": { glyph: GLYPHS.Settings!, tint: PALETTE.info },
  "org.gnome.Nautilus": { glyph: ["M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2z"], tint: PALETTE.info },
  "org.gnome.Ptyxis": { glyph: ["m4 17 6-6-6-6", "M12 19h8"], tint: PALETTE.ok },
  "org.gnome.Calculator": { glyph: ["M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z", "M8 6h8", "M16 14v4", "M16 10h.01", "M12 10h.01", "M8 10h.01", "M12 14h.01", "M8 14h.01", "M12 18h.01", "M8 18h.01"], tint: PALETTE.violet },
  "org.gnome.Calendar": { glyph: ["M8 2v4", "M16 2v4", "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", "M3 10h18", "M8 14h.01", "M12 14h.01", "M16 14h.01", "M8 18h.01", "M12 18h.01"], tint: PALETTE.bad },
  "org.gnome.clocks": { glyph: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M12 6v6l4 2"], tint: PALETTE.warn },
  "org.gnome.Snapshot": { glyph: ["M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z", "M12 10a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"], tint: PALETTE.violet },
  "org.gnome.TextEditor": { glyph: ["M12 20h9", "M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"], tint: "#a8c6ff" },
  "org.gnome.Loupe": { glyph: ["M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", "M9 7.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z", "m21 15-5-5L5 21"], tint: PALETTE.ok },
  "org.gnome.Papers": { glyph: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M8 13h8", "M8 17h5"], tint: PALETTE.bad },
  "org.gnome.SystemMonitor": { glyph: ["M3 3v18h18", "m7 14 4-4 3 3 5-6"], tint: PALETTE.ok },
  "org.gnome.DiskUtility": { glyph: ["M22 12H2", "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z", "M6 16h.01", "M10 16h.01"], tint: PALETTE.muted },
  "org.gnome.Software": { glyph: ["M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z", "M3 6h18", "M16 10a4 4 0 0 1-8 0"], tint: PALETTE.info },
  "org.gnome.Logs": { glyph: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M8 12h2", "M8 16h6"], tint: PALETTE.muted },
  "org.gnome.baobab": { glyph: ["M21.21 15.89A10 10 0 1 1 8 2.83", "M22 12A10 10 0 0 0 12 2v10z"], tint: PALETTE.warn },
  "org.mozilla.firefox": { glyph: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M2 12h20", "M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"], tint: PALETTE.warn },
  "chromium-browser": { glyph: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "m16.24 7.76-2.12 6.36-6.36 2.12 2.12-6.36z"], tint: PALETTE.info },
};
/** Other names the same apps answer to (an older or a Flatpak .desktop file). */
export const SYSTEM_ALIASES: Record<string, string> = {
  firefox: "org.mozilla.firefox", "org.gnome.Evince": "org.gnome.Papers", "org.gnome.Console": "org.gnome.Ptyxis",
  "org.gnome.Terminal": "org.gnome.Ptyxis", "gnome-control-center": "org.gnome.Settings", "system-file-manager": "org.gnome.Nautilus",
  "org.gnome.Ptyxis.Devel": "org.gnome.Ptyxis", chromium: "chromium-browser",
};

/** A Purser tile: deep navy, the mark's gradient on the rim, a tint glow, the glyph in white. */
export function tileIcon(g: readonly string[], tint: string, id: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">` +
    `<defs><linearGradient id="${id}r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${GRADIENT[0]}"/><stop offset=".55" stop-color="${GRADIENT[1]}"/><stop offset="1" stop-color="${GRADIENT[2]}"/></linearGradient>` +
    `<linearGradient id="${id}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#16213b"/><stop offset="1" stop-color="#0a1020"/></linearGradient>` +
    `<radialGradient id="${id}t" cx=".5" cy=".42" r=".6"><stop offset="0" stop-color="${tint}" stop-opacity=".35"/><stop offset="1" stop-color="${tint}" stop-opacity="0"/></radialGradient></defs>` +
    `<rect x="8" y="8" width="112" height="112" rx="30" fill="url(#${id}b)"/><rect x="8" y="8" width="112" height="112" rx="30" fill="url(#${id}t)"/>` +
    `<rect x="9" y="9" width="110" height="110" rx="29" fill="none" stroke="url(#${id}r)" stroke-width="2" opacity=".8"/>` +
    `<g transform="translate(34 34) scale(2.5)" fill="none" stroke="#f3f6fc" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${g.map((d) => `<path d="${d}"/>`).join("")}</g></svg>`;
}

/** A Purser app's icon (os.purser.<cls>). */
export function appIcon(cls: string): string {
  return tileIcon(GLYPHS[cls]!, TINT[cls] ?? PALETTE.info, `g${cls}`);
}

/** The four families of Purser OS's tiles (ui/desk.js FAMILY, the same colours): each the tile's two colours, its
 *  hairline, and its glyph's two colours. */
export const FAMILY = {
  red: { bg: ["#22102a", "#070614"], edge: "#ff6b70", glyph: ["#ffd3d5", "#ff6b70"] },
  navy: { bg: ["#14315f", "#050c1c"], edge: "#7cc4ff", glyph: ["#f3f8ff", "#7cc4ff"] },
  black: { bg: ["#151b2c", "#03050b"], edge: "#c6e2ff", glyph: ["#ffffff", "#c6e2ff"] },
  white: { bg: ["#0b2a33", "#040d14"], edge: "#2dd4bf", glyph: ["#d9fff8", "#2dd4bf"] },
} as const;
const SYSTEM_FAMILY: Record<string, keyof typeof FAMILY> = {
  "org.gnome.Settings": "white", "org.gnome.SystemMonitor": "white", "org.gnome.DiskUtility": "white", "org.gnome.Software": "white",
  "org.gnome.Logs": "white", "org.gnome.baobab": "white", "org.gnome.Ptyxis": "navy", "org.mozilla.firefox": "navy", "chromium-browser": "navy",
};

/** A tile in the shape and light of the apps' own icons (the squircle, a gloss from the top left, a hairline that fades
 *  down, the glyph in a two-colour gradient), so a system app sits in the grid as one of the family. The glyph's
 *  gradient is in the glyph's own 24 x 24 space (userSpaceOnUse): per path, a straight line has a bounding box of zero
 *  height or width and an objectBoundingBox gradient would paint nothing (a calendar's rings, a terminal's cursor). */
export function familyTile(g: readonly string[], fam: keyof typeof FAMILY, id: string): string {
  const f = FAMILY[fam], sq = "M64 8C101 8 120 27 120 64S101 120 64 120S8 101 8 64S27 8 64 8Z";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128"><defs>` +
    `<linearGradient id="${id}b" x1="0" y1="0" x2=".4" y2="1"><stop offset="0" stop-color="${f.bg[0]}"/><stop offset="1" stop-color="${f.bg[1]}"/></linearGradient>` +
    `<radialGradient id="${id}r" cx=".3" cy="0" r=".9"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>` +
    `<linearGradient id="${id}e" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${f.edge}" stop-opacity=".55"/><stop offset=".45" stop-color="${f.edge}" stop-opacity=".06"/><stop offset="1" stop-color="${f.edge}" stop-opacity=".18"/></linearGradient>` +
    `<linearGradient id="${id}g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="24" y2="24"><stop offset="0" stop-color="${f.glyph[0]}"/><stop offset="1" stop-color="${f.glyph[1]}"/></linearGradient></defs>` +
    `<path d="${sq}" fill="url(#${id}b)"/><path d="${sq}" fill="url(#${id}r)"/><path d="${sq}" fill="none" stroke="url(#${id}e)" stroke-width="2"/>` +
    `<g transform="translate(34 34) scale(2.5)" fill="none" stroke="url(#${id}g)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${g.map((d) => `<path d="${d}"/>`).join("")}</g></svg>`;
}

/** A system app's icon in the Purser theme. */
export function systemIcon(name: string): string {
  return familyTile(SYSTEM_ICONS[name]!.glyph, SYSTEM_FAMILY[name] ?? "black", `p${name.replace(/[^A-Za-z0-9]/g, "")}`);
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
