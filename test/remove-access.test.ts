// A pilot key taken back on the operator's page (27 Dec 2026; cloud/src/removeAccess.ts): every way in ends, nothing opens
// the company again, Purser neither, and every company it is not meant for is refused with nothing changed.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newAdminKey, type AdminScope } from "../cloud/src/adminKeys.js";
import { ADMIN_STEP_UP_HEADER } from "../cloud/src/adminPasskeys.js";
import { DEMO_TENANT } from "../cloud/src/guest/guest.js";
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ADMIN_TOKEN, ORIGIN, RP, signInAssertion, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type T = TestTenant;
let c: TestCloud, A: T, B: T, back: T, own: T, pilot: T, held: T, stays: T, k: { id: string; owner: string; key: string }, admin = "";
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url"), xy = (pk: ReturnType<typeof softPasskey>) => ({ x: Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url"), y: Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url") });
const face = { pk: softPasskey(), credential_id: b64u(crypto.getRandomValues(new Uint8Array(16))) };
const key = async (id: string, scopes: AdminScope[]) => { const n = await newAdminKey({ id, scopes, days: 30, now: c.clock.now }); c.env.adminKeys = [c.env.adminKeys, n.entry].filter(Boolean).join(","); return n.key; };
const stepUp = async () => { const ch = await c.req("POST", "/v1/admin/passkey/challenge", { key: admin, body: { purpose: "step-up" } });
  const r = await c.req("POST", "/v1/admin/step-up", { key: admin, body: { challenge_id: ch.json.challenge_id, credential_id: face.credential_id, assertion: signInAssertion(face, ch.json.challenge as string) } }); return { [ADMIN_STEP_UP_HEADER]: r.json.step_up as string }; };

