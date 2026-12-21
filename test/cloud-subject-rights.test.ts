// A person's own rights in Purser Cloud (21 Dec 2026, GDPR Arts. 15, 16 and 20; docs/privacy/data-subject-requests.md):
// GET /v1/me/data is the signed-in person's own copy, POST /v1/me/name corrects their own name, and an owner corrects a
// person's name or e-mail with POST /v1/users/{id}/profile. The refusals: another company's people are never read or
// changed, another person's data in the same company is not in a person's copy, a key is not a person, an erased
// person and a company under a legal hold are not corrected.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ADMIN_TOKEN, addPerson, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

let c: TestCloud;
let A: TestTenant;
let B: TestTenant;
let viewer: TestPerson;
let other: TestPerson;
beforeEach(async () => {
  c = testCloud();
  A = await c.tenant("rights-a");
  B = await c.tenant("rights-b");
  viewer = await addPerson(c, "rights-a", A.session, "viewer", "Vera Viewer");
  other = await addPerson(c, "rights-b", B.session, "viewer", "Otto Other-Company");
  await c.env.sql.run("UPDATE users SET email = ? WHERE id = ?", ["vera@a.example", viewer.id]);
  await c.env.sql.run("UPDATE users SET email = ? WHERE id = ?", ["otto@b.example", other.id]);
});
afterEach(() => c.close());
/** An owner's correction: their session, with a passkey checked in the last five minutes. */
const correct = async (t: TestTenant, id: string, body: unknown) => c.req("POST", `/v1/users/${id}/profile`, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body });

describe("GET /v1/me/data: a person's own copy (Arts. 15, 20)", () => {
  it("answers the person's own account, passkeys and sessions, and nothing of another person or company", async () => {
    const r = await c.req("GET", "/v1/me/data", { key: viewer.session });
    expect(r.status).toBe(200);
    expect(r.res.headers.get("content-disposition")).toContain("attachment");
    expect(r.res.headers.get("cache-control")).toBe("no-store");
    const d = r.json as { person: { id: string; display_name: string; email: string; role: string }; passkeys: { credential_id: string }[]; sessions: { ip: string; user_agent: string }[]; format: string };
    expect(d.format).toBe("purser-cloud-person/v1");
    expect(d.person).toMatchObject({ id: viewer.id, display_name: "Vera Viewer", email: "vera@a.example", role: "viewer" });
    expect(d.passkeys.map((p) => p.credential_id)).toEqual([viewer.passkey.credential_id]);
    expect(d.sessions.length).toBeGreaterThanOrEqual(1);
    const text = JSON.stringify(d);
    // Not the owner's passkey or sessions in the same company, not the other company's person, never a public key's
    // coordinates. (An event the person's own action wrote may name, by internal id, the owners it told.)
    expect(text).not.toContain(A.ownerPasskey.credential_id);
    expect(text).not.toMatch(/Otto|otto@b\.example|rights-b/);
    expect(text).not.toMatch(/"x":|"y":|secret|token/i);
  });

  it("is for a signed-in person only: a key, even the owner's full key, is refused", async () => {
    expect((await c.req("GET", "/v1/me/data", { key: A.key })).status).toBe(403);
    expect((await c.req("GET", "/v1/me/data")).status).toBe(401);
  });
});

describe("rectification (Art. 16)", () => {
  it("lets a person correct their own name, and only their own", async () => {
    const r = await c.req("POST", "/v1/me/name", { key: viewer.session, body: { display_name: "Vera van Dijk" } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ id: viewer.id, display_name: "Vera van Dijk", changed: ["display_name"] });
    expect(((await c.req("GET", "/v1/me", { key: viewer.session })).json.user as { display_name: string }).display_name).toBe("Vera van Dijk");
    // The body names no one: there is no way to send another person's id here.
    expect((await c.req("POST", "/v1/me/name", { key: viewer.session, body: { display_name: "X", id: A.owner } })).status).toBe(400);
    expect((await c.req("POST", "/v1/me/name", { key: A.key, body: { display_name: "Key" } })).status).toBe(403);
    expect((await c.req("POST", "/v1/me/name", { key: viewer.session, body: { display_name: "  " } })).status).toBe(400);
  });

  it("lets an owner correct a person's name and e-mail with a fresh passkey, says what changed, and tells every owner", async () => {
    const r = await correct(A, viewer.id, { display_name: "Vera V.", email: "vera.v@a.example" });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ display_name: "Vera V.", email: "vera.v@a.example", changed: ["display_name", "email"] });
    const told = await c.env.sql.all<{ kind: string }>("SELECT kind FROM security_events WHERE tenant_id = ? AND kind = 'person.contact_corrected'", [A.id]);
    expect(told.length).toBe(1);
    expect((await correct(A, viewer.id, { email: "vera.v@a.example" })).json).toMatchObject({ changed: [] });
    expect((await correct(A, viewer.id, { email: null })).json).toMatchObject({ email: null, changed: ["email"] });
    expect((await correct(A, viewer.id, {})).status).toBe(400);
    expect((await correct(A, viewer.id, { email: "not an address" })).status).toBe(400);
  });

  it("refuses a key, even the owner's full key, and a session without a fresh passkey: the e-mail is where notices go", async () => {
    expect((await c.req("POST", `/v1/users/${viewer.id}/profile`, { key: A.key, body: { email: "attacker@evil.example" } })).status).toBe(403);
    // Six minutes after the owner's sign-in: the sign-in no longer counts as a fresh passkey check.
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    const stale = await c.req("POST", `/v1/users/${viewer.id}/profile`, { key: A.session, body: { email: "attacker@evil.example" } });
    expect([401, 403]).toContain(stale.status);
    expect((await c.env.sql.first<{ email: string }>("SELECT email FROM users WHERE id = ?", [viewer.id]))!.email).toBe("vera@a.example");
  });

  it("does not correct an erased person, nor anyone while the company is under a legal hold", async () => {
    expect((await c.req("POST", `/v1/users/${viewer.id}/erase`, { key: A.session })).status).toBe(200);
    const erased = await correct(A, viewer.id, { display_name: "Back again" });
    expect(erased.status).toBe(409);
    expect(String(erased.json.error)).toMatch(/erased/);
    const held = await c.req("POST", `/v1/admin/tenants/${B.id}/legal-hold`, { key: ADMIN_TOKEN, body: { reason: "Court order 2026/123: keep the 2026 books" } });
    expect([200, 201]).toContain(held.status);
    const r = await c.req("POST", "/v1/me/name", { key: other.session, body: { display_name: "Changed under hold" } });
    expect(r.status).toBe(409);
    expect(String(r.json.error)).toMatch(/legal hold/);
  });
});
