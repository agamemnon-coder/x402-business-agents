// P04-003, ASVS V6.4.2: one data encryption key per company (KEK/DEK separation, envelope encryption). Before this,
// one Worker secret (OAUTH_TOKEN_KEY) sealed every company's secrets directly. Now each company has its own random
// data key per purpose (its OAuth tokens; its webhook secret, alert targets, chat hooks and evidence sink credential),
// stored only wrapped by that secret (the KEK) in tenant_deks with its id and version; every value is sealed under
// the company's data key (v4.<dek id>.<iv>.<ciphertext>), bound to the company, the purpose, the data key and the
// table, column and row. It holds:
//   - company A's sealed value copied into company B's row does not open, nor does a value moved to another column;
//   - values sealed under the single key before (v1, v2) still open, and the daily job seals them again under the
//     company's data key (read old, write new);
//   - rotating a company's data key keeps every value readable, and the daily job moves them to the new version;
//     rotating the KEK re-wraps the data keys only (no value is sealed again);
//   - a missing, tampered or unwrappable data key fails closed: nothing opens, nothing is sealed under another key;
//   - every statement on tenant_deks names the company (tenant_id).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { aadOf, seal, sealKey, sealKeyring, sealWith, SealError } from "../cloud/src/sealed.js";
import { fieldAad, isSealed, openField, openFieldOrNull, resealAll, sealField, useFieldKey } from "../cloud/src/sealedFields.js";
import type { Sql } from "../cloud/src/store.js";
import { dekIdOf, isDekSealed, openUnderDek, rotateTenantDek, sealUnderDek } from "../cloud/src/tenantDek.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

// Made-up keys for this test (32 bytes each, base64): never a real secret.
const KEY_A = Buffer.alloc(32, 11).toString("base64");
const KEY_B = Buffer.alloc(32, 12).toString("base64");
const KEY_C = Buffer.alloc(32, 13).toString("base64");
const EMAIL = "cfo@example.com";

let c: TestCloud, a: TestTenant, b: TestTenant;
beforeEach(async () => {
  useFieldKey(KEY_A);
  c = testCloud();
  a = await c.tenant("northwind");
  b = await c.tenant("southwind");
});
afterEach(() => { useFieldKey(undefined); c.close(); });

const iso = () => c.clock.now.toISOString();
const deks = (tenantId: string) => c.env.sql.all<{ id: string; purpose: string; version: number; wrapped: string; kek_id: string; state: string }>("SELECT id, purpose, version, wrapped, kek_id, state FROM tenant_deks WHERE tenant_id = ? ORDER BY purpose, version", [tenantId]);
async function target(t: TestTenant, id: string, plain: string): Promise<string> {
  const v = await sealField("alert_targets", t.id, id, plain);
  await c.env.sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES (?, ?, 'email', ?, ?, 'u')", [t.id, id, v, iso()]);
  return v;
}
const storedTarget = async (t: TestTenant, id: string) => (await c.env.sql.first<{ target: string }>("SELECT target FROM alert_targets WHERE tenant_id = ? AND id = ?", [t.id, id]))!.target;

describe("each company's own data key", () => {
  it("seals a company's field under its own random data key, stored only wrapped, with its id and version", async () => {
    const va = await target(a, "at_1", EMAIL);
    const vb = await target(b, "at_1", EMAIL);
    expect(isDekSealed(va) && isDekSealed(vb)).toBe(true);
    expect(isSealed(va)).toBe(true);
    expect(va).toMatch(/^v4\.[A-Za-z0-9_-]{8}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/);
    const [da] = await deks(a.id), [db] = await deks(b.id);
    expect(da).toMatchObject({ purpose: "fields", version: 1, state: "active" });
    expect(db).toMatchObject({ purpose: "fields", version: 1, state: "active" });
    expect(dekIdOf(va)).toBe(da!.id);
    expect(dekIdOf(vb)).toBe(db!.id);
    expect(da!.id).not.toBe(db!.id);
    expect(da!.wrapped).not.toBe(db!.wrapped);
    expect(da!.kek_id).toBe((await sealKeyring(KEY_A)).current.id);
    // The KEK is never in the database, in any form the test can name.
    expect(JSON.stringify(await deks(a.id))).not.toContain(KEY_A);
    expect(await openField("alert_targets", a.id, "at_1", va)).toBe(EMAIL);
    expect(await openField("alert_targets", b.id, "at_1", vb)).toBe(EMAIL);
    // A second value reuses the company's data key: one active key per company and purpose.
    await target(a, "at_2", "second@example.com");
    expect((await deks(a.id)).length).toBe(1);
  });

  it("company A's value copied into company B's row does not open, and nothing is used", async () => {
    const va = await target(a, "at_1", EMAIL);
    await target(b, "at_1", "other@example.com");
    await c.env.sql.run("UPDATE alert_targets SET target = ? WHERE tenant_id = ? AND id = 'at_1'", [va, b.id]);
    await expect(openField("alert_targets", b.id, "at_1", va)).rejects.toBeInstanceOf(SealError);
    expect(await openFieldOrNull("alert_targets", b.id, "at_1", va, c.env.sql)).toBeNull();
    const ev = await c.env.sql.first<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'sealed.unopenable'", [b.id]);
    expect(ev?.detail_json).not.toContain(EMAIL);
  });

  it("a value moved to another column (or table) of the same company does not open", async () => {
    const va = await target(a, "at_1", EMAIL);
    await expect(openField("chat_hooks", a.id, "at_1", va)).rejects.toBeInstanceOf(SealError);
    await expect(openField("webhooks", a.id, "at_1", va)).rejects.toBeInstanceOf(SealError);
    await expect(openField("alert_targets", a.id, "at_2", va)).rejects.toBeInstanceOf(SealError);
  });
});

