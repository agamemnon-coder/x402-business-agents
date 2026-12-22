// Free text kept beside the audit chain, not in it (docs/privacy/crypto-shredding.md). A model's words or a person's
// own text in an audit row is sealed with AES-256-GCM under a key of its own record ("rec:<random>") or of its subject
// ("person:<id>"), and the row carries only { erasable: SHA-256 of the sealed bytes }. That hash is what the chain
// commits to, so the chain proves which blob was written and verifies whether or not the blob is still there.
// Erasure (src/audit/erasable.ts) deletes the key and the blob: what is left of any copy cannot be read.
//
// Nothing here imports the log, so src/audit/log.ts can seal while it appends, in the same transaction.

import { createCipheriv, createDecipheriv, createHash } from "node:crypto";
import { secureRandomBytes, secureRandomHex } from "../crypto/random.js";
import { auditKeyAad, DocUnopenable, openLedgerText, sealLedgerText } from "../db/ledgerSeal.js";
import type { DB } from "../db/open.js";

/** What a row holds in place of the sealed text. */
export interface ErasableRef { erasable: string }

/** A subject's key id: a kind and an opaque id (a user id, a supplier id), never a name or an address. */
export const KEY_ID = /^[a-z][a-z0-9_-]{0,23}:[A-Za-z0-9._-]{1,100}$/;

const AAD = (keyId: string) => Buffer.from(`purser/audit-text/v1\n${keyId}`, "utf8");

export function isErasableRef(v: unknown): v is ErasableRef {
  return !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1
    && typeof (v as { erasable?: unknown }).erasable === "string" && /^[0-9a-f]{64}$/.test((v as ErasableRef).erasable);
}

export function checkKeyId(keyId: string): string {
  if (!KEY_ID.test(keyId)) throw new Error(`an erasable text's key is "<kind>:<opaque id>" (letters, digits, . _ -), not ${JSON.stringify(keyId.slice(0, 40))}`);
  return keyId;
}

/** The SHA-256 of sealed bytes, as the chain carries it. */
export const sealedHash = (sealed: Buffer): string => createHash("sha256").update(sealed).digest("hex");

/** Seals `text` under `keyId` (a new key for the record when none is given) and stores the blob. Call inside the row's transaction. */
export function sealText(db: DB, text: string, keyId: string | undefined, now: Date): ErasableRef {
  const id = keyId === undefined ? `rec:${secureRandomHex(12)}` : checkKeyId(keyId);
  const at = now.toISOString();
  // Where the ledger's process has a key for it (src/db/ledgerSeal.ts: Purser Cloud), the record's key is stored encrypted under that one.
  const kept = (db.prepare("SELECT key FROM audit_blob_keys WHERE key_id = ?").get(id) as { key: string } | undefined)?.key;
  let key = kept ? openLedgerText(db, kept, auditKeyAad(id)) : undefined;
  if (!key) {
    key = Buffer.from(secureRandomBytes(32)).toString("base64");
    db.prepare("INSERT INTO audit_blob_keys (key_id, key, created_at) VALUES (?, ?, ?)").run(id, sealLedgerText(db, key, auditKeyAad(id)), at);
  }
  const iv = secureRandomBytes(12); // 96-bit random nonce, new for every text sealed
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "base64"), iv, { authTagLength: 16 });
  cipher.setAAD(AAD(id));
  const sealed = Buffer.concat([iv, cipher.update(text, "utf8"), cipher.final(), cipher.getAuthTag()]);
  const ref = sealedHash(sealed);
  db.prepare("INSERT INTO audit_blobs (sha256, key_id, sealed, created_at) VALUES (?, ?, ?, ?)").run(ref, id, sealed.toString("base64"), at);
  return { erasable: ref };
}

export type Opened =
  | { status: "intact"; text: string; keyId: string }
  | { status: "gone"; keyId: string | null }       // no blob, or no key: erased, or lost (erasable.ts tells which)
  | { status: "tampered"; keyId: string; why: string };

/** Opens one blob: its bytes must hash to the reference and decrypt under its key. */
export function openText(db: DB, ref: string): Opened {
  const blob = db.prepare("SELECT key_id, sealed FROM audit_blobs WHERE sha256 = ?").get(ref) as { key_id: string; sealed: string } | undefined;
  if (!blob) return { status: "gone", keyId: null };
  const sealed = Buffer.from(blob.sealed, "base64");
  if (sealedHash(sealed) !== ref) return { status: "tampered", keyId: blob.key_id, why: "the blob does not hash to the reference the chain carries" };
  const kept = (db.prepare("SELECT key FROM audit_blob_keys WHERE key_id = ?").get(blob.key_id) as { key: string } | undefined)?.key;
  if (!kept) return { status: "gone", keyId: blob.key_id };
  let key: string;
  try { key = openLedgerText(db, kept, auditKeyAad(blob.key_id)); } catch (e) {
    if (!(e instanceof DocUnopenable)) throw e;
    return { status: "tampered", keyId: blob.key_id, why: `its key does not open: ${e.message}` };
  }
  try {
    // The tag length is fixed (16 bytes), so a shorter tag is never accepted (Semgrep gcm-no-tag-length).
    if (sealed.length < 12 + 16) return { status: "tampered", keyId: blob.key_id, why: "the blob is shorter than a nonce and a tag" };
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key, "base64"), sealed.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(AAD(blob.key_id));
    decipher.setAuthTag(sealed.subarray(sealed.length - 16));
    const text = Buffer.concat([decipher.update(sealed.subarray(12, sealed.length - 16)), decipher.final()]).toString("utf8");
    return { status: "intact", text, keyId: blob.key_id };
  } catch {
    return { status: "tampered", keyId: blob.key_id, why: "the blob does not open under its key" };
  }
}
