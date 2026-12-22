// Signing in to the portal with Google, Microsoft and GitHub, end to end against a stand-in provider
// (test/support/fakeIdp.ts; no network), and every way it is refused (cloud/src/oidc.ts, cloud/src/auth.ts):
//   an invite accepted with an account links it and signs in; the invite is spent, and a fresh one-time secret makes the
//   passkey; a sign-in needs no company address; the passkey raises the read-only session, once, to a passkey session;
//   refused: a forged token, a wrong audience, issuer or nonce, a replayed state, an e-mail that matches with another
//   account behind it, another company, a read-only session that changes anything, an approval, someone else's passkey.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import { OIDC_WRITES } from "../cloud/src/auth.js";
import { forgetJwks, GITHUB_ISSUER } from "../cloud/src/oidc.js";
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { oidcOf } from "../cloud/src/worker.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { holdChallengeOf } from "../cloud/src/holdActions.js";
import { pdfOf } from "./fakes/pdf.js";
import { b64u, claimsFor, fakeOidc, FakeIdp, NOW_S } from "./support/fakeIdp.js";
import { addPerson, cloudAssertion, signIn as signInWithPasskey, signInAssertion, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const PROVIDERS = ["google", "microsoft", "github"] as const;
type Provider = (typeof PROVIDERS)[number];
/** The account behind each provider in these tests: Google's and Microsoft's `sub`, GitHub's numeric id. */
const SUB: Record<Provider, string> = { google: "g-111", microsoft: "ms-111", github: "583231" };
const SPENT = "this sign-in was not started in this browser, or it expired; start again";

let c: TestCloud, a: TestTenant, b: TestTenant, idp: FakeIdp;
beforeEach(async () => {
  forgetJwks();
  idp = new FakeIdp();
  await idp.init();
  c = testCloud({ engine: true });
  c.env.oidc = fakeOidc(idp);
  a = await c.tenant("company-a");
  b = await c.tenant("company-b");
});
afterEach(() => c.close());

interface Started { url: string; browser_secret: string }
const start = async (p: Provider, body: Record<string, unknown> = {}): Promise<Started> => {
  const s = await c.req("POST", `/v1/auth/oidc/${p}/start`, { body });
  expect(s.status, JSON.stringify(s.json)).toBe(200);
  return s.json as unknown as Started;
};
/** The person signs in at the provider, which sends the browser back; the console finishes with what it finds. */
async function atProvider(p: Provider, s: Started, claims: Record<string, unknown> = {}, o: { sub?: string } = {}) {
  const state = new URL(s.url).searchParams.get("state")!;
  const code = idp.issue(p, s.url, { ...claimsFor(p, o.sub ?? SUB[p]), ...claims });
  const r = await c.req("GET", `/v1/auth/oidc/${p}/callback?${new URLSearchParams({ code, state }).toString()}`);
  expect(r.status).toBe(302);
  const q = new URLSearchParams(new URL(r.res.headers.get("location")!).hash.split("?")[1]);
  expect(q.get("code"), "the provider's code comes back whole").toBe(code);
  return { code, state: q.get("state")!, browser_secret: s.browser_secret };
}
const finish = (p: Provider, body: Record<string, unknown>) => c.req("POST", `/v1/auth/oidc/${p}/finish`, { body });
const signIn = async (p: Provider, body: Record<string, unknown> = {}, claims: Record<string, unknown> = {}, o: { sub?: string } = {}) => finish(p, await atProvider(p, await start(p, body), claims, o));

/** An owner adds a person and makes their invite, as Settings, People does. */
async function invite(t: TestTenant, role = "accountant", name = "Fleur") {
  const u = await c.req("POST", "/v1/users", { key: t.session, body: { display_name: name, role } });
  const e = await c.req("POST", `/v1/users/${u.json.id}/enrolment`, { key: t.session });
  expect(e.status, JSON.stringify(e.json)).toBe(201);
  return { id: u.json.id as string, enrolment_id: e.json.enrolment_id as string, token: e.json.token as string };
}
const inviteBody = (i: { enrolment_id: string; token: string }) => ({ invite: { enrolment_id: i.enrolment_id, token: i.token }, privacy_notice: PRIVACY_NOTICE.version });
async function makePasskey(slug: string, e: { enrolment_id: string; token: string }) {
  const pk = softPasskey(), credential_id = b64u(crypto.getRandomValues(new Uint8Array(16)));
  const coord = (h: string) => Buffer.from(h.slice(2), "hex").toString("base64url");
  const r = await c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: slug, enrolment_id: e.enrolment_id, token: e.token, credential_id, x: coord(pk.key.qx), y: coord(pk.key.qy), assertion: signInAssertion({ pk }, e.token) } });
  return { r, passkey: { pk, credential_id } };
}
/** The person's passkey asked once, as the console does on passkey_required. */
async function raise(session: string, passkey: { pk: ReturnType<typeof softPasskey>; credential_id: string }) {
  const ch = await c.req("POST", "/v1/auth/step-up/start", { key: session });
  if (ch.status !== 200) return ch;
  return c.req("POST", "/v1/auth/step-up", { key: session, body: { challenge_id: ch.json.challenge_id, credential_id: passkey.credential_id, assertion: signInAssertion(passkey, ch.json.challenge as string) } });
}
/** The owner of company-a with `p` linked in Settings. */
async function linkOwner(t: TestTenant, p: Provider, sub = SUB[p]) {
  const s = await c.req("POST", `/v1/me/identities/${p}/start`, { key: t.session });
  expect(s.status, JSON.stringify(s.json)).toBe(200);
  return c.req("POST", `/v1/me/identities/${p}/finish`, { key: t.session, body: await atProvider(p, s.json as unknown as Started, {}, { sub }) });
}

