// The external auditor key (P14-023; cloud/src/auth.ts AUDITOR_KEY_PURPOSE): a company's owner gives an outside reviewer
// a read-only key that ends by itself (at most 30 days). Made only by a signed-in owner with a fresh passkey assertion;
// every owner told. It reads the company's /v1 read API (GETs only, its own company only) and never writes, proposes,
// pays, exports everything or makes a key. Refusals first.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AUDITOR_KEY_MAX_DAYS, AUDITOR_KEY_PURPOSE, callerOf, newApiKey } from "../cloud/src/auth.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { ROUTES } from "../cloud/src/app.js";
import { ASSERTION_ROUTES, SESSION_ONLY_ROUTES, STEP_UP_ROUTES } from "../cloud/src/stepUp.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
const ROUTE = "POST /v1/security/auditor-keys";

beforeEach(async () => {
  c = testCloud();
  A = await c.tenant("alpha");
  B = await c.tenant("bravo");
});
afterEach(() => c.close());

async function auditorKey(t: TestTenant, body: Record<string, unknown> = { name: "Audit firm 2026" }): Promise<{ id: string; key: string; expires_at: string }> {
  const up = await stepUpHeaders(c, t.session, t.ownerPasskey);
  const r = await c.req("POST", "/v1/security/auditor-keys", { key: t.session, headers: up, body });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { id: r.json.id as string, key: r.json.api_key as string, expires_at: r.json.expires_at as string };
}

describe("making an auditor key: a signed-in owner, with a fresh passkey assertion", () => {
  it("is refused to a key (even an admin one), to another role, and to an owner without a fresh assertion", async () => {
    expect((await c.req("POST", "/v1/security/auditor-keys", { key: A.key, body: { name: "x" } })).status).toBe(403);
    const cfo = await addPerson(c, "alpha", A.session, "cfo");
    expect((await c.req("POST", "/v1/security/auditor-keys", { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey), body: { name: "x" } })).status).toBe(403);
    const bare = await c.req("POST", "/v1/security/auditor-keys", { key: A.session, body: { name: "x" } });
    expect(bare.status).toBe(403);
    expect(ASSERTION_ROUTES.has(ROUTE) && SESSION_ONLY_ROUTES.has(ROUTE) && STEP_UP_ROUTES.has(ROUTE)).toBe(true);
    expect((await c.env.sql.all<{ n: number }>("SELECT COUNT(*) AS n FROM api_keys WHERE purpose = ?", [AUDITOR_KEY_PURPOSE]))[0]!.n).toBe(0);
  });

  it("refuses a life longer than 30 days, and any scope but read (the body takes none)", async () => {
    expect(AUDITOR_KEY_MAX_DAYS).toBe(30);
    const up = await stepUpHeaders(c, A.session, A.ownerPasskey);
    expect((await c.req("POST", "/v1/security/auditor-keys", { key: A.session, headers: up, body: { name: "x", expires_in_days: 31 } })).status).toBe(400);
    expect((await c.req("POST", "/v1/security/auditor-keys", { key: A.session, headers: up, body: { name: "x", scopes: ["admin"] } })).status).toBe(400);
  });

  it("an owner makes one: read scope, at most 30 days, in the security events (never its secret); shown once", async () => {
    const k = await auditorKey(A, { name: "Audit firm", expires_in_days: 7 });
    const row = await c.env.sql.first<{ scopes: string; purpose: string; tenant_id: string; expires_at: string }>("SELECT scopes, purpose, tenant_id, expires_at FROM api_keys WHERE id = ?", [k.id]);
    expect(row).toMatchObject({ scopes: "read", purpose: AUDITOR_KEY_PURPOSE, tenant_id: A.id });
    expect(Date.parse(row!.expires_at) - c.clock.now.getTime()).toBe(7 * 86_400_000);
    const ev = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'security.auditor_key_made'", [A.id]);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.detail_json).toContain(k.id);
    expect(ev[0]!.detail_json).not.toContain(k.key.slice(-20));
  });
});

