// /security's visuals (4 December 2026, owner: "Purser Security its own place on the site"): the trust globe as the
// page's hero picture (the 1080 x 1080 still on a phone, the 1600 x 900 one wider), the seven-layer trust architecture
// under it (the tall drawing on a phone, the wide one wider), the six layer cards, and the cards as one PDF. Every file is
// the site's own (src/servers/dashboard.ts serves docs/assets/security/web/ and the architecture SVGs at /assets/security-*),
// so the page's policy is unchanged: still pictures, no script, nothing from another host (the interactive globe's
// three.js page is not embedded). Each card's words and statuses are read from the generated cards-data.js
// (scripts/security-visuals/cards.ts, from status.ts), never written here.
import { readFileSync } from "node:fs";
import { esc } from "./ui.js";

const ROOT = new URL("../../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, ROOT), "utf8");

/** The site's paths of the visuals, and the repository files each one is. */
export const SECURITY_VISUALS: Record<string, { file: string; type: string }> = {
  "security-trust-globe-1600x900.webp": { file: "docs/assets/security/web/trust-globe-1600x900.webp", type: "image/webp" },
  "security-trust-globe-1080x1080.webp": { file: "docs/assets/security/web/trust-globe-1080x1080.webp", type: "image/webp" },
  "security-trust-globe-3200x1800.webp": { file: "docs/assets/security/web/trust-globe-3200x1800.webp", type: "image/webp" },
  "security-trust-globe-2160x2160.webp": { file: "docs/assets/security/web/trust-globe-2160x2160.webp", type: "image/webp" },
  "security-trust-architecture-light.svg": { file: "docs/assets/security/trust-architecture-light.svg", type: "image/svg+xml" },
  "security-trust-architecture-dark.svg": { file: "docs/assets/security/trust-architecture-dark.svg", type: "image/svg+xml" },
  "security-trust-architecture-tall-light.svg": { file: "docs/assets/security/trust-architecture-tall-light.svg", type: "image/svg+xml" },
  "security-trust-architecture-tall-dark.svg": { file: "docs/assets/security/trust-architecture-tall-dark.svg", type: "image/svg+xml" },
  "security-purser-security-cards.pdf": { file: "docs/assets/security/web/purser-security-cards.pdf", type: "application/pdf" },
  ...Object.fromEntries(["01-passkeys", "02-families", "03-notaries", "04-transparency", "05-ai", "06-appliance"].map((c) => [`security-card-${c}.webp`, { file: `docs/assets/security/web/card-${c}.webp`, type: "image/webp" }])),
};

interface CardData { id: string; n: number; eyebrow: string; title: string; copy: string; pills: { text: string; status: string }[] }
/** The cards as generated (docs/assets/security/cards/cards-data.js), and the statuses' words. */
export function cardsData(text: string = read("docs/assets/security/cards/cards-data.js")): { asOf: string; cards: CardData[]; status: Record<string, { label: string }> } {
  const grab = (name: string) => {
    const m = new RegExp(`^export const ${name} = (.*);$`, "m").exec(text);
    if (!m) throw new Error(`docs/assets/security/cards/cards-data.js has no ${name}`);
    return JSON.parse(m[1]!) as unknown;
  };
  return { asOf: grab("AS_OF") as string, cards: grab("CARDS") as CardData[], status: grab("STATUS") as Record<string, { label: string }> };
}

/** The trust network's words for the globe's alt text, from status.json (the globe's own data). */
export function globeAlt(text: string = read("docs/assets/security/status.json")): string {
  const s = JSON.parse(text) as { as_of?: string; network: { label: string; status: string }[] };
  const words: Record<string, string> = { live: "live", integrated: "integrated, not live", progress: "in progress", planned: "planned" };
  const by = new Map<string, string[]>();
  for (const n of s.network) by.set(words[n.status] ?? n.status, [...(by.get(words[n.status] ?? n.status) ?? []), n.label]);
  return `The Purser Security trust network, statuses as of ${s.as_of ?? "4 December 2026"}: ${[...by].map(([w, ls]) => `${[...new Set(ls)].join(", ")} ${w}`).join("; ")}. Test money only.`;
}

/**
 * The globe at two sizes for each shape (4 Dec 2026, later, owner: it "looks blurry or soft on a large screen"): the
 * 1600 x 900 copy alone was drawn 2880 px wide on a 1440 px window at 2x. Now the browser picks by the width it draws
 * (sizes: the page's width, at most 1600 px): the 1600 or the render's own 3200 x 1800, and on a phone the 1080 or the
 * 2160 x 2160. The same render, scaled, not redrawn (scripts/security-visuals/web.ts).
 */
export const GLOBE = {
  wide: [["security-trust-globe-1600x900.webp", 1600], ["security-trust-globe-3200x1800.webp", 3200]],
  phone: [["security-trust-globe-1080x1080.webp", 1080], ["security-trust-globe-2160x2160.webp", 2160]],
} as const;
const set = (files: readonly (readonly [string, number])[]) => files.map(([f, w]) => `/assets/${f} ${w}w`).join(", ");

/** The globe: the page's first picture. */
export function globeHtml(): string {
  return `<section class="sxv sxv-globe" aria-label="${esc("The trust network")}">
<picture class="sxv-g"><source media="(max-width: 640px)" srcset="${set(GLOBE.phone)}" sizes="100vw" width="1080" height="1080"><img src="/assets/${GLOBE.wide[0][0]}" srcset="${set(GLOBE.wide)}" sizes="(min-width: 1600px) 1600px, 100vw" alt="${esc(globeAlt())}" width="1600" height="900" loading="eager" fetchpriority="high" decoding="async"></picture>
</section>`;
}

/** The architecture, the cards and the PDF, under the hero. */
export function visualsHtml(d = cardsData()): string {
  const archAlt = `The trust architecture of an agentic payment as of ${d.asOf}, in seven layers from the AI proposal to the bank: AI agents, the policy and execution guard, the CFO's approval, the notary quorum, key transparency and witnesses, code transparency and the bank rails; each part live, integrated (not live), in progress or planned, with its cryptographic families.`;
  // The architecture in light and dark: the page's own theme decides (prefers-color-scheme), as the site's pictures do.
  const arch = `<picture class="sxv-a"><source media="(max-width: 640px) and (prefers-color-scheme: dark)" srcset="/assets/security-trust-architecture-tall-dark.svg"><source media="(max-width: 640px)" srcset="/assets/security-trust-architecture-tall-light.svg"><source media="(prefers-color-scheme: dark)" srcset="/assets/security-trust-architecture-dark.svg"><img src="/assets/security-trust-architecture-light.svg" alt="${esc(archAlt)}" width="1600" height="1234" loading="lazy" decoding="async"></picture>`;
  const card = (c: CardData) => `<li><figure><img src="/assets/security-card-${String(c.n).padStart(2, "0")}-${esc(c.id)}.webp" alt="${esc(`${c.eyebrow}: ${c.title} ${c.copy} ${c.pills.map((p) => `${p.text}: ${d.status[p.status]?.label ?? p.status}`).join("; ")}.`)}" width="600" height="600" loading="lazy" decoding="async"><figcaption>${esc(c.title)}</figcaption></figure></li>`;
  return `<section class="card sxv sxv-layers" id="trust-layers" aria-labelledby="sxv-h">
<h2 id="sxv-h">${esc("Seven layers, each with its status")}</h2>
<p class="sxv-lede">${esc(`From the AI proposal to the bank, what holds in each layer, as of ${d.asOf}: live, integrated but not live, in progress or planned. Nothing is drawn as live that no committed record shows.`)}</p>
${arch}
<h3>${esc("The six layers of defence")}</h3>
<ul class="sxv-cards">${d.cards.map(card).join("")}</ul>
<p class="sxv-dl"><a class="sr-btn" href="/assets/security-purser-security-cards.pdf" download>${esc("Download the six layers (PDF)")}</a></p>
</section>`;
}

export const VISUALS_CSS = `.sxv-globe { margin: 0; background: #000; }
.sxv-globe picture, .sxv-globe img { display: block; width: 100%; height: auto; max-width: 1600px; margin: 0 auto; }
.sxv-layers { display: grid; gap: 14px; scroll-margin-top: 120px; }
.sxv-layers h2 { margin: 0; font-size: clamp(22px, 2.2vw, 28px); font-weight: 760; letter-spacing: -.02em; line-height: 1.2; }
.sxv-layers h3 { margin: 10px 0 0; font-size: 20px; font-weight: 720; }
.sxv-lede { margin: 0; color: var(--muted, #667085); font-size: 16px; line-height: 1.55; }
.sxv-a img { display: block; width: 100%; height: auto; border-radius: 14px; }
.sxv-cards { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); }
.sxv-cards figure { margin: 0; }
.sxv-cards img { display: block; width: 100%; height: auto; border-radius: 14px; background: #000; }
.sxv-cards figcaption { margin-top: 6px; font-size: 15px; font-weight: 650; }
.sxv-dl { margin: 4px 0 0; }`;
