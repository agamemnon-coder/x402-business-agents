// Automatic key rotation (docs/security/key-rotation.md): approver ML-DSA legs, notary keys, audit checkpoint keys and a
// company's data keys under its own KMS rotate on a schedule (runSchedule) and on demand (rotate), each step written
// down before it is taken, so a crash or a retry never makes two keys for one rotation and never loses one.
//
//   SUBMITTING  the rotation row is written BEFORE the new key is asked for (as a payout row is written SUBMITTING
//               before the bank is called, invariant 3). Its id comes from the company, the class, the old key and the
//               generation (rotationIdOf), so a retry is the same rotation. After a crash here the adapter is asked for
//               a key made for exactly this rotation id (find): adopted when its label is this id, refused when it is
//               another's, made when there is none.
//   PREPARED    the new key is made and the event fixed (its hash is what everyone signs). The algorithm floor is
//               checked here (policy.ts algorithmRefusal: a post-quantum key is never replaced by a classical-only or a
//               lower one), and the crypto-agility switch: a suite taken off it is never rotated to.
//   LOGGED      the old key's proof, the new key's proof and, where the policy asks, the CFO's passkey over the
//               rotation's own challenge all verify; the entry is appended to the company's key-rotation log, in the
//               same transaction as the row. The new key is PENDING: it counts for nothing yet.
//   ACTIVE      enough pinned witnesses (one post-quantum, where the policy asks) cosigned a checkpoint covering the
//               entry: the new key is ACTIVE, the old one OVERLAPs until overlap_until, a bounded window.
//   DONE        sweep(): the old key's window is over; it is REVOKED. keyRefusal() then refuses anything it signs.
//   REFUSED     a rotation that may never complete (a downgrade, a key that is another rotation's): stated, kept.
//
// Nothing here pays or approves; a rotation needs the old key, and where the policy asks, the CFO's Face ID. Every row
// and every query carries the tenant id.

import { audit } from "../../audit/log.js";
import type { DB } from "../../db/open.js";
import { cryptoRefusal } from "../../config/cryptoAgility.js";
import { passkeyById } from "../../passkey/ledger.js";
import { stoppedModelRefusal } from "../../passkey/modelStatus.js";
import { verifyStoredSignature } from "../../passkey/storedSignature.js";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import type { WitnessClient } from "../../witness/tlog.js";
import { CfoProof, KeyDescriptor, proofRefusal, Proofs, RotationEvent, rotationChallenge, rotationHash, rotationIdOf, ROTATION_SCHEMA, type Proof, type Unwrap } from "./event.js";
import { appendEntry, TABLES as LOG_TABLES, witnessedRefusal, witnessLatest, type RotationLogSigner, type RotationLogTrust } from "./log.js";
import { algorithmRefusal, DAY_MS, POLICIES, policySha256, type KeyClass, type RotationPolicy } from "./policy.js";
import { createHash } from "node:crypto";
import { canonicalJson } from "../../keylog/entry.js";
import { assertionOf } from "../../keylog/hooks.js";

/** A key made for a rotation, with the rotation id it was made for (its label at the KMS or in the derivation). */
export interface NewKey { descriptor: KeyDescriptor; label: string }

/** One class's keys as the host holds them. */
export interface ClassAdapter {
  /**
   * Makes the new key for a rotation. Deterministic in the rotation id (a derived key) or labelled with it (a KMS's
   * data key), so find() can adopt exactly it after a crash. Absent: the key is made on a person's device and given to
   * prepareRotation (an approver's leg).
   */
  make?(r: { rotationId: string; generation: number; algorithm: string }): Promise<NewKey>;
  /** A key already made for this rotation id (after a crash), or null. */
  find?(r: { rotationId: string; algorithm: string }): Promise<NewKey | null>;
  /** A proof by a key the host holds (old or new) over a rotation's hash; null: a person proves it (a leg). */
  prove?(d: KeyDescriptor, hash: string): Promise<Proof | null>;
  /** Unwraps a data key with the company's KMS (BYOK), to check a MAC proof. */
  unwrap?: Unwrap;
  /** Told once a rotation counts (witnessed): the host starts signing with the new key. Never throws into the engine. */
  activate?(e: RotationEvent): void;
  /** Told when an old key's overlap window ends and it is revoked. */
  revoked?(keyId: string): void;
  /**
   * Destroys a revoked key's private material where the host holds it (a KMS key scheduled for deletion, a derived key's
   * seed wiped): resolves once it is gone, throws when it could not be. destroyKey marks the key DESTROYED only after.
   */
  destroy?(keyId: string): Promise<void>;
  /** The one passkey whose signature counts as the CFO's for this rotation (a leg: the hardware passkey it is bound to). */
  cfoCredential?(e: RotationEvent): string | null;
}

export interface RotationContext {
  db: DB;
  tenant: string;
  log: RotationLogSigner;
  trust: RotationLogTrust;
  witnesses: readonly WitnessClient[];
  adapters: Partial<Record<KeyClass, ClassAdapter>>;
  /** Narrower rules for tests; a host uses POLICIES. */
  policies?: Partial<Record<KeyClass, RotationPolicy>>;
}

