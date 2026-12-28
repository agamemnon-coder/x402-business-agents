// How many people, invites and keys one company makes in a day (cloud/src/companyQuota.ts; P11-050): the 21st person invited is
// refused in plain words with tomorrow's date, the same person invited again is still one, an owner who recovers their access
// is not held up, another company's count is its own, and the platform may give one company more for some days.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COMPANY_QUOTAS_SCHEMA, KEY_ROUTES, QUOTA, quotaRefusal } from "../cloud/src/companyQuota.js";
import { ROUTES } from "../cloud/src/app.js";
import { ADMIN_TOKEN, confirmChange, signIn, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, t: TestTenant;
beforeEach(async () => { c = testCloud(); t = await c.tenant("acme"); });
afterEach(() => c.close());
const add = (n: number) => c.req("POST", "/v1/users", { key: t.session, body: { display_name: `Person ${n}`, role: "viewer" } });
const invite = (id: string) => c.req("POST", `/v1/users/${id}/enrolment`, { key: t.session });
const makeKey = (n: number) => c.req("POST", "/v1/keys", { key: t.session, body: { name: `key ${n}`, scopes: ["read"] } });
/** People who are there already, from last week. */
async function people(n: number, at = "2026-11-01T00:00:00.000Z"): Promise<string[]> {
  const ids = Array.from({ length: n }, (_, i) => `u_old${String(i).padStart(4, "0")}`);
  for (const id of ids) await c.env.sql.run("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES (?, ?, 'X', 'viewer', ?)", [t.id, id, at]);
  return ids;
}

describe("in one day", () => {
  it("the 21st person invited is refused in plain words with tomorrow's date; one invited again is one person; tomorrow it goes on", async () => {
    // The owner, whose own passkey was made today, is the first of the twenty.
    const ids = await people(QUOTA.invited_day);
    for (const id of ids.slice(0, -1)) expect((await invite(id)).status).toBe(201);
    expect((await invite(ids[0]!)).status).toBe(201);
    const no = await invite(ids.at(-1)!);
    expect([no.status, no.json.code]).toEqual([429, "company_quota"]);
    expect(String(no.json.error)).toBe("your company made invites for 20 people today, which is the most in one day. You can go on from 2026-11-09 (UTC). Do you need more now? Ask Purser");
    expect(Number(no.res.headers.get("retry-after"))).toBe(12 * 3600);
    // Nothing was made by the refused one.
    expect(await c.env.sql.all("SELECT 1 FROM enrolments WHERE user_id = ?", [ids.at(-1)!])).toEqual([]);
    c.clock.now = new Date("2026-11-09T00:00:01Z");
    t.session = await signIn(c, "acme", t.ownerPasskey);
    expect((await invite(ids.at(-1)!)).status).toBe(201);
  });

  it("one person is not sent invite after invite", async () => {
    const [id] = await people(1);
    for (let i = 0; i < QUOTA.invites_person_day; i++) expect((await invite(id!)).status).toBe(201);
    expect((await invite(id!)).status).toBe(429);
  });

  it("people and keys have their number too; a request that failed counts nothing; another company's day is its own", async () => {
    for (let i = 0; i < 5; i++) expect((await c.req("POST", "/v1/users", { key: t.session, body: { display_name: "", role: "viewer" } })).status).toBe(400);
    for (let i = 0; i < QUOTA.people_day - 1; i++) expect((await add(i)).status, String(i)).toBe(201);
    expect((await add(99)).status).toBe(429);
    const made = (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM api_keys WHERE tenant_id = ?", [t.id]))!.n;
    for (let i = made; i < QUOTA.keys_day; i++) expect((await makeKey(i)).status, String(i)).toBe(201);
    expect((await makeKey(99)).json).toMatchObject({ code: "company_quota" });
    // Every way to make a key is held to the same number.
    expect((await c.req("POST", "/v1/claude/connectors", { key: t.session, body: { name: "x" } })).status).toBe(429);
    const other = await c.tenant("bravo");
    expect((await c.req("POST", "/v1/users", { key: other.session, body: { display_name: "B", role: "viewer" } })).status).toBe(201);
  });
});

describe("what a key proposed", () => {
  it("counts when an owner confirms it: over the number it is refused, still waits, and goes through the day after", async () => {
    await people(1);
    const asked = await c.req("POST", "/v1/users", { key: t.key, body: { display_name: "Proposed", role: "viewer" } });
    expect(asked.status, JSON.stringify(asked.json)).toBe(202);
    for (let i = 0; i < QUOTA.people_day - 1; i++) expect((await add(i)).status, String(i)).toBe(201);
    const no = await confirmChange(c, t, asked);
    expect([no.status, no.json.code]).toEqual([429, "company_quota"]);
    c.clock.now = new Date("2026-11-09T00:00:01Z");
    t.session = await signIn(c, "acme", t.ownerPasskey);
    expect((await confirmChange(c, t, asked)).status).toBe(201);
  });
});

describe("in all, and for whom it does not hold", () => {
  it("a company has a most of people here and of keys that work; one that left or was stopped makes room", async () => {
    await people(QUOTA.people - 1);
    const no = await add(1);
    expect([no.status, String(no.json.error)]).toEqual([429, expect.stringContaining("250 people here")]);
    await c.env.sql.run("UPDATE users SET erased_at = '2026-11-02' WHERE id = 'u_old0000'");
    expect((await add(1)).status).toBe(201);
  });

  it("an owner who recovers their access and a new company's first owner are never held up by it", async () => {
    for (let i = 0; i < 50; i++) await c.env.sql.run("INSERT INTO enrolments (tenant_id, id, user_id, token_sha256, created_by, created_at, expires_at) VALUES (?, ?, ?, 'x', 'x', ?, ?)", [t.id, `e${i}`, i % 2 ? t.owner : `u_x${i}`, c.clock.now.toISOString(), c.clock.now.toISOString()]);
    const route = "POST /v1/users/{id}/enrolment", now = c.clock.now;
    expect(await quotaRefusal(c.env.sql, { tenantId: t.id, purpose: null }, route, [t.owner], now)).not.toBeNull();
    for (const purpose of ["recovery", "first-owner"]) expect(await quotaRefusal(c.env.sql, { tenantId: t.id, purpose }, route, [t.owner], now)).toBeNull();
  });

  it("the platform gives one company more for some days, tells its owners, and only the platform does", async () => {
    await people(1);
    const at = `/v1/admin/tenants/${t.id}/quota`, more = { times: 3, days: 2, reason: "forty people start" };
    expect((await c.req("POST", at, { key: t.session, body: more })).status).toBe(401);
    expect((await c.req("POST", at, { key: ADMIN_TOKEN, body: { ...more, times: 11 } })).status).toBe(400);
    expect((await c.req("POST", at, { key: ADMIN_TOKEN, body: more })).json).toEqual({ times: 3, until: "2026-11-10T12:00:00.000Z" });
    expect(await c.env.sql.all("SELECT 1 FROM security_events WHERE tenant_id = ? AND kind = 'company.quota_raised'", [t.id])).toHaveLength(1);
    await c.env.sql.run("UPDATE users SET created_at = ? WHERE tenant_id = ?", [c.clock.now.toISOString(), t.id]);
    for (let i = 0; i < QUOTA.people_day; i++) expect((await add(i)).status).toBe(201);
    c.clock.now = new Date("2026-11-11T12:00:00Z");
    expect(await quotaRefusal(c.env.sql, { tenantId: t.id, purpose: null }, "POST /v1/users", [], new Date("2026-11-08T13:00:00Z"))).toBeNull();
    await c.env.sql.run("UPDATE users SET created_at = '2026-11-11T01:00:00.000Z' WHERE tenant_id = ?", [t.id]);
    expect(await quotaRefusal(c.env.sql, { tenantId: t.id, purpose: null }, "POST /v1/users", [], c.clock.now)).toContain("20 people today");
  });

  it("names every route that makes a key, and the migration has the same table", () => {
    for (const r of KEY_ROUTES) expect(ROUTES.some((x) => `${x.method} ${x.path}` === r), r).toBe(true);
    const makes = ["cloud/src/app.ts", "cloud/src/claude/routes.ts", "cloud/src/a2aCounterparty.ts"].flatMap((f) => [...readFileSync(f, "utf8").matchAll(/await newApiKey\(/g)]).length;
    expect(makes).toBe(KEY_ROUTES.size);
    for (const f of ["0157_quotas_and_bound_keys", "0001_init"]) expect(readFileSync(`cloud/migrations/${f}.sql`, "utf8")).toContain(`${COMPANY_QUOTAS_SCHEMA};`);
  });
});
