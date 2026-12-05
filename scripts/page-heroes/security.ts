// The Purser Security picture and brand files (4 December 2026, owner: "put the security page on our site, where the
// Purser logo turns into a shield, animated, with visuals; and also on our repo and README").
// - docs/assets/brand/purser-security-mark.svg and -dark.svg: Purser's tile and feather inside a gradient shield;
// - docs/assets/brand/purser-security-lockup.svg and -dark.svg: the mark, "Purser", a rule, "SECURITY";
// - docs/assets/pages/security-shield-light.svg and -dark.svg: the animated picture. Purser's mark appears, the feather
//   moves into the shield while the shield draws itself around it, a soft scan passes, then the four layers it names
//   come in one by one, each read from its record by src/redesign/securityHero.ts (securityLayers), and the line of what
//   is still classical. The same mark animates the hero of /security (src/redesign/security.ts).
// Drawn with the shared kit (scripts/page-kit.ts), 640 wide for a phone first, CSS animation only, standing still in its
// end state for a reader who asks for reduced motion. test/page-heroes-security.test.ts holds every file to what this
// script draws and every word of it to the records.
// `npx tsx scripts/page-heroes/security.ts` writes the files and puts the picture where PLACES says.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { C, esc, eyebrow, FONT, frame, icon, mono, pageFile, pagePicture, type Theme, type Tone } from "../page-kit.js";
import { COPPER, MARK_ART_CSS, MARK_ART_VARS, intentHybrid, lockupSvg, markArt, pqFacts, securityLayers, securityMarkSvg, type Layer, type PqFacts } from "../../src/redesign/securityHero.js";

export const SLUG = "security-shield";
export const SITE = "https://kit11.max-31b.workers.dev/security";
export const BRAND = {
  "docs/assets/brand/purser-security-mark.svg": () => securityMarkSvg("light"),
  "docs/assets/brand/purser-security-mark-dark.svg": () => securityMarkSvg("dark"),
  "docs/assets/brand/purser-security-lockup.svg": () => lockupSvg("light"),
  "docs/assets/brand/purser-security-lockup-dark.svg": () => lockupSvg("dark"),
} as const;

/** When each layer comes in (s): the lockup under the mark as the shield closes, then the four layers one by one. */
const DELAYS = [2.5, 2.8, 3.1, 3.4, 1.9];
const ICON: Record<string, string> = { passkey: "face", hybrid: "shield", tls: "lock", cbom: "log" };
const TONE: Record<Layer["tone"], Tone> = { classical: "red", pq: "green", record: "blue" };

/** The title and the honest line under the picture, from the facts. */
export const TITLE = "Passkey on the terms, hybrid on the record";
// Since 4 Dec 2026 a money row's intent is hybrid (post-quantum.md's table): only the passkeys are still classical.
export const classicalLine = (f: PqFacts) => (intentHybrid(f) ? `Still classical: passkeys (${f.passkey}); a money row's intent is now hybrid.` : `Still classical: passkeys (${f.passkey}) and a money row's intent (${f.intent}).`);
export const FOOT = "Nothing here is quantum-proof · test money only";

/** The words the picture says to a screen reader. */
export function alt(f: PqFacts = pqFacts()): string {
  const l = securityLayers(f);
  return `Purser Security: Purser's mark turns into a shield, the feather inside it; then four layers: ${l.map((x) => `${x.title} (${x.line})`).join("; ")}. ${classicalLine(f)} ${FOOT.replace(" · test", ". Test")}. (animated)`;
}
/** The short alt text the pages use for the <img>. */
export const ALT = "Purser Security: Purser's mark turns into a shield around the feather; then four layers: the passkey over the exact terms, hybrid ML-DSA signatures on the audit record, ML-KEM TLS on both public hosts, and the crypto inventory; passkeys still classical (animated)";