export type RotationStatus = "SUBMITTING" | "PREPARED" | "LOGGED" | "ACTIVE" | "DONE" | "REFUSED";
// 10 Dec (P04-001): the rest of NIST SP 800-57's life cycle, enforced here and each step audited. SUSPENDED: a live key
// under suspicion signs nothing until it is resumed or revoked (what it signed before stays readable as an archive);
// REVOKED by a person at once (a compromise), not only at the end of an overlap; DESTROYED: a revoked key whose private
// material the host destroyed (adapter.destroy), its row kept with its public descriptor and dates.
export type KeyStatus = "PENDING" | "ACTIVE" | "OVERLAP" | "SUSPENDED" | "REVOKED" | "DESTROYED";

const ROTATION_KEYS = `CREATE TABLE IF NOT EXISTS rotation_keys (
  tenant_id TEXT NOT NULL, key_class TEXT NOT NULL, key_id TEXT NOT NULL, algorithm TEXT NOT NULL, descriptor_json TEXT NOT NULL,
  generation INTEGER NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACTIVE', 'OVERLAP', 'SUSPENDED', 'REVOKED', 'DESTROYED')),
  overlap_until TEXT, revoked_at TEXT, suspended_at TEXT, suspended_from TEXT, destroyed_at TEXT, PRIMARY KEY (tenant_id, key_class, key_id));`;
const TABLES = `${LOG_TABLES}
${ROTATION_KEYS}
CREATE TABLE IF NOT EXISTS rotations (
  tenant_id TEXT NOT NULL, rotation_id TEXT NOT NULL, key_class TEXT NOT NULL, old_key_id TEXT NOT NULL, generation INTEGER NOT NULL, algorithm TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SUBMITTING', 'PREPARED', 'LOGGED', 'ACTIVE', 'DONE', 'REFUSED')), reason TEXT NOT NULL,
  event_json TEXT, proofs_json TEXT, log_seq INTEGER, detail TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, rotation_id));`;

export const ensureRotationTables = (db: DB): void => {
  db.exec(TABLES);
  // A ledger made before 10 December has rotation_keys without the SUSPENDED and DESTROYED states: copied once into the
  // table as it is now (SQLite cannot change a CHECK in place), every row and status kept.
  const made = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'rotation_keys'").get() as { sql: string } | undefined)?.sql ?? "";
  if (made.includes("'SUSPENDED'")) return;
  const cols = "tenant_id, key_class, key_id, algorithm, descriptor_json, generation, created_at, status, overlap_until, revoked_at";
  db.transaction(() => {
    db.exec(`ALTER TABLE rotation_keys RENAME TO rotation_keys_before_suspension; ${ROTATION_KEYS}
      INSERT INTO rotation_keys (${cols}) SELECT ${cols} FROM rotation_keys_before_suspension; DROP TABLE rotation_keys_before_suspension;`);
  })();
};

interface KeyRow { tenant_id: string; key_class: KeyClass; key_id: string; algorithm: string; descriptor_json: string; generation: number; created_at: string; status: KeyStatus; overlap_until: string | null; revoked_at: string | null; suspended_at: string | null; suspended_from: "ACTIVE" | "OVERLAP" | null; destroyed_at: string | null }
interface RotationRow { tenant_id: string; rotation_id: string; key_class: KeyClass; old_key_id: string; generation: number; algorithm: string; status: RotationStatus; reason: string; event_json: string | null; proofs_json: string | null; log_seq: number | null; detail: string | null; created_at: string; updated_at: string }

const policyOf = (c: RotationContext, cls: KeyClass): RotationPolicy => c.policies?.[cls] ?? POLICIES[cls];
const keyRow = (c: RotationContext, cls: KeyClass, keyId: string) => c.db.prepare("SELECT * FROM rotation_keys WHERE tenant_id = ? AND key_class = ? AND key_id = ?").get(c.tenant, cls, keyId) as KeyRow | undefined;
const rotationRow = (c: RotationContext, id: string) => c.db.prepare("SELECT * FROM rotations WHERE tenant_id = ? AND rotation_id = ?").get(c.tenant, id) as RotationRow | undefined;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** A key's crypto-agility switch entry, where it has one: a suite taken off the switch is never rotated to. */
function switchRefusal(algorithm: string): string | null {
  if (algorithm.startsWith("ed25519+")) return cryptoRefusal("record-suite", algorithm);
  const cose: Record<string, string> = { "ml-dsa-44": "-48", "ml-dsa-65": "-49", "ml-dsa-87": "-50", es256: "-7", rs256: "-257" };
  return cose[algorithm] ? cryptoRefusal("passkey-alg", cose[algorithm]) : null;
}

function setStatus(c: RotationContext, id: string, status: RotationStatus, now: Date, extra: { event_json?: string; proofs_json?: string; log_seq?: number; detail?: string | null } = {}): void {
  c.db.prepare(`UPDATE rotations SET status = ?, updated_at = ?${extra.event_json !== undefined ? ", event_json = @event_json" : ""}${extra.proofs_json !== undefined ? ", proofs_json = @proofs_json" : ""}${extra.log_seq !== undefined ? ", log_seq = @log_seq" : ""}${extra.detail !== undefined ? ", detail = @detail" : ""} WHERE tenant_id = @tenant AND rotation_id = @id`)
    .run(status, now.toISOString(), { ...extra, tenant: c.tenant, id });
}

