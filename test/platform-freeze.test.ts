// The platform freeze (MEDIUM audit finding, 21 Dec 2026; cloud/src/platformFreeze.ts, src/lib/platformFreeze.ts,
// scripts/freeze.ts): one switch that stops every write of Purser Cloud and every bank call of kit11's gateways. Set only
// by a named admin with a fresh passkey step-up, in every deployment; it may only stop, never approve or pay.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { ADMIN_STEP_UP_HEADER } from "../cloud/src/adminPasskeys.js";
import { cloudGuard } from "../cloud/src/engine/awxGuard.js";
import { freezeState, setFreeze } from "../cloud/src/platformFreeze.js";
import { CARD_OPS_THROUGH_FREEZE, kitFrozen } from "../src/lib/platformFreeze.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { AwxGatewayDesk } from "../worker/src/awxGateway.js";
import { freezePlan } from "../scripts/freeze.js";
import { ADMIN_TOKEN, signInAssertion, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type Pk = { pk: ReturnType<typeof softPasskey>; credential_id: string };
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const newPasskey = (): Pk => ({ pk: softPasskey(), credential_id: b64u(crypto.getRandomValues(new Uint8Array(16))) });
const xy = (p: Pk) => ({ x: Buffer.from(p.pk.key.qx.slice(2), "hex").toString("base64url"), y: Buffer.from(p.pk.key.qy.slice(2), "hex").toString("base64url") });

let c: TestCloud, A: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("alpha"); });
afterEach(() => c.close());

async function namedAdmin(): Promise<{ key: string; p: Pk; up: () => Promise<string> }> {
  const k = await newAdminKey({ id: "ops-2026q4", scopes: ["tenants", "recovery", "read", "try"], days: 30, now: c.clock.now });
  c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(",");
  const p = newPasskey();
  const ch = await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "register" } });
  expect((await c.req("POST", "/v1/admin/passkey", { key: k.key, body: { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, ...xy(p), assertion: signInAssertion(p, ch.json.challenge as string) } })).status).toBe(201);
  const up = async () => {
    const s = await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "step-up" } });
    const r = await c.req("POST", "/v1/admin/step-up", { key: k.key, body: { challenge_id: s.json.challenge_id, credential_id: p.credential_id, assertion: signInAssertion(p, s.json.challenge as string) } });
    return r.json.step_up as string;
  };
  return { key: k.key, p, up };
}
const freeze = (key: string, on: boolean, up?: string) => c.req("POST", "/v1/admin/freeze", { key, body: { on, reason: "incident drill" }, ...(up ? { headers: { [ADMIN_STEP_UP_HEADER]: up } } : {}) });

describe("setting it takes a named admin's fresh passkey step-up, in every deployment", () => {
  it("the legacy token, and a named key without a passkey or without a step-up, are refused; nothing is frozen", async () => {
    expect((await freeze(ADMIN_TOKEN, true)).status).toBe(403);
    const k = await newAdminKey({ id: "nopk-2026q4", scopes: ["tenants", "recovery", "read", "try"], days: 30, now: c.clock.now });
    c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(",");
    expect((await freeze(k.key, true)).json.code).toBe("admin_passkey_required");
    const a = await namedAdmin();
    expect((await freeze(a.key, true)).json.code).toBe("admin_step_up_required");
    expect((await freezeState(c.env.sql)).on).toBe(false);
  });
});

describe("while it stands", () => {
  it("every write answers 503 platform_frozen; reads, the sign-in and the admin's routes still work; lifted, writes work again", async () => {
    const a = await namedAdmin();
    const on = await freeze(a.key, true, await a.up());
    expect(on.status, JSON.stringify(on.json)).toBe(200);
    expect(on.json).toMatchObject({ on: true, by: "ops-2026q4", reason: "incident drill" });
    const write = await c.req("POST", "/v1/keys", { key: A.session, body: { name: "during the freeze", scopes: ["read"] } });
    expect([write.status, write.json.code]).toEqual([503, "platform_frozen"]);
    expect((await c.req("POST", "/v1/engine/emergency-stop", { key: A.session, body: { on: true } })).status).toBe(503);
    expect((await c.req("GET", "/v1/invoices", { key: A.session })).status).toBe(200);
    expect((await c.req("POST", "/v1/auth/challenge", { body: { tenant: "alpha" } })).status).toBe(200);
    expect((await c.req("GET", "/v1/admin/freeze", { key: a.key, headers: { [ADMIN_STEP_UP_HEADER]: await a.up() } })).json).toMatchObject({ on: true });
    expect((await freeze(a.key, false, await a.up())).json).toMatchObject({ on: false });
    expect((await c.req("POST", "/v1/keys", { key: A.session, body: { name: "after the freeze", scopes: ["read"] } })).status).toBe(201);
  });

  it("the cloud's side of the bank gateway sends nothing", async () => {
    const g = cloudGuard({ sql: c.env.sql, tenantId: A.id, gateway: true, cacheMs: 0 });
    await setFreeze(c.env.sql, { on: true, by: "test", reason: "drill", now: c.clock.now });
    expect(await g.blocked()).toMatch(/^the platform is frozen by its operator/);
    await setFreeze(c.env.sql, { on: false, by: "test", reason: "drill over", now: c.clock.now });
    expect(await g.blocked()).not.toMatch(/frozen/);
  });
});

describe("kit11's gateways", () => {
  const KEY = { AWX_ACT_CLIENT_ID: "client-id", AWX_ACT_API_KEY: "api-key-secret", AWX_GATEWAY_WRITE: "on" };
  it("send no write and no money call while PLATFORM_FREEZE is on; the sandbox is never asked", async () => {
    const seen: string[] = [];
    const fetchImpl = (async (url: string) => { seen.push(url); return Response.json({ token: "t" }); }) as unknown as typeof fetch;
    const desk = new AwxGatewayDesk({ ...KEY, PLATFORM_FREEZE: "on" }, { fetchImpl });
    const money = await desk.call({ method: "POST", path: "/transfers/create", body: { request_id: "req-12345678", metadata: { approval_sha256: "a".repeat(64) } } });
    expect(money).toMatchObject({ ok: false, status: 503, code: "platform_frozen" });
    expect(await desk.call({ method: "POST", path: "/beneficiaries/create", body: {} })).toMatchObject({ code: "platform_frozen" });
    expect(seen).toEqual([]);
  });

  it("only the exact word on freezes, and the card gateway lets through reads and card freezes only", () => {
    expect([kitFrozen("on"), kitFrozen("ON"), kitFrozen("yes"), kitFrozen(undefined)]).toEqual([true, false, false, false]);
    expect([...CARD_OPS_THROUGH_FREEZE].sort()).toEqual(["card", "freeze_many", "list", "scope", "transactions"]);
  });
});

describe("scripts/freeze.ts", () => {
  it("is exactly on|off with a reason and the cloud's https origin; kit11's secret follows it", () => {
    expect(freezePlan(["on", "bank", "incident"], "https://cloud.example")).toMatchObject({ on: true, reason: "bank incident", cloud: { url: "https://cloud.example/v1/admin/freeze" }, kit11: { input: "on" } });
    expect(freezePlan(["off", "all clear"], "https://cloud.example").kit11.input).toBe("off");
    expect(() => freezePlan(["approve", "x y z"], "https://cloud.example")).toThrow(/usage/);
    expect(() => freezePlan(["on"], "https://cloud.example")).toThrow(/reason/);
    expect(() => freezePlan(["on", "drill"], "http://cloud.example")).toThrow(/https origin/);
  });
});