describe("newApiKey itself refuses an auditor key that is not an owner's, read-only and at most 30 days", () => {
  it("refuses a key caller, a CFO, an owner signed in through an identity provider, more scope and a longer life", async () => {
    const db = new TenantDb(c.env.sql, A.id);
    const owner = await callerOf(c.env.sql, c.env.sessionSecret, `Bearer ${A.session}`, c.clock.now);
    const key = await callerOf(c.env.sql, c.env.sessionSecret, `Bearer ${A.key}`, c.clock.now);
    const cfo = await addPerson(c, "alpha", A.session, "cfo");
    const cfoCaller = await callerOf(c.env.sql, c.env.sessionSecret, `Bearer ${cfo.session}`, c.clock.now);
    const make = (caller: typeof owner, scopes: ("read" | "admin" | "sync" | "propose")[] = ["read"], expiresInDays = 30) =>
      newApiKey(db, { name: "x", scopes, caller, expiresInDays, purpose: AUDITOR_KEY_PURPOSE, now: c.clock.now });
    await expect(make(key)).rejects.toMatchObject({ status: 403 });
    await expect(make(cfoCaller)).rejects.toMatchObject({ status: 403 });
    await expect(make({ ...owner, via: "oidc" })).rejects.toMatchObject({ status: 403 });
    await expect(make(owner, ["read", "admin"])).rejects.toMatchObject({ status: 403 });
    await expect(make(owner, ["read"], 31)).rejects.toMatchObject({ status: 403 });
    expect((await c.env.sql.all<{ n: number }>("SELECT COUNT(*) AS n FROM api_keys WHERE purpose = ?", [AUDITOR_KEY_PURPOSE]))[0]!.n).toBe(0);
    // The same owner, read only, 30 days: made.
    await expect(make(owner)).resolves.toMatchObject({ id: expect.any(String) });
  });
});

describe("what an auditor key does: reads its own company, writes nothing, and ends by itself", () => {
  it("reads the company's read API (books, invoices, the CSV export) for its own company only", async () => {
    const k = await auditorKey(A);
    for (const p of ["/v1/invoices", "/v1/books/bookings", "/v1/export/csv/xero/bills"]) {
      expect({ p, s: (await c.req("GET", p, { key: k.key })).status }).toEqual({ p, s: 200 });
    }
    const me = await c.req("GET", "/v1/me", { key: k.key });
    expect(JSON.stringify(me.json)).not.toContain(B.id);
  });

  it("is refused every write and every route beyond the read API: keys, the full export, the sync", async () => {
    const k = await auditorKey(A);
    const writes = ROUTES.filter((r) => r.method !== "GET" && r.need !== "public" && r.need !== "platform");
    expect(writes.length).toBeGreaterThan(50);
    const tried: string[] = [];
    for (const r of writes) {
      const res = await c.req(r.method as "POST", r.path.replace(/\{[a-z]+\}/g, "x1"), { key: k.key, body: {} });
      if (res.status === 404 && res.json.error === "no such route") continue;
      tried.push(`${r.method} ${r.path}`);
      expect({ route: `${r.method} ${r.path}`, status: res.status }).toEqual({ route: `${r.method} ${r.path}`, status: 403 });
    }
    expect(tried).toEqual(expect.arrayContaining(["POST /v1/keys", "POST /v1/sync", "POST /v1/feedback", ROUTE]));
    expect((await c.req("GET", "/v1/export", { key: k.key })).status).toBe(403);
    // Every GET with the read scope beyond the /v1 read API (the engine: its export, vault, key log, a proposal's signing
    // view, bank file and dossier; the hands-on demo; the edge) is refused by the auditor gate, before the route runs.
    const beyond = ROUTES.filter((r) => r.method === "GET" && r.need === "read" && /^\/v1\/(engine|try|edge)(\/|$)/.test(r.path));
    expect(beyond.map((r) => r.path)).toEqual(expect.arrayContaining(["/v1/engine/export", "/v1/engine/proposals/{id}/terms"]));
    for (const r of beyond) {
      const res = await c.req("GET", r.path.replace(/\{[a-z]+\}/g, "x1"), { key: k.key });
      if (res.status === 404 && res.json.error === "no such route") continue;
      expect({ route: r.path, status: res.status, auditor: /auditor key/.test(String(res.json.error)) }).toEqual({ route: r.path, status: 403, auditor: true });
    }
    expect((await c.env.sql.all<{ n: number }>("SELECT COUNT(*) AS n FROM api_keys WHERE created_by = ?", [k.id]))[0]!.n).toBe(0);
  });

  it("ends by itself: after its last day it reads nothing", async () => {
    const k = await auditorKey(A, { name: "Audit firm", expires_in_days: 2 });
    expect((await c.req("GET", "/v1/invoices", { key: k.key })).status).toBe(200);
    c.clock.now = new Date(c.clock.now.getTime() + 2 * 86_400_000 + 1_000);
    expect((await c.req("GET", "/v1/invoices", { key: k.key })).status).toBe(401);
  });
});
