// The ML-DSA half of the company's key log, approval log, exports and security checkpoints from a secret of its own
// (P03-012; PURSER_CLOUD_CHECKPOINT_PQ_KEY, as the audit checkpoints' already: test/cloud-checkpoint-two-secrets.test.ts).
// Refusals: whoever holds the first secret alone makes no head, export or checkpoint that counts; nothing goes back to the
// derived key; a chain is never handed to a key its last one did not name. Not set: all as it was. Test values, not secrets.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { companyApprovalLog } from "../cloud/src/approvallog/setup.js";
import { companyKeyLog } from "../cloud/src/keylog/setup.js";
import { companyPublicKeys, companySigner, companyVerifyKeys, useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { makeSecurityCheckpoint, verifySecurityCheckpoints } from "../cloud/src/securityCheckpoints.js";
import { jcs } from "@metalntwx/metal-pay/mandates";
import { createHash } from "node:crypto";
import { APPROVAL_LOG_SALT } from "../src/approvallog/log.js";
import { loadPq } from "../src/audit/pq.js";
import { compositeSigner, publicOf, verifyComposite } from "../src/crypto/compositeSig.js";
import { openDb, type DB } from "../src/db/open.js";
import { handOverHolds, headRefusal, keyLogSigner, signTreeHead, type KeyLogSigner } from "../src/keylog/head.js";
import { verifiedKeyLog } from "../src/keylog/log.js";
import { testPasskey } from "./support/signedApproval.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

const ONE = "test-only-cloud-secret-the-first-0123456789ABCDEFabcdef", TWO = "test-only-ml-dsa-secret-of-its-own-0123456789ABCDEF", NEXT = "test-only-ml-dsa-secret-of-its-own-the-next-one-98765";
const NOW = new Date("2026-12-26T10:00:00Z"), at = (min: number) => new Date(NOW.getTime() + min * 60_000);
let c: TestCloud, T: string;
beforeEach(async () => { await loadPq(); useCloudPqSecret(null); c = testCloud(); T = (await c.tenant("two-secrets")).id; });
afterEach(() => { useCloudPqSecret(null); c.close(); });

describe.each(["key log", "approval log"] as const)("the %s", (which) => {
  const salt = which === "key log" ? undefined : APPROVAL_LOG_SALT, table = which === "key log" ? "keylog_heads" : "approval_log_heads";
  type Secrets = { secret: string; pqSecret?: string; pqPreviousSecret?: string };
  const open = (db: DB, s: Secrets) => (which === "key log" ? companyKeyLog : companyApprovalLog)({ db, sql: c.env.sql, tenantId: T, otherLedger: null, now: () => NOW, ...s });
  const head = (db: DB) => JSON.parse((db.prepare(`SELECT head_json AS j FROM ${table} WHERE tenant_id = ? ORDER BY size DESC LIMIT 1`).get(T) as { j: string }).j) as { key_id: string; pq_key_id: string; size: number; root: string };
  const signer = (pq?: string): KeyLogSigner => keyLogSigner(ONE, T, undefined, salt, pq ? { secret: pq } : undefined);
  async function begun(s: Secrets) {
    const db = openDb(":memory:"); db.pragma("foreign_keys = OFF");
    testPasskey(db, "CFO", NOW);
    if (which === "approval log") db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, challenge, status, created_at, expires_at) VALUES ('P-1', 'supplier_payment', '{}', ?, 'x', 'PENDING', ?, ?)").run("a".repeat(64), NOW.toISOString(), at(60).toISOString());
    return { db, log: await open(db, s) };
  }

  it("not set: the derived key, as before; set: the ML-DSA half is its own, and the first secret alone does not give it", async () => {
    expect(signer().pqPublicKey).toBe(keyLogSigner(ONE, T, undefined, salt).pqPublicKey);
    expect(signer(TWO).publicKey).toBe(signer().publicKey);
    expect(signer(TWO).pqPublicKey).not.toBe(signer().pqPublicKey);
    expect(signer(TWO).logId).toBe(signer().logId);
    expect(keyLogSigner(ONE, "t_another0001", undefined, salt, { secret: TWO }).pqPublicKey).not.toBe(signer(TWO).pqPublicKey);
    for (const bad of [ONE, "short"]) expect(() => keyLogSigner(ONE, T, undefined, salt, { secret: bad })).toThrow(/PQ_KEY/);
  });

  if (which === "key log") {
    it("a log begun with the derived key is handed over once, signed by the key before, and never back", async () => {
      const { db, log } = await begun({ secret: ONE });
      expect(log.on).toBe(true);
      expect(head(db).pq_key_id).toBe(signer().pq.keyId);
      expect((await open(db, { secret: ONE, pqSecret: TWO })).on).toBe(true);
      expect([head(db).key_id, head(db).pq_key_id]).toEqual([signer().keyId, signer(TWO).pq.keyId]);
      expect(verifiedKeyLog(db)?.ok).toBe(true);
      const moved = head(db);
      expect(JSON.parse((await c.env.sql.first<{ j: string }>("SELECT head_json AS j FROM keylog_anchors WHERE tenant_id = ?", [T]))!.j)).toEqual(moved);
      // Somebody with the first secret and the database puts a head of the derived key back: it is not handed over again.
      const forged = signTreeHead({ ...signer(), logId: signer().logId }, moved.size, moved.root, NOW.toISOString());
      db.prepare("UPDATE keylog_heads SET head_json = ? WHERE tenant_id = ?").run(JSON.stringify(forged), T);
      await open(db, { secret: ONE, pqSecret: TWO });
      expect(verifiedKeyLog(db)?.ok).toBe(false);
      expect(head(db).pq_key_id).toBe(signer().pq.keyId);
      db.prepare("UPDATE keylog_heads SET head_json = ? WHERE tenant_id = ?").run(JSON.stringify(moved), T);
      // The second secret taken away: the log does not stand on the derived key.
      await open(db, { secret: ONE });
      expect(verifiedKeyLog(db)?.ok).toBe(false);
      // Changed for the next one, with the one before beside it: handed over again; without it, refused.
      await open(db, { secret: ONE, pqSecret: NEXT });
      expect(verifiedKeyLog(db)?.ok).toBe(false);
      await open(db, { secret: ONE, pqSecret: NEXT, pqPreviousSecret: TWO });
      expect(verifiedKeyLog(db)?.ok).toBe(true);
      expect(head(db).pq_key_id).toBe(signer(NEXT).pq.keyId);
    });

    it("who pinned the keys before is shown the new ones, signed by both of the old; no other key's word counts", () => {
      const old = signer(), next = signer(TWO), h = { size: 3, root: "ab".repeat(32) };
      const said = handOverHolds.sign(old, next, h, NOW.toISOString());
      expect(handOverHolds.refusal(said, old, old.logId)).toBeNull();
      expect(said.to).toEqual({ ed25519: next.publicKey, ml_dsa_65: next.pqPublicKey });
      expect(handOverHolds.refusal(said, next, old.logId)).not.toBeNull();
      expect(handOverHolds.refusal({ ...said, to: { ...said.to, ml_dsa_65: signer(NEXT).pqPublicKey } }, old, old.logId)).not.toBeNull();
      expect(handOverHolds.refusal({ ...said, pq_sig: handOverHolds.sign(next, next, h, NOW.toISOString()).pq_sig }, old, old.logId)).not.toBeNull();
      expect(headRefusal(said, old, old.logId)).not.toBeNull();
    });
  }
});

