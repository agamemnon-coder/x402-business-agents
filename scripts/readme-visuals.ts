// The README's pictures (22 Dec 2026, the owner: "also do the readme since this is in the old style"): the same company as
// on Home, understood in ten seconds, and calm. One script draws them all, dark and light, in the site's paper, ink and
// teal (scripts/page-kit.ts), in Mona Sans as outlines (scripts/mona.ts); red only where a refusal is drawn.
//   - hero: Home's first screen with the seal in relief; the one picture that moves (scripts/readme-hero.ts);
//   - buttons: Try it live, Watch the demo, Start a pilot;
//   - cards: the six things that set Purser apart, each with its own seal, each linking the page that shows it;
//   - proof: four big numbers, each read here from its committed record;
//   - architecture: one payment's path, and the cent that is refused; wide, and narrow for a phone.
// GitHub shows each in an <img>: no script, nothing loaded from outside. `npm run readme:visuals` writes
// docs/assets/readme/v2/ and the lines in README.md that show them (between its <!-- readme: --> marks), so a figure in an
// alt text is its record's too; test/readme-visuals.test.ts holds both to it.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { redTeamRun } from "../src/redesign/redTeamRecord.js";
import { liveRunCount } from "../src/redesign/runs.js";
import { width, type Cut } from "./mona.js";
import { C, FEATHER, ICON, dress, esc, type Pal, type Theme } from "./page-kit.js";
import { HERO_SAYS, heroFiles, heroHashes, heroLine as heroPicture } from "./readme-hero.js";
import { readmeDemoLine } from "./readme-demo-svg.js";
import { blankRings, smallSeal } from "./seal-svg.js";

