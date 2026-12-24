// The site Worker's own rate limits per network address (worker/src/edgeLimit.ts; surface review, 21 Dec 2026): defence
// in depth behind the zone's one rate rule, for the pilot form, the sign-in, x402 and the Markdown twin. Refusals first:
// past its bucket an address gets 429 before the route runs (no Durable Object reached, no provider asked); another
// address is not affected; the counters' keys are an HMAC of the address under a key that rotates each UTC day, never
// the address, and the "pilot" instance receives that key in place of the address. Through the Worker's entry point,
// with Cloudflare's runtime stood in for; no network.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EDGE_LIMITS, MAX_TRACKED, addressKey, bucketOf, edgeLimit, resetEdgeLimits, takeToken, trackedKeys } from "../worker/src/edgeLimit.js";
import { PILOT_CHALLENGE_PATH, PILOT_FUNNEL_PATH, PILOT_REQUEST_PATH } from "../src/business/pilotRequest.js";
import { stripJsonComments } from "./support/wranglerConfig.js";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} },
  WorkerEntrypoint: class { constructor(protected ctx: unknown, protected env: unknown) {} },
}));

const ENTRY = "../worker/src/index.js";
const { default: worker } = (await import(/* @vite-ignore */ ENTRY)) as { default: { fetch(req: Request, env: never): Promise<Response> } };
const PAGES_GEN = "../worker/src/pages.gen.js";
const { PAGES } = (await import(/* @vite-ignore */ PAGES_GEN)) as { PAGES: Record<string, unknown> };

const SITE = "https://purseragent.com";
const SECRET = "t".repeat(64);
const T0 = Date.parse("2026-12-21T10:00:00Z");

/** The RELAY namespace: records what reaches each instance (and the address header it got), answers 200. */
function namespace() {
  const calls: { instance: string; path: string; ip: string | null }[] = [];
  const stub = (instance: string) => ({ fetch: async (req: Request | string) => {
    const r = typeof req === "string" ? new Request(req) : req;
    calls.push({ instance, path: new URL(r.url).pathname, ip: r.headers.get("cf-connecting-ip") });
    return Response.json({ instance });
  } });
  return { calls, RELAY: { idFromName: (n: string) => n, get: (id: string) => stub(id) } };
}
const env = (ns: ReturnType<typeof namespace>, extra: Record<string, unknown> = {}) => ({ RELAY: ns.RELAY, RELAY_TOKEN: SECRET, OAUTH_GITHUB_CLIENT_ID: "Ov23liTESTCLIENT", OAUTH_GITHUB_CLIENT_SECRET: "gh-client-secret-for-tests", ...extra }) as never;
const from = (ip: string, path: string, init: RequestInit = {}) => new Request(`${SITE}${path}`, { ...init, headers: { "cf-connecting-ip": ip, ...(init.headers as Record<string, string> | undefined) } });
const post = (ip: string, path: string) => from(ip, path, { method: "POST", body: "{}", headers: { "content-type": "application/json", origin: SITE } });

// The clock stands still: a bucket fills up again as time goes by, so on a slow machine it was never empty.
afterEach(() => { vi.useRealTimers(); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: T0 });
  resetEdgeLimits();
  for (const k of Object.keys(PAGES)) delete PAGES[k];
  Object.assign(PAGES, { home: "<p>home</p>", proof: "<p>proof</p>", markdown: { "/home": "# Home", "/proof": "# Proof" }, csp: { home: "default-src 'none'", proof: "default-src 'none'" } });
});

