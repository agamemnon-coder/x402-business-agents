// A page reaches the browser as Purser made it (src/lib/pageAsMade.ts, 27 Dec 2026): Cloudflare added its own analytics script to
// the pages where a person signs, with the page's own nonce. Marked no-transform, a page cannot be changed on the way, and it is
// compressed here because nothing on the way will.
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { pageAsMade } from "../src/lib/pageAsMade.js";

const HTML = `<!doctype html><html><body>${"a page ".repeat(500)}</body></html>`;
const page = (h: Record<string, string> = {}) => new Response(HTML, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", vary: "Accept", ...h } });
const ask = (encoding?: string, method = "GET") => new Request("https://purseragent.com/", { method, headers: encoding ? { "accept-encoding": encoding } : {} });

describe("a page closed to changes", () => {
  it("says no-transform beside what it said, once, and keeps its status and other headers", async () => {
    const r = pageAsMade(ask(), page({ "content-security-policy": "default-src 'none'" }));
    expect([r.status, r.headers.get("cache-control"), r.headers.get("content-security-policy"), r.headers.get("content-encoding")]).toEqual([200, "no-store, no-transform", "default-src 'none'", null]);
    expect(await r.text()).toBe(HTML);
    expect(pageAsMade(ask(), page({ "cache-control": "no-transform" })).headers.get("cache-control")).toBe("no-transform");
    expect(pageAsMade(ask(), new Response(HTML, { headers: { "content-type": "text/html" } })).headers.get("cache-control")).toBe("no-transform");
  });
  it("is compressed for a browser that takes gzip, and only for one that does", async () => {
    const r = pageAsMade(ask("gzip, deflate, br"), page());
    const bytes = Buffer.from(await r.arrayBuffer());
    expect([r.headers.get("content-encoding"), r.headers.get("vary"), gunzipSync(bytes).toString()]).toEqual(["gzip", "Accept, Accept-Encoding", HTML]);
    expect(bytes.length).toBeLessThan(HTML.length / 5);
    for (const e of ["br", "gzip;q=0", "identity", "xgzip"]) expect(pageAsMade(ask(e), page()).headers.get("content-encoding"), e).toBeNull();
    // What the browser itself said counts before what Cloudflare made of it.
    expect(pageAsMade(Object.assign(ask("gzip, br"), { cf: { clientAcceptEncoding: "br" } }), page()).headers.get("content-encoding")).toBeNull();
  });
  it("leaves an encoded page, a HEAD and everything that is not a page as they are", async () => {
    expect(pageAsMade(ask("gzip"), page({ "content-encoding": "gzip" })).headers.get("vary")).toBe("Accept");
    expect(pageAsMade(ask("gzip", "HEAD"), page()).headers.get("content-encoding")).toBeNull();
    const json = new Response("{}", { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    expect(pageAsMade(ask("gzip"), json)).toBe(json);
  });
});
