// The site's copies of the Purser Security visuals (4 December 2026, owner: "Purser Security its own place on the site"):
// the renders in docs/assets/security/ are print size (the globe 3200 x 1800 at 1.7 MB, each card 1200 x 1200, the
// cards' PDF 4 MB), too heavy for the site's Worker, which carries every file it serves. This writes smaller copies into
// docs/assets/security/web/, which src/servers/dashboard.ts serves at /assets/security-<name> for /security
// (src/redesign/securityVisuals.ts): the globe at 1600 x 900 and 1080 x 1080, and at the renders' own 3200 x 1800 and
// 2160 x 2160 for a 2x screen, and each card at 600 x 600 (WebP), and the six cards as a lighter PDF (JPEG pages). The
// pictures say what the renders say: scaled, not redrawn. Run it after `npx tsx
// scripts/security-visuals/globe.ts --render` and `cards.ts --render --pdf`. Needs ImageMagick (`convert`).
//
// npx tsx scripts/security-visuals/web.ts
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "../..");
const SRC = join(ROOT, "docs/assets/security");
const OUT = join(SRC, "web");

/** The cards, in their order (scripts/security-visuals/cards.ts CARDS). */
export const CARD_FILES = ["01-passkeys", "02-families", "03-notaries", "04-transparency", "05-ai", "06-appliance"] as const;
/** The site's files: what each is made from, at what size. */
export const WEB_FILES: { name: string; from: string; size: string; quality: number }[] = [
  { name: "trust-globe-1600x900.webp", from: "trust-globe-3200x1800.png", size: "1600x900", quality: 80 },
  { name: "trust-globe-1080x1080.webp", from: "trust-globe-2160x2160.png", size: "1080x1080", quality: 80 },
  // 4 Dec 2026, later (owner: the globe "looks blurry or soft on a large screen"): the renders at full size too, for a
  // 2x screen (srcset in src/redesign/securityVisuals.ts): a 1440 px window at 2x draws the globe 2880 px wide.
  { name: "trust-globe-3200x1800.webp", from: "trust-globe-3200x1800.png", size: "3200x1800", quality: 80 },
  { name: "trust-globe-2160x2160.webp", from: "trust-globe-2160x2160.png", size: "2160x2160", quality: 80 },
  ...CARD_FILES.map((c) => ({ name: `card-${c}.webp`, from: `cards/purser-security-${c}.png`, size: "600x600", quality: 82 })),
];
export const WEB_PDF = "purser-security-cards.pdf";

if (process.argv[1]?.endsWith("web.ts")) {
  mkdirSync(OUT, { recursive: true });
  // -strip: no metadata (a render's time, the machine); the same input gives the same bytes.
  for (const f of WEB_FILES) execFileSync("convert", [join(SRC, f.from), "-resize", f.size, "-strip", "-quality", String(f.quality), "-define", "webp:method=6", join(OUT, f.name)]);
  execFileSync("convert", [...CARD_FILES.map((c) => join(SRC, `cards/purser-security-${c}.png`)), "-resize", "1000x1000", "-strip", "-quality", "80", "-compress", "jpeg", "-density", "120", "+repage", join(OUT, WEB_PDF)]);
  console.log(`wrote ${WEB_FILES.length + 1} files to docs/assets/security/web/`);
}
