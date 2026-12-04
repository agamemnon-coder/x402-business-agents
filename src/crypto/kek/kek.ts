// A key-encryption key (KEK) that lives in a company's own KMS (docs/security/byok.md): Purser Cloud asks it for a
// fresh data key per sealed value and to unwrap that data key again; the KEK itself never leaves the KMS, and the
// company can take Purser's access away (crypto-shredding). Two custodians: AWS KMS (./awsKmsKek.ts) and Google Cloud
// KMS (./gcpKmsKek.ts). Like the signers (../signer/), a KMS is trusted for one thing only, and every answer is
// checked: the key it says it used, the length of the data key, the checksums it sends.

/** What a wrapped data key is bound to, at the KMS (AWS: encryption context; Cloud KMS: additional authenticated data). */
export interface KekContext {
  /** The company the value belongs to (Purser Cloud's tenant id). */
  tenantId: string;
  /** What the value is ("oauth", "fields"): a data key of one purpose never opens a value of another. */
  purpose: string;
}

export type KekErrorCode =
  /** The key is disabled, scheduled for deletion or destroyed: the company revoked it (crypto-shredding). */
  | "revoked"
  /** The KMS refuses Purser (its grant or IAM binding was removed, or never given). */
  | "denied"
  | "not_found"
  /** The wrapped key does not open under this context or with this key (another company's, another purpose's, tampered). */
  | "context_mismatch"
  /** The KMS answered something that is not what was asked: another key, a data key of the wrong length, a bad checksum. */
  | "bad_answer"
  | "provider_error"
  | "bad_config";

export class KekError extends Error {
  constructor(readonly code: KekErrorCode, message: string) { super(message); this.name = "KekError"; }
}

/** The codes that mean the company's key cannot be used now (not a bug of Purser's): revoked, denied, gone. */
export const UNAVAILABLE: readonly KekErrorCode[] = ["revoked", "denied", "not_found"];

/** AES-256 data keys only. */
export const DATA_KEY_BYTES = 32;

export interface Kek {
  /** "aws-kms" or "gcp-kms" (or "fake" in tests). */
  readonly provider: string;
  /** The key's full name: an AWS KMS key ARN, a Cloud KMS CryptoKey resource name. */
  readonly keyRef: string;
  /** A fresh 32-byte data key and the KMS's wrapping of it under the KEK, bound to `ctx`. */
  generateDataKey(ctx: KekContext): Promise<{ plaintext: Uint8Array; wrapped: Uint8Array }>;
  /** The data key a wrapping holds, only under the same KEK and context; a KekError otherwise. */
  unwrap(wrapped: Uint8Array, ctx: KekContext): Promise<Uint8Array>;
}

/** The checks every client makes of an unwrapped or generated data key. */
export function checkDataKey(provider: string, key: Uint8Array): Uint8Array {
  if (key.length !== DATA_KEY_BYTES) throw new KekError("bad_answer", `${provider} answered a data key of ${key.length} bytes, not ${DATA_KEY_BYTES}: refused`);
  return key;
}

/** The tenant id and purpose as they are bound (both checked: no separator in either). */
export function checkContext(ctx: KekContext): KekContext {
  if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(ctx.tenantId) || !/^[a-z][a-z0-9:_-]{0,40}$/.test(ctx.purpose)) throw new KekError("bad_config", "a KEK context is a tenant id and a purpose of plain characters");
  return ctx;
}
