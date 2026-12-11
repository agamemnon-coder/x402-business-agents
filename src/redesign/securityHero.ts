// The Purser Security mark and its animation (4 December 2026, owner: "put the security page on our site, where the
// Purser logo turns into a shield, animated, with visuals; and also on our repo and README"). The mark is Purser's own
// tile and feather (src/ui/nav.ts's MARK, docs/assets/brand/purser-mark.svg) with the feather scaled into a shield drawn
// in a blue to green gradient. The animation: the tile appears with Purser's mark as the header draws it, the feather
// moves into its place in the shield while the shield draws itself around it, a soft scan passes, the glow stays. CSS
// only, no script; for a reader who asks for reduced motion it stands still in its end state (every rule's static value
// is the end state; only the animations start elsewhere).
//
// One drawing serves three places: the brand files (docs/assets/brand/purser-security-*.svg), the README's and the
// security docs' animated picture (scripts/page-heroes/security.ts, docs/assets/pages/security-shield-*.svg) and the
// hero of /security (./security.ts), which inlines it under the page's own policy (no <style> of its own: the page's
// stylesheet carries MARK_ART_CSS). The four layers it names are read from the records here (securityLayers): a record
// that no longer says what a label states is an error, never a guess.

import { repoText } from "./productPage.js";
import { countOf } from "./ui.js";
import { backdropSvg } from "./securityBackdrop.js";

/** The feather: Lucide's feather (ISC, src/ui/lucide-LICENSE.txt), the same paths as the site header's MARK. */
export const FEATHER = [
  "M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z",
  "M16 8 2 22",
  "M17.5 15H9M20.2 10.5h-6.7",
] as const;
/** The shield: Lucide's shield (ISC), drawn around the feather. */
export const SHIELD = "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z";

/**
 * The geometry, in the tile's 30-unit box. `purser` is Purser's own mark (docs/assets/brand/purser-mark.svg: the feather
 * 16 of 30 units wide, centred); `security` is the security mark's (the shield in a translate(3 3) group, the feather
 * scaled into it). The animation moves the feather from the one to the other.
 */
export const GEOMETRY = {
  box: 30, rx: 9,
  purser: { at: [7, 7], scale: 0.6666667, stroke: 2 },
  /** The feather's `at` is inside the shield's translate(3 3) group, as the reference draws it (in the tile: 9.25, 9.6). */
  security: { shieldAt: [3, 3], shieldStroke: 1.6, at: [6.25, 6.6], scale: 0.48, stroke: 3.1 },
} as const;
/** The shield's gradient, top left to bottom right. */
export const GRADIENT = [["0", "#a8c6ff"], [".55", "#6ea0ff"], ["1", "#34d399"]] as const;
/** The tile: Purser's dark tile on a light page; a navy one a step lighter on a dark page, so it stands off the background. */
export const TILE = { light: "#0b1220", dark: "#121a2e" } as const;
/** The copper of the brand's security post: the ring's nodes and the scan's edge. */
export const COPPER = { light: "#a0581f", dark: "#e3a06a" } as const;

const S = GEOMETRY.security, P = GEOMETRY.purser;
const tr = (at: readonly number[], scale: number) => `translate(${at[0]} ${at[1]}) scale(${scale})`;
const featherGroup = (attrs: string) => `<g ${attrs}>${FEATHER.map((d) => `<path d="${d}"/>`).join("")}</g>`;

/** The security mark as a still file: the tile, the gradient shield, the white feather. `line` outlines the tile (for a dark page). */
export function securityMarkSvg(theme: "light" | "dark", size = 30): string {
  const id = `psm${theme === "dark" ? "d" : "l"}`;
  const line = theme === "dark" ? `<rect x=".25" y=".25" width="29.5" height="29.5" rx="8.75" fill="none" stroke="#a8c6ff" stroke-opacity=".22" stroke-width=".5"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30" width="${size}" height="${size}" role="img" aria-label="Purser Security: Purser's feather inside a shield">` +
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">${GRADIENT.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("")}</linearGradient></defs>` +
    `<rect width="30" height="30" rx="9" fill="${TILE[theme]}"/>${line}` +
    `<g transform="${tr(S.shieldAt, 1)}" fill="none" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="${SHIELD}" stroke="url(#${id})" stroke-width="${S.shieldStroke}"/>` +
    featherGroup(`transform="${tr(S.at, S.scale)}" stroke="#ffffff" stroke-width="${S.stroke}"`) +
    `</g></svg>\n`;
}

