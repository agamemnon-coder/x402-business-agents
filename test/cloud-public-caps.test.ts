// What someone without an account can make Purser Cloud do, at the deployed limits (cloud/wrangler.jsonc EDGE_LIMIT 600 a
// minute; cloud/src/app.ts 30 sign-ins a minute), counted: every public route of the route table, an address past its
// limit, a hundred requests at the same instant, one network that rotates its IPv6 addresses, a body that never ends,
// and mail to addresses that do not exist. Offline: the cloud's own handler over SQLite, a scripted model for Claude.
import { afterEach, describe, expect, it } from "vitest";
import { handle, ROUTES } from "../cloud/src/app.js";
import { withinRate } from "../cloud/src/auth.js";
import { ASK_ACTION_MICROS } from "../cloud/src/ask/limits.js";
import type { AskModel } from "../cloud/src/ask/model.js";
import { receiveEmail } from "../cloud/src/mail.js";
import { purgeExpired } from "../cloud/src/privacy.js";
import { ORIGIN, testCloud, type TestCloud } from "./support/cloud.js";

const LIVE = { perMinute: 600, signInPerMinute: 30 };
const PUBLIC = ROUTES.filter((r) => r.need === "public");
const pathOf = (p: string) => p.replace("{company}", "acme").replace("{provider}", "google").replace("{sha256}", "a".repeat(64)).replace(/\{\w+\}/g, "xxxxxxxx");