describe.each(PROVIDERS)("%s, the whole road", (p) => {
  it("an invite accepted with the account, a sign-in with no company typed, and one passkey prompt that raises it", async () => {
    const i = await invite(a, "owner", "Fleur");
    // 1. The invite: linked, signed in, read only.
    const accepted = await finish(p, await atProvider(p, await start(p, inviteBody(i))));
    expect(accepted.status, JSON.stringify(accepted.json)).toBe(200);
    expect(accepted.json).toMatchObject({ user_id: i.id, tenant: "company-a", role: "owner", read_only: true });
    expect((await c.req("GET", "/v1/me", { key: accepted.json.session as string })).json).toMatchObject({ signed_in_with: "oidc", has_passkey: false, scopes: ["read"] });
    // The invite's own link is spent; the page that finished holds a fresh secret, good no longer than the invite was.
    expect((await c.req("POST", "/v1/auth/invite", { body: { enrolment_id: i.enrolment_id, token: i.token } })).status).toBe(401);
    expect((await makePasskey("company-a", i)).r.status).toBe(401);
    // No passkey yet: said at once.
    expect(await raise(accepted.json.session as string, a.ownerPasskey)).toMatchObject({ status: 409, json: { code: "no_passkey" } });
    // 2. Their passkey, with the fresh secret.
    const { r, passkey } = await makePasskey("company-a", accepted.json.passkey as { enrolment_id: string; token: string });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    // 3. Another day: the account alone says which company.
    const again = await signIn(p);
    expect(again.json, JSON.stringify(again.json)).toMatchObject({ user_id: i.id, tenant: "company-a", read_only: true });
    expect(again.json.passkey).toBeUndefined();
    const session = again.json.session as string;
    // 4. It reads; a change asks for the passkey, by a code the console acts on.
    expect((await c.req("GET", "/v1/invoices", { key: session })).status).toBe(200);
    const asked = await c.req("POST", "/v1/users", { key: session, body: { display_name: "New", role: "viewer" } });
    expect(asked).toMatchObject({ status: 403, json: { code: "passkey_required" } });
    // 5. One prompt: a passkey session in its place, and the change goes through with its step-up token.
    const up = await raise(session, passkey);
    expect(up.status, JSON.stringify(up.json)).toBe(200);
    const raised = up.json.session as string;
    expect((await c.req("GET", "/v1/me", { key: raised })).json).toMatchObject({ signed_in_with: "passkey", user: { id: i.id } });
    expect((await c.req("POST", "/v1/users", { key: raised, headers: { "x-purser-step-up": up.json.step_up as string }, body: { display_name: "New", role: "viewer" } })).status).toBe(201);
    // The read-only session ended: one sign-in is one session.
    expect((await c.req("GET", "/v1/me", { key: session })).status).toBe(401);
    // (The other one listed is the invite's own, from the first day.)
    expect((await c.req("GET", "/v1/sessions", { key: raised })).json.items).toHaveLength(2);
  });

  it("is linked in Settings, shown there, and signs in", async () => {
    expect((await linkOwner(a, p)).status).toBe(201);
    const { linked } = (await c.req("GET", "/v1/me/identities", { key: a.session })).json as { linked: { provider: string; account: string | null }[] };
    expect(linked).toMatchObject([{ provider: p, account: p === "github" ? "@octo-owner" : null }]);
    expect((await signIn(p)).json.user_id).toBe(a.owner);
    expect((await signIn(p, { tenant: "company-a" })).json.user_id).toBe(a.owner);
  });

  it("finishes once, in the browser that started it, within ten minutes, and never for another provider", async () => {
    await linkOwner(a, p);
    const s = await start(p), back = await atProvider(p, s);
    expect(await finish(p, { ...back, browser_secret: "x".repeat(43) })).toMatchObject({ status: 400, json: { code: "start_lost" } });
    // Whatever that try was, the state is spent: the right browser's replay is refused too.
    expect(await finish(p, back)).toMatchObject({ status: 400, json: { code: "start_lost", error: SPENT } });
    const ok = await atProvider(p, await start(p));
    expect((await finish(p, ok)).status).toBe(200);
    expect((await finish(p, ok)).json.code).toBe("start_lost");
    const late = await atProvider(p, await start(p));
    c.clock.now = new Date(c.clock.now.getTime() + 11 * 60_000);
    expect((await finish(p, late)).json.code).toBe("start_lost");
    c.clock.now = new Date("2026-11-08T12:00:00Z");
    const other = PROVIDERS.find((x) => x !== p)!;
    expect((await finish(other, await atProvider(p, await start(p)))).json.code).toBe("start_lost");
  });

  it("a code the provider refuses, a provider that is down and one that is not configured each say so, and sign no one in", async () => {
    await linkOwner(a, p);
    const s = await start(p);
    expect(await finish(p, { code: "never-issued", state: new URL(s.url).searchParams.get("state"), browser_secret: s.browser_secret })).toMatchObject({ status: 502, json: { code: "provider_refused" } });
    const down = await atProvider(p, await start(p));
    const f = c.env.oidc!.fetch;
    c.env.oidc!.fetch = async () => { throw new Error("network"); };
    expect(await finish(p, down)).toMatchObject({ status: 502, json: { code: "provider_down" } });
    c.env.oidc!.fetch = f;
    delete c.env.oidc!.clients[p];
    expect((await c.req("GET", "/v1/auth/oidc")).json.providers).not.toContain(p);
    expect(await c.req("POST", `/v1/auth/oidc/${p}/start`, { body: {} })).toMatchObject({ status: 404, json: { code: "provider_off" } });
  });
});

