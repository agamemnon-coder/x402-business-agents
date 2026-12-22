// The static files the public pages link with a content version in their address (site audit, 19 Nov,
// docs/evidence/site-quality.md finding 6: "Use efficient cache lifetimes"). Each version is the first 12 hex digits of
// the SHA-256 of the bytes served at /assets/<name>; test/site-audit-fixes.test.ts holds each to its file, so a new
// file without a new version fails there. The Worker sends a year's immutable cache only when the address's ?v= is the
// version of the bytes it serves (worker/src/core.ts, Pages.versions, computed from the bytes at build): a stale or
// missing ?v= gets the usual day. No file system here: Purser Cloud's pages import it too.

export const ASSET_VERSIONS = {
  "inter.woff2": "3100e775e861",
  "mona-sans.woff2": "5ea3740633e5",
  "globe-land.txt": "290165f41167",
  "globe-light.webp": "0b455dba65c4",
  "globe-dark.webp": "90451b5a5262",
  "purser-motion.js": "42d2aff023b9",
  "purser-rails.js": "0a657e64e64b",
  "purser-plate.js": "ac41d7a5492e",
  "plate-waiting-light.webp": "def5253d8799",
  "plate-waiting-light-small.webp": "27c6c438ca2a",
  "plate-waiting-dark.webp": "de392c6a7e26",
  "plate-waiting-dark-small.webp": "5be5830300d4",
  "plate-signed-light.webp": "f088fae55928",
  "plate-signed-light-small.webp": "7b2bfc276775",
  "plate-signed-dark.webp": "3d612161a544",
  "plate-signed-dark-small.webp": "6cab7b988733",
  "plate-refused-light.webp": "2694809ca1d3",
  "plate-refused-light-small.webp": "65a58b79a679",
  "plate-refused-dark.webp": "e5cdb582e17a",
  "plate-refused-dark-small.webp": "5501064f7ec5",
  "rail-airwallex-light.webp": "1de34fa460cf",
  "rail-airwallex-dark.webp": "7b986cc27c2b",
  "rail-alta-light.webp": "a5369bc1ec44",
  "rail-alta-dark.webp": "c66406b412d4",
  "rail-visa-light.webp": "ef82cbcf7e5d",
  "rail-visa-dark.webp": "d3b0fb4df59b",
  "rail-t0-light.webp": "8bd1b789d570",
  "rail-t0-dark.webp": "385a9df2f425",
  "logo-airwallex.png": "8ff76b83dde9",
  "logo-claude-slate.svg": "02737f748297",
} as const;

export type VersionedAsset = keyof typeof ASSET_VERSIONS;

/** The file's name with its version: "<name>?v=<version>", relative like every link on the pages (prefix "/" or "assets/" as needed). */
export const versioned = (name: VersionedAsset): string => `${name}?v=${ASSET_VERSIONS[name]}`;

/** The Cache-Control of a static file whose address carries its content version: a year, never revalidated. */
export const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";
/** The Cache-Control of a static file asked for without its version (or with an old one): a day, as before. */
export const DAY_CACHE = "public, max-age=86400";