/** The lockup, "Purser | SECURITY": the mark, the word, a rule, the department in spaced capitals. */
export function lockupSvg(theme: "light" | "dark"): string {
  const ink = theme === "dark" ? "#f5f7ff" : "#0b1020", dept = theme === "dark" ? "#a8c6ff" : "#2469db", rule = theme === "dark" ? "rgba(168,198,255,.35)" : "rgba(11,16,32,.22)";
  const mark = securityMarkSvg(theme, 56).replace(/^<svg [^>]*>/, "").replace(/<\/svg>\n$/, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 330 56" width="330" height="56" role="img" aria-label="Purser Security: the mark, Purser, a rule, SECURITY">` +
    `<g transform="scale(${(56 / 30).toFixed(7)})">${mark}</g>` +
    `<text x="72" y="38" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Helvetica,Arial,sans-serif" font-size="30" font-weight="700" letter-spacing="-.6" fill="${ink}">Purser</text>` +
    `<rect x="185" y="17" width="1.5" height="26" rx=".75" fill="${rule}"/>` +
    `<text x="201" y="37" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Helvetica,Arial,sans-serif" font-size="14" font-weight="700" letter-spacing="4.2" fill="${dept}">SECURITY</text>` +
    `</svg>\n`;
}

/**
 * The animated mark, in a 200-unit box (the tile 150 units, centred, a ring of copper nodes around it). `id` prefixes the
 * gradients and the clip, so it can sit on a page beside other drawings. Its colours that change with the theme are CSS
 * custom properties (--sxa-*), which MARK_ART_CSS gives a value for each theme.
 */
export function markArt(id = "sxa"): string {
  const k = 5; // 150 / 30
  const nodes = [-62, -22, 22, 62].map((deg) => {
    const r = (deg * Math.PI) / 180;
    return `<circle class="sxa-node" cx="${(100 + 94 * Math.cos(r)).toFixed(1)}" cy="${(100 + 94 * Math.sin(r)).toFixed(1)}" r="3.2"/>`;
  }).join("");
  return `<defs>
<linearGradient id="${id}-g" x1="0" y1="0" x2="1" y2="1">${GRADIENT.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("")}</linearGradient>
<radialGradient id="${id}-h" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#6ea0ff" stop-opacity=".55"/><stop offset=".55" stop-color="#34d399" stop-opacity=".12"/><stop offset="1" stop-color="#34d399" stop-opacity="0"/></radialGradient>
<linearGradient id="${id}-s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a8c6ff" stop-opacity="0"/><stop offset=".7" stop-color="#a8c6ff" stop-opacity=".55"/><stop offset="1" stop-color="#34d399" stop-opacity=".9"/></linearGradient>
<linearGradient id="${id}-t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity=".16"/><stop offset=".5" stop-color="#ffffff" stop-opacity="0"/></linearGradient>
<clipPath id="${id}-c"><rect width="30" height="30" rx="9"/></clipPath>
<filter id="${id}-b" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.1"/></filter>
</defs>
<circle class="sxa-halo" cx="100" cy="100" r="100" fill="url(#${id}-h)"/>
<circle class="sxa-ring" cx="100" cy="100" r="94"/>
${nodes}
<g class="sxa-pop"><g transform="translate(25 25) scale(${k})">
<rect class="sxa-tile" width="30" height="30" rx="9"/>
<rect width="30" height="15" fill="url(#${id}-t)" clip-path="url(#${id}-c)"/>
<g transform="${tr(S.shieldAt, 1)}" fill="none" stroke-linecap="round" stroke-linejoin="round">
<path class="sxa-glow" d="${SHIELD}" pathLength="100" stroke="url(#${id}-g)" stroke-width="3.4" filter="url(#${id}-b)"/>
<path class="sxa-sh" d="${SHIELD}" pathLength="100" stroke="url(#${id}-g)" stroke-width="${S.shieldStroke}"/>
${featherGroup(`class="sxa-fe" transform="${tr(S.at, S.scale)}" stroke-width="${S.stroke}"`)}
</g>
<g clip-path="url(#${id}-c)"><rect class="sxa-scan" x="0" y="-9" width="30" height="8" fill="url(#${id}-s)"/></g>
</g></g>`;
}

/**
 * The animation: 0 to 0.7 s the tile appears with Purser's mark; 0.7 to 1.8 s the feather moves into the shield's place
 * while the shield draws itself (1 to 2.5 s); then the glow comes up and breathes, and a soft scan passes every 7 s; the
 * ring of nodes turns slowly. Under prefers-reduced-motion: none of it, the end state as it stands.
 */
export const MARK_ART_CSS = `.sxa-tile { fill: var(--sxa-tile); stroke: var(--sxa-tile-line); stroke-width: .3; }
.sxa-fe { stroke: #ffffff; transform-origin: 0 0; animation: sxa-fe 1.6s .2s cubic-bezier(.65,0,.35,1) both; }
.sxa-sh { animation: sxa-draw 1.5s 1s cubic-bezier(.45,0,.2,1) both; }
.sxa-glow { opacity: .55; animation: sxa-draw 1.5s 1s cubic-bezier(.45,0,.2,1) both, sxa-breathe 4s 2.6s ease-in-out infinite; }
.sxa-pop { transform-box: fill-box; transform-origin: center; animation: sxa-pop .7s cubic-bezier(.2,.7,.2,1) both; }
.sxa-halo { opacity: var(--sxa-halo); animation: sxa-in 1s 2.1s both; }
.sxa-ring { fill: none; stroke: var(--sxa-copper); stroke-opacity: .5; stroke-width: 1; stroke-dasharray: 1.5 7; transform-box: fill-box; transform-origin: center; animation: sxa-in 1s 2.1s both, sxa-turn 60s 2.1s linear infinite; }
.sxa-node { fill: var(--sxa-copper); animation: sxa-in .6s 2.4s both; }
.sxa-scan { opacity: 0; animation: sxa-scan 7s 2.4s ease-in-out infinite; }
@keyframes sxa-pop { 0% { opacity: 0; transform: scale(.82); } 60% { opacity: 1; } 100% { opacity: 1; transform: scale(1); } }
@keyframes sxa-fe { 0%, 30% { transform: translate(${P.at[0] - S.shieldAt[0]}px, ${P.at[1] - S.shieldAt[1]}px) scale(${P.scale}); stroke-width: ${P.stroke}; } 100% { transform: translate(${S.at[0]}px, ${S.at[1]}px) scale(${S.scale}); stroke-width: ${S.stroke}; } }
@keyframes sxa-draw { 0% { stroke-dasharray: 100 100; stroke-dashoffset: 100; stroke-opacity: 0; } 3% { stroke-opacity: 1; } 100% { stroke-dasharray: 100 100; stroke-dashoffset: 0; stroke-opacity: 1; } }
@keyframes sxa-breathe { 0%, 100% { opacity: .55; } 50% { opacity: .95; } }
@keyframes sxa-in { from { opacity: 0; } }
@keyframes sxa-turn { to { transform: rotate(360deg); } }
@keyframes sxa-scan { 0% { opacity: 0; transform: translateY(0); } 3% { opacity: .9; } 21% { opacity: .9; } 24%, 100% { opacity: 0; transform: translateY(46px); } }
@media (prefers-reduced-motion: reduce) { .sxa-fe, .sxa-sh, .sxa-glow, .sxa-pop, .sxa-halo, .sxa-ring, .sxa-node, .sxa-scan { animation: none; } }`;

/** The values MARK_ART_CSS reads, for each theme. */
export const MARK_ART_VARS = {
  dark: `--sxa-tile: ${TILE.dark}; --sxa-tile-line: rgba(168,198,255,.22); --sxa-halo: .9; --sxa-copper: ${COPPER.dark};`,
  light: `--sxa-tile: ${TILE.light}; --sxa-tile-line: rgba(11,18,32,0); --sxa-halo: .55; --sxa-copper: ${COPPER.light};`,
} as const;

// ---------------------------------------------------------------------------------------------------------------------
// The four layers the picture names, each read from its record.

export const PQ_DOC = "docs/security/post-quantum.md";
export const CBOM = "docs/security/cbom.cdx.json";
/** A doc as running text: bold and code marks out, line breaks as spaces. */
const flat = (text: string) => text.replace(/\*\*|`/g, "").replace(/\s+/g, " ");

export interface PqFacts {
  /** The passkey algorithm every approval is signed with (classical). */
  passkey: string;
  /** The hybrid signature scheme of the audit checkpoints and manifests, as the records write it. */
  scheme: string;
  /** The same, as people write it (each half capitalised, joined by " + "). */
  schemeWords: string;
  /** The TLS group measured, and on how many of the public hosts the doc's table measured. */
  tlsGroup: string; tlsHosts: number; tlsOf: number;
  /** The CBOM's format and version, from the file itself. */
  cbom: string;
  /**
   * What signs a money row's intent, from post-quantum.md's summary table: "Ed25519 + ML-DSA-65" since 4 Dec 2026
   * (hybrid intents, both must verify); a single algorithm if the doc says it is classical again.
   */
  intent: string;
}

/** Whether a money row's intent is hybrid (two algorithms, both must verify), as post-quantum.md's table says. */
export const intentHybrid = (f: Pick<PqFacts, "intent">): boolean => f.intent.includes(" + ");

/** What docs/security/post-quantum.md and the CBOM say today; a record that no longer says it: an error. */
export function pqFacts(text: string = repoText(PQ_DOC), cbom: string = repoText(CBOM)): PqFacts {
  const f = flat(text);
  const passkey = /Every approval is a WebAuthn passkey signature over the hash of the exact terms\. Today that signature is (ES\d+) \(ECDSA P-256\)/.exec(f)?.[1];
  if (!passkey) throw new Error(`${PQ_DOC} no longer says which algorithm every approval's passkey signs with`);
  const scheme = /sig_scheme: "([a-z0-9-]+\+[a-z0-9-]+)"/.exec(f)?.[1];
  if (!scheme) throw new Error(`${PQ_DOC} no longer names the hybrid sig_scheme`);
  if (!f.includes("A hybrid record verifies only when both do")) throw new Error(`${PQ_DOC} no longer says a hybrid record needs both signatures`);
  // As people write them: a curve's name capitalised, a FIPS scheme in capitals ("ml-dsa-65" becomes "ML-DSA-65").
  const word = (p: string) => (p.includes("-") ? p.toUpperCase() : `${p[0]!.toUpperCase()}${p.slice(1)}`);
  const rows = [...text.matchAll(/^\| \d{4}-\d\d-\d\d \| `([^`]+)` \| `([^`]+)` \| ([a-z-]+) \|/gm)];
  if (!rows.length) throw new Error(`${PQ_DOC} has no TLS measurement`);
  const groups = [...new Set(rows.map((r) => r[2]!))];
  if (groups.length !== 1) throw new Error(`${PQ_DOC}: more than one TLS group measured (${groups.join(", ")})`);
  const hosts = new Set(rows.map((r) => r[1]!)), ok = new Set(rows.filter((r) => r[3] === "pq-hybrid").map((r) => r[1]!));
  // The summary table's row: "Ed25519 **and** ML-DSA-65, both must verify" (hybrid, since 4 Dec 2026), or one algorithm.
  const im = /^\| A money row's intent[^|\n]*\| ([A-Za-z0-9-]+)(?: \*\*and\*\* ([A-Za-z0-9-]+), both must verify)? \|/m.exec(text);
  if (!im) throw new Error(`${PQ_DOC} no longer says what signs a money row's intent`);
  const intent = im[2] ? `${im[1]} + ${im[2]}` : im[1]!;
  const bom = JSON.parse(cbom) as { bomFormat?: string; specVersion?: string };
  if (bom.bomFormat !== "CycloneDX" || !bom.specVersion) throw new Error(`${CBOM} is not a CycloneDX file`);
  return { passkey, scheme, schemeWords: scheme.split("+").map(word).join(" + "), tlsGroup: groups[0]!, tlsHosts: ok.size, tlsOf: hosts.size, cbom: `${bom.bomFormat} ${bom.specVersion}`, intent };
}

/** The four layers the picture names, top to bottom, each a short title and one line of what holds it. */
export interface Layer { key: string; title: string; line: string; tone: "classical" | "pq" | "record" }
export function securityLayers(f: PqFacts = pqFacts()): Layer[] {
  return [
    { key: "passkey", title: "Passkey over exact terms", line: `${f.passkey} (classical) · SHA-256 of the terms`, tone: "classical" },
    { key: "hybrid", title: "Hybrid ML-DSA signatures", line: `${f.schemeWords} · audit checkpoints`, tone: "pq" },
    { key: "tls", title: "ML-KEM TLS", line: `${f.tlsGroup} · ${countOf(f.tlsHosts, f.tlsOf, true)} public hosts`, tone: "pq" },
    { key: "cbom", title: "Crypto inventory", line: `CBOM · ${f.cbom}`, tone: "record" },
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// The hero of /security: the animated mark beside the heading, the lockup under it, the four layers as a list that
// comes in one by one (real text, so a screen reader and a phone read it as text). Colours that change with the theme
// are the site's tokens, or MARK_ART_VARS under the site's own theme selectors.

const SITE_ICON: Record<string, string> = { passkey: "scan-face", hybrid: "shield-check", tls: "lock", cbom: "file-check" };

/**
 * The figure: the mark (an image with its own words), the lockup, the layers. `icon` draws a site icon by name. Behind
 * the mark, centred on it, the hero's own background (./securityBackdrop.ts: the lattice, the hash chain, the glow).
 */
export function siteFigureHtml(icon: (name: string, size: number) => string, esc: (s: string) => string, layers: Layer[] = securityLayers()): string {
  return `<figure class="sxm" aria-label="${esc("Purser Security: the layers around the record")}">
<div class="sxm-art"><span class="sxm-sv">${backdropSvg("sxb")}<svg viewBox="0 0 200 200" width="200" height="200" role="img" aria-label="${esc("Purser's mark turns into a shield: the feather moves into its place while the shield draws itself around it (animated)")}">${markArt("sxa")}</svg></span>
<p class="sxm-lock" aria-hidden="true"><b>Purser</b><span>Security</span></p></div>
<ul class="sxm-ls">${layers.map((l, i) => `<li class="sxm-l l${i + 1} t-${l.tone}"><span class="sxm-ic" aria-hidden="true">${icon(SITE_ICON[l.key]!, 18)}</span><span class="sxm-tx"><b>${esc(l.title)}</b><code>${esc(l.line)}</code></span></li>`).join("")}</ul>
</figure>`;
}

const DARK_SEL = (rule: string) => `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) ${rule} }\n:root[data-theme="dark"] ${rule}`;
/** The hero figure's style: the mark's animation, its colours for each theme (the site's selectors), the layers' list. */
export const SITE_HERO_CSS = `${MARK_ART_CSS}
.sxm { ${MARK_ART_VARS.light} --sxm-copper: ${COPPER.light}; margin: 0; display: grid; gap: 14px; min-width: 0; }
${DARK_SEL(`.sxm { ${MARK_ART_VARS.dark} --sxm-copper: ${COPPER.dark}; }`)}
.sxm-art { display: grid; justify-items: center; gap: 4px; }
.sxm-art svg:not(.sxb) { display: block; width: min(220px, 62vw); height: auto; overflow: visible; }
.sxm-lock { margin: 0; display: flex; align-items: center; gap: 12px; animation: sxm-in .7s 1.9s cubic-bezier(.2,.7,.2,1) both; }
.sxm-lock b { font-size: 22px; font-weight: 780; letter-spacing: -.02em; }
.sxm-lock span { padding-left: 12px; border-left: 1.5px solid var(--border); font-size: 14px; font-weight: 750; letter-spacing: .3em; text-transform: uppercase; color: var(--accent); }
ul.sxm-ls { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
li.sxm-l { display: flex; align-items: center; gap: 12px; min-width: 0; padding: 10px 14px 10px 10px; border: 1px solid var(--glass-line, var(--border)); border-radius: 16px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--surface) 88%, transparent), color-mix(in srgb, var(--surface) 72%, transparent)); -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px); box-shadow: var(--hi, none);
  animation: sxm-in .7s cubic-bezier(.2,.7,.2,1) both; }
li.sxm-l.l1 { animation-delay: 2.5s; } li.sxm-l.l2 { animation-delay: 2.8s; } li.sxm-l.l3 { animation-delay: 3.1s; } li.sxm-l.l4 { animation-delay: 3.4s; }
.sxm-ic { flex: none; display: grid; place-items: center; width: 38px; height: 38px; border-radius: 12px; background: var(--accent-soft); color: var(--accent); }
li.t-pq .sxm-ic { background: var(--ok-soft); color: var(--ok); }
li.t-classical { border-color: color-mix(in srgb, var(--sxm-copper) 55%, var(--border)); }
li.t-classical .sxm-ic { background: color-mix(in srgb, var(--sxm-copper) 16%, var(--surface)); color: var(--sxm-copper); }
.sxm-tx { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.sxm-tx b { font-size: 15.5px; font-weight: 720; line-height: 1.3; }
.sxm-tx code { font: 600 14px/1.35 var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace); color: var(--muted); overflow-wrap: anywhere; }
li.t-classical .sxm-tx code { color: var(--sxm-copper); }
li.t-pq .sxm-tx code { color: var(--ok); }
@keyframes sxm-in { from { opacity: 0; transform: translateY(8px); } }
@media (prefers-reduced-motion: reduce) { .sxm-lock, li.sxm-l { animation: none; } }`;
