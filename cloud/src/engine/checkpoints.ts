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
//   two secrets PURSER_CLOUD_CHECKPOINT_PQ_KEY (26 Dec), optional: the ML-DSA half's own, made apart from the Ed25519
//               half's, so one leaked secret does not forge both signatures (CHECKPOINT_PQ_SECRET below).
//   rotation    PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS, the old secret: while the chain's active key is the old one, the
//               engine's start signs a checkpoint that hands the chain to the new key (as npm run verify-audit -- rotate).
//   each year  (25 Dec; docs/security/key-rotation.md) by itself: at the first start after the key has signed for
//               ROTATE_AFTER_DAYS, the same kind of checkpoint hands the chain to the company's next key, derived from the
//               same secret with its number (keyOfYear). Which key signs, and since when, is read from the chain itself,
//               so nothing about it is stored elsewhere. It limits what one signing key signs; it is no answer to a
//               stolen secret, from which every one of them derives: that is the rotation above.
//   a first one A company with no anchor and no checkpoint gets its first over the ledger as it stands, once its hash
//               chain verifies (switching the secret on, or a new company): trust on first use, so a row forged before
//               that is signed with the rest. An anchor the owner sets to n 0 in D1 starts
//               the company's checkpoints afresh the same way (a lost secret; docs/security/key-management.md).
//
//   not accepted (24 Dec): an engine whose company key is not accepted (./companyKeyKept.ts) may hold another company's
//               ledger. Its checkpoints stay in its own storage: no start afresh is recorded or told, nothing is
//               published and no anchor is written to D1 until the key is accepted, or the right engine, put back, would
//               find an anchor it never made and refuse every payment.
//
// Without the secret (since 5 Dec 2026, controls L1): FAIL CLOSED and visibly, never off in silence. The company's
// ledger takes no payment, no loosening policy change and no key enrolment (each refused with the reason), GET /v1/engine
// says audit_checkpoints.state "broken" with the words "PURSER_CLOUD_CHECKPOINT_KEY is not set", GET /v1/health's
// integrity.ok is false, and the Worker logs it. Whatever process.env holds is never read for it (a Worker's bindings
// are copied into process.env under nodejs_compat, so the runner's PURSER_CHECKPOINT_KEY would otherwise be read there;
// that is also why the cloud's secret has a name of its own).
//
//   on a schedule (5 Dec, L1): beside the checkpoint after every money row, each company's chain gets a checkpoint at
//               least every CLOUD_CHECKPOINT_EVERY_MS whenever its engine is used, and the Worker's scheduled job opens
//               every company's engine (../checkpointSchedule.ts runScheduledCheckpoints) so a quiet company is signed on that schedule too.
//   signed anchors (5 Dec, L1): the anchor kept in D1 is a signed statement (purser.checkpoint-anchor/v1: the company,
//               n, the checkpoint's id and key, the time), Ed25519 + ML-DSA-65, by the company's checkpoint key or, when
//               the owner chose one, by Purser's anchor key in a KMS (B4: PURSER_SIGNER, src/crypto/signer/fromConfig.ts).
//               An anchor in D1 whose signature is missing or does not verify is refused at the engine's start (fail
//               closed): a writer of D1 alone cannot move the anchor to another checkpoint. It can still set n 0 or
//               delete the row: the chain then starts afresh (owner_reset, anchor_missing), which is never silent (a
//               critical security event, every owner told) but is not refused. The signed statement is published with
//               each anchor to the company's evidence sink and signed webhook (audit.anchor).
//   ML-DSA-65 in Cloud KMS (10 Dec; P04-006, X-PLAN-004): with the Worker var PURSER_GCP_KMS_ML_DSA_KEY (a Cloud KMS
//               key version) and the Worker secret PURSER_GCP_KMS_CREDENTIALS (a service account's JSON key), the
//               anchor's ML-DSA-65 half is made in Google Cloud KMS (src/crypto/signer/googleKmsSigner.ts), its public
//               key refused unless it is the one pinned in docs/security/kms-public-keys.json; the Ed25519 half stays
//               the company's checkpoint key. The anchor row's signer names the KMS key version that signed it
//               ("gcp-kms:projects/.../cryptoKeyVersions/<n>"). Neither set: the local key signs, as before.
//   fail closed (10 Dec): a KMS anchor signer that cannot be opened, or that does not sign an anchor, holds the company's
//               ledger (payments, loosening policy changes and key enrolments refused) until it signs again. A local
//               key never signs in its place.
import { createHash, createPrivateKey, createPublicKey, hkdfSync, randomUUID, sign as edSign, verify as edVerify } from "node:crypto";
import { checkpointId, INTENT_SCHEMA, keyIdOf, parseCheckpoint, signatureValid, rawPublicKey, splitCheckpointFile, walkCheckpoints, type Checkpoint } from "../../../src/audit/checkpoint.js";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { loadPq, mlDsaKeyLevel, pqSign, pqVerify } from "../../../src/audit/pq.js";
import { hybridPublicKeys, hybridSignerConfig, openHybridSigner, signHybrid, type HybridSigner, type SignerAccess } from "../../../src/crypto/signer/fromConfig.js";
import { GCP_KMS_CREDENTIALS_ENV, googleKmsConfig, openGoogleKmsSigner } from "../../../src/crypto/signer/googleKmsSigner.js";
import { serviceAccountAccessToken } from "../../../src/crypto/signer/googleServiceAccount.js";
import { parseKmsPins, type KmsPins, type KmsSigner } from "../../../src/crypto/signer/kmsSigner.js";
import KMS_PINS from "../../../docs/security/kms-public-keys.json" with { type: "json" };
import { CheckpointConfigError, checkpointRefusal, signerForChain, useHostedCheckpoints, withPq, writeCheckpoint, type CheckpointSigner, type CheckpointStore } from "../../../src/audit/checkpointer.js";
import type { DB } from "../../../src/db/open.js";
import { DAY_MS, POLICIES } from "../../../src/crypto/rotation/policy.js";
import { alarmRules } from "../../../src/lib/securityEvents.js";
import { logEvent } from "../log.js";
import { queueEvidence } from "../evidenceSink.js";
import { notify } from "../monitor.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "../ownerNotice.js";
import { recordFinding, recordSecurityEvent } from "../securityLog.js";
import type { Sql } from "../store.js";
import type { OtherLedger } from "./heldAtOpen.js";