describe("who signed in is the provider's own id, never an e-mail address or a name", () => {
  it("another account with the owner's very e-mail address signs no one in", async () => {
    for (const [p, sub] of [["google", "g-attacker"], ["microsoft", "ms-attacker"], ["github", "999"]] as const) {
      await linkOwner(a, p);
      const r = await signIn(p, {}, {}, { sub });
      expect(r, p).toMatchObject({ status: 401, json: { code: "not_linked" } });
      expect(r.json.session).toBeUndefined();
    }
  });

  // Purser takes accounts of any Microsoft tenant, and a tenant's admin can write any address into a claim: the person is
  // the token's issuer (which carries the tenant id, checked against `tid`) and its subject, nothing else.
  it("Microsoft: another tenant's token that names the owner's address gets no session and makes no link", async () => {
    const other = "99999999-8888-4777-a666-555555555555";
    const claims = { iss: `https://login.microsoftonline.com/${other}/v2.0`, tid: other, oid: "00000000-0000-4000-8000-000000000001",
      email: "owner@example.com", email_verified: true, xms_edov: true, preferred_username: "owner@example.com", upn: "owner@example.com" };
    const links = () => c.env.sql.all("SELECT provider, issuer, subject, user_id, email FROM identity_links ORDER BY tenant_id, provider");
    await linkOwner(a, "microsoft");
    await linkOwner(a, "google");
    const was = await links();
    expect(was).toHaveLength(2);
    const pending = await invite(a, "cfo", "Owner");
    // Also with the very same subject: a subject is only one person's inside its own tenant. With and without a company named.
    for (const sub of ["ms-attacker", SUB.microsoft]) for (const body of [{}, { tenant: "company-a" }]) {
      const r = await signIn("microsoft", body, claims, { sub });
      expect(r, `${sub} ${JSON.stringify(body)}`).toMatchObject({ status: 401, json: { code: "not_linked" } });
      expect(r.json.session).toBeUndefined();
      expect(JSON.stringify(r.json)).not.toContain("company-a");
    }
    // The address opens no invite either: without the invite's own secret there is nothing to finish.
    expect((await c.req("POST", "/v1/auth/oidc/microsoft/start", { body: { invite: { enrolment_id: pending.enrolment_id, token: "x".repeat(43) }, privacy_notice: PRIVACY_NOTICE.version } })).status).toBe(401);
    expect(await links(), "no link was made or changed").toEqual(was);
    expect(await c.env.sql.first("SELECT used_at FROM enrolments WHERE id = ?", [pending.enrolment_id])).toEqual({ used_at: null });
    // A token whose issuer names one tenant and whose tid names another is no token of either.
    expect((await signIn("microsoft", {}, { ...claims, tid: "11111111-2222-4333-8444-555555555555" })).status).toBe(401);
  });

  it("GitHub: a renamed login still signs its person in, and whoever takes the old name does not", async () => {
    await linkOwner(a, "github");
    expect((await signIn("github", {}, { login: "renamed" })).json.user_id).toBe(a.owner);
    expect((await signIn("github", {}, { login: "octo-owner" }, { sub: "777" })).json.code).toBe("not_linked");
    expect(await c.env.sql.first("SELECT issuer, subject, email FROM identity_links WHERE tenant_id = ?", [a.id])).toEqual({ issuer: GITHUB_ISSUER, subject: SUB.github, email: null });
  });

  it("GitHub: an answer that names no numeric id signs no one in", async () => {
    await linkOwner(a, "github");
    for (const claims of [{ id: "583231" }, { id: 0 }, { id: undefined }, { id: 1.5 }]) expect((await signIn("github", {}, claims)).json, JSON.stringify(claims)).toMatchObject({ code: "provider_refused" });
  });

  it("GitHub is asked with PKCE and a state, for no scope; its token is used once and kept nowhere", async () => {
    const s = await start("github"), q = new URL(s.url).searchParams;
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("state")!.length).toBeGreaterThan(30);
    expect(q.get("redirect_uri")).toBe("https://cloud.test/v1/auth/oidc/github/callback");
    expect(q.get("scope")).toBeNull();
    await linkOwner(a, "github");
    const rows = JSON.stringify([await c.env.sql.all("SELECT * FROM identity_links", []), await c.env.sql.all("SELECT * FROM security_events", []), await c.env.sql.all("SELECT * FROM oidc_states", [])]);
    expect(rows).not.toContain("gho_");
  });
});

describe("a token that does not check signs no one in", () => {
  it.each([
    ["another audience", { aud: "another-app" }], ["another issuer", { iss: "https://evil.example" }], ["another nonce", { nonce: "someone-elses" }], ["no nonce", { nonce: undefined }],
    ["expired", { exp: NOW_S - 3600 }], ["issued in the future", { iat: NOW_S + 3600 }], ["signed in too long ago", { auth_time: NOW_S - 3600 }],
  ])("%s", async (_what, claims) => {
    for (const p of ["google", "microsoft"] as const) {
      await linkOwner(a, p);
      expect(await signIn(p, {}, claims), p).toMatchObject({ status: 401, json: { code: "bad_token" } });
    }
  });

  it("a forged signature, and alg none", async () => {
    await linkOwner(a, "google");
    const keep = idp.key;
    const forger = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    idp.key = { ...keep, privateKey: forger.privateKey };
    expect((await signIn("google")).json.code).toBe("bad_token");
    idp.key = keep;
    idp.rawToken = `${b64u(JSON.stringify({ alg: "none", kid: idp.kid }))}.${b64u(JSON.stringify(claimsFor("google", SUB.google)))}.`;
    expect((await signIn("google")).json.code).toBe("bad_token");
  });

  it("what Google and Microsoft really send: no auth_time, accepted with a token issued just now; one that says a stale one is not", async () => {
    for (const p of ["google", "microsoft"] as const) {
      await linkOwner(a, p);
      expect((await signIn(p, {}, { auth_time: undefined })).status, p).toBe(200);
      expect((await signIn(p, {}, { auth_time: undefined, iat: NOW_S - 1800 })).json.code, p).toBe("bad_token");
    }
  });
});