beforeAll(async () => {
  c = testCloud({ engine: true });
  // Made first, with the shared token: it is over once a named admin has a passkey.
  const r = await c.req("POST", "/v1/admin/tenants", { key: ADMIN_TOKEN, body: { slug: "pilot-01-aaaaaa", name: "Pilot 01", owner: { display_name: "Pilot 01" }, language: "en", sandbox: true } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  k = { id: (r.json.tenant as { id: string }).id, owner: (r.json.owner as { id: string }).id, key: r.json.api_key as string };
  const box = (slug: string) => c.tenant(slug, { sandbox: true });
  A = await box("in-use"); B = await box("beside"); back = await box("no-way-back"); pilot = await box("a-pilot"); held = await box("on-hold"); stays = await box("stays"); own = await c.tenant("own-bank");
  admin = await key("ann-1", ["tenants", "read"]);
  const reg = await c.req("POST", "/v1/admin/passkey/challenge", { key: admin, body: { purpose: "register" } });
  expect((await c.req("POST", "/v1/admin/passkey", { key: admin, body: { challenge_id: reg.json.challenge_id, credential_id: face.credential_id, ...xy(face.pk), assertion: signInAssertion(face, reg.json.challenge as string) } })).status).toBe(201);
}, 60_000);
afterAll(() => c.close());

const remove = async (id: string, body: unknown = { confirmed: true }) => c.req("POST", `/v1/admin/tenants/${id}/remove-access`, { key: admin, body, headers: await stepUp() });
const listed = async () => ((await c.req("GET", "/v1/admin/progress", { key: admin, headers: await stepUp() })).json.companies as { id: string; removable: number }[]);
const count = async (table: "credentials" | "api_keys", id: string) => (await c.env.sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = ?${table === "api_keys" ? " AND revoked_at IS NULL" : ""}`, [id]))!.n;
const same = async (id: string) => [await count("credentials", id), await count("api_keys", id), (await c.env.sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [id]))!.closed_at];

describe("a pilot key taken back", () => {
  it("a key nobody used lets nobody in any more, an invite it had opened neither, and it leaves the list", async () => {
    expect((await listed()).find((x) => x.id === k.id)).toMatchObject({ removable: 1 });
    const open = await c.req("POST", `/v1/users/${k.owner}/enrolment`, { key: k.key });
    expect(open.status).toBe(201);
    const r = await remove(k.id);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ keys_ended: 1, passkeys_removed: 0 });
    expect((await c.req("POST", `/v1/users/${k.owner}/enrolment`, { key: k.key })).status).toBe(401);
    const pk = softPasskey();
    const late = await c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: "pilot-01-aaaaaa", enrolment_id: open.json.enrolment_id, token: open.json.token, credential_id: "AAAAAAAAAAAAAAAAAAAAAAA", ...xy(pk), assertion: signInAssertion({ pk }, open.json.token as string) } });
    expect(late.status).toBeGreaterThanOrEqual(400);
    expect(await count("credentials", k.id)).toBe(0);
    expect((await listed()).some((x) => x.id === k.id)).toBe(false);
  });

  it("a company in use: the session, the passkeys, the API keys and the approval key all end, and another company feels nothing", async () => {
    const phone = new FakeAuthenticator("platform");
    const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
    const beside = await same(B.id), had = await count("credentials", A.id);
    expect(had).toBeGreaterThan(0);
    const r = await remove(A.id);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ passkeys_removed: had, approval_keys: "removed" });
    expect((await c.req("GET", "/v1/me", { key: A.session })).status).toBe(401);
    expect([await count("credentials", A.id), await count("api_keys", A.id)]).toEqual([0, 0]);
    expect(await same(B.id)).toEqual(beside);
    expect((await c.req("GET", "/v1/me", { key: B.session })).status).toBe(200);
  }, 60_000);

  it("is never a way in for Purser: no new start link for a company whose passkeys were taken away", async () => {
    const t = back;
    expect((await remove(t.id)).status).toBe(200);
    const link = await c.req("POST", `/v1/admin/tenants/${t.id}/starter-link`, { key: admin, headers: await stepUp() });
    expect(link.status).toBe(404);
    expect(link.json.api_key).toBeUndefined();
    expect((await remove(t.id)).status).toBe(404);
  });
});

describe("refused, and nothing changed", () => {
  it("a company that works with its own bank, a pilot, and one under a legal hold", async () => {
    await c.env.sql.run("UPDATE company_modes SET pilot = 1 WHERE tenant_id = ?", [pilot.id]);
    await c.env.sql.run("INSERT INTO legal_holds (tenant_id, reason, set_by, set_at) VALUES (?, 'an order of the court', 'test', ?)", [held.id, c.clock.now.toISOString()]);
    expect((await listed()).find((x) => x.id === pilot.id)).toMatchObject({ removable: 0 });
    for (const [t, code] of [[own, "not_a_test_company"], [pilot, "not_a_test_company"], [held, "legal_hold"]] as const) {
      const was = await same(t.id), r = await remove(t.id);
      expect([r.status, r.json.code]).toEqual([409, code]);
      expect(await same(t.id)).toEqual(was);
      expect((await c.req("GET", "/v1/me", { key: t.session })).status).toBe(200);
    }
  });

  it("without the word that it is meant, by the company itself, by nobody, by a key for something else, and without the admin's passkey", async () => {
    const t = stays, was = await same(t.id), fresh = await stepUp(), go = (who: string | null, headers: Record<string, string> = {}) => c.req("POST", `/v1/admin/tenants/${t.id}/remove-access`, { key: who, body: { confirmed: true }, headers });
    expect((await remove(t.id, {})).status).toBe(400);
    expect((await remove(t.id, { confirmed: true, tenant: "other" })).status).toBe(400);
    for (const who of [null, t.session, t.key]) expect([401, 403]).toContain((await go(who, fresh)).status);
    const bare = await go(admin), shared = await go(ADMIN_TOKEN, fresh), reads = await go(await key("ops-read", ["read"]), fresh), noFace = await go(await key("bob-1", ["tenants"]), fresh);
    expect([bare.status, bare.json.code]).toEqual([403, "admin_step_up_required"]);
    expect([shared.status, reads.status, noFace.status]).toEqual([401, 403, 403]);
    expect(await same(t.id)).toEqual(was);
  });

  it("the public demo and a visitor's trial", async () => {
    for (const id of ["t_try_0123456789abcdef", DEMO_TENANT]) expect((await remove(id)).status, id).toBe(404);
  });
});
