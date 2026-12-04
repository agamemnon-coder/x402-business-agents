// Signed audit checkpoints in the hosted engine (30 Nov; outside audit 1.4, docs/security.md): the runner's checkpointer
// (src/audit/checkpointer.ts) on a company's ledger in its Durable Object, set up here for that ledger
// (useHostedCheckpoints) instead of from the process's environment. The same checks then run where the runner runs
// them: before every payment, every policy change that loosens the policy and every key enrolment, refusing with
// audit_checkpoint_mismatch; GET /v1/engine says where they stand (audit_checkpoints).
//
//   the key     Ed25519, one per company: the 32-byte seed is HKDF-SHA256 over the Worker secret
//               PURSER_CLOUD_CHECKPOINT_KEY (its text without surrounding white space), salt "purser.cloud-checkpoint/v1",
//               info the company's id. One company's key signs nothing another company's engine accepts. The secret is
//               only in the Worker's env: never in D1, the object's storage or a log line.
//   hybrid      (30 Nov; docs/security/post-quantum.md) each checkpoint is signed with ML-DSA-65 (FIPS 204) as well,
//               its key derived from the same 32-byte seed (HKDF, info "purser/checkpoint/ml-dsa-65/v1"; src/audit/pq.ts):
//               no new secret. The ML-DSA-65 code is loaded here (a dynamic import), when a company's checkpoints are
//               set up, never on an ordinary request; it signs once per checkpoint, never per row.
//   trusted     that key's public half alone, derived from the secret here, never read from storage.
//   the store   the table engine_audit_checkpoints in the object's SQLite, next to the ledger. Whoever can write that
//               SQLite can change both, but cannot sign; what is left to them is cutting both back to an earlier signed
//               state, or deleting the checkpoints. Against that,
//   the anchor  the latest checkpoint's number and id in the cloud's D1 (engine_checkpoint_anchors), read when the
//               engine starts and written after each action that moved it: a store that no longer reaches it is refused.
//   rotation    PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS, the old secret: while the chain's active key is the old one, the
//               engine's start signs a checkpoint that hands the chain to the new key (as npm run verify-audit -- rotate).
//   a first one A company with no anchor and no checkpoint gets its first over the ledger as it stands, once its hash
//               chain verifies (switching the secret on, or a new company): trust on first use, so a row forged before
//               that is signed with the rest. An anchor the owner sets to n 0 in D1 starts
//               the company's checkpoints afresh the same way (a lost secret; docs/security/key-management.md).
//
// Without the secret: off for the company's ledger, exactly as before, whatever process.env holds (a Worker's bindings
// are copied into process.env under nodejs_compat, so the runner's PURSER_CHECKPOINT_KEY would otherwise be read there;
// that is also why the cloud's secret has a name of its own).
import { createPrivateKey, hkdfSync, randomUUID } from "node:crypto";
import { checkpointId, keyIdOf, parseCheckpoint, rawPublicKey, splitCheckpointFile, walkCheckpoints, type Checkpoint } from "../../../src/audit/checkpoint.js";
import { CheckpointConfigError, checkpointRefusal, signerForChain, useHostedCheckpoints, withPq, writeCheckpoint, type CheckpointSigner, type CheckpointStore } from "../../../src/audit/checkpointer.js";
import { loadPq } from "../../../src/audit/pq.js";
import type { DB } from "../../../src/db/open.js";
import { alarmRules } from "../../../src/lib/securityEvents.js";
import { logEvent } from "../log.js";
import { queueEvidence } from "../evidenceSink.js";
import { notify } from "../monitor.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "../ownerNotice.js";
import { recordSecurityEvent } from "../securityLog.js";
import type { Sql } from "../store.js";

/** A /try visitor's test company (cloud/src/try/start.ts TRY_PREFIX; not imported, to keep the engine free of /try). */
const TRY_TENANT_PREFIX = "t_try_";

export const CHECKPOINT_SECRET = "PURSER_CLOUD_CHECKPOINT_KEY";
export const CHECKPOINT_SECRET_PREVIOUS = "PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS";