describe("the buckets", () => {
  it("counts only its own kinds of route", () => {
    const b = (path: string, init: RequestInit = {}) => bucketOf(new Request(`${SITE}${path}`, init));
    expect([PILOT_REQUEST_PATH, PILOT_FUNNEL_PATH, PILOT_CHALLENGE_PATH].map((p) => b(p))).toEqual(["pilot", "pilot", "pilot"]);
    expect(["/api/pilot-signin", "/auth/pilot/github/start", "/auth/pilot/google/callback"].map((p) => b(p))).toEqual(["signin", "signin", "signin"]);
    expect([b("/x402/proof"), b("/api")]).toEqual(["x402", "x402"]);
    expect([b("/home.md"), b("/proof", { headers: { accept: "text/markdown" } })]).toEqual(["markdown", "markdown"]);
    expect([b("/proof"), b("/home"), b("/health"), b("/api/snapshot"), b("/proof", { headers: { accept: "text/html" } })]).toEqual([null, null, null, null, null]);
  });

  it("a token bucket per address: the capacity at once, then the refill per minute", () => {
    const { capacity, perMinute } = EDGE_LIMITS.pilot;
    for (let i = 0; i < capacity; i++) expect(takeToken("pilot", "k1", T0)).toBe(true);
    expect(takeToken("pilot", "k1", T0)).toBe(false);
    expect(takeToken("pilot", "k2", T0)).toBe(true);
    // One token back after a minute's share of one.
    expect(takeToken("pilot", "k1", T0 + Math.ceil(60_000 / perMinute))).toBe(true);
    expect(takeToken("pilot", "k1", T0 + Math.ceil(60_000 / perMinute))).toBe(false);
    // The same key in another bucket is another counter.
    expect(takeToken("markdown", "k1", T0)).toBe(true);
  });

  it("holds at most MAX_TRACKED addresses, the oldest going first", () => {
    for (let i = 0; i < MAX_TRACKED + 50; i++) takeToken("x402", `k${i}`, T0);
    const keys = trackedKeys();
    expect(keys).toHaveLength(MAX_TRACKED);
    expect(keys).not.toContain("x402:k0");
    expect(keys).toContain(`x402:k${MAX_TRACKED + 49}`);
  });
});

describe("the address key: never the address", () => {
  it("is 32 hex characters, the same within a UTC day, another the next day or under another secret", async () => {
    const a = await addressKey("198.51.100.7", SECRET, T0);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(await addressKey("198.51.100.7", SECRET, T0 + 3_600_000)).toBe(a);
    expect(await addressKey("198.51.100.7", SECRET, T0 + 86_400_000)).not.toBe(a);
    expect(await addressKey("198.51.100.7", "another-secret-of-the-relay", T0)).not.toBe(a);
    expect(await addressKey("198.51.100.8", SECRET, T0)).not.toBe(a);
    expect(a).not.toContain("198");
  });

  it("counts an IPv6 address by its /64", async () => {
    expect(await addressKey("2001:db8:1:2::1", SECRET, T0)).toBe(await addressKey("2001:db8:1:2:ffff:1:2:3", SECRET, T0));
    expect(await addressKey("2001:db8:1:3::1", SECRET, T0)).not.toBe(await addressKey("2001:db8:1:2::1", SECRET, T0));
  });
});

