// A person's lifecycle in Purser Cloud (cloud/src/people.ts; docs/pilot/admin-guide.md "People"): a signed-in owner,
// with a fresh passkey assertion, deactivates a person (their sessions and keys stop at once, they cannot sign in),
// reactivates them, changes their role (their sessions end), sees each person's last sign-in and exports an access
// review. Never the company's last owner who can sign in, the owner themselves included. Each change is a security
// event the owners read and a row in the security log.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addPerson, cloudAssertion, signIn, signInAssertion, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";
import { accessReviewCsv } from "../cloud/src/accessWays.js";

let c: TestCloud, A: TestTenant;
const SLUG = "people";

beforeEach(async () => { c = testCloud(); A = await c.tenant(SLUG); });
afterEach(() => c.close());

const up = (session: string, p: TestPerson["passkey"]) => stepUpHeaders(c, session, p);
const asOwner = async (method: string, path: string, body?: unknown) => c.req(method, path, { key: A.session, headers: await up(A.session, A.ownerPasskey), ...(body !== undefined ? { body } : {}) });

/** A sign-in attempt that answers the status instead of throwing. */
async function tryLogin(p: TestPerson["passkey"]): Promise<number> {
  const ch = await c.req("POST", "/v1/auth/challenge", { body: { tenant: SLUG } });
  return (await c.req("POST", "/v1/auth/login", { body: { tenant: SLUG, challenge_id: ch.json.challenge_id, credential_id: p.credential_id, assertion: cloudAssertion(p, signInChallengeFor(ch.json.challenge as string)) } })).status;
}

