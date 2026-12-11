// Honeytokens (X-PLAN-051): keys that look like Purser Cloud API keys and open nothing. The operator plants them where
// only a thief looks (an old backup, a stale .env, a CI variable no job reads); using one is refused like any unknown
// key, word for word, and is recorded as honeytoken.used in the platform's security log with the caller's address and
// the token's id (never its secret), under its own alarm: no number of honeytokens can use up the tamper alarm.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HONEYTOKEN_ID, isHoneytoken, newHoneytoken } from "../cloud/src/auth.js";
import { recordSecurityEvent } from "../cloud/src/securityLog.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("alpha"); });
afterEach(() => c.close());

const used = () => c.env.sql.all<{ kind: string; detail_json: string }>("SELECT kind, detail_json FROM security_log WHERE kind = 'honeytoken.used'");
const raised = async () => (await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE kind = 'alarm.raised'")).map((r) => (JSON.parse(r.detail_json) as { rule: string }).rule);

describe("honeytokens", () => {
  it("look like an API key, and are told apart only by their reserved id", () => {
    const h = newHoneytoken();
    expect(h).toMatch(/^pck_k[A-Za-z0-9]{12}_[A-Za-z0-9_-]{43}$/);
    expect(h.slice(4, 17)).toMatch(HONEYTOKEN_ID);
    expect(isHoneytoken(h)).toBe(true);
    expect(isHoneytoken(A.key)).toBe(false);
    expect(newHoneytoken()).not.toBe(h);
  });

  it("is refused word for word as an unknown key, and recorded as honeytoken.used with its id, never its secret", async () => {
    const h = newHoneytoken();
    const r = await c.req("GET", "/v1/invoices", { key: h });
    const unknown = await c.req("GET", "/v1/invoices", { key: `pck_kAAAAAAAAAAAA_${"A".repeat(43)}` });
    expect(r.status).toBe(401);
    expect(r.json.error).toBe(unknown.json.error);
    const a = await used();
    expect(a).toHaveLength(1);
    expect(a[0]!.detail_json).toContain(h.slice(4, 17));
    expect(a[0]!.detail_json).not.toContain(h.slice(-20));
    expect(await raised()).toContain("honeytoken");
  });

  it("never uses up the tamper alarm: a canary trip in the same window still raises it", async () => {
    for (let i = 0; i < 3; i++) await c.req("GET", "/v1/invoices", { key: newHoneytoken() });
    await recordSecurityEvent(c.env.sql, { kind: "tamper.alarm", tenant: A.id, actor: "purser", detail: { what: "canary_tripped" } }, c.clock.now);
    expect(await raised()).toEqual(expect.arrayContaining(["honeytoken", "tamper"]));
  });

  it("a wrong ordinary key raises no alarm", async () => {
    const wrong = `${A.key.slice(0, -4)}AAAA`;
    expect((await c.req("GET", "/v1/invoices", { key: wrong })).status).toBe(401);
    expect(await used()).toEqual([]);
  });
});
