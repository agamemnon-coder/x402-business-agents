// A pilot key opens the sandbox before any passkey exists (23 Dec 2026, the owner: "first just get into the sandbox after
// putting in the key"): POST /v1/auth/starter (cloud/src/auth.ts starterSession). What it may never do is held here: every
// write of the API but the few on STARTER_WRITES asks for the passkey, it opens for a sandbox company only, and it is dead
// the moment the first passkey exists or its key stops.
import { PILOT_TERMS } from "../cloud/src/pilotAgreement.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OIDC_WRITES, sessionToken, STARTER_AS_KEY, STARTER_IDLE_MS, STARTER_WRITES } from "../cloud/src/auth.js";
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { recordSession } from "../cloud/src/sessions.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";
import { ADMIN_TOKEN, ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
let c: TestCloud, A: TestTenant, B: TestTenant, plain: TestTenant, look = "";
const ACCEPTS = { terms: PILOT_TERMS.version, privacy_notice: PRIVACY_NOTICE.version };
const open = (key: string) => c.req("POST", "/v1/auth/starter", { key, body: ACCEPTS });

/** The first passkey, with the enrolment `by` starts; `session`: signed in with the same proof. */
async function enrol(slug: string, owner: string, by: string, session = true) {
  const e = (await c.req("POST", `/v1/users/${owner}/enrolment`, { key: by })).json as { enrolment_id: string; token: string };
  const pk = softPasskey(), id = b64u(crypto.getRandomValues(new Uint8Array(16)));
  const a = pk.assert("0x00", { challenge: signInChallengeFor(e.token), origin: ORIGIN, rpId: RP });
  return c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: slug, enrolment_id: e.enrolment_id, token: e.token, credential_id: id,
    x: Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url"), y: Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url"), ...(session ? { session: true } : {}),
    assertion: { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) } } });
}

beforeAll(async () => {
  c = testCloud({ engine: true });
  A = await c.tenant("look-one", { bare: true, sandbox: true });
  B = await c.tenant("look-two", { bare: true, sandbox: true });
  plain = await c.tenant("look-plain", { bare: true });
  const r = await open(A.key);
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  look = r.json.session as string;
}, 60_000);
afterAll(() => c.close());