describe("an invite accepted with an account", () => {
  it("needs the invite's own secret and the privacy notice, and a spent, replaced or expired one links nothing", async () => {
    const i = await invite(a);
    const wrong = await c.req("POST", "/v1/auth/oidc/google/start", { body: inviteBody({ ...i, token: "x".repeat(43) }) });
    expect(wrong.status).toBe(401);
    expect((await c.req("POST", "/v1/auth/oidc/google/start", { body: { invite: { enrolment_id: i.enrolment_id, token: i.token } } })).status).toBe(400);
    // Used meanwhile (the passkey made in another tab), after the provider was asked.
    const open = await atProvider("google", await start("google", inviteBody(i)));
    expect((await makePasskey("company-a", i)).r.status).toBe(201);
    expect(await finish("google", open)).toMatchObject({ status: 401, json: { code: "invite_spent" } });
    // Expired meanwhile.
    const j = await invite(a);
    c.clock.now = new Date(c.clock.now.getTime() + 25 * 60_000);
    const s = await start("google", inviteBody(j));
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    const late = await finish("google", await atProvider("google", s, { iat: NOW_S + 31 * 60, exp: NOW_S + 5000, auth_time: NOW_S + 31 * 60 }));
    expect(late).toMatchObject({ status: 401, json: { code: "invite_spent" } });
    expect(await c.env.sql.all("SELECT * FROM identity_links", [])).toEqual([]);
  });

  it("is spent once: two pages finishing it at once, one gets in", async () => {
    const i = await invite(a);
    const one = await atProvider("google", await start("google", inviteBody(i))), two = await atProvider("github", await start("github", inviteBody(i)));
    const done = await Promise.all([finish("google", one), finish("github", two)]);
    expect(done.map((r) => r.status).sort()).toEqual([200, 401]);
    expect(await c.env.sql.all("SELECT * FROM identity_links", [])).toHaveLength(1);
  });

  it("whose maker lost access links nothing, nor does one for a person removed meanwhile", async () => {
    const boss = await addPerson(c, "company-a", a.session, "owner", "Second owner");
    const i = await invite({ ...a, session: boss.session });
    const open = await atProvider("google", await start("google", inviteBody(i)));
    await c.env.sql.run("UPDATE users SET erased_at = ? WHERE tenant_id = ? AND id = ?", [c.clock.now.toISOString(), a.id, boss.id]);
    expect((await finish("google", open)).json.code).toBe("invite_spent");
    const j = await invite(a);
    const gone = await atProvider("google", await start("google", inviteBody(j)));
    await c.env.sql.run("UPDATE users SET erased_at = ? WHERE tenant_id = ? AND id = ?", [c.clock.now.toISOString(), a.id, j.id]);
    expect((await finish("google", gone)).json.code).toBe("no_access");
  });

  it("does not take an account another person of the company has, and leaves the invite good", async () => {
    await linkOwner(a, "google");
    const i = await invite(a);
    expect(await finish("google", await atProvider("google", await start("google", inviteBody(i))))).toMatchObject({ status: 409, json: { code: "linked_elsewhere" } });
    expect((await c.req("POST", "/v1/auth/invite", { body: { enrolment_id: i.enrolment_id, token: i.token } })).status).toBe(200);
  });

  it("that would replace an account linked before asks first: on the start, and at the finish, with the invite left good", async () => {
    // Somebody with a passkey: a person without one starts over with a new invite (below), and has nothing to replace.
    const first = await addPerson(c, "company-a", a.session, "accountant");
    const own = await c.req("POST", "/v1/me/identities/github/start", { key: first.session });
    expect((await c.req("POST", "/v1/me/identities/github/finish", { key: first.session, body: await atProvider("github", own.json as unknown as Started) })).status).toBe(201);
    const again = await c.req("POST", `/v1/users/${first.id}/enrolment`, { key: a.session });
    const i = { id: first.id, enrolment_id: again.json.enrolment_id as string, token: again.json.token as string };
    const links = () => c.env.sql.all("SELECT subject FROM identity_links WHERE tenant_id = ? AND user_id = ? AND provider = 'github'", [a.id, first.id]);
    const asked = await c.req("POST", "/v1/auth/oidc/github/start", { body: inviteBody(i) });
    expect(asked.status).toBe(409);
    expect(asked.json.code).toBe("replaces_link");
    expect((await c.req("POST", "/v1/auth/oidc/github/start", { body: { ...inviteBody(i), replace: "yes" } })).status).toBe(400);
    // Another provider's account takes no one's place: no question.
    expect((await c.req("POST", "/v1/auth/oidc/google/start", { body: inviteBody(i) })).status).toBe(200);
    // Linked meanwhile (a start from before the link, or one that never asked): the finish refuses, the invite is good.
    const s = await start("github", { ...inviteBody(i), replace: true });
    await c.env.sql.run("UPDATE oidc_states SET replaces = 0");
    const late = await finish("github", await atProvider("github", s, {}, { sub: "999" }));
    expect(late.status).toBe(409);
    expect(late.json.code).toBe("replaces_link");
    expect(await links()).toEqual([{ subject: SUB.github }]);
    // Confirmed: the new account takes the old one's place.
    const done = await finish("github", await atProvider("github", await start("github", { ...inviteBody(i), replace: true }), {}, { sub: "999" }));
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(await links()).toEqual([{ subject: "999" }]);
  });

  it("an owner's recovery link takes a passkey only", async () => {
    const i = await invite(a, "owner");
    await c.env.sql.run("UPDATE enrolments SET recovery = 1 WHERE id = ?", [i.enrolment_id]);
    expect((await c.req("POST", "/v1/auth/oidc/google/start", { body: inviteBody(i) })).status).toBe(403);
  });

  it("a new company's first owner accepts with an account too, and the starter key still only makes their passkey", async () => {
    const n = await c.tenant("brand-new", { bare: true });
    const e = await c.req("POST", `/v1/users/${n.owner}/enrolment`, { key: n.starter });
    const r = await finish("google", await atProvider("google", await start("google", inviteBody(e.json as unknown as { enrolment_id: string; token: string }))));
    expect(r.json, JSON.stringify(r.json)).toMatchObject({ tenant: "brand-new", role: "owner", read_only: true });
    expect((await c.req("GET", "/v1/invoices", { key: n.starter })).status).toBe(403);
    expect((await makePasskey("brand-new", r.json.passkey as { enrolment_id: string; token: string })).r.status).toBe(201);
    expect((await c.req("GET", "/v1/me", { key: n.starter })).status).toBe(401);
  });
});

describe("the company", () => {
  it("one account in two companies: neither is guessed; the person's own two are named, and each opens its own", async () => {
    await linkOwner(a, "google");
    await linkOwner(b, "google");
    const r = await signIn("google");
    expect(r).toMatchObject({ status: 409, json: { code: "choose_company", companies: [{ tenant: "company-a" }, { tenant: "company-b" }] } });
    expect(r.json.session).toBeUndefined();
    expect((await signIn("google", { tenant: "company-b" })).json).toMatchObject({ tenant: "company-b", user_id: b.owner });
  });

  it("an account linked in one company opens no other, and its session reads only its own", async () => {
    await linkOwner(a, "google");
    expect((await signIn("google", { tenant: "company-b" })).json.code).toBe("not_linked");
    const s = (await signIn("google")).json.session as string;
    expect((await c.req("GET", "/v1/me", { key: s })).json).toMatchObject({ tenant: { slug: "company-a" } });
  });

  it("a closed company, or a deactivated person, is no way in", async () => {
    await linkOwner(a, "google");
    const p = await addPerson(c, "company-b", b.session, "accountant");
    const s = await c.req("POST", "/v1/me/identities/github/start", { key: p.session });
    expect((await c.req("POST", "/v1/me/identities/github/finish", { key: p.session, body: await atProvider("github", s.json as unknown as Started) })).status).toBe(201);
    await c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [c.clock.now.toISOString(), a.id]);
    expect((await signIn("google")).json.code).toBe("not_linked");
    await c.env.sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET deactivated_at = excluded.deactivated_at", [b.id, p.id, c.clock.now.toISOString(), c.clock.now.toISOString()]);
    expect((await signIn("github")).json.code).toBe("not_linked");
    expect((await signIn("github", { tenant: "company-b" })).status).toBe(401);
  });

  it("a passkey needs no company address either; a wrong signature or an unknown passkey answers as ever", async () => {
    const ch = (await c.req("POST", "/v1/auth/challenge", { body: {} })).json;
    const login = (p: TestTenant["ownerPasskey"], over: Record<string, unknown> = {}) => c.req("POST", "/v1/auth/login", { body: { challenge_id: ch.challenge_id, credential_id: p.credential_id, assertion: signInAssertion(p, ch.challenge as string), ...over } });
    // Another person's passkey under the owner's id: the signature does not check, and the challenge is spent.
    expect((await login({ ...b.ownerPasskey, credential_id: a.ownerPasskey.credential_id })).status).toBe(401);
    expect((await login(a.ownerPasskey)).status).toBe(401);
    const ch2 = (await c.req("POST", "/v1/auth/challenge", { body: {} })).json;
    const ok = await login(a.ownerPasskey, { challenge_id: ch2.challenge_id, assertion: signInAssertion(a.ownerPasskey, ch2.challenge as string) });
    expect(ok.json, JSON.stringify(ok.json)).toMatchObject({ tenant: "company-a", user_id: a.owner });
    expect((await c.req("POST", "/v1/auth/login", { body: { challenge_id: ch2.challenge_id, credential_id: "unknown-credential", assertion: signInAssertion(a.ownerPasskey, ch2.challenge as string) } })).status).toBe(401);
    // A challenge of no company is not one of a company, nor the other way round.
    const ch3 = (await c.req("POST", "/v1/auth/challenge", { body: {} })).json;
    expect((await login(a.ownerPasskey, { tenant: "company-a", challenge_id: ch3.challenge_id, assertion: signInAssertion(a.ownerPasskey, ch3.challenge as string) })).status).toBe(401);
    // The same credential id in two companies: not guessed.
    await c.env.sql.run("INSERT INTO credentials (tenant_id, credential_id, user_id, x, y, counter, created_at) SELECT ?, credential_id, ?, x, y, 0, created_at FROM credentials WHERE tenant_id = ? AND credential_id = ?", [b.id, b.owner, a.id, a.ownerPasskey.credential_id]);
    const ch4 = (await c.req("POST", "/v1/auth/challenge", { body: {} })).json;
    expect((await login(a.ownerPasskey, { challenge_id: ch4.challenge_id, assertion: signInAssertion(a.ownerPasskey, ch4.challenge as string) })).status).toBe(401);
  });
});

