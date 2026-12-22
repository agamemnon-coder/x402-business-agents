// /inbox opened by the owner's Cloudflare Access login (worker/src/inboxSession.ts): the Access token is checked
// (RS256 signature from the team's keys, issuer, audience, expiry), then a short HttpOnly session cookie lets the
// page read the owner paths. Every refusal is tested, not only the success.
import { describe, expect, it } from "vitest";
import {
  INBOX_SESSION_COOKIE,
  INBOX_SESSION_MS,
  accessConfig,
  inboxSessionRequest,
  mintSession,
  sessionValid,
  verifyAccessJwt,
  withInboxSession,
} from "../worker/src/inboxSession.js";

const TEAM = "example-team.cloudflareaccess.com";
const AUD = "a".repeat(64);
const cfg = { teamDomain: TEAM, aud: AUD };
const NOW = Date.parse("2026-12-15T14:00:00Z");
const SECRET = "relay-token-for-tests-0123456789abcdef";
const INBOX_KEY = "inbox-key-for-tests-0123456789abcdef";

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const enc = new TextEncoder();

async function keyPair() {
  const kp = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", kp.publicKey)) as JsonWebKey & { kid?: string };
  jwk.kid = "k1";
  return { kp, jwk };
}

async function token(priv: CryptoKey, over: Record<string, unknown> = {}, header: Record<string, unknown> = { alg: "RS256", kid: "k1", typ: "JWT" }) {
  const payload = { aud: [AUD], iss: `https://${TEAM}`, exp: Math.floor(NOW / 1000) + 3600, iat: Math.floor(NOW / 1000), email: "owner@example.com", type: "app", ...over };
  const h = b64u(enc.encode(JSON.stringify(header)));
  const p = b64u(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", priv, enc.encode(`${h}.${p}`)));
  return `${h}.${p}.${b64u(sig)}`;
}

describe("the Access token", () => {
  it("is accepted when signed by the team's key, for this app, not expired", async () => {
    const { kp, jwk } = await keyPair();
    expect(await verifyAccessJwt(await token(kp.privateKey), cfg, async () => [jwk], NOW)).toEqual({ email: "owner@example.com", signedInAt: NOW });
  });

  it("is refused when signed by another key", async () => {
    const { jwk } = await keyPair();
    const other = await keyPair();
    expect(await verifyAccessJwt(await token(other.kp.privateKey), cfg, async () => [jwk], NOW)).toBeNull();
  });

  it("is refused when one character of the payload changed after signing", async () => {
    const { kp, jwk } = await keyPair();
    const [h, , s] = (await token(kp.privateKey)).split(".");
    const forged = b64u(enc.encode(JSON.stringify({ aud: [AUD], iss: `https://${TEAM}`, exp: Math.floor(NOW / 1000) + 3600, email: "attacker@example.com" })));
    expect(await verifyAccessJwt(`${h}.${forged}.${s}`, cfg, async () => [jwk], NOW)).toBeNull();
  });

  it("is refused for another app (audience), another team (issuer), when expired or not yet valid", async () => {
    const { kp, jwk } = await keyPair();
    const keys = async () => [jwk];
    expect(await verifyAccessJwt(await token(kp.privateKey, { aud: ["b".repeat(64)] }), cfg, keys, NOW)).toBeNull();
    expect(await verifyAccessJwt(await token(kp.privateKey, { iss: "https://other.cloudflareaccess.com" }), cfg, keys, NOW)).toBeNull();
    expect(await verifyAccessJwt(await token(kp.privateKey, { exp: Math.floor(NOW / 1000) - 1 }), cfg, keys, NOW)).toBeNull();
    expect(await verifyAccessJwt(await token(kp.privateKey, { nbf: Math.floor(NOW / 1000) + 600 }), cfg, keys, NOW)).toBeNull();
  });

  it("is refused with alg none, HS256, an unknown kid, no keys, or garbage", async () => {
    const { kp, jwk } = await keyPair();
    const keys = async () => [jwk];
    const good = await token(kp.privateKey);
    const [, p] = good.split(".");
    expect(await verifyAccessJwt(`${b64u(enc.encode(JSON.stringify({ alg: "none", kid: "k1" })))}.${p}.`, cfg, keys, NOW)).toBeNull();
    expect(await verifyAccessJwt(await token(kp.privateKey, {}, { alg: "HS256", kid: "k1" }), cfg, keys, NOW)).toBeNull();
    expect(await verifyAccessJwt(await token(kp.privateKey, {}, { alg: "RS256", kid: "k2" }), cfg, keys, NOW)).toBeNull();
    expect(await verifyAccessJwt(good, cfg, async () => [], NOW)).toBeNull();
    expect(await verifyAccessJwt(good, cfg, async () => { throw new Error("down"); }, NOW)).toBeNull();
    expect(await verifyAccessJwt("a.b", cfg, keys, NOW)).toBeNull();
    expect(await verifyAccessJwt("", cfg, keys, NOW)).toBeNull();
  });
});

describe("the config", () => {
  it("needs a cloudflareaccess.com team domain and a 64-hex audience, else the feature is off", () => {
    expect(accessConfig({ ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD })).toEqual(cfg);
    expect(accessConfig({ ACCESS_TEAM_DOMAIN: ` ${TEAM} `, ACCESS_AUD: ` ${AUD} ` })).toEqual(cfg);
    expect(accessConfig({})).toBeNull();
    expect(accessConfig({ ACCESS_TEAM_DOMAIN: "evil.example.com", ACCESS_AUD: AUD })).toBeNull();
    expect(accessConfig({ ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: "short" })).toBeNull();
  });
});

describe("the session cookie", () => {
  it("is HttpOnly, Secure, SameSite=Strict, host-only, and valid for its hours only", async () => {
    const set = await mintSession(SECRET, NOW);
    expect(set).toMatch(new RegExp(`^${INBOX_SESSION_COOKIE}=v2\\.\\d{13}\\.0\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{43}; `));
    for (const part of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) expect(set).toContain(part);
    expect(set).not.toMatch(/Domain=/i);
    const cookie = set.split(";")[0]!;
    expect(await sessionValid(`other=1; ${cookie}`, SECRET, NOW + 1000)).toBe(true);
    expect(await sessionValid(cookie, SECRET, NOW + INBOX_SESSION_MS + 1)).toBe(false);
  });

  it("is refused when made with another secret, edited, or missing", async () => {
    const cookie = (await mintSession(SECRET, NOW)).split(";")[0]!;
    expect(await sessionValid(cookie, "another-secret-0123456789abcdef0123", NOW)).toBe(false);
    const [name, value] = cookie.split("=");
    const [v, exp, at, mark, sig] = value!.split(".");
    expect(await sessionValid(`${name}=${[v, Number(exp) + 3600_000, at, mark, sig].join(".")}`, SECRET, NOW)).toBe(false);
    // Neither when it signed in nor for whom can be edited, and a cookie of before 22 December opens nothing.
    expect(await sessionValid(`${name}=${[v, exp, NOW, mark, sig].join(".")}`, SECRET, NOW)).toBe(false);
    expect(await sessionValid(`${name}=${[v, exp, at, "A".repeat(22), sig].join(".")}`, SECRET, NOW)).toBe(false);
    expect(await sessionValid(`${name}=v1.${exp}.${sig}`, SECRET, NOW)).toBe(false);
    expect(await sessionValid(null, SECRET, NOW)).toBe(false);
    expect(await sessionValid(`${name}=garbage`, SECRET, NOW)).toBe(false);
  });

  it("is refused when it claims an expiry beyond its own lifetime", async () => {
    const far = (await mintSession(SECRET, NOW + 30 * 86400_000)).split(";")[0]!;
    expect(await sessionValid(far, SECRET, NOW)).toBe(false);
  });
});

/** The owner of these tests, on the list. */
const ME = { email: "owner@example.test", signedInAt: 0 };
describe("the owner paths with a session", () => {
  const env = { RELAY_TOKEN: SECRET, PILOT_INBOX_KEY: INBOX_KEY, PILOT_OWNER_EMAILS: ME.email };

  it("carry the inbox key inside the Worker only, on the three owner paths", async () => {
    const cookie = (await mintSession(INBOX_KEY, NOW, ME)).split(";")[0]!;
    for (const [path, method] of [["/api/pilot-requests", "GET"], ["/api/pilot-requests", "POST"], ["/api/pilot-requests/test", "POST"], ["/api/pilot-requests/invoice?ref=PR-1", "GET"]] as const) {
      const out = await inboxSessionRequest(new Request(`https://purseragent.com${path}`, { method, headers: { cookie, "sec-fetch-site": "same-origin" } }), env, NOW);
      expect(out.headers.get("authorization")).toBe(`Bearer ${INBOX_KEY}`);
    }
  });

  it("add nothing without a valid session, on a public path, cross-site, or without an inbox key", async () => {
    const cookie = (await mintSession(INBOX_KEY, NOW, ME)).split(";")[0]!;
    const at = (path: string, headers: Record<string, string>, e: Record<string, string | undefined> = env) =>
      inboxSessionRequest(new Request(`https://purseragent.com${path}`, { headers }), e, NOW).then((r) => r.headers.get("authorization"));
    expect(await at("/api/pilot-requests", {})).toBeNull();
    expect(await at("/api/pilot-requests", { cookie: `${INBOX_SESSION_COOKIE}=v1.${NOW + 1000}.${"A".repeat(43)}` })).toBeNull();
    expect(await at("/api/pilot-request", { cookie })).toBeNull();
    expect(await at("/api/pilot-challenge", { cookie })).toBeNull();
    expect(await at("/api/pilot-requests", { cookie, "sec-fetch-site": "cross-site" })).toBeNull();
    expect(await at("/api/pilot-requests", { cookie }, { RELAY_TOKEN: SECRET, PILOT_OWNER_EMAILS: ME.email })).toBeNull();
    expect(await at("/api/pilot-requests", { cookie }, { RELAY_TOKEN: SECRET, PILOT_INBOX_KEY: "short", PILOT_OWNER_EMAILS: ME.email })).toBeNull();
  });

  it("add nothing while PILOT_OWNER_EMAILS is unset or empty, also for a session made before", async () => {
    const cookie = (await mintSession(INBOX_KEY, NOW, ME)).split(";")[0]!, nobody = (await mintSession(INBOX_KEY, NOW)).split(";")[0]!;
    for (const c of [cookie, nobody]) for (const owners of [undefined, "", " , "]) {
      const out = await inboxSessionRequest(new Request("https://purseragent.com/api/pilot-requests", { headers: { cookie: c } }), { PILOT_INBOX_KEY: INBOX_KEY, ...(owners === undefined ? {} : { PILOT_OWNER_EMAILS: owners }) }, NOW);
      expect(out.headers.get("authorization")).toBeNull();
    }
  });

  it("refuse a session made with the relay token (the runner's), or with an inbox key since replaced", async () => {
    for (const secret of [SECRET, `${INBOX_KEY}-old`]) {
      const cookie = (await mintSession(secret, NOW, ME)).split(";")[0]!;
      const out = await inboxSessionRequest(new Request("https://purseragent.com/api/pilot-requests", { headers: { cookie } }), env, NOW);
      expect(out.headers.get("authorization")).toBeNull();
    }
  });

  it("keep a key the page sent itself", async () => {
    const cookie = (await mintSession(INBOX_KEY, NOW, ME)).split(";")[0]!;
    const out = await inboxSessionRequest(new Request("https://purseragent.com/api/pilot-requests", { headers: { cookie, authorization: "Bearer typed" } }), env, NOW);
    expect(out.headers.get("authorization")).toBe("Bearer typed");
  });
});

describe("the /inbox page", () => {
  const page = () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } });

  it("sets the session cookie when Access vouches for the visitor", async () => {
    const { kp, jwk } = await keyPair();
    const req = new Request("https://purseragent.com/inbox", { headers: { "cf-access-jwt-assertion": await token(kp.privateKey) } });
    const res = await withInboxSession(req, page(), { PILOT_INBOX_KEY: INBOX_KEY, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, PILOT_OWNER_EMAILS: "owner@example.com" }, async () => [jwk], NOW);
    expect(res.headers.get("set-cookie")).toMatch(new RegExp(`^${INBOX_SESSION_COOKIE}=`));
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("sets nothing without a token, with a bad one, without config, or on another page", async () => {
    const { kp, jwk } = await keyPair();
    const keys = async () => [jwk];
    const env = { PILOT_INBOX_KEY: INBOX_KEY, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, PILOT_OWNER_EMAILS: "owner@example.com" };
    const good = await token(kp.privateKey);
    expect(await withInboxSession(new Request("https://purseragent.com/inbox", { headers: { "cf-access-jwt-assertion": good } }), page(), env, keys, NOW).then((r) => r.headers.get("set-cookie"))).not.toBeNull();
    const run = (url: string, headers: Record<string, string>, e: Record<string, string | undefined> = env) =>
      withInboxSession(new Request(url, { headers }), page(), e, keys, NOW).then((r) => r.headers.get("set-cookie"));
    expect(await run("https://purseragent.com/inbox", {})).toBeNull();
    expect(await run("https://purseragent.com/inbox", { "cf-access-jwt-assertion": good.slice(0, -4) + "AAAA" })).toBeNull();
    expect(await run("https://purseragent.com/inbox", { "cf-access-jwt-assertion": good }, { PILOT_INBOX_KEY: INBOX_KEY, PILOT_OWNER_EMAILS: "owner@example.com" })).toBeNull();
    expect(await run("https://purseragent.com/business", { "cf-access-jwt-assertion": good })).toBeNull();
  });

  it("only a login named in PILOT_OWNER_EMAILS gets a session, and nobody does while that is unset", async () => {
    const { kp, jwk } = await keyPair();
    const run = async (email: string | undefined, owners: string | undefined) => {
      const req = new Request("https://purseragent.com/inbox", { headers: { "cf-access-jwt-assertion": await token(kp.privateKey, { email }) } });
      const env = { PILOT_INBOX_KEY: INBOX_KEY, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ...(owners === undefined ? {} : { PILOT_OWNER_EMAILS: owners }) };
      return (await withInboxSession(req, page(), env, async () => [jwk], NOW)).headers.get("set-cookie") !== null;
    };
    expect(await run("Owner@Example.test", "other@example.test, owner@example.test")).toBe(true);
    expect(await run("someone@example.test", "owner@example.test")).toBe(false);
    expect(await run("owner@example.test.evil.test", "owner@example.test")).toBe(false);
    expect(await run(undefined, "owner@example.test")).toBe(false);
    expect(await run("owner@example.test", " , ")).toBe(false);
    expect(await run("owner@example.test", undefined)).toBe(false);
    expect(await run(undefined, undefined)).toBe(false);
  });

  it("signs out here first, then at Access, and only from its own address", async () => {
    const out = (url: string, env: Record<string, string> = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD }) => withInboxSession(new Request(url), page(), env, async () => [], NOW);
    const r = await out("https://purseragent.com/inbox?out");
    expect([r.status, r.headers.get("location")]).toEqual([303, "/cdn-cgi/access/logout"]);
    expect(r.headers.get("set-cookie")).toMatch(new RegExp(`^${INBOX_SESSION_COOKIE}=; Max-Age=0; Path=/; Secure; HttpOnly`));
    expect((await out("https://purseragent.com/inbox?out", {})).headers.get("location")).toBe("/inbox");
    expect((await out("https://purseragent.com/business?out")).status).toBe(200);
  });
});
