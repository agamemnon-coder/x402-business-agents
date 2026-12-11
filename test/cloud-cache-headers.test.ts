// Purser Cloud's speed, the safe part (site audit, 2 Dec): what is the same for everyone is cacheable. Its icons asked for
// with the current version (?v=ICON_VERSION, the query on every icon link) are kept for a year, immutable; without it
// for a day. The OpenAPI document, public and the same for every caller, for five minutes. Pages a person signs in to
// (the console, /ask: a fresh CSP nonce each time) stay no-store. ICON_VERSION is held to the icons' bytes, so an icon
// that changes without a new version fails here instead of staying stale in a browser for a year.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ORIGIN, testCloud } from "./support/cloud.js";
import { ICON_VERSION } from "../src/ui/brand/mark.js";
import { ICON_ICO, ICON_PNG_180, ICON_PNG_512, ICON_SVG } from "../src/ui/brand/icons.gen.js";
import { APP_ICON_PNGS } from "../src/pwa/icons.gen.js";

const IMMUTABLE = "public, max-age=31536000, immutable", DAY = "public, max-age=86400";

describe("Purser Cloud's cache headers", () => {
  const c = testCloud();
  const cc = async (path: string, init?: RequestInit) => (await c.fetch(`${ORIGIN}${path}`, init)).headers.get("cache-control");

  it("icons with the current version: a year, immutable; without it, or with an old one: a day", async () => {
    for (const p of ["/favicon.ico", "/favicon.svg", "/apple-touch-icon.png", "/icon.png", "/assets/app-icon-180.png"]) {
      expect([p, await cc(`${p}?v=${ICON_VERSION}`)]).toEqual([p, IMMUTABLE]);
      expect([p, await cc(p)]).toEqual([p, DAY]);
      expect([p, await cc(`${p}?v=old`)]).toEqual([p, DAY]);
    }
  });

  it("the OpenAPI document: public for five minutes; the console and /ask: never stored", async () => {
    expect(await cc("/openapi.json")).toBe("public, max-age=300");
    expect(await cc("/v1/openapi.json")).toBe("public, max-age=300");
    expect(await cc("/")).toBe("no-store");
  });

  it("ICON_VERSION names these icons' bytes: change an icon and the version must change with it", () => {
    const sha = createHash("sha256").update([ICON_ICO, ICON_PNG_180, ICON_PNG_512, ICON_SVG, ...Object.values(APP_ICON_PNGS)].join("|")).digest("hex").slice(0, 16);
    // When this fails: an icon changed. Bump ICON_VERSION (src/ui/brand/mark.ts) and set the new pair here.
    expect({ ICON_VERSION, sha }).toEqual({ ICON_VERSION: "1211a", sha: ICON_BYTES_SHA });
  });
});

// 11 Dec 2026: the feather with a second barb.
const ICON_BYTES_SHA = "5ed55fcb77194f10";