describe("values sealed under the single key before", () => {
  it("still open (v1 and v2), and the daily job seals each again under the company's data key", async () => {
    const ring = await sealKeyring(KEY_A);
    const v1 = await seal(await sealKey(KEY_A), "legacy-v1@example.com", fieldAad("alert_targets", a.id, "at_v1"));
    const v2 = await sealWith(ring, "fields", "legacy-v2@example.com", fieldAad("alert_targets", a.id, "at_v2"));
    await c.env.sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES (?, 'at_v1', 'email', ?, ?, 'u'), (?, 'at_v2', 'email', ?, ?, 'u')", [a.id, v1, iso(), a.id, v2, iso()]);
    const token = await sealWith(ring, "oauth", "access-token-test", aadOf(a.id, "moneybird", "access"));
    await c.env.sql.run("INSERT INTO oauth_connections (tenant_id, provider, status, account_ref, scope, access_sealed, access_expires_at, refresh_sealed, refresh_expires_at, refreshing_until, connected_by, connected_at, updated_at) VALUES (?, 'moneybird', 'connected', NULL, '', ?, NULL, NULL, NULL, 0, 'u', ?, ?)", [a.id, token, iso(), iso()]);
    expect(await openField("alert_targets", a.id, "at_v1", v1)).toBe("legacy-v1@example.com");
    expect(await openField("alert_targets", a.id, "at_v2", v2)).toBe("legacy-v2@example.com");

    const r = await resealAll(c.env.sql, c.clock.now);
    expect(r.fields.alert_targets).toBe(2);
    expect(r.tokens).toBe(1);
    expect(r.left).toBe(0);
    const n1 = await storedTarget(a, "at_v1"), n2 = await storedTarget(a, "at_v2");
    expect(isDekSealed(n1) && isDekSealed(n2)).toBe(true);
    expect(await openField("alert_targets", a.id, "at_v1", n1)).toBe("legacy-v1@example.com");
    expect(await openField("alert_targets", a.id, "at_v2", n2)).toBe("legacy-v2@example.com");
    const tok = (await c.env.sql.first<{ access_sealed: string }>("SELECT access_sealed FROM oauth_connections WHERE tenant_id = ?", [a.id]))!.access_sealed;
    expect(isDekSealed(tok)).toBe(true);
    expect((await deks(a.id)).map((d) => d.purpose)).toEqual(["fields", "oauth"]);
    // A second run finds nothing left.
    const again = await resealAll(c.env.sql, c.clock.now);
    expect(again.fields.alert_targets + again.tokens + again.left).toBe(0);
  });
});

