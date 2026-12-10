// P04-001: the rest of the key life cycle in the rotation engine (src/crypto/rotation/engine.ts), enforced and audited:
// suspension (a live key under suspicion signs nothing until resumed or revoked; what it signed before stays readable),
// a compromise rotation away from a suspended key (which then never overlaps the new one), revocation by a person, and
// destruction (only of a revoked key, only once the host destroyed its material). Breaks if a suspended, revoked or
// destroyed key's signature counts live, if a live key can be destroyed, or if a ledger made before these states loses
// its keys when it is opened.
import Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { derivedHybridAdapter } from "../src/crypto/rotation/adapters.js";
import { destroyKey, ensureRotationTables, keyInventory, keyRefusal, registerKey, resumeKey, revokeKey, rotate, suspendKey } from "../src/crypto/rotation/engine.js";
import { hybridKeyFromSeed, type HybridKey } from "../src/crypto/rotation/event.js";
import { openDb, type DB } from "../src/db/open.js";
import { rotationContext } from "./support/rotation.js";

const DAY = 86_400_000;
const t0 = new Date("2026-12-10T10:00:00.000Z");
const at = (days: number) => new Date(t0.getTime() + days * DAY);
const WHY = "a suspected leak of the checkpoint host's disk";

async function company() {
  const db = openDb(":memory:");
  const { ctx } = rotationContext(db, "t_acme", () => t0, {});
  const first = hybridKeyFromSeed(new Uint8Array(randomBytes(32)), "ed25519+ml-dsa-65");
  const held = new Map<string, HybridKey>([[first.descriptor.key_id, first]]);
  ctx.adapters.checkpoint = derivedHybridAdapter("checkpoint", new Uint8Array(randomBytes(32)), held, () => {});
  expect(await registerKey(ctx, { cls: "checkpoint", key: first.descriptor, now: t0 })).toEqual({ ok: true });
  return { db, ctx, key: first.descriptor.key_id };
}
const events = (db: DB) => (db.prepare("SELECT event FROM audit_log WHERE event LIKE 'key.%' ORDER BY seq").all() as { event: string }[]).map((x) => x.event);

