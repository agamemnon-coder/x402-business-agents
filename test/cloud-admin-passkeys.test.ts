// Platform admins by name, each with a passkey (cloud/src/adminPasskeys.ts; X-PLAN-002, ASVS V2.5.4, V4.3.1, V2.2.4).
// A named admin key alone is a bearer secret; with the admin's passkey registered, every platform action of that admin
// needs a fresh step-up made with that passkey and that very key. Where the deployment requires it (the production
// Worker) the legacy token is refused outright and an admin with no passkey may only register one. Each refusal here:
// the key alone after registration, another admin's step-up, an expired one, a second passkey for the same admin, a
// passkey that is not the admin's, a reused challenge, the legacy token, and a recovery's second admin riding on the
// first's step-up.
import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { sendAlarmPushes } from "../cloud/src/alarmPush.js";
import { recordSecurityEvent } from "../cloud/src/securityLog.js";
import { ADMIN_STEP_UP_HEADER, ADMIN_STEP_UP_TTL_MS } from "../cloud/src/adminPasskeys.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";
import { ADMIN_TOKEN, signInAssertion, testCloud, type TestCloud } from "./support/cloud.js";

type Pk = { pk: ReturnType<typeof softPasskey>; credential_id: string };
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const newPasskey = (): Pk => ({ pk: softPasskey(), credential_id: b64u(crypto.getRandomValues(new Uint8Array(16))) });
const xy = (p: Pk) => ({ x: Buffer.from(p.pk.key.qx.slice(2), "hex").toString("base64url"), y: Buffer.from(p.pk.key.qy.slice(2), "hex").toString("base64url") });

let c: TestCloud;
const clouds: TestCloud[] = [];
afterAll(() => { for (const x of clouds) x.close(); });
beforeEach(() => { c = testCloud(); clouds.push(c); });

async function admin(id: string, scopes: ("tenants" | "recovery" | "read" | "try")[] = ["tenants", "read", "recovery"]): Promise<string> {
  const k = await newAdminKey({ id, scopes, days: 30, now: c.clock.now });
  c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(",");
  return k.key;
}
async function register(key: string, p: Pk) {
  const ch = await c.req("POST", "/v1/admin/passkey/challenge", { key, body: { purpose: "register" } });
  if (ch.status !== 200) return ch;
  return c.req("POST", "/v1/admin/passkey", { key, body: { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, ...xy(p), assertion: signInAssertion(p, ch.json.challenge as string) } });
}
async function stepUp(key: string, p: Pk): Promise<{ status: number; token: string | null; json: Record<string, unknown> }> {
  const ch = await c.req("POST", "/v1/admin/passkey/challenge", { key, body: { purpose: "step-up" } });
  if (ch.status !== 200) return { status: ch.status, token: null, json: ch.json };
  const r = await c.req("POST", "/v1/admin/step-up", { key, body: { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, assertion: signInAssertion(p, ch.json.challenge as string) } });
  return { status: r.status, token: (r.json.step_up as string | undefined) ?? null, json: r.json };
}
const companies = (key: string, up?: string | null) => c.req("GET", "/v1/admin/companies", { key, ...(up ? { headers: { [ADMIN_STEP_UP_HEADER]: up } } : {}) });