describe("rotation", () => {
  it("a company's data key: a new version seals, the old one still opens until the daily job seals its values again", async () => {
    const before = await target(a, "at_1", EMAIL);
    const old = (await deks(a.id))[0]!;
    const ring = await sealKeyring(KEY_A);
    const next = await rotateTenantDek(c.env.sql, ring, a.id, "fields", c.clock.now);
    expect(next.version).toBe(2);
    expect((await deks(a.id)).map((d) => [d.version, d.state])).toEqual([[1, "retired"], [2, "active"]]);
    // The old value still opens; a new one is sealed under version 2.
    expect(await openField("alert_targets", a.id, "at_1", before)).toBe(EMAIL);
    const fresh = await target(a, "at_2", "second@example.com");
    expect(dekIdOf(fresh)).toBe(next.id);
    // Company B is untouched.
    await target(b, "at_1", EMAIL);
    expect((await deks(b.id)).map((d) => d.version)).toEqual([1]);
    // The daily job seals the old value under version 2.
    const r = await resealAll(c.env.sql, c.clock.now);
    expect(r.fields.alert_targets).toBe(1);
    const after = await storedTarget(a, "at_1");
    expect(dekIdOf(after)).toBe(next.id);
    expect(await openField("alert_targets", a.id, "at_1", after)).toBe(EMAIL);
    // The retired key goes once no value names it and a day has passed: what it sealed is gone with it.
    c.clock.now = new Date(c.clock.now.getTime() + 2 * 86_400_000);
    const later = await resealAll(c.env.sql, c.clock.now);
    expect(later.destroyed).toBe(1);
    expect((await deks(a.id)).map((d) => d.id)).toEqual([next.id]);
    await expect(openField("alert_targets", a.id, "at_1", before)).rejects.toBeInstanceOf(SealError);
    expect(old.id).not.toBe(next.id);
  });

  it("the KEK (OAUTH_TOKEN_KEY): the daily job re-wraps the data keys only, no value is sealed again; then the old key can go", async () => {
    const va = await target(a, "at_1", EMAIL);
    const vb = await target(b, "at_1", EMAIL);
    const wrappedBefore = (await deks(a.id))[0]!.wrapped;
    useFieldKey(KEY_B, KEY_A);
    expect(await openField("alert_targets", a.id, "at_1", va)).toBe(EMAIL);
    const r = await resealAll(c.env.sql, c.clock.now);
    expect(r.rewrapped).toBe(2);
    expect(r.fields.alert_targets).toBe(0);
    expect(r.left).toBe(0);
    expect(await storedTarget(a, "at_1")).toBe(va);
    const [da] = await deks(a.id);
    expect(da!.kek_id).toBe((await sealKeyring(KEY_B)).current.id);
    expect(da!.wrapped).not.toBe(wrappedBefore);
    // The previous key deleted: everything opens with the new one alone.
    useFieldKey(KEY_B);
    expect(await openField("alert_targets", a.id, "at_1", va)).toBe(EMAIL);
    expect(await openField("alert_targets", b.id, "at_1", vb)).toBe(EMAIL);
  });
});

describe("a retired data key is kept while a stored value still needs it", () => {
  const twoDaysLater = () => { c.clock.now = new Date(c.clock.now.getTime() + 2 * 86_400_000); };
  const ringA = () => sealKeyring(KEY_A);

  it("(a) the value's re-seal fails because the active data key does not unwrap: the retired key stays, the value opens", async () => {
    const before = await target(a, "at_1", EMAIL);
    const next = await rotateTenantDek(c.env.sql, await ringA(), a.id, "fields", c.clock.now);
    const w = (await c.env.sql.first<{ wrapped: string }>("SELECT wrapped FROM tenant_deks WHERE tenant_id = ? AND id = ?", [a.id, next.id]))!.wrapped;
    await c.env.sql.run("UPDATE tenant_deks SET wrapped = ? WHERE tenant_id = ? AND id = ?", [w.slice(0, -2) + (w.endsWith("AA") ? "BB" : "AA"), a.id, next.id]);
    twoDaysLater();
    const r = await resealAll(c.env.sql, c.clock.now);
    expect(r.destroyed).toBe(0);
    expect(r.left).toBeGreaterThan(0);
    expect(await storedTarget(a, "at_1")).toBe(before);
    expect(await openField("alert_targets", a.id, "at_1", before)).toBe(EMAIL);
  });

  it("(b) the row changed meanwhile to another value under the retired key: the retired key stays, the newer value opens", async () => {
    const before = await target(a, "at_1", EMAIL);
    const newer = await sealField("alert_targets", a.id, "at_1", "newer@example.com");
    await rotateTenantDek(c.env.sql, await ringA(), a.id, "fields", c.clock.now);
    twoDaysLater();
    const racing: Sql = { ...c.env.sql, all: async <T>(q: string, p?: (string | number | null)[]) => {
      const rows = await c.env.sql.all<T>(q, p);
      if (/FROM alert_targets/.test(q)) await c.env.sql.run("UPDATE alert_targets SET target = ? WHERE tenant_id = ? AND id = 'at_1'", [newer, a.id]);
      return rows;
    } };
    const r = await resealAll(racing, c.clock.now);
    expect(r.fields.alert_targets).toBe(0);
    expect(r.destroyed).toBe(0);
    expect(await storedTarget(a, "at_1")).toBe(newer);
    expect(before).not.toBe(newer);
    expect(await openField("alert_targets", a.id, "at_1", newer)).toBe("newer@example.com");
  });

  it("(c) a token table cannot be read: no retired key is deleted, and the token under it still opens", async () => {
    const ring = await ringA();
    const aad = aadOf(a.id, "moneybird", "access");
    const token = await sealUnderDek(c.env.sql, ring, a.id, "oauth", "access-token-test", aad);
    await c.env.sql.run("INSERT INTO oauth_connections (tenant_id, provider, status, account_ref, scope, access_sealed, access_expires_at, refresh_sealed, refresh_expires_at, refreshing_until, connected_by, connected_at, updated_at) VALUES (?, 'moneybird', 'connected', NULL, '', ?, NULL, NULL, NULL, 0, 'u', ?, ?)", [a.id, token, iso(), iso()]);
    await rotateTenantDek(c.env.sql, ring, a.id, "oauth", c.clock.now);
    twoDaysLater();
    const failing: Sql = { ...c.env.sql, all: async <T>(q: string, p?: (string | number | null)[]) => {
      if (/FROM oauth_connections/.test(q)) throw new Error("D1_ERROR: network connection lost");
      return c.env.sql.all<T>(q, p);
    } };
    expect((await resealAll(failing, c.clock.now)).destroyed).toBe(0);
    expect(await openUnderDek(c.env.sql, ring, a.id, "oauth", token, aad)).toBe("access-token-test");
  });
});

