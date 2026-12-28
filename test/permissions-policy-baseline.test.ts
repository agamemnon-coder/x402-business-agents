// P11-011: Permissions-Policy and Referrer-Policy on every answer of both Workers, JSON included.
import { describe, expect, it } from "vitest";
import { COMMON_HEADERS } from "../worker/src/core.js";
import { withBaseline } from "../cloud/src/baseHeaders.js";
import { consolePage } from "../cloud/src/console.js";

describe("baseline headers", () => {
  it("the site Worker's every answer denies camera, microphone, geolocation, payment and USB, and sends no referrer", () => {
    expect(COMMON_HEADERS["permissions-policy"]).toMatch(/camera=\(\)/);
    for (const f of ["microphone=()", "geolocation=()", "payment=()", "usb=()"]) expect(COMMON_HEADERS["permissions-policy"]).toContain(f);
    expect(COMMON_HEADERS["referrer-policy"]).toBe("no-referrer");
  });
  it("Purser Cloud's baseline carries both too", () => {
    const r = withBaseline(new Response("{}", { headers: { "content-type": "application/json" } }));
    expect(r.headers.get("permissions-policy")).toMatch(/camera=\(\)/);
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
  });
  it("a page on the provider's own address is a second copy, kept out of a search engine; the domain's pages and any other file are not touched (24 Dec 2026)", () => {
    const html = () => new Response("<p>x</p>", { headers: { "content-type": "text/html; charset=utf-8" } });
    expect(withBaseline(html(), "purser-try.max-31b.workers.dev").headers.get("x-robots-tag")).toBe("noindex");
    for (const host of ["purseragent.com", "app.purseragent.com", "workers.dev.example.com", ""]) expect(withBaseline(html(), host).headers.get("x-robots-tag"), host).toBeNull();
    expect(withBaseline(new Response("x", { headers: { "content-type": "text/css" } }), "a.workers.dev").headers.get("x-robots-tag")).toBeNull();
    expect(withBaseline(new Response("x", { headers: { "content-type": "text/html", "x-robots-tag": "none" } }), "a.workers.dev").headers.get("x-robots-tag")).toBe("none");
  });
  it("the console's page says noindex itself, on every host", () => {
    const html = consolePage("bm9uY2U=", { origin: "https://x.test", rpId: "x.test", mailDomain: "x.test" });
    expect(html.slice(0, html.indexOf("</head>"))).toContain('<meta name="robots" content="noindex, follow">');
  });
});