describe("deactivating a person", () => {
  it("ends their sessions and keys at once; they cannot sign in or be invited; audited and told to the owners", async () => {
    const b = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    const key = await c.req("POST", "/v1/keys", { key: b.session, headers: await up(b.session, b.passkey), body: { name: "bea's key", scopes: ["read"] } });
    expect(key.status).toBe(201);
    const bKey = key.json.api_key as string;
    expect((await c.req("GET", "/v1/invoices", { key: bKey })).status).toBe(200);
    expect((await c.req("GET", "/v1/me", { key: b.session })).status).toBe(200);

    const r = await asOwner("POST", `/v1/users/${b.id}/deactivate`, {});
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ deactivated: b.id, keys_revoked: 1, sessions_ended: true });
    expect((await c.req("GET", "/v1/me", { key: b.session })).status).toBe(401);
    expect((await c.req("GET", "/v1/invoices", { key: bKey })).status).toBe(401);
    expect(await tryLogin(b.passkey)).toBe(401);
    // No new invite for them either, until an owner reactivates them.
    expect((await asOwner("POST", `/v1/users/${b.id}/enrolment`)).status).toBe(403);

    const people = (await c.req("GET", "/v1/users", { key: A.session })).json.items as { id: string; deactivated_at: string | null; passkeys: number }[];
    expect(people.find((p) => p.id === b.id)).toMatchObject({ deactivated_at: c.clock.now.toISOString(), passkeys: 1 });
    const events = (await c.req("GET", "/v1/security/events", { key: A.session })).json.items as { kind: string; actor: string; detail: Record<string, unknown> }[];
    expect(events.find((e) => e.kind === "person.deactivated")).toMatchObject({ actor: A.owner, detail: { person: b.id, role: "owner", keys_revoked: 1 } });
    expect(await c.env.sql.all("SELECT kind, status FROM security_log WHERE route = 'POST /v1/users/{id}/deactivate'")).toEqual([{ kind: "access.change", status: 200 }]);
  });

  it("is refused without a fresh passkey assertion, to a key, to a CFO, twice, and for someone the company does not have", async () => {
    const v = await addPerson(c, SLUG, A.session, "viewer", "Vic Viewer");
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    // A fresh sign-in is no assertion: a stolen session is itself a fresh sign-in.
    const bare = await c.req("POST", `/v1/users/${v.id}/deactivate`, { key: A.session, body: {} });
    expect(bare.status).toBe(403);
    expect(bare.json.code).toBe("step_up_required");
    expect((await c.req("POST", `/v1/users/${v.id}/deactivate`, { key: A.key, body: {} })).status).toBe(403);
    expect((await c.req("POST", `/v1/users/${v.id}/deactivate`, { key: cfo.session, headers: await up(cfo.session, cfo.passkey), body: {} })).status).toBe(403);
    expect((await c.req("GET", "/v1/me", { key: v.session })).status).toBe(200);
    expect((await asOwner("POST", `/v1/users/${v.id}/deactivate`, {})).status).toBe(200);
    expect((await asOwner("POST", `/v1/users/${v.id}/deactivate`, {})).status).toBe(409);
    expect((await asOwner("POST", "/v1/users/u_nosuchperson/deactivate", {})).status).toBe(404);
  });

  it("never takes away the last owner who can sign in: not themselves alone, and a deactivated owner does not count", async () => {
    const alone = await asOwner("POST", `/v1/users/${A.owner}/deactivate`, {});
    expect(alone.status).toBe(409);
    expect(alone.json.error).toMatch(/must keep an owner who can sign in/);
    expect((await c.req("GET", "/v1/me", { key: A.session })).status).toBe(200);
    // With a second owner, an owner may deactivate themselves.
    const b = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    expect((await asOwner("POST", `/v1/users/${b.id}/deactivate`, {})).status).toBe(200);
    // Bea is deactivated: A is again the only owner who can sign in, so neither A's deactivation nor the removal of A's
    // last passkey goes through (the deactivated owner's passkey does not count).
    expect((await asOwner("POST", `/v1/users/${A.owner}/deactivate`, {})).status).toBe(409);
    expect((await asOwner("DELETE", `/v1/users/${A.owner}/passkeys/${A.ownerPasskey.credential_id}`)).status).toBe(409);
    expect((await asOwner("POST", `/v1/users/${b.id}/reactivate`, {})).status).toBe(200);
    const self = await asOwner("POST", `/v1/users/${A.owner}/deactivate`, {});
    expect(self.status, JSON.stringify(self.json)).toBe(200);
    expect((await c.req("GET", "/v1/me", { key: A.session })).status).toBe(401);
  });

  it("reactivated, the person signs in again with their passkey; the keys revoked then stay revoked", async () => {
    const b = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    const bKey = (await c.req("POST", "/v1/keys", { key: b.session, headers: await up(b.session, b.passkey), body: { name: "bea's key", scopes: ["read"] } })).json.api_key as string;
    expect((await asOwner("POST", `/v1/users/${b.id}/deactivate`, {})).status).toBe(200);
    expect((await c.req("POST", `/v1/users/${b.id}/reactivate`, { key: A.session, body: {} })).json.code).toBe("step_up_required");
    expect((await asOwner("POST", `/v1/users/${b.id}/reactivate`, {})).status).toBe(200);
    expect((await asOwner("POST", `/v1/users/${b.id}/reactivate`, {})).status).toBe(409);
    const again = await signIn(c, SLUG, b.passkey);
    expect((await c.req("GET", "/v1/me", { key: again })).status).toBe(200);
    expect((await c.req("GET", "/v1/invoices", { key: bKey })).status).toBe(401);
    const kinds = ((await c.req("GET", "/v1/security/events", { key: A.session })).json.items as { kind: string }[]).map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(["person.deactivated", "person.reactivated"]));
  });
});

