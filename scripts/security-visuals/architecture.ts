// The trust architecture of an agentic payment (4 December 2026, security-visuals): the layered defence from an AI
// proposal to the bank, seven layers, each with its own keys, the cryptographic families each one uses and the honest
// status of every statement, all read from status.ts. Animated SVG (CSS only, no script, nothing loaded from outside, so
// GitHub shows it in an <img>), light and dark, wide (a page) and tall (a phone); prefers-reduced-motion shows the
// still picture. `npx tsx scripts/security-visuals/architecture.ts` writes docs/assets/security/trust-architecture-*.svg.
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ICON, svgRules } from "../page-kit.js";
import { AS_OF, FAMILY, LAYERS, STATUS, type Family, type Layer, type Status } from "./status.js";
import { markGradient, markGroup } from "./mark.js";

export type Theme = "dark" | "light";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const OUT_DIR = join(ROOT, "docs/assets/security");

export const FONT = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
export const MONO = "'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const PAL = {
  dark: {
    bg0: "#05070d", bg1: "#0a1020", card0: "#0f1729", card1: "#0b1222", cardLine: "rgba(168,198,255,.13)", cardTop: "rgba(255,255,255,.06)",
    title: "#f3f6fc", sub: "#a3aec4", faint: "#6f7a92", accent: "#9db8ff", grid: "rgba(157,184,255,.07)", glowA: "#3d6bff", glowB: "#10b981",
    tile: "#121a2e", tileLine: "rgba(168,198,255,.22)", ig: ["#c3d6ff", "#7aa6ff", "#4ade9f"], chip: "rgba(255,255,255,.035)", chipLine: "rgba(168,198,255,.16)",
    shadow: ".55", zone: "rgba(157,184,255,.45)",
    status: { live: "#34d399", integrated: "#6ea8ff", progress: "#f5b544", planned: "#8b95aa" } as Record<Status, string>,
    family: { lattice: "#8b93ff", hash: "#22d3ee", code: "#e879f9", classical: "#94a3b8" } as Record<Family, string>,
  },
  light: {
    bg0: "#fbfcfe", bg1: "#eef3fb", card0: "#ffffff", card1: "#f8faff", cardLine: "rgba(15,23,42,.09)", cardTop: "rgba(255,255,255,1)",
    title: "#0b1220", sub: "#4a5468", faint: "#7a8396", accent: "#2b5bd7", grid: "rgba(43,91,215,.06)", glowA: "#7aa2ff", glowB: "#34d399",
    tile: "#121a2e", tileLine: "rgba(15,23,42,.10)", ig: ["#c3d6ff", "#7aa6ff", "#4ade9f"], chip: "rgba(15,23,42,.025)", chipLine: "rgba(15,23,42,.12)",
    shadow: ".10", zone: "rgba(43,91,215,.55)",
    status: { live: "#0a7a46", integrated: "#2459c7", progress: "#a15c00", planned: "#5f687a" } as Record<Status, string>,
    family: { lattice: "#4f46e5", hash: "#0e8fa3", code: "#b02bb8", classical: "#64748b" } as Record<Family, string>,
  },
} as const;
export type Pal = (typeof PAL)[Theme];

const ICONS: Record<string, string> = {
  ...ICON,
  nodes: "M12 4.5a2 2 0 1 0 0 .01 M5 17.5a2 2 0 1 0 0 .01 M19 17.5a2 2 0 1 0 0 .01 M11 6.3 6 15.7 M13 6.3l5 9.4 M7 18.5h10",
  tree: "M12 3v4 M12 7 6.5 12 M12 7l5.5 5 M6.5 12 4 17 M6.5 12 9 17 M17.5 12 15 17 M17.5 12 20 17 M3 17h2.2M8 17h2.2M14 17h2.2M19 17h2",
  face: "M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2 M9 10v1M15 10v1M12 10v3.5h-1M9.5 16.5c1.5 1 3.5 1 5 0",
  doc: "M7 3h7l5 5v13H7z M14 3v5h5 M9.5 14.5l2 2 4-4.5",
};

