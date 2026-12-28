// A company's files encrypted at rest (22 Dec 2026; docs/security/key-management.md). Every file Purser Cloud keeps for a
// company, whichever store it is in (R2, ./store.ts, or D1, ./blobsSql.ts): supplier documents (t/<company>/docs/), received
// mail (t/<company>/mail/), the archive (t/<company>/vault/) and its staged exports (exports/<company>/). One wrapper around
// the Blobs interface (sealedFiles), made in one place (cloudBlobs), so no caller can forget it.
//
// The scheme, on the envelope Purser already has (./tenantDek.ts, ./tenantKeys.ts):
//   - each file has a random 32-byte key of its own, used for that one object and never again;
//   - that key, with the SHA-256 of the plain bytes, is stored only wrapped, in the file's row (sealed_files), under the
//     company's data key of the purpose 'documents' (v4: AES-256-GCM, the data key wrapped by OAUTH_TOKEN_KEY), or under
//     the company's own KMS key when it has one (v3). The wrapping is bound to the company, the purpose, the data key's
//     id, the object's key and the file's id;
//   - the object is a header (the file's id, its length, a random 96-bit nonce) and the bytes in segments of 1 MiB, each
//     AES-256-GCM under the file's key with the nonce plus the segment's number, bound to the company, the object's key,
//     the purpose, the file's id, the length, the segment's number and whether it is the last.
// So a file copied to another company or another key, cut short, reordered or changed by one byte does not open. This is
// encryption at rest: the Worker opens the files to do its work, so it is not end-to-end encryption.
//
// The SHA-256 of a document is always that of its plain bytes (duplicates, evidence, the audit chain and the terms are as
// before). After opening, the bytes are hashed and compared with the hash sealed beside the file's key, and with the one
// in the object's name where it names one (docs/, mail/).
//
// Rotation: a new data key wraps the files' keys again, one row each (rekey); the objects are not written again.
//
// No downgrade: a plain object is refused where the file's row says it was sealed (live), for a company whose files are
// all sealed (file_seal_state.plain_refused_at: set by the daily job alone, on the second day in a row it finds nothing plain,
// so an old Worker still running during a deploy loses nothing), and everywhere with the Worker setting PURSER_PLAIN_FILES_REFUSED ("1"), the anchor outside the
// database, as PURSER_DEK_CLASSICAL_REFUSED is. Each refusal is a security event of the company.
//
// Files stored before are read as they are, and the daily job seals them in small batches (seal): the encrypted copy is
// first written beside the plain one, read back and compared, and only then takes its place, in one step and only if the
// plain one is still the file that was read (Blobs.swap), and is read back again; a run that dies between the two leaves
// both, and the next run finishes it. A file that cannot be read now is never taken for one that is gone.
//
// The wrong key: while the database names a sealing key this cloud does not have (./tenantDek.ts foreignSealingKeys), no new
// data key is made and the daily job encrypts nothing: a secret exchanged by mistake and put back has lost no file.
//
// Without the sealing key (OAUTH_TOKEN_KEY), as ./sealedFields.ts: nothing new is stored in production, or for a company
// that already has an encrypted file. Only a deployment without DEPLOYMENT=production (the public demo, made-up data)
// stores them plain as before, and the Security page says so (./sealedFilesView.ts).

import { secureRandomBytes } from "../../src/crypto/random.js";
import { sha256Hex, toB64u, fromB64 } from "./crypto.js";
import { isEnvelope } from "./envelope.js";
import { logEvent } from "./log.js";
import { oncePerDb } from "./oncePerDb.js";
import { SealError, sealedKeyId, type SealKeyring } from "./sealed.js";
import { FieldKeyMissing, fieldKeyring, reportUnopenable } from "./sealedFields.js";
import { PAPER_SEAL_STATE_TABLE } from "./sealedContentColumns.js";
import { sqlBlobs } from "./blobsSql.js";
import { r2Blobs, type Blobs, type R2Like, type Sql } from "./store.js";
import { activeDekId, dekIdOf, foreignSealingKeys, openUnderDek, raiseSealingKeyMismatch, SealingKeyAway, sealUnderDek } from "./tenantDek.js";
import { CustomerKeyDowngrade, CustomerKeyUnavailable, hasCustomerKey, openForTenant, sealForTenant } from "./tenantKeys.js";

const enc = new TextEncoder();

/** Also in cloud/migrations/0045_sealed_files.sql and 0001_init.sql. */
export const SEALED_FILES_TABLE = "CREATE TABLE IF NOT EXISTS sealed_files (tenant_id TEXT NOT NULL, blob_key TEXT NOT NULL, fid TEXT NOT NULL, wrapped TEXT NOT NULL, bytes INTEGER NOT NULL CHECK (bytes >= 0), live INTEGER NOT NULL DEFAULT 0 CHECK (live IN (0, 1)), sealed_at TEXT NOT NULL, PRIMARY KEY (tenant_id, blob_key, fid))";
export const FILE_SEAL_STATE_TABLE = "CREATE TABLE IF NOT EXISTS file_seal_state (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), plain_refused_at TEXT, customer_key_at TEXT, plain_left INTEGER, unopenable INTEGER, checked_at TEXT, engine_encrypted INTEGER, engine_plain_left INTEGER, engine_unopenable INTEGER, engine_key_wrong INTEGER, engine_checked_at TEXT, job_lease TEXT, PRIMARY KEY (tenant_id, id))";
export const ENGINE_FILE_KEYS_TABLE = "CREATE TABLE IF NOT EXISTS engine_file_keys (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), wrapped TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id))";
/** Which key a company's marked accounts here were made with, and how many the daily job has left (./accountMarks.ts). Also in cloud/migrations/0140_account_marks.sql. */
export const ACCOUNT_MARK_STATE_TABLE = "CREATE TABLE IF NOT EXISTS account_mark_state (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), kid TEXT NOT NULL, plain_left INTEGER, checked_at TEXT, PRIMARY KEY (tenant_id, id))";
/** The tables of this scheme, made on first use for a database from before them. */
export const fileSealTables = oncePerDb([SEALED_FILES_TABLE, FILE_SEAL_STATE_TABLE, ENGINE_FILE_KEYS_TABLE, ACCOUNT_MARK_STATE_TABLE, PAPER_SEAL_STATE_TABLE]);
/** What the purge deletes first, with the company's 'documents' data keys: from then on no copy of its files opens. */
export const FILE_KEY_TABLES = ["sealed_files", "engine_file_keys", "file_seal_state", "account_mark_state", "paper_seal_state"] as const;