describe("a data key's row is bound to its company, purpose and version", () => {
  it("A's data key row copied under B's tenant id, with A's value in B's row, does not open", async () => {
    const va = await target(a, "at_1", EMAIL);
    const [d] = await deks(a.id);
    await c.env.sql.run("INSERT INTO tenant_deks (tenant_id, id, purpose, version, wrapped, kek_id, state, created_at, retired_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, NULL)", [b.id, d!.id, d!.purpose, d!.version, d!.wrapped, d!.kek_id, iso()]);
    await c.env.sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES (?, 'at_1', 'email', ?, ?, 'u')", [b.id, va, iso()]);
    await expect(openField("alert_targets", b.id, "at_1", va)).rejects.toBeInstanceOf(SealError);
  });

  it("a fields value pointed at the company's oauth data key does not open", async () => {
    const va = await target(a, "at_1", EMAIL);
    await sealUnderDek(c.env.sql, await sealKeyring(KEY_A), a.id, "oauth", "x", "aad");
    const oauthId = (await deks(a.id)).find((d) => d.purpose === "oauth")!.id;
    const moved = ["v4", oauthId, ...va.split(".").slice(2)].join(".");
    await expect(openField("alert_targets", a.id, "at_1", moved)).rejects.toBeInstanceOf(SealError);
  });

  it("a stored row whose version or purpose was changed does not open", async () => {
    const va = await target(a, "at_1", EMAIL);
    const [d] = await deks(a.id);
    await c.env.sql.run("UPDATE tenant_deks SET version = 7 WHERE tenant_id = ? AND id = ?", [a.id, d!.id]);
    await expect(openField("alert_targets", a.id, "at_1", va)).rejects.toBeInstanceOf(SealError);
    await c.env.sql.run("UPDATE tenant_deks SET version = ?, purpose = 'oauth' WHERE tenant_id = ? AND id = ?", [d!.version, a.id, d!.id]);
    await expect(openField("alert_targets", a.id, "at_1", va)).rejects.toBeInstanceOf(SealError);
    // Opened as the purpose the row now claims, the wrapping (bound to "fields") does not open either.
    await expect(openUnderDek(c.env.sql, await sealKeyring(KEY_A), a.id, "oauth", va, fieldAad("alert_targets", a.id, "at_1"))).rejects.toBeInstanceOf(SealError);
    await c.env.sql.run("UPDATE tenant_deks SET purpose = 'fields' WHERE tenant_id = ? AND id = ?", [a.id, d!.id]);
    expect(await openField("alert_targets", a.id, "at_1", va)).toBe(EMAIL);
  });
});

