// Controls L1 and B4 (5 Dec 2026), Purser Cloud's signed audit checkpoints switched on: the anchor kept in D1 is a
// signed statement (Ed25519 + ML-DSA-65) by the company's checkpoint key, or by Purser's anchor key in AWS KMS when the
// owner chose one (PURSER_SIGNER, src/crypto/signer/fromConfig.ts); an anchor whose signature is missing, wrong or not
// for that very checkpoint is refused at the engine's start (fail closed); a KMS that cannot be used, or no checkpoint
// secret, fails closed with the reason; a quiet ledger still gets a checkpoint on the schedule.
// Tested against the fake KMS (test/fakes/kms.ts): no network, no real credential.
import { afterEach, describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { checkpointHealth, checkpointRefusal, resetCheckpointMemory } from "../src/audit/checkpointer.js";
import { openDb } from "../src/db/open.js";
import { sqliteSql } from "../cloud/src/node.js";
import { ANCHOR_SCHEMA, anchorSignatureValid, anchorSignerFrom, CLOUD_CHECKPOINT_EVERY_MS, companyCheckpoints, companyCheckpointKey, KEY_NOT_SET, softwareAnchorSigner, type AnchorSigner } from "../cloud/src/engine/checkpoints.js";
import { runScheduledCheckpoints } from "../cloud/src/checkpointSchedule.js";
import { hybridSignerConfig } from "../src/crypto/signer/fromConfig.js";
import { loadPq } from "../src/audit/pq.js";
import { fakeAwsKms, FakeKey, testCredentials } from "./fakes/kms.js";

const SECRET = "test-only-cloud-checkpoint-secret-0123456789ABCDEFabcdef";
const T = "t_anchor_co01";
const REGION = "eu-west-1";
const arn = (n: number) => `arn:aws:kms:${REGION}:111122223333:key/1234abcd-12ab-34cd-56ef-12345678900${n}`;
afterEach(() => resetCheckpointMemory());

function setup() {
  const sql = sqliteSql();
  const ledger = openDb(":memory:");
  let clock = new Date("2026-12-05T10:00:00Z");
  return { sql, ledger, now: () => clock, later: (ms: number) => { clock = new Date(clock.getTime() + ms); } };
}
const sigRow = (sql: ReturnType<typeof sqliteSql>) => sql.first<{ n: number; checkpoint_id: string; statement: string; signer: string; public_key: string; pq_public_key: string; sig: string; pq_sig: string }>("SELECT * FROM engine_checkpoint_anchor_sigs WHERE tenant_id = ?", [T]);

function kms() {
  const credentials = testCredentials();
  const now = () => new Date("2026-12-05T10:00:00Z");
  const k = fakeAwsKms({ region: REGION, credentials, now });
  k.keys.set(arn(1), new FakeKey("ed25519"));
  k.keys.set(arn(2), new FakeKey("ml-dsa-65"));
  const env = { PURSER_SIGNER: "aws-kms", PURSER_SIGNER_ED25519_KEY: arn(1), PURSER_SIGNER_ML_DSA_KEY: arn(2) };
  return { k, env, access: { aws: { credentials: async () => credentials }, fetch: k.fetch, now } };
}

describe("signed anchors (L1)", { timeout: 60_000 }, () => {
  it("each anchor in D1 carries its statement signed by the company's checkpoint key, both halves", async () => {
    await loadPq();
    const s = setup();
    const cp = await companyCheckpoints({ db: s.ledger, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now });
    expect(cp.on).toBe(true);
    audit(s.ledger, "treasury", "refund.paid", "r1", { amount: "5.00", origin: null }, s.now());
    expect(checkpointRefusal(s.ledger, "payment", s.now())).toBeNull();
    await cp.anchor();
    const row = (await sigRow(s.sql))!;
    const anchor = (await s.sql.first<{ n: number; checkpoint_id: string }>("SELECT n, checkpoint_id FROM engine_checkpoint_anchors WHERE tenant_id = ?", [T]))!;
    expect(row).toMatchObject({ n: anchor.n, checkpoint_id: anchor.checkpoint_id, signer: expect.stringMatching(/^software:/) });
    expect(JSON.parse(row.statement)).toMatchObject({ v: ANCHOR_SCHEMA, tenant: T, n: anchor.n, checkpoint_id: anchor.checkpoint_id });
    const own = softwareAnchorSigner(companyCheckpointKey(SECRET, T));
    expect(anchorSignatureValid(row, [own])).toBe(true);
    // Either half altered, or the statement, or another key: not valid.
    const flip = (b64: string) => { const b = Buffer.from(b64, "base64url"); b[5]! ^= 1; return b.toString("base64url"); };
    expect(anchorSignatureValid({ ...row, sig: flip(row.sig) }, [own])).toBe(false);
    expect(anchorSignatureValid({ ...row, pq_sig: flip(row.pq_sig) }, [own])).toBe(false);
    expect(anchorSignatureValid({ ...row, statement: row.statement.replace(`"n":${anchor.n}`, `"n":${anchor.n + 5}`) }, [own])).toBe(false);
    expect(anchorSignatureValid(row, [softwareAnchorSigner(companyCheckpointKey(`${SECRET}x`, T))])).toBe(false);
  });

  it("refuses at the next start an anchor moved in D1 without its signature, and one whose signature is not for it", async () => {
    await loadPq();
    for (const tamper of ["move", "sig"] as const) {
      const s = setup();
      const cp = await companyCheckpoints({ db: s.ledger, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now });
      audit(s.ledger, "treasury", "refund.paid", "r1", { amount: "5.00", origin: null }, s.now());
      expect(checkpointRefusal(s.ledger, "payment", s.now())).toBeNull();
      await cp.anchor();
      if (tamper === "move") await s.sql.run("UPDATE engine_checkpoint_anchors SET n = n + 3 WHERE tenant_id = ?", [T]);
      else await s.sql.run("UPDATE engine_checkpoint_anchor_sigs SET sig = ? WHERE tenant_id = ?", [Buffer.alloc(64, 7).toString("base64url"), T]);
      resetCheckpointMemory();
      const again = await companyCheckpoints({ db: s.ledger, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now });
      expect(again.on, tamper).toBe(false);
      expect(checkpointRefusal(s.ledger, "payment", s.now()), tamper).toMatch(/carries no signature this deployment's keys verify/);
      expect(checkpointHealth(s.ledger, s.now()).state, tamper).toBe("broken");
      const alarm = await s.sql.first<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE tenant = ? AND kind = 'integrity.alarm' ORDER BY rowid DESC LIMIT 1", [T]).catch(() => null);
      if (alarm) expect(alarm.detail_json, tamper).toMatch(/audit_anchor_unsigned/);
    }
  });

  it("an anchor kept before anchors were signed is signed once when it names a checkpoint the chain holds under this key, refused when not", async () => {
    await loadPq();
    for (const tamper of [false, true]) {
      const s = setup();
      const cp = await companyCheckpoints({ db: s.ledger, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now });
      audit(s.ledger, "treasury", "refund.paid", "r1", { amount: "5.00", origin: null }, s.now());
      expect(checkpointRefusal(s.ledger, "payment", s.now())).toBeNull();
      await cp.anchor();
      // As before 5 Dec: the anchor row, no signed statement.
      await s.sql.run("DELETE FROM engine_checkpoint_anchor_sigs WHERE tenant_id = ?", [T]);
      if (tamper) await s.sql.run("UPDATE engine_checkpoint_anchors SET checkpoint_id = ? WHERE tenant_id = ?", ["0".repeat(64), T]);
      resetCheckpointMemory();
      const again = await companyCheckpoints({ db: s.ledger, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now });
      expect(again.on, String(tamper)).toBe(!tamper);
      if (tamper) {
        expect(checkpointRefusal(s.ledger, "payment", s.now())).toMatch(/carries no signature this deployment's keys verify/);
        expect(await sigRow(s.sql)).toBeNull();
      } else {
        expect(checkpointRefusal(s.ledger, "payment", s.now())).toBeNull();
        const row = (await sigRow(s.sql))!;
        expect(anchorSignatureValid(row, [softwareAnchorSigner(companyCheckpointKey(SECRET, T))])).toBe(true);
      }
    }
  });

  it("an engine whose company key is not accepted starts no checkpoints afresh and writes no anchor, and tells nobody, until it is", async () => {
    await loadPq();
    for (const before of ["no anchor", "n 0"] as const) {
      const s = setup(), key = { other: true };
      const start = () => companyCheckpoints({ db: s.ledger, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, now: s.now, otherLedger: async () => (key.other ? "another key" : null) });
      const rows = async (q: string) => (await s.sql.all(q, []).catch(() => [])).length;
      const written = async () => [await rows("SELECT 1 FROM engine_checkpoint_anchors WHERE n > 0"), await rows("SELECT 1 FROM engine_checkpoint_anchor_sigs"), await rows("SELECT 1 FROM engine_checkpoint_resets")];
      if (before === "n 0") {
        await companyCheckpoints({ db: openDb(":memory:"), sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, now: s.now, otherLedger: null });
        for (const q of ["UPDATE engine_checkpoint_anchors SET n = 0", "DELETE FROM engine_checkpoint_anchor_sigs", "DELETE FROM engine_checkpoint_resets"]) await s.sql.run(q, []);
      }
      await start();
      const cp = await start();
      audit(s.ledger, "treasury", "refund.paid", "r1", { amount: "5.00", origin: null }, s.now());
      expect(checkpointRefusal(s.ledger, "payment", s.now())).toBeNull();
      await cp.anchor();
      expect(await written(), before).toEqual([0, 0, 0]);
      key.other = false;
      await Promise.all([cp.anchor(), cp.anchor()]);
      expect(await written(), before).toEqual([1, 1, 1]);
      resetCheckpointMemory();
      expect((await start()).on).toBe(true);
      expect(checkpointRefusal(s.ledger, "payment", s.now())).toBeNull();
      expect(await written(), before).toEqual([1, 1, 1]);
    }
  });

  it("an owner's reset (n 0) or a deleted anchor, then a new anchor, then a restart: the company pays", async () => {
    await loadPq();
    for (const how of ["owner_reset", "anchor_missing"] as const) {
      const s = setup();
      const cp = await companyCheckpoints({ db: s.ledger, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now });
      for (const r of ["r1", "r2", "r3"]) { audit(s.ledger, "treasury", "refund.paid", r, { amount: "5.00", origin: null }, s.now()); expect(checkpointRefusal(s.ledger, "payment", s.now())).toBeNull(); }
      await cp.anchor();
      expect((await sigRow(s.sql))!.n).toBeGreaterThan(1);
      if (how === "owner_reset") await s.sql.run("UPDATE engine_checkpoint_anchors SET n = 0 WHERE tenant_id = ?", [T]);
      else { await s.sql.run("DELETE FROM engine_checkpoint_anchors WHERE tenant_id = ?", [T]); s.ledger.exec("DELETE FROM engine_audit_checkpoints"); }
      resetCheckpointMemory();
      const fresh = await companyCheckpoints({ db: s.ledger, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now });
      expect(fresh.on, how).toBe(true);
      audit(s.ledger, "treasury", "refund.paid", "r4", { amount: "5.00", origin: null }, s.now());
      expect(checkpointRefusal(s.ledger, "payment", s.now()), how).toBeNull();
      await fresh.anchor();
      const anchor = (await s.sql.first<{ n: number; checkpoint_id: string }>("SELECT n, checkpoint_id FROM engine_checkpoint_anchors WHERE tenant_id = ?", [T]))!;
      expect(await sigRow(s.sql), how).toMatchObject({ n: anchor.n, checkpoint_id: anchor.checkpoint_id });
      resetCheckpointMemory();
      const restarted = await companyCheckpoints({ db: s.ledger, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now });
      expect(restarted.on, how).toBe(true);
      audit(s.ledger, "treasury", "refund.paid", "r5", { amount: "5.00", origin: null }, s.now());
      expect(checkpointRefusal(s.ledger, "payment", s.now()), how).toBeNull();
    }
  });

  it("without the checkpoint secret, the ledger fails closed with the reason; never off in silence", async () => {
    const s = setup();
    const cp = await companyCheckpoints({ db: s.ledger, sql: s.sql, tenantId: T, secrets: {}, otherLedger: null, now: s.now });
    expect(cp.on).toBe(false);
    audit(s.ledger, "treasury", "refund.paid", "r1", { amount: "5.00", origin: null }, s.now());
    expect(checkpointRefusal(s.ledger, "payment", s.now())).toContain(KEY_NOT_SET);
    expect(checkpointRefusal(s.ledger, "key enrolment", s.now())).toContain("PURSER_CLOUD_CHECKPOINT_KEY is not set");
    expect(checkpointHealth(s.ledger, s.now())).toMatchObject({ state: "broken", words: expect.stringContaining("PURSER_CLOUD_CHECKPOINT_KEY is not set") });
  });

  it("signs a quiet ledger on the schedule: a checkpoint at least every hour while the engine is used or opened by the job", async () => {
    await loadPq();
    const s = setup();
    const cp = await companyCheckpoints({ db: s.ledger, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now });
    const count = () => (s.ledger.prepare("SELECT COUNT(*) AS n FROM engine_audit_checkpoints").get() as { n: number }).n;
    await cp.anchor();
    const first = count();
    await cp.anchor();
    expect(count()).toBe(first);
    s.later(CLOUD_CHECKPOINT_EVERY_MS);
    await cp.anchor();
    expect(count()).toBe(first + 1);
    expect((await sigRow(s.sql))!.n).toBeGreaterThanOrEqual(1);
    // The Worker's job: every engine company opened; one that refuses is counted, and the others go on.
    const db = sqliteSql();
    await db.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, closed_at TEXT); CREATE TABLE engine_companies (tenant_id TEXT PRIMARY KEY, first_at TEXT NOT NULL)");
    for (const [id, closed] of [["t_a", null], ["t_b", null], ["t_c", "2026-12-01"]] as const) {
      await db.run("INSERT INTO tenants (id, closed_at) VALUES (?, ?)", [id, closed]);
      await db.run("INSERT INTO engine_companies (tenant_id, first_at) VALUES (?, ?)", [id, "2026-12-01"]);
    }
    const r = await runScheduledCheckpoints(db, (t) => ({ status: async () => { if (t === "t_b") throw new Error("down"); return { audit_checkpoints: { state: "ok" } }; } }), { now: s.now() });
    expect(r).toMatchObject({ opened: ["t_a"], failed: ["t_b"], broken: [] });
  });
});

describe("Purser's anchor key in AWS KMS (B4)", { timeout: 60_000 }, () => {
  it("is the software default unless the owner picks one; a provider it does not know, or a key missing, is refused", async () => {
    expect(hybridSignerConfig({})).toBeNull();
    expect(hybridSignerConfig({ PURSER_SIGNER: "software" })).toBeNull();
    expect(() => hybridSignerConfig({ PURSER_SIGNER: "vault" })).toThrow(/not one of/);
    expect(() => hybridSignerConfig({ PURSER_SIGNER: "aws-kms", PURSER_SIGNER_ED25519_KEY: arn(1) })).toThrow(/PURSER_SIGNER_ML_DSA_KEY/);
    expect(await anchorSignerFrom({})).toBeNull();
    expect(await anchorSignerFrom({ PURSER_SIGNER: "aws-kms", PURSER_SIGNER_ED25519_KEY: arn(1), PURSER_SIGNER_ML_DSA_KEY: arn(2) })).toBeInstanceOf(Error);
    expect(String(await anchorSignerFrom({ PURSER_SIGNER: "pkcs11", PURSER_SIGNER_ED25519_KEY: "pkcs11:object=a", PURSER_SIGNER_ML_DSA_KEY: "pkcs11:object=b" }))).toMatch(/AWS KMS/);
  });

  it("signs each anchor in the KMS: Ed25519 and ML-DSA-65 there, checked here, and trusted at the next start", async () => {
    await loadPq();
    const { k, env, access } = kms();
    const signer = await anchorSignerFrom(env, access) as AnchorSigner;
    expect(signer).not.toBeInstanceOf(Error);
    expect(signer.signer).toBe(`aws-kms:${arn(1)}`);
    const s = setup();
    const cp = await companyCheckpoints({ db: s.ledger, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now, anchorSigner: signer });
    audit(s.ledger, "treasury", "refund.paid", "r1", { amount: "5.00", origin: null }, s.now());
    expect(checkpointRefusal(s.ledger, "payment", s.now())).toBeNull();
    await cp.anchor();
    const row = (await sigRow(s.sql))!;
    expect(row.signer).toBe(`aws-kms:${arn(1)}`);
    expect(row.public_key).toBe(Buffer.from(k.keys.get(arn(1))!.publicKey).toString("base64url"));
    expect(anchorSignatureValid(row, [signer])).toBe(true);
    // Two Sign calls per anchor (the first checkpoint's, then this one's): Ed25519 and ML-DSA-65, both in the KMS.
    const signs = k.requests.filter((r) => r.target === "TrentService.Sign");
    expect(signs.length).toBe(4);
    expect(signs.map((r) => r.body.MessageType).sort()).toEqual(["EXTERNAL_MU", "EXTERNAL_MU", "RAW", "RAW"]);
    // The next start trusts the KMS key's anchor.
    resetCheckpointMemory();
    expect((await companyCheckpoints({ db: s.ledger, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now, anchorSigner: signer })).on).toBe(true);
  });

  it("refuses a KMS that answers with another key, or a signature that does not verify; the ledger then fails closed", async () => {
    await loadPq();
    const { k, env, access } = kms();
    k.misbehave = "other-key";
    const r = await anchorSignerFrom({ ...env, PURSER_SIGNER_ED25519_SHA256: "0".repeat(64) }, access);
    expect(r).toBeInstanceOf(Error);
    const s = setup();
    const cp = await companyCheckpoints({ db: s.ledger, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now, anchorSigner: r as Error });
    expect(cp.on).toBe(false);
    expect(checkpointRefusal(s.ledger, "payment", s.now())).toMatch(/PURSER_SIGNER\) cannot be used/);
    // A KMS whose Sign answers a bad signature: the anchor is not moved, and nothing unsigned is written.
    const good = kms();
    const signer = await anchorSignerFrom(good.env, good.access) as AnchorSigner;
    const s2 = setup();
    const cp2 = await companyCheckpoints({ db: s2.ledger, sql: s2.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s2.now, anchorSigner: signer });
    const before = await sigRow(s2.sql);
    good.k.misbehave = "bad-signature";
    audit(s2.ledger, "treasury", "refund.paid", "r1", { amount: "5.00", origin: null }, s2.now());
    expect(checkpointRefusal(s2.ledger, "payment", s2.now())).toBeNull();
    await cp2.anchor();
    expect(await sigRow(s2.sql)).toEqual(before);
  });
});
