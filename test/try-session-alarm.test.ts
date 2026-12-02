// purser-try's /v1/health security.ok (live check, 2 Dec, v1.7.0): a /try page's poller that outlives its 15-minute
// session gets one 401, stops and renews (cloud/src/tryPage.ts; test/browser/try.check.ts part 2). Each such 401 was an
// auth.failure counted toward the auth_failures alarm (50 in 10 minutes across all callers), so a room of phones at an
// event, all started together, raised it a quarter of an hour later with nobody attacking anything. The cloud already
// counts that 401 against the company, never the address (cloud/src/try/gate.ts): it is a session this cloud signed
// itself for a test company, which nobody can forge. It is still logged as auth.failure, with why it is no alarm;
// forged and unknown tokens, and an expired session of a product company, still count toward the alarm.
import { afterAll, describe, expect, it } from "vitest";
import { securityAlarms } from "../cloud/src/securityLog.js";
import { ADMIN_TOKEN, testCloud, type TestCloud } from "./support/cloud.js";

const clouds: TestCloud[] = [];
afterAll(() => { for (const c of clouds) c.close(); });
function cloud(): TestCloud {
  const c = testCloud({ engine: true, tryIt: { claude: false } });
  clouds.push(c);
  // A low threshold, as a deployment may set it (SECURITY_ALARMS): 5 failures in the window raise the alarm.
  c.env.securityAlarms = "auth_failures=5";
  return c;
}
async function started(c: TestCloud, ip: string): Promise<{ tenant: string; session: string }> {
  expect((await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key: "starts", value: "on" } })).status).toBe(200);
  const r = await c.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": ip } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json as unknown as { tenant: string; session: string };
}
const authFailures = (c: TestCloud) => c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE kind = 'auth.failure' ORDER BY seq");

describe("a /try session's own expiry is no security alarm", () => {
  it("expired /try sessions: each logged as auth.failure, none counted toward the alarm", async () => {
    const c = cloud();
    const visitors = [];
    for (let i = 0; i < 6; i++) visitors.push(await started(c, `198.51.100.${80 + i}`));
    c.clock.now = new Date(c.clock.now.getTime() + 16 * 60_000);
    for (const v of visitors) expect((await c.req("GET", "/v1/engine/events", { key: v.session, headers: { "cf-connecting-ip": "203.0.113.9" } })).status).toBe(401);
    const rows = await authFailures(c);
    expect(rows.length).toBe(6);
    for (const r of rows) expect(JSON.parse(r.detail_json)).toMatchObject({ alarm: "no: a /try test company's own session expired" });
    expect((await securityAlarms(c.env.sql, c.clock.now)).last_24h).toBe(0);
  });

  it("forged tokens still raise the alarm at the threshold", async () => {
    const c = cloud();
    for (let i = 0; i < 6; i++) expect((await c.req("GET", "/v1/engine", { key: `pcs.forged${i}.sig`, headers: { "cf-connecting-ip": `203.0.113.${20 + i}` } })).status).toBe(401);
    expect(await securityAlarms(c.env.sql, c.clock.now)).toEqual({ last_24h: 1, rules: { auth_failures: 1 } });
  });

  it("an expired session of a product company still counts toward the alarm", async () => {
    const c = cloud();
    const T = await c.tenant("product-co");
    c.clock.now = new Date(c.clock.now.getTime() + 16 * 60_000);
    for (let i = 0; i < 5; i++) expect((await c.req("GET", "/v1/me", { key: T.session, headers: { "cf-connecting-ip": `203.0.113.${40 + i}` } })).status).toBe(401);
    expect((await securityAlarms(c.env.sql, c.clock.now)).rules.auth_failures).toBe(1);
  });
});
