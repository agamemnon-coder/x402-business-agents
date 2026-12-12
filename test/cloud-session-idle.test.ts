// Sessions by role (12 Dec 2026; cloud/src/auth.ts SESSION_IDLE_MS, SESSION_ABSOLUTE_MS; cloud/src/sessions.ts
// touchSession): a person's session ends once it sat idle too long (15 minutes for an owner or CFO, 30 for an
// accountant, viewer or clerk) or 8 hours after its sign-in. Each request moves the idle end on; a page's own background
// poll does not. Nothing about a money, policy, role or key change loosens: the fresh passkey check counts from the
// sign-in or the step-up, never from the last request.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS, sessionToken } from "../cloud/src/auth.js";
import { sessionIssuedAt } from "../cloud/src/stepUp.js";
import { hmacB64u, toB64u } from "../cloud/src/crypto.js";
import { addPerson, cloudAssertion, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";

let c: TestCloud, A: TestTenant;
const SLUG = "sessions";
beforeEach(async () => { c = testCloud(); A = await c.tenant(SLUG); });
afterEach(() => c.close());

const minutes = (m: number) => { c.clock.now = new Date(c.clock.now.getTime() + m * 60_000); };
const me = (session: string, headers: Record<string, string> = {}) => c.req("GET", "/v1/me", { key: session, headers });

describe("how long a session lasts, by role", () => {
  it("the roles' idle limits and the absolute cap are as documented", () => {
    expect(SESSION_IDLE_MS).toEqual({ owner: 15 * 60_000, cfo: 15 * 60_000, accountant: 30 * 60_000, viewer: 30 * 60_000, clerk: 30 * 60_000 });
    expect(SESSION_ABSOLUTE_MS).toBe(8 * 3_600_000);
  });

  for (const role of ["viewer", "accountant", "clerk"] as const) {
    it(`a ${role} keeps the session while acting within 30 minutes, and loses it after 30 idle`, async () => {
      const p = await addPerson(c, SLUG, A.session, role);
      for (let i = 0; i < 4; i++) { minutes(25); expect((await me(p.session)).status).toBe(200); }
      // 100 minutes in, still signed in; then 31 minutes idle.
      minutes(31);
      const r = await me(p.session);
      expect(r.status).toBe(401);
      expect(r.json.error).toBe("the session sat idle too long, or reached its 8 hours; sign in again");
    });
  }

  for (const role of ["owner", "cfo"] as const) {
    it(`an ${role} keeps 15 minutes idle: acting every 14 minutes keeps it, 16 idle ends it`, async () => {
      const p = role === "owner" ? { session: A.session } : await addPerson(c, SLUG, A.session, "cfo");
      for (let i = 0; i < 3; i++) { minutes(14); expect((await me(p.session)).status).toBe(200); }
      minutes(16);
      expect((await me(p.session)).status).toBe(401);
    });
  }

  it("no session outlives 8 hours, however active the person is", async () => {
    const p = await addPerson(c, SLUG, A.session, "viewer");
    for (let m = 0; m < 8 * 60 - 20; m += 20) { minutes(20); expect((await me(p.session)).status, `at ${m + 20} minutes`).toBe(200); }
    minutes(25);
    expect((await me(p.session)).status).toBe(401);
  });

  it("a background poll does not keep the session open; every answer says what is left", async () => {
    const p = await addPerson(c, SLUG, A.session, "viewer");
    const first = await me(p.session);
    expect(first.res.headers.get("x-purser-session-left")).toBe(String(30 * 60));
    minutes(20);
    const bg = await me(p.session, { "x-purser-background": "1" });
    expect(bg.status).toBe(200);
    expect(bg.res.headers.get("x-purser-session-left")).toBe(String(10 * 60));
    minutes(11);
    expect((await me(p.session)).status).toBe(401);
  });

  it("the sign-in answers the role's idle time and the cap; the session list shows the moved end", async () => {
    const p = await addPerson(c, SLUG, A.session, "viewer");
    const ch = await c.req("POST", "/v1/auth/challenge", { body: { tenant: SLUG } });
    const login = await c.req("POST", "/v1/auth/login", { body: { tenant: SLUG, challenge_id: ch.json.challenge_id, credential_id: p.passkey.credential_id, assertion: cloudAssertion(p.passkey, signInChallengeFor(ch.json.challenge as string)) } });
    expect(login.json).toMatchObject({ role: "viewer", expires_in: 1800, absolute_expires_in: 28800 });
    const owner = await c.req("POST", "/v1/auth/challenge", { body: { tenant: SLUG } });
    const ol = await c.req("POST", "/v1/auth/login", { body: { tenant: SLUG, challenge_id: owner.json.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion: cloudAssertion(A.ownerPasskey, signInChallengeFor(owner.json.challenge as string)) } });
    expect(ol.json).toMatchObject({ role: "owner", expires_in: 900, absolute_expires_in: 28800 });
    minutes(10);
    const items = (await c.req("GET", "/v1/sessions", { key: login.json.session as string })).json.items as { current: boolean; expires_at: string }[];
    expect(items.find((i) => i.current)?.expires_at).toBe(new Date(c.clock.now.getTime() + 30 * 60_000).toISOString());
  });

  it("an ended session stays ended: a request after sign-out does not bring it back", async () => {
    const p = await addPerson(c, SLUG, A.session, "viewer");
    expect((await c.req("POST", "/v1/auth/logout", { key: p.session })).status).toBeLessThan(300);
    expect((await me(p.session)).status).toBe(401);
  });
});

describe("money, policy, role and key changes still ask for the passkey", () => {
  it("an owner kept signed in by activity for an hour still needs a fresh passkey check for a key; the step-up passes it", async () => {
    for (let i = 0; i < 5; i++) { minutes(12); expect((await me(A.session)).status).toBe(200); }
    const bare = await c.req("POST", "/v1/keys", { key: A.session, body: { name: "late key", scopes: ["read"] } });
    expect(bare.status).toBe(403);
    expect(bare.json.code).toBe("step_up_required");
    const ok = await c.req("POST", "/v1/keys", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { name: "late key", scopes: ["read"] } });
    expect(ok.status).toBe(201);
  });

  it("the sign-in's five fresh minutes count from the sign-in, not from the last request (a CFO's approval key change)", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo");
    minutes(4);
    expect((await me(cfo.session)).status).toBe(200);
    minutes(2);
    // Enrolling an approval key is a key change (CONTROL_APPROVER_ROUTES): six minutes after the sign-in it needs a
    // step-up, though the session was used a moment ago and is far from its idle end.
    const bare = await c.req("POST", "/v1/engine/passkey/start", { key: cfo.session });
    expect(bare.status).toBe(403);
    expect(bare.json.code).toBe("step_up_required");
    const stepped = await c.req("POST", "/v1/engine/passkey/start", { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey) });
    expect(stepped.json.code).not.toBe("step_up_required");
    expect(await sessionIssuedAt(c.env.sessionSecret, cfo.session)).toBe(c.clock.now.getTime() - 6 * 60_000);
  });

  it("a session's token names its sign-in; one from before 12 Dec (none) was issued 15 minutes before its end", async () => {
    const at = new Date("2026-11-08T12:00:00Z");
    const t = await sessionToken(c.env.sessionSecret, { tenantId: A.id, userId: A.owner, role: "owner", gen: 0 }, at);
    expect(await sessionIssuedAt(c.env.sessionSecret, t)).toBe(at.getTime());
    const body = toB64u(new TextEncoder().encode(JSON.stringify({ t: A.id, u: A.owner, r: "owner", g: 0, exp: at.getTime() + 15 * 60_000 })));
    const legacy = `pcs.${body}.${await hmacB64u(c.env.sessionSecret, body)}`;
    expect(await sessionIssuedAt(c.env.sessionSecret, legacy)).toBe(at.getTime());
  });
});