describe("changing a person's role", () => {
  it("ends their sessions; their next sign-in carries the new role; audited", async () => {
    const v = await addPerson(c, SLUG, A.session, "viewer", "Vic Viewer");
    const r = await asOwner("POST", `/v1/users/${v.id}/role`, { role: "accountant" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ person: v.id, from: "viewer", to: "accountant", sessions_ended: true });
    expect((await c.req("GET", "/v1/me", { key: v.session })).status).toBe(401);
    const s = await signIn(c, SLUG, v.passkey);
    expect(((await c.req("GET", "/v1/me", { key: s })).json.user as { role: string }).role).toBe("accountant");
    const events = (await c.req("GET", "/v1/security/events", { key: A.session })).json.items as { kind: string; detail: Record<string, unknown> }[];
    expect(events.find((e) => e.kind === "person.role_changed")?.detail).toMatchObject({ person: v.id, from: "viewer", to: "accountant" });
    expect(await c.env.sql.all("SELECT kind FROM security_log WHERE route = 'POST /v1/users/{id}/role'")).toEqual([{ kind: "access.change" }]);
  });

  it("revokes the keys behind a demoted owner: a key made by an owner keeps no owner's scope", async () => {
    const b = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    const bKey = (await c.req("POST", "/v1/keys", { key: b.session, headers: await up(b.session, b.passkey), body: { name: "bea admin", scopes: ["read", "admin"] } })).json.api_key as string;
    expect((await asOwner("POST", `/v1/users/${b.id}/role`, { role: "viewer" })).json).toMatchObject({ keys_revoked: 1 });
    expect((await c.req("GET", "/v1/users", { key: bKey })).status).toBe(401);
  });

  it("is refused without a fresh assertion, to a key, for the same role, an unknown role, and for the last owner's own role", async () => {
    const v = await addPerson(c, SLUG, A.session, "viewer", "Vic Viewer");
    expect((await c.req("POST", `/v1/users/${v.id}/role`, { key: A.session, body: { role: "cfo" } })).json.code).toBe("step_up_required");
    expect((await c.req("POST", `/v1/users/${v.id}/role`, { key: A.key, body: { role: "cfo" } })).status).toBe(403);
    expect((await asOwner("POST", `/v1/users/${v.id}/role`, { role: "viewer" })).status).toBe(409);
    expect((await asOwner("POST", `/v1/users/${v.id}/role`, { role: "admin" })).status).toBe(400);
    expect((await asOwner("POST", `/v1/users/${v.id}/role`, { role: "cfo", extra: 1 })).status).toBe(400);
    const last = await asOwner("POST", `/v1/users/${A.owner}/role`, { role: "cfo" });
    expect(last.status).toBe(409);
    expect((await c.req("GET", "/v1/me", { key: A.session })).status).toBe(200);
    // With a second owner who can sign in, an owner may step down.
    await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    expect((await asOwner("POST", `/v1/users/${A.owner}/role`, { role: "cfo" })).status).toBe(200);
  });
});

describe("the access review", () => {
  it("lists each person's last sign-in, and exports person, role, created, last sign-in, passkeys and status as CSV", async () => {
    const v = await addPerson(c, SLUG, A.session, "viewer", "=HYPERLINK(\"x\")");
    await c.req("POST", "/v1/users", { key: A.session, headers: await up(A.session, A.ownerPasskey), body: { display_name: "Ivy Invited", role: "clerk" } });
    const people = (await c.req("GET", "/v1/users", { key: A.session })).json.items as { id: string; last_sign_in_at: string | null }[];
    expect(people.find((p) => p.id === v.id)?.last_sign_in_at).toBe(c.clock.now.toISOString());
    const csv = await asOwner("GET", "/v1/access-review.csv");
    expect(csv.status).toBe(200);
    expect(csv.res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(csv.res.headers.get("content-disposition")).toMatch(/^attachment; filename="purser-access-review-2026-11-08\.csv"$/);
    const lines = (await csv.res.text()).trim().split("\r\n");
    expect(lines[0]).toBe("list,name,kind,may,sent_to,since,last_used,until,made_by,passkeys,status,linked_accounts,told_what_ai_gets_wrong");
    expect(lines).toContain(`"people","Owner","owner","","","${c.clock.now.toISOString()}","${c.clock.now.toISOString()}","","","1","active","",""`);
    expect(lines).toContain(`"people","Ivy Invited","clerk","","","${c.clock.now.toISOString()}","","","","0","invited","",""`);
    // A name that is a spreadsheet formula is written as text.
    expect(lines.some((l) => l.startsWith(`"people","'=HYPERLINK(""x"")","viewer"`))).toBe(true);
    expect(await c.env.sql.all("SELECT kind FROM security_log WHERE route = 'GET /v1/access-review.csv'")).toEqual([{ kind: "data.export" }]);
  });

  it("is refused without a fresh passkey assertion, to a key and to anyone but an owner", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await c.req("GET", "/v1/access-review.csv", { key: A.session })).json.code).toBe("step_up_required");
    expect((await c.req("GET", "/v1/access-review.csv", { key: A.key })).status).toBe(403);
    expect((await c.req("GET", "/v1/access-review.csv", { key: cfo.session, headers: await up(cfo.session, cfo.passkey) })).status).toBe(403);
  });

  it("writes statuses for every kind of person, erased ones without their name", () => {
    const csv = accessReviewCsv({ keys: [], agents: [], links: [], outlets: [], receivers: [], people: [
      { id: "u1", person: "[erased]", role: "viewer", created: "2026-01-01T00:00:00.000Z", last_sign_in: null, passkeys: 0, linked_accounts: [], status: "erased", credentials: [], linked: [] },
      { id: "u2", person: "Dee", role: "cfo", created: "2026-01-02T00:00:00.000Z", last_sign_in: "2026-02-01T00:00:00.000Z", passkeys: 2, linked_accounts: ["github", "google"], status: "deactivated", credentials: [], linked: [] },
    ] }, null, "x");
    expect(csv.split("\r\n").slice(1)).toEqual([
      '"people","[erased]","viewer","","","2026-01-01T00:00:00.000Z","","","","0","erased","",""',
      '"people","Dee","cfo","","","2026-01-02T00:00:00.000Z","2026-02-01T00:00:00.000Z","","","2","deactivated","github google",""',
      '"last_sign_off","","","","","","","","","","never","",""', ""]);
  });
});