/** An encrypted file that does not open here: its bytes are never answered, so no new payment is made from it. The company's security events name it. */
export class FileUnopenable extends SealError {
  readonly code: string = "file_unopenable";
  constructor(message: string) { super(message); this.name = "FileUnopenable"; }
}
/** An encrypted file whose key is away (this cloud's sealing key is unset or another one): it says nothing about the file, which opens once the key is back. */
export class FileKeyAway extends FileUnopenable {
  override readonly code: string = "file_key_unavailable";
  constructor(message: string) { super(message); this.name = "FileKeyAway"; }
}
/**
 * Whether what failed is a key that all the company's files need and that is away (this cloud's own, or the company's own
 * KMS key), not what it opens: the daily job then leaves the company for the next run. Narrower than ./sealedFields.ts
 * keyIsAway, which papers and exports use: one data key that does not unwrap must not keep the other files waiting.
 */
export const isKeyAway = (e: unknown): boolean => e instanceof SealingKeyAway || e instanceof CustomerKeyUnavailable || e instanceof FieldKeyMissing || e instanceof FileKeyAway;
/** A plain file where only an encrypted one may stand. */
export class FileDowngrade extends FileUnopenable {
  override readonly code: string = "file_downgrade";
  constructor(message: string) { super(message); this.name = "FileDowngrade"; }
}

// --- The format --------------------------------------------------------------------------------------------------------

const MAGIC = enc.encode("PURSER-SEALED/1\n");
const FID = 12, NONCE = 12, TAG = 16;
const HEADER = MAGIC.length + FID + 8 + NONCE;
/** Plain bytes per segment. */
export const SEGMENT = 1024 * 1024;

/** Whether the bytes are an encrypted file (its header's first 16 bytes). */
export const isSealedFile = (b: Uint8Array): boolean => b.byteLength >= MAGIC.length && MAGIC.every((x, i) => b[i] === x);

const segments = (total: number) => Math.max(1, Math.ceil(total / SEGMENT));
const segmentAad = (tenantId: string, key: string, fid: string, total: number, i: number) =>
  enc.encode(`purser.file/v1|${tenantId}|documents|${fid}|${total}|${i}|${i === segments(total) - 1 ? "last" : "more"}|${key}`);
function segmentNonce(base: Uint8Array, i: number): Uint8Array<ArrayBuffer> {
  const n = new Uint8Array(base);
  const v = new DataView(n.buffer);
  v.setUint32(8, (v.getUint32(8) ^ i) >>> 0);
  return n;
}

async function encryptFile(raw: Uint8Array<ArrayBuffer>, tenantId: string, key: string, fid: Uint8Array, plain: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt"]);
  const total = plain.byteLength, n = segments(total), id = toB64u(fid);
  const out = new Uint8Array(HEADER + total + n * TAG);
  const nonce = secureRandomBytes(NONCE);
  out.set(MAGIC, 0);
  out.set(fid, MAGIC.length);
  new DataView(out.buffer).setBigUint64(MAGIC.length + FID, BigInt(total));
  out.set(nonce, HEADER - NONCE);
  for (let i = 0, at = HEADER; i < n; i++) {
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: segmentNonce(nonce, i), additionalData: segmentAad(tenantId, key, id, total, i) }, k, plain.subarray(i * SEGMENT, (i + 1) * SEGMENT) as Uint8Array<ArrayBuffer>));
    out.set(ct, at);
    at += ct.byteLength;
  }
  return out;
}

const fidOf = (sealed: Uint8Array): string | null => (sealed.byteLength >= HEADER + TAG ? toB64u(sealed.subarray(MAGIC.length, MAGIC.length + FID)) : null);

/** Opens in place (the largest file is then held once, not twice): `sealed` is the caller's own copy. Throws when any segment does not open; nothing of it is then returned. */
async function decryptFile(raw: Uint8Array<ArrayBuffer>, tenantId: string, key: string, sealed: Uint8Array): Promise<Uint8Array> {
  const total = Number(new DataView(sealed.buffer, sealed.byteOffset).getBigUint64(MAGIC.length + FID));
  if (!Number.isSafeInteger(total) || sealed.byteLength !== HEADER + total + segments(total) * TAG) throw new SealError("an encrypted file of another length than its header says");
  const k = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["decrypt"]);
  const id = fidOf(sealed)!;
  const nonce = sealed.slice(HEADER - NONCE, HEADER);
  for (let i = 0, at = HEADER; i < segments(total); i++) {
    const len = Math.min(SEGMENT, total - i * SEGMENT) + TAG;
    // A segment's plain bytes land before its own ciphertext ends and never reach the next one's.
    const part = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: segmentNonce(nonce, i), additionalData: segmentAad(tenantId, key, id, total, i) }, k, sealed.subarray(at, at + len) as Uint8Array<ArrayBuffer>));
    sealed.set(part, i * SEGMENT);
    at += len;
  }
  return sealed.subarray(0, total);
}

// --- A key wrapped for a company ----------------------------------------------------------------------------------------