describe("through the Worker: 429 before the route runs", () => {
  it("the pilot form: past its bucket an address is turned away before the pilot instance; another address goes on", async () => {
    const ns = namespace();
    const { capacity } = EDGE_LIMITS.pilot;
    for (let i = 0; i < capacity; i++) expect((await worker.fetch(post("198.51.100.7", PILOT_REQUEST_PATH), env(ns))).status).toBe(200);
    const over = await worker.fetch(post("198.51.100.7", PILOT_REQUEST_PATH), env(ns));
    expect(over.status).toBe(429);
    expect(over.headers.get("retry-after")).toBe("60");
    expect(over.headers.get("strict-transport-security")).toMatch(/max-age=31536000/);
    expect(over.headers.get("cache-control")).toBe("no-store");
    expect(await over.text()).not.toContain("198.51.100.7");
    // The challenge and the counter share the bucket.
    expect((await worker.fetch(from("198.51.100.7", PILOT_CHALLENGE_PATH), env(ns))).status).toBe(429);
    expect(ns.calls).toHaveLength(capacity);
    expect((await worker.fetch(post("198.51.100.8", PILOT_REQUEST_PATH), env(ns))).status).toBe(200);
  });

  it("the pilot instance gets the address key, never the address", async () => {
    const ns = namespace();
    await worker.fetch(post("203.0.113.9", PILOT_REQUEST_PATH), env(ns));
    await worker.fetch(from("203.0.113.9", "/api/pilot-requests"), env(ns));
    expect(ns.calls.map((c) => c.instance)).toEqual(["pilot", "pilot"]);
    for (const c of ns.calls) {
      expect(c.ip).toMatch(/^[0-9a-f]{32}$/);
      expect(c.ip).not.toContain("203.0.113");
    }
    expect(ns.calls[0]!.ip).toBe(await addressKey("203.0.113.9", SECRET, Date.now()));
  });

  it("the sign-in: past its bucket no cookie is set and no provider is asked", async () => {
    const ns = namespace();
    const start = (ip: string) => worker.fetch(from(ip, "/auth/pilot/github/start", { headers: { "sec-fetch-site": "same-origin" } }), env(ns));
    for (let i = 0; i < EDGE_LIMITS.signin.capacity; i++) expect((await start("198.51.100.20")).status).toBe(302);
    const over = await start("198.51.100.20");
    expect(over.status).toBe(429);
    expect(over.headers.getSetCookie()).toEqual([]);
    expect(over.headers.get("location")).toBeNull();
    expect((await worker.fetch(from("198.51.100.20", "/api/pilot-signin"), env(ns))).status).toBe(429);
  });

  it("x402: past its bucket the desk (and its nonce table) is not reached", async () => {
    const ns = namespace();
    for (let i = 0; i < EDGE_LIMITS.x402.capacity; i++) await worker.fetch(from("198.51.100.30", i % 2 ? "/api" : "/x402/proof"), env(ns));
    expect(ns.calls.filter((c) => c.instance === "x402")).toHaveLength(EDGE_LIMITS.x402.capacity);
    expect((await worker.fetch(from("198.51.100.30", "/x402/proof"), env(ns))).status).toBe(429);
    expect(ns.calls).toHaveLength(EDGE_LIMITS.x402.capacity);
  });

  it("the Markdown twin: past its bucket 429; the HTML page itself is not counted", async () => {
    const ns = namespace();
    for (let i = 0; i < EDGE_LIMITS.markdown.capacity; i++) expect((await worker.fetch(from("198.51.100.40", "/home.md"), env(ns))).status).toBe(200);
    expect((await worker.fetch(from("198.51.100.40", "/home.md"), env(ns))).status).toBe(429);
    expect((await worker.fetch(from("198.51.100.40", "/proof", { headers: { accept: "text/markdown" } }), env(ns))).status).toBe(429);
    expect((await worker.fetch(from("198.51.100.40", "/proof"), env(ns))).status).toBe(200);
  });

  it("Cloudflare's binding: asked with the address key; its refusal is a 429; its error leaves the isolate's bucket in charge", async () => {
    const seen: string[] = [];
    const refuse = { limit: async ({ key }: { key: string }) => { seen.push(key); return { success: false }; } };
    const ns = namespace();
    const r = await worker.fetch(from("198.51.100.50", "/x402/proof"), env(ns, { EDGE_LIMIT_X402: refuse }));
    expect(r.status).toBe(429);
    expect(seen).toEqual([await addressKey("198.51.100.50", SECRET, Date.now())]);
    const broken = { limit: async () => { throw new Error("binding unavailable"); } };
    expect((await worker.fetch(from("198.51.100.51", "/x402/proof"), env(ns, { EDGE_LIMIT_X402: broken }))).status).toBe(200);
  });

  it("logs a refusal by its bucket only, never the address or its key", async () => {
    const lines: Record<string, unknown>[] = [];
    const deps = { secret: SECRET, env: {}, now: T0, log: (l: Record<string, unknown>) => lines.push(l) };
    for (let i = 0; i <= EDGE_LIMITS.signin.capacity; i++) await edgeLimit(from("192.0.2.77", "/api/pilot-signin"), deps);
    expect(lines).toEqual([{ level: "warn", event: "security.rate_limited", bucket: "signin" }]);
  });
});

describe("the deployment declares each bucket's binding with the same numbers", () => {
  it("worker/wrangler.jsonc: one ratelimits entry per bucket, at its perMinute per 60 s, in a namespace of its own", () => {
    const cfg = JSON.parse(stripJsonComments(readFileSync("worker/wrangler.jsonc", "utf8"))) as { ratelimits: { name: string; namespace_id: string; simple: { limit: number; period: number } }[] };
    for (const b of Object.values(EDGE_LIMITS)) {
      const r = cfg.ratelimits.find((x) => x.name === b.binding);
      expect(r?.simple, b.binding).toEqual({ limit: b.perMinute, period: 60 });
    }
    const ids = cfg.ratelimits.map((r) => r.namespace_id);
    expect(new Set(ids).size).toBe(ids.length);
    const index = readFileSync("worker/src/index.ts", "utf8");
    for (const b of Object.values(EDGE_LIMITS)) expect(index, b.binding).toContain(`${b.binding}?: RateLimitBinding;`);
  });
});
