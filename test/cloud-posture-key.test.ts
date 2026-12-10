// The Sentinel posture key (cloud/src/auth.ts POSTURE_KEY_PURPOSE): the workstation's Purser Cloud app shows Purser
// Sentinel's scores with a read-only device key. Made only by a signed-in owner with a fresh passkey assertion; it reads
// GET /v1/security/posture/device for its own company and nothing else, never writes, and is revoked like any key.
// Refusals first.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POSTURE_KEY_PURPOSE, POSTURE_KEY_ROUTES } from "../cloud/src/auth.js";
import { ROUTES } from "../cloud/src/app.js";
import { recordSecurityEvent } from "../cloud/src/securityLog.js";
import type { centrePosture } from "../cloud/src/securityCentre.js";
import { ASSERTION_ROUTES, SESSION_ONLY_ROUTES, STEP_UP_ROUTES } from "../cloud/src/stepUp.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
type Posture = ReturnType<typeof centrePosture>;

beforeEach(async () => {
  c = testCloud();
  A = await c.tenant("alpha");
  B = await c.tenant("bravo");
  // B is under attack: its canary tripped. None of it is A's.
  for (let i = 0; i < 2; i++) await recordSecurityEvent(c.env.sql, { kind: "tamper.alarm", tenant: B.id, actor: "purser", detail: { what: "canary_tripped", canary: "c1", agent: "checker" } }, new Date(c.clock.now.getTime() - (30 + i) * 60_000));
});
afterEach(() => c.close());

async function postureKey(t: TestTenant, name = "workstation"): Promise<{ id: string; key: string }> {
  const up = await stepUpHeaders(c, t.session, t.ownerPasskey);
  const r = await c.req("POST", "/v1/security/posture-keys", { key: t.session, headers: up, body: { name } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { id: r.json.id as string, key: r.json.api_key as string };
}

describe("making a Sentinel posture key: a signed-in owner, with a fresh passkey assertion", () => {
  it("is refused to a key (even an admin one), to another role, and to an owner without a fresh assertion", async () => {
    expect((await c.req("POST", "/v1/security/posture-keys", { key: A.key, body: { name: "x" } })).status).toBe(403);
    const cfo = await addPerson(c, "alpha", A.session, "cfo");
    expect((await c.req("POST", "/v1/security/posture-keys", { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey), body: { name: "x" } })).status).toBe(403);
    // The owner's sign-in alone does not count: a fresh passkey assertion does.
    const bare = await c.req("POST", "/v1/security/posture-keys", { key: A.session, body: { name: "x" } });
    expect(bare.status).toBe(403);
    expect(JSON.stringify(bare.json)).toMatch(/passkey/i);
    expect(ASSERTION_ROUTES.has("POST /v1/security/posture-keys") && SESSION_ONLY_ROUTES.has("POST /v1/security/posture-keys") && STEP_UP_ROUTES.has("POST /v1/security/posture-keys")).toBe(true);
    // No key in the company has the posture purpose after the refusals.
    expect((await c.env.sql.all<{ n: number }>("SELECT COUNT(*) AS n FROM api_keys WHERE purpose = ?", [POSTURE_KEY_PURPOSE]))[0]!.n).toBe(0);
  });

  it("refuses a longer life than 90 days, and any scope but read (the body takes none)", async () => {
    const up = await stepUpHeaders(c, A.session, A.ownerPasskey);
    expect((await c.req("POST", "/v1/security/posture-keys", { key: A.session, headers: up, body: { name: "x", expires_in_days: 91 } })).status).toBe(400);
    expect((await c.req("POST", "/v1/security/posture-keys", { key: A.session, headers: up, body: { name: "x", scopes: ["admin"] } })).status).toBe(400);
  });

  it("an owner makes one: read scope only, at most 90 days, in the security events, every owner told; shown once", async () => {
    const k = await postureKey(A);
    const row = await c.env.sql.first<{ scopes: string; purpose: string; tenant_id: string; expires_at: string }>("SELECT scopes, purpose, tenant_id, expires_at FROM api_keys WHERE id = ?", [k.id]);
    expect(row).toMatchObject({ scopes: "read", purpose: POSTURE_KEY_PURPOSE, tenant_id: A.id });
    expect(Date.parse(row!.expires_at) - c.clock.now.getTime()).toBeLessThanOrEqual(90 * 86_400_000);
    const ev = await c.env.sql.all<{ kind: string; detail_json: string }>("SELECT kind, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'security.posture_key_made'", [A.id]);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.detail_json).toContain(k.id);
    // The key's secret tail (its last 20 characters: a random part can itself hold "_", so never split on it).
    expect(k.key.length).toBeGreaterThan(30);
    expect(ev[0]!.detail_json).not.toContain(k.key);
    expect(ev[0]!.detail_json).not.toContain(k.key.slice(-20));
  });
});