const NO_KEY = "this cloud keeps companies' files encrypted, and it has no usable sealing key: set the Worker secret OAUTH_TOKEN_KEY (32 random bytes, base64); nothing was stored";

async function ringOrNull(): Promise<SealKeyring | null> {
  try { return await fieldKeyring(); } catch { return null; }
}

/** Whether a file's key can be wrapped for the company here: this cloud's sealing key, or the company's own KMS key. */
export async function canSealFor(tenantId: string): Promise<boolean> {
  return (await ringOrNull()) !== null || (await hasCustomerKey(tenantId));
}

/** Wraps a key of the company's files: under its own KMS key when it has one, else under its 'documents' data key. */
export async function wrapFileKey(sql: Sql, tenantId: string, plain: string, aad: string): Promise<string> {
  return sealForTenant(tenantId, "documents", plain, aad, async () => {
    const ring = await ringOrNull();
    if (!ring) throw new FieldKeyMissing(NO_KEY);
    return sealUnderDek(sql, ring, tenantId, "documents", plain, aad);
  });
}

/** Unwraps it; throws SealError (CustomerKeyUnavailable when the company's own key refuses Purser). */
export async function unwrapFileKey(sql: Sql, tenantId: string, wrapped: string, aad: string): Promise<string> {
  return openForTenant(tenantId, "documents", wrapped, aad, async () => {
    const ring = await ringOrNull();
    if (!ring) throw new SealingKeyAway("a file's key cannot be unwrapped: this cloud has no usable sealing key (OAUTH_TOKEN_KEY)");
    return openUnderDek(sql, ring, tenantId, "documents", wrapped, aad);
  });
}

/** What a file's wrapped key is bound to, beside the company, the purpose and the data key (./tenantDek.ts, ./envelope.ts). */
export const fileKeyAad = (tenantId: string, key: string, fid: string) => `purser-file|${tenantId}|${fid}|${key}`;

// --- The store ----------------------------------------------------------------------------------------------------------