/** The Worker secrets this reads (cloud/src/engine/hostWorker.ts HostEnv). */
export interface CheckpointSecrets { PURSER_CLOUD_CHECKPOINT_KEY?: string; PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS?: string }

const SALT = "purser.cloud-checkpoint/v1";
/** PKCS#8 for an Ed25519 private key, up to its 32-byte seed. */
const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");
/** As long as 32 random bytes in base64 at least (openssl rand -base64 32 gives 44 characters). */
const MIN_SECRET = 43;

const STORE_TABLE = "CREATE TABLE IF NOT EXISTS engine_audit_checkpoints (seq INTEGER PRIMARY KEY AUTOINCREMENT, line TEXT NOT NULL)";
const ANCHOR_TABLE = "CREATE TABLE IF NOT EXISTS engine_checkpoint_anchors (tenant_id TEXT PRIMARY KEY, n INTEGER NOT NULL, checkpoint_id TEXT NOT NULL, key_id TEXT NOT NULL, at TEXT NOT NULL)";
// Security review item 4 (30 Nov): as in cloud/migrations/0015_security_review.sql, for a database made before it.
const RESETS_TABLE = "CREATE TABLE IF NOT EXISTS engine_checkpoint_resets (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, reason TEXT NOT NULL, stored INTEGER NOT NULL, key_id TEXT NOT NULL, told_at TEXT, PRIMARY KEY (tenant_id, id))";
const KEYS_TABLE = "CREATE TABLE IF NOT EXISTS engine_checkpoint_keys (tenant_id TEXT NOT NULL, key_id TEXT NOT NULL, public_key TEXT NOT NULL, first_seen TEXT NOT NULL, PRIMARY KEY (tenant_id, key_id))";

/**
 * Why a company's checkpoints started afresh: first_use (no anchor and no checkpoint: switching the secret on, or a new
 * company), owner_reset (an anchor set to n 0 in D1), anchor_missing (no anchor while checkpoints are stored: what
 * guards against a store cut back was gone).
 */
export type CheckpointReset = "first_use" | "owner_reset" | "anchor_missing";
export interface ResetRow { at: string; reason: CheckpointReset; stored: number; key_id: string; told_at: string | null }

/** The company's starts afresh, newest last (GET /v1/engine audit_checkpoints.resets). */
export async function checkpointResets(sql: Sql, tenantId: string): Promise<ResetRow[]> {
  try { return await sql.all<ResetRow>("SELECT at, reason, stored, key_id, told_at FROM engine_checkpoint_resets WHERE tenant_id = ? ORDER BY at, rowid", [tenantId]); } catch { return []; }
}

/**
 * A start afresh is never silent (security review item 4): a row in D1, a critical security event (integrity.alarm in the
 * platform's log raises an alarm; audit.checkpoint_reset in the company's), and every owner told (./ownerNotice.ts).
 */
