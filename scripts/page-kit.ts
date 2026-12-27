// Shared drawing kit for the documentation's pictures. Since 22 Dec 2026 in the site's look (the owner: "also do the
// readme since this is in the old style"): paper and ink, teal for what is signed or checked, red for a refusal only, flat
// cards with 12 px corners, Mona Sans, and in the corner the empty rings of Home's unsigned payment. Before that, navy.
// One palette (the site's colours, dark and light: src/ui/siteLook.ts), one frame, one set of line icons, one animation
// stylesheet that prefers-reduced-motion stops, and the centred page header (mark, title, one sentence, badges, jump
// links) that docs/mcp.md opened with. GitHub shows the pictures in an <img>, so: no script, nothing loaded from
// outside, CSS animation only, and the words are outlines (scripts/mona.ts): dress() turns a drawn picture's <text> into
// them. scripts/docs-hero-svg.ts and the page pictures under scripts/page-heroes/ draw with it; test/page-kit.test.ts
// holds the rules every picture keeps (svgRules). `npm run pages` draws them all again.
import { posix } from "node:path";
import { BADGE_INK, badgeColour, CI_SHIELD } from "../src/ui/badgeLook.js";
import { ownBadges } from "../src/ui/ownBadges.js";
import { outline } from "./mona.js";

export type Theme = "dark" | "light";
export const C = {
  dark: { bg: "#07121d", bg2: "#07121d", card: "#0e1f2f", card2: "#07121d", line: "#24394d", title: "#eef4f6", sub: "#a5b8c5", faint: "#8fa5b4", accent: "#b9cbd6", ok: "#3fd0bf", okSoft: "rgba(63,208,191,.12)", bad: "#ff7a52", badSoft: "rgba(255,122,82,.10)", chip: "#0e1f2f", chipLine: "#24394d", ink: "#24394d", teal: "#0b7a72", red: "#c9431c" },
  light: { bg: "#eef3f4", bg2: "#eef3f4", card: "#ffffff", card2: "#eef3f4", line: "#c5d1d6", title: "#0b1c2c", sub: "#46596a", faint: "#566a7a", accent: "#33485a", ok: "#00706a", okSoft: "rgba(0,127,120,.08)", bad: "#c42f08", badSoft: "rgba(196,47,8,.07)", chip: "#ffffff", chipLine: "#c5d1d6", ink: "#0b1c2c", teal: "#007f78", red: "#c42f08" },
} as const;
export type Pal = (typeof C)[Theme];
/** The faces a picture is written in; dress() draws both in Mona Sans. */
export const FONT = "'Mona Sans',sans-serif";
export const MONO = "monospace";
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");


export const CSS = `<style>
.rail{stroke-dasharray:2 10;animation:dash 2.4s linear infinite}.pkt{animation:pkt 8s cubic-bezier(.45,0,.25,1) infinite}
.lock{animation:breathe 4s ease-in-out infinite}.in{stroke-dasharray:2 8;animation:dash 2.4s linear infinite}
@keyframes dash{to{stroke-dashoffset:-24}}@keyframes breathe{0%,100%{opacity:.65}50%{opacity:1}}
@keyframes pkt{0%{offset-distance:0%;opacity:0}5%{opacity:1}92%{opacity:1}100%{offset-distance:100%;opacity:0}}
@media (prefers-reduced-motion: reduce){.rail,.pkt,.lock,.in{animation:none}.pkt{opacity:0}}
</style>`;

export const defs = (c: Pal) => `<defs>
<linearGradient id="rl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.accent}"/><stop offset="1" stop-color="${c.ok}"/></linearGradient>
</defs>`;

/** Home's empty rings, from the top right corner: a payment nobody has signed yet has no pattern. */
export const corner = (c: Pal, w: number) => `<g fill="none" stroke="${c.line}" stroke-width=".8" opacity=".7">${Array.from({ length: 11 }, (_, i) => `<circle cx="${w - 8}" cy="0" r="${44 + i * 8}"/>`).join("")}</g>`;

/**
 * A drawn picture in the site's look: corners of 12 px (a pill stays a pill), no shadow, no glow, no pulse, and its words
 * as outlines of Mona Sans. Every picture passes here, so a page's own script has no look of its own to keep up.
 */
export function dress(svg: string): string {
  return outline(svg
    .replace(/ filter="url\(#sh\)"/g, "")
    .replace(/<(?:ellipse|circle)\b[^>]*class="(?:halo|ping)"[^>]*\/>/g, "")
    .replace(/<rect\b[^>]*>/g, (r) => {
      const rx = Number(/\brx="([\d.]+)"/.exec(r)?.[1] ?? 0), h = Number(/\bheight="([\d.]+)"/.exec(r)?.[1] ?? 0);
      return rx > 12 && rx < h / 2 - 1 ? r.replace(/\brx="[\d.]+"/, 'rx="12"') : r;
    }));
}