/** The animated picture, dark or light. */
export function shieldSvg(theme: Theme, f: PqFacts = pqFacts()): string {
  const c = C[theme], layers = securityLayers(f), copper = COPPER[theme];
  // The mark: a 200-unit box at 0.9, its centre at (AX, AY); four cards on the right, the ring's nodes wired to them.
  const K = 0.9, AX = 30 + 100 * K, AY = 248, CX = 238, CW = 372, CH = 64, GAP = 12, TOP = 104;
  const cardY = (i: number) => TOP + i * (CH + GAP);
  const cards = layers.map((l, i) => {
    const y = cardY(i), deg = [-62, -22, 22, 62][i]!, r = (deg * Math.PI) / 180;
    const nx = AX + 94 * K * Math.cos(r), ny = AY + 94 * K * Math.sin(r), ty = y + CH / 2;
    const wire = `<path class="sxw sxl${i + 1}" d="M${nx.toFixed(1)} ${ny.toFixed(1)} C${(nx + 28).toFixed(1)} ${ny.toFixed(1)} ${CX - 26} ${ty} ${CX} ${ty}" fill="none" stroke="${copper}" stroke-width="1.4"/>`;
    return `${wire}<g class="sxl sxl${i + 1}">` +
      `<rect x="${CX}" y="${y}" width="${CW}" height="${CH}" rx="16" fill="${c.card}" stroke="${l.tone === "classical" ? copper : c.line}" stroke-opacity="${l.tone === "classical" ? 0.55 : 1}" stroke-width="1.3"/>` +
      icon(ICON[l.key]!, CX + 14, y + 14, 36, TONE[l.tone]) +
      `<text x="${CX + 64}" y="${y + 28}" font-family="${FONT}" font-size="16.5" font-weight="800" fill="${c.title}">${esc(l.title)}</text>` +
      mono(c, CX + 64, y + 48, l.line, l.tone === "classical" ? copper : l.tone === "pq" ? c.ok : c.accent, 12, 600) +
      `<circle cx="${CX}" cy="${ty}" r="3.4" fill="${copper}"/></g>`;
  }).join("\n");
  const end = cardY(layers.length - 1) + CH;
  const lock = `<g class="sxl sxl5"><text x="${AX - 4}" y="${AY + 128}" text-anchor="end" font-family="${FONT}" font-size="19" font-weight="800" letter-spacing="-.3" fill="${c.title}">Purser</text>` +
    `<rect x="${AX + 4}" y="${AY + 112}" width="1.4" height="20" fill="${c.sub}" opacity=".5"/>` +
    `<text x="${AX + 13}" y="${AY + 127}" font-family="${FONT}" font-size="11" font-weight="800" letter-spacing="3.2" fill="${theme === "dark" ? "#a8c6ff" : "#2469db"}">SECURITY</text></g>`;
  const body = `<style>
:root { ${MARK_ART_VARS[theme]} }
${MARK_ART_CSS}
.sxl { animation: sxl-in .7s cubic-bezier(.2,.7,.2,1) both; }
.sxw { opacity: .55; stroke-dasharray: 2 6; animation: sxw-in .7s cubic-bezier(.2,.7,.2,1) both, dash 1.4s linear infinite; }
${DELAYS.map((d, i) => `.sxl${i + 1} { animation-delay: ${d}s; } .sxw.sxl${i + 1} { animation-delay: ${d}s, 0s; }`).join("\n")}
@keyframes sxl-in { from { opacity: 0; transform: translateX(10px); } }
@keyframes sxw-in { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .sxl, .sxw { animation: none; } }
</style>
${eyebrow(c, "PURSER · SECURITY", TITLE)}
<g transform="translate(${AX - 100 * K} ${AY - 100 * K}) scale(${K})">${markArt("sxa")}</g>
${cards}
${lock}
<text x="30" y="${end + 50}" font-family="${FONT}" font-size="13.5" font-weight="700" fill="${copper}">${esc(classicalLine(f))}</text>
<text x="30" y="${end + 72}" font-family="${FONT}" font-size="13" fill="${c.sub}">${esc(FOOT)}</text>`;
  return frame(c, 640, end + 96, alt(f), body);
}

export function securitySvgs(): Record<string, string> {
  const f = pqFacts(), out: Record<string, string> = {};
  for (const t of ["dark", "light"] as const) out[pageFile(SLUG, t)] = shieldSvg(t, f);
  for (const [file, draw] of Object.entries(BRAND)) out[file] = draw();
  return out;
}

/** The picture as a page shows it; on the README, a link to /security around it. */
export const picture = (page: string) => {
  const pic = pagePicture(SLUG, dirname(page), ALT);
  return page === "README.md" ? `<a href="${SITE}">${pic}</a>` : pic;
};
/** Where the picture goes: two lines under the line `after` (after a blank line). On the README, since 4 Dec 2026
 * (owner: Purser Security and post-quantum on the first screen), the Purser Security block under the badges; the
 * section "## Security and post-quantum" below keeps the trust globe and the architecture. Since 4 Dec 2026, later
 * (owner, screenshots of GitHub on a phone: the table's left column a narrow strip with a tiny shield, the text column
 * long and cramped), no table: the shield card full width, then the title line and the five points as Markdown, left
 * aligned in the centred top. Since 4 Dec 2026, later still (owner: too high under the pitch), the block under the
 * Contents list, after the demo and the 3 steps. The block starts at this comment, which GitHub does not show. */
export const README_SECURITY_START = "<!-- Purser Security: the shield card full width, then what is new (scripts/page-heroes/security.ts) -->";
/** The Purser Security block's last line on the README: the end of the left-aligned text under the shield. */
export const README_SECURITY_END = "</div>";
/** The Purser Security block's lines on the README, its first (README_SECURITY_START) to its last line. */
export function readmeSecurityBlock(md: string): string[] {
  const lines = md.split("\n"), start = lines.indexOf(README_SECURITY_START), end = lines.indexOf(README_SECURITY_END, start);
  if (start < 0 || end < 0) throw new Error("README.md has no Purser Security block");
  return lines.slice(start, end + 1);
}
export const PLACES: readonly { page: string; after: string }[] = [
  { page: "README.md", after: README_SECURITY_START },
  { page: "docs/security/README.md", after: "</div>" },
];

/** Puts the picture two lines under `after`, or replaces the one there; the page unchanged otherwise. */
export function place(md: string, page: string, after: string): string {
  const lines = md.split("\n"), at = lines.indexOf(after);
  if (at < 0) throw new Error(`${page} has no line ${after}`);
  const pic = picture(page);
  if (lines[at + 1] === "" && lines[at + 2]?.includes(`${SLUG}-light.svg`)) lines[at + 2] = pic;
  else lines.splice(at + 1, 0, "", pic);
  return lines.join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [f, s] of Object.entries(securitySvgs())) {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, s);
    console.log(`${f}: ${Buffer.byteLength(s)} bytes`);
  }
  for (const p of PLACES) writeFileSync(p.page, place(readFileSync(p.page, "utf8"), p.page, p.after));
}