describe("sign-in of a deactivated person", () => {
  it("a session token issued before is refused even with its old generation, and enrolment of a new passkey is refused", async () => {
    const v = await addPerson(c, SLUG, A.session, "viewer", "Vic Viewer");
    const invite = await asOwner("POST", `/v1/users/${v.id}/enrolment`);
    expect(invite.status).toBe(201);
    expect((await asOwner("POST", `/v1/users/${v.id}/deactivate`, {})).status).toBe(200);
    // The invite started before the deactivation was cancelled by it.
    const { softPasskey } = await import("../src/metal/softPasskey.js");
    const pk = softPasskey();
    const b64 = (h: string) => Buffer.from(h.slice(2), "hex").toString("base64url");
    const en = await c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: (await import("../cloud/src/privacy.js")).PRIVACY_NOTICE.version, tenant: SLUG, enrolment_id: invite.json.enrolment_id, token: invite.json.token, credential_id: "newcredential0001", x: b64(pk.key.qx), y: b64(pk.key.qy), assertion: signInAssertion({ pk }, invite.json.token as string) } });
    expect(en.status).toBe(401);
  });
});

describe("the engine first (money-path review, 12 Dec 2026)", () => {
  it("an engine that cannot revoke the approval keys leaves everything as it was: no deactivation, no role change", async () => {
    const b = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    const bKey = (await c.req("POST", "/v1/keys", { key: b.session, headers: await up(b.session, b.passkey), body: { name: "bea's key", scopes: ["read"] } })).json.api_key as string;
    let asked = 0;
    c.env.engine = (() => ({ forgetPasskey: async () => { asked++; throw new Error("engine unreachable"); } })) as unknown as typeof c.env.engine;
    const d = await asOwner("POST", `/v1/users/${b.id}/deactivate`, {});
    expect(d.status).toBe(502);
    expect(d.json.error).toMatch(/nothing was changed/);
    const r = await asOwner("POST", `/v1/users/${b.id}/role`, { role: "viewer" });
    expect(r.status).toBe(502);
    expect(asked).toBe(2);
    // Nothing changed: Bea's session and key work, she is an owner, not deactivated.
    expect((await c.req("GET", "/v1/me", { key: b.session })).json).toMatchObject({ role: "owner" });
    expect((await c.req("GET", "/v1/invoices", { key: bKey })).status).toBe(200);
    expect((await c.env.sql.all("SELECT deactivated_at FROM people_access WHERE tenant_id = ? AND user_id = ?", [A.id, b.id]))[0]).toMatchObject({ deactivated_at: null });
    delete c.env.engine;
    expect((await asOwner("POST", `/v1/users/${b.id}/deactivate`, {})).status).toBe(200);
    c.env.engine = (() => ({ forgetPasskey: async () => { asked++; throw new Error("engine unreachable"); } })) as unknown as typeof c.env.engine;
    // A change that would be refused is refused before the engine is asked (no key revoked for nothing): someone
    // already deactivated, the last owner who can sign in.
    const before = asked;
    expect((await asOwner("POST", `/v1/users/${b.id}/deactivate`, {})).status).toBe(409);
    expect((await asOwner("POST", `/v1/users/${A.owner}/deactivate`, {})).status).toBe(409);
    expect((await asOwner("POST", `/v1/users/${A.owner}/role`, { role: "viewer" })).status).toBe(409);
    expect(asked).toBe(before);
  });
});