/** The feather of Purser's mark, in a 24 box (docs/assets/brand/purser-mark.svg's own path). */
export const FEATHER = "M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z M16 8 2 22 M17.5 15H9M20.2 10.5h-6.7";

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
/** An icon on a flat tile: ink for a step, teal ("green") for what is signed or checked, red for a refusal. */
export const icon = (name: string, x: number, y: number, size = 40, tone: Tone = "blue") =>
  `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${Math.min(12, size * 0.26).toFixed(1)}" fill="var(--${tone === "green" ? "teal" : tone === "red" ? "red" : "ink"})"/>` +
  `<g transform="translate(${(x + size * 0.22).toFixed(1)} ${(y + size * 0.22).toFixed(1)}) scale(${((size * 0.56) / 24).toFixed(3)})"><path d="${ICON[name]}" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></g>`;
export const frame = (c: Pal, w: number, h: number, label: string, body: string) =>
  dress(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">
${CSS}
${defs(c)}
<clipPath id="fr"><rect width="${w}" height="${h}" rx="12"/></clipPath>
<rect width="${w}" height="${h}" rx="12" fill="${c.bg}"/>
<g clip-path="url(#fr)">${corner(c, w)}</g>
${body}
<rect x=".6" y=".6" width="${w - 1.2}" height="${h - 1.2}" rx="11.4" fill="none" stroke="${c.line}" stroke-width="1.2"/>
</svg>
`.replaceAll("var(--ink)", c.ink).replaceAll("var(--teal)", c.teal).replaceAll("var(--red)", c.red));
export const eyebrow = (c: Pal, text: string, title: string) =>
  `<text x="30" y="42" font-family="${FONT}" font-size="14" letter-spacing="1" fill="${c.sub}">${esc(text)}</text>` +
  `<text x="30" y="75" font-family="${FONT}" font-size="26" font-weight="800" fill="${c.title}">${esc(title)}</text>`;


export const mono = (c: Pal, x: number, y: number, t: string, col: string, size = 13, weight = 500) => `<text x="${x}" y="${y}" font-family="${MONO}" font-size="${size}" font-weight="${weight}" fill="${col}">${esc(t)}</text>`;

/** A page picture's file: docs/assets/pages/<slug>-<theme>.svg. */
export const pageFile = (slug: string, theme: Theme) => `docs/assets/pages/${slug}-${theme}.svg`;

/** The <picture> a page shows (dark and light), its paths relative to the page's own folder. */
export function pagePicture(slug: string, fromDir: string, alt: string): string {
  const rel = (p: string) => posix.relative(fromDir, p);
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="${rel(pageFile(slug, "dark"))}"><img src="${rel(pageFile(slug, "light"))}" alt="${esc(alt)}" width="100%"></picture>`;
}

/** A badge in shields.io's notation, flat-square on the site's dark label colour (pageHeader turns it into our own picture, src/ui/ownBadges.ts); every badge must state a fact the repo holds. */
export function badge(label: string, message: string, color: string, alt: string, href: string): string {
  const q = (s: string) => encodeURIComponent(s.replace(/-/g, "--").replace(/_/g, "__").replace(/ /g, "_"));
  return `[![${alt}](https://img.shields.io/badge/${q(label)}-${q(message)}-${badgeColour(color)}?style=flat-square&labelColor=${BADGE_INK})](${href})`;
}
export const CI_BADGE = `[![CI](${CI_SHIELD})](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)`;

/** The centred header docs/mcp.md opens with: the mark (linking the README), the title, one bold sentence, badges, jump links. */
export function pageHeader(page: string, title: string, sentence: string, badges: readonly string[], jumps: readonly [string, string][]): string {
  const dir = posix.dirname(page);
  const rel = (p: string) => posix.relative(dir, p) || p;
  return ownBadges([
    '<div align="center">', "",
    `<a href="${rel("README.md")}"><picture><source media="(prefers-color-scheme: dark)" srcset="${rel("docs/assets/brand/purser-mark-dark.svg")}"><img src="${rel("docs/assets/brand/purser-mark.svg")}" alt="Purser" width="64" height="64"></picture></a>`, "",
    `# ${title}`, "", `**${sentence}**`, "", badges.join("&nbsp;"), "",
    jumps.map(([t, h]) => `[${t}](${h})`).join(" · "), "", "</div>",
  ].join("\n"), page);
}

/** The rules every picture keeps; returns what it breaks (empty when it keeps them all). */
export function svgRules(svg: string, maxBytes = 65_536): string[] {
  const bad: string[] = [];
  if (!svg.startsWith("<svg ")) bad.push("does not start with <svg");
  if (/<script|on[a-z]+=|javascript:/i.test(svg)) bad.push("script or event handler");
  if (/(href|src)="(?!#)/.test(svg) || /url\((?!#)/.test(svg) || /@import/.test(svg)) bad.push("loads something from outside");
  if (/@keyframes|<animate/.test(svg) && !/@media \(prefers-reduced-motion: reduce\)/.test(svg)) bad.push("no prefers-reduced-motion");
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