describe("an account that must stop signing in", () => {
  const me = async (session: unknown) => (await c.req("GET", "/v1/me", { key: session as string })).status;

  it("an invite a stranger used first: inviting the person again ends the stranger's session and his account's sign-in", async () => {
    const i = await invite(a, "accountant", "Fleur");
    const stranger = await finish("github", await atProvider("github", await start("github", inviteBody(i))));
    expect(await me(stranger.json.session)).toBe(200);
    // The owner sees it: an account reads the books, with no passkey yet.
    const row = ((await c.req("GET", "/v1/users?limit=200", { key: a.session })).json.items as { id: string; linked_accounts: string[] }[]).find((x) => x.id === i.id)!;
    expect(row.linked_accounts).toEqual(["github"]);
    const mails: { to: string; subject: string; text: string }[] = [];
    c.env.alerts = { testMoney: true, email: { name: "stand-in", async send(m) { mails.push(m); return { ok: true, status: 200, retryable: false, providerRef: "em_1" }; } } };
    await c.env.sql.run("UPDATE users SET email = ? WHERE id = ?", ["owner@example.com", a.owner]);
    const again = await c.req("POST", `/v1/users/${i.id}/enrolment`, { key: a.session });
    expect(again.json, JSON.stringify(again.json)).toMatchObject({ accounts_unlinked: ["github"] });
    // Every owner is told, as when one removes an account by hand; an invite that unlinks nothing tells nobody.
    expect(mails.filter((m) => m.to === "owner@example.com")).toMatchObject([{ subject: "[Purser] An account linked to a person's sign-in was removed", text: expect.stringContaining("why: a new invite") as string }]);
    expect(await me(stranger.json.session)).toBe(401);
    expect(await signIn("github")).toMatchObject({ status: 401, json: { code: "not_linked" } });
    // Nor can the passkey of the invite he spent still be made.
    expect((await makePasskey("company-a", stranger.json.passkey as { enrolment_id: string; token: string })).r.status).toBe(401);
    // The person themselves gets in with the new one.
    const { r } = await makePasskey("company-a", again.json as unknown as { enrolment_id: string; token: string });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
  });

  it.each(["just before the new invite is made", "just before his session is opened"])("the stranger finishes %s: his account is unlinked all the same, and he reads nothing", async (when) => {
    const i = await invite(a, "accountant", "Fleur");
    const back = await atProvider("github", await start("github", inviteBody(i)));
    const again = () => c.req("POST", `/v1/users/${i.id}/enrolment`, { key: a.session });
    const sql = c.env.sql;
    const other: { r?: Awaited<ReturnType<typeof finish>> } = {};
    let first: Awaited<ReturnType<typeof finish>>;
    // The other request runs right before, or right after, the one write that decides.
    const beside = (mark: string, run: () => Promise<Awaited<ReturnType<typeof finish>>>, after: boolean) => {
      c.env.sql = { ...sql, batch: async (stmts) => {
        const here = stmts.some((s) => s.sql.includes(mark) && s.sql.startsWith("INSERT"));
        if (here) c.env.sql = sql;
        if (here && !after) other.r = await run();
        await sql.batch(stmts);
        if (here && after) other.r = await run();
      } };
    };
    if (when === "just before the new invite is made") {
      beside("INTO enrolments", () => finish("github", back), false);
      first = await again();
      expect(first.json, JSON.stringify(first.json)).toMatchObject({ accounts_unlinked: ["github"] });
      expect(other.r!.status, JSON.stringify(other.r!.json)).toBe(200);
      expect(await me(other.r!.json.session)).toBe(401);
    } else {
      beside("INTO identity_links", again, true);
      first = await finish("github", back);
      expect(other.r!.json, JSON.stringify(other.r!.json)).toMatchObject({ accounts_unlinked: ["github"] });
      expect(first).toMatchObject({ status: 401, json: { code: "not_linked" } });
      expect(first.json.session).toBeUndefined();
      expect(await c.env.sql.all("SELECT id FROM sessions WHERE tenant_id = ? AND user_id = ? AND ended_at IS NULL", [a.id, i.id])).toEqual([]);
    }
    expect(await signIn("github")).toMatchObject({ status: 401, json: { code: "not_linked" } });
    expect(await c.env.sql.all("SELECT kind, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'identity.unlinked'", [a.id]))
      .toEqual([{ kind: "identity.unlinked", detail_json: JSON.stringify({ person: i.id, providers: ["github"], why: "a new invite" }) }]);
  });

  it("someone with a passkey keeps their account when an owner invites them for another device", async () => {
    await linkOwner(a, "google");
    const again = await c.req("POST", `/v1/users/${a.owner}/enrolment`, { key: a.session });
    expect(again.status).toBe(201);
    expect(again.json.accounts_unlinked).toBeUndefined();
    expect(await c.env.sql.all("SELECT kind FROM security_events WHERE tenant_id = ? AND kind = 'identity.unlinked'", [a.id])).toEqual([]);
    expect((await signIn("google")).json.user_id).toBe(a.owner);
  });

  it("an owner removes another person's account: its sessions end, it signs in no more; nobody else can, and not across companies", async () => {
    const i = await invite(a, "accountant", "Fleur");
    const s = await finish("github", await atProvider("github", await start("github", inviteBody(i))));
    await makePasskey("company-a", s.json.passkey as { enrolment_id: string; token: string });
    const path = `/v1/users/${i.id}/identities/github`;
    expect((await c.req("DELETE", path, { key: s.json.session as string })).status).toBe(403);
    expect((await c.req("DELETE", path, { key: b.session })).status).toBe(404);
    expect((await c.req("DELETE", path, { key: a.key })).status).toBe(403);
    expect(await me(s.json.session)).toBe(200);
    expect((await c.req("DELETE", path, { key: a.session })).json).toEqual({ removed: "github", sessions_ended: i.id });
    expect(await me(s.json.session)).toBe(401);
    expect((await signIn("github")).status).toBe(401);
    expect((await c.req("DELETE", path, { key: a.session })).status).toBe(404);
    const kinds = (await c.env.sql.all<{ kind: string; actor: string }>("SELECT kind, actor FROM security_events WHERE tenant_id = ? AND kind = 'identity.unlinked'", [a.id]));
    expect(kinds).toEqual([{ kind: "identity.unlinked", actor: a.owner }]);
  });

  it.each(["cfo", "owner"])("a %s's invite a stranger accepted: once an owner removes his account, the passkey of that invite is refused too, and an open invite of the person", async (role) => {
    const i = await invite(a, role, "Cleo"), other = await invite(a, "accountant", "Fleur");
    const stranger = await finish("github", await atProvider("github", await start("github", inviteBody(i))));
    const next = stranger.json.passkey as { enrolment_id: string; token: string };
    expect(next.token, JSON.stringify(stranger.json)).toBeTruthy();
    // Company B's owner removes nothing here, so the invite goes on holding until company A's owner does.
    expect((await c.req("DELETE", `/v1/users/${i.id}/identities/github`, { key: b.session })).status).toBe(404);
    expect(await c.env.sql.all("SELECT id FROM enrolments WHERE tenant_id = ? AND user_id = ? AND used_at IS NULL AND cancelled_at IS NULL", [a.id, i.id])).toEqual([{ id: next.enrolment_id }]);
    expect((await c.req("DELETE", `/v1/users/${i.id}/identities/github`, { key: a.session })).json).toEqual({ removed: "github", sessions_ended: i.id });
    const { r, passkey } = await makePasskey("company-a", next);
    expect(r.status, JSON.stringify(r.json)).toBe(401);
    expect(r.json.session).toBeUndefined();
    expect(await c.env.sql.all("SELECT credential_id FROM credentials WHERE tenant_id = ? AND user_id = ?", [a.id, i.id])).toEqual([]);
    await expect(signInWithPasskey(c, "company-a", passkey)).rejects.toThrow();
    // Only this person's: a colleague's invite still works, and so does the new one the owner makes for them.
    expect((await makePasskey("company-a", other)).r.status).toBe(201);
    const again = await c.req("POST", `/v1/users/${i.id}/enrolment`, { key: a.session });
    expect((await makePasskey("company-a", again.json as unknown as { enrolment_id: string; token: string })).r.status).toBe(201);
  });

  it("someone who unlinks an account a stranger linked with their invite for another device stops that invite's passkey as well", async () => {
    const e = await c.req("POST", `/v1/users/${a.owner}/enrolment`, { key: a.session });
    const stranger = await finish("github", await atProvider("github", await start("github", inviteBody(e.json as unknown as { enrolment_id: string; token: string }))));
    expect(stranger.json.passkey, JSON.stringify(stranger.json)).toBeTruthy();
    expect((await c.req("DELETE", "/v1/me/identities/github", { key: a.session })).json).toEqual({ unlinked: true });
    expect((await makePasskey("company-a", stranger.json.passkey as { enrolment_id: string; token: string })).r.status).toBe(401);
    expect(await c.env.sql.all("SELECT credential_id FROM credentials WHERE tenant_id = ? AND user_id = ?", [a.id, a.owner])).toEqual([{ credential_id: a.ownerPasskey.credential_id }]);
  });

  it("unlinking one's own account ends the sessions it opened, and leaves the one asking", async () => {
    await linkOwner(a, "google");
    const thief = (await signIn("google")).json.session, elsewhere = await signInWithPasskey(c, "company-b", b.ownerPasskey);
    expect(await me(thief)).toBe(200);
    expect((await c.req("DELETE", "/v1/me/identities/google", { key: a.session })).json).toEqual({ unlinked: true });
    expect(await me(thief)).toBe(401);
    expect(await me(a.session)).toBe(200);
    expect(await me(elsewhere)).toBe(200);
  });

  it("another account of the same provider in its place ends them too; linking the same one again does not", async () => {
    await linkOwner(a, "google");
    const old = (await signIn("google")).json.session;
    await linkOwner(a, "google");
    expect(await me(old)).toBe(200);
    await linkOwner(a, "google", "g-222");
    expect(await me(old)).toBe(401);
    expect(await me(a.session)).toBe(200);
  });
});