/** A /try visitor's test company (cloud/src/try/start.ts TRY_PREFIX; not imported, to keep the engine free of /try). */
const TRY_TENANT_PREFIX = "t_try_";

export const CHECKPOINT_SECRET = "PURSER_CLOUD_CHECKPOINT_KEY";
export const CHECKPOINT_SECRET_PREVIOUS = "PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS";

/**
 * The secret of the ML-DSA half alone (P03-012, 26 Dec 2026): made apart from the one above, so one leaked secret no longer
 * makes both signatures. Not set: that half is derived from the Ed25519 key, as before. Set: a chain begun so hands itself
 * over once, by a checkpoint its present keys sign, and never goes back to the derived key.
 */
export const CHECKPOINT_PQ_SECRET = "PURSER_CLOUD_CHECKPOINT_PQ_KEY";
export const CHECKPOINT_PQ_SECRET_PREVIOUS = "PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS";

/** The Worker secrets this reads (cloud/src/engine/hostWorker.ts HostEnv). */
export interface CheckpointSecrets { PURSER_CLOUD_CHECKPOINT_KEY?: string; PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS?: string; PURSER_CLOUD_CHECKPOINT_PQ_KEY?: string; PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS?: string }
/** Of an environment, these alone: what a host hands to companyCheckpoints. */
export const checkpointSecretsOf = (e: CheckpointSecrets): CheckpointSecrets => ({ PURSER_CLOUD_CHECKPOINT_KEY: e.PURSER_CLOUD_CHECKPOINT_KEY, PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS: e.PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS, PURSER_CLOUD_CHECKPOINT_PQ_KEY: e.PURSER_CLOUD_CHECKPOINT_PQ_KEY, PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS: e.PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS });

const SALT = "purser.cloud-checkpoint/v1";
const PQ_SALT = "purser.cloud-checkpoint-pq/v1";
/** PKCS#8 for an Ed25519 private key, up to its 32-byte seed. */
const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");
/** As long as 32 random bytes in base64 at least (openssl rand -base64 32 gives 44 characters). */
const MIN_SECRET = 43;

const STORE_TABLE = "CREATE TABLE IF NOT EXISTS engine_audit_checkpoints (seq INTEGER PRIMARY KEY AUTOINCREMENT, line TEXT NOT NULL)";
const ANCHOR_TABLE = "CREATE TABLE IF NOT EXISTS engine_checkpoint_anchors (tenant_id TEXT PRIMARY KEY, n INTEGER NOT NULL, checkpoint_id TEXT NOT NULL, key_id TEXT NOT NULL, at TEXT NOT NULL)";
// Security review item 4 (30 Nov): as in cloud/migrations/0015_security_review.sql, for a database made before it.
const RESETS_TABLE = "CREATE TABLE IF NOT EXISTS engine_checkpoint_resets (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, reason TEXT NOT NULL, stored INTEGER NOT NULL, key_id TEXT NOT NULL, told_at TEXT, PRIMARY KEY (tenant_id, id))";
/** The signed statement of each company's latest anchor (5 Dec, L1): one row per company, replaced as the anchor moves. */
const ANCHOR_SIGS_TABLE = "CREATE TABLE IF NOT EXISTS engine_checkpoint_anchor_sigs (tenant_id TEXT PRIMARY KEY, n INTEGER NOT NULL, checkpoint_id TEXT NOT NULL, statement TEXT NOT NULL, signer TEXT NOT NULL, public_key TEXT NOT NULL, pq_public_key TEXT NOT NULL, sig TEXT NOT NULL, pq_sig TEXT NOT NULL, at TEXT NOT NULL)";
/** The schema of an anchor statement (its ML-DSA-65 half is signed under the checkpoint context; the schema tells it apart). */
export const ANCHOR_SCHEMA = "purser.checkpoint-anchor/v1";
/** At least one checkpoint this often while a company's engine is used, and from the Worker's scheduled job. */
export const CLOUD_CHECKPOINT_EVERY_MS = 60 * 60_000;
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
    // Nor a company in its first two days (28 Dec 2026): every new pilot's first engine starts them. An older one with no
    // checkpoint and no anchor lost both, and rings.
    const born = r.reason === "first_use" ? (await sql.first<{ created_at: string }>("SELECT created_at FROM tenants WHERE id = ?", [tenantId]).catch(() => null))?.created_at : undefined;
    const expected = r.reason === "first_use" && (tenantId.startsWith(TRY_TENANT_PREFIX) || (!!born && now.getTime() - Date.parse(born) < 2 * 86_400_000));
    await recordSecurityEvent(sql, { kind: "integrity.alarm", tenant: tenantId, actor: "purser", detail: { what: "audit_checkpoint_reset", reason: r.reason, stored: r.stored, key_id: r.keyId, ...(expected ? { alarm: "no: a new company's first use is expected" } : {}) } }, now, expected ? [] : alarmRules(undefined));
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
  return withPq(edKeyOf(secret, tenantId, name, 0));
}

function secretText(secret: string, name: string): string {
  const text = secret.trim();
  if (text.length < MIN_SECRET || !/^[A-Za-z0-9+/=_-]+$/.test(text)) {
    throw new CheckpointConfigError(`${name} is not a checkpoint secret: it must be at least ${MIN_SECRET} characters of base64 or hex (openssl rand -base64 32)`);
  }
  return text;
}

