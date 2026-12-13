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
import { README_IN_FULL, readmeInFull } from "../readme-in-full.js";
import { C, esc, eyebrow, FONT, frame, icon, mono, pageFile, pagePicture, type Theme, type Tone } from "../page-kit.js";
import { cardsData } from "../../src/redesign/securityVisuals.js";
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
// 13 Dec 2026 (the owner: no green, no orange): every layer in Purser's blue; what is classical says so in its words.
const TONE: Record<Layer["tone"], Tone> = { classical: "blue", pq: "blue", record: "blue" };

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

/**
 * The picture, dark or light (5 Dec 2026, owner: the 640-wide card was too big and busy on the README): compact and
 * clean, the mark on the left and its four layers on the right in two columns, 1000 wide, about 250 px tall at
 * GitHub's 880. The same mark, layers, lines and honest line as before; no wires, no lockup (the eyebrow names it).
 */
function compactSvg(theme: Theme, f: PqFacts): string {
  const c = { ...C[theme], ok: C[theme].accent, okSoft: C[theme].chip } as unknown as Parameters<typeof frame>[0], layers = securityLayers(f), copper = COPPER[theme];
  const W = 1000, K = 0.62, TOP = 100, CH = 58, GAP = 10, X0 = 30 + 200 * K + 36, CW = (W - 30 - X0 - GAP) / 2;
  const gridH = 2 * CH + GAP, AX = 30 + 100 * K, AY = TOP + gridH / 2;
  const cards = layers.map((l, i) => {
    const col = i % 2, row = Math.floor(i / 2), x = X0 + col * (CW + GAP), y = TOP + row * (CH + GAP);
    return `<g class="sxl sxl${i + 1}">` +
      `<rect x="${x}" y="${y}" width="${CW}" height="${CH}" rx="14" fill="${c.card}" stroke="${l.tone === "classical" ? copper : c.line}" stroke-opacity="${l.tone === "classical" ? 0.55 : 1}" stroke-width="1.2"/>` +
      icon(ICON[l.key]!, x + 12, y + 13, 32, TONE[l.tone]) +
      `<text x="${x + 56}" y="${y + 25}" font-family="${FONT}" font-size="15.5" font-weight="500" fill="${c.title}">${esc(l.title)}</text>` +
      mono(c, x + 56, y + 44, l.line, l.tone === "classical" ? copper : c.accent, 11.5, 400) + `</g>`;
  }).join("\n");
  const FY = TOP + gridH + 34;
  const body = `<style>
:root { ${MARK_ART_VARS[theme]} }
${MARK_ART_CSS}
.sxl { animation: sxl-in .7s cubic-bezier(.2,.7,.2,1) both; }
${DELAYS.map((d, i) => `.sxl${i + 1} { animation-delay: ${d}s; }`).join("\n")}
@keyframes sxl-in { from { opacity: 0; transform: translateX(8px); } }
@media (prefers-reduced-motion: reduce) { .sxl, .sxw { animation: none; } }
</style>
${eyebrow(c, "PURSER · SECURITY", TITLE)}
<g transform="translate(${AX - 100 * K} ${AY - 100 * K}) scale(${K})">${markArt("sxa")}</g>
${cards}
<text x="30" y="${FY}" font-family="${FONT}" font-size="13" font-weight="400" fill="${copper}">${esc(classicalLine(f))}</text>
<text x="${W - 30}" y="${FY}" text-anchor="end" font-family="${FONT}" font-size="12.5" fill="${c.sub}">${esc(FOOT)}</text>`;
  return frame(c, W, FY + 24, alt(f), body);
}

/** The picture the README and docs/security/README.md show. */
export function shieldSvg(theme: Theme, f: PqFacts = pqFacts()): string {
  return compactSvg(theme, f);
}

/** The variant SECURITY.md shows (5 Dec 2026): the same compact picture. */
export const WIDE_SLUG = "security-shield-wide";
export function shieldWideSvg(theme: Theme, f: PqFacts = pqFacts()): string {
  return compactSvg(theme, f);
}