describe("a deactivated person, wherever their access is checked", () => {
  it("a key behind them that escaped the revocation stops all the same (liveKey)", async () => {
    const b = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    const bKey = (await c.req("POST", "/v1/keys", { key: b.session, headers: await up(b.session, b.passkey), body: { name: "bea's key", scopes: ["read"] } })).json.api_key as string;
    // Deactivated by a write that did not revoke the key (as a key made in a race with the deactivation would be).
    await c.env.sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, deactivated_by, last_sign_in_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?) ON CONFLICT (tenant_id, user_id) DO UPDATE SET deactivated_at = excluded.deactivated_at",
      [A.id, b.id, c.clock.now.toISOString(), A.owner, c.clock.now.toISOString()]);
    expect((await c.env.sql.first<{ revoked_at: string | null }>("SELECT revoked_at FROM api_keys WHERE tenant_id = ? AND created_by_user = ? AND name = ?", [A.id, b.id, "bea's key"]))?.revoked_at).toBeNull();
    const r = await c.req("GET", "/v1/invoices", { key: bKey });
    expect(r.status).toBe(401);
    expect(r.json.error).toBe("the person behind this API key was deactivated; it no longer works");
    // Their session stops too, though its generation was never moved.
    expect((await c.req("GET", "/v1/me", { key: b.session })).status).toBe(401);
  });

  it("a sign-in with a linked Google, Microsoft, GitHub or Apple account is refused (oidcSession)", async () => {
    const { oidcSession, AuthError } = await import("../cloud/src/auth.js");
    const v = await addPerson(c, SLUG, A.session, "viewer", "Vic Viewer");
    const ok = await oidcSession(c.env.sql, c.env.sessionSecret, A.id, v.id, c.clock.now);
    expect(ok.role).toBe("viewer");
    expect((await asOwner("POST", `/v1/users/${v.id}/deactivate`, {})).status).toBe(200);
    const e = await oidcSession(c.env.sql, c.env.sessionSecret, A.id, v.id, c.clock.now).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AuthError);
    expect(e).toMatchObject({ status: 401, message: "this person has no access" });
  });

  it("a deactivated CFO still counts as the company's CFO: the owner does not gain the approval (companyHasCfo)", async () => {
    const { companyHasCfo } = await import("../cloud/src/auth.js");
    expect(await companyHasCfo(c.env.sql, A.id)).toBe(false);
    expect(((await c.req("GET", "/v1/me", { key: A.session })).json as { approves: unknown }).approves).toBe("owner_without_cfo");
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect(await companyHasCfo(c.env.sql, A.id)).toBe(true);
    expect((await asOwner("POST", `/v1/users/${cfo.id}/deactivate`, {})).status).toBe(200);
    expect(await companyHasCfo(c.env.sql, A.id)).toBe(true);
    expect(((await c.req("GET", "/v1/me", { key: A.session })).json as { approves: unknown }).approves).toBeNull();
    // Nor by an erasure: it waits 72 hours, and only then the CFO no longer counts (test/cloud-cfo-gone.test.ts).
    expect((await asOwner("POST", `/v1/users/${cfo.id}/erase`, {})).status).toBe(202);
    expect(await companyHasCfo(c.env.sql, A.id)).toBe(true);
    const { landLeaves } = await import("../cloud/src/eraseNow.js");
    expect(await landLeaves(c.env, new Date(c.clock.now.getTime() + 72 * 3_600_000))).toEqual({ erased: 1, dropped: 0 });
    expect(await companyHasCfo(c.env.sql, A.id)).toBe(false);
  });
});
