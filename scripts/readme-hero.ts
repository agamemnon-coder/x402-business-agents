// The README's hero (22 Dec 2026, the owner: the site's look on GitHub, then "3d or depth"): Home's first screen as one
// picture. Left, Home's headline and lead; right, the seal of the recorded demo payment (DEMO_RECORD), drawn from its real
// terms_sha256 by the site's own module, in relief. It moves by itself and round: the empty rings of a payment nobody
// signed; the seal is engraved; a light passes over it; then one cent is asked for on top, and the right half, drawn from
// the hash of the terms that were asked, lifts and turns red. The words in the middle are the demo's own (DEMO_COPY).
//
// GitHub shows it in an <img>: no script, nothing loaded, the words as outlines (scripts/mona.ts), CSS opacity and
// transform only. A reader who asks for less motion sees the signed seal, still; so does a reader whose browser does not
// run the animation. Two layouts, wide and, for a phone, narrow (the README picks with a media query, as for the demo).
// `npm run readme:visuals` writes it; test/readme-visuals.test.ts holds the files to it, under HERO_MAX bytes each.
import { HERO } from "../src/config/brand.js";
import { HOME_LEAD } from "../src/redesign/home.js";
import { DEMO_COPY, DEMO_LIMIT, SIGNED, euros } from "../src/redesign/homeDemo.js";
import { line, width, type Cut } from "./mona.js";
import { C, FEATHER, esc } from "./page-kit.js";
import { demoFigures, DEMO_RECORD } from "./readme-demo-svg.js";
import { GRID, SEAL, SECTORS, blankRings, sectorInk, sectorPaths, type Theme } from "./seal-svg.js";

export type Layout = "wide" | "narrow";
/** The most a hero file may weigh. */
export const HERO_MAX = 400 * 1024;
/** One round, in seconds, and when each thing happens in it. */
const ROUND = 18, AT = { engrave: 2.2, change: 9.2, fade: 16.4 } as const;
/** From one sector to the next: the seal is engraved round, not all at once. */
const STEP = 0.06;
const pct = (s: number) => `${((s / ROUND) * 100).toFixed(1)}%`;

/** What signed the recorded payment: a passkey alone. The seal is drawn, and its line written, from that and claims no more. */
const SIGNATURES = "passkey";

/** The seal's two hashes, from the recorded payment: what was signed, and what was asked with one cent more. */
export function heroHashes(): { signed: string; asked: string } {
  const f = demoFigures(), cents = (s: string) => Math.round(Number(s.replace(/,/g, "")) * 100);
  if (cents(f.invoice.amount) !== SIGNED.cents || cents(f.refused.amount) !== SIGNED.cents + 1 || f.invoice.vendor !== SIGNED.vendor) throw new Error(`${DEMO_RECORD} is no longer the payment Home's demo shows`);
  return { signed: f.signed, asked: f.refused.sent };
}