describe("a named admin with a passkey", () => {
  it("registers it once; from then on the key alone is refused, and the admin's own fresh step-up lets it act", async () => {
    const key = await admin("max-2026q4");
    const p = newPasskey();
    // Before a passkey (and where the deployment does not require one): the key still acts on its own.
    expect((await companies(key)).status).toBe(200);
    const reg = await register(key, p);
    expect(reg.status, JSON.stringify(reg.json)).toBe(201);
    expect(reg.json.admin).toBe("max-2026q4");
    // The key alone: refused, with the code that says what is missing.
    const alone = await companies(key);
    expect(alone.status).toBe(403);
    expect(alone.json.code).toBe("admin_step_up_required");
    const up = await stepUp(key, p);
    expect(up.status, JSON.stringify(up.json)).toBe(200);
    expect(up.json.header).toBe(ADMIN_STEP_UP_HEADER);
    expect((await companies(key, up.token)).status).toBe(200);
  });

  it("refuses a second passkey for the same admin: a stolen key cannot swap in its thief's passkey", async () => {
    const key = await admin("max-2026q4");
    expect((await register(key, newPasskey())).status).toBe(201);
    const again = await register(key, newPasskey());
    expect(again.status).toBe(409);
    expect(again.json.code).toBe("admin_passkey_exists");
  });

  it("refuses a registration whose assertion is not by the passkey it names", async () => {
    const key = await admin("max-2026q4");
    const p = newPasskey(), thief = newPasskey();
    const ch = await c.req("POST", "/v1/admin/passkey/challenge", { key, body: { purpose: "register" } });
    const r = await c.req("POST", "/v1/admin/passkey", { key, body: { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, ...xy(p), assertion: signInAssertion(thief, ch.json.challenge as string) } });
    expect(r.status).toBe(401);
    expect((await companies(key)).status).toBe(200); // nothing was registered
  });

  it("refuses a step-up with a passkey that is not this admin's, a reused challenge, and an expired step-up", async () => {
    const key = await admin("max-2026q4");
    const p = newPasskey();
    await register(key, p);
    // Another passkey under the admin's credential id: its signature does not verify with the registered key.
    const fake = await stepUp(key, { pk: softPasskey(), credential_id: p.credential_id });
    expect(fake.status).toBe(401);
    // A challenge is taken once.
    const ch = await c.req("POST", "/v1/admin/passkey/challenge", { key, body: { purpose: "step-up" } });
    const body = { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, assertion: signInAssertion(p, ch.json.challenge as string) };
    expect((await c.req("POST", "/v1/admin/step-up", { key, body })).status).toBe(200);
    expect((await c.req("POST", "/v1/admin/step-up", { key, body })).status).toBe(401);
    // A step-up lives five minutes.
    const up = await stepUp(key, p);
    c.clock.now = new Date(c.clock.now.getTime() + ADMIN_STEP_UP_TTL_MS + 1000);
    const late = await companies(key, up.token);
    expect(late.status).toBe(403);
    expect(late.json.code).toBe("admin_step_up_required");
  });

  it("refuses one admin's step-up beside another admin's key", async () => {
    const a = await admin("ops-first"), b = await admin("ops-second");
    const pa = newPasskey(), pb = newPasskey();
    await register(a, pa);
    await register(b, pb);
    const upA = await stepUp(a, pa);
    expect((await companies(a, upA.token)).status).toBe(200);
    const riding = await companies(b, upA.token);
    expect(riding.status).toBe(403);
    expect(riding.json.code).toBe("admin_step_up_required");
  });

  it("the legacy token has no name and registers no passkey", async () => {
    const r = await c.req("POST", "/v1/admin/passkey/challenge", { key: ADMIN_TOKEN, body: { purpose: "register" } });
    expect(r.status).toBe(403);
    expect(r.json.code).toBe("admin_named_key");
  });
});

describe("the shared token once a named admin has a passkey", () => {
  const events = () => c.env.sql.all<{ kind: string; detail_json: string }>("SELECT kind, detail_json FROM security_log WHERE kind = 'admin.auth_failure'");
  it("works only until then; after it 401 and a security event, also for a new company and also once that admin is gone", async () => {
    const key = await admin("max-2026q4");
    expect((await companies(ADMIN_TOKEN)).status).toBe(200);
    // A challenge asked for is no passkey yet: nobody is locked out by a registration that failed.
    await c.req("POST", "/v1/admin/passkey/challenge", { key, body: { purpose: "register" } });
    expect((await companies(ADMIN_TOKEN)).status).toBe(200);
    expect((await register(key, newPasskey())).status).toBe(201);
    const refused = await companies(ADMIN_TOKEN);
    expect(refused.status).toBe(401);
    expect(String(refused.json.error)).toContain("no longer works");
    expect((await c.req("POST", "/v1/admin/tenants", { key: ADMIN_TOKEN, body: { slug: "acme", name: "Acme", owner: { display_name: "Owner" } } })).status).toBe(401);
    const seen = await events();
    expect(seen).toHaveLength(2);
    expect(seen.every((e) => (JSON.parse(e.detail_json) as { admin_key_id?: string }).admin_key_id === "legacy")).toBe(true);
    // The named admin taken out again: the shared token stays refused.
    c.env.adminKeys = "";
    expect((await companies(ADMIN_TOKEN)).status).toBe(401);
  });
});