const css = (c: Pal, dur: number, rows: number, f: (i: number) => number) => `<style>
${textCss(c)}
.flow{stroke-dasharray:2 10;animation:dash 1.3s linear infinite}
.pkt{animation:pkt ${dur}s linear infinite}
.hl{opacity:0;animation:hl ${dur}s ease-out infinite}
.nd{animation:nd ${dur}s ease-out infinite}
.br{animation:br 6s ease-in-out infinite}
${Array.from({ length: rows }, (_, i) => `.d${i}{animation-delay:${(f(i) * dur * 0.9 - 0.25).toFixed(2)}s}`).join("")}
@keyframes dash{to{stroke-dashoffset:-24}}
@keyframes pkt{0%{offset-distance:0%;opacity:0}3%{opacity:1}90%{offset-distance:100%;opacity:1}96%,100%{offset-distance:100%;opacity:0}}
@keyframes hl{0%{opacity:0}5%{opacity:1}22%{opacity:0}100%{opacity:0}}
@keyframes nd{0%{stroke-width:2}5%{stroke-width:4}22%,100%{stroke-width:2}}
@keyframes br{0%,100%{opacity:.55}50%{opacity:1}}
@media (prefers-reduced-motion: reduce){.flow,.pkt,.hl,.nd,.br{animation:none}.pkt,.hl{opacity:0}}
</style>`;

const defs = (c: Pal) => `<defs>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.bg0}"/><stop offset="1" stop-color="${c.bg1}"/></linearGradient>
<linearGradient id="cd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.card0}"/><stop offset="1" stop-color="${c.card1}"/></linearGradient>
${markGradient("mk")}
<linearGradient id="ig" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.ig[0]}"/><stop offset=".55" stop-color="${c.ig[1]}"/><stop offset="1" stop-color="${c.ig[2]}"/></linearGradient>
<linearGradient id="sp" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a8c6ff"/><stop offset=".55" stop-color="#6ea0ff"/><stop offset="1" stop-color="#34d399"/></linearGradient>
<linearGradient id="hg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#6ea0ff" stop-opacity=".16"/><stop offset=".6" stop-color="#34d399" stop-opacity=".04"/><stop offset="1" stop-color="#34d399" stop-opacity="0"/></linearGradient>
<radialGradient id="ga" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${c.glowA}" stop-opacity=".22"/><stop offset="1" stop-color="${c.glowA}" stop-opacity="0"/></radialGradient>
<radialGradient id="gb" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${c.glowB}" stop-opacity=".16"/><stop offset="1" stop-color="${c.glowB}" stop-opacity="0"/></radialGradient>
<radialGradient id="pg" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ffffff" stop-opacity=".95"/><stop offset=".35" stop-color="#8fb4ff" stop-opacity=".55"/><stop offset="1" stop-color="#34d399" stop-opacity="0"/></radialGradient>
<pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1.2" cy="1.2" r="1.1" fill="${c.grid}"/></pattern>
<filter id="sh" x="-5%" y="-20%" width="110%" height="150%"><feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000" flood-opacity="${c.shadow}"/></filter>
</defs>`;

/** The two typefaces are set once (5 Dec 2026: the wide picture was 45 KB, above the 30 KB a page's picture keeps to,
 * nine of it the same font-family repeated on every text): FONT on the <svg>, MONO by the class "m"; the weight 500
 * too is set once, on the <svg>. */