describe("a pilot key opens the sandbox to look around", () => {
  it("says who it is: read only, no passkey yet, and what a passkey would allow", async () => {
    const me = await c.req("GET", "/v1/me", { key: look });
    expect(me.json).toMatchObject({ kind: "session", signed_in_with: "starter", scopes: ["read"], approves: null, has_passkey: false, owner_has_passkey: false, tenant: { id: A.id } });
    expect((await c.req("GET", "/v1/invoices", { key: look })).status).toBe(200);
  });

  it("makes practice invoices, and names its company as the key does", async () => {
    const g = await c.req("POST", "/v1/sandbox/generate", { key: look, body: { pack: "mixed", n: 5, seed: "look" } });
    expect(g.status, JSON.stringify(g.json)).toBe(201);
    expect((g.json.filed as unknown[]).length).toBe(5);
    expect((await c.req("POST", "/v1/company", { key: look, body: { language: "en" } })).status).toBe(200);
  }, 30_000);

  it("asks for the passkey on every other write of the whole API, and changes nothing", async () => {
    const doc = (await c.req("GET", "/v1/openapi.json")).json as unknown as { paths: Record<string, Record<string, { security?: unknown[] }>> };
    const count = async () => (await c.env.sql.all<{ n: number }>("SELECT (SELECT COUNT(*) FROM api_keys WHERE tenant_id = ?) + (SELECT COUNT(*) FROM users WHERE tenant_id = ?) + (SELECT COUNT(*) FROM audit_rows WHERE tenant_id = ?) AS n", [A.id, A.id, A.id]))[0]!.n;
    const before = await count();
    let asked = 0;
    for (const [path, ops] of Object.entries(doc.paths)) for (const m of Object.keys(ops)) {
      const method = m.toUpperCase(), route = `${method} ${path}`;
      if (!["POST", "PUT", "PATCH", "DELETE"].includes(method) || !path.startsWith("/v1/") || STARTER_WRITES.has(route) || STARTER_AS_KEY.has(route) || (ops[m]!.security ?? [1]).length === 0) continue;
      // The platform's and the public routes take no company session: they are not this session's to send.
      if (/^\/v1\/(admin|auth|try|pilot-request)\b/.test(path)) continue;
      const r = await c.req(method, path.replace(/\{[^}]+\}/g, "x1"), { key: look, body: {} });
      if (r.json.code === "passkey_required") { expect(r.status, route).toBe(403); asked++; continue; }
      expect([401, 403, 404, 405, 410], `${route} answered ${r.status} ${JSON.stringify(r.json).slice(0, 160)}`).toContain(r.status);
    }
    expect(asked).toBeGreaterThan(100);
    expect(await count()).toBe(before);
  }, 60_000);

  it("never signs, approves, pays, makes a key, uploads or types an invoice in: by name", async () => {
    for (const [path, body] of [["/v1/engine/proposals/P-1/approve", {}], ["/v1/engine/passkey/start", {}], ["/v1/engine/invoices/AP-1/pay", {}], ["/v1/keys", { name: "x", scopes: ["read"] }], ["/v1/users", { display_name: "Eve", role: "owner" }],
      ["/v1/sandbox/invoices", {}], ["/v1/sandbox/copies", { invoice_id: "x" }], ["/v1/sandbox/reset", { confirm: "RESET" }], ["/v1/sandbox/practice-limit", {}], ["/v1/engine/invoices/upload", {}]] as const) {
      const r = await c.req("POST", path, { key: look, body });
      expect([403, 404], path).toContain(r.status);
      if (r.status === 403) expect(r.json.code, path).toBe("passkey_required");
    }
  });

  it("starts the first passkey of its own owner only", async () => {
    expect((await c.req("POST", `/v1/users/${B.owner}/enrolment`, { key: look })).status).toBe(403);
  });

  it("has a short list of writes, and none of them touches money, people or settings", () => {
    expect([...STARTER_WRITES].sort()).toEqual(["DELETE /v1/sessions/{id}", "POST /v1/ask/company", "POST /v1/auth/logout", "POST /v1/auth/step-up/start", "POST /v1/feedback", "POST /v1/sandbox/generate", "POST /v1/sandbox/time"]);
    expect([...STARTER_AS_KEY].sort()).toEqual(["POST /v1/company", "POST /v1/users/{id}/enrolment"]);
    expect(OIDC_WRITES.has("POST /v1/sandbox/generate")).toBe(false);
  });
});

