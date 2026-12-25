// Purser OS Workstation's icons, as SVG text (no rendering needed): the apps' icons (hicolor scalable), the "Purser"
// icon theme (every system app, the category tiles, the shell's own icons), the top-bar mark (symbolic) and the
// companion's frames. One module, used by render.ts --assets and by the screenshots.
import { FEATHER, markSvg, PALETTE, SHIELD } from "../../shell/src/brand.js";
import { FAMILY as INK, OLDER } from "../../../src/ui/family.js";

/** Purser's own apps, one table (X-591-044): the class of os.purser.<class>.desktop, its family and its glyph (24 x 24,
 *  stroke). ui/desk.js draws the same glyphs on its pages (ICON, FAMILY_OF); test/purser-os-icons.test.ts holds the two
 *  together, and every file in the image to what this makes. */
export const PURSER_APPS: Readonly<Record<string, { family: "red" | "navy" | "black" | "white"; glyph: readonly string[] }>> = {
  AI: { family: "navy", glyph: ["M12 3v3", "M12 18v3", "M3 12h3", "M18 12h3", "M7 7h10v10H7z", "M10 10h4v4h-4z"] },
  Agents: { family: "navy", glyph: ["M12 3.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M5 16.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M19 16.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M12 7.5v4", "M12 11.5 6.2 16.8", "M12 11.5l5.8 5.3"] },
  Approvals: { family: "navy", glyph: ["M9 11l3 3L22 4", "M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"] },
  Ask: { family: "navy", glyph: ["M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z", "M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7", "M12 15.5h.01"] },
  Audit: { family: "red", glyph: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M9 15l2 2 4-4"] },
  Brain: { family: "navy", glyph: ["M12 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0", "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18", "M12 3v7", "M12 14v7", "M3 12h7", "M14 12h7"] },
  Browser: { family: "navy", glyph: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M2 12h20", "M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"] },
  Cloud: { family: "navy", glyph: ["M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z"] },
  CloudBrowser: { family: "navy", glyph: ["M8 19a6.5 6.5 0 1 1 5.6-9.8h1.9a4.4 4.4 0 0 1 4 2.6", "M12 16h8v5h-8z", "M13.8 16v-1.4a2.2 2.2 0 0 1 4.4 0V16"] },
  Cockpit: { family: "navy", glyph: ["M4 13a8 8 0 1 1 16 0", "M12 13l4-4", "M11 13a1 1 0 1 0 2 0a1 1 0 1 0-2 0", "M4 19h16"] },
  Devices: { family: "red", glyph: ["M7 3h10v8H7z", "M9 11v4", "M15 11v4", "M6 15h12v3a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3z"] },
  Docs: { family: "black", glyph: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M8 13h8", "M8 17h8", "M8 9h2"] },
  Files: { family: "black", glyph: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", "M12 11v5", "M10 13h4"] },
  Forge: { family: "black", glyph: ["M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"] },
  HQ: { family: "navy", glyph: ["M12 3 3 8l9 5 9-5z", "M3 8v8l9 5 9-5V8", "M12 13v8", "M8.5 10.5a1.5 1.5 0 1 0 0-.01", "M15.5 10.5a1.5 1.5 0 1 0 0-.01"] },
  Journal: { family: "white", glyph: ["M5 4h14v16H5z", "M8 8h8", "M8 12h8", "M8 16h5"] },
  Knowledge: { family: "navy", glyph: ["M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"] },
  Meet: { family: "black", glyph: ["M3 7h12v10H3z", "M15 10l6-3v10l-6-3"] },
  Migrate: { family: "white", glyph: ["M4 4h7v7H4z", "M13 4h7v7h-7z", "M4 13h7v7H4z", "M15 17h6", "M18 14l3 3-3 3"] },
  Net: { family: "red", glyph: ["M12 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0", "M5 5l5 5", "M19 5l-5 5", "M5 19l5-5", "M19 19l-5-5", "M4 4h2v2h-2z", "M18 4h2v2h-2z", "M4 18h2v2h-2z", "M18 18h2v2h-2z"] },
  Observability: { family: "white", glyph: ["M3 5h18", "M3 12h18", "M3 19h18", "M6 3.5v3", "M10 10.5v3", "M15 17.5v3", "M6 5h7", "M10 12h9", "M15 19h4"] },
  Office: { family: "black", glyph: ["M4 8h16v11H4z", "M9 8V5h6v3", "M4 13h16", "M11 13v2h2v-2"] },
  Passwords: { family: "red", glyph: ["M5 11h14v10H5z", "M8 11V7a4 4 0 0 1 8 0v4", "M12 15v2"] },
  PayDemo: { family: "navy", glyph: ["M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z", "M2 10h20", "M6 15h4", "m14 15 2 2 3-3"] },
  Pilot: { family: "navy", glyph: ["M4 21V4", "M4 4h13l-2 4 2 4H4", "M9 16l2 2 4-4"] },
  Print: { family: "black", glyph: ["M6 9V3h12v6", "M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2", "M6 14h12v7H6z"] },
  Pulse: { family: "white", glyph: ["M4 19h16", "M4 15l4-5 4 3 4-7 4 4"] },
  Releases: { family: "white", glyph: ["M6 3v12", "M18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M18 9a9 9 0 0 1-9 9"] },
  Scan: { family: "red", glyph: ["M3 7V5a2 2 0 0 1 2-2h2", "M17 3h2a2 2 0 0 1 2 2v2", "M21 17v2a2 2 0 0 1-2 2h-2", "M7 21H5a2 2 0 0 1-2-2v-2", "M7 12h10"] },
  SecurityCenter: { family: "red", glyph: ["M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z", "m9 12 2 2 4-4"] },
  Settings: { family: "white", glyph: ["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.82 1.17V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 8 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 3.6 14H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 8a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 3.6V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 2.82 1.17l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"] },
  Sheets: { family: "black", glyph: ["M3 3h18v18H3z", "M3 9h18", "M3 15h18", "M9 3v18", "M15 3v18"] },
  Slides: { family: "black", glyph: ["M3 4h18v12H3z", "M8 20h8", "M12 16v4", "M7 8h6", "M7 11h10"] },
  Socials: { family: "white", glyph: ["M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z", "M2 9h4v12H2z", "M4 2.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"] },
  Stack: { family: "navy", glyph: ["M12 3l9 5-9 5-9-5z", "M3 13l9 5 9-5", "M3 17.5l9 5 9-5"] },
  Status: { family: "red", glyph: ["M3 12h4l3-8 4 16 3-8h4"] },
  TaskManager: { family: "white", glyph: ["M3 4h18v12H3z", "M7 20h10", "M12 16v4", "M6 12l3-4 3 3 3-5 3 4"] },
  Terminal: { family: "white", glyph: ["M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", "m7 9 3 3-3 3", "M13 15h4"] },
  Turnstone: { family: "white", glyph: ["M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z", "m3.3 7 8.7 5 8.7-5", "M12 22V12", "M15.5 13.5h3v3.2h-3z", "M16.2 13.5v-1a.8.8 0 0 1 1.6 0v1"] },
  VPN: { family: "red", glyph: ["M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6z", "M9.5 11.5h5v3.5h-5z", "M10.5 11.5V10a1.5 1.5 0 0 1 3 0v1.5"] },
  Vps: { family: "white", glyph: ["M3 4h18v6H3z", "M3 14h18v6H3z", "M7 7h.01", "M7 17h.01", "M11 7h6", "M11 17h6"] },
  Welcome: { family: "white", glyph: ["M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 16.8l-6.2 4.5 2.4-7.4L2 9.4h7.6z"] },
};
/** The glyphs alone (GNOME's Settings and the login's scenes draw with them too). */
export const GLYPHS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(Object.entries(PURSER_APPS).map(([c, a]) => [c, a.glyph]));

/** The four families of Purser OS's tiles (ui/desk.js FAMILY, the same colours): each the tile's two colours, its
 *  hairline, and its glyph's two colours. */
export const FAMILY = {
  // In the site's look (22 Dec 2026): night tiles with light words, one family on paper, teal for what is on; no neon.
  // The names stay (they are what each app asks for); "red" is the teal family now: red is kept for what was refused.
  red: { bg: ["#10302f", "#07121d"], edge: "#3fd0bf", glyph: ["#eef4f6", "#3fd0bf"] },
  navy: { bg: ["#132536", "#0b1826"], edge: "#a5b8c5", glyph: ["#eef4f6", "#a5b8c5"] },
  black: { bg: ["#0b1826", "#07121d"], edge: "#a5b8c5", glyph: ["#ffffff", "#a5b8c5"] },
  white: { bg: ["#ffffff", "#e2eaec"], edge: "#00706a", glyph: ["#0b1c2c", "#00706a"] },
} as const;
/** The same four families by day (the "Purser-Day" theme, light tiles with ink words): a night tile on the paper globe
 *  is a black hole beside a light window. The colours are the site's own (src/ui/family.ts). */
export const FAMILY_DAY: Readonly<Record<keyof typeof FAMILY, { bg: readonly [string, string]; edge: string; glyph: readonly [string, string] }>> = {
  red: { bg: [OLDER.portal.light.wash, INK.light.line], edge: INK.light.tealText, glyph: [INK.light.ink, INK.light.tealText] },
  navy: { bg: [INK.light.tint, INK.light.line], edge: INK.light.edge, glyph: [INK.light.ink, INK.light.ink2] },
  black: { bg: [INK.light.sheet, INK.light.tint], edge: INK.light.edge, glyph: [INK.light.ink, INK.light.ink2] },
  white: { bg: [INK.light.sheet, INK.light.ground], edge: INK.light.tealText, glyph: [INK.light.ink, INK.light.tealText] },
};
export type Look = "night" | "day";
/** How strong the tile's hairline is, top, middle and bottom: a night tile on the night globe and a light tile on paper
 *  both need their edge all round to be seen as a tile. */
const EDGE: Record<Look, readonly [number, number, number]> = { night: [0.7, 0.3, 0.4], day: [0.8, 0.45, 0.6] };
/** A tile in the shape and light of the apps' own icons (the squircle, a gloss from the top left, a hairline that fades
 *  down, the glyph in a two-colour gradient), so a system app sits in the grid as one of the family. The glyph's
 *  gradient is in the glyph's own 24 x 24 space (userSpaceOnUse): per path, a straight line has a bounding box of zero
 *  height or width and an objectBoundingBox gradient would paint nothing (a calendar's rings, a terminal's cursor). */
export function familyTile(g: readonly string[], fam: keyof typeof FAMILY, id: string, look: Look = "night"): string {
  const f = (look === "day" ? FAMILY_DAY : FAMILY)[fam], e = EDGE[look], sq = "M64 8C101 8 120 27 120 64S101 120 64 120S8 101 8 64S27 8 64 8Z";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128"><defs>` +
    `<linearGradient id="${id}b" x1="0" y1="0" x2=".4" y2="1"><stop offset="0" stop-color="${f.bg[0]}"/><stop offset="1" stop-color="${f.bg[1]}"/></linearGradient>` +
    `<radialGradient id="${id}r" cx=".3" cy="0" r=".9"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>` +
    `<linearGradient id="${id}e" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${f.edge}" stop-opacity="${e[0]}"/><stop offset=".45" stop-color="${f.edge}" stop-opacity="${e[1]}"/><stop offset="1" stop-color="${f.edge}" stop-opacity="${e[2]}"/></linearGradient>` +
    `<linearGradient id="${id}g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="24" y2="24"><stop offset="0" stop-color="${f.glyph[0]}"/><stop offset="1" stop-color="${f.glyph[1]}"/></linearGradient></defs>` +
    `<path d="${sq}" fill="url(#${id}b)"/><path d="${sq}" fill="url(#${id}r)"/><path d="${sq}" fill="none" stroke="url(#${id}e)" stroke-width="2"/>` +
    `<g transform="translate(34 34) scale(2.5)" fill="none" stroke="url(#${id}g)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${g.map((d) => `<path d="${d}"/>`).join("")}</g></svg>`;
}

type Family = keyof typeof FAMILY;
/** One app GNOME or Fedora ships, as Purser draws it. */
export interface SystemApp {
  /** The icon name its .desktop file asks for (reverse-DNS where the app has one). */
  readonly id: string;
  /** The app's own name, as GNOME shows it (never renamed: the tile is Purser's, the app is its project's). */
  readonly name: string;
  readonly family: Family;
  /** Purser's own glyph (24 x 24, stroke): what the app does, never the project's logo. */
  readonly glyph: readonly string[];
  /** Other icon names the same app answers to (an older, a Flatpak or a generic .desktop file). */
  readonly aliases?: readonly string[];
}

const DOC = "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", FOLD = "M14 2v6h6";
const CIRCLE = "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z";
const FRAME = "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z";
const GLOBE = [CIRCLE, "M2 12h20", "M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"];
const PROMPT = ["m4 17 6-6-6-6", "M12 19h8"];
const TOOLBOX = ["M4 9h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z", "M9 9V6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3", "M3 14h7", "M14 14h7", "M10 13h4v2.5h-4z"];

/** Every app the Fedora Silverblue 45 desktop image (and the Flatpaks Purser keeps) can put in the app grid, drawn as
 *  a Purser family tile: security in red, the network and building in navy, the work apps in black, the system in
 *  white (ui/desk.js FAMILY). The "Purser" icon theme carries one SVG per id and per alias (render.ts --icons); the
 *  image build's check (purser-nofedora-check) fails when a launcher on this list would show another icon. */
export const SYSTEM_APPS: readonly SystemApp[] = [
  // The system: settings and the tools that look after the machine.
  { id: "org.gnome.Settings", name: "Settings", family: "white", glyph: GLYPHS.Settings!, aliases: ["gnome-control-center", "preferences-desktop"] },
  { id: "org.gnome.SystemMonitor", name: "System Monitor", family: "white", glyph: ["M3 3v18h18", "m7 14 4-4 3 3 5-6"], aliases: ["gnome-system-monitor", "utilities-system-monitor"] },
  { id: "org.gnome.DiskUtility", name: "Disks", family: "white", glyph: ["M22 12H2", "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z", "M6 16h.01", "M10 16h.01"], aliases: ["gnome-disks"] },
  { id: "org.gnome.baobab", name: "Disk Usage Analyzer", family: "white", glyph: ["M21.21 15.89A10 10 0 1 1 8 2.83", "M22 12A10 10 0 0 0 12 2v10z"], aliases: ["baobab"] },
  { id: "org.gnome.Logs", name: "Logs", family: "white", glyph: [DOC, FOLD, "M8 12h2", "M8 16h6"], aliases: ["gnome-logs"] },
  { id: "org.gnome.Software", name: "Software", family: "white", glyph: ["M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z", "M3 6h18", "M16 10a4 4 0 0 1-8 0"], aliases: ["system-software-install", "gnome-software"] },
  { id: "org.gnome.Extensions", name: "Extensions", family: "white", glyph: ["M4 4h6v2.2a2 2 0 1 0 4 0V4h6v6h-2.2a2 2 0 1 0 0 4H20v6H4z"] },
  { id: "org.gnome.Tour", name: "Tour", family: "white", glyph: ["M5 21V4", "M5 4h12l-2.5 4.5L17 13H5"], aliases: ["gnome-tour"] },
  { id: "org.gnome.Yelp", name: "Help", family: "white", glyph: [CIRCLE, "M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7", "M12 17h.01"], aliases: ["yelp", "help-browser"] },
  { id: "org.freedesktop.IBus.Setup", name: "IBus Preferences", family: "white", glyph: ["M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z", "M6 10h.01", "M10 10h.01", "M14 10h.01", "M18 10h.01", "M8 14h8"], aliases: ["ibus-setup", "ibus"] },
  { id: "org.freedesktop.MalcontentControl", name: "Parental Controls", family: "white", glyph: ["M8 4a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z", "M3.5 20v-3a4.5 4.5 0 0 1 9 0v3", "M17 9a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M14 20v-2a3 3 0 0 1 6 0v2"], aliases: ["malcontent-control"] },
  { id: "nm-connection-editor", name: "Advanced Network Configuration", family: "white", glyph: ["M2 9a15 15 0 0 1 20 0", "M5 12.5a10 10 0 0 1 14 0", "M8.5 16a5 5 0 0 1 7 0", "M12 19.5h.01"], aliases: ["preferences-system-network"] },
  { id: "htop", name: "Htop", family: "white", glyph: ["M4 20V11", "M9 20V4", "M14 20v-7", "M19 20V8"] },
  // Security: the firewall, SELinux's troubleshooter, problem reports, keys.
  { id: "firewall-config", name: "Firewall", family: "red", glyph: ["M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z", "M3 9.33h18", "M3 14.67h18", "M9 4v5.33", "M15 4v5.33", "M6 9.33v5.34", "M12 9.33v5.34", "M18 9.33v5.34", "M9 14.67V20", "M15 14.67V20"], aliases: ["org.fedoraproject.FirewallConfig"] },
  { id: "setroubleshoot_icon", name: "SELinux Troubleshooter", family: "red", glyph: [SHIELD, "M12 8v4", "M12 15.5h.01"], aliases: ["setroubleshoot", "org.fedoraproject.setroubleshoot"] },
  { id: "org.freedesktop.GnomeAbrt", name: "Problem Reporting", family: "red", glyph: ["M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z", "M12 9v4", "M12 17h.01"], aliases: ["gnome-abrt", "abrt"] },
  { id: "org.gnome.seahorse.Application", name: "Passwords and Keys", family: "red", glyph: ["M8 11a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "M10.8 12.2 20 3", "M17 6l3 3", "M14.5 8.5l2 2"], aliases: ["seahorse"] },
  // The network and building: the browsers, the terminal, machines and containers, places.
  { id: "org.mozilla.firefox", name: "Firefox", family: "navy", glyph: GLOBE, aliases: ["firefox", "mozilla-firefox"] },
  { id: "chromium-browser", name: "Chromium", family: "navy", glyph: [CIRCLE, "m16.24 7.76-2.12 6.36-6.36 2.12 2.12-6.36z"], aliases: ["chromium", "org.chromium.Chromium"] },
  { id: "org.gnome.Ptyxis", name: "Ptyxis", family: "navy", glyph: PROMPT, aliases: ["org.gnome.Console", "org.gnome.Terminal", "org.gnome.Ptyxis.Devel", "utilities-terminal"] },
  { id: "org.gnome.Boxes", name: "Boxes", family: "navy", glyph: ["M12 2 3 7v10l9 5 9-5V7z", "m3 7 9 5 9-5", "M12 12v10"], aliases: ["gnome-boxes"] },
  { id: "org.gnome.Connections", name: "Connections", family: "navy", glyph: ["M4 4h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z", "M8 20h8", "M12 16v4", "M8.5 10h6.5", "m13 8 2 2-2 2"] },
  { id: "toolbox", name: "Toolbx", family: "navy", glyph: TOOLBOX, aliases: ["com.github.containers.Toolbox", "io.podman_desktop.PodmanDesktop"] },
  { id: "org.gnome.Maps", name: "Maps", family: "navy", glyph: ["M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z", "M9 3v15", "M15 6v15"], aliases: ["gnome-maps"] },
  { id: "org.gnome.Weather", name: "Weather", family: "navy", glyph: ["M8 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z", "M8 1.5v.5", "M3.4 3.4l.4.4", "M2 7h.5", "M12.6 3.4l-.4.4", "M7 20h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.3 1.6A3.2 3.2 0 0 0 7 20z"], aliases: ["gnome-weather"] },
  // The work apps: files, documents, pictures, sound and time.
  { id: "org.gnome.Nautilus", name: "Files", family: "black", glyph: ["M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2z"], aliases: ["system-file-manager", "org.gnome.Nautilus.Devel"] },
  { id: "org.gnome.TextEditor", name: "Text Editor", family: "black", glyph: ["M12 20h9", "M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"], aliases: ["org.gnome.gedit", "accessories-text-editor"] },
  { id: "org.gnome.Calculator", name: "Calculator", family: "black", glyph: ["M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z", "M8 6h8", "M16 14v4", "M16 10h.01", "M12 10h.01", "M8 10h.01", "M12 14h.01", "M8 14h.01", "M12 18h.01", "M8 18h.01"], aliases: ["accessories-calculator", "gnome-calculator"] },
  { id: "org.gnome.Calendar", name: "Calendar", family: "black", glyph: ["M8 2v4", "M16 2v4", "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", "M3 10h18", "M8 14h.01", "M12 14h.01", "M16 14h.01", "M8 18h.01", "M12 18h.01"], aliases: ["gnome-calendar"] },
  { id: "org.gnome.clocks", name: "Clocks", family: "black", glyph: [CIRCLE, "M12 6v6l4 2"], aliases: ["gnome-clocks"] },
  { id: "org.gnome.Contacts", name: "Contacts", family: "black", glyph: ["M5 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5z", "M5 3v18", "M12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z", "M8 17a4 4 0 0 1 8 0", "M19 7h2", "M19 12h2", "M19 17h2"], aliases: ["gnome-contacts"] },
  { id: "org.gnome.Characters", name: "Characters", family: "black", glyph: ["M3 19 8 5l5 14", "M5 14h6", "M17.5 11a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z", "M20 11v8"], aliases: ["gnome-characters"] },
  { id: "org.gnome.font-viewer", name: "Fonts", family: "black", glyph: [FRAME, "M8 8h8", "M12 8v9", "M10 17h4"], aliases: ["gnome-font-viewer", "preferences-desktop-font"] },
  { id: "org.gnome.Loupe", name: "Image Viewer", family: "black", glyph: [FRAME, "M9 7.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z", "m21 15-5-5L5 21"], aliases: ["org.gnome.eog", "eog"] },
  { id: "org.gnome.Papers", name: "Document Viewer", family: "black", glyph: [DOC, FOLD, "M8 13h8", "M8 17h5"], aliases: ["org.gnome.Evince", "evince"] },
  { id: "org.gnome.Showtime", name: "Video Player", family: "black", glyph: [FRAME, "M10 8.5v7l6-3.5z"], aliases: ["org.gnome.Totem", "totem"] },
  { id: "org.gnome.Decibels", name: "Audio Player", family: "black", glyph: ["M3 12h1.5", "M7 9v6", "M10.5 5v14", "M14 8v8", "M17.5 10.5v3", "M21 12h-.5"] },
  { id: "org.gnome.Music", name: "Music", family: "black", glyph: ["M9 18V5l11-2v13", "M6.5 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z", "M17.5 13.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"], aliases: ["gnome-music"] },
  { id: "org.gnome.Snapshot", name: "Camera", family: "black", glyph: ["M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z", "M12 10a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"], aliases: ["org.gnome.Cheese"] },
  { id: "org.gnome.SimpleScan", name: "Document Scanner", family: "black", glyph: ["M3 13h18v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z", "M4 13 18 5", "M7 16.5h4", "M17 16.5h.01"], aliases: ["simple-scan"] },
  { id: "system-config-printer", name: "Print Settings", family: "black", glyph: ["M6 9V3h12v6", "M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2", "M6 14h12v7H6z"], aliases: ["printer"] },
];

/** The tiles the image build gives a launcher whose icon the theme does not draw (purser-brand-image), by the first
 *  main category its .desktop file names (freedesktop's main categories; Utility when it names none). */
export const CATEGORY_TILES: Readonly<Record<string, { name: string; family: Family; glyph: readonly string[] }>> = {
  network: { name: "Network", family: "navy", glyph: [CIRCLE, "M2 12h20", "M4.5 7h15", "M4.5 17h15", "M12 2v20"] },
  office: { name: "Office", family: "black", glyph: [DOC, FOLD, "M8 9h2", "M8 13h8", "M8 17h8"] },
  graphics: { name: "Graphics", family: "black", glyph: ["M12 2a10 10 0 0 0 0 20c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.3A4.7 4.7 0 0 0 22 10.7C22 5.9 17.5 2 12 2z", "M7.5 11.5h.01", "M10 7h.01", "M15 7.5h.01"] },
  audiovideo: { name: "Sound and Video", family: "black", glyph: ["M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z", "M7 3v18", "M17 3v18", "M3 8h4", "M3 16h4", "M17 8h4", "M17 16h4", "M10.5 9.5v5l4-2.5z"] },
  development: { name: "Development", family: "navy", glyph: ["m8 7-5 5 5 5", "m16 7 5 5-5 5", "m14 4-4 16"] },
  system: { name: "System", family: "white", glyph: ["M7 6h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z", "M10 10h4v4h-4z", "M9 2v4", "M15 2v4", "M9 18v4", "M15 18v4", "M2 9h4", "M2 15h4", "M18 9h4", "M18 15h4"] },
  settings: { name: "Settings", family: "white", glyph: ["M4 6h9", "M17 6h3", "M15 4v4", "M4 12h3", "M11 12h9", "M9 10v4", "M4 18h11", "M19 18h1", "M17 16v4"] },
  utility: { name: "Utilities", family: "black", glyph: ["M15 3a6 6 0 0 0-5.6 8.1L3 17.5 6.5 21l6.4-6.4A6 6 0 0 0 21 9l-3.5 3.5-3-3L18 6a6 6 0 0 0-3-3z"] },
  game: { name: "Games", family: "black", glyph: ["M6 8h12a4 4 0 0 1 4 4v1a4 4 0 0 1-7.2 2.4L14 14h-4l-.8 1.4A4 4 0 0 1 2 13v-1a4 4 0 0 1 4-4z", "M6 11v3", "M4.5 12.5h3", "M16 11.5h.01", "M18.5 13h.01"] },
  education: { name: "Education", family: "black", glyph: ["M2 9l10-5 10 5-10 5z", "M6 11v5c2 2 10 2 12 0v-5", "M22 9v6"] },
  science: { name: "Science", family: "black", glyph: ["M9 2h6", "M10 2v6.5L4.5 18.5A2 2 0 0 0 6.2 21.5h11.6a2 2 0 0 0 1.7-3L14 8.5V2", "M7 15h10"] },
};
export const categoryIconName = (cat: string) => `purser-category-${cat}`;

/** The system apps by their icon name, and the other names they answer to (alias to the app's own id). */
export const SYSTEM_ICONS: Readonly<Record<string, SystemApp>> = Object.fromEntries(SYSTEM_APPS.map((a) => [a.id, a]));
export const SYSTEM_ALIASES: Readonly<Record<string, string>> = Object.fromEntries(SYSTEM_APPS.flatMap((a) => (a.aliases ?? []).map((x) => [x, a.id])));

const tileId = (name: string) => `p${name.replace(/[^A-Za-z0-9]/g, "")}`;
/** One of Purser's own apps' icon (os.purser.<cls>): the night one in hicolor, the day one in Purser-Day. */
export function appIcon(cls: string, look: Look = "night"): string {
  const a = PURSER_APPS[cls]!;
  return familyTile(a.glyph, a.family, `p${cls}`, look);
}
/** A system app's icon in the Purser theme. */
export function systemIcon(name: string, look: Look = "night"): string {
  const a = SYSTEM_ICONS[name]!;
  return familyTile(a.glyph, a.family, tileId(name), look);
}
/** A category's tile in the Purser theme. */
export function categoryIcon(cat: string, look: Look = "night"): string {
  const c = CATEGORY_TILES[cat]!;
  return familyTile(c.glyph, c.family, tileId(`category${cat}`), look);
}
/** Every app icon by day, by icon name: Purser's own apps, the system's and their aliases, and the category tiles. The
 *  same names as the night set, so an app never keeps a night tile by day (the test compares the two lists). */
export function dayIcons(): Record<string, string> {
  return Object.fromEntries([
    ...Object.keys(PURSER_APPS).map((c) => [`os.purser.${c}`, appIcon(c, "day")]),
    ...Object.keys(SYSTEM_ICONS).map((n) => [n, systemIcon(n, "day")]),
    ...Object.entries(SYSTEM_ALIASES).map(([alias, n]) => [alias, systemIcon(n, "day")]),
    ...Object.keys(CATEGORY_TILES).map((c) => [categoryIconName(c), categoryIcon(c, "day")]),
  ]);
}

// The shell's own icons, symbolic (one colour that GNOME Shell and GTK recolour): filled shapes only, because both
// recolour a symbolic SVG by setting its paths' fill (a stroked outline would fill in).
const SYM = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><g fill="#bebebe">${body}</g></svg>`;
const SHIELD16 = "M8 .8C10 2.2 12.2 3 14.2 3v5c0 3.8-2.6 6-6.2 7.3C4.4 14 1.8 11.8 1.8 8V3C3.8 3 6 2.2 8 .8Z" +
  "M8 2.75C6.4 3.85 4.8 4.4 3.4 4.55V8c0 2.8 1.8 4.6 4.6 5.6 2.8-1 4.6-2.8 4.6-5.6V4.55C11.2 4.4 9.6 3.85 8 2.75Z";
const FEATHER16 = "M10.8 5.1C8.3 5.3 6.5 7.1 6.1 10.1l-.8 1.4.8.3.7-1.1c2.9-.4 4.2-2.6 4-5.6Z";
/** Purser's mark as a symbolic icon: the shield's rim and the feather. */
const markSymbolic = () => SYM(`<path fill-rule="evenodd" d="${SHIELD16}"/><path d="${FEATHER16}"/>`);
/** The app grid's button: Purser's grid of tiles, the shield at its centre. */
const appGridSymbolic = () => {
  const cells = [1, 6.3, 11.6].flatMap((y) => [1, 6.3, 11.6].map((x) => [x, y] as const)).filter(([x, y]) => !(x === 6.3 && y === 6.3));
  return SYM(cells.map(([x, y]) => `<rect x="${x}" y="${y}" width="3.4" height="3.4" rx="1.1"/>`).join("") +
    `<path d="M8 5.9c.8.6 1.6.9 2.4.9v1.6c0 1.4-1 2.3-2.4 2.8-1.4-.5-2.4-1.4-2.4-2.8V6.8c.8 0 1.6-.3 2.4-.9Z"/>`);
};
/** Settings' gear (the Quick Settings button and the Settings window's own symbolic icon): eight teeth, a hole. */
const gearSymbolic = () => {
  const pts: string[] = [];
  for (let i = 0; i < 16; i++) {
    const r = i % 2 === 0 ? 7.2 : 5.5;
    for (const d of [-0.13, 0.13]) {
      const t = ((i + 0.5) * Math.PI) / 8 + d;
      pts.push(`${(8 + r * Math.cos(t)).toFixed(2)} ${(8 + r * Math.sin(t)).toFixed(2)}`);
    }
  }
  return SYM(`<path fill-rule="evenodd" d="M${pts.join("L")}ZM8 5.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2Z"/>`);
};

/** The shell's own icons the owner sees, by the theme folder and icon name GNOME asks for: the app grid's button, the
 *  distribution's logo wherever GNOME, GNOME Initial Setup or an extension asks for it (start-here, distributor-logo,
 *  and the name Fedora's logo package gave it), and Settings' symbolic gear. */
export function shellIcons(): Record<string, string> {
  const mark = markSymbolic(), logo = markSvg(128, "pstart");
  return {
    "symbolic/actions/view-app-grid-symbolic.svg": appGridSymbolic(),
    "symbolic/apps/org.gnome.Settings-symbolic.svg": gearSymbolic(),
    "symbolic/places/start-here-symbolic.svg": mark,
    "symbolic/places/distributor-logo-symbolic.svg": mark,
    "symbolic/places/fedora-logo-icon-symbolic.svg": mark,
    "scalable/places/start-here.svg": logo,
    "scalable/places/distributor-logo.svg": logo,
    "scalable/places/fedora-logo-icon.svg": logo,
  };
}

/** The theme's index: scalable tiles for the apps and the logo, symbolic icons for the shell. */
export const THEME_INDEX = [
  "[Icon Theme]", "Name=Purser",
  "Comment=Purser OS: every app in the grid as a Purser tile, the shell's own icons Purser's; everything else from Adwaita",
  "Inherits=Adwaita,hicolor", "Directories=scalable/apps,scalable/places,symbolic/actions,symbolic/apps,symbolic/places", "",
  ...[["scalable/apps", 128, 16, "Applications"], ["scalable/places", 128, 16, "Places"], ["symbolic/actions", 16, 8, "Actions"], ["symbolic/apps", 16, 8, "Applications"], ["symbolic/places", 16, 8, "Places"]]
    .flatMap(([dir, size, min, ctx]) => [`[${dir}]`, `Size=${size}`, `MinSize=${min}`, "MaxSize=512", "Type=Scalable", `Context=${ctx}`, ""]),
].join("\n");

/** The day set's index: the apps' tiles only; the logo and the shell's own icons come from Purser (Inherits). */
export const THEME_INDEX_DAY = [
  "[Icon Theme]", "Name=Purser-Day",
  "Comment=Purser OS by day: the same app icons as Purser, on light tiles; everything else from Purser",
  "Inherits=Purser,Adwaita,hicolor", "Directories=scalable/apps", "",
  "[scalable/apps]", "Size=128", "MinSize=16", "MaxSize=512", "Type=Scalable", "Context=Applications", "",
].join("\n");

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