describe("a few addresses cannot take the sign-in of everyone else", () => {
  const from = (ip: string, path: string, body: unknown = {}) => c.req("POST", path, { headers: { "cf-connecting-ip": ip }, body });
  const rows = async () => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM oidc_states"))!.n;
  it("an account's sign-in: a flood of starts from many networks fills no table, and the next person, an invite and a link all start", async () => {
    // 210 for one company and 210 that name none, 30 a network: past what one company's starts were capped at.
    for (let n = 0; n < 420; n++) {
      if (n % 30 === 0) c.clock.now = new Date(c.clock.now.getTime() + 1_000);
      const r = await from(`2001:db8:${Math.floor(n / 30).toString(16)}::1`, "/v1/auth/oidc/google/start", n % 2 ? {} : { tenant: "company-a" });
      expect(r.status, `start ${n}`).toBe(200);
    }
    expect(await rows()).toBe(0);
    const i = await invite(a);
    expect((await from("192.0.2.7", "/v1/auth/oidc/google/start", { tenant: "company-a" })).status).toBe(200);
    expect((await from("192.0.2.7", "/v1/auth/oidc/google/start", inviteBody(i))).status).toBe(200);
    expect((await linkOwner(a, "google")).status).toBe(201);
    expect((await signIn("google")).json.user_id).toBe(a.owner);
  });

  it("one person's own starts are bounded, and only theirs", async () => {
    const i = await invite(a), other = await invite(a, "viewer", "Noor");
    const codes: number[] = [];
    for (let n = 0; n < 25; n++) codes.push((await c.req("POST", "/v1/auth/oidc/google/start", { body: inviteBody(i) })).status);
    expect([codes.filter((x) => x === 200).length, codes.at(-1)]).toEqual([20, 409]);
    expect((await c.req("POST", "/v1/auth/oidc/google/start", { body: inviteBody(other) })).status).toBe(200);
    expect((await linkOwner(a, "github")).status).toBe(201);
  });

  it("a sealed state says nothing to who carries it, is as long for a name that is no company, and one bit changed is lost", async () => {
    await linkOwner(a, "google");
    const stateOf = (x: Started) => new URL(x.url).searchParams.get("state")!;
    const s = await start("google", { tenant: "company-a" }), none = await start("google", { tenant: "nobody-here" });
    expect(stateOf(s)).toHaveLength(stateOf(none).length);
    expect(Buffer.from(stateOf(s), "base64url").toString("latin1")).not.toContain(a.id);
    const back = await atProvider("google", s);
    const bytes = Buffer.from(back.state, "base64url");
    bytes[bytes.length - 20]! ^= 1;
    expect((await finish("google", { ...back, state: bytes.toString("base64url") })).json.code).toBe("start_lost");
    expect((await finish("google", back)).status).toBe(200);
    expect((await finish("google", back)).json.code).toBe("start_lost");
  });

  it("a passkey's sign-in: its challenge fills no table, and one address meets its own limit, not everyone's", async () => {
    c.env.rate = { perMinute: 600, signInPerMinute: 30 };
    const before = (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM challenges"))!.n;
    const codes: number[] = [];
    for (let n = 0; n < 60; n++) codes.push((await from("198.51.100.9", "/v1/auth/challenge")).status);
    expect(codes).toContain(429);
    expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM challenges"))!.n).toBe(before);
    expect((await from("198.51.100.10", "/v1/auth/challenge")).status).toBe(200);
  });
});

describe.each(PROVIDERS)("%s: an account's session ends no hold, on each of the four hold routes", (p) => {
  it("the challenge, the rejection, the release and the bank question are each refused (passkey_required), even with the owner's own valid confirmation, and nothing changes", async () => {
    await linkOwner(a, p);
    const owner = await signInWithPasskey(c, "company-a", a.ownerPasskey);
    expect((await c.req("POST", "/v1/company", { key: owner, body: { language: "en" } })).status).toBe(200);
    const bill = (vendor: string, iban: string) => `${vendor}\nBTW-nummer: NL123456789B01\nFactuur\nFactuurnummer: OA-1001\nFactuurdatum: 07-11-2026\nVervaldatum: 08-01-2027\nSubtotaal € 400,00\nBTW 21% € 84,00\nTotaal te betalen € 484,00\nIBAN: ${iban}\nBIC: ABNANL2A\nBetalingskenmerk: OA-1001`;
    const upload = async (text: string) => ((await c.req("POST", "/v1/engine/documents", { key: owner, body: { filename: "b.pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } })).json.invoice as { id: string }).id;
    const genuine = await upload(bill("Zeeland Verpakkingen B.V.", "NL91 ABNA 0417 1643 00"));
    const copy = await upload(bill("Kustwerk Logistiek B.V.", "NL02 ABNA 0123 4567 89"));
    const payee = ((await c.req("GET", "/v1/engine/payees", { key: owner })).json.items as { beneficiary_id: string; name: string }[]).find((x) => x.name === "Bergtex Textil GmbH")!.beneficiary_id;
    /** The owner's own passkey over one act's one-time challenge, asked by their passkey session. */
    const confirmation = async (b: { action: string; target: string; text: string; other?: string }) => {
      const r = await c.req("POST", "/v1/engine/hold-actions/challenge", { key: owner, body: b });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      return { challenge_id: r.json.challenge_id as string, credential_id: a.ownerPasskey.credential_id, assertion: cloudAssertion(a.ownerPasskey, holdChallengeOf(r.json.statement_sha256 as string, r.json.nonce as string)) };
    };
    const state = async () => JSON.stringify(((await c.req("GET", "/v1/engine/invoices", { key: owner })).json.items as { id: string; status: string; same_invoice?: unknown }[]).filter((i) => i.id === genuine || i.id === copy));
    const before = await state();
    const ro = (await signIn(p)).json.session as string;
    expect((await c.req("GET", "/v1/me", { key: ro })).json).toMatchObject({ signed_in_with: "oidc" });
    const refused = { status: 403, json: { code: "passkey_required" } };
    // 1. The challenge itself.
    expect(await c.req("POST", "/v1/engine/hold-actions/challenge", { key: ro, body: { action: "reject", target: copy, text: "a copy under another name" } }), "challenge").toMatchObject(refused);
    // 2 to 4. Each act, with the owner's own valid confirmation for exactly it.
    const reject = await confirmation({ action: "reject", target: copy, text: "a copy under another name" });
    expect(await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: ro, body: { reason: "a copy under another name", ...reject } }), "rejection").toMatchObject(refused);
    const release = await confirmation({ action: "release_copy", target: genuine, other: copy, text: "called both suppliers on the numbers in our contracts" });
    expect(await c.req("POST", `/v1/engine/invoices/${genuine}/release-copy`, { key: ro, body: { other: copy, note: "called both suppliers on the numbers in our contracts", ...release } }), "release").toMatchObject(refused);
    const ask = await confirmation({ action: "ask_bank", target: payee, text: "DE89 3704 0044 0532 0130 00" });
    expect(await c.req("POST", `/v1/engine/payees/${payee}/ask-bank`, { key: ro, body: { iban: "DE89 3704 0044 0532 0130 00", ...ask } }), "ask-bank").toMatchObject(refused);
    // Nothing changed: no invoice rejected or released, no question asked, and each confirmation is still unused.
    expect(await state()).toBe(before);
    expect(await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: owner, body: { reason: "a copy under another name", ...reject } }), "the owner's own passkey session, with the same confirmation").toMatchObject({ status: 200 });
  });
});

describe("read only until the passkey", () => {
  it("no route that is not a read runs for an account's session, but the passkey check, signing out and a question", async () => {
    const pilot = await c.tenant("pilot-co", { pilot: true });
    await linkOwner(pilot, "google");
    const s = (await signIn("google", { tenant: "pilot-co" })).json.session as string;
    const writes = ROUTES.filter((r) => r.method !== "GET" && r.need !== "public" && r.need !== "platform");
    expect(writes.length).toBeGreaterThan(80);
    let refused = 0;
    for (const r of writes) {
      const key = `${r.method} ${r.path}`;
      if (OIDC_WRITES.has(key)) continue;
      const res = await c.req(r.method, r.path.replace(/\{[^}]+\}/g, "x1"), { key: s, body: {} });
      expect(res, key).toMatchObject({ status: 403, json: { code: "passkey_required" } });
      refused++;
    }
    expect(refused).toBe(writes.length - [...OIDC_WRITES].filter((k) => writes.some((r) => `${r.method} ${r.path}` === k)).length);
    // Among them, the ones whose route asks for "read" and checks the person itself: the pilot programme did start here before.
    expect((await c.req("GET", "/v1/pilot/program", { key: s })).json).toMatchObject({ started: false });
  });

  it("never approves: not as the owner of a company with no CFO, not as the CFO; and a raised session still signs the exact terms", async () => {
    await linkOwner(a, "google");
    const cfo = await addPerson(c, "company-b", b.session, "cfo");
    const st = await c.req("POST", "/v1/me/identities/github/start", { key: cfo.session });
    await c.req("POST", "/v1/me/identities/github/finish", { key: cfo.session, body: await atProvider("github", st.json as unknown as Started) });
    for (const [p, passkey] of [["google", a.ownerPasskey], ["github", cfo.passkey]] as const) {
      const s = (await signIn(p)).json.session as string;
      expect((await c.req("GET", "/v1/me", { key: s })).json.approves).toBeNull();
      for (const path of ["/v1/engine/proposals/P-0001/approve", "/v1/engine/passkey/start"]) expect((await c.req("POST", path, { key: s, body: {} })).json.code, path).toBe("passkey_required");
      const raised = (await raise(s, passkey)).json.session as string;
      expect((await c.req("GET", "/v1/me", { key: raised })).json.approves).toBeTruthy();
      // The passkey that raised the session approves nothing: with no assertion over the terms, no proposal is approved.
      expect((await c.req("POST", "/v1/engine/proposals/P-0001/approve", { key: raised, body: {} })).status).toBeGreaterThanOrEqual(400);
    }
  });

  it("is raised only by the same person's passkey, once per challenge, and a raised role is the role they have now", async () => {
    const p = await addPerson(c, "company-a", a.session, "accountant");
    await linkOwner(a, "google");
    const s = (await signIn("google")).json.session as string;
    expect((await raise(s, p.passkey)).status, "a colleague's passkey").toBe(403);
    expect((await raise(s, b.ownerPasskey)).status, "another company's owner's passkey").toBe(403);
    const ch = (await c.req("POST", "/v1/auth/step-up/start", { key: s })).json;
    const body = { challenge_id: ch.challenge_id, credential_id: a.ownerPasskey.credential_id, assertion: signInAssertion(a.ownerPasskey, ch.challenge as string) };
    expect((await c.req("POST", "/v1/auth/step-up", { key: s, body })).status).toBe(200);
    expect((await c.req("POST", "/v1/auth/step-up", { key: s, body })).status, "the read-only session is over").toBe(401);
    // A passkey session's own step-up answers no new session.
    expect((await raise(a.session, a.ownerPasskey)).json.session).toBeUndefined();
  });

  it("a role that may not do it is told so, not asked for a passkey; and a key never is", async () => {
    const p = await addPerson(c, "company-a", a.session, "viewer");
    const s = await c.req("POST", "/v1/me/identities/github/start", { key: p.session });
    await c.req("POST", "/v1/me/identities/github/finish", { key: p.session, body: await atProvider("github", s.json as unknown as Started) });
    const session = (await signIn("github")).json.session as string;
    expect((await c.req("GET", "/v1/users", { key: session })).json.code).not.toBe("passkey_required");
    const raised = (await raise(session, p.passkey)).json.session as string;
    const no = await c.req("POST", "/v1/users", { key: raised, body: { display_name: "x", role: "viewer" } });
    expect(no.status).toBe(403);
    expect(["passkey_required", "step_up_required"]).not.toContain(no.json.code);
    expect((await c.req("POST", "/v1/auth/step-up/start", { key: a.key })).status).toBe(403);
  });
});

describe("the database", () => {
  it("looks up a passkey and an account that name no company by an index, not by reading every row", async () => {
    const plan = async (q: string, p: string[]) => (await c.env.sql.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, p)).map((r) => r.detail).join("; ");
    expect(await plan("SELECT tenant_id FROM credentials WHERE credential_id = ?", ["x"])).toContain("credentials_by_credential");
    expect(await plan("SELECT tenant_id FROM identity_links WHERE provider = ? AND issuer = ? AND subject = ?", ["a", "b", "c"])).toContain("identity_links_by_account");
  });

  it("one made before GitHub takes the migration, keeps its links, and then takes GitHub and an invite", async () => {
    const { readFileSync } = await import("node:fs");
    const { sqliteSql } = await import("../cloud/src/node.js");
    const old = readFileSync("cloud/migrations/0001_init.sql", "utf8").replace("'google', 'microsoft', 'apple', 'github'", "'google', 'microsoft', 'apple'").replace("  account TEXT,\n", "").replace("'link', 'sign-in', 'invite'", "'link', 'sign-in'").replace("  enrolment_id TEXT,\n", "");
    const sql = sqliteSql(":memory:");
    await sql.exec(old);
    const add = (p: string) => sql.run(`INSERT INTO identity_links (tenant_id, provider, issuer, subject, user_id, email, linked_at) VALUES ('t_aaaaaaaaaaaa', ?, 'i', ?, 'u1', 'x@example.com', '2026-11-01')`, [p, `s-${p}`]);
    await add("google");
    await expect(add("github")).rejects.toThrow(/CHECK/);
    await sql.exec(readFileSync("cloud/migrations/0041_oauth_portal.sql", "utf8"));
    await add("github");
    expect(await sql.all("SELECT provider, subject, email, account FROM identity_links ORDER BY provider", [])).toEqual([{ provider: "github", subject: "s-github", email: "x@example.com", account: null }, { provider: "google", subject: "s-google", email: "x@example.com", account: null }]);
    await sql.run("INSERT INTO oidc_states (state_sha256, purpose, tenant_id, user_id, enrolment_id, provider, nonce, browser_sha256, expires_at) VALUES ('s', 'invite', 't', 'u', 'n1', 'github', 'n', 'b', 1)", []);
    await expect(add("google")).rejects.toThrow(/UNIQUE/);
  });

  it("GitHub is on only with both of its Worker secrets", () => {
    expect(Object.keys(oidcOf({ OIDC_GITHUB_CLIENT_ID: "x" } as never)?.clients ?? {})).toEqual([]);
    expect(Object.keys(oidcOf({ OIDC_GITHUB_CLIENT_ID: "x", OIDC_GITHUB_CLIENT_SECRET: "s" } as never)!.clients)).toEqual(["github"]);
  });
});