/** The secrets of the ML-DSA half, checked: each a secret of its own, none of them one of the Ed25519 half's. */
function pqSecretsOf(s: CheckpointSecrets): { now: string | null; before: string | null } {
  const ed = [s.PURSER_CLOUD_CHECKPOINT_KEY, s.PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS].map((x) => x?.trim()).filter(Boolean);
  const read = (v: string | undefined, name: string): string | null => {
    if (!v) return null;
    const text = secretText(v, name);
    if (ed.includes(text)) throw new CheckpointConfigError(`${name} is the same as the Ed25519 half's secret: the two must be made apart, or one leak gives both signatures`);
    return text;
  };
  const now = read(s.PURSER_CLOUD_CHECKPOINT_PQ_KEY, CHECKPOINT_PQ_SECRET), before = read(s.PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS, CHECKPOINT_PQ_SECRET_PREVIOUS);
  if (now !== null && now === before) throw new CheckpointConfigError(`${CHECKPOINT_PQ_SECRET_PREVIOUS} is ${CHECKPOINT_PQ_SECRET} itself: the previous one is the one from before`);
  return { now, before };
}
/** The seed of a company's own ML-DSA key, beside its Ed25519 key of the same year. */
const pqSeedOf = (secret: string, tenantId: string, year: number): Uint8Array => new Uint8Array(hkdfSync("sha256", Buffer.from(secret, "utf8"), PQ_SALT, `year/${year}/${tenantId}`, 32));

/** The company's Ed25519 half alone: its first key (0), or the one of a later year. */
function edKeyOf(secret: string, tenantId: string, name: string, year: number): Omit<CheckpointSigner, "pq"> {
  const text = secretText(secret, name);
  const seed = Buffer.from(hkdfSync("sha256", Buffer.from(text, "utf8"), SALT, year === 0 ? tenantId : `year/${year}/${tenantId}`, 32));
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: "der", type: "pkcs8" });
  const publicKey = rawPublicKey(key);
  return { key, publicKey, keyId: keyIdOf(publicKey) };
}

/** A checkpoint key signs this long, then hands the chain to the next (the rotation policy's year less its lead). */
export const ROTATE_AFTER_DAYS = POLICIES.checkpoint.maxAgeDays - POLICIES.checkpoint.leadDays;
/** How many of a company's keys are looked through for the one that signs: a year each. */
const MAX_YEARS = 64;

/** Which keys the company's chain is under: the one that signs from now on, and the one that hands it over (or did last). */
interface ChainKeys { signer: Omit<CheckpointSigner, "pq">; previous: Omit<CheckpointSigner, "pq"> | null; /** The change of the year is due: `previous` signs still and hands over to `signer`. */ yearly: boolean; /** The ML-DSA half moves to a secret of its own (or to the next one). */ apart: boolean }

/**
 * From the stored chain, whose lines are only a pointer here: a key is taken only when this deployment's secrets derive
 * it, and the chain is verified in full under it before anything is signed (checkpointRefusal). A key a chain retired
 * never signs in it again.
 */
