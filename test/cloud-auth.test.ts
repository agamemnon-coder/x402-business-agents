// Purser Cloud's people: they enrol a passkey with an enrolment an owner starts, sign in with it (real ES256 assertions
// from a software passkey, test only) and get a 15-minute session. The challenge is used once; another origin, an
// unknown passkey, an expired session, a person erased or demoted since: all refused. Only the owner manages the company.
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { softPasskey } from "../src/metal/softPasskey.js";
import { ORIGIN, RP, signIn, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";
import { SIGN_IN_FAILED } from "../cloud/src/auth.js";

const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");

let c: TestCloud;
let t: TestTenant;
beforeEach(async () => { c = testCloud(); t = await c.tenant("acme"); });
afterEach(() => c.close());

/** Why the newest failed passkey sign-in failed, as the security log keeps it (the caller is never told). */
async function lastCause(): Promise<unknown> {
  const r = await c.env.sql.first<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE kind = 'passkey.failure' ORDER BY seq DESC LIMIT 1", []);
  return r ? (JSON.parse(r.detail_json) as { cause?: unknown }).cause : undefined;
}

async function person(role: "owner" | "cfo" | "accountant" | "viewer") {
  const u = await c.req("POST", "/v1/users", { key: t.session, body: { display_name: `A ${role}`, role } });
  const userId = u.json.id as string;
  const pk = softPasskey();
  const credential_id = b64u(crypto.getRandomValues(new Uint8Array(16)));
  const x = Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url");
  const y = Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url");
  // An owner starts the enrolment (an owner's passkey: a signed-in owner, since the first owner has one); the person's
  // new passkey signs its secret.
  const e = await c.req("POST", `/v1/users/${userId}/enrolment`, { key: t.session });
  expect(e.status).toBe(201);
  const token = e.json.token as string;
  const ea = pk.assert("0x00", { challenge: signInChallengeFor(token), origin: ORIGIN, rpId: RP });
  const enrolled = await c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: "acme", enrolment_id: e.json.enrolment_id, token, credential_id, x, y,
    assertion: { authenticatorData: b64u(ea.authenticatorData), clientDataJSON: b64u(ea.clientDataJSON), signature: b64u(ea.signature) } } });
  expect(enrolled.status).toBe(201);
  const login = async (o: { origin?: string; challengeId?: string; challenge?: string } = {}) => {
    const ch = o.challengeId ? { challenge_id: o.challengeId, challenge: o.challenge! } : (await c.req("POST", "/v1/auth/challenge", { body: { tenant: "acme" } })).json as { challenge_id: string; challenge: string };
    const a = pk.assert("0x00", { challenge: signInChallengeFor(ch.challenge), origin: o.origin ?? ORIGIN, rpId: RP });
    const r = await c.req("POST", "/v1/auth/login", { body: { tenant: "acme", challenge_id: ch.challenge_id, credential_id, assertion: { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) } } });
    return { ...r, ch };
  };
  return { userId, login, pk, credential_id };
}

