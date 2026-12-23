// The Airwallex logo as the site serves it. The logo is the official file (src/ui/logos/airwallex.png,
// docs/assets/logos/SOURCES.md), kept unaltered in the repository; the pages are served a copy of the same artwork scaled
// to 306 x 42 (src/ui/logos/airwallex-306x42.png: resized only, not redrawn or recoloured; site audit, 19 Nov). Shown on a
// white ground in both themes (the file is a dark wordmark with no light version). "Built on" only: never "partner",
// "endorsed" or "certified". (The header's badge left on 11 Dec 2026, its code on 21 Dec 2026: no page drew it any more.)

import { ASSET_VERSIONS } from "./assetVersions.js";

/**
 * The site serves the file here (src/servers/dashboard.ts LOGOS). Purser Cloud's pages load it from the site, absolute
 * (their CSP allows the site's origin for images: cloud/src/console.ts consoleCsp): one copy, no bytes in the Worker.
 */
export const AIRWALLEX_LOGO_PATH = "/assets/logo-airwallex.png";
/** The address the pages use: the path with the file's content version, so the Worker may cache it for a year. */
export const AIRWALLEX_LOGO_SRC = `${AIRWALLEX_LOGO_PATH}?v=${ASSET_VERSIONS["logo-airwallex.png"]}`;
/** The scaled copy the site serves, and the official file it is scaled from (kept byte for byte). */
export const AIRWALLEX_LOGO_FILE = "src/ui/logos/airwallex-306x42.png";
export const AIRWALLEX_LOGO_ORIGINAL = "src/ui/logos/airwallex.png";
/** The served file's own size (306 × 42; the original is 2435 × 334). */
export const AIRWALLEX_LOGO_SIZE = { width: 306, height: 42 } as const;