export const DIR = "docs/assets/readme/v2";
const ROOT = new URL("../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, ROOT), "utf8");
const json = <T>(p: string) => JSON.parse(read(p)) as T;
const SITE = "https://purseragent.com";
/** The hero's alt text in the README. */
export const HERO_ALT = HERO_SAYS;
export const heroLine = () => heroPicture(`${SITE}/`);

const open = (w: number, h: number, label: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">`;
const t = (s: string, x: number, y: number, size: number, fill: string, weight = 450, anchor = "") => `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}"${anchor ? ` text-anchor="${anchor}"` : ""}>${esc(s)}</text>`;
const line24 = (d: string, x: number, y: number, size: number, stroke: string, w = 1.8) => `<path d="${d}" transform="translate(${x} ${y})scale(${(size / 24).toFixed(3)})" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
/** A raised sheet: the site's 12 px corners, a soft shadow below it, a light edge above. The only depth a still picture has. */
const sheet = (c: Pal, x: number, y: number, w: number, h: number, o: { fill?: string; stroke?: string } = {}) => {
  const dark = c === C.dark, shade = dark ? "#000" : "#0b1c2c", a = dark ? 0.16 : 0.035;
  return [5, 3.5, 2].map((d) => `<rect x="${x - d + 1}" y="${y + d}" width="${w + 2 * d - 2}" height="${h}" rx="12" fill="${shade}" fill-opacity="${a}"/>`).join("") +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${o.fill ?? c.card}" stroke="${o.stroke ?? c.line}"/><path d="M${x + 12} ${y + 1}H${x + w - 12}" stroke="#fff" stroke-opacity="${dark ? 0.1 : 0.9}"/>`;
};
/** A paragraph's lines in a room. */
function wrap(s: string, size: number, cut: Cut, room: number, most: number): string[] {
  const out: string[] = [];
  for (const w of s.split(" ")) { const next = out.length ? `${out[out.length - 1]} ${w}` : w; if (out.length && width(next, size, cut) <= room) out[out.length - 1] = next; else out.push(w); }
  if (out.length > most) throw new Error(`"${s}" needs ${out.length} lines and has ${most}: shorten it`);
  return out;
}

// ---------------------------------------------------------------- the buttons

export const BUTTONS = [
  { slug: "try", text: "Try it live", primary: true, w: 212, href: `${SITE}/try`, alt: "Try it live: 2 minutes, your own test company" },
  { slug: "demo", text: "Watch the demo", primary: false, w: 212, href: "https://youtu.be/gEUm8RlhZac", alt: "Watch the demo: 3:15 on YouTube" },
  { slug: "pilot", text: "Start a pilot", primary: false, w: 212, href: `${SITE}/business#pilot`, alt: "Start a pilot: free, in the sandbox, with test money" },
] as const;
const ICONS = { try: "M5 12h14 M13 6l6 6-6 6", demo: "M8 5v14l11-7z", pilot: FEATHER };

/** A button as the site draws it: 12 px corners, filled ink for the first, an outline for the rest. */
export function buttonSvg(b: (typeof BUTTONS)[number], theme: Theme): string {
  const c = C[theme], W = b.w, H = 56, ink = b.primary ? c.bg : c.title, tw = width(b.text, 18, "strong"), x = (W - tw - 28) / 2;
  return dress(`${open(W, H, b.alt)}
<rect x="1" y="1" width="${W - 2}" height="${H - 5}" rx="12" fill="${b.primary ? c.title : "none"}" stroke="${c.title}" stroke-width="1.5"/>
${t(b.text, x, 33, 18, ink, 700)}${line24(ICONS[b.slug], x + tw + 9, 17, 19, ink, 2)}
</svg>
`);
}

// ---------------------------------------------------------------- what sets it apart

const fmt = (n: number) => n.toLocaleString("en-US");

export interface Card { slug: "sign" | "cent" | "pq" | "once" | "agents" | "verify"; title: string; line: string; href: string }
/** The six things that set Purser apart, one line each, linking the page that shows it. The rest is the README's list of links. */
export const cards = (): Card[] => [
  { slug: "sign", title: "You sign the exact terms", line: "Not a yes button: your passkey signs their fingerprint.", href: "docs/how-it-works.md" },
  { slug: "cent", title: "One cent more: refused", line: "Purser checks again, right before any transfer.", href: "docs/evidence/tamper-matrix.md" },
  { slug: "pq", title: "Two signatures together", line: "Face ID and a post-quantum key, on a device that can.", href: "docs/security/post-quantum.md" },
  { slug: "once", title: "Never paid twice", line: "Every payment is written down before the bank is called.", href: "docs/assurance.md" },
  { slug: "agents", title: "Agents propose, code checks", line: "Above your limit, no AI can approve.", href: "docs/architecture.md" },
  { slug: "verify", title: "Check it yourself", line: "On your own computer, without asking us.", href: "#verify-it-yourself-in-3-commands" },
];

/** Each card's drawing: the seal in the state the card is about. */
function drawing(k: Card["slug"], theme: Theme): string {
  const c = C[theme], h = heroHashes(), x = 68, y = 72, r = 45, base = { cx: x, cy: y, r, theme };
  const tick = (cx: number, cy: number, s: number, col: string) => `<path d="M${cx - s} ${cy}l${s * 0.7} ${s * 0.7} ${s * 1.3}-${s * 1.4}" fill="none" stroke="${col}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
  switch (k) {
    case "sign": return smallSeal({ ...base, sha: h.signed }) + line24(FEATHER, x - 11, y - 11, 22, c.title, 2);
    case "cent": return smallSeal({ ...base, sha: h.signed, from: 15, to: 30 }) + smallSeal({ ...base, cx: x + 7, cy: y - 5, sha: h.asked, from: 0, to: 15, refused: true });
    case "pq": return smallSeal({ ...base, sha: h.signed, signatures: "passkey" }) + smallSeal({ ...base, cx: x + 122, sha: h.signed, signatures: "pq" }) + `<path d="M${x + 60} ${y - 8}v16M${x + 52} ${y}h16" stroke="${c.sub}" stroke-width="2.4" stroke-linecap="round"/>`;
    case "once": return smallSeal({ ...base, sha: h.signed }) + tick(x, y, 10, c.ok) + blankRings(x + 104, y, r - 1, theme, "passkey,pq", 12);
    case "agents": return blankRings(x, y, r - 1, theme, "passkey,pq", 12) + line24(ICON.ai!, x - 14, y - 14, 28, c.title, 1.8) + `<path d="M${x + 58} ${y}h34m-7-7 7 7-7 7" fill="none" stroke="${c.sub}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>` + line24(ICON.shield!, x + 106, y - 25, 50, c.ok, 1.5);
    case "verify": return smallSeal({ ...base, sha: h.signed }) + tick(x, y, 12, c.ok);
  }
}
export function cardSvg(k: Card, theme: Theme): string {
  const c = C[theme], W = 372, H = 262, titles = wrap(k.title, 22, "display", W - 50, 1), says = wrap(k.line, 18.5, "text", W - 56, 2);
  return dress(`${open(W, H, `${k.title}. ${k.line}`)}
${sheet(c, 6, 2, W - 12, H - 12, { fill: theme === "light" ? c.bg : c.card })}
${drawing(k.slug, theme)}
${titles.map((l) => t(l, 28, 164, 22, c.title, 800)).join("")}
${says.map((l, i) => t(l, 28, 197 + i * 26, 18.5, c.sub)).join("")}
</svg>
`);
}