function keysOfChain(db: DB, tenantId: string, secrets: { now: string; before: string | null; pq: { now: string | null; before: string | null }; /** The owner's fresh start: the stored chain is over. */ reset: boolean }, now: Date): ChainKeys {
  const line = (where: string, order: string) => {
    const l = (db.prepare(`SELECT line FROM engine_audit_checkpoints WHERE line NOT LIKE '%"${INTENT_SCHEMA}"%' ${where} ORDER BY seq ${order} LIMIT 1`).get() as { line: string } | undefined)?.line;
    const c = l === undefined ? null : parseCheckpoint(l);
    return c && typeof c === "object" && c.v !== INTENT_SCHEMA ? c as Checkpoint : null;
  };
  const handOvers = (db.prepare("SELECT line FROM engine_audit_checkpoints WHERE line LIKE '%\"rotate_to\"%' ORDER BY seq").all() as { line: string }[])
    .map((x) => parseCheckpoint(x.line)).filter((c): c is Checkpoint => typeof c === "object" && c.v !== INTENT_SCHEMA && !!(c as Checkpoint).rotate_to);
  const retired = new Set(handOvers.map((c) => c.public_key));
  const find = (publicKey: string) => {
    for (const [secret, name] of [[secrets.now, CHECKPOINT_SECRET], ...(secrets.before ? [[secrets.before, CHECKPOINT_SECRET_PREVIOUS]] : [])] as [string, string][]) {
      for (let year = 0; year < MAX_YEARS; year++) {
        const key = edKeyOf(secret, tenantId, name, year);
        if (key.publicKey === publicKey) return { key, year, current: secret === secrets.now };
      }
    }
    return null;
  };
  /** The Ed25519 key of a year with this deployment's ML-DSA seed beside it, where one is set. */
  const withSeed = (k: Omit<CheckpointSigner, "pq">, year: number, secret = secrets.pq.now) => (secret ? { ...k, pqSeed: pqSeedOf(secret, tenantId, year) } : k);
  const from = (year: number) => {
    for (let y = year; y < MAX_YEARS; y++) { const k = edKeyOf(secrets.now, tenantId, CHECKPOINT_SECRET, y); if (!retired.has(k.publicKey)) return withSeed(k, y); }
    throw new CheckpointConfigError(`this company's chain has used every key ${CHECKPOINT_SECRET} gives it: set a new secret, with this one as ${CHECKPOINT_SECRET_PREVIOUS}`);
  };
  const first = () => ({ signer: withSeed(edKeyOf(secrets.now, tenantId, CHECKPOINT_SECRET, 0), 0), previous: secrets.before ? edKeyOf(secrets.before, tenantId, CHECKPOINT_SECRET_PREVIOUS, 0) : null, yearly: false, apart: false });
  const last = line("", "DESC");
  if (!last) return first();
  const active = find(last.rotate_to?.public_key ?? last.public_key);
  // No key of this deployment signs this chain: as before, the check of it says so and refuses.
  if (!active) return first();
  // The ML-DSA key the chain is under: from this deployment's own secret for it, from the one before, or the derived one.
  const under = (k: { key: Omit<CheckpointSigner, "pq">; year: number }, chainPq: string | undefined) => {
    const level = mlDsaKeyLevel(chainPq), own = withSeed(k.key, k.year);
    // A chain without an ML-DSA half yet: as set.
    if (level === null) return own;
    return [own, ...(secrets.pq.before ? [withSeed(k.key, k.year, secrets.pq.before)] : []), k.key].find((x) => withPq(x, level).pq!.publicKey === chainPq) ?? null;
  };
  const own = under(active, undefined)!, found = under(active, last.rotate_to ? last.rotate_to.pq_public_key : last.pq_public_key);
  if (!found && !secrets.reset) throw new CheckpointConfigError(`this company's checkpoints are signed with an ML-DSA key made from a secret that is not here: set ${CHECKPOINT_PQ_SECRET} to the value it had (as ${CHECKPOINT_PQ_SECRET_PREVIOUS} while it is being changed). A chain never goes back to the key derived from the Ed25519 one`);
  const present = found ?? own;
  // Under the secret before: it hands over to the new secret's first key.
  if (!active.current) return { signer: from(0), previous: present, yearly: false, apart: false };
  // The ML-DSA half gets a secret of its own: one hand-over to the next key pair, signed by both present keys.
  if (secrets.pq.now && present.pqSeed?.toString() !== own.pqSeed?.toString()) return { signer: from(active.year + 1), previous: present, yearly: false, apart: true };
  const handed = handOvers.at(-1);
  const since = Date.parse((handed ?? line("", "ASC"))?.ts ?? "");
  if (now.getTime() - since >= ROTATE_AFTER_DAYS * DAY_MS) return { signer: from(active.year + 1), previous: present, yearly: true, apart: false };
  // The key before still verifies the anchor it signed last, when the hand-over stopped before the new one was kept.
  const gone = handed ? find(handed.public_key) : null;
  return { signer: present, apart: false, previous: (gone && handed ? under(gone, handed.pq_public_key) ?? gone.key : undefined) ?? (secrets.before ? edKeyOf(secrets.before, tenantId, CHECKPOINT_SECRET_PREVIOUS, 0) : null), yearly: false };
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

/** Who signs a company's anchors: the company's own checkpoint key (software, the default), or Purser's anchor key in a KMS (B4). */
export interface AnchorSigner {
  signer: string;
  publicKey: string;
  pqPublicKey: string;
  sign(statement: string): Promise<{ sig: string; pq_sig: string }>;
}

/** The company's checkpoint key as its anchor signer (Ed25519 and its ML-DSA-65 half). */
export function softwareAnchorSigner(s: CheckpointSigner): AnchorSigner {
  if (!s.pq) throw new CheckpointConfigError("an anchor is signed hybrid: the checkpoint key has no ML-DSA half");
  const pq = s.pq;
  return {
    signer: `software:${s.keyId}`, publicKey: s.publicKey, pqPublicKey: pq.publicKey,
    sign: async (statement) => ({ sig: edSignB64(statement, s), pq_sig: pqSign("checkpoint", statement, pq) }),
  };
}
const edSignB64 = (statement: string, s: CheckpointSigner): string => edSign(null, Buffer.from(statement, "utf8"), s.key).toString("base64url");

/** Whether an anchor signer is a single ML-DSA-65 KMS key (src/crypto/signer/kmsSigner.ts). */
const isKmsSigner = (x: AnchorSigner | KmsSigner): x is KmsSigner => "keyVersion" in x;

const utf8 = new TextEncoder();
const CHECKPOINT_CONTEXT = utf8.encode("purser.checkpoint/v1");

/**
 * The company's checkpoint key for the Ed25519 half and an ML-DSA-65 key in a KMS for the post-quantum half (10 Dec):
 * the anchor's signer names the KMS key version ("gcp-kms:projects/.../cryptoKeyVersions/<n>").
 */
export function kmsPqAnchorSigner(s: CheckpointSigner, kms: KmsSigner): AnchorSigner {
  return {
    signer: kms.signer, publicKey: s.publicKey, pqPublicKey: Buffer.from(kms.publicKey).toString("base64url"),
    sign: async (statement) => {
      const pq = await kms.sign(utf8.encode(statement), CHECKPOINT_CONTEXT);
      return { sig: edSignB64(statement, s), pq_sig: Buffer.from(pq.signature).toString("base64url") };
    },
  };
}

/** Purser's anchor key in a KMS or an HSM (src/crypto/signer/fromConfig.ts), as an anchor signer. */
export function kmsAnchorSigner(h: HybridSigner): AnchorSigner {
  const keys = hybridPublicKeys(h);
  return { signer: `${h.provider}:${h.ed25519.keyId}`, publicKey: keys.ed25519, pqPublicKey: keys.ml_dsa_65, sign: (statement) => signHybrid(h, statement, "purser.checkpoint/v1") };
}

/** The statement an anchor signs: canonical JSON (RFC 8785). */
export function anchorStatement(a: { tenantId: string; n: number; checkpointId: string; keyId: string; at: string }): string {
  return jcs({ v: ANCHOR_SCHEMA, tenant: a.tenantId, n: a.n, checkpoint_id: a.checkpointId, key_id: a.keyId, at: a.at } as unknown as Json);
}

/**
 * A trusted anchor key pair: the Ed25519 key, and the ML-DSA-65 key itself or (a KMS key, 10 Dec) the SHA-256 of any
 * ML-DSA-65 key the committed manifest pins, so an anchor signed by an earlier pinned key version still verifies.
 */
export type TrustedAnchor = { publicKey: string; pqPublicKey: string } | { publicKey: string; pqPublicKeySha256: readonly string[] };

/** Whether a stored anchor signature verifies under one of the trusted (Ed25519, ML-DSA-65) key pairs, both halves. */
export function anchorSignatureValid(row: { statement: string; public_key: string; pq_public_key: string; sig: string; pq_sig: string }, trusted: TrustedAnchor[]): boolean {
  const pqSha = (): string => createHash("sha256").update(Buffer.from(row.pq_public_key, "base64url")).digest("hex");
  if (!trusted.some((t) => t.publicKey === row.public_key && ("pqPublicKey" in t ? t.pqPublicKey === row.pq_public_key : t.pqPublicKeySha256.includes(pqSha())))) return false;
  try {
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: row.public_key }, format: "jwk" });
    if (!edVerify(null, Buffer.from(row.statement, "utf8"), key, Buffer.from(row.sig, "base64url"))) return false;
  } catch { return false; }
  return pqVerify("checkpoint", row.statement, row.pq_sig, row.pq_public_key) === true;
}

export interface CompanyCheckpoints {
  on: boolean;
  /** Puts the latest checkpoint written since the last call into D1 (never a lower one); a failure is logged, not thrown. */
  anchor(): Promise<void>;
}

