// scripts/signing-pages-check.ts: it fails when Cloudflare's own script is in a page where a person signs, and when a page
// could not be read. No network: the pages are stood in for.
import { describe, expect, it } from "vitest";
import { BROWSER, SIGNING_PAGES, checkSigningPages } from "../scripts/signing-pages-check.js";

const page = (extra = "") => `<!doctype html><html><head></head><body>x${extra}</body></html>`;
const run = (answer: (url: string) => Response | Promise<Response>, urls = ["https://a.test/"]) => checkSigningPages(async (u) => answer(u), urls);

describe("the check of the pages where a person signs", () => {
  it("fails on Cloudflare's script, on a page that is not a page, on a refusal and on no answer at all", async () => {
    for (const s of ['<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js/v1"></script>', '<script src="/cdn-cgi/scripts/x.js"></script>', "<script>fetch('/cdn-cgi/rum')</script>"]) {
      expect((await run(() => new Response(page(s))))[0], s).toMatchObject({ ok: false, why: expect.stringContaining("a script from Cloudflare") });
    }
    expect((await run(() => new Response("no", { status: 403 })))[0]).toEqual({ url: "https://a.test/", ok: false, why: "not read: status 403" });
    expect((await run(() => new Response("")))[0]!.ok).toBe(false);
    expect((await run(() => Promise.reject(new TypeError("fetch failed"))))[0]).toEqual({ url: "https://a.test/", ok: false, why: "not read: TypeError" });
  });

  it("passes a page without it, and asks as a browser does: a plain fetch is not given the script", async () => {
    const asked: string[] = [];
    const rows = await checkSigningPages(async (_u, init) => { asked.push(new Headers(init.headers).get("user-agent")!); return new Response(page()); });
    expect(rows.every((r) => r.ok)).toBe(true);
    expect(rows.map((r) => r.url)).toEqual([...SIGNING_PAGES]);
    expect(new Set(asked)).toEqual(new Set([BROWSER]));
    for (const p of ["https://app.purseragent.com/", "https://purseragent.com/pilot", "https://purseragent.com/try/full", "https://purseragent.com/verify"]) expect(SIGNING_PAGES).toContain(p);
  });
});
