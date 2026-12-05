// ASVS V11.1.4: Purser Cloud asks Cloudflare's rate limiting binding (EDGE_LIMIT, wrangler "ratelimits") per address
// before anything else of a request runs, so a flood is turned away at the platform's counter, across isolates, not
// only by the per-route limits kept in D1. Refusals first.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { edgeKey } from "../cloud/src/app.js";
import { testCloud } from "./support/cloud.js";

/** A stand-in for the binding: `max` per key, counting every call, as Cloudflare's simple limit does in a period. */
function fakeLimit(max: number) {
  const seen = new Map<string, number>();
  return { seen, limit: async ({ key }: { key: string }) => { const n = (seen.get(key) ?? 0) + 1; seen.set(key, n); return { success: n <= max }; } };
}

describe("Cloudflare's rate limit per address, first (cloud/src/app.ts handle)", () => {
  it("turns an address away with 429 past its limit, on every kind of route; another address is not affected", async () => {
    const c = testCloud();
    try {
      const t = await c.tenant("acme");
      const lim = fakeLimit(3);
      c.env.edgeLimit = lim;
      const from = (ip: string) => ({ key: t.session, headers: { "cf-connecting-ip": ip } });
      for (let i = 0; i < 3; i++) expect((await c.req("GET", "/v1/users", from("198.51.100.7"))).status).toBe(200);
      const over = await c.req("GET", "/v1/users", from("198.51.100.7"));
      expect(over.status).toBe(429);
      expect(over.res.headers.get("retry-after")).toBe("60");
      // A public route and a wrong token from the same address are turned away too, before any lookup.
      expect((await c.req("GET", "/v1/health", { headers: { "cf-connecting-ip": "198.51.100.7" } })).status).toBe(429);
      expect((await c.req("GET", "/v1/users", { key: "pck_wrong", headers: { "cf-connecting-ip": "198.51.100.7" } })).status).toBe(429);
      expect((await c.req("GET", "/v1/users", from("198.51.100.8"))).status).toBe(200);
      expect([...lim.seen.keys()]).toEqual(["ip:198.51.100.7", "ip:198.51.100.8"]);
    } finally { c.close(); }
  });

  it("counts an IPv6 address by its /64, so rotating the low bits does not get round it", async () => {
    expect(edgeKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(edgeKey("2001:0db8:0001:0002:ffff:1:2:3")).toBe("2001:db8:1:2::/64");
    expect(edgeKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(edgeKey("203.0.113.9")).toBe("203.0.113.9");
    const c = testCloud();
    try {
      c.env.edgeLimit = fakeLimit(2);
      for (const ip of ["2001:db8:1:2::1", "2001:db8:1:2::2"]) expect((await c.req("GET", "/v1/health", { headers: { "cf-connecting-ip": ip } })).status).toBe(200);
      expect((await c.req("GET", "/v1/health", { headers: { "cf-connecting-ip": "2001:db8:1:2::3" } })).status).toBe(429);
    } finally { c.close(); }
  });

  it("a binding that errors does not take the API down: the D1 limits still hold", async () => {
    const c = testCloud();
    try {
      c.env.edgeLimit = { limit: async () => { throw new Error("binding unavailable"); } };
      expect((await c.req("GET", "/v1/health", { headers: { "cf-connecting-ip": "198.51.100.9" } })).status).toBe(200);
    } finally { c.close(); }
  });

  it("both deployments declare the binding the Worker reads", () => {
    for (const f of ["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc"]) {
      expect(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"), f).toMatch(/"ratelimits": \[\{ "name": "EDGE_LIMIT", "namespace_id": "\d+", "simple": \{ "limit": \d+, "period": 60 \} \}\]/);
    }
    expect(readFileSync(new URL("../cloud/src/worker.ts", import.meta.url), "utf8")).toContain("edgeLimit: b.EDGE_LIMIT");
  });
});