/** Words round the seal, as the site's microprint: each letter an outline drawn once (into glyphs), used at its angle. */
function micro(glyphs: Map<string, string>, text: string, cx: number, cy: number, r: number, px: number, fill: string, from: number, to: number): string {
  const chars = [...`${text}   `.repeat(SEAL.repeats(text, r, px))], wide = (ch: string) => (ch === " " ? px * 0.32 : width(ch, px, "strong", 0) + px * 0.06);
  const k = (Math.PI * 2 * r) / chars.reduce((s, ch) => s + wide(ch), 0);
  let at = 0, out = "";
  for (const ch of chars) {
    const w = wide(ch) * k, a = ((at + w / 2) / r) * (180 / Math.PI);
    at += w;
    if (ch === " " || a < from || a >= to) continue;
    if (!glyphs.has(ch)) glyphs.set(ch, line(ch, 0, -r, { size: px, cut: "strong", fill, anchor: "middle", track: 0 }).replace(/ fill="[^"]*"/, "").replace("<path", `<path id="m${glyphs.size}"`));
    out += `<use href="#m${[...glyphs.keys()].indexOf(ch)}" transform="rotate(${a.toFixed(1)})"/>`;
  }
  return `<g transform="translate(${cx} ${cy})" fill="${fill}">${out}</g>`;
}

function wrap(s: string, size: number, cut: Cut, room: number): string[] {
  const out: string[] = [];
  for (const w of s.split(" ")) { const next = out.length ? `${out[out.length - 1]} ${w}` : w; if (out.length && width(next, size, cut) <= room) out[out.length - 1] = next; else out.push(w); }
  return out;
}

export const HERO_SAYS = `Purser. ${HERO} ${HOME_LEAD} Beside it, moving: a payment of ${euros(SIGNED.cents)} to ${SIGNED.vendor} waits as empty rings; you sign, and its seal is engraved, drawn from the fingerprint of the exact terms; one cent more is asked, the right half no longer fits and turns red: refused, nothing more was paid. Test money only.`;

/** The hero, one theme and one layout; still: the signed seal alone, for a reader who asks for less motion. */
export function heroSvg(theme: Theme, layout: Layout, still = false): string {
  const c = C[theme], h = heroHashes(), wide = layout === "wide", dark = theme === "dark";
  const W = wide ? 1280 : 760, H = wide ? 606 : 1440, R = wide ? 226 : 270, cx = wide ? 976 : W / 2, cy = wide ? 280 : 990;
  const half = SECTORS / 2, wait = DEMO_COPY.idle.map((l) => l.replace("{limit}", `€${DEMO_LIMIT.start}`)), signedSay = ["Signed with your passkey."], [no, yours, rest] = DEMO_COPY.refusedSay.map((l) => l.replace("{amount}", euros(SIGNED.cents))), refusedSay = [`${no} ${yours}`, rest!];

  // ---- the seal: every sector's lines once, then shadow, ink and light from the same lines ----
  const defs: string[] = [], shadow: string[] = [], ink: string[] = [], light: string[] = [], red = { shadow: [] as string[], ink: [] as string[], light: [] as string[] };
  const use = (id: string, more = "") => `<use href="#${id}"${more}/>`;
  for (let k = 0; k < SECTORS; k++) {
    const p = sectorPaths(h.signed, R, k, SIGNATURES), cls = k < half ? "r" : "s", d = ` style="animation-delay:${(k * STEP).toFixed(2)}s"`;
    defs.push(...p.map((f) => `<path id="${f.ink}${k}" d="${f.d}"/>`));
    shadow.push(`<g class="${cls}"${d}>${p.map((f) => use(`${f.ink}${k}`)).join("")}</g>`);
    ink.push(`<g class="${cls}"${d}>${p.map((f) => use(`${f.ink}${k}`, ` stroke="${sectorInk(theme, f.ink, k)}"`)).join("")}</g>`);
    light.push(`<g class="${cls}"${d}><g class="l" style="animation-delay:${(-ROUND / 2 + (k / SECTORS) * (ROUND / 2)).toFixed(2)}s">${p.map((f) => use(`${f.ink}${k}`)).join("")}</g></g>`);
    if (k >= half || still) continue;
    const q = sectorPaths(h.asked, R, k, SIGNATURES);
    defs.push(...q.map((f) => `<path id="${f.ink}x${k}" d="${f.d}"/>`));
    red.shadow.push(`<g class="x"${d}>${q.map((f) => use(`${f.ink}x${k}`)).join("")}</g>`);
    red.ink.push(`<g class="x"${d}>${q.map((f) => use(`${f.ink}x${k}`, ` stroke="${sectorInk(theme, f.ink, k, true)}"`)).join("")}</g>`);
    red.light.push(`<g class="x"${d}>${q.map((f) => use(`${f.ink}x${k}`)).join("")}</g>`);
  }
  // The light stands top left. In the dark the shadow side is deep and the light side catches a little.
  const S = dark ? { shadow: "#000", so: 0.75, light: "#ffffff", lo: 0.5 } : { shadow: "#0b1c2c", so: 0.3, light: "#ffffff", lo: 0.95 };
  const g = (dx: number, dy: number, w: number, more: string, body: string) => `<g transform="translate(${cx + dx} ${cy + dy})scale(${1 / GRID})" stroke-width="${w * GRID}"${more}>${body}</g>`;
  const relief = (o: { shadow: string[]; ink: string[]; light: string[] }, lo = S.lo) =>
    g(0.9, 1.2, 0.9, ` stroke="${S.shadow}" opacity="${S.so}"`, o.shadow.join("")) + g(0, 0, 0.95, "", o.ink.join("")) + g(-0.5, -0.65, 0.4, ` stroke="${S.light}" opacity="${lo}"`, o.light.join(""));

  // ---- the words: the payee, the amount and one word in the middle; what it means under the seal, the demo's own line ----
  const big = wide ? 37 : 45, name = wide ? 16 : 22, word = wide ? 21 : 28, cap = wide ? 20 : 31, capY = cy + R * 1.13 + (wide ? 44 : 58);
  const state = (cls: string, amount: string, one: string, says: readonly string[], fill: string) => {
    const w = width(amount, big, "display");
    return `<g class="${cls}">${line(SIGNED.vendor, cx, cy - big * 0.92, { size: name, cut: "text", fill: c.sub, anchor: "middle" })}${line(amount, cx, cy + big * 0.24, { size: big, cut: "display", fill, anchor: "middle" })}` +
      (cls === "t3" ? `<rect x="${(cx + w / 2 - big * 0.4).toFixed(1)}" y="${(cy + big * 0.36).toFixed(1)}" width="${(big * 0.4).toFixed(1)}" height="${(big * 0.08).toFixed(1)}" rx="1" fill="${fill}"/>` : "") +
      line(one, cx, cy + big * 1.18, { size: word, cut: "strong", fill, anchor: "middle" }) +
      (wide ? [says.join(" ")] : says).map((t, n) => line(t, cx, capY + n * cap * 1.4, { size: cap, cut: "text", fill: c.sub, anchor: "middle" })).join("") + `</g>`;
  };
  const words = still ? state("t2", euros(SIGNED.cents), "Signed", signedSay, c.title) : state("t1", euros(SIGNED.cents), "Waiting", wait, c.title) + state("t2", euros(SIGNED.cents), "Signed", signedSay, c.title) + state("t3", euros(SIGNED.cents + 1), "Refused", refusedSay, c.bad);
  const say = { payee: SIGNED.vendor, invoice: SIGNED.no, due: SIGNED.dueLong }, mr = R * 1.075, mp = wide ? 7.4 : 10, glyphs = new Map<string, string>();
  const signedMicro = SEAL.micro({ ...say, amount: euros(SIGNED.cents) }), askedMicro = SEAL.micro({ ...say, amount: euros(SIGNED.cents + 1) });

  // ---- the headline ----
  const x = wide ? 64 : 52, hs = wide ? 70 : 88, lead = wide ? 23 : 33, brandY = wide ? 78 : 84, m = wide ? 38 : 48, heads = ["AI pays your", "invoices. Your", "Face ID signs", "the big ones."];
  if (heads.join(" ") !== HERO) throw new Error("HERO changed: break its new words over the hero's four lines");
  const h0 = wide ? 184 : 208, l0 = h0 + hs * 3 + (wide ? 62 : 72), leads = wrap(HOME_LEAD, lead, "text", wide ? 500 : W - 2 * x);
  const left = `<g transform="translate(${x} ${brandY - m * 0.76})"><rect width="${m}" height="${m}" rx="${m * 0.3}" fill="${dark ? "#eef4f6" : c.title}"/><g transform="translate(${m * 0.233} ${m * 0.233})scale(${(m / 45).toFixed(3)})" fill="none" stroke="${dark ? c.bg : "#fff"}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${FEATHER}"/></g></g>` +
    line("Purser", x + m + 13, brandY, { size: m * 0.72, cut: "display", fill: c.title }) +
    heads.map((t, i) => line(t, x - hs * 0.05, h0 + i * hs, { size: hs, cut: "display", fill: c.title, track: -45 })).join("") +
    leads.map((t, i) => line(t, x, l0 + i * lead * 1.46, { size: lead, cut: "text", fill: c.sub })).join("") +
    (wide ? line("Test money only.", x, capY, { size: 18, cut: "text", fill: c.sub }) : line("Test money only.", W - x, brandY, { size: 25, cut: "text", fill: c.sub, anchor: "end" }));

  const on = (a: number, b: number) => `0%,${pct(a)}{opacity:0}${pct(a + 0.5)},${pct(b)}{opacity:1}${pct(b + 0.5)},100%{opacity:0}`;
  // The half that was asked: its own plate, over the signed one, with an edge that catches the light.
  const P = +(R * 1.13).toFixed(1), plate = `<path d="M${cx} ${cy - P}a${P} ${P} 0 0 1 0 ${2 * P}z" fill="${dark ? "#1b1214" : "#fffaf8"}"/><path d="M${cx + 0.6} ${cy - P}V${cy + P}" stroke="${dark ? "#ff7a52" : "#ffffff"}" stroke-opacity="${dark ? ".5" : "1"}" stroke-width="1.4"/><path d="M${cx} ${cy - P}a${P} ${P} 0 0 1 0 ${2 * P}" fill="none" stroke="${c.bad}" stroke-opacity=".4" stroke-width="1.2"/>`;
  const disc = R * 1.02;
  const round = [micro(glyphs, signedMicro, cx, cy, mr, mp, c.title, 180, 361), micro(glyphs, signedMicro, cx, cy, mr, mp, c.title, 0, 180), micro(glyphs, askedMicro, cx, cy, mr, mp, c.bad, 0, 180)];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(still ? HERO_STILL : HERO_SAYS)}">
${still ? "" : `<style>
.s{animation:s ${ROUND}s linear infinite both}.r{animation:r ${ROUND}s linear infinite both}.x,.t1,.t3,.b{opacity:0}.x{animation:x ${ROUND}s linear infinite both}
.b{animation:b ${ROUND}s linear infinite both}.t1{animation:t1 ${ROUND}s linear infinite both}.t2{animation:t2 ${ROUND}s linear infinite both}.t3{animation:t3 ${ROUND}s linear infinite both}
.l{opacity:.5;animation:l ${ROUND / 2}s ease-in-out infinite}
.up{animation:up ${ROUND}s cubic-bezier(.3,0,.2,1) infinite both}.dn{opacity:0;animation:dn ${ROUND}s cubic-bezier(.3,0,.2,1) infinite both}
@keyframes s{${on(AT.engrave, AT.fade)}}@keyframes r{${on(AT.engrave, AT.change)}}@keyframes x{${on(AT.change, AT.fade)}}
@keyframes b{0%,${pct(AT.engrave + 0.4)}{opacity:1}${pct(AT.engrave + 2.2)},${pct(AT.fade + 0.2)}{opacity:0}${pct(ROUND - 0.1)},100%{opacity:1}}
@keyframes t1{0%,${pct(AT.engrave + 0.7)}{opacity:1}${pct(AT.engrave + 1.2)},${pct(ROUND - 0.6)}{opacity:0}100%{opacity:1}}
@keyframes t2{0%,${pct(AT.engrave + 1.2)}{opacity:0}${pct(AT.engrave + 1.7)},${pct(AT.change)}{opacity:1}${pct(AT.change + 0.4)},100%{opacity:0}}
@keyframes t3{0%,${pct(AT.change + 0.5)}{opacity:0}${pct(AT.change + 1)},${pct(AT.fade + 0.4)}{opacity:1}${pct(AT.fade + 0.9)},100%{opacity:0}}
@keyframes l{0%,58%,100%{opacity:.2}20%,36%{opacity:1}}
@keyframes up{0%,${pct(AT.change)}{transform:none}${pct(AT.change + 1.6)},${pct(AT.fade)}{transform:translate(12px,-9px)}100%{transform:none}}
@keyframes dn{0%,${pct(AT.change)}{opacity:0}${pct(AT.change + 1.6)},${pct(AT.fade)}{opacity:1}${pct(AT.fade + 1.2)},100%{opacity:0}}
@media (prefers-reduced-motion: reduce){.s,.r,.x,.b,.t1,.t2,.t3,.l,.up,.dn{animation:none}}
</style>
`}<defs>
<radialGradient id="dg" cx=".38" cy=".3" r=".8"><stop offset="0" stop-color="${dark ? "#132c40" : "#ffffff"}"/><stop offset=".62" stop-color="${dark ? "#0a1825" : "#f5f9f9"}"/><stop offset="1" stop-color="${dark ? "#050d15" : "#dfe8ea"}"/></radialGradient>
<radialGradient id="ds" cx=".5" cy=".5" r=".5"><stop offset=".84" stop-color="${dark ? "#000" : "#0b1c2c"}" stop-opacity="${dark ? ".6" : ".22"}"/><stop offset="1" stop-color="${dark ? "#000" : "#0b1c2c"}" stop-opacity="0"/></radialGradient>
<linearGradient id="dr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="${dark ? ".28" : "1"}"/><stop offset=".5" stop-color="${c.line}"/><stop offset="1" stop-color="${dark ? "#000" : "#9fb0b8"}"/></linearGradient>
${defs.join("\n")}
${[...glyphs.values()].join("")}
</defs>
<rect width="${W}" height="${H}" rx="12" fill="${c.bg}"/>
${left}
<ellipse cx="${cx + 9}" cy="${cy + 16}" rx="${(R * 1.24).toFixed(1)}" ry="${(R * 1.24).toFixed(1)}" fill="url(#ds)"/>
${still ? "" : `<circle class="dn" cx="${cx + 20}" cy="${cy + 20}" r="${(R * 1.2).toFixed(1)}" fill="url(#ds)"/>
`}<circle cx="${cx}" cy="${cy}" r="${(R * 1.13).toFixed(1)}" fill="url(#dg)" stroke="url(#dr)" stroke-width="1.6"/>
${still ? "" : `<g class="b">${blankRings(cx, cy, disc, theme, SIGNATURES)}</g>`}
<g fill="none">${relief({ shadow, ink, light }, still ? S.lo * 0.4 : S.lo)}</g>
<g class="s" style="animation-delay:.9s">${round[0]}</g><g class="r">${round[1]}</g>
${still ? "" : `<g class="up"><g class="x">${plate}</g><g fill="none">${relief(red, S.lo * 0.55)}</g><g class="x" style="animation-delay:.4s">${round[2]}</g></g>`}
${words}
<rect x=".6" y=".6" width="${W - 1.2}" height="${H - 1.2}" rx="11.4" fill="none" stroke="${c.line}" stroke-width="1.2"/>
</svg>
`;
  // Still: no delays, no classes, nothing that waits to be shown.
  return still ? svg.replace(/ (?:style="animation-delay:[^"]*"|class="(?:s|r|l|t2)")/g, "") : svg;
}

export const HERO_STILL = `Purser. ${HERO} ${HOME_LEAD} Beside it, the seal of a signed payment of ${euros(SIGNED.cents)} to ${SIGNED.vendor}, drawn from the fingerprint of its exact terms. Test money only.`;
const HERO_DIR = "docs/assets/readme/v2";
const heroFile = (layout: Layout, theme: Theme, still = false) => `${HERO_DIR}/hero-${layout}-${theme}${still ? "-still" : ""}.svg`;
export const heroFiles = (): Record<string, string> => Object.fromEntries((["wide", "narrow"] as const).flatMap((l) => (["light", "dark"] as const).flatMap((t) => [false, true].map((s) => [heroFile(l, t, s), heroSvg(t, l, s)]))));
/**
 * The README's first line: the still picture for a reader who asks for less motion (the page's media query decides; not
 * every browser passes that wish on into a picture), the narrow one under 600 px, each theme's own.
 */
export function heroLine(site: string): string {
  const src = (media: string, file: string) => `<source media="${media}" srcset="${file}">`, less = "(prefers-reduced-motion: reduce)", phone = "(max-width: 600px)", dark = "(prefers-color-scheme: dark)";
  return `<a href="${site}"><picture>${src(`${less} and ${phone} and ${dark}`, heroFile("narrow", "dark", true))}${src(`${less} and ${phone}`, heroFile("narrow", "light", true))}${src(`${less} and ${dark}`, heroFile("wide", "dark", true))}${src(less, heroFile("wide", "light", true))}` +
    `${src(`${phone} and ${dark}`, heroFile("narrow", "dark"))}${src(phone, heroFile("narrow", "light"))}${src(dark, heroFile("wide", "dark"))}<img src="${heroFile("wide", "light")}" alt="${esc(HERO_SAYS)}" width="100%"></picture></a>`;
}