async function recordReset(sql: Sql, tenantId: string, r: { reason: CheckpointReset; stored: number; keyId: string }, now: Date, notice: Omit<OwnerNoticeEnv, "sql">): Promise<void> {
  const iso = now.toISOString();
  const id = `${iso}-${r.reason}-${randomUUID().slice(0, 8)}`;
  logEvent("error", "engine_checkpoints_restarted", { tenant: tenantId, reason: r.reason, stored: r.stored, key_id: r.keyId });
  try {
    await sql.exec(RESETS_TABLE);
    await sql.run("INSERT OR IGNORE INTO engine_checkpoint_resets (tenant_id, id, at, reason, stored, key_id, told_at) VALUES (?, ?, ?, ?, ?, ?, NULL)", [tenantId, id, iso, r.reason, r.stored, r.keyId]);
    // A /try visitor's new test company starts its checkpoints on every visit: recorded and told, but no alarm (v1.7.0;
    // it filled the live demo's alarm count). Any other start afresh, on any company, still raises one.
    const expected = r.reason === "first_use" && tenantId.startsWith(TRY_TENANT_PREFIX);
    await recordSecurityEvent(sql, { kind: "integrity.alarm", tenant: tenantId, actor: "purser", detail: { what: "audit_checkpoint_reset", reason: r.reason, stored: r.stored, key_id: r.keyId, ...(expected ? { alarm: "no: a /try company's first use is expected" } : {}) } }, now, expected ? [] : alarmRules(undefined));
    const told = await tellEveryOwner({ sql, ...notice }, tenantId, { kind: "audit.checkpoint_reset", actor: "purser", detail: { reason: r.reason, stored_checkpoints: String(r.stored), key_id: r.keyId }, hook: "security.audit_checkpoint_reset" }, now);
    if (told.event_id) await sql.run("UPDATE engine_checkpoint_resets SET told_at = ? WHERE tenant_id = ? AND id = ?", [iso, tenantId, id]);
  } catch (e) {
    logEvent("error", "engine_checkpoint_reset_not_recorded", { tenant: tenantId, reason: r.reason, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
  }
}

/**
 * Each key the company's chain uses, public by nature, for the customer to check its checkpoints (GET
 * /v1/audit/checkpoint-keys): the Ed25519 key and, a row of its own, the ML-DSA-65 key of its hybrid checkpoints.
 */
async function listKey(sql: Sql, tenantId: string, s: CheckpointSigner, now: Date): Promise<void> {
  try {
    await sql.exec(KEYS_TABLE);
    const keys: [string, string][] = [[s.keyId, s.publicKey], ...(s.pq ? [[s.pq.keyId, s.pq.publicKey] as [string, string]] : [])];
    for (const [id, pub] of keys) {
      await sql.run("INSERT OR IGNORE INTO engine_checkpoint_keys (tenant_id, key_id, public_key, first_seen) VALUES (?, ?, ?, ?)", [tenantId, id, pub, now.toISOString()]);
    }
  } catch (e) {
    logEvent("warn", "engine_checkpoint_key_not_listed", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
  }
}

/**
 * The company's checkpoint key, derived from the secret and its id, with its ML-DSA-65 half (derived from the same seed;
 * the ML-DSA-65 code must be loaded: loadPq). Throws CheckpointConfigError on a secret too weak to be one (naming the
 * setting, never its value), or without the ML-DSA-65 code.
 */
export function companyCheckpointKey(secret: string, tenantId: string, name: string = CHECKPOINT_SECRET): CheckpointSigner {
  const text = secret.trim();
  if (text.length < MIN_SECRET || !/^[A-Za-z0-9+/=_-]+$/.test(text)) {
    throw new CheckpointConfigError(`${name} is not a checkpoint secret: it must be at least ${MIN_SECRET} characters of base64 or hex (openssl rand -base64 32)`);
  }
  const seed = Buffer.from(hkdfSync("sha256", Buffer.from(text, "utf8"), SALT, tenantId, 32));
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: "der", type: "pkcs8" });
  const publicKey = rawPublicKey(key);
  return withPq({ key, publicKey, keyId: keyIdOf(publicKey) });
}

/** The checkpoints as lines of a table in the ledger's own SQLite, written through the ledger's handle (so inside its transactions). */
function tableStore(db: DB, id: string): CheckpointStore {
  db.exec(STORE_TABLE);
  return {
    id, path: null,
    read: () => (db.prepare("SELECT line FROM engine_audit_checkpoints ORDER BY seq").all() as { line: string }[]).map((r) => `${r.line}\n`).join(""),
    append: (text) => { for (const line of splitCheckpointFile(text)) db.prepare("INSERT INTO engine_audit_checkpoints (line) VALUES (?)").run(line); },
  };
}

export interface CompanyCheckpoints {
  on: boolean;
  /** Puts the latest checkpoint written since the last call into D1 (never a lower one); a failure is logged, not thrown. */
  anchor(): Promise<void>;
}

const OFF: CompanyCheckpoints = { on: false, anchor: async () => undefined };

/** Sets the company's checkpoints up on its ledger, as the Worker's secrets say; call before the engine writes to it. */
/**
 * `notice`: how owners are told and the witness reached (the Worker's fetch, the alert e-mail provider): each new
 * checkpoint goes to the company's signed webhook as audit.checkpoint, and a start afresh to every owner.
 */
export async function companyCheckpoints(a: { db: DB; sql: Sql; tenantId: string; secrets: CheckpointSecrets; now?: () => Date; notice?: Omit<OwnerNoticeEnv, "sql"> }): Promise<CompanyCheckpoints> {
  const { db, sql, tenantId } = a;
  const now = a.now ?? (() => new Date());
  if (!a.secrets.PURSER_CLOUD_CHECKPOINT_KEY) {
    useHostedCheckpoints(db, { signer: null, off: `off: ${CHECKPOINT_SECRET} is not set, so this company's audit log is hash-chained but not checkpointed` });
    return OFF;
  }
  let signer: CheckpointSigner;
  let previous: CheckpointSigner | null;
  // The ML-DSA-65 code, here and only here: evaluated once per isolate, when a company's checkpoints are set up.
  await loadPq();
  try {
    signer = companyCheckpointKey(a.secrets.PURSER_CLOUD_CHECKPOINT_KEY, tenantId);
    previous = a.secrets.PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS ? companyCheckpointKey(a.secrets.PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS, tenantId, CHECKPOINT_SECRET_PREVIOUS) : null;
  } catch (e) {
    useHostedCheckpoints(db, { signer: null, error: (e as Error).message });
    return OFF;
  }

  await sql.exec(ANCHOR_TABLE);
  const kept = await sql.first<{ n: number; checkpoint_id: string }>("SELECT n, checkpoint_id FROM engine_checkpoint_anchors WHERE tenant_id = ?", [tenantId]);
  // An id of its own per start: what an earlier start in this isolate remembered of the store is not taken for it;
  // the anchor is what carries over.
  const store = tableStore(db, `do:${tenantId}:${randomUUID()}`);
  let latest: Checkpoint | null = null;
  /** Checkpoints written since they were last published to the company's webhook. */
  const unpublished: Checkpoint[] = [];
  let anchoredN = kept?.n ?? 0;
  const known = kept && kept.n > 0 ? { n: kept.n, id: kept.checkpoint_id } : null;
  const use = (s: CheckpointSigner, trusted: string[]) => useHostedCheckpoints(db, { signer: s, store, trusted, known, onWrite: (w) => { latest = w[w.length - 1] ?? latest; unpublished.push(...w); } });
  const notice = a.notice ?? {};
  // 4 Dec: the ML-DSA half at the chain's suite (a chain keeps its own; a new or reset one takes the crypto-agility
  // list's: src/audit/checkpointer.ts signerForChain), so the keys listed are the ones that sign.
  try {
    const chainText = kept && kept.n === 0 ? "" : store.read();
    signer = signerForChain(signer, chainText);
    if (previous) previous = signerForChain(previous, chainText);
  } catch (e) {
    useHostedCheckpoints(db, { signer: null, error: (e as Error).message });
    return OFF;
  }
  await listKey(sql, tenantId, signer, now());
  if (previous) await listKey(sql, tenantId, previous, now());

  // Every start afresh is told (security review item 4): which one, and how many checkpoints were stored before it.
  const storedBefore = splitCheckpointFile(store.read()).length;
  const reset: CheckpointReset | null = kept && kept.n === 0 ? "owner_reset" : !kept ? (storedBefore ? "anchor_missing" : "first_use") : null;
  if (reset) await recordReset(sql, tenantId, { reason: reset, stored: storedBefore, keyId: signer.keyId }, now(), notice);
  if (kept && kept.n === 0) {
    // The owner's fresh start (a lost secret): the stored checkpoints go, and the first is signed over the ledger below.
    db.prepare("DELETE FROM engine_audit_checkpoints").run();
  }
  use(signer, [signer.publicKey]);
  if (store.read() === "" && (!kept || kept.n === 0)) {
    // Trust on first use: the rows already there, money rows from before included, as their hash chain vouches for them.
    const first = writeCheckpoint(db, { init: true, acceptTail: true, now: now() });
    if (!first.ok) logEvent("error", "engine_checkpoint_first_refused", { tenant: tenantId, reason: first.reason });
  } else if (previous) {
    const walk = walkCheckpoints(splitCheckpointFile(store.read()).map(parseCheckpoint), [previous.publicKey, signer.publicKey]);
    if (walk.state.active === previous.publicKey) {
      use(previous, [previous.publicKey]);
      const refused = checkpointRefusal(db, "checkpoint key rotation", now());
      const rotated = refused ? null : writeCheckpoint(db, { rotateTo: signer.key, now: now() });
      if (!rotated?.ok) logEvent("error", "engine_checkpoint_rotation_refused", { tenant: tenantId, reason: refused ?? rotated?.reason ?? "" });
      else logEvent("info", "engine_checkpoint_key_rotated", { tenant: tenantId, from: previous.keyId, to: signer.keyId });
      use(signer, [signer.publicKey]);
    }
  }

  const cp: CompanyCheckpoints = {
    on: true,
    anchor: async () => {
      // The outside witness (security review item 4): each new checkpoint to the company's signed webhook, so the customer
      // keeps a copy no writer of Purser's storage can change. A webhook that does not answer misses it; the next carries
      // prev, so a gap shows.
      for (const cp of unpublished.splice(0)) {
        try {
          const data = { n: String(cp.n), entries: String(cp.entries), head: cp.head, checkpoint_id: checkpointId(cp), prev: cp.prev, ts: cp.ts, key_id: cp.key_id, public_key: cp.public_key, sig: cp.sig,
            ...(cp.sig_scheme ? { sig_scheme: cp.sig_scheme, pq_public_key: cp.pq_public_key!, pq_sig: cp.pq_sig! } : {}),
            ...(cp.rotate_to ? { rotate_to_key_id: cp.rotate_to.key_id, rotate_to_public_key: cp.rotate_to.public_key, ...(cp.rotate_to.pq_public_key ? { rotate_to_pq_public_key: cp.rotate_to.pq_public_key } : {}) } : {}) };
          // The company's evidence sink too (../evidenceSink.ts): queued in D1 here, written to the bucket by the Worker.
          await queueEvidence(sql, tenantId, "audit.checkpoint", data.checkpoint_id, cp.ts, data);
          await notify(sql, tenantId, "audit.checkpoint", data, now(), notice.outbound, notice.retryDelayMs);
        } catch (e) {
          logEvent("warn", "engine_checkpoint_not_published", { tenant: tenantId, n: cp.n, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
        }
      }
      const at: Checkpoint | null = latest;
      if (!at || at.n <= anchoredN) return;
      try {
        await sql.run(`INSERT INTO engine_checkpoint_anchors (tenant_id, n, checkpoint_id, key_id, at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(tenant_id) DO UPDATE SET n = excluded.n, checkpoint_id = excluded.checkpoint_id, key_id = excluded.key_id, at = excluded.at WHERE excluded.n > engine_checkpoint_anchors.n`,
        [tenantId, at.n, checkpointId(at), at.key_id, now().toISOString()]);
        anchoredN = Math.max(anchoredN, at.n);
      } catch (e) {
        logEvent("warn", "engine_checkpoint_anchor_failed", { tenant: tenantId, n: at.n, error: e instanceof Error ? e.message : String(e) });
      }
    },
  };
  await cp.anchor();
  return cp;
}

/** Each action of the engine, then the anchor brought up to the checkpoints it wrote. Off: the engine as it was. */
export function anchoring<T extends object>(api: T, cp: CompanyCheckpoints): T {
  if (!cp.on) return api;
  const out: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(api)) {
    out[name] = typeof f === "function"
      ? async (...args: unknown[]) => { try { return await (f as (...x: unknown[]) => unknown)(...args); } finally { await cp.anchor(); } }
      : f;
  }
  return out as T;
}
