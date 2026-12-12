// The device-attest key (cloud/src/auth.ts DEVICE_ATTEST_PREFIX; money-path review finding 4): a Purser OS laptop's
// attestation timer used to need an admin API key of the company. Now it runs with a key bound to ONE device that calls
// only that device's attest-nonce and attest routes, and those routes take no other caller (not an admin key, not a
// session). Made only by a signed-in owner with a fresh passkey assertion; a lost-laptop report for its device revokes
// it, and none is made for a device reported lost. Breaks if the key reaches any other route or another device, if an
// admin key or a session can still spend a laptop's nonces or post its quotes, if a key or an un-stepped-up owner can
// make one, or if a lost report leaves it working. Refusals first.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEVICE_ATTEST_PREFIX, DEVICE_ATTEST_ROUTES } from "../cloud/src/auth.js";
import { ROUTES } from "../cloud/src/app.js";
import { ASSERTION_ROUTES, SESSION_ONLY_ROUTES, STEP_UP_ROUTES } from "../cloud/src/stepUp.js";
import { parsePublic, policyPcrDigest } from "../src/attest/tpm2.js";
import type { DevicePolicy } from "../src/attest/deviceAttestation.js";
import { lostChallengeOf, type LostReport } from "../src/notary/revocation.js";
import { addPerson, cloudAssertion, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const fx = (f: string) => readFileSync(new URL(`fixtures/tpm2/${f}`, import.meta.url));
const ZERO = Buffer.alloc(32).toString("hex");
const NOW = new Date("2026-12-04T12:00:00Z");
const LAPTOP = "purser-n2-thinkpad", OTHER = "purser-n4-thinkpad";
const ROUTE = "/v1/security/device-attest-keys";
const policy = (device = LAPTOP): DevicePolicy => ({
  schema: "purser.device-attestation-policy/v1", device, ak_name: parsePublic(fx("ak.pub")).name.toString("hex"), // One TPM is one device: another laptop has its own EK.
  ek_name: device === LAPTOP ? parsePublic(fx("ek.tss")).name.toString("hex") : `000b${createHash("sha256").update(device).digest("hex")}`,
  pcrs: { 0: [ZERO], 2: [ZERO], 7: [ZERO] }, pcr11_policies: [policyPcrDigest([11], new Map([[11, Buffer.alloc(32)]])).toString("hex")], max_age_seconds: 900,
});

let c: TestCloud, A: TestTenant, B: TestTenant;
beforeEach(async () => {
  c = testCloud({ engine: true });
  c.clock.now = new Date(NOW);
  A = await c.tenant("alpha");
  B = await c.tenant("bravo");
});
afterEach(() => c.close());

/** An owner of `t` makes a device-attest key for `device`, with a fresh passkey assertion. */
async function attestKey(t: TestTenant, device = LAPTOP): Promise<{ id: string; key: string }> {
  const r = await c.req("POST", ROUTE, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { device, name: `${device} timer` } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { id: r.json.id as string, key: r.json.api_key as string };
}
/** An owner of `t` pins `device`'s attestation policy in the engine (so its nonce route answers 200). */
async function pin(t: TestTenant, device = LAPTOP, keyId = "ab".repeat(8)): Promise<void> {
  const r = await c.req("POST", "/v1/engine/notary/devices", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { key_id: keyId, policy: policy(device) } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
}
const nonce = (key: string, device = LAPTOP) => c.req("POST", `/v1/engine/notary/devices/${device}/nonce`, { key });
const attest = (key: string, device = LAPTOP, n = "A".repeat(43)) => c.req("POST", `/v1/engine/notary/devices/${device}/attest`, { key, body: { nonce: n, evidence: { not: "a quote" } } });

describe("making a device-attest key: a signed-in owner, with a fresh passkey assertion", () => {
  it("is refused to a key (even an admin one), to another role, to an owner without a fresh assertion; never another scope or a longer life", async () => {
    expect((await c.req("POST", ROUTE, { key: A.key, body: { device: LAPTOP, name: "x" } })).status).toBe(403);
    const cfo = await addPerson(c, "alpha", A.session, "cfo");
    expect((await c.req("POST", ROUTE, { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey), body: { device: LAPTOP, name: "x" } })).status).toBe(403);
    const bare = await c.req("POST", ROUTE, { key: A.session, body: { device: LAPTOP, name: "x" } });
    expect(bare.status).toBe(403);
    expect(JSON.stringify(bare.json)).toMatch(/passkey/i);
    expect(ASSERTION_ROUTES.has(`POST ${ROUTE}`) && SESSION_ONLY_ROUTES.has(`POST ${ROUTE}`) && STEP_UP_ROUTES.has(`POST ${ROUTE}`)).toBe(true);
    const up = await stepUpHeaders(c, A.session, A.ownerPasskey);
    expect((await c.req("POST", ROUTE, { key: A.session, headers: up, body: { device: LAPTOP, name: "x", expires_in_days: 91 } })).status).toBe(400);
    expect((await c.req("POST", ROUTE, { key: A.session, headers: up, body: { device: LAPTOP, name: "x", scopes: ["admin"] } })).status).toBe(400);
    expect((await c.req("POST", ROUTE, { key: A.session, headers: up, body: { device: "Not_A_Device", name: "x" } })).status).toBe(400);
    // An admin key cannot mint one through POST /v1/keys either (it takes no purpose).
    expect((await c.req("POST", "/v1/keys", { key: A.key, body: { name: "x", scopes: ["read"], purpose: `${DEVICE_ATTEST_PREFIX}${LAPTOP}` } })).status).toBe(400);
    expect((await c.env.sql.all<{ n: number }>("SELECT COUNT(*) AS n FROM api_keys WHERE purpose LIKE 'device-attest:%'"))[0]!.n).toBe(0);
  });

  it("an owner makes one: bound to the device, read scope, at most 90 days, in the security events; shown once", async () => {
    const k = await attestKey(A);
    const row = await c.env.sql.first<{ scopes: string; purpose: string; tenant_id: string; expires_at: string }>("SELECT scopes, purpose, tenant_id, expires_at FROM api_keys WHERE id = ?", [k.id]);
    expect(row).toMatchObject({ scopes: "read", purpose: `${DEVICE_ATTEST_PREFIX}${LAPTOP}`, tenant_id: A.id });
    expect(Date.parse(row!.expires_at) - c.clock.now.getTime()).toBeLessThanOrEqual(90 * 86_400_000);
    const ev = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'security.device_attest_key_made'", [A.id]);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.detail_json).toContain(LAPTOP);
    expect(ev[0]!.detail_json).not.toContain(k.key);
    expect(ev[0]!.detail_json).not.toContain(k.key.slice(-20)); // the secret tail; a random part can hold "_"
  });
});

describe("what a device-attest key does: its own laptop's nonce and quote, nothing else", () => {
  it("fetches its laptop's nonce and posts its quote; refused for another device, in its own company or another's", async () => {
    await pin(A);
    await pin(A, OTHER, "cd".repeat(8));
    const k = await attestKey(A);
    const n = await nonce(k.key);
    expect(n.status, JSON.stringify(n.json)).toBe(200);
    expect(n.json).toMatchObject({ nonce: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) });
    // The engine checks the quote itself: what the key posts is evidence, never a verdict (not a quote: ok false).
    expect(await attest(k.key, LAPTOP, n.json.nonce as string)).toMatchObject({ status: 200, json: { ok: false } });
    expect((await nonce(k.key, OTHER)).status).toBe(403);
    expect((await attest(k.key, OTHER)).status).toBe(403);
    // Another company's laptop of the same name: the key is A's, so B's engine is never reached.
    await pin(B);
    expect((await nonce(k.key)).json).not.toHaveProperty("error"); // still A's own
    const kb = await attestKey(B);
    expect((await nonce(kb.key)).status).toBe(200);
    expect((await c.env.sql.first<{ tenant_id: string }>("SELECT tenant_id FROM api_keys WHERE id = ?", [k.id]))!.tenant_id).toBe(A.id);
  });

  it("is refused every other route: reads, writes, the sync, the engine, keys, the posture", async () => {
    const k = await attestKey(A);
    const other = ROUTES.filter((r) => !DEVICE_ATTEST_ROUTES.has(`${r.method} ${r.path}`) && r.need !== "public" && r.need !== "platform");
    expect(other.length).toBeGreaterThan(50);
    const tried: string[] = [];
    for (const r of other) {
      const path = r.path.replace(/\{[a-z]+\}/g, "x1");
      const res = await c.req(r.method as "GET", path, { key: k.key, ...(r.method === "GET" || r.method === "DELETE" ? {} : { body: {} }) });
      if (res.status === 404 && res.json.error === "no such route") continue;
      tried.push(`${r.method} ${r.path}`);
      expect({ route: `${r.method} ${r.path}`, status: res.status }).toEqual({ route: `${r.method} ${r.path}`, status: 403 });
    }
    expect(tried).toEqual(expect.arrayContaining(["POST /v1/keys", "DELETE /v1/keys/{id}", "POST /v1/sync", "GET /v1/invoices", "GET /v1/engine", "POST /v1/engine/notary/devices", "GET /v1/security/posture/device", `POST ${ROUTE}`]));
    expect((await c.env.sql.all<{ n: number }>("SELECT COUNT(*) AS n FROM api_keys WHERE tenant_id = ? AND created_by = ?", [A.id, k.id]))[0]!.n).toBe(0);
  });

  it("an admin key's misuse is limited: it neither fetches a laptop's nonce nor posts a quote (nor does a session or a plain read key)", async () => {
    await pin(A);
    const ro = (await c.req("POST", "/v1/keys", { key: A.session, body: { name: "read only", scopes: ["read"] } })).json.api_key as string;
    for (const key of [A.key, A.session, ro, "purser-demo-api-read-only"]) {
      expect((await nonce(key)).status, key.slice(0, 12)).toBe(403);
      expect((await attest(key)).status, key.slice(0, 12)).toBe(403);
    }
    // Nothing was handed out or spent: no nonce is open for the laptop.
    const k = await attestKey(A);
    for (let i = 0; i < 8; i++) expect((await nonce(k.key)).status).toBe(200); // all eight slots were still free
  });
});

describe("a lost-laptop report revokes the laptop's device-attest key", () => {
  const report = (t: TestTenant, o: Partial<LostReport> = {}): LostReport => ({ schema: "purser/device-lost/v1", company: t.id, device: LAPTOP, reported_at: c.clock.now.toISOString(), revoke: { notary_key_ids: [], vault_key_ids: ["cd".repeat(8)] }, wipe: true, ...o });
  async function reportLost(t: TestTenant, r: LostReport): Promise<void> {
    const ch = await c.req("POST", "/v1/security/devices/lost/challenge", { key: t.session, body: { report: r } });
    expect(ch.status, JSON.stringify(ch.json)).toBe(200);
    const challenge = lostChallengeOf(ch.json.report_sha256 as string, ch.json.nonce as string);
    const ok = await c.req("POST", "/v1/security/devices/lost", { key: t.session, body: { challenge_id: ch.json.challenge_id, report: r, credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, challenge) } });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
  }

  it("refuses: after a report (naming only vault keys) the key is revoked, no new key is made for the laptop; another laptop's and company's keep working", async () => {
    await pin(A);
    await pin(A, OTHER, "cd".repeat(8));
    await pin(B);
    const k = await attestKey(A), other = await attestKey(A, OTHER), kb = await attestKey(B);
    expect((await nonce(k.key)).status).toBe(200);
    await reportLost(A, report(A));
    expect((await nonce(k.key)).status).toBe(401);
    expect((await attest(k.key)).status).toBe(401);
    expect((await c.env.sql.first<{ revoked_at: string | null }>("SELECT revoked_at FROM api_keys WHERE id = ?", [k.id]))!.revoked_at).not.toBeNull();
    const again = await c.req("POST", ROUTE, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { device: LAPTOP, name: "again" } });
    expect(again).toMatchObject({ status: 409, json: { error: expect.stringMatching(/reported lost/) } });
    // The engine refuses the laptop too, whoever would ask (src/notary/deviceFeed.ts).
    expect(await c.env.engine!(A.id).notaryAttestNonce(LAPTOP)).toMatchObject({ ok: false, reason: expect.stringMatching(/reported lost/) });
    expect((await nonce(other.key, OTHER)).status).toBe(200);
    expect((await nonce(kb.key)).status).toBe(200);
  });

  it("refuses: a report that names no key at all still records the device in the Cloud: listed, its key revoked, no new key", async () => {
    const k = await attestKey(A);
    await reportLost(A, report(A, { revoke: { notary_key_ids: [], vault_key_ids: [] } }));
    // GET /v1/security/devices/revocations (what N1's revocation file is made from) names the device.
    const list = await c.req("GET", "/v1/security/devices/revocations", { key: A.session });
    expect(list.json.revocations).toEqual([expect.objectContaining({ key_id: `device:${LAPTOP}`, kind: "device", device: LAPTOP, company: A.id })]);
    expect((await nonce(k.key)).status).toBe(401);
    const again = await c.req("POST", ROUTE, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { device: LAPTOP, name: "again" } });
    expect(again).toMatchObject({ status: 409, json: { error: expect.stringMatching(/reported lost/) } });
    // Another company's list stays empty, and its laptop of the same name still gets a key.
    expect((await c.req("GET", "/v1/security/devices/revocations", { key: B.session })).json.revocations).toEqual([]);
    await attestKey(B);
  });
});