export const FONT_ATTR = `font-family="${FONT}"`;
export const MONO_CSS = `.m{font-family:${MONO}}`;
/** The classes a text uses ("m", "t"), for a picture of this palette. */
export const textCss = (c: Pal) => `${MONO_CSS}.t{fill:${c.title}}`;
const r2 = (n: number) => Math.round(n * 100) / 100;
/** A text's classes: "m" for MONO, "t" for the title colour (set by frame()); another face as its own attribute. */
const face = (font: string | undefined, fill: string) => {
  const cls = [font === MONO ? "m" : "", fill === PAL.dark.title || fill === PAL.light.title ? "t" : ""].filter(Boolean).join(" ");
  return (cls ? ` class="${cls}"` : "") + (font && font !== FONT && font !== MONO ? ` font-family="${font}"` : "") + (cls.includes("t") ? "" : ` fill="${fill}"`);
};
const txt = (x: number, y: number, s: string, o: { size: number; weight?: number; fill: string; font?: string; anchor?: string; ls?: number; cls?: string }) =>
  `<text x="${r2(x)}" y="${r2(y)}"${o.anchor ? ` text-anchor="${o.anchor}"` : ""}${face(o.font, o.fill)} font-size="${o.size}"${o.weight && o.weight !== 500 ? ` font-weight="${o.weight}"` : ""}${o.ls ? ` letter-spacing="${o.ls}"` : ""}>${esc(s)}</text>`;

/** The pills and the crypto chips' frames a picture uses, each drawn once in <defs> and placed with <use> (5 Dec 2026,
 * to keep the picture small); frame() writes them out and empties this. */
const PILL_DEFS = new Map<string, string>();

/** A status pill: tinted fill, its colour's outline (dashed when planned), the label in small capitals. */
export function pill(c: Pal, x: number, y: number, s: Status, w = 150): string {
  const col = c.status[s], id = `p-${s}-${w}`;
  if (!PILL_DEFS.has(id)) PILL_DEFS.set(id, `<g id="${id}"><rect width="${w}" height="20" rx="10" fill="${col}" fill-opacity=".11" stroke="${col}" stroke-opacity=".55"${s === "planned" ? ' stroke-dasharray="3 3"' : ""}/>` +
    `<circle cx="11" cy="10" r="3.2" fill="${s === "planned" ? "none" : col}" stroke="${col}" stroke-width="1.3"/>` +
    txt(21, 14, STATUS[s].short, { size: 9.6, weight: 700, fill: col, font: MONO, ls: 0.5 }) + "</g>");
  return `<use href="#${id}" x="${x}" y="${y}"/>`;
}
const pillDefs = () => { const d = `<defs>${[...PILL_DEFS.values()].join("")}</defs>`; PILL_DEFS.clear(); return d; };

/** A crypto chip: the family's square, the algorithm, the status dot. */
function chip(c: Pal, x: number, y: number, alg: string, fam: Family, s: Status, w = 196, size = 11.5): string {
  const col = c.status[s], id = `k-${fam}-${s}-${w}`;
  if (!PILL_DEFS.has(id)) PILL_DEFS.set(id, `<g id="${id}"><rect width="${w}" height="26" rx="8" fill="${c.chip}" stroke="${c.chipLine}"${s === "planned" ? ' stroke-dasharray="3 3"' : ""}/>` +
    `<rect x="10" y="9" width="8" height="8" rx="2" fill="${c.family[fam]}"/>` +
    `<circle cx="${w - 13}" cy="13" r="3.6" fill="${s === "planned" ? "none" : col}" stroke="${col}" stroke-width="1.3"/></g>`);
  return `<use href="#${id}" x="${x}" y="${y}"/>` + txt(x + 26, y + 17.5, alg, { size, weight: 600, fill: c.title, font: MONO });
}

const iconTile = (c: Pal, name: string, x: number, y: number, size: number) =>
  `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${(size * 0.3).toFixed(1)}" fill="${c.tile}" stroke="${c.tileLine}"/>` +
  `<g transform="translate(${(x + size * 0.2).toFixed(1)} ${(y + size * 0.2).toFixed(1)}) scale(${((size * 0.6) / 24).toFixed(3)})"><path d="${ICONS[name]}" fill="none" stroke="url(#ig)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g>`;

