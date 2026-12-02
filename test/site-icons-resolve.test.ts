// favicon.ico 404 (site audit, 2 Dec): every page the site serves, at any depth, links icons and its font at addresses
// the same Worker answers with 200; /favicon.ico itself answers at the root of both Workers (the site, Purser Cloud).
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse } from "../worker/src/core.js";
import { ORIGIN, testCloud } from "./support/cloud.js";

const BASE = "https://site.test";
const PATHS = ["/", "/home", "/proof", "/watch", "/status", "/business", "/security", "/docs", "/books", "/runs", "/trace", "/claude", "/airwallex", "/visa", "/alta", "/privacy", "/one-pager", "/agents/sourcing", "/airwallex/calls", "/partners/airwallex"];

describe("icons and the font resolve on every page", () => {
  const pages = buildPages();
  const get = (url: string) => pageResponse(new Request(url), pages);
  for (const path of PATHS) {
    it(path, async () => {
      const res = get(`${BASE}${path}`);
      expect(res?.status, path).toBe(200);
      const html = await res!.text();
      const refs = [
        ...[...html.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]+)"/g)].map((m) => m[1]!),
        ...[...html.matchAll(/url\(((?:\/)?assets\/inter\.woff2[^)]*)\)/g)].map((m) => m[1]!),
      ];
      expect(refs.length, path).toBeGreaterThan(0);
      for (const ref of refs) {
        const url = new URL(ref, `${BASE}${path}`).href;
        expect({ path, ref, status: get(url)?.status ?? 404 }).toEqual({ path, ref, status: 200 });
      }
    });
  }
  it("/favicon.ico at the root, GET and HEAD", () => {
    for (const method of ["GET", "HEAD"]) {
      const r = pageResponse(new Request(`${BASE}/favicon.ico`, { method }), pages)!;
      expect([method, r.status, r.headers.get("content-type")]).toEqual([method, 200, "image/x-icon"]);
    }
  });
});

describe("Purser Cloud's icons", () => {
  it("/favicon.ico and /favicon.svg answer GET and HEAD", async () => {
    const c = testCloud();
    for (const path of ["/favicon.ico", "/favicon.svg"]) for (const method of ["GET", "HEAD"]) {
      const r = await c.fetch(`${ORIGIN}${path}`, { method });
      expect([path, method, r.status]).toEqual([path, method, 200]);
    }
  });
});