export function securitySvgs(): Record<string, string> {
  const f = pqFacts(), out: Record<string, string> = {};
  for (const t of ["dark", "light"] as const) out[pageFile(SLUG, t)] = shieldSvg(t, f);
  for (const t of ["dark", "light"] as const) out[pageFile(WIDE_SLUG, t)] = shieldWideSvg(t, f);
  for (const [file, draw] of Object.entries(BRAND)) out[file] = draw();
  return out;
}

/** The picture as a page shows it; in the README's block (docs/readme-in-full.md since 13 Dec 2026), a link to /security around it. */
export const picture = (page: string) => {
  const pic = pagePicture(SLUG, dirname(page), ALT);
  return page === README_IN_FULL ? `<a href="${SITE}">${pic}</a>` : pic;
};
/** Where the picture goes: two lines under the line `after` (after a blank line). On the README, since 4 Dec 2026
 * (owner: Purser Security and post-quantum on the first screen), the Purser Security block under the badges; the
 * section "## Security and post-quantum" below keeps the trust globe and the architecture. Since 4 Dec 2026, later
 * (owner, screenshots of GitHub on a phone: the table's left column a narrow strip with a tiny shield, the text column
 * long and cramped), no table: the shield card full width, then the title line and the five points as Markdown, left
 * aligned in the centred top. Since 4 Dec 2026, later still (owner: too high under the pitch), the block under the
 * Contents list, after the demo and the 3 steps. Since 13 Dec 2026 (the README a two-minute front page) the block is in
 * docs/readme-in-full.md, with the rest of what the README said. The block starts at this comment, which GitHub does not show. */