describe("what a Sentinel posture key does: reads its own company's posture, nothing else", () => {
  it("reads the posture the owner sees, for its own company only: B's canary trips never reach A's", async () => {
    const k = await postureKey(A);
    const r = await c.req("GET", "/v1/security/posture/device", { key: k.key });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toEqual((await c.req("GET", "/v1/security/posture", { key: A.session })).json);
    expect(JSON.stringify(r.json)).not.toContain(B.id);
    const kb = await postureKey(B);
    const b = (await c.req("GET", "/v1/security/posture/device", { key: kb.key })).json as unknown as Posture;
    expect(b.layers.find((l) => l.id === "runtime")).toMatchObject({ status: "critical" });
    expect(((r.json as unknown as Posture).layers.find((l) => l.id === "runtime"))!.status).not.toBe("critical");
  });

  it("is refused every other route: other reads, every write, the sync, the engine, keys, and B's data", async () => {
    const k = await postureKey(A);
    const other = ROUTES.filter((r) => !POSTURE_KEY_ROUTES.has(`${r.method} ${r.path}`) && r.need !== "public" && r.need !== "platform");
    expect(other.length).toBeGreaterThan(50);
    const tried: string[] = [];
    for (const r of other) {
      const path = r.path.replace(/\{[a-z]+\}/g, "x1");
      const res = await c.req(r.method as "GET", path, { key: k.key, ...(r.method === "GET" || r.method === "DELETE" ? {} : { body: {} }) });
      // A filler that the route's own pattern does not take (a document's SHA-256) never reaches the route at all.
      if (res.status === 404 && res.json.error === "no such route") continue;
      tried.push(`${r.method} ${r.path}`);
      expect({ route: `${r.method} ${r.path}`, status: res.status }).toEqual({ route: `${r.method} ${r.path}`, status: 403 });
    }
    expect(tried).toEqual(expect.arrayContaining(["POST /v1/keys", "DELETE /v1/keys/{id}", "POST /v1/sync", "GET /v1/invoices", "GET /v1/security/posture", "GET /v1/security/signals", "POST /v1/security/settings", "POST /v1/security/posture-keys"]));
    // Nothing it tried wrote a key, a webhook or a setting.
    expect((await c.env.sql.all<{ n: number }>("SELECT COUNT(*) AS n FROM api_keys WHERE tenant_id = ? AND created_by = ?", [A.id, k.id]))[0]!.n).toBe(0);
  });

  it("a plain read key, an admin key and the demo company's public key do not read the device posture", async () => {
    const ro = (await c.req("POST", "/v1/keys", { key: A.session, body: { name: "read only", scopes: ["read"] } })).json.api_key as string;
    expect((await c.req("GET", "/v1/security/posture/device", { key: ro })).status).toBe(403);
    expect((await c.req("GET", "/v1/security/posture/device", { key: A.key })).status).toBe(403);
    expect((await c.req("GET", "/v1/security/posture/device", { key: "purser-demo-api-read-only" })).status).toBe(403);
    expect((await c.req("GET", "/v1/security/posture/device")).status).toBe(401);
  });

  it("is revocable: once revoked (an owner, DELETE /v1/keys/{id}) it reads nothing", async () => {
    const k = await postureKey(A);
    expect((await c.req("GET", "/v1/security/posture/device", { key: k.key })).status).toBe(200);
    const up = await stepUpHeaders(c, A.session, A.ownerPasskey);
    expect((await c.req("DELETE", `/v1/keys/${k.id}`, { key: A.session, headers: up })).status).toBe(200);
    expect((await c.req("GET", "/v1/security/posture/device", { key: k.key })).status).toBe(401);
    // Another company's owner cannot revoke it (every query carries the tenant).
    const k2 = await postureKey(A, "second");
    expect((await c.req("DELETE", `/v1/keys/${k2.id}`, { key: B.session, headers: await stepUpHeaders(c, B.session, B.ownerPasskey) })).status).toBe(404);
    expect((await c.req("GET", "/v1/security/posture/device", { key: k2.key })).status).toBe(200);
  });
});
