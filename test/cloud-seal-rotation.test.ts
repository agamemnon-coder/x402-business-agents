// Rotating the sealing key (security review item 3, 30 Nov). docs/security/key-management.md says OAUTH_TOKEN_KEY can be
// rotated; before this, a sealed value had a fixed "v1" format with no key id, there was no previous key, and a value
// that did not open became null and its alert target was skipped without a word. It holds: a value is sealed as
// v2.<key id>.<iv>.<ciphertext> under a subkey per purpose (HKDF: OAuth tokens and the company's fields never share an
// AES key); v1 values still open; with the new key as OAUTH_TOKEN_KEY and the old one as OAUTH_TOKEN_KEY_PREVIOUS
// everything keeps working, the daily job seals every value (fields and tokens) again under the new key and says none is
// left, and then the previous key can go; a value that opens with no key is a security event of its company
// (sealed.unopenable) and is reported by the daily job, never silently skipped. Since 10 Dec (P04-003) the key is the
// KEK of each company's data key (cloud/src/tenantDek.ts, test/cloud-tenant-dek.test.ts): the daily job wraps the data
// keys again under the new key, and seals again only what was under the single key before (v1, v2).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { aadOf, needsReseal, seal, SEAL_INVOCATION_LIMIT, SealError, sealedKeyId, sealKey, sealKeyring, sealWith, unsealWith } from "../cloud/src/sealed.js";
import { fieldAad, openField, resealAll, useFieldKey } from "../cloud/src/sealedFields.js";
import { isDekSealed, openUnderDek } from "../cloud/src/tenantDek.js";
import { testCloud, type TestCloud, type TestTenant, stepUpHeaders } from "./support/cloud.js";

// Made-up keys for this test (32 bytes each, base64): never a real secret.
const KEY_A = Buffer.alloc(32, 1).toString("base64");
const KEY_B = Buffer.alloc(32, 2).toString("base64");
const KEY_C = Buffer.alloc(32, 3).toString("base64");
const EMAIL = "cfo@example.com";

describe("the sealed format", () => {
  it("names its key, uses a subkey per purpose, and still opens what v1 sealed", async () => {
    const a = await sealKeyring(KEY_A), b = await sealKeyring(KEY_B);
    expect(a.current.id).toMatch(/^[A-Za-z0-9_-]{8}$/);
    expect(a.current.id).not.toBe(b.current.id);
    const v = await sealWith(a, "fields", "secret", "aad");
    expect(v).toMatch(new RegExp(`^v2\\.${a.current.id}\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22,}$`));
    expect(sealedKeyId(v)).toBe(a.current.id);
    expect(await unsealWith(a, "fields", v, "aad")).toBe("secret");
    // Another purpose's subkey, other additional data, another key: nothing opens.
    await expect(unsealWith(a, "oauth", v, "aad")).rejects.toBeInstanceOf(SealError);
    await expect(unsealWith(a, "fields", v, "other")).rejects.toBeInstanceOf(SealError);
    await expect(unsealWith(b, "fields", v, "aad")).rejects.toThrow(/OAUTH_TOKEN_KEY_PREVIOUS/);
    // During a rotation the previous key opens what it sealed; it never seals.
    const rotating = await sealKeyring(KEY_B, KEY_A);
    expect(await unsealWith(rotating, "fields", v, "aad")).toBe("secret");
    expect(sealedKeyId(await sealWith(rotating, "fields", "x", "aad"))).toBe(b.current.id);
    expect(needsReseal(rotating, v)).toBe(true);
    // A v1 value (the raw key, no key id) opens with the current key or the previous one.
    const old = await seal(await sealKey(KEY_A), "legacy", "aad");
    expect(sealedKeyId(old)).toBe("v1");
    expect(await unsealWith(a, "oauth", old, "aad")).toBe("legacy");
    expect(await unsealWith(rotating, "fields", old, "aad")).toBe("legacy");
    await expect(unsealWith(b, "fields", old, "aad")).rejects.toBeInstanceOf(SealError);
  });
});