export interface RotationResult { rotation_id: string; status: RotationStatus; detail: string | null; rotation_hash?: string; challenge?: string; new_key_id?: string }

const result = (c: RotationContext, id: string): RotationResult => {
  const r = rotationRow(c, id)!;
  const e = r.event_json ? RotationEvent.parse(JSON.parse(r.event_json)) : null;
  const h = e ? rotationHash(e) : undefined;
  return { rotation_id: id, status: r.status, detail: r.detail, ...(h ? { rotation_hash: h, challenge: rotationChallenge(h), new_key_id: e!.new.key_id } : {}) };
};

/**
 * A company's first key of a class (or a new lineage, e.g. a new notary): logged with its own proof of possession and
 * ACTIVE at once (trust on first use, as the approver-key log's first key). Every later key comes by rotate().
 */
export async function registerKey(c: RotationContext, a: { cls: KeyClass; key: KeyDescriptor; proof?: Proof; adopted?: string; now: Date }): Promise<{ ok: true } | { ok: false; reason: string }> {
  ensureRotationTables(c.db);
  const key = KeyDescriptor.parse(a.key);
  if (keyRow(c, a.cls, key.key_id)) return { ok: true };
  const p = policyOf(c, a.cls);
  if (!p.algorithms.includes(key.algorithm)) return { ok: false, reason: `${key.algorithm} is not an algorithm a ${a.cls} key may have (${p.algorithms.join(", ")})` };
  const registerHash = sha(`purser.key-rotation/register/v1\n${c.tenant}\n${a.cls}\n${canonicalJson(key)}`);
  const proof = a.proof ?? (await c.adapters[a.cls]?.prove?.(key, registerHash)) ?? null;
  if (!proof && !a.adopted) return { ok: false, reason: "a key is registered with its own proof of possession" };
  const bad = proof ? await proofRefusal(key, proof, registerHash, { unwrap: c.adapters[a.cls]?.unwrap }) : null;
  if (bad) return { ok: false, reason: `the key's proof of possession: ${bad}` };
  c.db.transaction(() => {
    appendEntry(c.db, c.tenant, c.log, (seq) => ({ v: "purser.key-rotation.entry/v1", seq, type: "register", tenant: c.tenant, key_class: a.cls, key, at: a.now.toISOString(), register_hash: registerHash, ...(proof ? { proof } : { adopted: a.adopted!.slice(0, 400) }) }), a.now);
    c.db.prepare("INSERT INTO rotation_keys (tenant_id, key_class, key_id, algorithm, descriptor_json, generation, created_at, status) VALUES (?, ?, ?, ?, ?, 0, ?, 'ACTIVE')")
      .run(c.tenant, a.cls, key.key_id, key.algorithm, JSON.stringify(key), a.now.toISOString());
    audit(c.db, "system", "key.registered", key.key_id, { key_class: a.cls, algorithm: key.algorithm }, a.now);
  })();
  await witnessLatest(c.db, c.tenant, c.log, c.witnesses, c.trust, a.now);
  return { ok: true };
}

/**
 * Starts (or resumes) the rotation of `keyId`: SUBMITTING, then the new key, then PREPARED with the event fixed. For a
 * key made on a person's device (an approver's leg), `newKey` is that key. Idempotent: the same old key and generation
 * is the same rotation, whatever its status.
 */
