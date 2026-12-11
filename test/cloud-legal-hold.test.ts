// A legal hold (P15-017): the platform operator puts a company's records on hold (a court, a regulator or an audit asks
// for them). While it holds, the retention purge passes the company by and no person's data is erased; releasing it
// lets both go on. Only a platform admin sets or releases one; a company's own key or owner cannot.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { offboardTenant, purgeExpired } from "../cloud/src/privacy.js";
import { ADMIN_TOKEN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("alpha"); });
afterEach(() => c.close());

const hold = (key: string, body: unknown = { reason: "Court order 2026/123: keep the 2026 books" }) => c.req("POST", `/v1/admin/tenants/${A.id}/legal-hold`, { key, body });
const days = (n: number) => new Date(c.clock.now.getTime() + n * 86_400_000);

describe("a legal hold", () => {
  it("is set and released by a platform admin only, with a reason; never by the company's key or owner", async () => {
    // A company's key or session is no platform admin: refused (401 or 403), nothing held.
    expect([401, 403]).toContain((await hold(A.key)).status);
    expect([401, 403]).toContain((await hold(A.session)).status);
    expect(await c.env.sql.first("SELECT tenant_id FROM legal_holds")).toBeNull();
    expect((await hold(ADMIN_TOKEN, {})).status).toBe(400);
    const r = await hold(ADMIN_TOKEN);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json).toMatchObject({ tenant: A.id, reason: expect.stringContaining("Court order") });
    const list = await c.req("GET", "/v1/admin/legal-holds", { key: ADMIN_TOKEN });
    expect((list.json.items as { tenant: string }[]).map((x) => x.tenant)).toEqual([A.id]);
    expect([401, 403]).toContain((await c.req("DELETE", `/v1/admin/tenants/${A.id}/legal-hold`, { key: A.session })).status);
    expect((await c.req("DELETE", `/v1/admin/tenants/${A.id}/legal-hold`, { key: ADMIN_TOKEN })).status).toBe(200);
    expect(((await c.req("GET", "/v1/admin/legal-holds", { key: ADMIN_TOKEN })).json.items as unknown[])).toEqual([]);
  });

  it("stops a person's erasure while it holds; after release the erasure goes through", async () => {
    const u = (await c.req("POST", "/v1/users", { key: A.session, body: { display_name: "Some Accountant", email: "acc@example.test", role: "accountant" } })).json.id as string;
    await hold(ADMIN_TOKEN);
    const refused = await c.req("POST", `/v1/users/${u}/erase`, { key: A.session });
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.json)).toMatch(/legal hold/);
    expect((await c.env.sql.first<{ erased_at: string | null }>("SELECT erased_at FROM users WHERE id = ?", [u]))!.erased_at).toBeNull();
    await c.req("DELETE", `/v1/admin/tenants/${A.id}/legal-hold`, { key: ADMIN_TOKEN });
    expect((await c.req("POST", `/v1/users/${u}/erase`, { key: A.session })).status).toBe(200);
  });

  it("keeps a closed company from the retention purge while it holds; after release the purge goes on", async () => {
    await c.req("POST", "/v1/close", { key: A.key });
    await hold(ADMIN_TOKEN);
    const later = days(400);
    expect(await purgeExpired(c.env.sql, c.env.blobs, later)).toEqual([]);
    expect((await c.env.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [A.id]))!.name).not.toBe("[purged]");
    await c.req("DELETE", `/v1/admin/tenants/${A.id}/legal-hold`, { key: ADMIN_TOKEN });
    expect(await purgeExpired(c.env.sql, c.env.blobs, later)).toEqual([A.id]);
  });

  it("stops offboarding, which would pseudonymise every person, while it holds", async () => {
    await hold(ADMIN_TOKEN);
    await expect(offboardTenant(c.env.sql, { tenantId: A.id, by: A.owner, confirm: "alpha", exportId: "x", now: c.clock.now })).rejects.toThrow(/legal hold/);
    expect((await c.env.sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [A.id]))!.closed_at).toBeNull();
  });
});
