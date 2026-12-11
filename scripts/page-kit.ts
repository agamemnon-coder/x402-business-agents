// Shared drawing kit for the documentation's pictures (11 Dec 2026: the dark palette navy with light blue, as the site;
// 2 December 2026, owner: every page in the README's contents
// "strakker, betere visuals, architectuur, animerend", with badges). One palette (the site's colours, dark and light),
// one frame, one set of line icons, one animation stylesheet that prefers-reduced-motion stops, and the centred page
// header (mark, title, one sentence, badges, jump links) that docs/mcp.md opened with. GitHub shows the pictures in an
// <img>, so: no script, nothing loaded from outside, CSS animation only. scripts/docs-hero-svg.ts and the page pictures
// under scripts/page-heroes/ draw with it; test/page-kit.test.ts holds the rules every picture keeps (svgRules).
import { posix } from "node:path";

export type Theme = "dark" | "light";
export const C = {
  dark: { bg: "#020814", bg2: "#061128", card: "#081530", card2: "#0c1c3c", line: "rgba(124,196,255,.16)", title: "#edf3ff", sub: "#a8b7d4", faint: "#8494b8", accent: "#7cc4ff", ok: "#3ccf82", okSoft: "rgba(60,207,130,.12)", bad: "#ff6b70", badSoft: "rgba(255,107,112,.10)", glow: "#5fb1ff", glowOp: ".30", chip: "rgba(124,196,255,.10)", chipLine: "rgba(124,196,255,.28)", grid: "rgba(124,196,255,.07)", shadow: ".45" },
  light: { bg: "#f8f9fc", bg2: "#eef3ff", card: "#ffffff", card2: "#f6f9ff", line: "rgba(14,11,26,.10)", title: "#0b1020", sub: "#4d5670", faint: "#7a8299", accent: "#2469db", ok: "#0b7d43", okSoft: "rgba(11,125,67,.08)", bad: "#c5363c", badSoft: "rgba(197,54,60,.07)", glow: "#2469db", glowOp: ".14", chip: "rgba(36,105,219,.07)", chipLine: "rgba(36,105,219,.25)", grid: "rgba(36,105,219,.05)", shadow: ".10" },
} as const;
export type Pal = (typeof C)[Theme];
export const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Helvetica,Arial,sans-serif";
export const MONO = "ui-monospace,SFMono-Regular,Menlo,monospace";
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");


export const CSS = `<style>
.rail{stroke-dasharray:3 9;animation:dash 1.4s linear infinite}.pkt{animation:pkt 6s cubic-bezier(.45,0,.25,1) infinite}
.halo{animation:breathe 5s ease-in-out infinite}.lock{animation:breathe 2.6s ease-in-out infinite}
.ping{animation:ping 2.6s ease-out infinite;transform-box:fill-box;transform-origin:center}
.in{stroke-dasharray:2 8;animation:dash 1.2s linear infinite}
@keyframes dash{to{stroke-dashoffset:-24}}@keyframes breathe{0%,100%{opacity:.65}50%{opacity:1}}
@keyframes ping{0%{transform:scale(.6);opacity:.8}100%{transform:scale(1.9);opacity:0}}
@keyframes pkt{0%{offset-distance:0%;opacity:0}5%{opacity:1}92%{opacity:1}100%{offset-distance:100%;opacity:0}}
@media (prefers-reduced-motion: reduce){.rail,.pkt,.halo,.lock,.ping,.in{animation:none}.pkt,.ping{opacity:0}}
</style>`;

export const defs = (c: Pal) => `<defs>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.bg}"/><stop offset="1" stop-color="${c.bg2}"/></linearGradient>
<radialGradient id="h" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${c.glow}" stop-opacity="${c.glowOp}"/><stop offset="1" stop-color="${c.glow}" stop-opacity="0"/></radialGradient>
<linearGradient id="ic" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7fb0ff"/><stop offset="1" stop-color="#3a6fe0"/></linearGradient>
<linearGradient id="icg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5ee0a0"/><stop offset="1" stop-color="#14935a"/></linearGradient>
<linearGradient id="icr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8a8f"/><stop offset="1" stop-color="#c9353b"/></linearGradient>
<linearGradient id="rl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.accent}"/><stop offset=".62" stop-color="${c.accent}"/><stop offset="1" stop-color="${c.ok}"/></linearGradient>
<pattern id="gr" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="${c.grid}" stroke-width="1"/></pattern>
<filter id="sh" x="-10%" y="-10%" width="120%" height="140%"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000" flood-opacity="${c.shadow}"/></filter>
</defs>`;

/** Line icons in a 24 box, white on a gradient tile. */
export const ICON: Record<string, string> = {
  ai: "M12 3l1.8 4.7L18.5 9.5 13.8 11.3 12 16l-1.8-4.7L5.5 9.5l4.7-1.8z M18 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z",
  plug: "M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0z M12 16v5",
  shield: "M12 3l7 3v5c0 4.6-3 8-7 10-4-2-7-5.4-7-10V6z M9 12l2.2 2.2L15.5 10",
  face: "M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2 M9 10v1M15 10v1M12 10v3.5h-1M9.5 16.5c1.5 1 3.5 1 5 0",
  bank: "M3 9l9-5 9 5 M5 10v7M9.5 10v7M14.5 10v7M19 10v7 M3 20h18",
  api: "M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14",
  bolt: "M13 2L5 14h6l-1 8 8-12h-6z",
  flow: "M5 6h6v4H5zM13 14h6v4h-6z M8 10v4h8",
  chat: "M4 5h16v11H9l-5 4z",
  book: "M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z M8 7h8M8 11h6",
  doc: "M7 3h7l5 5v13H7z M14 3v5h5 M10 13h6M10 17h6",
  lock: "M6 11h12v9H6z M8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  log: "M5 4h14v16H5z M8 8h8M8 12h8M8 16h5",
};
export type Tone = "blue" | "green" | "red";
export const icon = (name: string, x: number, y: number, size = 40, tone: Tone = "blue") =>
  `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${(size * 0.28).toFixed(1)}" fill="url(#${tone === "green" ? "icg" : tone === "red" ? "icr" : "ic"})"/>` +
  `<g transform="translate(${(x + size * 0.2).toFixed(1)} ${(y + size * 0.2).toFixed(1)}) scale(${((size * 0.6) / 24).toFixed(3)})"><path d="${ICON[name]}" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></g>`;
