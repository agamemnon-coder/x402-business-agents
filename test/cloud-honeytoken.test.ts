// Honeytokens (X-PLAN-051): keys that look like Purser Cloud API keys and open nothing. The operator plants them where
// only a thief looks (an old backup, a stale .env, a CI variable no job reads); using one is refused like any unknown
// key, and raises a tamper alarm in the platform's security log, naming the token's id (never its secret).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HONEYTOKEN_ID, isHoneytoken, newHoneytoken } from "../cloud/src/auth.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("alpha"); });
afterEach(() => c.close());

const alarms = () => c.env.sql.all<{ kind: string; detail_json: string }>("SELECT kind, detail_json FROM security_log WHERE kind = 'tamper.alarm'");

describe("honeytokens", () => {
  it("look like an API key, and are told apart only by their reserved id", () => {
    const h = newHoneytoken();
    expect(h).toMatch(/^pck_k[A-Za-z0-9]{12}_[A-Za-z0-9_-]{43}$/);
    expect(h.slice(4, 17)).toMatch(HONEYTOKEN_ID);
    expect(isHoneytoken(h)).toBe(true);
    expect(isHoneytoken(A.key)).toBe(false);
    expect(newHoneytoken()).not.toBe(h);
  });

  it("is refused like any unknown key, and raises a tamper alarm with its id, never its secret", async () => {
    const h = newHoneytoken();
    const r = await c.req("GET", "/v1/invoices", { key: h });
    expect(r.status).toBe(401);
    const a = await alarms();
    expect(a).toHaveLength(1);
    expect(a[0]!.detail_json).toContain("honeytoken_used");
    expect(a[0]!.detail_json).toContain(h.slice(4, 17));
    expect(a[0]!.detail_json).not.toContain(h.slice(-20));
  });

  it("a wrong ordinary key raises no alarm", async () => {
    const wrong = `${A.key.slice(0, -4)}AAAA`;
    expect((await c.req("GET", "/v1/invoices", { key: wrong })).status).toBe(401);
    expect(await alarms()).toEqual([]);
  });
});