describe("passkey sign-in", () => {
  it("gives a session that reads the company's data, and never anything to manage it unless the person is an owner", async () => {
    const cfo = await person("cfo");
    const r = await cfo.login();
    expect(r.status).toBe(200);
    const session = r.json.session as string;
    expect(session).toMatch(/^pcs\./);
    expect((await c.req("GET", "/v1/me", { key: session })).json).toMatchObject({ kind: "session", role: "cfo", principal: cfo.userId });
    expect((await c.req("GET", "/v1/invoices", { key: session })).status).toBe(200);
    expect((await c.req("GET", "/v1/keys", { key: session })).status).toBe(403);
    expect((await c.req("POST", "/v1/sync", { key: session, body: {} })).status).toBe(403);
    const owner = await person("owner");
    const os = (await owner.login()).json.session as string;
    expect((await c.req("GET", "/v1/keys", { key: os })).status).toBe(200);
  });

  it("uses each challenge once, and refuses another origin and an unknown passkey", async () => {
    const p = await person("viewer");
    const first = await p.login();
    expect(first.status).toBe(200);
    expect((await p.login({ challengeId: first.ch.challenge_id, challenge: first.ch.challenge })).status).toBe(401);
    const evil = await p.login({ origin: "https://evil.example" });
    expect(evil.status).toBe(401);
    // The caller hears the one sign-in failure; why (another origin) is in the security log only.
    expect(evil.json.error).toBe(SIGN_IN_FAILED);
    expect(await lastCause()).toMatch(/origin/);
    const ch = (await c.req("POST", "/v1/auth/challenge", { body: { tenant: "acme" } })).json as { challenge_id: string };
    const unknownKey = await c.req("POST", "/v1/auth/login", { body: { tenant: "acme", challenge_id: ch.challenge_id, credential_id: "nope-nope-nope", assertion: { authenticatorData: "AA", clientDataJSON: "AA", signature: "AA" } } });
    expect(unknownKey.status).toBe(401);
    expect(unknownKey.json.error).toBe(SIGN_IN_FAILED);
    expect(await lastCause()).toBe("unknown passkey");
  });

  it("ends an accountant's session after 30 minutes idle (cloud/src/auth.ts SESSION_IDLE_MS), and at once for a person erased or given another role", async () => {
    const p = await person("accountant");
    const s = (await p.login()).json.session as string;
    c.clock.now = new Date(c.clock.now.getTime() + 31 * 60_000);
    expect((await c.req("GET", "/v1/invoices", { key: s })).status).toBe(401);
    const s2 = (await p.login()).json.session as string;
    await c.env.sql.run("UPDATE users SET role = 'viewer' WHERE id = ?", [p.userId]);
    expect((await c.req("GET", "/v1/invoices", { key: s2 })).status).toBe(401);
    t.session = await signIn(c, "acme", t.ownerPasskey);
    const q = await person("viewer");
    const s3 = (await q.login()).json.session as string;
    expect((await c.req("POST", `/v1/users/${q.userId}/erase`, { key: t.session })).status).toBe(200);
    expect((await c.req("GET", "/v1/invoices", { key: s3 })).status).toBe(401);
    // The erased person's passkey is gone: no new sign-in.
    expect((await q.login()).status).toBe(401);
  });

  it("refuses a forged session token", async () => {
    const p = await person("viewer");
    const s = (await p.login()).json.session as string;
    const [, body] = s.split(".");
    const forged = JSON.parse(Buffer.from(body!, "base64url").toString()) as Record<string, unknown>;
    forged.r = "owner";
    const fake = `pcs.${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${s.split(".")[2]!}`;
    expect((await c.req("GET", "/v1/keys", { key: fake })).status).toBe(401);
  });

  it("will not start an enrolment for a person the company did not add, and a push never brings a passkey", async () => {
    expect((await c.req("POST", "/v1/users/u_nobody/enrolment", { key: t.session })).status).toBe(403);
    // A key, which only proposes an enrolment (A4f), is refused at once for a person the company does not have.
    expect((await c.req("POST", "/v1/users/u_nobody/enrolment", { key: t.key })).status).toBe(404);
    const p = await person("viewer");
    const cred = (await c.env.sql.first<{ credential_id: string }>("SELECT credential_id FROM credentials WHERE user_id = ?", [p.userId]))!;
    const swap = await c.req("POST", "/v1/sync", { key: t.key, body: { credentials: [{ credential_id: cred.credential_id, user_id: p.userId, x: "x".repeat(43), y: "y".repeat(43), counter: 0 }] } });
    expect(swap.status).toBe(400);
    expect((await c.env.sql.first<{ x: string }>("SELECT x FROM credentials WHERE credential_id = ?", [cred.credential_id]))!.x).not.toBe("x".repeat(43));
  });
});