describe("suspension", () => {
  it("a suspended key signs nothing live; what it signed before stays readable; resumed, it signs again; each step audited", async () => {
    const c = await company();
    expect(suspendKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", reason: WHY, now: at(2) })).toEqual({ ok: true, status: "SUSPENDED" });
    expect(keyRefusal(c.db, "t_acme", "checkpoint", c.key, { now: at(3) })).toBe(`checkpoint key ${c.key.slice(0, 40)} is suspended since ${at(2).toISOString()}: nothing it signs counts until it is resumed or revoked`);
    expect(keyRefusal(c.db, "t_acme", "checkpoint", c.key, { now: at(3), signedAt: at(1).toISOString() })).toBeNull();
    expect(keyRefusal(c.db, "t_acme", "checkpoint", c.key, { now: at(3), signedAt: at(2.5).toISOString() })).toMatch(/is suspended since/);
    expect(resumeKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", reason: "the disk image was checked: no key on it", now: at(4) })).toEqual({ ok: true, status: "ACTIVE" });
    expect(keyRefusal(c.db, "t_acme", "checkpoint", c.key, { now: at(5) })).toBeNull();
    expect(events(c.db)).toEqual(["key.registered", "key.suspended", "key.resumed"]);
    expect((c.db.prepare("SELECT payload_json FROM audit_log WHERE event = 'key.suspended'").get() as { payload_json: string }).payload_json).toContain(WHY);
  });

  it("is refused for a key that is not live, an unknown key, and without a reason", async () => {
    const c = await company();
    expect(suspendKey(c.ctx, { cls: "checkpoint", keyId: "nope", by: "cfo", reason: WHY, now: at(1) })).toEqual({ ok: false, reason: "no checkpoint key nope is registered for this company" });
    expect(suspendKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", reason: "why", now: at(1) })).toEqual({ ok: false, reason: "a suspension says why, in 10 to 300 characters on one line" });
    suspendKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", reason: WHY, now: at(1) });
    expect(suspendKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", reason: WHY, now: at(2) })).toMatchObject({ ok: false, reason: expect.stringMatching(/is SUSPENDED: only a live key is suspended$/) });
    expect(resumeKey(c.ctx, { cls: "checkpoint", keyId: "nope", by: "cfo", reason: WHY, now: at(2) })).toMatchObject({ ok: false });
  });

  it("a suspended key is rotated away from only for a compromise, then never overlaps, is never resumed, and is revoked", async () => {
    const c = await company();
    suspendKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", reason: WHY, now: at(1) });
    await expect(rotate(c.ctx, { cls: "checkpoint", keyId: c.key, reason: "schedule", now: at(2) })).rejects.toThrow(/is SUSPENDED: only an active key is rotated \(a suspended one, for a compromise only\)/);
    const r = await rotate(c.ctx, { cls: "checkpoint", keyId: c.key, reason: "compromise", now: at(2) });
    expect(r.status).toBe("ACTIVE");
    expect(keyInventory(c.db, "t_acme").map((k) => k.status)).toEqual(["SUSPENDED", "ACTIVE"]);
    expect(keyRefusal(c.db, "t_acme", "checkpoint", c.key, { now: at(3) })).toMatch(/is suspended since/);
    expect(resumeKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", reason: "the leak was a false alarm", now: at(3) })).toEqual({ ok: false, reason: `the checkpoint key ${c.key.slice(0, 40)} was rotated away from while suspended: it is revoked, never resumed` });
    expect(revokeKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", reason: WHY, now: at(3) })).toEqual({ ok: true, status: "REVOKED" });
    expect(keyRefusal(c.db, "t_acme", "checkpoint", c.key, { now: at(4) })).toBe(`checkpoint key ${c.key.slice(0, 40)} is revoked (${at(3).toISOString()}), and nothing it signs counts`);
    expect(keyRefusal(c.db, "t_acme", "checkpoint", r.new_key_id!, { now: at(4) })).toBeNull();
  });
});

describe("destruction", () => {
  it("a live or suspended key is never destroyed: revoke it first", async () => {
    const c = await company();
    let destroyed = 0;
    c.ctx.adapters.checkpoint = { ...c.ctx.adapters.checkpoint!, destroy: async () => { destroyed++; } };
    expect(await destroyKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", now: at(1) })).toEqual({ ok: false, reason: `the checkpoint key ${c.key.slice(0, 40)} is ACTIVE: only a revoked key is destroyed (revoke it first)` });
    suspendKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", reason: WHY, now: at(1) });
    expect(await destroyKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", now: at(1) })).toMatchObject({ ok: false, reason: expect.stringMatching(/is SUSPENDED: only a revoked key is destroyed/) });
    expect(destroyed).toBe(0);
  });

  it("a revoked key is destroyed only once the host destroyed its material; the row keeps its descriptor and dates", async () => {
    const c = await company();
    revokeKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", reason: "no longer used by any host", now: at(1) });
    // No way to destroy the material here: nothing is recorded as destroyed.
    expect(await destroyKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", now: at(2) })).toEqual({ ok: false, reason: "this host holds no checkpoint key material to destroy: it is destroyed where it lives" });
    // The KMS refuses: still REVOKED, the failure audited.
    c.ctx.adapters.checkpoint = { ...c.ctx.adapters.checkpoint!, destroy: async () => { throw new Error("KMS: key pending import"); } };
    expect(await destroyKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", now: at(2) })).toEqual({ ok: false, reason: "the checkpoint key's material could not be destroyed: KMS: key pending import" });
    expect(keyInventory(c.db, "t_acme")[0]!.status).toBe("REVOKED");
    const gone: string[] = [];
    c.ctx.adapters.checkpoint = { ...c.ctx.adapters.checkpoint!, destroy: async (id) => { gone.push(id); } };
    expect(await destroyKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", now: at(3) })).toEqual({ ok: true, status: "DESTROYED" });
    expect(gone).toEqual([c.key]);
    expect(keyRefusal(c.db, "t_acme", "checkpoint", c.key, { now: at(4) })).toBe(`checkpoint key ${c.key.slice(0, 40)} is destroyed (${at(3).toISOString()}): nothing it signs counts`);
    expect(c.db.prepare("SELECT descriptor_json IS NOT NULL AS kept, revoked_at, destroyed_at FROM rotation_keys").get()).toEqual({ kept: 1, revoked_at: at(1).toISOString(), destroyed_at: at(3).toISOString() });
    expect(events(c.db)).toEqual(["key.registered", "key.revoked", "key.destroy_failed", "key.destroyed"]);
    expect(revokeKey(c.ctx, { cls: "checkpoint", keyId: c.key, by: "cfo", reason: "again, to be sure of it", now: at(4) })).toMatchObject({ ok: false, reason: expect.stringMatching(/is already DESTROYED$/) });
  });
});

describe("a ledger made before suspension and destruction existed", () => {
  it("is migrated when opened: every key and status kept, the new states then accepted", () => {
    const db = new Database(":memory:") as unknown as DB;
    db.exec(`CREATE TABLE rotation_keys (
      tenant_id TEXT NOT NULL, key_class TEXT NOT NULL, key_id TEXT NOT NULL, algorithm TEXT NOT NULL, descriptor_json TEXT NOT NULL,
      generation INTEGER NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACTIVE', 'OVERLAP', 'REVOKED')),
      overlap_until TEXT, revoked_at TEXT, PRIMARY KEY (tenant_id, key_class, key_id));
      INSERT INTO rotation_keys VALUES ('t_acme', 'checkpoint', 'k1', 'ed25519+ml-dsa-65', '{}', 0, '2026-12-01T00:00:00.000Z', 'OVERLAP', '2026-12-31T00:00:00.000Z', NULL);`);
    expect(() => db.prepare("UPDATE rotation_keys SET status = 'SUSPENDED'").run()).toThrow(/CHECK constraint failed/);
    ensureRotationTables(db);
    expect(db.prepare("SELECT key_id, status, overlap_until, suspended_at FROM rotation_keys").all()).toEqual([{ key_id: "k1", status: "OVERLAP", overlap_until: "2026-12-31T00:00:00.000Z", suspended_at: null }]);
    db.prepare("UPDATE rotation_keys SET status = 'SUSPENDED'").run();
    ensureRotationTables(db);
    expect(db.prepare("SELECT status FROM rotation_keys").get()).toEqual({ status: "SUSPENDED" });
  });
});
