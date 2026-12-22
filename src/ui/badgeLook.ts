// The badges of the repository's pages in the site's ink and teal (22 Dec 2026, the owner: the README in the site's look).
// Two colours: teal, and slate for a limit, a warning or a plain fact; the words say which. Red and orange stay for the
// one badge that can report a bad night (scripts/agents-night.ts). The generators colour their badges with badgeColour;
// `npm run pages` puts hand-written pages through restyleBadges.
export const BADGE_INK = "0b1c2c", BADGE_TEAL = "007f78", BADGE_SLATE = "46596a";
const SLATE = new Set(["475569", "64748b", "6b7280", "c0c0c0", "f59e0b", "d97706", "ca8a04", "b45309", "f43f5e", "be123c", "dc2626", "ff0000", BADGE_SLATE]);
const KEPT = new Set(["b91c1c", "c2410c"]);
/** The colour a badge gets, from the one it was written with. */
export const badgeColour = (hex: string): string => (KEPT.has(hex) ? hex : SLATE.has(hex) ? BADGE_SLATE : BADGE_TEAL);

const REPO = "agamemnon-coder/x402-business-agents";
/** CI on main, read live by shields.io, in the look of the badges beside it. */
export const CI_SHIELD = `https://img.shields.io/github/actions/workflow/status/${REPO}/ci.yml?branch=main&style=flat-square&labelColor=${BADGE_INK}&color=${BADGE_TEAL}&label=CI`;

/** A page with every shields.io badge in the two colours; run twice, it changes nothing more. */
export function restyleBadges(md: string): string {
  return md
    .replaceAll(`https://github.com/${REPO}/actions/workflows/ci.yml/badge.svg?branch=main`, CI_SHIELD)
    .replace(/https:\/\/img\.shields\.io\/(?:\([^()\s"]*\)|[^()\s"])+/g, (url) => url
      .replace(/^(https:\/\/img\.shields\.io\/badge\/[^?]*-)([0-9a-f]{6})(?=\?|$)/, (_, head: string, hex: string) => head + badgeColour(hex))
      .replace(/([?&;]labelColor=)[0-9a-f]{6}/, `$1${BADGE_INK}`)
      .replace(/([?&;]color=)([0-9a-f]{6})/, (_, head: string, hex: string) => head + badgeColour(hex)));
}