export async function prepareRotation(c: RotationContext, a: { cls: KeyClass; keyId: string; reason?: "schedule" | "on_demand" | "compromise"; algorithm?: string; newKey?: KeyDescriptor; now: Date }): Promise<RotationResult> {
  ensureRotationTables(c.db);
  const old = keyRow(c, a.cls, a.keyId);
  if (!old) throw new Error(`no ${a.cls} key ${a.keyId.slice(0, 40)} is registered for this company`);
  const generation = old.generation + 1;
  const id = rotationIdOf(c.tenant, a.cls, a.keyId, generation);
  const existing = rotationRow(c, id);
  if (existing && existing.status !== "SUBMITTING") return result(c, id);
  // A suspended key is rotated away from only for a compromise; it then never overlaps the new key (witnessAndActivate
  // moves only an ACTIVE old key to OVERLAP), and is revoked by a person (revokeKey).
  if (old.status !== "ACTIVE" && !(old.status === "SUSPENDED" && a.reason === "compromise")) throw new Error(`the ${a.cls} key ${a.keyId.slice(0, 40)} is ${old.status}: only an active key is rotated${old.status === "SUSPENDED" ? " (a suspended one, for a compromise only)" : ""}`);
  const p = policyOf(c, a.cls);
  const adapter = c.adapters[a.cls] ?? {};
  const algorithm = a.newKey?.algorithm ?? existing?.algorithm ?? a.algorithm ?? old.algorithm;
  // The floor and the switch, before anything is asked of a KMS or logged.
  const floor = algorithmRefusal(a.cls, old.algorithm, algorithm, p) ?? switchRefusal(algorithm);
  if (!existing) {
    c.db.prepare("INSERT INTO rotations (tenant_id, rotation_id, key_class, old_key_id, generation, algorithm, status, reason, created_at, updated_at, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(c.tenant, id, a.cls, a.keyId, generation, algorithm, floor ? "REFUSED" : "SUBMITTING", a.reason ?? "on_demand", a.now.toISOString(), a.now.toISOString(), floor);
    if (floor) {
      audit(c.db, "system", "key.rotation_refused", id, { key_class: a.cls, old_key: a.keyId.slice(0, 40), from: old.algorithm, to: algorithm, reason: floor }, a.now);
      return result(c, id);
    }
  }
  // SUBMITTING is on disk: only now is the new key asked for. A key made for this id before a crash is adopted, exactly.
  let made: NewKey | null;
  if (a.newKey) made = { descriptor: KeyDescriptor.parse(a.newKey), label: id };
  else {
    if (!adapter.make) throw new Error(`a ${a.cls} key is made on a person's device: give it to prepareRotation (newKey)`);
    made = (await adapter.find?.({ rotationId: id, algorithm })) ?? null;
    if (made && made.label !== id) {
      setStatus(c, id, "REFUSED", a.now, { detail: "the key found for this rotation was made for another one: not adopted" });
      return result(c, id);
    }
    made ??= await adapter.make({ rotationId: id, generation, algorithm });
    if (made.label !== id) throw new Error("the key maker labelled the new key with another rotation's id");
  }
  const again = algorithmRefusal(a.cls, old.algorithm, made.descriptor.algorithm, p) ?? switchRefusal(made.descriptor.algorithm);
  if (again) {
    setStatus(c, id, "REFUSED", a.now, { detail: again });
    audit(c.db, "system", "key.rotation_refused", id, { key_class: a.cls, old_key: a.keyId.slice(0, 40), from: old.algorithm, to: made.descriptor.algorithm, reason: again }, a.now);
    return result(c, id);
  }
  if (made.descriptor.key_id === a.keyId || keyRow(c, a.cls, made.descriptor.key_id)) {
    setStatus(c, id, "REFUSED", a.now, { detail: "the new key is a key this company already has" });
    return result(c, id);
  }
  const event: RotationEvent = RotationEvent.parse({
    v: ROTATION_SCHEMA, tenant: c.tenant, key_class: a.cls, rotation_id: id, generation, reason: a.reason ?? "on_demand",
    old: JSON.parse(old.descriptor_json) as KeyDescriptor, new: made.descriptor, introduced_at: a.now.toISOString(),
    overlap_until: new Date(a.now.getTime() + p.overlapDays * DAY_MS).toISOString(), policy_sha256: policySha256(a.cls, p),
  });
  setStatus(c, id, "PREPARED", a.now, { event_json: JSON.stringify(event), detail: p.cfoPasskey ? "awaiting the CFO's passkey over the rotation's challenge" : null });
  audit(c.db, "system", "key.rotation_prepared", id, { key_class: a.cls, old_key: a.keyId.slice(0, 40), new_key: event.new.key_id.slice(0, 40), algorithm: event.new.algorithm, rotation_hash: rotationHash(event) }, a.now);
  return result(c, id);
}

/**
 * Completes a PREPARED rotation: every proof checked, the entry logged (LOGGED), then witnessed (ACTIVE). Proofs a
 * person makes (a leg's, the CFO's) are given here; the host's own keys prove through the adapter. Re-callable: a
 * LOGGED rotation is only witnessed again.
 */
export async function completeRotation(c: RotationContext, a: { rotationId: string; proofs?: { old?: unknown; new?: unknown }; cfo?: unknown; now: Date }): Promise<RotationResult> {
  ensureRotationTables(c.db);
  const r = rotationRow(c, a.rotationId);
  if (!r) throw new Error("no such rotation in this company");
  if (r.status === "PREPARED") {
    const e = RotationEvent.parse(JSON.parse(r.event_json!));
    if (e.tenant !== c.tenant) throw new Error("a rotation of another company");
    const h = rotationHash(e);
    const p = policyOf(c, e.key_class);
    const adapter = c.adapters[e.key_class] ?? {};
    const oldProof = a.proofs?.old ?? (await adapter.prove?.(e.old, h)) ?? null;
    const newProof = a.proofs?.new ?? (await adapter.prove?.(e.new, h)) ?? null;
    if (!oldProof || !newProof) return { ...result(c, a.rotationId), detail: `awaiting ${!oldProof ? "the old key's" : "the new key's"} signature over the rotation` };
    const o = { unwrap: adapter.unwrap };
    const oldBad = await proofRefusal(e.old, oldProof, h, o);
    if (oldBad) return { ...result(c, a.rotationId), detail: `refused: the old key's proof: ${oldBad}` };
    const newBad = await proofRefusal(e.new, newProof, h, o);
    if (newBad) return { ...result(c, a.rotationId), detail: `refused: the new key's proof of possession: ${newBad}` };
    let cfo: CfoProof | undefined;
    if (p.cfoPasskey) {
      const why = cfoRefusal(c, a.cfo, h, adapter.cfoCredential?.(e) ?? null);
      if (why) return { ...result(c, a.rotationId), detail: `refused: ${why}` };
      cfo = CfoProof.parse(cfoOf(a.cfo));
    }
    const proofs = Proofs.parse({ old: oldProof, new: newProof, ...(cfo ? { cfo } : {}) });
    c.db.transaction(() => {
      const { seq } = appendEntry(c.db, c.tenant, c.log, (s) => ({ v: "purser.key-rotation.entry/v1", seq: s, type: "rotate", rotation_hash: h, event: e, proofs }), a.now);
      setStatus(c, a.rotationId, "LOGGED", a.now, { proofs_json: JSON.stringify(proofs), log_seq: seq, detail: "logged; waiting for the witnesses' cosignatures" });
      c.db.prepare("INSERT INTO rotation_keys (tenant_id, key_class, key_id, algorithm, descriptor_json, generation, created_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING')")
        .run(c.tenant, e.key_class, e.new.key_id, e.new.algorithm, JSON.stringify(e.new), e.generation, a.now.toISOString());
      audit(c.db, "system", "key.rotation_logged", a.rotationId, { key_class: e.key_class, rotation_hash: h, log_seq: seq, cfo: cfo ? cfo.credential_id.slice(0, 12) : null }, a.now);
    })();
  }
  const now = rotationRow(c, a.rotationId)!;
  if (now.status !== "LOGGED") return result(c, a.rotationId);
  return witnessAndActivate(c, now, a.now);
}

/** The CFO's proof as a browser sends it, kept to what the signature covers (extra fields dropped, then parsed). */
function cfoOf(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const r = raw as { credential_id?: unknown; assertion?: unknown };
  return { credential_id: r.credential_id, assertion: assertionOf(r.assertion) ?? r.assertion };
}

function cfoRefusal(c: RotationContext, raw: unknown, hash: string, only: string | null): string | null {
  const parsed = CfoProof.safeParse(cfoOf(raw));
  if (!parsed.success) return "this rotation needs the CFO's passkey (Face ID) over its challenge, and none was given";
  if (only !== null && parsed.data.credential_id !== only) return "this rotation needs the signature of the passkey the key is bound to, not another";
  const pk = passkeyById(c.db, parsed.data.credential_id);
  if (!pk || pk.status !== "ACTIVE") return "the CFO's passkey that signed is not an active approval passkey of this company";
  if (parsed.data.assertion.id !== pk.credential_id) return "the CFO's signature is not by the passkey named";
  const unsafe = stoppedModelRefusal(c.db, pk.aaguid);
  if (unsafe) return unsafe;
  const v = verifyStoredSignature(parsed.data.assertion as unknown as AuthenticationResponseJSON, hash, pk, { exact: rotationChallenge(hash) });
  return v.ok ? null : `the CFO's passkey signature over the rotation does not verify (${v.reason})`;
}

async function witnessAndActivate(c: RotationContext, r: RotationRow, now: Date): Promise<RotationResult> {
  const e = RotationEvent.parse(JSON.parse(r.event_json!));
  const p = policyOf(c, e.key_class);
  const w = await witnessLatest(c.db, c.tenant, c.log, c.witnesses, c.trust, now);
  const why = witnessedRefusal(c.db, c.tenant, r.log_seq!, c.trust, { quorum: p.witnessQuorum, pqWitness: p.pqWitness, now });
  if (why) {
    setStatus(c, r.rotation_id, "LOGGED", now, { detail: `logged; not yet witnessed: ${why}${w.problems.length ? ` (${w.problems.join("; ").slice(0, 400)})` : ""}` });
    return result(c, r.rotation_id);
  }
  c.db.transaction(() => {
    c.db.prepare("UPDATE rotation_keys SET status = 'ACTIVE' WHERE tenant_id = ? AND key_class = ? AND key_id = ? AND status = 'PENDING'").run(c.tenant, e.key_class, e.new.key_id);
    c.db.prepare("UPDATE rotation_keys SET status = 'OVERLAP', overlap_until = ? WHERE tenant_id = ? AND key_class = ? AND key_id = ? AND status = 'ACTIVE'").run(e.overlap_until, c.tenant, e.key_class, e.old.key_id);
    setStatus(c, r.rotation_id, "ACTIVE", now, { detail: `witnessed by ${w.cosigned.join(", ") || "the stored cosignatures"}; the old key overlaps until ${e.overlap_until}` });
    audit(c.db, "system", "key.rotation_active", r.rotation_id, { key_class: e.key_class, new_key: e.new.key_id.slice(0, 40), old_key: e.old.key_id.slice(0, 40), overlap_until: e.overlap_until }, now);
  })();
  try { c.adapters[e.key_class]?.activate?.(e); } catch { /* the host's hook never undoes a witnessed rotation */ }
  return result(c, r.rotation_id);
}

/** prepareRotation then completeRotation: for a class whose proofs the host makes itself (no CFO, no person's device). */
export async function rotate(c: RotationContext, a: { cls: KeyClass; keyId: string; reason?: "schedule" | "on_demand" | "compromise"; algorithm?: string; cfo?: unknown; now: Date }): Promise<RotationResult> {
  const prepared = await prepareRotation(c, a);
  if (prepared.status !== "PREPARED" && prepared.status !== "LOGGED") return prepared;
  return completeRotation(c, { rotationId: prepared.rotation_id, cfo: a.cfo, now: a.now });
}

/**
 * After a crash or a restart: every rotation left open is taken up where its row says. SUBMITTING asks for exactly its
 * key again (adopted, or made); PREPARED completes where the host's own keys prove it; LOGGED is witnessed again.
 */
export async function resumeRotations(c: RotationContext, now: Date): Promise<RotationResult[]> {
  ensureRotationTables(c.db);
  const open = c.db.prepare("SELECT * FROM rotations WHERE tenant_id = ? AND status IN ('SUBMITTING', 'PREPARED', 'LOGGED') ORDER BY created_at").all(c.tenant) as RotationRow[];
  const out: RotationResult[] = [];
  for (const r of open) {
    if (r.status === "SUBMITTING") {
      out.push(c.adapters[r.key_class]?.make ? await rotate(c, { cls: r.key_class, keyId: r.old_key_id, reason: r.reason as "schedule", algorithm: r.algorithm, now }) : result(c, r.rotation_id));
    } else out.push(await completeRotation(c, { rotationId: r.rotation_id, now }));
  }
  return out;
}

/** Keys whose crypto-period ends within the class's lead time, with no rotation already open for them. */
export function dueKeys(c: RotationContext, now: Date): { cls: KeyClass; key_id: string; age_days: number }[] {
  return dueKeysIn(c.db, c.tenant, now, c.policies);
}

/** dueKeys with no signer or adapter: what `npm run keys:due` lists, reading the ledger only. */
export function dueKeysIn(db: DB, tenant: string, now: Date, policies?: Partial<Record<KeyClass, RotationPolicy>>): { cls: KeyClass; key_id: string; age_days: number }[] {
  const c = { db, tenant, policies } as Pick<RotationContext, "db" | "tenant" | "policies">;
  ensureRotationTables(c.db);
  const rows = c.db.prepare("SELECT * FROM rotation_keys WHERE tenant_id = ? AND status = 'ACTIVE' ORDER BY key_class, key_id").all(c.tenant) as KeyRow[];
  return rows.flatMap((k) => {
    const p = c.policies?.[k.key_class] ?? POLICIES[k.key_class];
    const age = (now.getTime() - Date.parse(k.created_at)) / DAY_MS;
    if (age < p.maxAgeDays - p.leadDays) return [];
    const open = c.db.prepare("SELECT 1 FROM rotations WHERE tenant_id = ? AND key_class = ? AND old_key_id = ? AND status IN ('SUBMITTING', 'PREPARED', 'LOGGED')").get(c.tenant, k.key_class, k.key_id);
    return open ? [] : [{ cls: k.key_class, key_id: k.key_id, age_days: Math.floor(age) }];
  });
}

/**
 * The schedule: every due key is rotated. A class the host can prove alone (checkpoint, BYOK) completes; one that needs
 * a person (a leg, a notary's rotation the CFO signs) is prepared and waits for them. Open rotations are resumed first,
 * and windows that ended are swept.
 */
export async function runSchedule(c: RotationContext, now: Date): Promise<{ resumed: RotationResult[]; rotated: RotationResult[]; revoked: string[] }> {
  const resumed = await resumeRotations(c, now);
  const rotated: RotationResult[] = [];
  for (const d of dueKeys(c, now)) {
    if (!c.adapters[d.cls]?.make) continue; // made on a person's device: the console asks them (key-rotation.md)
    rotated.push(await rotate(c, { cls: d.cls, keyId: d.key_id, reason: "schedule", now }));
  }
  return { resumed, rotated, revoked: sweep(c, now) };
}

/** Revokes every old key whose overlap window is over; its rotation is DONE. */
export function sweep(c: RotationContext, now: Date): string[] {
  ensureRotationTables(c.db);
  const ended = c.db.prepare("SELECT * FROM rotation_keys WHERE tenant_id = ? AND status = 'OVERLAP' AND overlap_until <= ?").all(c.tenant, now.toISOString()) as KeyRow[];
  c.db.transaction(() => {
    for (const k of ended) {
      c.db.prepare("UPDATE rotation_keys SET status = 'REVOKED', revoked_at = ? WHERE tenant_id = ? AND key_class = ? AND key_id = ?").run(now.toISOString(), c.tenant, k.key_class, k.key_id);
      c.db.prepare("UPDATE rotations SET status = 'DONE', updated_at = ? WHERE tenant_id = ? AND key_class = ? AND old_key_id = ? AND status = 'ACTIVE'").run(now.toISOString(), c.tenant, k.key_class, k.key_id);
      audit(c.db, "system", "key.revoked", k.key_id.slice(0, 40), { key_class: k.key_class, overlap_until: k.overlap_until, how: "its rotation's overlap window ended" }, now);
    }
  })();
  for (const k of ended) { try { c.adapters[k.key_class]?.revoked?.(k.key_id); } catch { /* the host's hook never undoes a revocation */ } }
  return ended.map((k) => k.key_id);
}

/**
 * Whether a signature by `keyId` counts. Live (the default): the key must be ACTIVE, or OVERLAP within its window; a
 * PENDING key (logged, not yet witnessed) and a REVOKED one count for nothing. `signedAt` (archive: a record signed in
 * the past, already anchored elsewhere): it counts when it was made before the key's window ended. Null: it counts.
 */
export function keyRefusal(db: DB, tenant: string, cls: KeyClass, keyId: string, o: { now: Date; signedAt?: string }): string | null {
  ensureRotationTables(db);
  const k = db.prepare("SELECT * FROM rotation_keys WHERE tenant_id = ? AND key_class = ? AND key_id = ?").get(tenant, cls, keyId) as KeyRow | undefined;
  if (!k) return `${cls} key ${keyId.slice(0, 40)} is not a key of this company`;
  if (k.status === "PENDING") return `${cls} key ${keyId.slice(0, 40)} is introduced but not yet witnessed: it signs nothing yet`;
  if (k.status === "ACTIVE") return null;
  if (k.status === "SUSPENDED") {
    // What it signed before the suspension (and, for a key that was overlapping, within its window) stays readable.
    const until = [k.suspended_at!, ...(k.suspended_from === "OVERLAP" && k.overlap_until ? [k.overlap_until] : [])].sort()[0]!;
    if (o.signedAt !== undefined) {
      const t = Date.parse(o.signedAt);
      if (Number.isFinite(t) && t < Date.parse(until) && t >= Date.parse(k.created_at)) return null;
    }
    return `${cls} key ${keyId.slice(0, 40)} is suspended since ${k.suspended_at}: nothing it signs counts until it is resumed or revoked`;
  }
  const end = k.overlap_until ?? k.revoked_at ?? k.created_at;
  if (o.signedAt !== undefined) {
    const t = Date.parse(o.signedAt);
    return Number.isFinite(t) && t <= Date.parse(end) && t >= Date.parse(k.created_at) ? null : `${cls} key ${keyId.slice(0, 40)} was rotated out: what it signed after ${end} is refused`;
  }
  if (k.status === "OVERLAP" && o.now.getTime() <= Date.parse(end)) return null;
  if (k.status === "DESTROYED") return `${cls} key ${keyId.slice(0, 40)} is destroyed (${k.destroyed_at}): nothing it signs counts`;
  if (k.overlap_until === null) return `${cls} key ${keyId.slice(0, 40)} is revoked (${end}), and nothing it signs counts`;
  return `${cls} key ${keyId.slice(0, 40)} is revoked: its overlap window ended at ${end}, and nothing it signs counts`;
}

export type LifecycleResult = { ok: true; status: KeyStatus } | { ok: false; reason: string };

const REASON = /^[^\n]{10,300}$/;
const lifecycleKey = (c: RotationContext, cls: KeyClass, keyId: string): KeyRow | undefined => { ensureRotationTables(c.db); return keyRow(c, cls, keyId); };

/**
 * Suspends a live key (ACTIVE, or OVERLAP within its window) under suspicion: from `now` nothing it signs counts
 * (keyRefusal), what it signed before stays readable. Resumed by resumeKey, or revoked by revokeKey; a compromise
 * rotation may start from it. Recorded in the audit log with who and why.
 */
export function suspendKey(c: RotationContext, a: { cls: KeyClass; keyId: string; by: string; reason: string; now: Date }): LifecycleResult {
  const k = lifecycleKey(c, a.cls, a.keyId);
  if (!k) return { ok: false, reason: `no ${a.cls} key ${a.keyId.slice(0, 40)} is registered for this company` };
  if (!REASON.test(a.reason)) return { ok: false, reason: "a suspension says why, in 10 to 300 characters on one line" };
  if (k.status !== "ACTIVE" && k.status !== "OVERLAP") return { ok: false, reason: `the ${a.cls} key ${a.keyId.slice(0, 40)} is ${k.status}: only a live key is suspended` };
  c.db.transaction(() => {
    c.db.prepare("UPDATE rotation_keys SET status = 'SUSPENDED', suspended_at = ?, suspended_from = ? WHERE tenant_id = ? AND key_class = ? AND key_id = ? AND status = ?")
      .run(a.now.toISOString(), k.status, c.tenant, a.cls, a.keyId, k.status);
    audit(c.db, "system", "key.suspended", a.keyId.slice(0, 40), { key_class: a.cls, was: k.status, by: a.by.slice(0, 80), reason: a.reason }, a.now);
  })();
  return { ok: true, status: "SUSPENDED" };
}

/** Lifts a suspension: the key is what it was (an overlapping key whose window ended meanwhile is revoked instead). */
export function resumeKey(c: RotationContext, a: { cls: KeyClass; keyId: string; by: string; reason: string; now: Date }): LifecycleResult {
  const k = lifecycleKey(c, a.cls, a.keyId);
  if (!k) return { ok: false, reason: `no ${a.cls} key ${a.keyId.slice(0, 40)} is registered for this company` };
  if (!REASON.test(a.reason)) return { ok: false, reason: "a resumption says why, in 10 to 300 characters on one line" };
  if (k.status !== "SUSPENDED") return { ok: false, reason: `the ${a.cls} key ${a.keyId.slice(0, 40)} is ${k.status}, not suspended` };
  // A newer key of its class replaced it (a compromise rotation from the suspension): it is not brought back.
  const replaced = c.db.prepare("SELECT 1 FROM rotations WHERE tenant_id = ? AND key_class = ? AND old_key_id = ? AND status IN ('LOGGED', 'ACTIVE', 'DONE')").get(c.tenant, a.cls, a.keyId);
  if (replaced) return { ok: false, reason: `the ${a.cls} key ${a.keyId.slice(0, 40)} was rotated away from while suspended: it is revoked, never resumed` };
  const ended = k.suspended_from === "OVERLAP" && k.overlap_until !== null && Date.parse(k.overlap_until) <= a.now.getTime();
  const to: KeyStatus = ended ? "REVOKED" : k.suspended_from ?? "ACTIVE";
  c.db.transaction(() => {
    c.db.prepare(`UPDATE rotation_keys SET status = ?, suspended_at = NULL, suspended_from = NULL${ended ? ", revoked_at = @at" : ""} WHERE tenant_id = @t AND key_class = @cls AND key_id = @id AND status = 'SUSPENDED'`)
      .run(to, { at: a.now.toISOString(), t: c.tenant, cls: a.cls, id: a.keyId });
    audit(c.db, "system", ended ? "key.revoked" : "key.resumed", a.keyId.slice(0, 40), { key_class: a.cls, to, by: a.by.slice(0, 80), reason: a.reason, ...(ended ? { how: "resumed after its overlap window ended" } : {}) }, a.now);
  })();
  if (ended) { try { c.adapters[a.cls]?.revoked?.(a.keyId); } catch { /* the host's hook never undoes a revocation */ } }
  return { ok: true, status: to };
}

/** Revokes a key now (a compromise, a key no longer wanted): whatever its status but DESTROYED, it signs nothing again. */
export function revokeKey(c: RotationContext, a: { cls: KeyClass; keyId: string; by: string; reason: string; now: Date }): LifecycleResult {
  const k = lifecycleKey(c, a.cls, a.keyId);
  if (!k) return { ok: false, reason: `no ${a.cls} key ${a.keyId.slice(0, 40)} is registered for this company` };
  if (!REASON.test(a.reason)) return { ok: false, reason: "a revocation says why, in 10 to 300 characters on one line" };
  if (k.status === "REVOKED" || k.status === "DESTROYED") return { ok: false, reason: `the ${a.cls} key ${a.keyId.slice(0, 40)} is already ${k.status}` };
  c.db.transaction(() => {
    c.db.prepare("UPDATE rotation_keys SET status = 'REVOKED', revoked_at = ?, overlap_until = CASE WHEN overlap_until IS NOT NULL AND overlap_until > ? THEN ? ELSE overlap_until END WHERE tenant_id = ? AND key_class = ? AND key_id = ?")
      .run(a.now.toISOString(), a.now.toISOString(), a.now.toISOString(), c.tenant, a.cls, a.keyId);
    audit(c.db, "system", "key.revoked", a.keyId.slice(0, 40), { key_class: a.cls, was: k.status, by: a.by.slice(0, 80), reason: a.reason, how: "revoked by a person" }, a.now);
  })();
  try { c.adapters[a.cls]?.revoked?.(a.keyId); } catch { /* the host's hook never undoes a revocation */ }
  return { ok: true, status: "REVOKED" };
}

/**
 * Destroys a REVOKED key: the class's adapter destroys its private material first (adapter.destroy), and only once
 * that succeeded is the row DESTROYED and the destruction audited. A live or suspended key is never destroyed: revoke
 * it first. A class whose keys the host does not hold (an approver's leg on a person's device) is destroyed there, and
 * this records nothing for it.
 */
export async function destroyKey(c: RotationContext, a: { cls: KeyClass; keyId: string; by: string; now: Date }): Promise<LifecycleResult> {
  const k = lifecycleKey(c, a.cls, a.keyId);
  if (!k) return { ok: false, reason: `no ${a.cls} key ${a.keyId.slice(0, 40)} is registered for this company` };
  if (k.status !== "REVOKED") return { ok: false, reason: `the ${a.cls} key ${a.keyId.slice(0, 40)} is ${k.status}: only a revoked key is destroyed (revoke it first)` };
  const destroy = c.adapters[a.cls]?.destroy;
  if (!destroy) return { ok: false, reason: `this host holds no ${a.cls} key material to destroy: it is destroyed where it lives` };
  try { await destroy(a.keyId); } catch (e) {
    audit(c.db, "system", "key.destroy_failed", a.keyId.slice(0, 40), { key_class: a.cls, by: a.by.slice(0, 80), error: (e as Error).message.slice(0, 200) }, a.now);
    return { ok: false, reason: `the ${a.cls} key's material could not be destroyed: ${(e as Error).message.slice(0, 200)}` };
  }
  c.db.transaction(() => {
    c.db.prepare("UPDATE rotation_keys SET status = 'DESTROYED', destroyed_at = ? WHERE tenant_id = ? AND key_class = ? AND key_id = ? AND status = 'REVOKED'").run(a.now.toISOString(), c.tenant, a.cls, a.keyId);
    audit(c.db, "system", "key.destroyed", a.keyId.slice(0, 40), { key_class: a.cls, by: a.by.slice(0, 80), revoked_at: k.revoked_at }, a.now);
  })();
  return { ok: true, status: "DESTROYED" };
}

/** A company's keys (public metadata only): the console's list and the steward's facts (npm run crypto-steward -- --rotations). */
export function keyInventory(db: DB, tenant: string): { key_class: KeyClass; key_id: string; algorithm: string; created_at: string; status: KeyStatus; overlap_until: string | null }[] {
  ensureRotationTables(db);
  return (db.prepare("SELECT key_class, key_id, algorithm, created_at, status, overlap_until FROM rotation_keys WHERE tenant_id = ? ORDER BY key_class, created_at").all(tenant) as KeyRow[])
    .map((k) => ({ key_class: k.key_class, key_id: k.key_id.slice(0, 40), algorithm: k.algorithm, created_at: k.created_at, status: k.status, overlap_until: k.overlap_until }));
}
