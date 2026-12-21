// /security's visuals (4 December 2026, owner: "Purser Security its own place on the site"): the trust globe as the
// page's hero picture (the 1080 x 1080 still on a phone, the 1600 x 900 one wider), the seven-layer trust architecture
// under it (the tall drawing on a phone, the wide one wider), the six layer cards, and the cards as one PDF. Every file is
// the site's own (src/servers/dashboard.ts serves docs/assets/security/web/ and the architecture SVGs at /assets/security-*),
// so the page's policy is unchanged: still pictures, no script, nothing from another host (the interactive globe's
// three.js page is not embedded). Each card's words and statuses are read from the generated cards-data.js
// (scripts/security-visuals/cards.ts, from status.ts), never written here.
import { readFileSync } from "node:fs";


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

// 13 Dec 2026 (the owner on the live page: "make it much cleaner and better"): the globe, the architecture and the six
// cards no longer show on /security (their renders carry green, orange and a clipped wordmark); the site still serves
// every file above, and the README and the docs link them.

export const VISUALS_CSS = `.sxv-globe { margin: 0; background: #000; }
.sxv-globe picture, .sxv-globe img { display: block; width: 100%; height: auto; max-width: 1600px; margin: 0 auto; }
.sxv-layers { display: grid; gap: 14px; scroll-margin-top: 120px; }
.sxv-layers h2 { margin: 0; font-size: clamp(22px, 2.2vw, 28px); font-weight: 600; letter-spacing: -.02em; line-height: 1.2; }
.sxv-layers h3 { margin: 10px 0 0; font-size: 18px; font-weight: 600; }
.sxv-lede { margin: 0; color: var(--muted, #667085); font-size: 16px; line-height: 1.55; }
.sxv-a img { display: block; width: 100%; height: auto; border-radius: 14px; }
.sxv-cards { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); }
.sxv-cards figure { margin: 0; }
.sxv-cards img { display: block; width: 100%; height: auto; border-radius: 14px; background: #000; }
.sxv-cards figcaption { margin-top: 6px; font-size: 16px; font-weight: 600; }
.sxv-dl { margin: 4px 0 0; }`;