describe("what it is not", () => {
  // 27 Dec 2026: the terms (Art. 6:234 BW) and the privacy statement come before anything opens, by their exact versions.
  it("opens for nobody who did not accept the terms and see the privacy statement; who did is on record with the exact texts", async () => {
    const T = await c.tenant("look-terms", { bare: true, sandbox: true }), ask = (body?: object) => c.req("POST", "/v1/auth/starter", { key: T.key, ...(body ? { body } : {}) });
    const events = async () => (await c.env.sql.all<{ kind: string; detail_json: string }>("SELECT kind, detail_json FROM security_events WHERE tenant_id = ? ORDER BY kind", [T.id])).filter((e) => /accepted|opened/.test(e.kind));
    expect((await ask()).status).toBe(415);
    for (const body of [{}, { terms: PILOT_TERMS.version }, { privacy_notice: PRIVACY_NOTICE.version }, { ...ACCEPTS, terms: "0.1" }, { ...ACCEPTS, privacy_notice: "2026-11-30" }]) {
      const r = await ask(body); expect([r.status, r.json.code, r.json.session], JSON.stringify(body)).toEqual([400, "terms_required", undefined]);
    }
    expect((await ask({ ...ACCEPTS, more: 1 })).status).toBe(400);
    expect(await events()).toEqual([]);
    expect((await ask(ACCEPTS)).status).toBe(201);
    const got = await events();
    expect(got.map((e) => e.kind)).toEqual(["privacy.accepted", "starter_key.opened", "terms.accepted"]);
    expect(JSON.parse(got[2]!.detail_json)).toEqual(PILOT_TERMS);
    expect(PILOT_TERMS.texts.map((t) => t.sha256)).toEqual(PILOT_TERMS.texts.map(() => expect.stringMatching(/^[0-9a-f]{64}$/)));
  });
  it("opens for a sandbox company only", async () => {
    const r = await open(plain.key);
    expect(r.status).toBe(403); expect(r.json.code).toBe("not_sandbox");
  });
  it("opens with a starter key only: not with a session, another key or nothing", async () => {
    const full = await c.tenant("look-full", { sandbox: true });
    for (const k of [full.key, full.session, full.starter, look, ADMIN_TOKEN, null]) expect([401, 403]).toContain((await c.req("POST", "/v1/auth/starter", { key: k })).status);
  });
  it("a token that names no key, another company's key, or a key on a passkey session is refused", async () => {
    const tok = async (via: "starter" | undefined, key: string | undefined, t = A) => {
      const sid = await recordSession(c.env.sql, { tenantId: t.id, userId: t.owner, userAgent: "t", ip: null, now: c.clock.now, expiresAt: new Date(c.clock.now.getTime() + 60_000) });
      return sessionToken(c.env.sessionSecret, { tenantId: t.id, userId: t.owner, role: "owner", gen: 0, sid, ...(via ? { via } : {}), ...(key ? { key } : {}) }, c.clock.now);
    };
    const id = (k: string) => k.split("_")[1]!;
    expect((await c.req("GET", "/v1/me", { key: await tok("starter", id(A.key)) })).status).toBe(200);
    for (const [via, key] of [["starter", undefined], ["starter", id(B.key)], ["starter", "kNOSUCHKEY000"], [undefined, id(A.key)]] as const) expect((await c.req("GET", "/v1/me", { key: await tok(via, key) })).status, `${via} ${key}`).toBe(401);
  });
  it("cannot be raised to a passkey session without a passkey", async () => {
    const s = await c.req("POST", "/v1/auth/step-up/start", { key: look });
    expect(s.status).toBe(409); expect(s.json.code).toBe("no_passkey");
    expect((await c.req("POST", "/v1/auth/step-up", { key: look, body: {} })).status).toBe(403);
  });
  it("ends after half an hour of nothing", async () => {
    const s = (await open(B.key)).json.session as string, was = c.clock.now;
    c.clock.now = new Date(was.getTime() + STARTER_IDLE_MS + 1_000);
    try { expect((await c.req("GET", "/v1/me", { key: s })).status).toBe(401); } finally { c.clock.now = was; }
  });
  it("a new start link ends it with the old key", async () => {
    const s = (await open(B.key)).json.session as string;
    const n = await c.req("POST", `/v1/admin/tenants/${B.id}/starter-link`, { key: ADMIN_TOKEN, body: { reason: "test" } });
    expect(n.status, JSON.stringify(n.json)).toBeLessThan(300);
    expect((await c.req("GET", "/v1/me", { key: s })).status).toBe(401);
    // The older link says the same as one that was used, though nobody made a passkey: so its page may not say that somebody opened it (./console-way-on.test.ts).
    const old = await c.req("GET", "/v1/me", { key: B.key }); expect(old.status).toBe(401); expect(String(old.json.error)).toMatch(/revoked/);
    expect(await c.env.sql.first("SELECT 1 AS x FROM credentials WHERE tenant_id = ?", [B.id])).toBeFalsy();
  });
});

describe("the passkey, when it is needed", () => {
  it("one enrolment signs the person in, and the look around and the key are over at once", async () => {
    const r = await enrol("look-one", A.owner, look);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const me = await c.req("GET", "/v1/me", { key: r.json.session as string });
    expect(me.json).toMatchObject({ signed_in_with: "passkey", role: "owner", approves: "owner_without_cfo" });
    for (const k of [look, A.key]) expect((await c.req("GET", "/v1/me", { key: k })).status).toBe(401);
    const list = (await c.req("GET", "/v1/sessions", { key: r.json.session as string })).json.items as { current: boolean }[];
    expect(list.map((x) => x.current)).toEqual([true]);
  });
  it("an enrolment that does not ask for it answers no session, as before", async () => {
    const r = await enrol("look-plain", plain.owner, plain.key, false);
    expect(r.status).toBe(201); expect(r.json.session).toBeUndefined();
  });
  it("the operator sees the key used at the first look, and the passkey apart", async () => {
    const said = ((await c.req("GET", `/v1/admin/progress/${A.id}`, { key: ADMIN_TOKEN })).json.steps as { what: string }[]).map((x) => x.what);
    expect(said).toContain("key_used"); expect(said).toContain("passkey");
  });
});
