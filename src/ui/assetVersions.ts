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
  "purser-plate.js": "8f34e3cf0994",
  "plate-waiting-light.webp": "370bfc78a85b",
  "plate-waiting-light-small.webp": "423259445cae",
  "plate-waiting-dark.webp": "647478f0ce73",
  "plate-waiting-dark-small.webp": "f54ed26b3c53",
  "plate-signed-ab-light.webp": "c97c09accb1a",
  "plate-signed-ab-light-small.webp": "c0af83609f4f",
  "plate-signed-ab-dark.webp": "62efe46af737",
  "plate-signed-ab-dark-small.webp": "42719cbdae45",
  "plate-signed-a-light.webp": "eb3134a11543",
  "plate-signed-a-light-small.webp": "7d12a5a7dd07",
  "plate-signed-a-dark.webp": "cdb88d80657e",
  "plate-signed-a-dark-small.webp": "6448362129a2",
  "plate-signed-b-light.webp": "9815d071a365",
  "plate-signed-b-light-small.webp": "149e6f559b39",
  "plate-signed-b-dark.webp": "893b557fbcd2",
  "plate-signed-b-dark-small.webp": "552635fabee7",
  "plate-refused-ab-light.webp": "5c05443f8133",
  "plate-refused-ab-light-small.webp": "8340584faa14",
  "plate-refused-ab-dark.webp": "2b19d08d6aad",
  "plate-refused-ab-dark-small.webp": "2caae666f0bf",
  "plate-refused-a-light.webp": "4305dc4643cb",
  "plate-refused-a-light-small.webp": "faf53627b626",
  "plate-refused-a-dark.webp": "4ac3d8ac158d",
  "plate-refused-a-dark-small.webp": "2d3c96f3ff61",
  "plate-refused-b-light.webp": "b7635e5e8b8d",
  "plate-refused-b-light-small.webp": "8b2e3d1f57de",
  "plate-refused-b-dark.webp": "93c7d1c90d7c",
  "plate-refused-b-dark-small.webp": "08c25f255df2",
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