describe("a full rotation in Purser Cloud", () => {
  let c: TestCloud, t: TestTenant;
  const sent: string[] = [];
  beforeEach(async () => {
    useFieldKey(KEY_A);
    c = testCloud();
    t = await c.tenant("northwind");
    c.env.outbound = async (url) => { sent.push(url); return new Response("{}", { status: 200 }); };
    c.env.retryDelayMs = 0;
  });
  afterEach(() => { useFieldKey(undefined); c.close(); });

  const stored = async () => ({
    webhook: (await c.env.sql.first<{ secret: string }>("SELECT secret FROM webhooks WHERE tenant_id = ?", [t.id]))!.secret,
    // The target made over the route, never the v1 row: with two rows and no filter the row returned was undefined (CI read the other).
    target: (await c.env.sql.first<{ id: string; target: string }>("SELECT id, target FROM alert_targets WHERE tenant_id = ? AND id <> 'at_v1'", [t.id]))!,
    legacy: (await c.env.sql.first<{ target: string }>("SELECT target FROM alert_targets WHERE tenant_id = ? AND id = 'at_v1'", [t.id]))!.target,
    token: (await c.env.sql.first<{ access_sealed: string }>("SELECT access_sealed FROM oauth_connections WHERE tenant_id = ?", [t.id]))!.access_sealed,
  });
  const targetsShown = async () => ((await c.req("GET", "/v1/alerts", { key: t.session })).json.targets as { target: string }[]).map((x) => x.target).sort();

  it("old key as previous: everything still opens; the daily job seals it all under the new key; then the old key can go", async () => {
    // Under key A: a webhook, an alert target, a v1 value written before 30 Nov, and a company's OAuth token.
    const ringA = await sealKeyring(KEY_A);
    expect((await c.req("POST", "/v1/webhook", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { url: "https://hooks.example/purser" } })).status).toBe(200);
    expect((await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { channel: "email", target: EMAIL } })).status).toBe(201);
    const iso = c.clock.now.toISOString();
    await c.env.sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES (?, 'at_v1', 'email', ?, ?, 'u')", [t.id, await seal(await sealKey(KEY_A), "legacy@example.com", fieldAad("alert_targets", t.id, "at_v1")), iso]);
    await c.env.sql.run("INSERT INTO oauth_connections (tenant_id, provider, status, account_ref, scope, access_sealed, access_expires_at, refresh_sealed, refresh_expires_at, refreshing_until, connected_by, connected_at, updated_at) VALUES (?, 'moneybird', 'connected', NULL, '', ?, NULL, NULL, NULL, 0, 'u', ?, ?)",
      [t.id, await sealWith(ringA, "oauth", "access-token-test", aadOf(t.id, "moneybird", "access")), iso, iso]);
    const before = await stored();

    // The rotation: B is the key, A the previous one.
    useFieldKey(KEY_B, KEY_A);
    expect(await targetsShown()).toEqual(["c***@example.com", "l***@example.com"]);
    const ringB = await sealKeyring(KEY_B, KEY_A);
    const report = await resealAll(c.env.sql, c.clock.now);
    // The company's data key for its fields is wrapped again under B (no value under it sealed again); the v1 target
    // and the v2 token are sealed again under the company's data keys.
    expect(report).toEqual({ fields: { webhooks: 0, alert_targets: 1, chat_hooks: 0, evidence_sinks: 0, headless_push_subs: 0, incident_entries: 0, pilot_next: 0 }, content: 0, tokens: 1, unopenable: 0, left: 0, customerKey: 0, rewrapped: 1, rotated: 0, destroyed: 0 });
    const after = await stored();
    for (const v of [after.webhook, after.target.target, after.legacy, after.token]) expect(isDekSealed(v)).toBe(true);
    const keks = await c.env.sql.all<{ kek_id: string }>("SELECT kek_id FROM tenant_deks WHERE tenant_id = ?", [t.id]);
    expect(keks.map((k) => k.kek_id)).toEqual([ringB.current.id, ringB.current.id]);
    expect(after.webhook).toBe(before.webhook);
    expect(await openUnderDek(c.env.sql, ringB, t.id, "oauth", after.token, aadOf(t.id, "moneybird", "access"))).toBe("access-token-test");
    // A second run finds nothing left.
    expect(await resealAll(c.env.sql, c.clock.now)).toEqual({ fields: { webhooks: 0, alert_targets: 0, chat_hooks: 0, evidence_sinks: 0, headless_push_subs: 0, incident_entries: 0, pilot_next: 0 }, content: 0, tokens: 0, unopenable: 0, left: 0, customerKey: 0, rewrapped: 0, rotated: 0, destroyed: 0 });

    // The previous key deleted: everything opens with B alone, and the signed webhook still signs.
    useFieldKey(KEY_B);
    expect(await openField("alert_targets", t.id, after.target.id, after.target.target)).toBe(EMAIL);
    expect(await targetsShown()).toEqual(["c***@example.com", "l***@example.com"]);
    const { notify } = await import("../cloud/src/monitor.js");
    expect(await notify(c.env.sql, t.id, "security.test", { id: "1" }, c.clock.now, c.env.outbound, 0)).toBe(true);
  });

  it("a value that opens with no key is never skipped silently: a security event of the company, and the daily job counts it", async () => {
    expect((await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { channel: "email", target: EMAIL } })).status).toBe(201);
    // The key replaced without keeping the old one as previous: the target no longer opens.
    useFieldKey(KEY_C);
    expect(await targetsShown()).toEqual(["***"]);
    const events = (await c.req("GET", "/v1/security/events", { key: t.session })).json.items as { kind: string; detail: Record<string, unknown> }[];
    const ev = events.find((e) => e.kind === "sealed.unopenable")!;
    expect(ev.detail).toMatchObject({ table: "alert_targets", column: "target" });
    expect(JSON.stringify(ev)).not.toContain(EMAIL);
    expect((await resealAll(c.env.sql, c.clock.now)).unopenable).toBe(1);
  });
});

describe("P02-012: the nonce policy", () => {
  it("a fresh 96-bit IV per value: 5,000 seals of the same text under one key never repeat an IV, and the bound is NIST's", async () => {
    const key = await sealKey(Buffer.from(new Uint8Array(32).fill(7)).toString("base64"));
    const ivs = new Set<string>();
    for (let i = 0; i < 5_000; i++) ivs.add((await seal(key, "same text", "aad")).split(".")[1]!);
    expect(ivs.size).toBe(5_000);
    for (const iv of ivs) expect(Buffer.from(iv, "base64url").length).toBe(12);
    expect(SEAL_INVOCATION_LIMIT).toBe(2 ** 32);
  });
});