export const frame = (c: Pal, w: number, h: number, label: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">
${CSS}
${defs(c)}
<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="24" fill="url(#bg)"/>
<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="24" fill="url(#gr)"/>
${body}
<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="24" fill="none" stroke="${c.line}" stroke-width="1.4"/>
</svg>
`;
export const eyebrow = (c: Pal, text: string, title: string) =>
  `<circle cx="34" cy="38" r="4" fill="${c.ok}"/><text x="46" y="43" font-family="${MONO}" font-size="13" font-weight="700" letter-spacing="2.5" fill="${c.accent}">${esc(text)}</text>` +
  `<text x="30" y="74" font-family="${FONT}" font-size="23" font-weight="800" letter-spacing="-.3" fill="${c.title}">${esc(title)}</text>`;


export const mono = (c: Pal, x: number, y: number, t: string, col: string, size = 13, weight = 500) => `<text x="${x}" y="${y}" font-family="${MONO}" font-size="${size}" font-weight="${weight}" fill="${col}">${esc(t)}</text>`;

/** A page picture's file: docs/assets/pages/<slug>-<theme>.svg. */
export const pageFile = (slug: string, theme: Theme) => `docs/assets/pages/${slug}-${theme}.svg`;

/** The <picture> a page shows (dark and light), its paths relative to the page's own folder. */
export function pagePicture(slug: string, fromDir: string, alt: string): string {
  const rel = (p: string) => posix.relative(fromDir, p);
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="${rel(pageFile(slug, "dark"))}"><img src="${rel(pageFile(slug, "light"))}" alt="${esc(alt)}" width="100%"></picture>`;
}

/** A shields.io badge, flat-square on the site's dark label colour; every badge must state a fact the repo holds. */
export function badge(label: string, message: string, color: string, alt: string, href: string): string {
  const q = (s: string) => encodeURIComponent(s.replace(/-/g, "--").replace(/_/g, "__").replace(/ /g, "_"));
  return `[![${alt}](https://img.shields.io/badge/${q(label)}-${q(message)}-${color}?style=flat-square&labelColor=1f2937)](${href})`;
}
export const CI_BADGE = "[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)";

/** The centred header docs/mcp.md opens with: the mark (linking the README), the title, one bold sentence, badges, jump links. */
export function pageHeader(page: string, title: string, sentence: string, badges: readonly string[], jumps: readonly [string, string][]): string {
  const dir = posix.dirname(page);
  const rel = (p: string) => posix.relative(dir, p) || p;
  return [
    '<div align="center">', "",
    `<a href="${rel("README.md")}"><picture><source media="(prefers-color-scheme: dark)" srcset="${rel("docs/assets/brand/purser-mark-dark.svg")}"><img src="${rel("docs/assets/brand/purser-mark.svg")}" alt="Purser" width="64" height="64"></picture></a>`, "",
    `# ${title}`, "", `**${sentence}**`, "", badges.join("&nbsp;"), "",
    jumps.map(([t, h]) => `[${t}](${h})`).join(" · "), "", "</div>",
  ].join("\n");
}

/** The rules every picture keeps; returns what it breaks (empty when it keeps them all). */
export function svgRules(svg: string, maxBytes = 16_384): string[] {
  const bad: string[] = [];
  if (!svg.startsWith("<svg ")) bad.push("does not start with <svg");
  if (/<script|on[a-z]+=|javascript:/i.test(svg)) bad.push("script or event handler");
  if (/(href|src)="(?!#)/.test(svg) || /url\((?!#)/.test(svg) || /@import/.test(svg)) bad.push("loads something from outside");
  if (!/@media \(prefers-reduced-motion: reduce\)/.test(svg)) bad.push("no prefers-reduced-motion");
  if (!/role="img" aria-label="[^"]{20,}"/.test(svg)) bad.push("no aria-label");
  if (Buffer.byteLength(svg) > maxBytes) bad.push(`over ${maxBytes} bytes`);
  for (const tag of svg.match(/<[a-zA-Z][^>]*>/g) ?? []) {
    const names = [...tag.matchAll(/\s([a-zA-Z:-]+)=/g)].map((m) => m[1]);
    if (new Set(names).size !== names.length) { bad.push(`duplicate attribute in ${tag.slice(0, 60)}`); break; }
  }
  return bad;
}

/** Text without HTML tags, for heading anchors: removes tags until none is left, then any stray angle bracket. */
export function stripTags(s: string): string {
  let prev: string;
  do { prev = s; s = s.replace(/<[^<>]*>/g, ""); } while (s !== prev);
  return s.replace(/[<>]/g, "");
}
