// Purser Cloud's sign-in and keys (cloud/src/auth.ts), the edges test/cloud-auth.test.ts leaves: a company's first key
// with no scope or an unknown one, a key that lives the default term, too many sign-ins open at once, a passkey enrolled
// twice, and the platform admin's token given in any other form than a Bearer header.
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuthError, firstApiKey, isPlatformAdmin, MAX_OPEN_CHALLENGES, newChallenge } from "../cloud/src/auth.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { ADMIN_TOKEN, addPerson, signInAssertion, testCloud, type TestCloud } from "./support/cloud.js";

let c: TestCloud;
beforeEach(() => { c = testCloud(); });
afterEach(() => { c.close(); });
const NOW = new Date("2026-11-08T12:00:00Z");

describe("a company's first key", () => {
  it("needs at least one known scope", async () => {
    const t = await c.tenant("keys", { bare: true });
    const db = new TenantDb(c.env.sql, t.id);
    for (const scopes of [[], ["read", "everything"]]) {
      await expect(firstApiKey(db, { name: "k", scopes: scopes as never, createdBy: "platform", createdByUser: null, now: NOW })).rejects.toMatchObject({ status: 403, message: "scopes must be some of read, sync, admin, propose" });
    }
  });
  it("lives the default term when none is asked, and is a usable key", async () => {
    const t = await c.tenant("keys2", { bare: true });
    const k = await firstApiKey(new TenantDb(c.env.sql, t.id), { name: "k", scopes: ["read"], createdBy: "platform", createdByUser: null, now: NOW });
    expect(Date.parse(k.expires_at)).toBeGreaterThan(NOW.getTime() + 30 * 86_400_000);
    expect((await c.req("GET", "/v1/invoices", { key: k.key })).status).toBe(200);
  });
});

describe("sign-in challenges", () => {
  it("a company has a bounded number open: one more is refused until some expire", async () => {
    const t = await c.tenant("busy", { bare: true });
    // Fifty at a time: one by one, two thousand of them took a slow machine more than the minute a test has (29 Dec 2026).
    for (let i = 0; i < MAX_OPEN_CHALLENGES; i += 50) await Promise.all(Array.from({ length: Math.min(50, MAX_OPEN_CHALLENGES - i) }, () => newChallenge(c.env.sql, t.id, NOW)));
    await expect(newChallenge(c.env.sql, t.id, NOW)).rejects.toMatchObject({ status: 429, message: "too many sign-ins are open for this company; try again in a few minutes" });
    // Past their life the challenges go at once, and a new one is given.
    await expect(newChallenge(c.env.sql, t.id, new Date(NOW.getTime() + 24 * 3_600_000))).resolves.toMatchObject({ challenge_id: expect.stringMatching(/^c/) });
  }, 120_000);
});

describe("enrolment", () => {
  it("a passkey already enrolled cannot be enrolled again for another person", async () => {
    const t = await c.tenant("enrol");
    const viewer = await addPerson(c, "enrol", t.session, "viewer");
    const e = await c.req("POST", `/v1/users/${viewer.id}/enrolment`, { key: t.session });
    expect(e.status).toBe(201);
    const pk = t.ownerPasskey.pk;
    const x = Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url"), y = Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url");
    const r = await c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: "enrol", enrolment_id: e.json.enrolment_id, token: e.json.token, credential_id: t.ownerPasskey.credential_id, x, y, assertion: signInAssertion(t.ownerPasskey, e.json.token as string) } });
    expect(r).toMatchObject({ status: 401, json: { error: "this passkey is already enrolled" } });
  });
  it("nor another key under the id of another company's passkey; that very passkey may be used in both (28 Dec 2026)", async () => {
    const first = await c.tenant("first"), second = await c.tenant("second"), theirs = first.ownerPasskey;
    const enrol = async (key: typeof theirs) => {
      const p = await addPerson(c, "second", second.session, "viewer"), e = await c.req("POST", `/v1/users/${p.id}/enrolment`, { key: second.session });
      const xy = (h: string) => Buffer.from(h.slice(2), "hex").toString("base64url");
      return c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: "second", enrolment_id: e.json.enrolment_id, token: e.json.token, credential_id: theirs.credential_id, x: xy(key.pk.key.qx), y: xy(key.pk.key.qy), assertion: signInAssertion(key, e.json.token as string) } });
    };
    expect(await enrol({ ...second.ownerPasskey, credential_id: theirs.credential_id })).toMatchObject({ status: 401, json: { error: "this passkey is already enrolled" } });
    expect(await c.env.sql.all("SELECT 1 FROM credentials WHERE tenant_id = ? AND credential_id = ?", [second.id, theirs.credential_id])).toHaveLength(0);
    expect((await enrol(theirs)).status).toBeLessThan(300);
  });
});

describe("the platform admin's token", () => {
  it("is taken only as a Bearer header, and never when no token is configured", async () => {
    const sha = c.env.adminTokenSha256;
    expect(await isPlatformAdmin(sha, `Bearer ${ADMIN_TOKEN}`)).toBe(true);
    expect(await isPlatformAdmin(sha, ADMIN_TOKEN)).toBe(false);
    expect(await isPlatformAdmin(sha, `Basic ${ADMIN_TOKEN}`)).toBe(false);
    expect(await isPlatformAdmin(sha, null)).toBe(false);
    expect(await isPlatformAdmin("", `Bearer ${ADMIN_TOKEN}`)).toBe(false);
    expect(new AuthError(401, "x")).toBeInstanceOf(Error);
  });
});