const PLACE = /^(?:t|exports)\/(t_[A-Za-z0-9_-]{6,64})\//;
/** The company whose file this is, or null for the store's own objects (health/). */
export function companyOfKey(key: string): string | null {
  const m = PLACE.exec(key);
  if (!m && /^(?:t|exports)\//.test(key)) throw new SealError("not a company's place in the document store");
  return m ? m[1]! : null;
}
/** The SHA-256 the object's name says its plain bytes have (docs/<sha256>, mail/<sha256>.eml), or null. */
const hashInName = (key: string): string | null => /^t\/[^/]+\/(?:docs\/([0-9a-f]{64})|mail\/([0-9a-f]{64})\.eml)$/.exec(key)?.slice(1).find(Boolean) ?? null;
const placeName = (key: string): string => (key.startsWith("exports/") ? "exports" : key.split("/")[2] ?? "other");
/** Where the daily job keeps the encrypted copy of a plain file until that copy has taken its place. */
const resealing = async (tenantId: string, key: string) => `t/${tenantId}/resealing/${await sha256Hex(enc.encode(key))}`;
const RESEALING = /^t\/[^/]+\/resealing\//;
/** How long the daily job may hold one company: longer than a Worker's cron runs, so only a dead one's lease runs out. */
const LEASE_MS = 20 * 60_000;
/** Nothing plain in two runs at least this far apart: from then on a plain file is refused. */
const MARK_AFTER_MS = 12 * 3_600_000;
/** A row younger than this may belong to a write under way: only the daily job deletes older ones that name no object. */
const ROW_GRACE_MS = 3_600_000;

interface FileRow { fid: string; wrapped: string; live: number }

export interface SealedFilesOptions {
  /** Production: without a sealing key nothing is stored (never a plain file). */
  production?: boolean;
  /** PURSER_PLAIN_FILES_REFUSED: no plain file is read, for any company. */
  plainRefused?: boolean;
  now?: () => Date;
}

export interface FileSealReport {
  /** Plain files encrypted in this run. */
  sealed: number;
  /** Files still plain after it (the next runs take them). */
  plain_left: number;
  /** Files that do not open, or that are plain where only an encrypted one may stand: each a security event. */
  unopenable: number;
  /** Files' keys wrapped again under the company's active data key or its own KMS key, and how many still wait. */
  rekeyed: number;
  rekey_left: number;
  /** Companies from now on refused a plain file. */
  marked: number;
  /** Companies another run is at work on: left to it. */
  busy: number;
  /** Sealing keys the database names and this cloud does not have: with any, nothing was done (./tenantDek.ts). */
  blocked: number;
}
/** What one run does at most (15 files, 32 MB, 200 keys): it shares the daily job's D1 queries and its time with the other jobs. */
export interface FileSealLimits { files?: number; bytes?: number; rekeys?: number }

export interface SealedFiles extends Blobs {
  /** The daily job's step: a small batch of plain files encrypted, interrupted ones finished, keys wrapped again. */
  seal(limits?: FileSealLimits): Promise<FileSealReport>;
  /** What stands of one company's files now, for its Security page: how many, how many no row says are encrypted, and whether a new one would be stored plain where there is no key. */
  look(tenantId: string): Promise<{ files: number; waiting: number; takesPlain: boolean }>;
}

const wrappers = new WeakSet<Blobs>();
/** The daily job's handle on the store, or null for a store that does not encrypt. */
export const asSealedFiles = (b: Blobs): SealedFiles | null => (wrappers.has(b) ? (b as SealedFiles) : null);

/** Encrypts every company's file on its way into `inner` and opens it on its way out. `inner.get` answers bytes of the caller's own. */
export function sealedFiles(inner: Blobs, sql: Sql, o: SealedFilesOptions = {}): SealedFiles {
  if (wrappers.has(inner)) return inner as SealedFiles;
  const now = o.now ?? (() => new Date());
  const rowsOf = (t: string, key: string) => sql.all<FileRow>("SELECT fid, wrapped, live FROM sealed_files WHERE tenant_id = ? AND blob_key = ?", [t, key]);
  const stateOf = (t: string) => sql.first<{ plain_refused_at: string | null; plain_left: number | null; checked_at: string | null }>("SELECT plain_refused_at, plain_left, checked_at FROM file_seal_state WHERE tenant_id = ? AND id = 'main'", [t]);
  const hasSealed = async (t: string) => (await sql.first<{ x: number }>("SELECT 1 AS x FROM sealed_files WHERE tenant_id = ? UNION ALL SELECT 1 AS x FROM engine_file_keys WHERE tenant_id = ? LIMIT 1", [t, t])) !== null;
  /** Without a key, whether a new file of the company is refused rather than stored plain: production, the outside anchor, or a company that already has an encrypted one. */
  const needsKey = async (t: string) => o.production === true || o.plainRefused === true || (await hasSealed(t)) || ((await stateOf(t))?.plain_refused_at ?? null) !== null;
  const setLive = (t: string, key: string, fid: string) => sql.run("UPDATE sealed_files SET live = 1 WHERE tenant_id = ? AND blob_key = ? AND fid = ?", [t, key, fid]);

  const gone = async (t: string) => (await sql.first("SELECT 1 AS x FROM tenants WHERE id = ? AND name NOT IN ('[purged]', '[swept]')", [t])) === null;
  const report = async (t: string, key: string, keyId: string | null, kind: "sealed.unopenable" | "sealed.downgrade_refused") => {
    const hash = hashInName(key);
    // Nothing is written for a company that is gone (purged, swept): what is left of it is the store sweep's finding.
    if (await gone(t)) { logEvent("warn", "file_of_gone_company", { tenant: t, place: placeName(key) }); return; }
    await reportUnopenable(sql, { table: "files", column: placeName(key), tenantId: t, rowId: hash ?? (await sha256Hex(enc.encode(key))).slice(0, 16), keyId, kind,
      what: kind === "sealed.unopenable"
        ? "an encrypted file does not open for this company: it is not shown and no new payment is made from it; the platform restores the stored file, or the file is sent again"
        : "a file stands unencrypted where only an encrypted one may: it is not shown and no new payment is made from it; the platform looks at how it came there" }, now());
  };
  /** The key to a company's files away: told once a day for the company, not once for each file. */
  const reportKeyAway = async (t: string) => {
    if (await gone(t)) return;
    await reportUnopenable(sql, { table: "files", column: "key", tenantId: t, rowId: "sealing", keyId: null, kind: "sealed.key_missing",
      what: "the key of this company's encrypted files is not available: until the platform puts it back they do not open and no new file is stored; this says nothing about the files themselves" }, now());
  };

  /** What get() does with a plain object: older ones are read as they are, unless only an encrypted one may stand here. */
  const plainRefused = async (t: string, key: string): Promise<boolean> =>
    o.plainRefused === true || (await rowsOf(t, key)).some((r) => r.live === 1) || ((await stateOf(t))?.plain_refused_at ?? null) !== null;

  /** An encrypted object opened as the file at `key`, or FileUnopenable. No event is written here. */
  const openAs = async (t: string, key: string, sealed: Uint8Array): Promise<Uint8Array> => {
    const fid = fidOf(sealed);
    const row = fid ? await sql.first<FileRow>("SELECT fid, wrapped, live FROM sealed_files WHERE tenant_id = ? AND blob_key = ? AND fid = ?", [t, key, fid]) : null;
    if (!row) throw new FileUnopenable("this file is encrypted, and Purser holds no key of this company that opens it here (another company's, moved, or its key deleted): it is not used");
    const [k, hash] = (await unwrapFileKey(sql, t, row.wrapped, fileKeyAad(t, key, row.fid))).split(".") as [string, string];
    const raw = fromB64(k);
    let plain: Uint8Array;
    try { plain = await decryptFile(raw, t, key, sealed); } catch { throw new FileUnopenable("this file is encrypted and does not open (changed, cut short, or not the file its key was made for): it is not used"); } finally { raw.fill(0); }
    const is = await sha256Hex(plain);
    if (is !== hash || is !== (hashInName(key) ?? is)) throw new FileUnopenable("this file opened to other bytes than the SHA-256 it was stored under: it is not used");
    return plain;
  };
  /** openAs, with the company's security event when it does not open (its own KMS key refusing is recorded by ./tenantKeys.ts). */
  const openOrReport = async (t: string, key: string, sealed: Uint8Array): Promise<Uint8Array> => {
    try { return await openAs(t, key, sealed); } catch (e) {
      if (!(e instanceof SealError) || e instanceof CustomerKeyUnavailable) throw e;
      if (isKeyAway(e)) { await reportKeyAway(t); throw new FileKeyAway(`this file is encrypted and its key is not available now, so it is not opened (${e.message})`); }
      const fid = fidOf(sealed);
      const row = fid ? (await rowsOf(t, key)).find((r) => r.fid === fid) : undefined;
      await report(t, key, row ? sealedKeyId(row.wrapped) : null, e instanceof CustomerKeyDowngrade ? "sealed.downgrade_refused" : "sealed.unopenable");
      throw e instanceof FileUnopenable || e instanceof CustomerKeyDowngrade ? e : new FileUnopenable(`this file is encrypted and does not open here: it is not used (${e.message})`);
    }
  };

  /** The encrypted bytes for `key`, with the file's row written first (so an object never stands without its key). */
  const sealFor = async (t: string, key: string, plain: Uint8Array, live: boolean): Promise<{ sealed: Uint8Array; fid: string }> => {
    const raw = secureRandomBytes(32), id = secureRandomBytes(FID), fid = toB64u(id);
    try {
      const wrapped = await wrapFileKey(sql, t, `${toB64u(raw)}.${await sha256Hex(plain)}`, fileKeyAad(t, key, fid));
      const sealed = await encryptFile(raw, t, key, id, plain);
      await sql.run("INSERT INTO sealed_files (tenant_id, blob_key, fid, wrapped, bytes, live, sealed_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [t, key, fid, wrapped, plain.byteLength, live ? 1 : 0, now().toISOString()]);
      return { sealed, fid };
    } finally { raw.fill(0); }
  };
  /** Rows of earlier contents of this key, old enough that no write under way can be theirs. */
  const forgetOlder = (t: string, key: string, keep: string | null) => sql.run("DELETE FROM sealed_files WHERE tenant_id = ? AND blob_key = ? AND fid <> ? AND sealed_at < ?", [t, key, keep ?? "", new Date(now().getTime() - ROW_GRACE_MS).toISOString()]);

  const store: SealedFiles = {
    async put(key, bytes, meta) {
      const t = companyOfKey(key);
      if (t === null) return inner.put(key, bytes, meta);
      await fileSealTables(sql);
      if (!(await canSealFor(t))) {
        if (await needsKey(t)) throw new FieldKeyMissing(NO_KEY);
        logEvent("warn", "file_stored_unencrypted", { tenant: t, place: placeName(key), why: "no sealing key (OAUTH_TOKEN_KEY) on this deployment" });
        await inner.put(key, bytes, meta);
        await sql.run("UPDATE file_seal_state SET plain_left = NULL WHERE tenant_id = ? AND id = 'main'", [t]);
        return;
      }
      // Where nothing stands yet, the row says "encrypted" from the start; else only once the plain file was replaced.
      const live = inner.has ? !(await inner.has(key)) : false;
      const { sealed, fid } = await sealFor(t, key, bytes, live);
      await inner.put(key, sealed, meta);
      if (!live) await setLive(t, key, fid);
      await forgetOlder(t, key, fid);
    },
    async get(key) {
      const t = companyOfKey(key);
      if (t === null) return inner.get(key);
      await fileSealTables(sql);
      const stored = await inner.get(key); // one that cannot be read now throws: it is not a missing one
      if (!stored) {
        // The file gone while its encrypted copy, already read back once, stands beside it (a store that died replacing it).
        const copy = (await rowsOf(t, key)).length ? await inner.get(await resealing(t, key)) : null;
        return copy && isSealedFile(copy) ? openOrReport(t, key, copy) : null;
      }
      if (isSealedFile(stored)) return openOrReport(t, key, stored);
      if (await plainRefused(t, key)) {
        await report(t, key, null, "sealed.downgrade_refused");
        throw new FileDowngrade("this file stands unencrypted where only an encrypted one may: it is refused and not used");
      }
      const named = hashInName(key);
      if (named !== null && (await sha256Hex(stored)) !== named) {
        await report(t, key, null, "sealed.unopenable");
        throw new FileUnopenable("this file's bytes are not those of the SHA-256 it was stored under: it is not used");
      }
      return stored;
    },
    async delete(key) {
      const t = companyOfKey(key);
      if (t === null) return inner.delete(key);
      // Its encrypted copy first, if one stands beside it: a file deleted does not come back from it.
      if (!RESEALING.test(key)) await inner.delete(await resealing(t, key));
      await inner.delete(key);
      await fileSealTables(sql);
      await forgetOlder(t, key, null);
    },
    list: (prefix) => inner.list(prefix),
    ...(inner.has ? { has: (key: string) => inner.has!(key) } : {}),

    async look(t) {
      await fileSealTables(sql);
      const live = new Set((await sql.all<{ blob_key: string }>("SELECT blob_key FROM sealed_files WHERE tenant_id = ? AND live = 1", [t])).map((r) => r.blob_key));
      const files = [...(await inner.list(`t/${t}/`)), ...(await inner.list(`exports/${t}/`))].filter((k) => !RESEALING.test(k));
      return { files: files.length, waiting: files.filter((k) => !live.has(k)).length, takesPlain: !(await needsKey(t)) };
    },

    async seal(limits = {}) {
      const out: FileSealReport = { sealed: 0, plain_left: 0, unopenable: 0, rekeyed: 0, rekey_left: 0, marked: 0, busy: 0, blocked: 0 };
      await fileSealTables(sql);
      const at = now();
      const ring = await ringOrNull();
      if (ring) {
        // Another sealing key than the one the data was sealed with: nothing is encrypted, for any company.
        const missing = await foreignSealingKeys(sql, ring);
        if (missing.length) { await raiseSealingKeyMismatch(sql, ring, missing, at); return { ...out, blocked: missing.length }; }
      }
      const live = new Set((await sql.all<{ id: string }>("SELECT id FROM tenants WHERE name <> '[purged]' AND name <> '[swept]'")).map((r) => r.id));
      const keysBy = new Map<string, string[]>();
      for (const key of [...(await inner.list("t/")), ...(await inner.list("exports/"))]) {
        const t = PLACE.exec(key)?.[1];
        if (t && live.has(t)) keysBy.set(t, [...(keysBy.get(t) ?? []), key]);
      }
      const known = new Set<string>();
      for (const r of await sql.all<{ tenant_id: string; blob_key: string; live: number }>("SELECT tenant_id, blob_key, live FROM sealed_files")) {
        if (r.live) known.add(r.blob_key);
        if (live.has(r.tenant_id) && !keysBy.has(r.tenant_id)) keysBy.set(r.tenant_id, []);
      }
      // And a company whose engine opened before it had a file here: looked at once, then marked.
      for (const { tenant_id: t } of await sql.all<{ tenant_id: string }>("SELECT tenant_id FROM file_seal_state WHERE plain_refused_at IS NULL")) if (live.has(t) && !keysBy.has(t)) keysBy.set(t, []);

      // Each company its share of the day's batch: those with the fewest files waiting first, so what they leave goes to the
      // others. With more companies waiting than files a day, another part of them has its turn each day.
      const left = { files: limits.files ?? 15, bytes: limits.bytes ?? 32 * 1024 * 1024, rekeys: limits.rekeys ?? 200 };
      const all = [...keysBy].map(([t, keys]) => ({ t, keys, todo: keys.filter((k) => !known.has(k)).length }));
      const idle = all.filter((c) => !c.todo);
      let waiting = all.filter((c) => c.todo);
      if (waiting.length > left.files) {
        const from = (Math.floor(at.getTime() / 86_400_000) * Math.max(1, left.files)) % waiting.length;
        waiting = [...waiting.slice(from), ...waiting.slice(0, from)];
      } else waiting.sort((a, b) => a.todo - b.todo);
      const turns = [...waiting, ...idle];
      for (const [i, c] of turns.entries()) {
        const share = (n: number, among: number) => (n > 0 ? Math.max(1, Math.ceil(n / Math.max(1, among))) : 0);
        const limit = { files: share(left.files, waiting.length - i), bytes: share(left.bytes, waiting.length - i), rekeys: share(left.rekeys, turns.length - i) };
        const used = { files: 0, bytes: 0, rekeys: 0 };
        try {
          if (!(await canSealFor(c.t))) { out.plain_left += c.todo; continue; }
          const r = await leased(c.t, () => sealCompany(c.t, c.keys, limit, used, at));
          if (!r) { out.busy++; continue; }
          out.sealed += r.sealed; out.plain_left += r.plain_left; out.unopenable += r.unopenable; out.rekeyed += r.rekeyed; out.rekey_left += r.rekey_left; out.marked += r.marked ? 1 : 0;
        } catch (e) {
          // One company's own key refusing Purser, or a store that fails, keeps no other company waiting.
          logEvent(e instanceof SealError ? "warn" : "error", "files_seal_waits", { tenant: c.t, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
        } finally { left.files -= used.files; left.bytes -= used.bytes; left.rekeys -= used.rekeys; }
      }
      return out;
    },
  };

  /** One company's work under a lease in its state row: null where another run holds it. A run that died leaves one that runs out. */
  async function leased<T>(t: string, work: () => Promise<T>): Promise<T | null> {
    const from = now(), mine = `${new Date(from.getTime() + LEASE_MS).toISOString()}|${toB64u(secureRandomBytes(16))}`;
    await sql.run("INSERT INTO file_seal_state (tenant_id, id) VALUES (?, 'main') ON CONFLICT(tenant_id, id) DO NOTHING", [t]);
    if ((await sql.run("UPDATE file_seal_state SET job_lease = ? WHERE tenant_id = ? AND id = 'main' AND (job_lease IS NULL OR job_lease < ?)", [mine, t, from.toISOString()])).changes !== 1) {
      logEvent("info", "files_seal_busy", { tenant: t });
      return null;
    }
    try { return await work(); } finally { await sql.run("UPDATE file_seal_state SET job_lease = NULL WHERE tenant_id = ? AND id = 'main' AND job_lease = ?", [t, mine]); }
  }

  /**
   * The plain file at `key` encrypted in place: "sealed", "gone", "later" (it changed meanwhile), or "refused" (not the bytes
   * its name says). Each step holds its bytes only for itself, so of the largest file no more than two copies are in memory.
   */
  async function sealOne(t: string, key: string): Promise<"sealed" | "gone" | "later" | "refused"> {
    if (!inner.swap) throw new Error("this store cannot replace a file only where it is unchanged: its older files stay as they are");
    const copyKey = await resealing(t, key);
    const first = await writeCopy(t, key, copyKey);
    if (typeof first === "string") return first;
    // The encrypted copy beside the plain file, read back and opened, before the plain one is touched.
    if ((await hashOf(copyKey, (b) => openAs(t, key, b))) !== first.hash) throw new Error("the encrypted copy of a file did not read back; the plain file is as it was");
    // In its place in one step, only if that is still the file that was read (an archive's index may have been written again).
    if (!(await inner.swap(copyKey, key, first.hash))) { await inner.delete(copyKey); return "later"; }
    await finish(t, key, copyKey, first.fid);
    return "sealed";
  }
  async function writeCopy(t: string, key: string, copyKey: string): Promise<"gone" | "later" | "refused" | { hash: string; fid: string }> {
    const plain = await inner.get(key);
    if (!plain) return "gone";
    if (isSealedFile(plain)) return "later";
    const hash = await sha256Hex(plain);
    if ((hashInName(key) ?? hash) !== hash) return "refused";
    const { sealed, fid } = await sealFor(t, key, plain, false);
    await inner.put(copyKey, sealed);
    return { hash, fid };
  }
  /** The SHA-256 of an object as `open` gives it, or null when there is none. */
  async function hashOf(key: string, open: (b: Uint8Array) => Promise<Uint8Array>): Promise<string | null> {
    const b = await inner.get(key);
    return b && sha256Hex(await open(b));
  }
  /** The object at `key` read back and opened; then its copy is not needed any more. */
  async function finish(t: string, key: string, copyKey: string, fid: string | null): Promise<void> {
    const there = await inner.get(key);
    if (!there || !isSealedFile(there)) throw new Error("the encrypted file did not read back; its copy is kept");
    const id = fidOf(there);
    await openAs(t, key, there);
    if (fid !== null && id !== fid) logEvent("info", "file_written_meanwhile", { tenant: t });
    if (id) { await setLive(t, key, id); await forgetOlder(t, key, id); }
    await inner.delete(copyKey);
  }

  /** A file no row says is encrypted: one that is (its write was cut off before its last step) is opened and marked; a plain one where none may stand is told; any other plain one is null, to be encrypted. */
  async function lookAt(t: string, key: string, used: { bytes: number }, strictHere: boolean): Promise<"done" | "bad" | "gone" | null> {
    const stored = await inner.get(key);
    if (!stored) return "gone";
    used.bytes += stored.byteLength;
    if (isSealedFile(stored)) {
      const id = fidOf(stored);
      try { await openOrReport(t, key, stored); } catch (e) { if (isKeyAway(e) || (!(e instanceof FileUnopenable) && !(e instanceof CustomerKeyDowngrade))) throw e; return "bad"; }
      await setLive(t, key, id!);
      return "done";
    }
    if (!strictHere) return null;
    await report(t, key, null, "sealed.downgrade_refused");
    return "bad";
  }

  /** A read or write that failed: this file waits for the next run, as it is, and the company's others go on. */
  const waits = (t: string, key: string, e: unknown) => logEvent("error", "file_not_encrypted_now", { tenant: t, place: placeName(key), error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });

  async function sealCompany(t: string, all: string[], limit: { files: number; bytes: number; rekeys: number }, used: { files: number; bytes: number; rekeys: number }, at: Date) {
    const r = { sealed: 0, plain_left: 0, unopenable: 0, rekeyed: 0, rekey_left: 0, marked: false };
    const state = await stateOf(t);
    const rows = await sql.all<{ blob_key: string; fid: string; wrapped: string; live: number; sealed_at: string }>("SELECT blob_key, fid, wrapped, live, sealed_at FROM sealed_files WHERE tenant_id = ?", [t]);
    // 1. What a run that died left: an encrypted copy beside its file.
    for (const copyKey of all.filter((k) => RESEALING.test(k))) {
      let key: string | undefined;
      for (const k of new Set(rows.map((x) => x.blob_key))) if ((await resealing(t, k)) === copyKey) { key = k; break; }
      used.files++;
      let there: Uint8Array | null;
      // Not readable now is not gone: both stay as they are.
      try { there = key ? await inner.get(key) : null; } catch (e) { waits(t, key!, e); continue; }
      if (key && !there) {
        // The plain file was already being replaced: the copy, which was read back before, takes its place if none came since.
        const copy = await inner.get(copyKey);
        if (copy && isSealedFile(copy)) {
          try { await openAs(t, key, copy); } catch (e) {
            if (!(e instanceof SealError) || isKeyAway(e)) throw e;
            await report(t, key, null, "sealed.unopenable");
            r.unopenable++;
            continue;
          }
          if (await inner.swap?.(copyKey, key, null)) { await finish(t, key, copyKey, fidOf(copy)); r.sealed++; }
        }
        continue;
      }
      if (key && there && isSealedFile(there)) {
        try { await finish(t, key, copyKey, null); } catch (e) {
          // The one in its place does not open: told, its copy kept, and the company's other files go on.
          if (!(e instanceof SealError) || isKeyAway(e)) throw e;
          await report(t, key, null, "sealed.unopenable");
          r.unopenable++;
        }
        continue;
      }
      // The plain file still stands: it is taken again from the start below.
      await inner.delete(copyKey);
    }
    // 2. Files no row says are encrypted: plain ones, or ones whose write was cut off before its last step.
    const known = new Set(rows.filter((x) => x.live === 1).map((x) => x.blob_key));
    const todo = all.filter((k) => !RESEALING.test(k) && !known.has(k));
    // A different start each day, so files that cannot be encrypted never keep the others waiting.
    const from = todo.length ? (Math.floor(at.getTime() / 86_400_000) * Math.max(1, limit.files)) % todo.length : 0;
    let waiting = todo.length;
    for (let i = 0; i < todo.length; i++) {
      if (used.files >= limit.files || used.bytes >= limit.bytes) break;
      const key = todo[(from + i) % todo.length]!;
      used.files++;
      let did: "done" | "bad" | "gone" | "sealed" | "later" | "refused";
      try { did = await lookAt(t, key, used, o.plainRefused === true || (state?.plain_refused_at ?? null) !== null) ?? await sealOne(t, key); } catch (e) {
        if (e instanceof SealError || e instanceof FieldKeyMissing) throw e;
        waits(t, key, e);
        continue;
      }
      if (did === "sealed") r.sealed++;
      if (did === "bad") r.unopenable++;
      if (did === "refused") { await report(t, key, null, "sealed.unopenable"); r.unopenable++; }
      if (did !== "later") waiting--;
    }
    r.plain_left = waiting;
    // 3. Rows of contents that are gone (replaced or deleted), older than a day.
    const there = new Set(all);
    const old = new Date(at.getTime() - 86_400_000).toISOString();
    for (const x of rows) {
      if (x.sealed_at >= old || there.has(x.blob_key) || there.has(await resealing(t, x.blob_key))) continue;
      await sql.run("DELETE FROM sealed_files WHERE tenant_id = ? AND blob_key = ? AND fid = ?", [t, x.blob_key, x.fid]);
    }
    // 4. The files' keys under the key that is current now.
    const k = await rekeyFiles(sql, t, limit.rekeys, at);
    r.rekeyed = k.rekeyed; r.rekey_left = k.left; r.unopenable += k.unopenable; used.rekeys = k.rekeyed + k.unopenable;
    // 5. Nothing plain was found, nor in a run at least half a day ago: from now on none is read. (Not on the first such
    // run: a Worker from before this may still be storing plain files for a while after a deploy.)
    const before = new Date(at.getTime() - MARK_AFTER_MS).toISOString();
    if (r.plain_left === 0 && r.unopenable === 0 && r.sealed === 0 && !state?.plain_refused_at && state?.plain_left === 0 && (state.checked_at ?? at.toISOString()) <= before) {
      await sql.run("UPDATE file_seal_state SET plain_refused_at = ? WHERE tenant_id = ? AND id = 'main' AND plain_refused_at IS NULL", [at.toISOString(), t]);
      logEvent("info", "files_all_encrypted", { tenant: t });
      r.marked = true;
    }
    await sql.run("UPDATE file_seal_state SET plain_left = ?, unopenable = ?, checked_at = ? WHERE tenant_id = ? AND id = 'main'", [r.plain_left, r.unopenable, at.toISOString(), t]);
    return r;
  }

  wrappers.add(store);
  return store;
}

/** What the document store needs of the Worker's bindings: the Worker (./worker.ts) and a company's Durable Object (./engine/hostWorker.ts) make it here and nowhere else (test/cloud-sealed-files.test.ts). */
export interface FileStoreEnv {
  /** Absent (a deployment without R2): the files are kept in D1 (./blobsSql.ts). */
  DOCS?: R2Like;
  /** "production": without a sealing key nothing is stored. */
  DEPLOYMENT?: string;
  /** "1": no plain file is read, for any company (set once the daily job reports none left). */
  PURSER_PLAIN_FILES_REFUSED?: string;
}
export const cloudBlobs = (b: FileStoreEnv, sql: Sql): SealedFiles =>
  sealedFiles(b.DOCS ? r2Blobs(b.DOCS) : sqlBlobs(sql), sql, { production: b.DEPLOYMENT === "production", plainRefused: b.PURSER_PLAIN_FILES_REFUSED === "1" });

/**
 * The company's file keys, and its engine's, wrapped again where they are not under the key that is current now: its
 * active 'documents' data key, or its own KMS key once it has one. One row at a time, written only if it still holds what
 * was read; the files themselves are not touched. Once every one is under the company's own key, that is marked, and one
 * under Purser's is refused from then on (./tenantKeys.ts openForTenant).
 */
export async function rekeyFiles(sql: Sql, tenantId: string, limit: number, now: Date): Promise<{ rekeyed: number; left: number; unopenable: number }> {
  await fileSealTables(sql);
  const out = { rekeyed: 0, left: 0, unopenable: 0 };
  const own = await hasCustomerKey(tenantId);
  const active = own ? null : await activeDekId(sql, tenantId, "documents");
  const stale = (w: string) => (own ? !isEnvelope(w) : !isEnvelope(w) && dekIdOf(w) !== active);
  const files = (await sql.all<{ blob_key: string; fid: string; wrapped: string }>("SELECT blob_key, fid, wrapped FROM sealed_files WHERE tenant_id = ?", [tenantId])).filter((r) => stale(r.wrapped));
  const engine = (await sql.all<{ wrapped: string }>("SELECT wrapped FROM engine_file_keys WHERE tenant_id = ? AND id = 'main'", [tenantId])).filter((r) => stale(r.wrapped));
  const work = [
    ...engine.map((r) => ({ wrapped: r.wrapped, aad: engineFileKeyAad(tenantId), write: (w: string) => sql.run("UPDATE engine_file_keys SET wrapped = ? WHERE tenant_id = ? AND id = 'main' AND wrapped = ?", [w, tenantId, r.wrapped]), what: "the engine's files" })),
    ...files.map((r) => ({ wrapped: r.wrapped, aad: fileKeyAad(tenantId, r.blob_key, r.fid), write: (w: string) => sql.run("UPDATE sealed_files SET wrapped = ? WHERE tenant_id = ? AND blob_key = ? AND fid = ? AND wrapped = ?", [w, tenantId, r.blob_key, r.fid, r.wrapped]), what: placeName(r.blob_key) })),
  ];
  for (const w of work) {
    if (out.rekeyed + out.unopenable >= limit) { out.left++; continue; }
    let plain: string;
    try { plain = await unwrapFileKey(sql, tenantId, w.wrapped, w.aad); } catch (e) {
      if (!(e instanceof SealError) || isKeyAway(e)) throw e;
      out.unopenable++;
      logEvent("error", "file_key_unopenable", { tenant: tenantId, what: w.what, key_id: sealedKeyId(w.wrapped) });
      continue;
    }
    if ((await w.write(await wrapFileKey(sql, tenantId, plain, w.aad))).changes) out.rekeyed++;
    else out.left++;
  }
  if (own && out.left === 0 && out.unopenable === 0) {
    // Asked of the database itself, not of what was read above: a key wrapped meanwhile counts too.
    const under = await sql.first<{ n: number }>("SELECT (SELECT COUNT(*) FROM sealed_files WHERE tenant_id = ? AND wrapped NOT LIKE 'v3.%') + (SELECT COUNT(*) FROM engine_file_keys WHERE tenant_id = ? AND wrapped NOT LIKE 'v3.%') AS n", [tenantId, tenantId]);
    if (under?.n === 0) {
      await sql.run("INSERT INTO file_seal_state (tenant_id, id, customer_key_at) VALUES (?, 'main', ?) ON CONFLICT(tenant_id, id) DO UPDATE SET customer_key_at = COALESCE(customer_key_at, excluded.customer_key_at)", [tenantId, now.toISOString()]);
    }
  }
  return out;
}

/** What the engine's file key is bound to (./engine/fileKey.ts). */
export const engineFileKeyAad = (tenantId: string) => `purser-engine-files|${tenantId}|main`;

/**
 * The keys of the company's files deleted, before the files themselves: its 'documents' data keys, each file's wrapped
 * key and its engine's. Whatever copy of a file is left anywhere (a delete that failed, a copy of the bucket) does not open.
 */
export async function shredFileKeys(sql: Sql, tenantId: string): Promise<void> {
  await fileSealTables(sql);
  await sql.batch([
    { sql: "DELETE FROM tenant_deks WHERE tenant_id = ? AND purpose = 'documents'", params: [tenantId] },
    ...FILE_KEY_TABLES.map((t) => ({ sql: `DELETE FROM ${t} WHERE tenant_id = ?`, params: [tenantId] })),
  ]);
}