export const README_SECURITY_START = "<!-- Purser Security: the shield card full width, then what is new (scripts/page-heroes/security.ts) -->";
/** The Purser Security block's last line on the README: the end of the left-aligned text under the shield. */
export const README_SECURITY_END = "</div>";
/** The Purser Security block's lines on the README, its first (README_SECURITY_START) to its last line. */
export function readmeSecurityBlock(md: string): string[] {
  const lines = md.split("\n"), start = lines.indexOf(README_SECURITY_START), end = lines.indexOf(README_SECURITY_END, start);
  if (start < 0 || end < 0) throw new Error(`${README_IN_FULL} has no Purser Security block`);
  return lines.slice(start, end + 1);
}
export const PLACES: readonly { page: string; after: string }[] = [
  { page: README_IN_FULL, after: README_SECURITY_START },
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

// ---------------------------------------------------------------- SECURITY.md's Purser Security section
// 5 Dec 2026 (owner, on PR #574: "still looks simple, and Purser Security is about security, not how to report a bug.
// The globe and the connect stuff is cool"): SECURITY.md opens with Purser Security itself, drawn from what is
// committed: the wide shield (WIDE_SLUG), the README's figures line (checked against its records by
// test/page-heroes-security.test.ts), the trust globe with its statuses (status.json), the trust architecture and the six
// layer cards (cards-data.js), each card linking its doc. This script writes the block between the two markers.
export const SECURITY_MD = "SECURITY.md";
export const SECURITY_MD_START = "<!-- Purser Security: the wide shield, the figures, the globe, the architecture, the six cards (scripts/page-heroes/security.ts) -->";
export const SECURITY_MD_END = "<!-- /Purser Security -->";
/** Each card's doc: where what the card says is written out (status.ts's sources for its statements). */
export const CARD_DOCS: Record<string, string> = {
  passkeys: "docs/security/pq-passkey.md",
  families: "docs/security/post-quantum.md#families-beyond-ml-kem-ml-dsa-and-slh-dsa",
  notaries: "docs/security/approval-notary.md",
  transparency: "docs/transparency/README.md",
  ai: "docs/security/agent-separation.md",
  appliance: "docs/security/appliance.md",
};
const CARD_FILE = (n: number, id: string) => `docs/assets/security/cards/purser-security-${String(n).padStart(2, "0")}-${id}.png`;

/** The README's <img> or <picture> for a file, by its path: its alt text, so both pages say the same. */
function readmeAlt(readme: string, file: string): string {
  const m = new RegExp(`src="${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" alt="([^"]+)"`).exec(readme);
  if (!m) throw new Error(`${README_IN_FULL} shows no ${file}`);
  return m[1]!;
}

/** The globe's statuses, as the legend under it: each status's label and the nodes that have it (status.json). */
export function globeLegend(text: string = readFileSync("docs/assets/security/status.json", "utf8")): string {
  const s = JSON.parse(text) as { as_of: string; statuses: Record<string, { label: string }>; network: { label: string; status: string }[] };
  const by = new Map<string, string[]>();
  for (const n of s.network) by.set(n.status, [...new Set([...(by.get(n.status) ?? []), n.label])]);
  return `<sub>${[...by].map(([st, ls]) => `**${s.statuses[st]!.label}:** ${ls.join(", ")}`).join(" · ")} · statuses as of ${s.as_of}; the partner notaries' places are illustrative; test money only</sub>`;
}

/** The section's lines, from the start marker to the end marker. */
export function securityMdBlock(readme: string = readmeInFull(), d = cardsData()): string[] {
  const figures = readmeSecurityBlock(readme)[6]!;
  const globe = "docs/assets/security/trust-globe-3200x1800.png", arch = "docs/assets/security/trust-architecture-light.svg";
  const cardAlt = (k: (typeof d.cards)[number]) => `${String(k.n).padStart(2, "0")} ${k.eyebrow.toLowerCase().replace(/^./, (x) => x.toUpperCase()).replace(/\bai\b/i, "AI")}: ${k.title} ${k.pills.map((p) => `${p.text}: ${d.status[p.status]!.label.toLowerCase()}`).join("; ")}`;
  const cell = (k: (typeof d.cards)[number]) => {
    const doc = CARD_DOCS[k.id];
    if (!doc) throw new Error(`no doc for the card ${k.id}`);
    return `<td><a href="${doc}"><img src="${CARD_FILE(k.n, k.id)}" alt="${esc(cardAlt(k))}" width="260"></a></td>`;
  };
  const rows = [d.cards.slice(0, 3), d.cards.slice(3, 6)].map((r) => `<tr>${r.map(cell).join("")}</tr>`);
  return [
    SECURITY_MD_START,
    "",
    `<a href="${SITE}">${pagePicture(WIDE_SLUG, ".", ALT)}</a>`,
    "",
    figures,
    "",
    "**Purser Security** is how Purser guards a payment and its record, and the department that keeps checking it",
    "([security/](security/README.md)): every defence layer is enforced by code that does not trust the layer before it, and",
    "has a test that shows it refusing ([the layers](security/layers.md)). Nothing here is quantum-proof.",
    "",
    `<img src="${globe}" alt="${readmeAlt(readme, globe)}" width="100%">`,
    "",
    globeLegend(),
    "",
    `<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/security/trust-architecture-dark.svg"><img src="${arch}" alt="${readmeAlt(readme, arch)}" width="100%"></picture>`,
    "",
    "<table>",
    ...rows,
    "</table>",
    "",
    "The six layers as cards: [PDF](docs/assets/security/cards/purser-security-cards.pdf) · [all the visuals](docs/assets/security/README.md) · [/security](" + SITE + ") · [every measure, with its record](docs/security/README.md) · [post-quantum: what holds now, and what does not](docs/security/post-quantum.md)",
    "",
    SECURITY_MD_END,
  ];
}

/** SECURITY.md with the section's block written between its markers; unchanged when it already is. */
export function placeSecurityMd(md: string, block: string[] = securityMdBlock()): string {
  const lines = md.split("\n"), a = lines.indexOf(SECURITY_MD_START), b = lines.indexOf(SECURITY_MD_END, a);
  if (a < 0 || b < 0) throw new Error(`${SECURITY_MD} has no Purser Security markers`);
  return [...lines.slice(0, a), ...block, ...lines.slice(b + 1)].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [f, s] of Object.entries(securitySvgs())) {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, s);
    console.log(`${f}: ${Buffer.byteLength(s)} bytes`);
  }
  for (const p of PLACES) writeFileSync(p.page, place(readFileSync(p.page, "utf8"), p.page, p.after));
  writeFileSync(SECURITY_MD, placeSecurityMd(readFileSync(SECURITY_MD, "utf8")));
}