// Production walkthrough, 3 Dec: POST /v1/auth/challenge said 200 for a company and 404 for a name that is none, so
// anyone could list which companies use Purser Cloud. Now both answers look the same, and the sign-in fails alike.
describe("a company that does not exist, to the caller", () => {
  const assertionOf = (a: { authenticatorData: Uint8Array; clientDataJSON: Uint8Array; signature: Uint8Array }) => ({ authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) });

  it("gets a challenge of the same status and shape as a real company's, one that is stored nowhere", async () => {
    const known = await c.req("POST", "/v1/auth/challenge", { body: { tenant: "acme" } });
    const unknown = await c.req("POST", "/v1/auth/challenge", { body: { tenant: "nobody-here" } });
    expect(unknown.status).toBe(known.status);
    expect(unknown.status).toBe(200);
    expect(Object.keys(unknown.json).sort()).toEqual(Object.keys(known.json).sort());
    const k = known.json as { challenge_id: string; challenge: string }, u = unknown.json as { challenge_id: string; challenge: string };
    expect(u.challenge_id).toMatch(/^c/);
    expect(u.challenge_id.length).toBe(k.challenge_id.length);
    expect(u.challenge.length).toBe(k.challenge.length);
    expect(unknown.res.headers.get("content-type")).toBe(known.res.headers.get("content-type"));
    // Nothing of it is kept: no sign-in can take it.
    expect(await c.env.sql.first("SELECT id FROM challenges WHERE id = ?", [u.challenge_id])).toBeNull();
  });

  it("can never sign in, even with a real passkey's valid signature over the challenge it got", async () => {
    const p = await person("cfo");
    expect((await p.login()).status).toBe(200);
    // The person's own passkey signs the unknown company's challenge, sent as is to the unknown company: refused.
    const ch = (await c.req("POST", "/v1/auth/challenge", { body: { tenant: "nobody-here" } })).json as { challenge_id: string; challenge: string };
    const cred = { credential_id: p.credential_id };
    const a = p.pk.assert("0x00", { challenge: signInChallengeFor(ch.challenge), origin: ORIGIN, rpId: RP });
    const r = await c.req("POST", "/v1/auth/login", { body: { tenant: "nobody-here", challenge_id: ch.challenge_id, credential_id: cred.credential_id, assertion: assertionOf(a) } });
    expect(r.status).toBe(401);
    expect(r.json.session).toBeUndefined();
    expect(r.json.error).toBe(SIGN_IN_FAILED);
    expect(await lastCause()).toBe("no such company");
    // The real company's own challenge sent under the unknown name: refused too, and the challenge is left alone.
    const real = (await c.req("POST", "/v1/auth/challenge", { body: { tenant: "acme" } })).json as { challenge_id: string; challenge: string };
    const r2 = await c.req("POST", "/v1/auth/login", { body: { tenant: "nobody-here", challenge_id: real.challenge_id, credential_id: cred.credential_id, assertion: assertionOf(a) } });
    expect(r2.status).toBe(401);
    expect(r2.json.session).toBeUndefined();
    // Since 21 Dec a sign-in challenge is stateless: no row was written for it, and the refused attempt wrote none either.
    expect(await c.env.sql.first("SELECT used_at FROM challenges WHERE id = ?", [real.challenge_id])).toBeFalsy();
  });

  it("fails the sign-in with the same status and words as a real company's failed sign-in", async () => {
    const bogus = { credential_id: "nope-nope-nope", assertion: { authenticatorData: "AA", clientDataJSON: "AA", signature: "AA" } };
    const kch = (await c.req("POST", "/v1/auth/challenge", { body: { tenant: "acme" } })).json as { challenge_id: string };
    const uch = (await c.req("POST", "/v1/auth/challenge", { body: { tenant: "nobody-here" } })).json as { challenge_id: string };
    const known = await c.req("POST", "/v1/auth/login", { body: { tenant: "acme", challenge_id: kch.challenge_id, ...bogus } });
    const unknown = await c.req("POST", "/v1/auth/login", { body: { tenant: "nobody-here", challenge_id: uch.challenge_id, ...bogus } });
    expect(unknown.status).toBe(known.status);
    const same = (j: Record<string, unknown>) => ({ ...j, request_id: typeof j.request_id === "string" ? "(one per request)" : j.request_id });
    expect(same(unknown.json)).toEqual(same(known.json));
    expect(unknown.json.error).toBe(SIGN_IN_FAILED);
  });

  it("answers a passkey enrolment for it as it answers an unknown enrolment of a real company, and creates nothing", async () => {
    const p = await person("viewer");
    const pk = softPasskey();
    const x = Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url"), y = Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url");
    const token = "t".repeat(43);
    const a = pk.assert("0x00", { challenge: signInChallengeFor(token), origin: ORIGIN, rpId: RP });
    const enrol = (tenant: string) => c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant, enrolment_id: "nNoSuchEnrolment", token, credential_id: b64u(crypto.getRandomValues(new Uint8Array(16))), x, y, assertion: assertionOf(a) } });
    const known = await enrol("acme"), unknown = await enrol("nobody-here");
    expect(unknown.status).toBe(401);
    expect(unknown.status).toBe(known.status);
    const same = (j: Record<string, unknown>) => ({ ...j, request_id: typeof j.request_id === "string" ? "(one per request)" : j.request_id });
    expect(same(unknown.json)).toEqual(same(known.json));
    // The owner's passkey and the viewer's: no third.
    expect(p.userId).toBeTruthy();
    expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM credentials", []))!.n).toBe(2);
  });

  it("is a closed company too: the same answers, and no sign-in", async () => {
    const p = await person("viewer");
    await c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE slug = 'acme'", [c.clock.now.toISOString()]);
    const ch = await c.req("POST", "/v1/auth/challenge", { body: { tenant: "acme" } });
    expect(ch.status).toBe(200);
    expect(await c.env.sql.first("SELECT id FROM challenges WHERE id = ?", [(ch.json as { challenge_id: string }).challenge_id])).toBeNull();
    const r = await p.login();
    expect(r.status).toBe(401);
    expect(r.json.error).toBe(SIGN_IN_FAILED);
  });
});
