// The README's pictures (13 Dec 2026, Max on the two-minute README: "it still feels so simple and ugly, we have so many
// impressive things ... really upgrade it"). One script draws them all, dark and light, in Purser's colours only: navy,
// #6ea0ff, #a8c6ff, #5996f9 and white; never green; red only where a refusal is drawn.
//   - hero: the banner at the top: silk strands of light, the mark, "AI agents spend. You sign off." and the pitch;
//   - buttons: Try it live, Watch the demo, Start a pilot;
//   - cards: "What's inside", one card per thing Purser does, each linking the document that shows it;
//   - proof: four big numbers, each read here from its committed record;
//   - architecture: one payment's path with a light travelling it, and the cent that is refused.
// GitHub shows each in an <img>: no script, nothing loaded from outside, CSS animation that prefers-reduced-motion stops.
// `npm run readme:visuals` writes docs/assets/readme/v2/; test/readme-visuals.test.ts holds the files to what it draws,
// every figure to its record and every card's link to a document that is there.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { liveRunCount } from "../src/redesign/runs.js";
import { tw } from "./readme-demo-svg.js";

export type Theme = "dark" | "light";
export const DIR = "docs/assets/readme/v2";
const ROOT = new URL("../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, ROOT), "utf8");
const json = <T>(p: string) => JSON.parse(read(p)) as T;

/** Purser's colours. `bad` is for a refusal and nothing else. */
export const PAL = {
  dark: { bg0: "#020814", bg1: "#071433", card0: "#0b1a3a", card1: "#081530", line: "rgba(168,198,255,.18)", title: "#ffffff", sub: "#b6c6e6", faint: "#8494b8", a: "#a8c6ff", b: "#6ea0ff", c: "#5996f9", bad: "#ff6b70", glow: ".8", chip: "rgba(168,198,255,.10)" },
  light: { bg0: "#f7faff", bg1: "#e9f1ff", card0: "#ffffff", card1: "#f4f8ff", line: "rgba(43,91,215,.16)", title: "#0b1020", sub: "#40506e", faint: "#6a7a99", a: "#5996f9", b: "#3f7fe8", c: "#2b5bd7", bad: "#c5363c", glow: ".28", chip: "rgba(89,150,249,.10)" },
} as const;
type Pal = (typeof PAL)[Theme];

export const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const REDUCED = "@media (prefers-reduced-motion: reduce){*{animation:none!important}}";

/** The Purser mark: the feather on its tile (the brand mark's own paths). */
const mark = (x: number, y: number, size: number, bg: string, ink: string) =>
  `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${(size * 0.3).toFixed(1)}" fill="${bg}"/><g transform="translate(${(x + size * 0.2333).toFixed(1)} ${(y + size * 0.2333).toFixed(1)}) scale(${(size / 45).toFixed(3)})" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z"/><path d="M16 8 2 22"/><path d="M17.5 15H9M20.2 10.5h-6.7"/></g>`;

/** Line icons in a 24 box. */
const ICON: Record<string, string> = {
  face: "M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2 M9 10v1M15 10v1M12 10v3.5h-1M9.5 16.5c1.5 1 3.5 1 5 0",
  cent: "M12 3v18 M16.5 7.5C15.5 6 14 5.5 12 5.5c-2.8 0-4.5 1.6-4.5 3.5 0 4.5 9 2.5 9 7 0 2-1.8 3.5-4.5 3.5-2 0-3.6-.6-4.6-2",
  once: "M4 12a8 8 0 1 0 2.3-5.6 M4 4v4h4 M9 12l2 2 4-4",
  atom: "M12 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M12 3c4.5 0 8 4 8 9s-3.5 9-8 9-8-4-8-9 3.5-9 8-9z M3.5 8.5c3.5-2 13.5-2 17 0 M3.5 15.5c3.5 2 13.5 2 17 0",
  passport: "M6 3h12v18H6z M12 11m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M9 17h6",
  plug: "M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0z M12 16v5",
  cloud: "M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.5 1.5A3.5 3.5 0 0 0 7 18z",
  bank: "M3 9l9-5 9 5 M5 10v7M9.5 10v7M14.5 10v7M19 10v7 M3 20h18",
  proof: "M12 3l7 3v5c0 4.6-3 8-7 10-4-2-7-5.4-7-10V6z M9 12l2.2 2.2L15.5 10",
  mutant: "M8 3h8M9 3v6l-5 9a2 2 0 0 0 1.7 3h12.6a2 2 0 0 0 1.7-3l-5-9V3 M7 15h10",
  target: "M12 12m-8 0a8 8 0 1 0 16 0a8 8 0 1 0-16 0 M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M12 12h.01",
  box: "M12 3l8 4.5v9L12 21l-8-4.5v-9z M12 12l8-4.5 M12 12v9 M12 12L4 7.5",
  try: "M5 12h14 M13 6l6 6-6 6",
  play: "M8 5v14l11-7z",
  pilot: "M4 20l4-4 M14 4l6 6-7 7-6-6z M14 10l-2-2",
};
const icon = (name: string, x: number, y: number, size: number, stroke: string) =>
  `<g transform="translate(${x} ${y}) scale(${(size / 24).toFixed(3)})"><path d="${ICON[name]}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g>`;
/** An icon on Purser's gradient tile. */
const tile = (name: string, x: number, y: number, size: number, id: string) =>
  `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${(size * 0.28).toFixed(1)}" fill="url(#${id})"/>${icon(name, x + size * 0.2, y + size * 0.2, size * 0.6, "#ffffff")}`;

const svgOpen = (w: number, h: number, label: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" font-family="${FONT}">`;
const grad = (c: Pal, id = "pg") => `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.a}"/><stop offset=".55" stop-color="${c.b}"/><stop offset="1" stop-color="${c.c}"/></linearGradient>`;

// ---------------------------------------------------------------- the hero

/** The pitch under the title, word for word src/config/brand.ts's IDEA (the README's first sentence on every surface). */
export const HERO_TITLE = "AI agents spend. You sign off.";
export const HERO_PITCH = ["AI agents pay your suppliers. Above their limit, you sign the exact terms with your passkey:", "one changed cent and the approval no longer matches the terms."];

/** One silk strand: a soft glow and fine fibres along a long curve that drifts. */
function strand(i: number, c: Pal, w: number, h: number): string {
  const y0 = h * (0.62 + i * 0.07), y1 = h * (0.30 + i * 0.12), k = 110 + i * 40;
  const d = `M-80 ${y0.toFixed(0)} C ${(w * 0.25).toFixed(0)} ${(y0 - k).toFixed(0)}, ${(w * 0.55).toFixed(0)} ${(y1 + k).toFixed(0)}, ${w + 80} ${y1.toFixed(0)}`;
  const fibres = [0, 6, 12, 18].map((o, j) => `<path d="${d}" transform="translate(0 ${o})" stroke="url(#sg)" stroke-width="${j === 1 && i === 1 ? 1.6 : 0.8}" stroke-opacity="${(0.85 - j * 0.15).toFixed(2)}" fill="none"/>`).join("");
  return `<g class="s s${i}"><path d="${d}" stroke="url(#sg)" stroke-width="26" stroke-opacity="${c.glow}" fill="none" filter="url(#blur)"/>${fibres}</g>`;
}

export function heroSvg(theme: Theme): string {
  const c = PAL[theme], W = 1280, H = 400;
  const label = `Purser · ${HERO_TITLE} ${HERO_PITCH.join(" ")} Test money only: the Airwallex sandbox and Alta testnet.`;
  const titleFill = theme === "dark" ? "#ffffff" : "#0b1020";
  return `${svgOpen(W, H, label)}
<style>
.s{animation:drift 14s ease-in-out infinite alternate}.s1{animation-duration:18s;animation-delay:-4s}.s2{animation-duration:22s;animation-delay:-9s}.s3{animation-duration:16s;animation-delay:-2s}
.shine{stroke-dasharray:120 1400;animation:shine 7s linear infinite}
.in{opacity:0;animation:in .9s ease-out forwards}.d1{animation-delay:.15s}.d2{animation-delay:.35s}.d3{animation-delay:.55s}
@keyframes drift{from{transform:translate(0,-10px)}to{transform:translate(-40px,14px)}}
@keyframes shine{from{stroke-dashoffset:1500}to{stroke-dashoffset:0}}
@keyframes in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion: reduce){.s,.shine{animation:none}.in{animation:none;opacity:1}}
</style>
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.bg0}"/><stop offset="1" stop-color="${c.bg1}"/></linearGradient>
<linearGradient id="sg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${c.c}" stop-opacity="0"/><stop offset=".3" stop-color="${c.b}"/><stop offset=".7" stop-color="${c.a}"/><stop offset="1" stop-color="${c.a}" stop-opacity="0"/></linearGradient>
<radialGradient id="halo" cx=".5" cy=".45" r=".5"><stop offset="0" stop-color="${c.b}" stop-opacity="${theme === "dark" ? ".22" : ".14"}"/><stop offset="1" stop-color="${c.b}" stop-opacity="0"/></radialGradient>
<filter id="blur" x="-10%" y="-50%" width="120%" height="200%"><feGaussianBlur stdDeviation="14"/></filter>
${grad(c)}
</defs>
<rect width="${W}" height="${H}" rx="22" fill="url(#bg)"/>
<ellipse cx="${W / 2}" cy="${H * 0.45}" rx="560" ry="200" fill="url(#halo)"/>
${[0, 1, 2, 3].map((i) => strand(i, c, W, H)).join("\n")}
<path class="shine" d="M-80 ${(H * 0.69).toFixed(0)} C ${W * 0.25} ${(H * 0.69 - 150).toFixed(0)}, ${W * 0.55} ${(H * 0.42 + 150).toFixed(0)}, ${W + 80} ${(H * 0.42).toFixed(0)}" transform="translate(0 6)" stroke="#ffffff" stroke-width="1.6" stroke-opacity=".55" fill="none"/>
<ellipse cx="${W / 2}" cy="205" rx="470" ry="120" fill="${c.bg0}" opacity="${theme === "dark" ? ".4" : ".55"}" filter="url(#blur)"/>
<g class="in">${mark(W / 2 - 34, 62, 68, theme === "dark" ? "#ffffff" : "#0b1020", theme === "dark" ? "#0b1220" : "#ffffff")}</g>
<text class="in d1" x="${W / 2}" y="192" text-anchor="middle" font-size="60" font-weight="800" letter-spacing="-1.5" fill="${titleFill}">${esc(HERO_TITLE)}</text>
<text class="in d2" x="${W / 2}" y="242" text-anchor="middle" font-size="21" fill="${c.sub}">${esc(HERO_PITCH[0]!)}</text>
<text class="in d2" x="${W / 2}" y="272" text-anchor="middle" font-size="21" fill="${c.sub}">${esc(HERO_PITCH[1]!)}</text>
<g class="in d3"><rect x="${W / 2 - 205}" y="306" width="410" height="34" rx="17" fill="${c.chip}" stroke="${c.line}"/><circle cx="${W / 2 - 184}" cy="323" r="4" fill="${c.a}"/><text x="${W / 2 + 10}" y="328" text-anchor="middle" font-family="${MONO}" font-size="13" font-weight="700" letter-spacing=".8" fill="${c.a}">PURSER · TEST MONEY · SANDBOX AND TESTNET</text></g>
<rect x=".7" y=".7" width="${W - 1.4}" height="${H - 1.4}" rx="21.3" fill="none" stroke="${c.line}"/>
</svg>
`;
}

// ---------------------------------------------------------------- the buttons

export const BUTTONS = [
  { slug: "try", text: "Try it live", sub: "2 min · your own test company", icon: "try", primary: true, href: "https://kit11.max-31b.workers.dev/try" },
  { slug: "demo", text: "Watch the demo", sub: "3:15 on YouTube", icon: "play", primary: false, href: "https://youtu.be/gEUm8RlhZac" },
  { slug: "pilot", text: "Start a pilot", sub: "free · sandbox · test money", icon: "pilot", primary: false, href: "https://kit11.max-31b.workers.dev/business#pilot" },
] as const;

export function buttonSvg(b: (typeof BUTTONS)[number], theme: Theme): string {
  const c = PAL[theme], W = 400, H = 84;
  const ink = b.primary ? "#071433" : c.title, sub = b.primary ? "#0b1a3a" : c.sub;
  const bg = b.primary ? `<rect x="2" y="2" width="${W - 4}" height="${H - 4}" rx="20" fill="url(#bt)"/>` : `<rect x="2.5" y="2.5" width="${W - 5}" height="${H - 5}" rx="20" fill="${theme === "dark" ? c.card1 : c.card0}" stroke="${c.b}" stroke-opacity=".7" stroke-width="1.5"/>`;
  return `${svgOpen(W, H, `${b.text}: ${b.sub}`)}
<style>.g{animation:g 3.2s ease-in-out infinite}@keyframes g{0%,100%{opacity:.0}50%{opacity:.35}}${REDUCED}</style>
<defs><linearGradient id="bt" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#cfe0ff"/><stop offset=".5" stop-color="#a8c6ff"/><stop offset="1" stop-color="#6ea0ff"/></linearGradient>${grad(c)}</defs>
${bg}${b.primary ? `<rect class="g" x="2" y="2" width="${W - 4}" height="${H - 4}" rx="20" fill="#ffffff"/>` : ""}
${b.primary ? `<circle cx="46" cy="${H / 2}" r="22" fill="#071433"/>${icon(b.icon, 34, H / 2 - 12, 24, "#a8c6ff")}` : tile(b.icon, 24, H / 2 - 22, 44, "pg")}
<text x="88" y="38" font-size="22" font-weight="800" letter-spacing="-.3" fill="${ink}">${esc(b.text)}</text>
<text x="88" y="62" font-size="14.5" fill="${sub}">${esc(b.sub)}</text>
${icon("try", W - 50, H / 2 - 11, 22, b.primary ? "#071433" : c.b)}
</svg>
`;
}

// ---------------------------------------------------------------- what's inside

/** Every mutant that can change behaviour, caught (docs/evidence/mutation-testing.json), as test/readme-badges.test.ts counts it. */
export function mutationCaught(): number {
  const rec = json<{ groups: Record<string, { after: Record<string, { killed: number; timeout: number }>; left_after: { class: string }[] }> }>("docs/evidence/mutation-testing.json");
  let caught = 0;
  for (const g of Object.values(rec.groups)) {
    for (const f of Object.values(g.after)) caught += f.killed + f.timeout;
    for (const l of g.left_after) if (l.class === "uncovered") caught++;
  }
  return caught;
}
/** The newest held-out eval and its rerun after the fixes. */
export function heldOut() {
  const n = Math.max(...readdirSync(new URL("docs/evals/", ROOT)).map((f) => /^adversarial-v(\d+)\.json$/.exec(f)?.[1]).filter(Boolean).map(Number));
  type T = { cases: number; wrong_payments: number };
  const before = json<{ totals: { purser_script: T } }>(`docs/evals/adversarial-v${n}.json`).totals.purser_script;
  const after = json<{ totals: { purser_script: T } }>(`docs/evals/adversarial-v${n}-after.json`).totals.purser_script;
  return { n, cases: before.cases, before: before.wrong_payments, after: after.wrong_payments, doc: `docs/evals/adversarial-v${n}.md` };
}
const fmt = (n: number) => n.toLocaleString("en-US");

export interface Card { slug: string; icon: string; title: string; line: string; href: string }
/** What's inside: each card one thing Purser does, in one line, linking the document that shows it. */
export function cards(): Card[] {
  const dafny = json<{ message: string }>("docs/badges/dafny.json").message;
  const m = fmt(mutationCaught()), e = heldOut();
  return [
    { slug: "passkey", icon: "face", title: "The CFO signs the exact terms", line: "A passkey (Face ID) signs terms_sha256", href: "docs/assurance.md" },
    { slug: "cent", icon: "cent", title: "One cent changed: refused", line: "Re-checked before any transfer", href: "docs/how-it-works.md" },
    { slug: "once", icon: "once", title: "Never pays twice", line: "Recorded before the bank is called", href: "docs/assurance.md" },
    { slug: "pq", icon: "atom", title: "Post-quantum hybrid", line: "Ed25519 + ML-DSA-65 audit, ML-KEM TLS", href: "docs/security/post-quantum.md" },
    { slug: "passports", icon: "passport", title: "Agent passports, A2A, KYA", line: "Signed limits, checked agent to agent", href: "docs/integrations/agent-passports.md" },
    { slug: "mcp", icon: "plug", title: "An MCP server", line: "Any AI reads and proposes, never pays", href: "docs/mcp.md" },
    { slug: "cloud", icon: "cloud", title: "Purser Cloud, multi-tenant", line: "Every query carries the tenant id", href: "docs/cloud.md" },
    { slug: "rails", icon: "bank", title: "Three rails, test money", line: "Airwallex sandbox · Alta testnet · Visa via Airi", href: "docs/in-depth.md" },
    { slug: "dafny", icon: "proof", title: "Formally verified core", line: `Dafny: ${dafny}`, href: "docs/evidence/formal-proofs.md" },
    { slug: "mutation", icon: "mutant", title: "Mutation tested", line: `${m} of ${m} behaviour changes caught`, href: "docs/evidence/mutation-testing.md" },
    { slug: "evals", icon: "target", title: "Adversarial evals", line: `${e.cases} held-out attacks: ${e.before} → ${e.after} wrong payments`, href: e.doc },
    { slug: "releases", icon: "box", title: "Reproducible, signed releases", line: "Sigstore · SLSA 3 · rebuilt byte for byte", href: "docs/security/release-verification.md" },
  ];
}

/** Whether a line fits its box at its size (the demo's width estimate, scripts/readme-demo-svg.ts). */
export const fits = (s: string, size: number, room: number, bold = false) => tw(s, size, bold) <= room;
export function cardSvg(k: Card, theme: Theme): string {
  const c = PAL[theme], W = 420, H = 132;
  if (!fits(k.title, 18.5, W - 100, true) || !fits(k.line, 14.5, W - 88)) throw new Error(`the card ${k.slug} does not fit: shorten it`);
  return `${svgOpen(W, H, `${k.title}: ${k.line}`)}
<style>.h{opacity:0;animation:h 6s ease-in-out infinite}@keyframes h{0%,70%,100%{opacity:0}85%{opacity:.6}}${REDUCED}</style>
<defs><linearGradient id="cd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.card0}"/><stop offset="1" stop-color="${c.card1}"/></linearGradient>${grad(c)}<linearGradient id="hl" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${c.a}" stop-opacity="0"/><stop offset=".5" stop-color="${c.a}"/><stop offset="1" stop-color="${c.a}" stop-opacity="0"/></linearGradient></defs>
<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="18" fill="url(#cd)" stroke="${c.line}" stroke-width="1.3"/>
<rect class="h" x="40" y="1" width="${W - 80}" height="2" fill="url(#hl)"/>
${tile(k.icon, 22, 24, 48, "pg")}
<text x="88" y="48" font-size="18.5" font-weight="800" letter-spacing="-.2" fill="${c.title}">${esc(k.title)}</text>
<text x="88" y="76" font-size="14.5" fill="${c.sub}">${esc(k.line)}</text>
<text x="88" y="106" font-family="${MONO}" font-size="12" font-weight="600" fill="${c.b}">${esc(k.href.replace(/^docs\//, ""))} →</text>
</svg>
`;
}

// ---------------------------------------------------------------- proof

export interface Tile { slug: string; big: string; label: string; sub: string; href: string; alt: string }
/** The four headline figures, each read from its committed record. */
export function tiles(): Tile[] {
  const t = json<{ passed: number; commit: string; date?: string }>("docs/assets/test-summary.json");
  const z = json<{ attacks_run: number; attacks_stopped: number; attacks_where_money_moved: number }>("docs/zero-trust/report.json");
  const m = json<{ totals: { tried: number; refused: number; accepted: number } }>("docs/evidence/tamper-matrix.json").totals;
  if (m.accepted !== 0) throw new Error("the tamper matrix accepted a forged copy: the tile would not be true");
  const day = t.date ? new Date(`${t.date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : t.commit;
  return [
    { slug: "tests", big: fmt(t.passed), label: "tests passing", sub: `last full run, ${day}`, href: "docs/assets/test-summary.json", alt: `${fmt(t.passed)} tests passing in the last full run, ${day}` },
    { slug: "runs", big: String(liveRunCount()), label: "live runs", sub: "sandbox and testnet, each with its ids", href: "docs/runs/README.md", alt: `${liveRunCount()} live runs on the Airwallex sandbox, Alta testnet, Visa via Airi and the T:0 sandbox ledger, each with its ids` },
    { slug: "attacks", big: `${z.attacks_stopped}/${z.attacks_run}`, label: "payment-path attacks stopped", sub: `money moved in ${z.attacks_where_money_moved}; our own harness`, href: "docs/zero-trust.md", alt: `${z.attacks_stopped} of ${z.attacks_run} attacks on the payment path stopped, money moved in ${z.attacks_where_money_moved} (our own zero-trust harness, a test world; not an independent penetration test)` },
    { slug: "tamper", big: `${m.refused}/${m.tried}`, label: "forged copies refused", sub: "each signed value changed, offline", href: "docs/evidence/tamper-matrix.md", alt: `${m.refused} of ${m.tried} forged copies of signed approvals refused (each value of the signed terms changed by the smallest step, offline)` },
  ];
}

export function tileSvg(t: Tile, theme: Theme): string {
  const c = PAL[theme], W = 300, H = 168;
  return `${svgOpen(W, H, `${t.alt}. Record: ${t.href}`)}
<style>.bar{animation:bar 4s ease-in-out infinite alternate}@keyframes bar{from{width:28px}to{width:64px}}${REDUCED}</style>
<defs><linearGradient id="cd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.card0}"/><stop offset="1" stop-color="${c.card1}"/></linearGradient><linearGradient id="nb" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${theme === "dark" ? "#ffffff" : c.c}"/><stop offset="1" stop-color="${c.a}"/></linearGradient></defs>
<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="18" fill="url(#cd)" stroke="${c.line}" stroke-width="1.3"/>
<rect class="bar" x="22" y="22" width="28" height="3" rx="1.5" fill="${c.b}"/>
<text x="22" y="86" font-size="50" font-weight="800" letter-spacing="-1.5" fill="url(#nb)">${esc(t.big)}</text>
<text x="22" y="116" font-size="16" font-weight="700" fill="${c.title}">${esc(t.label)}</text>
<text x="22" y="140" font-size="12.5" fill="${c.sub}">${esc(t.sub)}</text>
</svg>
`;
}

// ---------------------------------------------------------------- the architecture

const NODES = [
  { t: "Invoice", s: "PDF, card charge, x402", x: 34 },
  { t: "Claude agents", s: "read and propose", x: 238 },
  { t: "Purser's checks", s: "policy, payee, duplicates", x: 442 },
  { t: "CFO's passkey", s: "signs terms_sha256", x: 646 },
  { t: "Execution guard", s: "still the signed hash?", x: 850 },
  { t: "The rail pays", s: "Airwallex · Alta · Visa", x: 1054 },
] as const;

export function architectureSvg(theme: Theme): string {
  const c = PAL[theme], W = 1280, H = 450, NW = 192, NH = 104, Y = 118, mid = Y + NH / 2;
  const path = `M${NODES[0].x + NW / 2} ${mid} H${NODES[5].x + NW / 2}`;
  const label = `One payment's path, animated: ${NODES.map((n) => `${n.t} (${n.s})`).join(", then ")}; then the books and a hash-chained audit log. One cent changed after the CFO signed: the execution guard refuses it, nothing is paid. Test money only.`;
  const nodes = NODES.map((n, i) => `<g><rect x="${n.x}" y="${Y}" width="${NW}" height="${NH}" rx="16" fill="url(#cd)" stroke="${i === 3 || i === 4 ? c.a : c.line}" stroke-width="${i === 3 || i === 4 ? 1.6 : 1.2}"/>
<rect class="lit l${i}" x="${n.x}" y="${Y}" width="${NW}" height="${NH}" rx="16" fill="none" stroke="${c.a}" stroke-width="2.4"/>
<circle cx="${n.x + 28}" cy="${Y + 30}" r="13" fill="${c.chip}" stroke="${c.b}"/><text x="${n.x + 28}" y="${Y + 34.5}" text-anchor="middle" font-family="${MONO}" font-size="13" font-weight="800" fill="${c.a}">${i + 1}</text>
<text x="${n.x + 50}" y="${Y + 36}" font-size="17" font-weight="800" fill="${c.title}">${esc(n.t)}</text>
<text x="${n.x + 18}" y="${Y + 74}" font-size="14" fill="${c.sub}">${esc(n.s)}</text></g>`).join("\n");
  const g = NODES[4];
  return `${svgOpen(W, H, label)}
<style>
.pkt{offset-path:path('${path}');animation:pkt 6s cubic-bezier(.45,0,.3,1) infinite}
.rail{stroke-dasharray:4 10;animation:dash 1.2s linear infinite}
.lit{opacity:0;animation:lit 6s ease-out infinite}${NODES.map((_, i) => `.l${i}{animation-delay:${(i * 0.95).toFixed(2)}s}`).join("")}
.cent{animation:cent 6s ease-in-out infinite}
@keyframes pkt{0%{offset-distance:0%;opacity:0}5%{opacity:1}90%{offset-distance:100%;opacity:1}100%{offset-distance:100%;opacity:0}}
@keyframes dash{to{stroke-dashoffset:-28}}
@keyframes lit{0%{opacity:0}6%{opacity:1}22%,100%{opacity:0}}
@keyframes cent{0%,60%,100%{opacity:.6}72%,90%{opacity:1}}
@media (prefers-reduced-motion: reduce){.pkt,.rail,.lit{animation:none}.pkt,.lit{opacity:0}.cent{animation:none;opacity:1}}
</style>
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.bg0}"/><stop offset="1" stop-color="${c.bg1}"/></linearGradient>
<linearGradient id="cd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.card0}"/><stop offset="1" stop-color="${c.card1}"/></linearGradient>
<linearGradient id="rl" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${c.c}"/><stop offset=".5" stop-color="${c.b}"/><stop offset="1" stop-color="${c.a}"/></linearGradient>
<radialGradient id="pk" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ffffff"/><stop offset=".35" stop-color="${c.a}" stop-opacity=".8"/><stop offset="1" stop-color="${c.b}" stop-opacity="0"/></radialGradient>
</defs>
<rect width="${W}" height="${H}" rx="22" fill="url(#bg)"/>
<text x="34" y="52" font-family="${MONO}" font-size="13" font-weight="700" letter-spacing="2.2" fill="${c.a}">ONE PAYMENT, END TO END · TEST MONEY</text>
<text x="34" y="86" font-size="26" font-weight="800" letter-spacing="-.4" fill="${c.title}">Nothing is paid that the CFO did not sign</text>
<path d="${path}" stroke="url(#rl)" stroke-width="2.4" opacity=".35" fill="none"/>
<path class="rail" d="${path}" stroke="url(#rl)" stroke-width="2.4" fill="none"/>
${nodes}
<path d="M${NODES[2].x + NW / 2} ${Y + NH} V${Y + NH + 26}" stroke="${c.line}" stroke-width="1.4"/>
<text x="${NODES[2].x + NW / 2 + 10}" y="${Y + NH + 20}" font-size="12" fill="${c.faint}">within the limit: the agent pays alone</text>
<g class="cent"><path d="M${g.x + NW / 2} ${Y + NH} V${Y + NH + 60}" stroke="${c.bad}" stroke-width="1.6" stroke-dasharray="4 5"/>
<rect x="${g.x - 170}" y="${Y + NH + 60}" width="${NW + 340}" height="60" rx="14" fill="${c.bad}" fill-opacity=".10" stroke="${c.bad}" stroke-opacity=".7"/>
<text x="${g.x + NW / 2}" y="${Y + NH + 86}" text-anchor="middle" font-size="16" font-weight="800" fill="${c.bad}">One cent changed after signing: refused</text>
<text x="${g.x + NW / 2}" y="${Y + NH + 107}" text-anchor="middle" font-size="13.5" fill="${c.sub}">the terms no longer hash to what the CFO signed · nothing paid</text></g>
<g><rect x="34" y="${H - 84}" width="${W - 68}" height="52" rx="14" fill="${c.chip}" stroke="${c.line}"/>
<text x="56" y="${H - 52}" font-size="14.5" fill="${c.sub}"><tspan font-weight="800" fill="${c.title}">Then the record:</tspan> the books (double entry), a hash-chained audit log with hybrid Ed25519 + ML-DSA-65 checkpoints, a proof file anyone can verify offline</text></g>
<circle class="pkt" r="14" fill="url(#pk)"/><circle class="pkt" r="4" fill="#ffffff"/>
<rect x=".7" y=".7" width="${W - 1.4}" height="${H - 1.4}" rx="21.3" fill="none" stroke="${c.line}"/>
</svg>
`;
}

// ---------------------------------------------------------------- all files

/** Every picture this script draws, by its path. */
export function readmeVisuals(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of ["dark", "light"] as const) {
    out[`${DIR}/hero-${t}.svg`] = heroSvg(t);
    out[`${DIR}/architecture-${t}.svg`] = architectureSvg(t);
    for (const b of BUTTONS) out[`${DIR}/btn-${b.slug}-${t}.svg`] = buttonSvg(b, t);
    for (const k of cards()) out[`${DIR}/card-${k.slug}-${t}.svg`] = cardSvg(k, t);
    for (const x of tiles()) out[`${DIR}/proof-${x.slug}-${t}.svg`] = tileSvg(x, t);
  }
  return out;
}

/** The hero's alt text in the README: the title as every surface has it, then the pitch (src/config/brand.ts IDEA). */
export const HERO_ALT = `Purser · ${HERO_TITLE} ${HERO_PITCH.join(" ")}`;
/** The README's hero line. */
export const heroLine = () => `<a href="https://kit11.max-31b.workers.dev/"><picture><source media="(prefers-color-scheme: dark)" srcset="${DIR}/hero-dark.svg"><img src="${DIR}/hero-light.svg" alt="${HERO_ALT}" width="100%"></picture></a>`;

/** A <picture> for one of these files, dark and light, linked; as the README writes it. */
export const pictureOf = (base: string, alt: string, width: string, href: string) =>
  `<a href="${href}"><picture><source media="(prefers-color-scheme: dark)" srcset="${DIR}/${base}-dark.svg"><img src="${DIR}/${base}-light.svg" alt="${esc(alt)}" width="${width}"></picture></a>`;

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  mkdirSync(new URL(`${DIR}/`, ROOT), { recursive: true });
  for (const [f, s] of Object.entries(readmeVisuals())) writeFileSync(new URL(f, ROOT), s);
  console.log(`wrote ${Object.keys(readmeVisuals()).length} files in ${DIR}`);
}
