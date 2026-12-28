// A stranger's page, open in the browser of somebody in the office, can make that browser ask for pictures and send forms from the
// office's own address. It must not use up what the office has left (28 Dec 2026): no lock-out of a valid session, the emergency
// stop and the sign-in among them; and nobody learns here which company is with Purser.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { viewKey } from "../src/relay/config.js";
import { Relay } from "../worker/src/core.js";
import { testCloud, type TestCloud } from "./support/cloud.js";
import { sqlOver } from "./support/trySign.js";

let c: TestCloud, A: Awaited<ReturnType<TestCloud["tenant"]>>;
const office = { "cf-connecting-ip": "198.51.100.7" }, limits = { perMinute: 600, signInPerMinute: 30, failedAuthPerMinute: 20 };
beforeAll(async () => { c = testCloud({ engine: true }); A = await c.tenant("northwind"); c.env.rate = limits; });
afterAll(() => c.close());
const minute = () => { c.clock.now = new Date(c.clock.now.getTime() + 61_000); };

describe("a stranger's page in the office", () => {
  it("sixty pictures at a private address: the office works on, and can stop every payment", async () => {
    for (let i = 0; i < 60; i++) expect((await c.req("GET", `/v1/me?${i}`, { headers: { ...office, "sec-fetch-site": "cross-site", "sec-fetch-dest": "image" } })).status).toBe(401);
    expect((await c.req("GET", "/v1/me", { key: A.session, headers: office })).status).toBe(200);
    expect((await c.req("POST", "/v1/engine/payment-stop", { key: A.session, headers: office, body: { on: true } })).status).toBe(200);
  });
  it("forty pictures at the sign-in's own addresses: a person still signs in", async () => {
    minute(); for (let i = 0; i < 40; i++) await c.req("GET", `/v1/auth/oidc?${i}`, { headers: office });
    expect((await c.req("POST", "/v1/auth/challenge", { headers: office, body: { tenant: "northwind" } })).status).toBe(200);
  });
  it("a key or session that was given and is wrong still counts, and past the limit the address waits", async () => {
    minute(); for (let i = 0; i < 25; i++) await c.req("GET", "/v1/me", { key: `pck_${"x".repeat(40)}${i}`, headers: office });
    expect((await c.req("GET", "/v1/me", { key: `pck_${"y".repeat(42)}`, headers: office })).status).toBe(429);
    minute(); for (let i = 0; i < 40; i++) await c.req("POST", "/v1/auth/challenge", { headers: office, body: { tenant: `guess-${i}` } });
    expect((await c.req("POST", "/v1/auth/challenge", { headers: office, body: { tenant: "northwind" } })).status).toBe(429);
  });
});

describe("who is with Purser", () => {
  it("a company that gave no agent a passport answers as one that does not exist, on every public agent address", async () => {
    minute(); const sha = "0".repeat(64);
    for (const path of ["/v1/agents/trust?company=NAME", `/v1/kya/NAME/${sha}`, "/companies/NAME/did.json", "/v1/agents/status-list?company=NAME"]) {
      const [real, none] = await Promise.all(["northwind", "nobody-here"].map(async (n) => { const r = await c.req("GET", path.replace("NAME", n), {}); return [r.status, JSON.stringify(r.json).replaceAll(n, "NAME").replace(/"request_id":"[^"]*"/, "")]; }));
      expect(real, path).toEqual(none); expect(real![0], path).toBe(404); expect(String(real![1])).not.toMatch(/northwind test/i);
    }
  });
  it("and guessing is slowed", async () => {
    minute(); let last = 0; for (let i = 0; i < 80; i++) last = (await c.req("GET", `/v1/agents/trust?company=guess-${i}`, { headers: { "cf-connecting-ip": "203.0.113.77" } })).status; expect(last).toBe(429);
  });
});

describe("the relay's own count of what failed", () => {
  const token = "t".repeat(64), relay = () => new Relay(sqlOver(new Database(":memory:")), { relayToken: token, webhookSecret: "w".repeat(40), now: () => new Date("2026-12-28T10:00:00Z") });
  const get = async (r: Relay, key?: string, more: Record<string, string> = {}, ip = "198.51.100.7") => (await r.fetch(new Request("https://relay.example/api/approvals", { headers: { "cf-connecting-ip": ip, ...(key === undefined ? {} : { "x-kit11-view": key }), ...more } }))).status;
  it("no key given, or another site's page: nothing is used up", async () => {
    const r = relay(); for (let i = 0; i < 40; i++) { expect(await get(r)).toBe(401); expect(await get(r, "wrong", { "sec-fetch-site": "cross-site" })).toBe(403); }
    expect(await get(r, viewKey(token))).not.toBeOneOf([401, 403, 429]);
  });
  it("wrong keys and forged webhooks count, sent at once too, and past the number that address waits; another does not", async () => {
    const r = relay(), forged = () => r.fetch(new Request("https://relay.example/hooks/airwallex", { method: "POST", headers: { "cf-connecting-ip": "198.51.100.8", "x-timestamp": String(Date.parse("2026-12-28T10:00:00Z")), "x-signature": "0".repeat(64) }, body: "{}" }));
    await Promise.all(Array.from({ length: 25 }, (_, i) => get(r, `wrong-${i}`)));
    expect(await get(r, viewKey(token))).toBe(429); expect(await get(r, viewKey(token), {}, "198.51.100.9")).not.toBeOneOf([401, 403, 429]);
    for (let i = 0; i < 20; i++) expect((await forged()).status).toBe(401); expect((await forged()).status).toBe(429);
  });
});