describe("fails closed", () => {
  it("a missing data key: nothing opens", async () => {
    const va = await target(a, "at_1", EMAIL);
    await c.env.sql.run("DELETE FROM tenant_deks WHERE tenant_id = ?", [a.id]);
    await expect(openField("alert_targets", a.id, "at_1", va)).rejects.toBeInstanceOf(SealError);
  });

  it("a tampered wrapping, or a KEK this cloud no longer has: nothing opens, and nothing is sealed under another key", async () => {
    const va = await target(a, "at_1", EMAIL);
    const [d] = await deks(a.id);
    const flipped = d!.wrapped.slice(0, -2) + (d!.wrapped.endsWith("AA") ? "BB" : "AA");
    await c.env.sql.run("UPDATE tenant_deks SET wrapped = ? WHERE tenant_id = ? AND id = ?", [flipped, a.id, d!.id]);
    await expect(openField("alert_targets", a.id, "at_1", va)).rejects.toBeInstanceOf(SealError);
    await expect(sealField("alert_targets", a.id, "at_2", "x@example.com")).rejects.toBeInstanceOf(SealError);
    await c.env.sql.run("UPDATE tenant_deks SET wrapped = ? WHERE tenant_id = ? AND id = ?", [d!.wrapped, a.id, d!.id]);
    expect(await openField("alert_targets", a.id, "at_1", va)).toBe(EMAIL);
    // The KEK replaced without keeping the old one: the data key does not unwrap, and no second key is made.
    useFieldKey(KEY_C);
    await expect(openField("alert_targets", a.id, "at_1", va)).rejects.toBeInstanceOf(SealError);
    await expect(sealField("alert_targets", a.id, "at_2", "x@example.com")).rejects.toBeInstanceOf(SealError);
    expect((await deks(a.id)).length).toBe(1);
  });
});

describe("tenant isolation", () => {
  it("a purged company's data keys go with it; the other company's stay", async () => {
    await target(a, "at_1", EMAIL);
    await target(b, "at_1", EMAIL);
    const { closeTenant, purgeExpired } = await import("../cloud/src/privacy.js");
    await closeTenant(c.env.sql, a.id, c.clock.now);
    expect(await purgeExpired(c.env.sql, c.env.blobs, new Date(c.clock.now.getTime() + 400 * 86_400_000))).toContain(a.id);
    expect(await deks(a.id)).toEqual([]);
    expect((await deks(b.id)).length).toBe(1);
  });

  it("every statement on tenant_deks names the company", async () => {
    const seen: string[] = [];
    const spy = (s: Sql): Sql => ({
      all: (q, p) => { if (/tenant_deks/.test(q)) seen.push(q); return s.all(q, p); },
      first: (q, p) => { if (/tenant_deks/.test(q)) seen.push(q); return s.first(q, p); },
      run: (q, p) => { if (/tenant_deks/.test(q)) seen.push(q); return s.run(q, p); },
      batch: (st) => { for (const x of st) if (/tenant_deks/.test(x.sql)) seen.push(x.sql); return s.batch(st); },
      exec: (q) => s.exec(q),
    });
    const { useTenantKeys } = await import("../cloud/src/tenantKeys.js");
    const sql = spy(c.env.sql);
    useTenantKeys(sql);
    const va = await target(a, "at_1", EMAIL);
    await openField("alert_targets", a.id, "at_1", va);
    await rotateTenantDek(sql, await sealKeyring(KEY_A), a.id, "fields", c.clock.now);
    useFieldKey(KEY_B, KEY_A);
    c.clock.now = new Date(c.clock.now.getTime() + 2 * 86_400_000);
    await resealAll(sql, c.clock.now);
    expect(seen.length).toBeGreaterThan(5);
    // A sweep lists the data keys of every company (the daily job is the platform's), and each write names one.
    const unscoped = seen.filter((q) => !/tenant_id = \?/.test(q) && !/^INSERT INTO tenant_deks \(tenant_id,/.test(q.trim()) && !/^SELECT tenant_id, id, purpose/.test(q.trim())
      // Whether this cloud's sealing key is the one its data knows: the keys' public ids of all companies, nothing else (foreignSealingKeys).
      && !/^SELECT DISTINCT kek_id, CASE WHEN wrapped LIKE 'w2\.%' THEN substr\(wrapped, 4, 8\) END AS pq_kid FROM tenant_deks$/.test(q.trim()));
    expect(unscoped).toEqual([]);
  });
});
