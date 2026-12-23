// The audit findings of 21 Dec 2026 on Purser Cloud's sign-in, each with its refusal:
//   HIGH   anyone could fill a company's 200 open sign-in challenges (and the platform admin's 500) and so lock the CFO
//          (or the admin) out: sign-in challenges are stateless now (HMAC, an end, used once); the admin's sign-in path
//          is held to the sign-in limit per address;
//   MEDIUM the D1 rate limits counted a full IPv6 address, so a /64 reset them: every counter keys on edgeKey now;
//   MEDIUM a session token without its row was accepted for any company, with any end: the row is required outside a
//          /try test company and the demo guest, the end is capped, and SESSION_SECRET_PREVIOUS carries a rotation.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hmacB64u, toB64u } from "../cloud/src/crypto.js";
import { SESSION_ABSOLUTE_MS, sessionToken } from "../cloud/src/auth.js";
import { listedSession, signIn, signInAssertion, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("alpha"); });
afterEach(() => c.close());

const challengeRows = async () => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM challenges WHERE tenant_id = ? AND id LIKE 'c%'", [A.id]))?.n ?? 0;
const login = (ch: { challenge_id: string; challenge: string }) =>
  c.req("POST", "/v1/auth/login", { body: { tenant: "alpha", challenge_id: ch.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion: signInAssertion(A.ownerPasskey, ch.challenge) } });
const challenge = async (tenant = "alpha") => (await c.req("POST", "/v1/auth/challenge", { body: { tenant } })).json as { challenge_id: string; challenge: string };

describe("sign-in challenges cannot be used up", () => {
  it("an attacker's 300 challenges store nothing and the CFO still signs in", async () => {
    const rows = await challengeRows();
    for (let i = 0; i < 300; i++) expect((await c.req("POST", "/v1/auth/challenge", { body: { tenant: "alpha" } })).status).toBe(200);
    expect(await challengeRows()).toBe(rows);
    expect(typeof (await signIn(c, "alpha", A.ownerPasskey))).toBe("string");
  });

  it("a challenge is used once, for its own company, before its end, and its id cannot be edited", async () => {
    const ch = await challenge();
    expect((await login(ch)).status).toBe(200);
    expect((await login(ch)).status).toBe(401);
    // Another company's challenge, answered with this company's passkey: refused.
    await c.tenant("bravo");
    expect((await login(await challenge("bravo"))).status).toBe(401);
    // An id whose end is pushed out: its bytes no longer match, and an end past a challenge's life is refused outright.
    const fresh = await challenge();
    const later = fresh.challenge_id.replace(/\.[0-9a-z]+$/, `.${(c.clock.now.getTime() + 3_600_000).toString(36)}`);
    expect((await login({ challenge_id: later, challenge: fresh.challenge })).status).toBe(401);
    // Past its end (five minutes): refused.
    const old = await challenge();
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    expect((await login(old)).status).toBe(401);
  });

  it("a forged challenge (bytes not this cloud's HMAC) does not sign in", async () => {
    const id = `c${"A".repeat(16)}.${(c.clock.now.getTime() + 60_000).toString(36)}`;
    expect((await login({ challenge_id: id, challenge: toB64u(new Uint8Array(32)) })).status).toBe(401);
  });
});

describe("rows a sign-in writes go once their end is past (review 1.7)", () => {
  const junk = { authenticatorData: "AAAA", clientDataJSON: "AAAA", signature: "AAAA" };
  const count = async (table: string) => (await c.env.sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))?.n ?? 0;

  it("the platform admin's: a junk sign-in writes one row; after its end the next sign-in deletes it", async () => {
    const ch = (await c.req("POST", "/v1/admin/signin/challenge", {})).json;
    expect((await c.req("POST", "/v1/admin/signin", { body: { challenge_id: ch.challenge_id, credential_id: "nobody", assertion: junk } })).status).toBe(401);
    expect(await count("platform_admin_challenges")).toBe(1);
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    const ch2 = (await c.req("POST", "/v1/admin/signin/challenge", {})).json;
    await c.req("POST", "/v1/admin/signin", { body: { challenge_id: ch2.challenge_id, credential_id: "nobody", assertion: junk } });
    expect(await count("platform_admin_challenges")).toBe(1);
  });

  it("a company's: the same", async () => {
    const before = await challengeRows();
    const ch = await challenge();
    await c.req("POST", "/v1/auth/login", { body: { tenant: "alpha", challenge_id: ch.challenge_id, credential_id: "nobody", assertion: junk } });
    expect(await challengeRows()).toBe(before + 1);
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    const ch2 = await challenge();
    await c.req("POST", "/v1/auth/login", { body: { tenant: "alpha", challenge_id: ch2.challenge_id, credential_id: "nobody", assertion: junk } });
    expect(await challengeRows()).toBe(1);
  });
});