/** Purser's security mark, "Purser", a rule and SECURITY: the deck's lockup (also drawn by scripts/page-heroes/root.ts). */
export const lockup = (c: Pal, x: number, y: number, size = 40) =>
  markGroup(x, y, size, "mk", { ring: "rgba(168,198,255,.25)" }) +
  txt(x + size + 14, y + size * 0.69, "Purser", { size: size * 0.6, weight: 700, fill: c.title, ls: -0.4 }) +
  `<rect x="${(x + size + 14 + size * 2.12).toFixed(1)}" y="${(y + size * 0.3).toFixed(1)}" width="1.4" height="${(size * 0.48).toFixed(1)}" fill="${c.zone}" opacity=".6"/>` +
  txt(x + size + 14 + size * 2.12 + 12, y + size * 0.67, "SECURITY", { size: size * 0.29, weight: 700, fill: c.accent, ls: size * 0.09 });

const ZONES: Record<Layer["zone"], string> = { cloud: "PURSER CLOUD", device: "CFO'S DEVICE", outside: "OUTSIDE CLOUDFLARE", bank: "THE BANK" };

/** Which layers share a trust zone, top to bottom: [zone, first index, last index]. */
function zoneRuns(): [Layer["zone"], number, number][] {
  const runs: [Layer["zone"], number, number][] = [];
  LAYERS.forEach((l, i) => { const r = runs[runs.length - 1]; if (r && r[0] === l.zone) r[2] = i; else runs.push([l.zone, i, i]); });
  return runs;
}

function legend(c: Pal, x: number, y: number, wrapAt: number): { svg: string; h: number } {
  let out = txt(x, y + 14, "STATUS", { size: 10.5, weight: 700, fill: c.faint, font: MONO, ls: 1.6 });
  let cx = x + 76, cy = y;
  for (const s of Object.keys(STATUS) as Status[]) { out += pill(c, cx, cy, s, s === "integrated" ? 166 : s === "progress" ? 106 : 80); cx += (s === "integrated" ? 166 : s === "progress" ? 106 : 80) + 10; }
  cy += 34; cx = x + 76;
  out += txt(x, cy + 14, "FAMILY", { size: 10.5, weight: 700, fill: c.faint, font: MONO, ls: 1.6 });
  for (const f of Object.keys(FAMILY) as Family[]) {
    const label = FAMILY[f].label, algs = f === "lattice" ? "ML-DSA · ML-KEM" : f === "hash" ? "SLH-DSA · SHA-256" : f === "code" ? "HQC · McEliece" : "Ed25519 · ES256 · X25519";
    const w = 18 + label.length * 8.6 + 12 + algs.length * 7.2 + 26;
    if (cx + w > wrapAt) { cx = x + 76; cy += 28; }
    out += `<rect x="${cx}" y="${cy + 5}" width="10" height="10" rx="2.5" fill="${c.family[f]}"/>` +
      `<text x="${cx + 18}" y="${cy + 14.5}" font-size="13" font-weight="700" fill="${c.title}">${esc(label)}<tspan dx="10" class="m" font-size="11" font-weight="500" fill="${c.sub}">${esc(algs)}</tspan></text>`;
    cx += w;
  }
  return { svg: out, h: cy + 22 - y };
}

function label(): string {
  return `The trust architecture of an agentic payment, from an AI proposal to the bank, as of ${AS_OF}. ` +
    LAYERS.map((l) => `${l.n}, ${l.name} (${l.role}): ` + l.items.map((i) => `${i.text}, ${STATUS[i.status].label.toLowerCase()}`).join("; ") +
      `. Cryptography: ${l.crypto.map((k) => `${k.alg} (${FAMILY[k.family].label.toLowerCase()}, ${STATUS[k.status].label.toLowerCase()})`).join(", ")}.`).join(" ") +
    " Test money only. Nothing here is quantum-proof.";
}