let c: TestCloud;
afterEach(() => c.close());
const count = async (table: string, where = "1 = 1") => (await c.env.sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`))!.n;
const set = (key: string, value: string | number) => c.env.sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, String(value), "2026-11-01T00:00:00Z"]);
const from = (ip: string) => ({ "cf-connecting-ip": ip });

describe("every public route, for an address past Cloudflare's limit", () => {
  it("answers 429 and starts no work: no call out, no document, no engine, no model", async () => {
    c = testCloud({ engine: true, tryIt: {}, rate: LIVE });
    await c.req("GET", "/v1/health");
    const work: string[] = [];
    const engine = c.env.engine!, blobs = c.env.blobs;
    c.env.engine = (id) => { work.push(`engine ${id}`); return engine(id); };
    c.env.blobs = new Proxy(blobs, { get: (o, k) => (k === "put" ? async () => { work.push("document"); } : (Reflect.get(o, k) as (...a: unknown[]) => unknown).bind(o)) });
    c.env.outbound = async (url) => { work.push(`call ${String(url)}`); return new Response("{}"); };
    c.env.askModel = (() => { work.push("model"); throw new Error("not asked"); }) as unknown as AskModel;
    c.env.edgeLimit = { limit: async () => ({ success: false }) };
    expect(PUBLIC.length).toBeGreaterThan(40);
    for (const r of PUBLIC) {
      const a = await c.req(r.method, pathOf(r.path), { headers: from("198.51.100.7"), ...(r.method === "POST" ? { body: {} } : {}) });
      expect(a.status, `${r.method} ${r.path}`).toBe(429);
    }
    expect(work).toEqual([]);
  });
});

describe("a counter in the database (cloud/src/auth.ts withinRate)", () => {
  it("lets exactly its number through when a hundred requests come at the same instant, and opens again on the minute", async () => {
    c = testCloud({ rate: LIVE });
    await c.req("GET", "/v1/health");
    const at = (iso: string) => withinRate(c.env.sql, "caps:one", new Date(iso), { windowSec: 60, max: 30 });
    const got = await Promise.all(Array.from({ length: 100 }, () => at("2026-11-08T12:00:00.000Z")));
    expect(got.filter(Boolean)).toHaveLength(30);
    expect(await at("2026-11-08T12:00:59.999Z")).toBe(false);
    expect(await at("2026-11-08T12:01:00.000Z")).toBe(true);
  });

  it("holds sign-ins to 30 a minute for one address and for one IPv6 /64, a hundred at once", async () => {
    c = testCloud({ rate: LIVE });
    await c.tenant("acme");
    c.clock.now = new Date(c.clock.now.getTime() + 60_000);
    for (const ip of [() => "198.51.100.9", (i: number) => `2001:db8:1:2::${i.toString(16)}`]) {
      const got = await Promise.all(Array.from({ length: 100 }, (_, i) => c.req("POST", "/v1/auth/challenge", { body: { tenant: "acme" }, headers: from(ip(i)) })));
      expect(got.filter((r) => r.status === 200)).toHaveLength(30);
      expect(got.filter((r) => r.status === 429)).toHaveLength(70);
    }
  });

  it("is deleted by the daily job a day later; a counter still in use stays", async () => {
    c = testCloud({ rate: LIVE });
    await c.req("GET", "/v1/health");
    for (let i = 0; i < 200; i++) await withinRate(c.env.sql, `caps:${i}`, new Date("2026-11-08T12:00:00Z"), { windowSec: 60, max: 30 });
    await withinRate(c.env.sql, "caps:now", new Date("2026-11-09T12:00:30Z"), { windowSec: 60, max: 30 });
    await purgeExpired(c.env.sql, c.env.blobs, new Date("2026-11-09T12:01:00Z"));
    expect(await count("rate_hits", "bucket LIKE 'caps:%'")).toBe(1);
    expect(await count("rate_hits", "bucket = 'caps:now'")).toBe(1);
  });
});

describe("what strangers can make Claude cost", () => {
  it("forty questions at once from forty addresses: no more answers than the day's cap has room for", async () => {
    c = testCloud({ rate: LIVE });
    await c.req("GET", "/v1/health");
    let calls = 0;
    c.env.askModel = (() => { calls++; return { text: (async function* () { yield "Purser keeps AI agents within the CFO's limits [1]."; })(), done: async () => ({ micros: ASK_ACTION_MICROS, stop: "end_turn", content: [{ type: "text", text: "x" }] }) }; }) as unknown as AskModel;
    const cap = ASK_ACTION_MICROS * 3 + 1;
    for (const [k, v] of [["claude", "on"], ["ask", "on"], ["cap_day_micros_ask", cap], ["cap_ask_addr_micros", cap], ["cap_all_micros", cap * 10], ["max_inflight", 20]] as const) await set(k, v);
    const got = await Promise.all(Array.from({ length: 40 }, async (_, i) => { const r = await c.req("POST", "/v1/ask", { body: { question: "What limits does the CFO set?" }, headers: from(`203.0.113.${i + 1}`) }); await r.res.text(); return r.status; }));
    expect(new Set(got)).toEqual(new Set([200]));
    expect(calls).toBe(3);
    expect((await c.env.sql.first<{ micros: number }>("SELECT micros FROM try_spend WHERE scope LIKE 'ask:day:%'"))!.micros).toBeLessThanOrEqual(cap);
  });
});

describe("test companies on the hands-on demo", () => {
  const start = (ip: string) => c.req("POST", "/v1/try/start", { body: {}, headers: from(ip) });
  it("many starts at once: at most five for one address, and exactly the day's number for everyone together", async () => {
    c = testCloud({ engine: true, tryIt: { claude: false }, rate: LIVE });
    await c.req("GET", "/v1/health");
    await set("starts", "on");
    await set("starts_per_day_public", 8);
    const one = await Promise.all(Array.from({ length: 20 }, () => start("198.51.100.20")));
    expect(one.filter((r) => r.status === 201).length).toBeLessThanOrEqual(5);
    await Promise.all(Array.from({ length: 15 }, (_, i) => start(`203.0.113.${i + 1}`)));
    expect(await count("try_companies")).toBe(8);
  }, 60_000);

  it("feedback: three an hour for one IPv6 /64, however its addresses rotate", async () => {
    c = testCloud({ engine: true, tryIt: { claude: false }, rate: LIVE });
    await c.req("GET", "/v1/health");
    await set("feedback", "on");
    const got: number[] = [];
    for (let i = 1; i <= 12; i++) got.push((await c.req("POST", "/v1/try/feedback", { body: { choice: "useful" }, headers: from(`2001:db8:7:7::${i}`) })).status);
    expect(got.filter((s) => s === 200)).toHaveLength(3);
    expect(got.slice(3).every((s) => s === 429)).toBe(true);
  });
});

describe("a body without end, and mail to nobody", () => {
  it("every public POST stops reading a body that never ends, and refuses it", async () => {
    c = testCloud({ engine: true, tryIt: {}, rate: LIVE });
    await c.req("GET", "/v1/health");
    const part = new Uint8Array(1024 * 1024).fill(0x20);
    for (const r of PUBLIC.filter((x) => x.method === "POST")) {
      for (const type of ["application/json", "application/x-www-form-urlencoded"]) {
        let read = 0;
        const body = new ReadableStream<Uint8Array>({ pull(ctl) { read++; if (read > 64) ctl.error(new Error("read on")); else ctl.enqueue(part); } });
        const req = new Request(`${ORIGIN}${pathOf(r.path)}`, { method: "POST", body, headers: { "content-type": type, origin: ORIGIN, ...from("198.51.100.30") }, duplex: "half" } as RequestInit);
        const res = await handle(req, c.env);
        expect(read, `${r.path} ${type}: MiB read`).toBeLessThanOrEqual(10);
        // A route that takes no body answers without reading it (one part is pulled by the stream itself).
        if (read > 1) expect([400, 413], `${r.path} ${type}`).toContain(res.status);
      }
    }
  }, 30_000);

  it("two hundred messages to addresses that do not exist leave no row and no document", async () => {
    c = testCloud({ rate: LIVE });
    await c.tenant("acme");
    const before = [await count("inbound_mail"), await count("rate_hits")];
    let stored = 0;
    const blobs = new Proxy(c.env.blobs, { get: (o, k) => (k === "put" ? async () => { stored++; } : (Reflect.get(o, k) as (...a: unknown[]) => unknown).bind(o)) });
    const raw = new TextEncoder().encode("From: a@stranger.example\r\nSubject: hello\r\n\r\nx");
    for (let i = 0; i < 200; i++) {
      const got = await receiveEmail(c.env.sql, blobs, { from: "a@stranger.example", to: `nobody-${i}@in.cloud.test`, raw, rawSize: raw.length, setReject: () => undefined }, { domain: "in.cloud.test", now: c.clock.now });
      expect(got).toEqual({ queued: false, reason: "unknown address" });
    }
    expect([await count("inbound_mail"), await count("rate_hits"), stored]).toEqual([...before, 0]);
  });
});