describe("the platform admin's sign-in path is rate limited per address", () => {
  it("past the sign-in limit an address gets 429, another address does not", async () => {
    c.close();
    c = testCloud({ rate: { perMinute: 100_000, signInPerMinute: 5 } });
    const from = (ip: string) => c.req("POST", "/v1/admin/signin/challenge", { body: {}, headers: { "cf-connecting-ip": ip } });
    for (let i = 0; i < 5; i++) expect((await from("198.51.100.7")).status).toBe(200);
    expect((await from("198.51.100.7")).status).toBe(429);
    expect((await from("198.51.100.8")).status).toBe(200);
  });
});

describe("rate limits count an IPv6 /64, not one address", () => {
  it("failed sign-ins from many addresses of one /64 add up, and the next is turned away", async () => {
    c.close();
    c = testCloud({ rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 5 } });
    for (let i = 1; i <= 5; i++) expect((await c.req("GET", "/v1/invoices", { key: `pck_kAAAAAAAAAAAA_${"A".repeat(43)}`, headers: { "cf-connecting-ip": `2001:db8:1:2::${i.toString(16)}` } })).status).toBe(401);
    expect((await c.req("GET", "/v1/invoices", { key: "x", headers: { "cf-connecting-ip": "2001:db8:1:2:ffff::9" } })).status).toBe(429);
    // Another /64 is not counted with it.
    expect((await c.req("GET", "/v1/invoices", { key: "x", headers: { "cf-connecting-ip": "2001:db8:1:3::1" } })).status).toBe(401);
  });

  it("the sign-in limit counts the /64 too", async () => {
    c.close();
    c = testCloud({ rate: { perMinute: 100_000, signInPerMinute: 3 } });
    for (let i = 1; i <= 3; i++) expect((await c.req("POST", "/v1/auth/challenge", { body: { tenant: "nope" }, headers: { "cf-connecting-ip": `2001:db8:9:9::${i}` } })).status).toBe(200);
    expect((await c.req("POST", "/v1/auth/challenge", { body: { tenant: "nope" }, headers: { "cf-connecting-ip": "2001:db8:9:9::99" } })).status).toBe(429);
  });
});

describe("a session token needs its row, a bounded end, and this cloud's secret (or the previous one)", () => {
  const who = () => ({ tenantId: A.id, userId: A.owner, role: "owner" as const });
  const ask = async (token: string) => (await c.req("GET", "/v1/invoices", { key: token })).status;

  it("a company's token without a session row is refused, even signed with the right secret; listed, it works", async () => {
    expect(await ask(await sessionToken(c.env.sessionSecret, { ...who(), gen: 0 }, c.clock.now))).toBe(401);
    expect(await ask(await listedSession(c, who()))).toBe(200);
  });

  it("a token whose end is further than a session lasts is refused", async () => {
    const sid = (await c.env.sql.first<{ id: string }>("SELECT id FROM sessions WHERE tenant_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1", [A.id, A.owner]))!.id;
    const forge = async (exp: number, i: number) => {
      const body = toB64u(new TextEncoder().encode(JSON.stringify({ t: A.id, u: A.owner, r: "owner", g: 0, i, exp, s: sid })));
      return `pcs.${body}.${await hmacB64u(c.env.sessionSecret, body)}`;
    };
    const now = c.clock.now.getTime();
    expect(await ask(await forge(now + 30 * 86_400_000, now))).toBe(401);
    expect(await ask(await forge(now + SESSION_ABSOLUTE_MS - 1000, now - 3_600_000))).toBe(401);
  });

  it("a token signed with the previous secret works only while SESSION_SECRET_PREVIOUS names it", async () => {
    const old = "an-old-session-secret-for-this-test-only-0000";
    const listed = await listedSession({ ...c, env: { ...c.env, sessionSecret: old } }, who());
    expect(await ask(listed)).toBe(401);
    c.env.sessionSecretPrevious = old;
    expect(await ask(listed)).toBe(200);
    delete c.env.sessionSecretPrevious;
    expect(await ask(listed)).toBe(401);
  });
});