// ---------------------------------------------------------------- proof

export interface Tile { slug: string; big: string; label: string; sub: string; href: string; alt: string }
/** The four headline figures, each read from its committed record. */
export function tiles(): Tile[] {
  const sum = json<{ passed: number; commit: string; date?: string }>("docs/assets/test-summary.json");
  const r = redTeamRun();
  const m = json<{ totals: { tried: number; refused: number; accepted: number } }>("docs/evidence/tamper-matrix.json").totals;
  if (m.accepted !== 0) throw new Error("the tamper matrix accepted a forged copy: the tile would not be true");
  const day = sum.date ? new Date(`${sum.date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : sum.commit;
  return [
    { slug: "tests", big: fmt(sum.passed), label: "tests passing", sub: `last full run, ${day}`, href: "docs/assets/test-summary.json", alt: `${fmt(sum.passed)} tests passing in the last full run, ${day}` },
    { slug: "runs", big: String(liveRunCount()), label: "live runs", sub: "sandbox and testnet, each with its ids", href: "docs/runs/README.md", alt: `${liveRunCount()} live runs on the Airwallex sandbox, Alta testnet, Visa via Airi and the T:0 sandbox ledger, each with its ids` },
    { slug: "attacks", big: `${r.stopped}/${r.run}`, label: "attacks stopped", sub: "before money moved; our own red team", href: r.page, alt: `${r.stopped} of ${r.run} attacks stopped before money moved (our own red team, ${r.day}, a test world; not an independent penetration test)` },
    { slug: "tamper", big: `${m.refused}/${m.tried}`, label: "forged copies refused", sub: "each signed value changed, offline", href: "docs/evidence/tamper-matrix.md", alt: `${m.refused} of ${m.tried} forged copies of signed approvals refused (each value of the signed terms changed by the smallest step, offline)` },
  ];
}

export function tileSvg(x: Tile, theme: Theme): string {
  const c = C[theme], W = 290, H = 176, says = wrap(x.sub, 16.5, "text", W - 44, 2);
  return dress(`${open(W, H, `${x.alt}. Record: ${x.href}`)}
<path d="M12 1H${W - 12}" stroke="${c.title}" stroke-width="2"/>
${t(x.big, 8, 66, 50, c.title, 800)}
${t(x.label, 11, 98, 20, c.title, 700)}
${says.map((l, i) => t(l, 11, 124 + i * 22, 16.5, c.sub)).join("")}
</svg>
`);
}

// ---------------------------------------------------------------- the architecture

const NODES = [
  { icon: "doc", t: "Invoice", s: ["PDF, card charge", "or x402"] },
  { icon: "ai", t: "Claude agents", s: ["read it and", "propose terms"] },
  { icon: "shield", t: "Purser's code", s: ["limit, payee, account,", "duplicates"] },
  { icon: "face", t: "Your passkey", s: ["signs the exact", "terms' SHA-256"] },
  { icon: "lock", t: "The guard", s: ["is it still the", "signed hash?"] },
  { icon: "bank", t: "The bank pays", s: ["Airwallex, Alta", "or Visa, in test"] },
] as const;
const ARCH_ALT = `One payment's path: ${NODES.map((n) => `${n.t} (${n.s.join(" ")})`).join(", then ")}; then the books, the audit log and a proof file. Within your limit the agent pays alone. One cent changed after you signed: the guard refuses it and nothing is paid. Test money only.`;

/** One payment's path, wide or, for a phone, from top to bottom. */
export function architectureSvg(theme: Theme, layout: "wide" | "narrow"): string {
  const c = C[theme], wide = layout === "wide", W = wide ? 1280 : 760, H = wide ? 520 : 1210;
  const tile = (n: (typeof NODES)[number], x: number, y: number, s: number, i: number) => `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="12" fill="${i === 3 || i === 4 ? c.teal : c.ink}"/>${line24(ICON[n.icon]!, x + s * 0.22, y + s * 0.22, s * 0.56, "#fff", 1.7)}`;
  const arrow = (d: string, col: string) => `<path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
  let body: string;
  if (wide) {
    const NW = 187, G = 14, X = (i: number) => 44 + i * (NW + G), Y = 138, NH = 158, gx = X(4) + NW / 2;
    body = t("One payment, from invoice to bank", 44, 78, 34, c.title, 800) + t("Nothing above your limit is paid unless you signed exactly that.", 44, 109, 19, c.sub) +
      NODES.map((n, i) => sheet(c, X(i), Y, NW, NH) + tile(n, X(i) + 16, Y + 16, 42, i) + t(n.t, X(i) + 16, Y + 88, 19.5, c.title, 700) + n.s.map((l, j) => t(l, X(i) + 16, Y + 113 + j * 21, 15.5, c.sub)).join("") +
        (i ? arrow(`M${X(i) - G + 3} ${Y + 32}l6 5-6 5`, c.sub) : "")).join("") +
      arrow(`M${X(2) + NW / 2} ${Y + NH + 6}v26`, c.sub) + t("Within your limit: the agent pays alone.", X(2) + NW / 2, Y + NH + 56, 16.5, c.sub, 450, "middle") +
      arrow(`M${gx} ${Y + NH + 6}v28`, c.bad) + `<rect x="${gx - 175}" y="${Y + NH + 40}" width="${W - 44 - gx + 175}" height="66" rx="12" fill="${c.badSoft}" stroke="${c.bad}"/>` +
      t("One cent changed after you signed: refused.", gx - 155, Y + NH + 68, 18, c.bad, 700) + t("It is no longer the hash you signed. Nothing is paid.", gx - 155, Y + NH + 92, 16, c.sub) +
      `<path d="M44 ${H - 82}H${W - 44}" stroke="${c.line}"/>` + t("Then the record:", 44, H - 42, 17.5, c.title, 700) + t("double-entry books, a hash-chained audit log, and a proof file anyone can check offline.", 44 + width("Then the record: ", 17.5, "strong") + 6, H - 42, 17.5, c.sub) + t("Test money only.", W - 44, H - 42, 17.5, c.sub, 450, "end");
  } else {
    const Y = (i: number) => 156 + i * 126 + (i > 2 ? 40 : 0) + (i > 4 ? 100 : 0);
    body = t("One payment, from", 44, 72, 42, c.title, 800) + t("invoice to bank", 44, 118, 42, c.title, 800) +
      NODES.map((n, i) => sheet(c, 44, Y(i), W - 88, 108) + tile(n, 66, Y(i) + 24, 60, i) + t(n.t, 150, Y(i) + 48, 30, c.title, 700) + t(n.s.join(" "), 150, Y(i) + 82, 25, c.sub)).join("") +
      t("Within your limit: the agent pays alone.", W / 2, Y(2) + 141, 24, c.sub, 450, "middle") +
      `<rect x="44" y="${Y(4) + 118}" width="${W - 88}" height="96" rx="12" fill="${c.badSoft}" stroke="${c.bad}"/>` + t("One cent changed: refused.", 66, Y(4) + 158, 29, c.bad, 700) + t("Not the hash you signed. Nothing is paid.", 66, Y(4) + 194, 25, c.sub) +
      t("Then the books, the audit log and a proof file.", 44, H - 104 + 20, 25, c.sub) + t("Test money only.", 44, H - 46, 25, c.sub);
  }
  return dress(`${open(W, H, ARCH_ALT)}
<rect width="${W}" height="${H}" rx="12" fill="${c.bg}"/>
${body}
<rect x=".6" y=".6" width="${W - 1.2}" height="${H - 1.2}" rx="11.4" fill="none" stroke="${c.line}" stroke-width="1.2"/>
</svg>
`);
}

// ---------------------------------------------------------------- all files, and the README's lines

/** Every picture this script draws, by its path. */
export function readmeVisuals(): Record<string, string> {
  const out: Record<string, string> = { ...heroFiles() };
  for (const theme of ["dark", "light"] as const) {
    out[`${DIR}/architecture-${theme}.svg`] = architectureSvg(theme, "wide");
    out[`${DIR}/architecture-narrow-${theme}.svg`] = architectureSvg(theme, "narrow");
    for (const b of BUTTONS) out[`${DIR}/btn-${b.slug}-${theme}.svg`] = buttonSvg(b, theme);
    for (const k of cards()) out[`${DIR}/card-${k.slug}-${theme}.svg`] = cardSvg(k, theme);
    for (const x of tiles()) out[`${DIR}/proof-${x.slug}-${theme}.svg`] = tileSvg(x, theme);
  }
  return out;
}

/** A <picture> for one of these files, dark and light, linked; as the README writes it. */
export const pictureOf = (base: string, alt: string, w: string, href: string) =>
  `<a href="${href}"><picture><source media="(prefers-color-scheme: dark)" srcset="${DIR}/${base}-dark.svg"><img src="${DIR}/${base}-light.svg" alt="${esc(alt)}" width="${w}"></picture></a>`;
const rows = (all: string[], n: number) => Array.from({ length: Math.ceil(all.length / n) }, (_, i) => all.slice(i * n, i * n + n).join("\n")).join("<br>\n");

/** The README's pictures of the product (22 Dec 2026): `npm run readme:shots -- --product` takes them, light and dark. */
export const PRODUCT = [
  { base: "home-signed", png: "", href: "https://purseragent.com/", alt: "Home's demo after signing: EUR 1,850.00 to Bergtex Textil GmbH, signed; the seal is drawn from the exact terms" },
  { base: "home-refused", png: "", href: "https://purseragent.com/", alt: "Home's demo with one cent changed: EUR 1,850.01, refused, nothing paid; half of the seal no longer matches" },
  { base: "pilot-sign", png: "pilot-4-sign-1440", href: "https://purseragent.com/try", alt: "The pilot on a test company: three invoices read; one signed with Face ID, one Purser would pay, one held" },
  { base: "pilot-report", png: "pilot-5-report-1440", href: "https://purseragent.com/try", alt: "The pilot's report: what Purser would have paid, what needed a signature and what it held" },
  { base: "cloud-home", png: "portal-home-1440", href: "https://purser-try.max-31b.workers.dev/", alt: "Purser Cloud's Home: four payments wait for a signature, seven are held, each with its reason" },
  { base: "cloud-payment", png: "portal-payment-signed-1440", href: "https://purser-try.max-31b.workers.dev/", alt: "One payment in Purser Cloud: its payment note with the seal, signed with a passkey, and what happened, step by step" },
] as const;
export const productFile = (base: string, theme: "light" | "dark") => `product-${base}-${theme}.webp`;
const productLine = (x: (typeof PRODUCT)[number]) =>
  `<a href="${x.href}"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/${productFile(x.base, "dark")}"><img src="docs/assets/readme/${productFile(x.base, "light")}" alt="${esc(`${x.alt} (a local build; test money, made-up companies)`)}" width="408"></picture></a>`;

/** The README's blocks, by their mark: <!-- readme:NAME --> … <!-- /readme --> . */
export const readmeBlocks = (): Record<string, string> => ({
  hero: heroLine(),
  buttons: rows(BUTTONS.map((b) => pictureOf(`btn-${b.slug}`, b.alt, String(b.w), b.href)), 3),
  cards: `<p align="center">\n${rows(cards().map((k) => pictureOf(`card-${k.slug}`, `${k.title}. ${k.line}`, "262", k.href)), 3)}\n</p>`,
  architecture: `<a href="docs/architecture.md"><picture><source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="${DIR}/architecture-narrow-dark.svg"><source media="(max-width: 600px)" srcset="${DIR}/architecture-narrow-light.svg"><source media="(prefers-color-scheme: dark)" srcset="${DIR}/architecture-dark.svg"><img src="${DIR}/architecture-light.svg" alt="${esc(ARCH_ALT)}" width="100%"></picture></a>`,
  demo: readmeDemoLine(),
  product: `<p align="center">\n${rows(PRODUCT.map(productLine), 2)}\n</p>`,
  proof: `<p align="center">\n${rows(tiles().map((x) => pictureOf(`proof-${x.slug}`, x.alt, "172", x.href)), 4)}\n</p>`,
});
/** The README with its blocks written anew; throws when a mark is missing. */
export function withReadmeBlocks(md: string): string {
  for (const [name, body] of Object.entries(readmeBlocks())) {
    const from = `<!-- readme:${name} -->\n`, i = md.indexOf(from), j = md.indexOf("\n<!-- /readme -->", i);
    if (i < 0 || j < 0) throw new Error(`README.md has no <!-- readme:${name} --> block`);
    md = md.slice(0, i + from.length) + body + md.slice(j);
  }
  return md;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  mkdirSync(new URL(`${DIR}/`, ROOT), { recursive: true });
  const files = readmeVisuals();
  for (const f of readdirSync(new URL(`${DIR}/`, ROOT))) if (!files[`${DIR}/${f}`]) rmSync(new URL(`${DIR}/${f}`, ROOT));
  for (const [f, s] of Object.entries(files)) writeFileSync(new URL(f, ROOT), s);
  writeFileSync(new URL("README.md", ROOT), withReadmeBlocks(read("README.md")));
  console.log(`wrote ${Object.keys(files).length} files in ${DIR} and their lines in README.md`);
}