describe("the exports' key", () => {
  const enc = new TextEncoder().encode("a manifest");
  it("not set: one secret, as before. Set: another ML-DSA half for exports and security checkpoints; what the key before signed still verifies, and it signs the hand-over", () => {
    useCloudPqSecret(ONE);
    const was = companySigner(T, "exportManifest")!, hook = companySigner(T, "webhook")!, before = companyPublicKeys(T);
    expect([before.previous, before.hand_over]).toEqual([null, null]);
    useCloudPqSecret(ONE, null, TWO);
    const now = companySigner(T, "exportManifest")!, keys = companyPublicKeys(T);
    expect(now.ed25519).toBe(was.ed25519);
    expect(now.ml_dsa_65).not.toBe(was.ml_dsa_65);
    expect(companySigner(T, "webhook")!.ml_dsa_65).toBe(hook.ml_dsa_65);
    expect(keys.export_manifest).toEqual(publicOf(now));
    expect(keys.previous!.export_manifest).toEqual(publicOf(was));
    const over = keys.hand_over!.export_manifest!;
    expect(verifyComposite("keyHandOver", new TextEncoder().encode(jcs(over.statement as never)), publicOf(was), over.signature).ok).toBe(true);
    expect(over.statement).toMatchObject({ tenant_id: T, purpose: "exportManifest", from: was.key_id, to: publicOf(now) });
    // Whoever holds the first secret alone makes no signature that verifies with the new key.
    expect(verifyComposite("exportManifest", enc, publicOf(now), was.sign("exportManifest", enc)).ok).toBe(false);
    expect(companyVerifyKeys(T, "exportManifest").map((k) => k.key_id)).toEqual([now.key_id, was.key_id]);
    // One value for both, or a short one: no key at all, never the weaker one.
    for (const bad of [ONE, "short"]) { useCloudPqSecret(ONE, null, bad); expect(companySigner(T, "exportManifest")).toBeNull(); expect(companySigner(T, "webhook")).not.toBeNull(); }
  });
});

