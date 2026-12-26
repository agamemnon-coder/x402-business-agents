// What a test company may do only so often in its whole life stays counted for its whole life (24 Dec 2026;
// cloud/src/privacy.ts): the nightly clean-up of request counters leaves them, and the terms the company negotiated, until
// the company itself is wiped. A company that lives seven days gets one allowance, not one a night.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { purgeExpired } from "../cloud/src/privacy.js";
import { NEGOTIATIONS_PER_COMPANY } from "../cloud/src/try/negotiateRoutes.js";
import { ADMIN_TOKEN, testCloud, type TestCloud } from "./support/cloud.js";

const DAY = 86_400_000;
let c: TestCloud, key = "", visitor = "", tenant = "";
beforeEach(async () => {
  c = testCloud({ engine: true, tryIt: {} });
  await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key: "starts", value: "on" } });
  const s = await c.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": "198.51.100.9" } });
  key = s.json.session as string; visitor = s.json.visitor_token as string;
  tenant = (await c.env.sql.first<{ tenant_id: string }>("SELECT tenant_id FROM try_companies"))!.tenant_id;
  await c.env.sql.run("UPDATE try_companies SET expires_at = ? WHERE tenant_id = ?", [new Date(c.clock.now.getTime() + 7 * DAY).toISOString(), tenant]);
});
afterEach(() => c.close());
async function nights(n: number): Promise<void> {
  for (let i = 0; i < n; i++) { c.clock.now = new Date(c.clock.now.getTime() + DAY); await purgeExpired(c.env.sql, c.env.blobs, c.clock.now); }
  key = (await c.req("POST", "/v1/try/session", { body: { visitor_token: visitor, tenant_id: tenant } })).json.session as string ?? key;
}
const lifetime = () => c.env.sql.first<{ count: number }>("SELECT count FROM rate_hits WHERE bucket = ?", [`negotiate:${tenant}`]);

describe("the limits of a test company's whole life", () => {
  it("are not given again by the nightly clean-up, which still takes every other old counter; with the company they go", async () => {
    const negotiate = async () => (await c.req("POST", "/v1/try/negotiate", { key })).status;
    for (let i = 0; i < NEGOTIATIONS_PER_COMPANY; i++) expect(await negotiate()).toBe(200);
    expect(await negotiate()).toBe(429);
    const old = Math.floor(c.clock.now.getTime() / 1000) - 3_600;
    await c.env.sql.run("INSERT INTO rate_hits (bucket, window_start, count) VALUES ('ip:198.51.100.9', ?, 3)", [old]);
    await nights(2);
    expect(await negotiate()).toBe(429);
    expect(await c.env.sql.first("SELECT 1 FROM rate_hits WHERE window_start = ?", [old])).toBeNull();
    expect(await lifetime()).not.toBeNull();
    await c.env.sql.run("UPDATE try_companies SET wiped_at = ? WHERE tenant_id = ?", [c.clock.now.toISOString(), tenant]);
    c.clock.now = new Date(c.clock.now.getTime() + DAY);
    await purgeExpired(c.env.sql, c.env.blobs, c.clock.now);
    expect(await lifetime()).toBeNull();
  }, 120_000);

  it("terms negotiated two days ago can still be filed, once", async () => {
    const orig = (await c.req("POST", "/v1/engine/samples/clean", { key, body: {} })).json.invoice as { id: string };
    const n = (await c.req("POST", "/v1/try/negotiate", { key, body: { invoice_id: orig.id } })).json as { agreement: unknown; keys: unknown; sha256: string; compose: unknown; turns: { offer: unknown; signature: unknown }[] };
    await nights(2);
    const file = () => c.req("POST", "/v1/try/negotiate/agreed", { key, body: { agreement: n.agreement, keys: n.keys, offers: n.turns.map((x) => ({ offer: x.offer, signature: x.signature })), invoice_id: orig.id, agreement_sha256: n.sha256, turns: n.turns.length, compose: n.compose } });
    const one = await file();
    expect(one.status, JSON.stringify(one.json).slice(0, 300)).toBe(200);
    expect((await file()).status).toBe(409);
  }, 120_000);
});
