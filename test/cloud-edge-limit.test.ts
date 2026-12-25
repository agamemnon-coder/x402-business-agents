// ASVS V11.1.4: Purser Cloud asks Cloudflare's rate limiting binding (EDGE_LIMIT, wrangler "ratelimits") per address
// before anything else of a request runs, so a flood is turned away at the platform's counter, across isolates, not
// only by the per-route limits kept in D1. Refusals first.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { edgeKey, handle } from "../cloud/src/app.js";
import { recordSecurityEvent, refusedAtEdge } from "../cloud/src/securityLog.js";
import { DEFAULT_ALARM_RULES } from "../src/lib/securityEvents.js";
import { ORIGIN, testCloud } from "./support/cloud.js";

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

  it("the pages are under it too, not only the API: past the limit no page is made", async () => {
    const c = testCloud();
    try {
      c.env.edgeLimit = fakeLimit(8);
      const headers = { "cf-connecting-ip": "198.51.100.11" };
      const get = async (p: string) => (await handle(new Request(`${ORIGIN}${p}`, { headers }), c.env)).status;
      for (const p of ["/", "/ask", "/ask/button.js", "/.well-known/security.txt"]) expect(await get(p), p).toBe(200);
      for (let i = 0; i < 4; i++) await get("/");
      for (const p of ["/", "/ask", "/ask/button.js", "/card/x", "/nowhere", "/v1/nowhere", "/v1/health"]) expect(await get(p), p).toBe(429);
    } finally { c.close(); }
  });

  it("a flood it turns away is counted, not written one by one: a handful of writes, and the alarm still goes off", async () => {
    const c = testCloud({ tryIt: {} } as never);
    for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
    try {
      await c.tenant("acme");
      c.env.edgeLimit = { limit: async () => ({ success: false }) };
      const writes = async () => (await c.env.sql.first<{ n: number }>("SELECT total_changes() AS n"))!.n;
      const before = await writes();
      for (let i = 0; i < 2000; i++) expect((await c.req("GET", "/v1/connections", { headers: { "cf-connecting-ip": "198.51.100.12" } })).status).toBe(429);
      expect(await writes() - before).toBeLessThan(200);
      const rows = await c.env.sql.all<{ kind: string; detail_json: string }>("SELECT kind, detail_json FROM security_log WHERE kind IN ('rate.limited', 'alarm.raised') ORDER BY seq");
      const alarms = rows.filter((r) => r.kind === "alarm.raised").map((r) => (JSON.parse(r.detail_json) as { rule: string }).rule);
      expect(alarms).toEqual(["rate_limited"]);
      expect(rows.filter((r) => r.kind === "rate.limited").reduce((n, r) => n + ((JSON.parse(r.detail_json) as { times?: number }).times ?? 1), 0)).toBeGreaterThan(150); // one network's rows for the hour; the alarm counts them all
      // The next hour begins again at one.
      c.clock.now = new Date(c.clock.now.getTime() + 3_600_000);
      const n = rows.length;
      await c.req("GET", "/v1/connections", { headers: { "cf-connecting-ip": "198.51.100.12" } });
      expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM security_log WHERE kind = 'rate.limited'"))!.n).toBe(n);
    } finally { vi.restoreAllMocks(); c.close(); }
  });

  it("the alarm goes off at its own threshold, in one isolate or spread over five, and not from what was left hours ago", async () => {
    for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
    const one = DEFAULT_ALARM_RULES.find((r) => r.name === "rate_limited")!;
    // The most that may wait uncounted: 15 in each isolate.
    for (const [isolates, sent, alarms] of [[1, one.threshold + 15, 1], [1, one.threshold - 1, 0], [5, one.threshold + 75, 1], [5, one.threshold - 1, 0]] as const) {
      const c = testCloud();
      try {
        await c.req("GET", "/v1/health");
        // Each isolate has its own handle on the one database.
        const handles = Array.from({ length: isolates }, () => Object.create(c.env.sql) as typeof c.env.sql);
        const refuse = async (sql: typeof c.env.sql) => { const times = refusedAtEdge(sql, c.clock.now); if (times) await recordSecurityEvent(c.env.sql, { kind: "rate.limited", ip: "198.51.100.12", times }, c.clock.now); };
        for (let i = 0; i < sent; i++) await refuse(handles[i % isolates]!);
        const raised = async () => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM security_log WHERE kind = 'alarm.raised'"))!.n;
        expect(await raised(), `${isolates} isolates, ${sent}`).toBe(alarms);
        c.clock.now = new Date(c.clock.now.getTime() + 3 * 3_600_000);
        await refuse(handles[0]!);
        const last = await c.env.sql.first<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE kind = 'rate.limited' ORDER BY seq DESC LIMIT 1");
        expect((JSON.parse(last!.detail_json) as { times?: number }).times ?? 1).toBe(1);
      } finally { c.close(); }
    }
    vi.restoreAllMocks();
  });

  it("both deployments declare the binding the Worker reads", () => {
    for (const f of ["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc"]) {
      expect(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"), f).toMatch(/"ratelimits": \[\{ "name": "EDGE_LIMIT", "namespace_id": "\d+", "simple": \{ "limit": \d+, "period": 60 \} \}\]/);
    }
    expect(readFileSync(new URL("../cloud/src/worker.ts", import.meta.url), "utf8")).toContain("edgeLimit: b.EDGE_LIMIT");
  });
});