describe("the security checkpoints", () => {
  let n = 0;
  const happens = () => c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, 'test.event', 'u', '{}')", [T, `se_t_${++n}`, NOW.toISOString()]);
  const make = async (min: number) => { await happens(); return makeSecurityCheckpoint(c.env.sql, T, at(min), { force: true }); };
  const last = async () => JSON.parse((await c.env.sql.first<{ s: string }>("SELECT statement AS s FROM security_checkpoints WHERE tenant_id = ? ORDER BY n DESC LIMIT 1", [T]))!.s) as { n: number; id: string; prev: string; events: number; head: string; at: string; signer: { key_id: string }; rotate_to?: { key_id: string } };
  const key = () => companySigner(T, "securityCheckpoint")!;

  it("a chain begun with the derived key names the new one once, signed by both present keys, and goes on under it", async () => {
    useCloudPqSecret(ONE);
    await make(1); await make(2);
    const was = key().key_id;
    useCloudPqSecret(ONE, null, TWO);
    expect((await verifySecurityCheckpoints(c.env.sql, T)).state).toBe("ok");
    expect((await make(3)).made).toBe(true);
    expect(await last()).toMatchObject({ n: 4, signer: { key_id: key().key_id } });
    const rows = (await c.env.sql.all<{ s: string }>("SELECT statement AS s FROM security_checkpoints WHERE tenant_id = ? ORDER BY n", [T])).map((r) => JSON.parse(r.s) as { signer: { key_id: string }; rotate_to?: { key_id: string } });
    expect(rows.map((r) => [r.signer.key_id === was, r.rotate_to?.key_id ?? null])).toEqual([[true, null], [true, null], [true, key().key_id], [false, null]]);
    expect((await make(4)).made).toBe(true);
    expect(await verifySecurityCheckpoints(c.env.sql, T)).toMatchObject({ ok: true, state: "ok", checkpoints: 5 });
    // Not set any more: nothing is signed with the derived key after that.
    useCloudPqSecret(ONE);
    expect(await verifySecurityCheckpoints(c.env.sql, T)).toMatchObject({ ok: false, problem: { code: "not_own_key" } });
    expect(await make(5)).toMatchObject({ made: false, reason: "refused" });
  });

  it("refuses: a checkpoint of the key before after the hand-over, or of any key the hand-over did not name", async () => {
    useCloudPqSecret(ONE);
    await make(1);
    const derived = key();
    useCloudPqSecret(ONE, null, TWO);
    await make(2);
    const good = await last(), v = await verifySecurityCheckpoints(c.env.sql, T);
    expect(v.ok).toBe(true);
    // The first secret and the database are in somebody's hands: one more checkpoint, signed with the derived key.
    for (const s of [derived, compositeSigner(new Uint8Array(32).fill(9))]) {
      const st = { schema: "purser.security-events-checkpoint/v1", tenant_id: T, n: good.n + 1, prev: v.latest!.id, events: v.latest!.events, head: v.latest!.head, at: at(9).toISOString(), sig_scheme: "ed25519+ml-dsa-65", signer: publicOf(s) };
      const bytes = new TextEncoder().encode(jcs(st as never)), sig = s.sign("securityCheckpoint", bytes), id = createHash("sha256").update(bytes).digest("hex");
      await c.env.sql.run("INSERT INTO security_checkpoints (tenant_id, n, id, at, events, head, statement, sig_ed25519, sig_ml_dsa_65, key_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [T, st.n, id, st.at, st.events, st.head, new TextDecoder().decode(bytes), sig.ed25519, sig.ml_dsa_65, s.key_id]);
      expect(await verifySecurityCheckpoints(c.env.sql, T)).toMatchObject({ ok: false, problem: { n: st.n, code: "not_handed_over" } });
      await c.env.sql.run("DELETE FROM security_checkpoints WHERE tenant_id = ? AND n = ?", [T, st.n]);
    }
    // The second secret changed: with the one before beside it, handed over again.
    useCloudPqSecret(ONE, null, NEXT);
    expect(await make(10)).toMatchObject({ made: false, reason: "refused" });
    useCloudPqSecret(ONE, null, NEXT, TWO);
    expect((await make(11)).made).toBe(true);
    expect(await verifySecurityCheckpoints(c.env.sql, T)).toMatchObject({ ok: true });
  });
});