const OFF: CompanyCheckpoints = { on: false, anchor: async () => undefined };

/** The reason a company's ledger refuses while the checkpoint secret is not set (fail closed, L1). */
export const KEY_NOT_SET = `${CHECKPOINT_SECRET} is not set: this company's audit log cannot be signed, so payments, loosening policy changes and key enrolments are refused until the owner sets it (fail closed)`;

/** Sets the company's checkpoints up on its ledger, as the Worker's secrets say; call before the engine writes to it. */
/**
 * `notice`: how owners are told and the witness reached (the Worker's fetch, the alert e-mail provider): each new
 * checkpoint goes to the company's signed webhook as audit.checkpoint, and a start afresh to every owner.
 */
/**
 * `anchorSigner`: Purser's anchor key in a KMS (B4), opened by the host; absent, the company's own checkpoint key signs
 * its anchors; an Error, the configured one could not be opened, and the company's ledger fails closed with its words.
 */
export async function companyCheckpoints(a: { db: DB; sql: Sql; tenantId: string; secrets: CheckpointSecrets; otherLedger: OtherLedger | null; now?: () => Date; notice?: Omit<OwnerNoticeEnv, "sql">; anchorSigner?: AnchorSigner | KmsSigner | Error | null }): Promise<CompanyCheckpoints> {
  const { db, sql, tenantId } = a;
  const now = a.now ?? (() => new Date());
  if (!a.secrets.PURSER_CLOUD_CHECKPOINT_KEY) {
    // Fail closed, visibly (L1, 5 Dec): the gates refuse with these words, GET /v1/engine says broken, the log says why.
    logEvent("error", "engine_checkpoint_key_not_set", { tenant: tenantId });
    useHostedCheckpoints(db, { signer: null, error: KEY_NOT_SET });
    return OFF;
  }
  if (a.anchorSigner instanceof Error) {
    logEvent("error", "engine_anchor_signer_unavailable", { tenant: tenantId, error: a.anchorSigner.message.slice(0, 200) });
    useHostedCheckpoints(db, { signer: null, error: `the anchor signer configured (${GCP_KMS_CREDENTIALS_ENV} or PURSER_SIGNER) cannot be used: ${a.anchorSigner.message.slice(0, 200)}; payments, loosening policy changes and key enrolments are refused until it can (fail closed; no local key signs in its place)` });
    return OFF;
  }
  await sql.exec(ANCHOR_TABLE);
  const kept = await sql.first<{ n: number; checkpoint_id: string }>("SELECT n, checkpoint_id FROM engine_checkpoint_anchors WHERE tenant_id = ?", [tenantId]);
  let signer: CheckpointSigner;
  let previous: CheckpointSigner | null;
  let yearly: boolean, apart: boolean;
  // The ML-DSA-65 code, here and only here: evaluated once per isolate, when a company's checkpoints are set up.
  await loadPq();
  try {
    db.exec(STORE_TABLE);
    const keys = keysOfChain(db, tenantId, { now: a.secrets.PURSER_CLOUD_CHECKPOINT_KEY, before: a.secrets.PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS || null, pq: pqSecretsOf(a.secrets), reset: kept?.n === 0 }, now());
    signer = withPq(keys.signer);
    previous = keys.previous ? withPq(keys.previous) : null;
    ({ yearly, apart } = keys);
  } catch (e) {
    useHostedCheckpoints(db, { signer: null, error: (e as Error).message });
    return OFF;
  }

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
  // The key of the next year is listed once the chain is under it (below): refused, it never signs.
  if (!yearly && !apart) await listKey(sql, tenantId, signer, now());
  if (previous) await listKey(sql, tenantId, previous, now());

  // The anchor's signer (L1, B4) and the keys an anchor in D1 is trusted under: the company's checkpoint key (and the
  // previous one during a rotation), and Purser's anchor key in a KMS when the owner chose one.
  let anchorSigner: AnchorSigner;
  const trustedAnchors: TrustedAnchor[] = [];
  // An anchor signer outside this Worker (a KMS): when it does not sign, the ledger is held (fail closed), never signed locally.
  const external = !!a.anchorSigner;
  const anchorSignerFor = (s: CheckpointSigner, kms: KmsSigner | null): AnchorSigner => (kms ? kmsPqAnchorSigner(s, kms) : (a.anchorSigner as AnchorSigner | null | undefined) ?? softwareAnchorSigner(s));
  try {
    const own = softwareAnchorSigner(signer);
    const kms = a.anchorSigner && isKmsSigner(a.anchorSigner) ? a.anchorSigner : null;
    anchorSigner = anchorSignerFor(signer, kms);
    trustedAnchors.push({ publicKey: own.publicKey, pqPublicKey: own.pqPublicKey }, { publicKey: anchorSigner.publicKey, pqPublicKey: anchorSigner.pqPublicKey });
    if (previous) {
      const p = softwareAnchorSigner(previous);
      trustedAnchors.push({ publicKey: p.publicKey, pqPublicKey: p.pqPublicKey });
    }
    // An anchor whose ML-DSA-65 half a KMS key made, under any version the manifest pins (the configured signer's, or the
    // committed manifest's when the owner went back to the local key): verification needs the public key only. During a
    // rotation of the checkpoint secret, beside the old Ed25519 key too.
    const pinned = [...new Set([...(kms?.trustedPublicKeySha256 ?? []), ...committedPqPins()])];
    if (pinned.length) for (const ed of [own.publicKey, ...(previous ? [previous.publicKey] : [])]) trustedAnchors.push({ publicKey: ed, pqPublicKeySha256: pinned });
  } catch (e) {
    useHostedCheckpoints(db, { signer: null, error: (e as Error).message });
    return OFF;
  }
  // An anchor in D1 (n above 0: n 0 is the owner's documented fresh start) must carry its signed statement, for that
  // very n and checkpoint, verifying under a trusted key: else whoever wrote D1 moved it, and the ledger fails closed.
  if (kept && kept.n > 0) {
    await sql.exec(ANCHOR_SIGS_TABLE);
    let row = await sql.first<{ n: number; checkpoint_id: string; statement: string; public_key: string; pq_public_key: string; sig: string; pq_sig: string }>(
      "SELECT n, checkpoint_id, statement, public_key, pq_public_key, sig, pq_sig FROM engine_checkpoint_anchor_sigs WHERE tenant_id = ?", [tenantId]);
    let fine: boolean;
    // An anchor kept before anchors were signed (5 Dec): no statement yet. Signed once, here, only when it names a
    // checkpoint the stored chain holds, whose signature verifies under this deployment's checkpoint key (or the previous
    // one during a rotation); then it is as if it had been signed when it was written. Anything else fails closed.
    if (!row) {
      const edKeys = [signer.publicKey, ...(previous ? [previous.publicKey] : [])];
      const held = splitCheckpointFile(store.read()).map(parseCheckpoint).find((x): x is Checkpoint =>
        typeof x === "object" && x.v !== INTENT_SCHEMA && x.n === kept.n && checkpointId(x as Checkpoint) === kept.checkpoint_id);
      if (held && edKeys.includes(held.public_key) && signatureValid(held)) {
        const iso = now().toISOString();
        const statement = anchorStatement({ tenantId, n: kept.n, checkpointId: kept.checkpoint_id, keyId: held.key_id, at: iso });
        try {
          const signed = await anchorSigner.sign(statement);
          await sql.run(`INSERT INTO engine_checkpoint_anchor_sigs (tenant_id, n, checkpoint_id, statement, signer, public_key, pq_public_key, sig, pq_sig, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(tenant_id) DO NOTHING`, [tenantId, kept.n, kept.checkpoint_id, statement, anchorSigner.signer, anchorSigner.publicKey, anchorSigner.pqPublicKey, signed.sig, signed.pq_sig, iso]);
          logEvent("info", "engine_checkpoint_anchor_signed_once", { tenant: tenantId, n: kept.n });
        } catch (e) {
          logEvent("error", "engine_checkpoint_anchor_not_signed", { tenant: tenantId, n: kept.n, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
        }
        row = await sql.first<typeof row & object>("SELECT n, checkpoint_id, statement, public_key, pq_public_key, sig, pq_sig FROM engine_checkpoint_anchor_sigs WHERE tenant_id = ?", [tenantId]);
      }
    }
    try {
      const st = row ? JSON.parse(row.statement) as { v?: unknown; tenant?: unknown; n?: unknown; checkpoint_id?: unknown } : null;
      fine = !!row && !!st && st.v === ANCHOR_SCHEMA && st.tenant === tenantId && st.n === kept.n && st.checkpoint_id === kept.checkpoint_id && row.n === kept.n && row.checkpoint_id === kept.checkpoint_id && anchorSignatureValid(row, trustedAnchors);
    } catch { fine = false; }
    if (!fine) {
      logEvent("error", "engine_checkpoint_anchor_unsigned", { tenant: tenantId, n: kept.n });
      // A standing finding (22 Dec 2026): raised when it first appears and once a day after; any change in the anchor or
      // its signature is a new finding. The ledger stays closed (OFF, below) on every start, raised or not.
      await recordFinding(sql, { tenant: tenantId, what: "audit_anchor_unsigned", key: { n: kept.n, checkpoint_id: kept.checkpoint_id, sig_checkpoint: row?.checkpoint_id ?? null, sig_n: row?.n ?? null, sig_key: row?.public_key ?? null, sig: row?.sig ?? null },
        event: { kind: "integrity.alarm", tenant: tenantId, actor: "purser", detail: { what: "audit_anchor_unsigned", n: kept.n } } }, now(), alarmRules(undefined));
      useHostedCheckpoints(db, { signer: null, error: `the audit anchor kept for this company (checkpoint ${kept.n}) carries no signature this deployment's keys verify: it was written outside Purser, or signed by a key no longer configured (during a rotation, set PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS); payments, loosening policy changes and key enrolments are refused until a person has checked it (npm run verify-audit)` });
      return OFF;
    }
  }

  // Every start afresh is told (security review item 4): which one, and how many checkpoints were stored before it.
  const storedBefore = splitCheckpointFile(store.read()).length;
  let reset: CheckpointReset | null = kept && kept.n === 0 ? "owner_reset" : !kept ? (storedBefore ? "anchor_missing" : "first_use") : null;
  // Once, before the first anchor after it, and only by an engine whose key is accepted.
  let telling: Promise<void> | null = null;
  const tellReset = (): Promise<void> => telling ??= (async () => {
    if (!reset) return;
    // A start afresh drops the old anchor's signed statement too: the next anchor (n from 1 again) writes its own.
    await sql.exec(ANCHOR_SIGS_TABLE);
    await sql.run("DELETE FROM engine_checkpoint_anchor_sigs WHERE tenant_id = ?", [tenantId]);
    await recordReset(sql, tenantId, { reason: reset, stored: storedBefore, keyId: signer.keyId }, now(), notice);
    reset = null;
  })().finally(() => { telling = null; });
  if (reset && !await a.otherLedger?.()) await tellReset();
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
      const rotated = refused ? null : writeCheckpoint(db, { rotateTo: signer.key, ...(signer.pqSeed ? { rotateToPqSeed: signer.pqSeed } : {}), now: now() });
      if (!rotated?.ok) {
        logEvent("error", "engine_checkpoint_rotation_refused", { tenant: tenantId, yearly, reason: refused ?? rotated?.reason ?? "" });
        // The yearly change did not happen: the key that signs goes on, and it is tried again at the next start.
        if (yearly || apart) { signer = previous; anchorSigner = anchorSignerFor(signer, a.anchorSigner && isKmsSigner(a.anchorSigner) ? a.anchorSigner : null); }
      } else {
        logEvent("info", "engine_checkpoint_key_rotated", { tenant: tenantId, from: previous.keyId, to: signer.keyId, yearly });
        // In the company's own security log too: which key signs its audit log from now on, and why it changed.
        await recordSecurityEvent(sql, { kind: "key.created", tenant: tenantId, actor: "purser", detail: { what: "audit_checkpoint_key", key_id: signer.keyId, introduced_by: previous.keyId, why: yearly ? "a year of use" : apart ? "its ML-DSA half got a secret of its own" : "the secret was changed" } }, now());
      }
      use(signer, [signer.publicKey]);
    }
  }
  if (yearly || apart) await listKey(sql, tenantId, signer, now());

  /** Set while an external anchor signer has not signed the latest checkpoint's anchor: the ledger refuses (fail closed). */
  let held = false;
  const cp: CompanyCheckpoints = {
    on: true,
    anchor: async () => {
      // On a schedule (L1, 5 Dec): a checkpoint at least every CLOUD_CHECKPOINT_EVERY_MS, even over a quiet ledger, so
      // the company's latest signed state is never older than that while its engine is used (or opened by the job).
      // While held, only the pending anchor is tried again.
      if (!held && !db.inTransaction) {
        // The newest checkpoint (intents are lines too; a line that does not parse counts as none).
        const parsed = splitCheckpointFile(store.read()).map(parseCheckpoint);
        const last = [...parsed].reverse().find((x): x is Checkpoint => typeof x === "object" && x.v !== INTENT_SCHEMA);
        if (!last || !(now().getTime() - Date.parse(last.ts) < CLOUD_CHECKPOINT_EVERY_MS)) {
          const w = writeCheckpoint(db, { now: now() });
          if (!w.ok) logEvent("error", "engine_checkpoint_scheduled_refused", { tenant: tenantId, reason: w.reason.slice(0, 200) });
        }
      }
      // Something for D1 or the webhook, and the ledger may be another company's: it waits.
      if ((reset || unpublished.length || (latest && latest.n > anchoredN)) && await a.otherLedger?.()) return;
      try { await tellReset(); } catch (e) {
        logEvent("error", "engine_checkpoint_reset_not_recorded", { tenant: tenantId, reason: String(reset), error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
        return;
      }
      // The outside witness (security review item 4): each new checkpoint to the company's signed webhook, so the customer
      // keeps a copy no writer of Purser's storage can change. A webhook that does not answer misses it; the next carries
      // prev, so a gap shows.
      for (const cp of held ? [] : unpublished.splice(0)) {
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
      const iso = now().toISOString();
      const statement = anchorStatement({ tenantId, n: at.n, checkpointId: checkpointId(at), keyId: at.key_id, at: iso });
      let signed: { sig: string; pq_sig: string };
      try {
        signed = await anchorSigner.sign(statement);
      } catch (e) {
        // Not signed, not moved: the anchor stays at the last signed one (still a valid floor), and the log says why.
        logEvent("error", "engine_checkpoint_anchor_not_signed", { tenant: tenantId, n: at.n, signer: anchorSigner.signer, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
        if (external && !held) {
          // A KMS that does not sign (unreachable, refusing, or answering with another key): hold the ledger until it does.
          held = true;
          useHostedCheckpoints(db, { signer: null, error: `the anchor signer in the KMS (${anchorSigner.signer.slice(0, 160)}) did not sign checkpoint ${at.n}'s anchor: payments, loosening policy changes and key enrolments are refused until it signs again (fail closed; no local key signs in its place)` });
          logEvent("error", "engine_checkpoints_held", { tenant: tenantId, n: at.n, signer: anchorSigner.signer });
        }
        return;
      }
      try {
        await sql.exec(ANCHOR_SIGS_TABLE);
        // The anchor and its signed statement in one batch: neither moves without the other.
        await sql.batch([
          { sql: `INSERT INTO engine_checkpoint_anchors (tenant_id, n, checkpoint_id, key_id, at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(tenant_id) DO UPDATE SET n = excluded.n, checkpoint_id = excluded.checkpoint_id, key_id = excluded.key_id, at = excluded.at WHERE excluded.n > engine_checkpoint_anchors.n`,
          params: [tenantId, at.n, checkpointId(at), at.key_id, iso] },
          { sql: `INSERT INTO engine_checkpoint_anchor_sigs (tenant_id, n, checkpoint_id, statement, signer, public_key, pq_public_key, sig, pq_sig, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(tenant_id) DO UPDATE SET n = excluded.n, checkpoint_id = excluded.checkpoint_id, statement = excluded.statement, signer = excluded.signer, public_key = excluded.public_key,
            pq_public_key = excluded.pq_public_key, sig = excluded.sig, pq_sig = excluded.pq_sig, at = excluded.at
          WHERE (SELECT n FROM engine_checkpoint_anchors WHERE tenant_id = excluded.tenant_id) = excluded.n
            AND (SELECT checkpoint_id FROM engine_checkpoint_anchors WHERE tenant_id = excluded.tenant_id) = excluded.checkpoint_id`,
          params: [tenantId, at.n, checkpointId(at), statement, anchorSigner.signer, anchorSigner.publicKey, anchorSigner.pqPublicKey, signed.sig, signed.pq_sig, iso] },
        ]);
        anchoredN = Math.max(anchoredN, at.n);
        if (held) {
          held = false;
          use(signer, [signer.publicKey]);
          logEvent("info", "engine_checkpoints_released", { tenant: tenantId, n: at.n, signer: anchorSigner.signer });
        }
      } catch (e) {
        logEvent("warn", "engine_checkpoint_anchor_failed", { tenant: tenantId, n: at.n, error: e instanceof Error ? e.message : String(e) });
        return;
      }
      // The signed anchor, published (L1): to the company's evidence sink and its signed webhook, as each checkpoint is.
      try {
        const data = { statement, signer: anchorSigner.signer, public_key: anchorSigner.publicKey, pq_public_key: anchorSigner.pqPublicKey, sig: signed.sig, pq_sig: signed.pq_sig };
        await queueEvidence(sql, tenantId, "audit.anchor", `${at.n}`, iso, data);
        await notify(sql, tenantId, "audit.anchor", data, now(), notice.outbound, notice.retryDelayMs);
      } catch (e) {
        logEvent("warn", "engine_checkpoint_anchor_not_published", { tenant: tenantId, n: at.n, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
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

/** The Worker secrets and vars that choose Purser's anchor key in a KMS (B4; src/crypto/signer/fromConfig.ts). */
export interface AnchorSignerEnv {
  PURSER_SIGNER?: string; PURSER_SIGNER_ED25519_KEY?: string; PURSER_SIGNER_ML_DSA_KEY?: string;
  PURSER_SIGNER_ED25519_SHA256?: string; PURSER_SIGNER_ML_DSA_SHA256?: string;
  /** Purser's own IAM principal for its anchor keys: allowed kms:GetPublicKey and kms:Sign on those two keys only. */
  PURSER_SIGNER_AWS_ACCESS_KEY_ID?: string; PURSER_SIGNER_AWS_SECRET_ACCESS_KEY?: string;
  /** The Cloud KMS key version of the anchor's ML-DSA-65 half (a Worker var: a name, not a secret; 10 Dec). */
  PURSER_GCP_KMS_ML_DSA_KEY?: string;
  /** The service account's JSON key that may ask Cloud KMS to sign with that key (a Worker secret: never logged). */
  PURSER_GCP_KMS_CREDENTIALS?: string;
}

let anchorCache: { spec: string; signer: AnchorSigner } | null = null;
let kmsCache: { spec: string; signer: KmsSigner } | null = null;

/** The committed pin manifest, as the Worker was built with it. */
const COMMITTED_PINS: unknown = KMS_PINS;
/** The SHA-256 of every ML-DSA-65 key the committed manifest pins for the anchors; none when it does not parse. */
function committedPqPins(): string[] {
  try { return parseKmsPins(COMMITTED_PINS).keys.filter((k) => k.purpose === "checkpoint-anchor").map((k) => k.public_key_sha256); } catch { return []; }
}

/**
 * Purser's anchor key in a KMS, as the Worker's env chooses it (B4): null for the software default (each company's own
 * checkpoint key signs its anchors), the signer when it opened, or the Error that keeps it from being used (a company's
 * ledger then fails closed). In a Worker: the hybrid pair in AWS KMS (PURSER_SIGNER=aws-kms), or since 10 Dec the
 * ML-DSA-65 half alone in Google Cloud KMS (PURSER_GCP_KMS_ML_DSA_KEY with PURSER_GCP_KMS_CREDENTIALS), never both;
 * PURSER_SIGNER=gcp-kms and pkcs11 are the runner's (its manifests). Opened once per isolate and configuration;
 * `access` (tests) replaces how the KMS, Google's token endpoint and the pin manifest are reached.
 */
export async function anchorSignerFrom(env: AnchorSignerEnv, access?: Pick<SignerAccess, "fetch" | "now"> & { aws?: SignerAccess["aws"]; pins?: KmsPins }): Promise<AnchorSigner | KmsSigner | Error | null> {
  let cfg, gcp;
  try {
    cfg = hybridSignerConfig(env as Record<string, string | undefined>);
    gcp = googleKmsConfig(env as Record<string, string | undefined>);
  } catch (e) { return e as Error; }
  if (gcp && cfg) return new Error(`both PURSER_SIGNER (${cfg.provider}) and ${GCP_KMS_CREDENTIALS_ENV} are set: choose one anchor signer`);
  if (gcp) return gcpAnchorSigner(gcp, access);
  if (!cfg) return null;
  if (cfg.provider !== "aws-kms") return new Error(`PURSER_SIGNER is ${cfg.provider}: in Purser Cloud the anchor key is in AWS KMS (aws-kms) or the software default; Cloud KMS and PKCS#11 sign the runner's manifests`);
  const id = env.PURSER_SIGNER_AWS_ACCESS_KEY_ID, secret = env.PURSER_SIGNER_AWS_SECRET_ACCESS_KEY;
  const aws = access?.aws ?? (id && secret ? { credentials: async () => ({ accessKeyId: id, secretAccessKey: secret }) } : undefined);
  if (!aws) return new Error("PURSER_SIGNER is aws-kms: set the Worker secrets PURSER_SIGNER_AWS_ACCESS_KEY_ID and PURSER_SIGNER_AWS_SECRET_ACCESS_KEY");
  const spec = JSON.stringify([cfg, id ?? "", access ? "test" : ""]);
  if (anchorCache?.spec === spec) return anchorCache.signer;
  anchorCache = null; // another setting: the signer of the one before is not kept, also where this one fails to open
  const r = await openHybridSigner(cfg, { aws, ...(access?.fetch ? { fetch: access.fetch } : {}), ...(access?.now ? { now: access.now } : {}) }).then(kmsAnchorSigner, (e: unknown) => (e instanceof Error ? e : new Error(String(e))));
  if (!(r instanceof Error)) anchorCache = { spec, signer: r };
  return r;
}

/**
 * The anchor's ML-DSA-65 key in Google Cloud KMS (10 Dec), opened once per isolate and configuration: its public key
 * checked against the committed pin, the access token a service account's, short-lived, from the Worker secret. An
 * Error when it cannot be used (the company's ledger then fails closed); tried again at the next start.
 */
async function gcpAnchorSigner(gcp: { keyVersion: string; credentialJson: string }, access?: Pick<SignerAccess, "fetch" | "now"> & { pins?: KmsPins }): Promise<KmsSigner | Error> {
  // The cache key holds the credential's hash, never the credential.
  const spec = JSON.stringify([gcp.keyVersion, createHash("sha256").update(gcp.credentialJson).digest("hex"), access ? ["test", access.pins ?? null] : ""]);
  if (kmsCache?.spec === spec) return kmsCache.signer;
  kmsCache = null; // another setting: the signer of the one before is not kept, also where this one fails to open
  const open = async (): Promise<KmsSigner> => {
    const pins = parseKmsPins(access?.pins ?? COMMITTED_PINS);
    const now = access?.now;
    const accessToken = serviceAccountAccessToken({ credentialJson: gcp.credentialJson, name: GCP_KMS_CREDENTIALS_ENV, ...(access?.fetch ? { fetch: access.fetch } : {}), ...(now ? { now: () => now().getTime() } : {}) });
    return openGoogleKmsSigner({ keyVersion: gcp.keyVersion, pins, accessToken, ...(access?.fetch ? { fetch: access.fetch } : {}) });
  };
  const r = await open().catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
  if (!(r instanceof Error)) kmsCache = { spec, signer: r };
  return r;
}
