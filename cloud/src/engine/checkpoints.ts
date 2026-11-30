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
import { CheckpointConfigError, checkpointRefusal, useHostedCheckpoints, writeCheckpoint, type CheckpointSigner, type CheckpointStore } from "../../../src/audit/checkpointer.js";
import type { DB } from "../../../src/db/open.js";
import { logEvent } from "../log.js";
import type { Sql } from "../store.js";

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

/** The company's checkpoint key, derived from the secret and its id. Throws CheckpointConfigError on a secret too weak to be one (naming the setting, never its value). */
export function companyCheckpointKey(secret: string, tenantId: string, name: string = CHECKPOINT_SECRET): CheckpointSigner {
  const text = secret.trim();
  if (text.length < MIN_SECRET || !/^[A-Za-z0-9+/=_-]+$/.test(text)) {
    throw new CheckpointConfigError(`${name} is not a checkpoint secret: it must be at least ${MIN_SECRET} characters of base64 or hex (openssl rand -base64 32)`);
  }
  const seed = Buffer.from(hkdfSync("sha256", Buffer.from(text, "utf8"), SALT, tenantId, 32));
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: "der", type: "pkcs8" });
  const publicKey = rawPublicKey(key);
  return { key, publicKey, keyId: keyIdOf(publicKey) };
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
export async function companyCheckpoints(a: { db: DB; sql: Sql; tenantId: string; secrets: CheckpointSecrets; now?: () => Date }): Promise<CompanyCheckpoints> {
  const { db, sql, tenantId } = a;
  const now = a.now ?? (() => new Date());
  if (!a.secrets.PURSER_CLOUD_CHECKPOINT_KEY) {
    useHostedCheckpoints(db, { signer: null, off: `off: ${CHECKPOINT_SECRET} is not set, so this company's audit log is hash-chained but not checkpointed` });
    return OFF;
  }
  let signer: CheckpointSigner;
  let previous: CheckpointSigner | null;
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
  let anchoredN = kept?.n ?? 0;
  const known = kept && kept.n > 0 ? { n: kept.n, id: kept.checkpoint_id } : null;
  const use = (s: CheckpointSigner, trusted: string[]) => useHostedCheckpoints(db, { signer: s, store, trusted, known, onWrite: (w) => { latest = w[w.length - 1] ?? latest; } });

  if (kept && kept.n === 0) {
    // The owner's fresh start (a lost secret): the stored checkpoints go, and the first is signed over the ledger below.
    db.prepare("DELETE FROM engine_audit_checkpoints").run();
    logEvent("warn", "engine_checkpoints_restarted", { tenant: tenantId });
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