describe("where the deployment requires admin passkeys (the production Worker)", () => {
  it("refuses the legacy token outright", async () => {
    c.env.adminPasskeys = "required";
    const r = await c.req("POST", "/v1/admin/tenants", { key: ADMIN_TOKEN, body: { slug: "acme", name: "Acme", owner: { display_name: "Owner" } } });
    expect(r.status).toBe(403);
    expect(r.json.code).toBe("admin_named_key");
    expect((await c.req("GET", "/v1/admin/companies", { key: ADMIN_TOKEN })).status).toBe(403);
  });

  it("an admin with no passkey may only register one; with it and a step-up, it makes a company", async () => {
    c.env.adminPasskeys = "required";
    const key = await admin("max-2026q4");
    const p = newPasskey();
    const before = await c.req("POST", "/v1/admin/tenants", { key, body: { slug: "acme", name: "Acme", owner: { display_name: "Owner" } } });
    expect(before.status).toBe(403);
    expect(before.json.code).toBe("admin_passkey_required");
    expect((await register(key, p)).status).toBe(201);
    expect((await c.req("POST", "/v1/admin/tenants", { key, body: { slug: "acme", name: "Acme", owner: { display_name: "Owner" } } })).status).toBe(403);
    const up = await stepUp(key, p);
    const made = await c.req("POST", "/v1/admin/tenants", { key, headers: { [ADMIN_STEP_UP_HEADER]: up.token! }, body: { slug: "acme", name: "Acme", owner: { display_name: "Owner" } } });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
  });

  it("an owner recovery takes each of the two admins' own passkey: the second cannot act on the first's step-up", async () => {
    const owner = await c.tenant("northwind");
    c.env.adminPasskeys = "required";
    const first = await admin("ops-first"), second = await admin("ops-second", ["recovery"]);
    const p1 = newPasskey(), p2 = newPasskey();
    await register(first, p1);
    await register(second, p2);
    const up1 = await stepUp(first, p1);
    const asked = await c.req("POST", `/v1/admin/tenants/${owner.id}/recovery`, { key: first, headers: { [ADMIN_STEP_UP_HEADER]: up1.token! }, body: { owner_id: owner.owner, check: "video_call" } });
    expect(asked.status, JSON.stringify(asked.json)).toBe(202);
    const path = `/v1/admin/tenants/${owner.id}/recovery/${asked.json.request_id as string}/approve`;
    const riding = await c.req("POST", path, { key: second, headers: { [ADMIN_STEP_UP_HEADER]: up1.token! } });
    expect(riding.status).toBe(403);
    expect(riding.json.code).toBe("admin_step_up_required");
    const up2 = await stepUp(second, p2);
    expect((await c.req("POST", path, { key: second, headers: { [ADMIN_STEP_UP_HEADER]: up2.token! } })).status).toBe(201);
  });

  it("every deployed Worker requires them, whatever its deployment (test/cloud-worker-entry.test.ts asks both)", () => {
    expect(readFileSync("cloud/wrangler.jsonc", "utf8")).toMatch(/"DEPLOYMENT": "production"/);
    expect(readFileSync("cloud/src/worker.ts", "utf8")).toMatch(/^ {4}adminPasskeys: "required" as const, /m);
  });
});