const frame = (c: Pal, w: number, h: number, body: string, dur: number, rows: number, f: (i: number) => number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" ${FONT_ATTR} font-weight="500" role="img" aria-label="${esc(label())}">
${css(c, dur, rows, f)}
${defs(c)}
${pillDefs()}
<rect width="${w}" height="${h}" rx="28" fill="url(#bg)"/>
<rect width="${w}" height="${h}" rx="28" fill="url(#dots)"/>
<ellipse class="br" cx="${w * 0.86}" cy="${h * 0.06}" rx="${w * 0.42}" ry="${h * 0.22}" fill="url(#ga)"/>
<ellipse class="br" cx="${w * 0.08}" cy="${h * 0.96}" rx="${w * 0.4}" ry="${h * 0.18}" fill="url(#gb)"/>
${body}
<rect x=".7" y=".7" width="${w - 1.4}" height="${h - 1.4}" rx="27.3" fill="none" stroke="${c.cardLine}" stroke-width="1.4"/>
</svg>
`;

/** The page-wide picture: 1600 wide, a row per layer, the trust zones on the right. */
export function wideSvg(theme: Theme): string {
  const c = PAL[theme], W = 1600, X0 = 56;
  let b = lockup(c, X0, 44, 40);
  b += txt(W - X0, 70, `TRUST ARCHITECTURE · ${AS_OF.toUpperCase()}`, { size: 12, weight: 700, fill: c.accent, font: MONO, ls: 2, anchor: "end" });
  b += txt(X0, 150, "From an AI proposal to the bank: seven layers, each with its own keys", { size: 34, weight: 700, fill: c.title, ls: -0.8 });
  b += txt(X0, 184, "Every layer re-checks the one before it. The cryptographic families each layer signs with, and the honest status of each part.", { size: 16, weight: 450, fill: c.sub });
  const lg = legend(c, X0, 212, W - X0);
  b += lg.svg;
  const TOP = 212 + lg.h + 50, RH = 108, GAP = 14, SX = 86, CX = 124, CW = 1340;
  const cy = (i: number) => TOP + i * (RH + GAP) + RH / 2;
  const head = (x: number, s: string) => txt(x, TOP - 14, s, { size: 10.5, weight: 700, fill: c.faint, font: MONO, ls: 1.6 });
  b += head(CX + 22, "LAYER") + head(CX + 430, "WHAT HOLDS, AND ITS STATUS") + head(CX + CW - 214, "CRYPTOGRAPHY · STATUS");
  const y0 = cy(0), y1 = cy(LAYERS.length - 1);
  b += `<path d="M${SX} ${y0} V${y1}" stroke="url(#sp)" stroke-width="2" opacity=".35"/><path class="flow" d="M${SX} ${y0} V${y1}" stroke="url(#sp)" stroke-width="2"/>`;
  LAYERS.forEach((l, i) => {
    const y = TOP + i * (RH + GAP), m = cy(i);
    b += `<g filter="url(#sh)"><rect x="${CX}" y="${y}" width="${CW}" height="${RH}" rx="18" fill="url(#cd)" stroke="${c.cardLine}"/></g>`;
    b += `<path d="M${CX + 18} ${y + 0.8} H${CX + CW - 18}" stroke="${c.cardTop}" stroke-width="1"/>`;
    b += `<rect class="hl d${i}" x="${CX}" y="${y}" width="${CW}" height="${RH}" rx="18" fill="url(#hg)" stroke="url(#sp)" stroke-width="1.4"/>`;
    // the spine's node
    b += `<circle cx="${SX}" cy="${m}" r="17" fill="${c.bg1}" stroke="url(#sp)" stroke-width="2" class="nd d${i}"/>` +
      txt(SX, m + 4.5, String(l.n), { size: 13, weight: 700, fill: c.title, font: MONO, anchor: "middle" });
    // column A: the layer
    b += iconTile(c, l.icon, CX + 22, m - 24, 48);
    b += txt(CX + 86, m - 4, l.name, { size: 19, weight: 700, fill: c.title, ls: -0.2 });
    b += txt(CX + 86, m + 19, l.role, { size: 13.2, weight: 500, fill: c.sub });
    // column B: what holds, each with its status
    const BX = CX + 430;
    b += `<path d="M${BX - 22} ${y + 18} V${y + RH - 18}" stroke="${c.cardLine}"/>`;
    l.items.forEach((it, k) => {
      const ly = m - 30 + k * 30 - 10;
      b += pill(c, BX, ly, it.status, 166) + txt(BX + 180, ly + 14.5, it.text, { size: 13.6, weight: 500, fill: it.status === "planned" ? c.sub : c.title });
    });
    // column C: the cryptography
    const KX = CX + CW - 214;
    b += `<path d="M${KX - 20} ${y + 18} V${y + RH - 18}" stroke="${c.cardLine}"/>`;
    const n = l.crypto.length, top = m - (n * 26 + (n - 1) * 6) / 2;
    l.crypto.forEach((k, j) => { b += chip(c, KX, top + j * 32, k.alg, k.family, k.status); });
  });
  // trust zones
  const ZX = CX + CW + 26;
  for (const [z, a, e] of zoneRuns()) {
    const ya = TOP + a * (RH + GAP) + 8, ye = TOP + e * (RH + GAP) + RH - 8, mid = (ya + ye) / 2;
    b += `<path d="M${ZX - 6} ${ya} H${ZX} V${ye} H${ZX - 6}" fill="none" stroke="${c.zone}" stroke-width="1.4"/>`;
    b += `<text transform="translate(${ZX + 22} ${mid}) rotate(90)" text-anchor="middle" class="m" font-size="10.5" font-weight="700" letter-spacing="1.6" fill="${c.zone}">${esc(ZONES[z])}</text>`;
  }
  b += `<circle class="pkt" r="13" fill="url(#pg)" style="offset-path:path('M${SX} ${y0} V${y1}')"/><circle class="pkt" r="4.2" fill="#ffffff" style="offset-path:path('M${SX} ${y0} V${y1}')"/>`;
  const FY = y1 + RH / 2 + 46;
  b += txt(X0, FY, "Test money only: Airwallex sandbox and Alta testnet. Nothing here is quantum-proof; each statement is drawn from scripts/security-visuals/status.ts and its source.", { size: 13, weight: 500, fill: c.faint });
  return frame(c, W, FY + 30, b, 8.4, LAYERS.length, (i) => i / (LAYERS.length - 1));
}

/** Words into lines of at most `max` characters. */
export function wrap(s: string, max: number): string[] {
  const out: string[] = []; let cur = "";
  for (const w of s.split(" ")) { if (cur && (cur + " " + w).length > max) { out.push(cur); cur = w; } else cur = cur ? cur + " " + w : w; }
  if (cur) out.push(cur);
  return out;
}

/** The phone-width picture: 640 wide (as the repository's page pictures), one card per layer, the chips under it. */
export function tallSvg(theme: Theme): string {
  const c = PAL[theme], W = 640, X0 = 32;
  let b = lockup(c, X0, 34, 34);
  b += txt(X0, 112, `TRUST ARCHITECTURE · ${AS_OF.toUpperCase()}`, { size: 11, weight: 700, fill: c.accent, font: MONO, ls: 1.6 });
  b += txt(X0, 148, "From an AI proposal to the bank:", { size: 25, weight: 700, fill: c.title, ls: -0.6 });
  b += txt(X0, 180, "seven layers, each with its own keys", { size: 25, weight: 700, fill: c.title, ls: -0.6 });
  const lg = legend(c, X0, 204, W - X0);
  b += lg.svg;
  const TOP = 204 + lg.h + 30, SX = 40, CX = 66, CW = W - CX - 24, GAP = 16, IX = CX + 18, TX = IX + 176, MAXC = 44;
  const lines = (l: Layer) => l.items.map((it) => wrap(it.text, MAXC));
  const itemsH = (l: Layer) => lines(l).reduce((a, ls) => a + Math.max(1, ls.length) * 19 + 12, 0);
  const chipRows = (l: Layer) => Math.ceil(l.crypto.length / 3);
  const hOf = (l: Layer) => 78 + itemsH(l) + 14 + chipRows(l) * 34 + 10;
  const ys: number[] = []; let y = TOP;
  for (const l of LAYERS) { ys.push(y); y += hOf(l) + GAP; }
  const cyOf = (i: number) => ys[i]! + 40;
  const y0 = cyOf(0), y1 = cyOf(LAYERS.length - 1);
  b += `<path d="M${SX} ${y0} V${y1}" stroke="url(#sp)" stroke-width="2" opacity=".35"/><path class="flow" d="M${SX} ${y0} V${y1}" stroke="url(#sp)" stroke-width="2"/>`;
  LAYERS.forEach((l, i) => {
    const yy = ys[i]!, h = hOf(l), m = cyOf(i);
    b += `<g filter="url(#sh)"><rect x="${CX}" y="${yy}" width="${CW}" height="${h}" rx="16" fill="url(#cd)" stroke="${c.cardLine}"/></g>`;
    b += `<rect class="hl d${i}" x="${CX}" y="${yy}" width="${CW}" height="${h}" rx="16" fill="url(#hg)" stroke="url(#sp)" stroke-width="1.4"/>`;
    b += `<circle cx="${SX}" cy="${m}" r="13" fill="${c.bg1}" stroke="url(#sp)" stroke-width="2" class="nd d${i}"/>` + txt(SX, m + 4.2, String(l.n), { size: 12, weight: 700, fill: c.title, font: MONO, anchor: "middle" });
    b += iconTile(c, l.icon, IX, yy + 18, 42);
    b += txt(IX + 56, yy + 37, l.name, { size: 17.5, weight: 700, fill: c.title, ls: -0.2 });
    b += txt(IX + 56, yy + 58, l.role, { size: 12.6, weight: 500, fill: c.sub });
    b += txt(CX + CW - 16, yy + 26, ZONES[l.zone], { size: 9, weight: 700, fill: c.zone, font: MONO, ls: 1.2, anchor: "end" });
    let ly = yy + 78;
    lines(l).forEach((ls, k) => {
      const it = l.items[k]!;
      b += pill(c, IX, ly, it.status, 162);
      ls.forEach((t, j) => { b += txt(TX, ly + 14.5 + j * 19, t, { size: 13.4, weight: 500, fill: it.status === "planned" ? c.sub : c.title }); });
      ly += Math.max(1, ls.length) * 19 + 12;
    });
    b += `<path d="M${IX} ${ly + 2} H${CX + CW - 18}" stroke="${c.cardLine}"/>`;
    l.crypto.forEach((k, j) => { b += chip(c, IX + (j % 3) * 172, ly + 14 + Math.floor(j / 3) * 34, k.alg, k.family, k.status, 164, 10.4); });
  });
  b += `<circle class="pkt" r="11" fill="url(#pg)" style="offset-path:path('M${SX} ${y0} V${y1}')"/><circle class="pkt" r="3.8" fill="#ffffff" style="offset-path:path('M${SX} ${y0} V${y1}')"/>`;
  const FY = y - GAP + 36;
  b += txt(X0, FY, "Test money only: Airwallex sandbox and Alta testnet.", { size: 12.5, weight: 500, fill: c.faint });
  b += txt(X0, FY + 19, "Nothing here is quantum-proof. Source: scripts/security-visuals/status.ts", { size: 12.5, weight: 500, fill: c.faint });
  return frame(c, W, FY + 42, b, 8.4, LAYERS.length, (i) => (cyOf(i) - y0) / (y1 - y0));
}

export const FILES = {
  wide: (t: Theme) => `trust-architecture-${t}.svg`,
  tall: (t: Theme) => `trust-architecture-tall-${t}.svg`,
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const t of ["dark", "light"] as const) for (const [kind, draw] of [["wide", wideSvg], ["tall", tallSvg]] as const) {
    const svg = draw(t), file = FILES[kind](t), bad = svgRules(svg, 200_000);
    writeFileSync(join(OUT_DIR, file), svg);
    console.log(`${file}: ${(Buffer.byteLength(svg) / 1024).toFixed(1)} KB${bad.length ? "  ✗ " + bad.join("; ") : ""}`);
    if (bad.length) process.exitCode = 1;
  }
}
