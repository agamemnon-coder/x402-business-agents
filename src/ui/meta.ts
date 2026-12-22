// One set of link-preview tags for every page the relay serves (jury QA, 6 Nov, Q5 and Q8): a description, Open Graph
// title, description and an absolute image (a relative "assets/og.png" was a 404 from /try/sign and is not read by
// every link preview), the Twitter card, and the favicon. The redesigned pages write their own (src/redesign/ui.ts,
// from the same constants); every other page gets them here, put into its <head> when the bundle is built
// (src/relay/assets.ts). Tags only, no script or style, so no page's CSP hash changes.

import { formerlyMetal } from "./formerly.js";
import { CORE_SENTENCE, HERO } from "../config/brand.js";
import { ICON_VERSION } from "./brand/mark.js";
import { SITE_URL } from "./siteUrl.js";

/** The hosted site (src/ui/siteUrl.ts, a module without imports for the site's Worker). */
export { SITE_URL };
/**
 * The link preview's image, absolute: 1200×630, the same file as docs/assets/social-preview.png (`npm run visuals`,
 * src/visuals/svg.ts socialSvg). Since 13 Nov (the owner: the dark square with a tiny line read poorly in chats) the one
 * line large, one small line and the payment's path to Face ID; since 14 Nov "Built on" and the official Airwallex logo.
 * The file name carries the version (OG_FILE, served by the Worker beside the old /assets/og.png): a new name is a new
 * address, so LinkedIn, Slack and the rest fetch the new image instead of the one they cached. No square version.
 * 21 Nov (Max: "the preview banner looks dated"): the new design, dark with the site's purple particle wave, "Payment
 * operations for AI agents.", the Built on Airwallex badge on a white pill and a quiet "Test money only"; og-1121.png; og-1128.png is the same card in the blue of 28 Nov.
 * 21 Dec 2026 (the second design): og-1221.png, the site's paper, its line and the engraving of its notes.
 */
export const OG_FILE = "og-1221.png";
export const OG_IMAGE = `${SITE_URL}/assets/${OG_FILE}`;
export const OG_IMAGE_SIZE = { width: 1200, height: 630 } as const;
/** Every page's preview says the same (the owner, 13 Nov: a long, page-by-page description looked messy in a chat). */
export const OG_TITLE = `Purser · ${HERO} Built on Airwallex.`;
export const OG_DESCRIPTION = "Your AI agents pay suppliers; above their limit, each payment needs your Face ID. Built on Airwallex.";
export const OG_ALT = `Purser. ${HERO} AI agents can make mistakes. So above your limit, nothing is paid until you sign the exact amount. Built on Airwallex. Test money only.`;
/** The one tagline (Q8): the film's line and Home's heading. */
export const TAGLINE_LINE = HERO;
/** What a page says about itself when it says nothing of its own. */
export const SITE_DESCRIPTION = `${HERO} ${CORE_SENTENCE}`;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * The link-preview tags, the same on every page of the site and of Purser Cloud (src/redesign/ui.ts `page`, `withMeta`
 * below, cloud/src/brand.ts): Open Graph and the Twitter card, the one title, the one short sentence, the image with its
 * size and its alt text. Tags only: no page's CSP changes.
 */
/**
 * 30 Nov (the owner): a page may give its own title and description (Home, Try, Proof, Business, Security, Privacy and
 * the other pages of src/redesign/ui.ts `page`), and its canonical address as og:url; without them, the one shared
 * title and sentence above. The image stays the one card.
 */
export function previewTags(o: { url?: string; title?: string; description?: string } = {}): string[] {
  const title = o.title ?? OG_TITLE, description = o.description ?? OG_DESCRIPTION;
  return [
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Purser">',
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    ...(o.url ? [`<meta property="og:url" content="${esc(o.url)}">`] : []),
    `<meta property="og:image" content="${OG_IMAGE}">`,
    '<meta property="og:image:type" content="image/png">',
    `<meta property="og:image:width" content="${OG_IMAGE_SIZE.width}">`,
    `<meta property="og:image:height" content="${OG_IMAGE_SIZE.height}">`,
    `<meta property="og:image:alt" content="${esc(OG_ALT)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(description)}">`,
    `<meta name="twitter:image" content="${OG_IMAGE}">`,
    `<meta name="twitter:image:alt" content="${esc(OG_ALT)}">`,
  ];
}


/**
 * Puts the shared tags into a page's <head>, each only where the page has none of its own. `icon: false` for a page
 * whose CSP allows no image at all (img-src 'none': the CFO's private pages and the system health page), where a favicon
 * link would only be refused.
 */
export function withMeta(html: string, o: { description?: string; icon?: boolean } = {}): string {
  const head = /<head>[\s\S]*?<\/head>/i.exec(html)?.[0];
  if (!head) return formerlyMetal(html);
  const description = o.description ?? SITE_DESCRIPTION;
  const tags = [
    /<meta name="description"/.test(head) ? "" : `<meta name="description" content="${esc(description)}">`,
    ...(/property="og:|name="twitter:/.test(head) ? [] : previewTags()),
    o.icon === false || /rel="icon"/.test(head) ? "" : `<link rel="icon" href="/assets/favicon.svg?v=${ICON_VERSION}" type="image/svg+xml">\n<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png?v=${ICON_VERSION}">`,
  ].filter(Boolean);
  if (!tags.length) return formerlyMetal(html);
  return formerlyMetal(html.replace(/<\/title>/, () => `</title>\n${tags.join("\n")}`));
}