// 18 Dec 2026 (the owner: "I am getting tired of this admin key stuff"): after the key registered the passkey once, the
// admin signs in with the passkey alone. The session is as good as the key it is bound to and no better; the refusals.
describe("signing in with the admin's passkey alone", () => {
  const signIn = async (p: Pk, o: { challenge?: string; challengeId?: string } = {}) => {
    const ch = await c.req("POST", "/v1/admin/signin/challenge", {});
    expect(ch.status).toBe(200);
    return c.req("POST", "/v1/admin/signin", { body: { challenge_id: o.challengeId ?? ch.json.challenge_id, credential_id: p.credential_id, assertion: signInAssertion(p, o.challenge ?? (ch.json.challenge as string)) } });
  };
  const asSession = (session: string, up?: string) => c.req("GET", "/v1/admin/companies", { key: session, ...(up ? { headers: { [ADMIN_STEP_UP_HEADER]: up } } : {}) });

  it("gives a session and a first step-up; the session alone needs a fresh step-up for an action", async () => {
    const key = await admin("max-2026q4c");
    const p = newPasskey();
    expect((await register(key, p)).status).toBe(201);
    const r = await signIn(p);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.admin).toBe("max-2026q4c");
    const session = r.json.session as string;
    expect(session).toMatch(/^pas\./);
    expect((await asSession(session, r.json.step_up as string)).status).toBe(200);
    const alone = await asSession(session);
    expect([alone.status, alone.json.code]).toEqual([403, "admin_step_up_required"]);
    // A step-up made with the session (the console asks Face ID again after five minutes).
    const up = await stepUp(session, p);
    expect(up.status, JSON.stringify(up.json)).toBe(200);
    expect((await asSession(session, up.token ?? undefined)).status).toBe(200);
  });

  it("is how an admin says that an alarm was seen (P20-031): a refused sign-in leaves it, theirs quiets it, and so does a later step-up", async () => {
    const key = await admin("max-2026q4c"), p = newPasskey(), T = c.clock.now;
    await register(key, p);
    const alarm = async (minutes: number) => {
      const now = new Date(T.getTime() + minutes * 60_000);
      await recordSecurityEvent(c.env.sql, { kind: "integrity.alarm", tenant: null, actor: "purser", detail: { what: `x${minutes}` } }, now);
      await sendAlarmPushes({ sql: c.env.sql, operatorNtfy: { url: "https://ntfy.sh/x" }, outbound: async () => new Response("{}") }, now);
    };
    const seen = async () => (await c.env.sql.all<{ rule: string; seen_by: string | null }>("SELECT rule, seen_by FROM alarm_watch WHERE rule = 'integrity' ORDER BY since")).map((x) => x.seen_by);
    await alarm(-120);
    expect((await signIn(newPasskey())).status).not.toBe(200);
    expect(await seen()).toEqual([null]);
    const r = await signIn(p);
    expect(await seen()).toEqual(["max-2026q4c"]);
    await alarm(-30);
    expect(await seen()).toEqual(["max-2026q4c", null]);
    expect((await stepUp(r.json.session as string, p)).status).toBe(200);
    expect(await seen()).toEqual(["max-2026q4c", "max-2026q4c"]);
  });

  it("refused: a passkey that is no admin's, a reused challenge, an assertion over another challenge", async () => {
    const key = await admin("max-2026q4c");
    const p = newPasskey();
    await register(key, p);
    expect((await signIn(newPasskey())).json.code).toBe("admin_passkey_unknown");
    const ch = await c.req("POST", "/v1/admin/signin/challenge", {});
    const once = await c.req("POST", "/v1/admin/signin", { body: { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, assertion: signInAssertion(p, ch.json.challenge as string) } });
    expect(once.status).toBe(200);
    const again = await c.req("POST", "/v1/admin/signin", { body: { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, assertion: signInAssertion(p, ch.json.challenge as string) } });
    expect([again.status, again.json.code]).toEqual([401, "admin_challenge"]);
    const other = await c.req("POST", "/v1/admin/signin/challenge", {});
    expect((await signIn(p, { challenge: other.json.challenge as string })).json.code).toBe("admin_passkey_failed");
  });

  it("refused once the key it is bound to is removed or replaced, when it expires, and when it is altered", async () => {
    const key = await admin("max-2026q4c");
    const p = newPasskey();
    await register(key, p);
    const r = await signIn(p);
    const session = r.json.session as string, up = r.json.step_up as string;
    expect((await asSession(session, up)).status).toBe(200);
    // Altered: one character of its body.
    const [t, body, sig] = session.split(".");
    const altered = `${t}.${body!.slice(0, -2)}${body!.slice(-2) === "AA" ? "AB" : "AA"}.${sig}`;
    expect((await asSession(altered, up)).status).toBe(401);
    // Replaced: the same admin id with a new key; the old session ends, and no new sign-in is given without a live key.
    const saved = c.env.adminKeys;
    c.env.adminKeys = (await newAdminKey({ id: "max-2026q4c", scopes: ["tenants", "read", "recovery"], days: 30, now: c.clock.now })).entry;
    expect((await asSession(session, up)).status).toBe(401);
    // Removed: no entry at all.
    c.env.adminKeys = "";
    expect((await asSession(session, up)).status).toBe(401);
    expect((await signIn(p)).json.code).toBe("admin_key_gone");
    // Expired: eight hours later, with the key back.
    c.env.adminKeys = saved;
    const fresh = await signIn(p);
    c.clock.now = new Date(c.clock.now.getTime() + 8 * 60 * 60 * 1000 + 1000);
    expect((await asSession(fresh.json.session as string)).status).toBe(401);
  });

  it("is stateless (21 Dec): 600 sign-in challenges in a row are all answered and none is stored, so nobody can fill them and lock the admin out", async () => {
    expect((await c.req("POST", "/v1/admin/signin/challenge", {})).status).toBe(200);
    const before = (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM platform_admin_challenges"))?.n ?? 0;
    for (let i = 0; i < 600; i++) expect((await c.req("POST", "/v1/admin/signin/challenge", {})).status).toBe(200);
    expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM platform_admin_challenges"))?.n ?? 0).toBe(before);
  });

  it("pings the operator's topic on each sign-in, with the admin's id and never a token", async () => {
    const sent: { url: string; body: string; title: string | null }[] = [];
    c.env.operatorNtfy = { url: "https://ntfy.sh/purser-test-topic" };
    c.env.outbound = async (url, init) => { sent.push({ url, body: String(init.body), title: new Headers(init.headers).get("title") }); return new Response("ok"); };
    const key = await admin("max-2026q4c");
    const p = newPasskey();
    await register(key, p);
    const r = await signIn(p);
    expect(r.status).toBe(200);
    // The new passkey is a security alarm of its own (cloud/src/alarmPush.ts); it names no admin.
    expect(sent.map((s) => s.title)).toEqual(["Purser: security alarm", "Purser: admin sign-in"]);
    expect(sent[0]!.body).not.toContain("max-2026q4c");
    expect(sent[1]!.body).toMatch(/Admin max-2026q4c signed in .* Not you\?/);
    expect(sent.map((s) => s.body).join()).not.toContain(r.json.session as string);
    expect(sent.map((s) => s.body).join()).not.toMatch(/pak_|pas\./);
    // The alarm was the registration's, once: signing in again gives one push and no alarm.
    c.clock.now = new Date(c.clock.now.getTime() + 2 * 3_600_000);
    sent.length = 0;
    expect((await signIn(p)).status).toBe(200);
    expect(sent.map((s) => s.title)).toEqual(["Purser: admin sign-in"]);
  });

  // Red team, 18 Dec 2026.
  it("attack: ten sign-ins racing on one challenge get one session; a passkey signed for another site (phishing) is refused", async () => {
    const key = await admin("max-2026q4c");
    const p = newPasskey();
    await register(key, p);
    const ch = await c.req("POST", "/v1/admin/signin/challenge", {});
    const body = { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, assertion: signInAssertion(p, ch.json.challenge as string) };
    const all = await Promise.all(Array.from({ length: 10 }, () => c.req("POST", "/v1/admin/signin", { body })));
    expect(all.filter((r) => r.status === 200)).toHaveLength(1);
    // Phishing: the same passkey's assertion, made on another origin and rpId.
    const ch2 = await c.req("POST", "/v1/admin/signin/challenge", {});
    const a = p.pk.assert("0x00", { challenge: signInChallengeFor(ch2.json.challenge as string), origin: "https://purser-login.evil.example", rpId: "evil.example" });
    const b64 = (x: Uint8Array) => Buffer.from(x).toString("base64url");
    const phished = await c.req("POST", "/v1/admin/signin", { body: { challenge_id: ch2.json.challenge_id, credential_id: p.credential_id, assertion: { authenticatorData: b64(a.authenticatorData), clientDataJSON: b64(a.clientDataJSON), signature: b64(a.signature) } } });
    expect([phished.status, phished.json.code]).toEqual([401, "admin_passkey_failed"]);
  });
});
