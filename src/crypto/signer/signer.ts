// A pluggable signer for Purser's long-lived signing keys (docs/security/key-custody.md, "One interface, five
// custodians"): today a key file on the runner and a key derived from a Worker secret, each whole wherever it signs;
// when real money flows, a FROST quorum (no one holds the key), a cloud KMS or an HSM (the key never leaves it).
//
// Every provider is trusted for one thing only, to sign; never to say what it signed with. openSigner() reads the
// provider's published public key once, refuses it unless it is the algorithm and the key id the caller configured
// (and, when pinned, the public key the caller expects), and every sign() then refuses an answer:
// - for another algorithm than the one asked (algorithm_mismatch),
// - from another key than the configured one (key_id_mismatch),
// - whose signature does not verify, here, with an independent verifier, under that published public key over the
//   exact message and context (bad_signature).
// A compromised, misconfigured or confused provider therefore cannot make Purser record a signature that its
// verifiers would later refuse, nor one under a key nobody pinned.
//
// Algorithms are the ones Purser signs with or would move to: Ed25519 (pure, RFC 8032), ECDSA P-256 with SHA-256
// (signatures DER-encoded, as AWS KMS, Cloud KMS and X.509 use them) and ML-DSA-44/65/87 (FIPS 204, pure, with the
// FIPS 204 context string Purser's records use: "purser.checkpoint/v1", "purser.signed-manifest/v1").

import { createHash, createPublicKey, verify as nodeVerify } from "node:crypto";
import type * as MlDsaLib from "@noble/post-quantum/ml-dsa.js";

export type SignatureAlgorithm = "ed25519" | "ecdsa-p256-sha256" | "ml-dsa-44" | "ml-dsa-65" | "ml-dsa-87";
export const ALGORITHMS: readonly SignatureAlgorithm[] = ["ed25519", "ecdsa-p256-sha256", "ml-dsa-44", "ml-dsa-65", "ml-dsa-87"];

export type SignerErrorCode =
  | "algorithm_mismatch" | "key_id_mismatch" | "bad_signature" | "public_key_mismatch" | "bad_public_key" | "context_unsupported"
  | "message_too_large" | "integrity_check_failed" | "provider_error" | "bad_config";

export class SignerError extends Error {
  constructor(readonly code: SignerErrorCode, message: string) { super(message); this.name = "SignerError"; }
}

export interface SignOptions {
  /** FIPS 204 context string (ML-DSA only; at most 255 bytes). Ed25519 and ECDSA refuse a context (context_unsupported). */
  context?: Uint8Array;
}

/** What a caller holds: one key, wherever it lives. */
export interface Signer {
  readonly algorithm: SignatureAlgorithm;
  /** The provider's own name for the key: a file path, "frost:<group key id>", a KMS key ARN, a Cloud KMS key version, a PKCS#11 URI. */
  readonly keyId: string;
  /** The raw public key: Ed25519 32 bytes, P-256 the uncompressed SEC1 point (65 bytes), ML-DSA the FIPS 204 encoding. */
  readonly publicKey: Uint8Array;
  /** SHA-256 of the raw public key, hex: what a verifier pins (its first 16 hex are Purser's key_id for Ed25519). */
  readonly fingerprint: string;
  /** Signs, and returns the signature only once it verifies here under publicKey. */
  sign(message: Uint8Array, o?: SignOptions): Promise<Uint8Array>;
}

/** What a provider publishes about its key (GetPublicKey and the like). */
export interface ProviderKey {
  algorithm: SignatureAlgorithm;
  keyId: string;
  publicKey: Uint8Array;
}

/** What a provider answers to a signing request: the signature and what it says it signed with. */
export interface ProviderSignature {
  signature: Uint8Array;
  algorithm: SignatureAlgorithm;
  keyId: string;
}

/** A custodian: a key file, a FROST quorum, AWS KMS, Cloud KMS, a PKCS#11 token. Not trusted beyond signing. */
export interface SignatureProvider {
  /** For messages: "local key file", "FROST quorum", "AWS KMS", "Google Cloud KMS", "PKCS#11". */
  readonly name: string;
  describe(): Promise<ProviderKey>;
  signRaw(message: Uint8Array, o: SignOptions & { algorithm: SignatureAlgorithm }): Promise<ProviderSignature>;
}

export interface Expectation {
  algorithm: SignatureAlgorithm;
  keyId: string;
  /** SHA-256 of the raw public key, hex: pin it once known (the KMS's GetPublicKey at enrolment, the FROST group key). */
  publicKeySha256?: string;
}

// --- Public keys -----------------------------------------------------------------------------------------------------

/** FIPS 204 public key sizes. */
const ML_DSA_PUBLIC = { "ml-dsa-44": 1312, "ml-dsa-65": 1952, "ml-dsa-87": 2592 } as const;
// The ML-DSA code is loaded on first use, never by a static import (integration, 4 Dec 2026: Purser Cloud's engine reaches
// this file through a company's own KMS key, src/crypto/kek/awsKmsKek.ts, and the Worker loads @noble/post-quantum only
// for a company that needs it, as test/passkey-pq.test.ts holds): synchronously in Node, by loadSignerPq() elsewhere.
// Without it an ML-DSA signature does not verify (fail closed).
type MlDsa = Pick<typeof MlDsaLib, "ml_dsa44" | "ml_dsa65" | "ml_dsa87">;
let mlDsaLib: MlDsa | null = null;
/** Loads the ML-DSA code (a dynamic import); false where it cannot be loaded. */
export async function loadSignerPq(): Promise<boolean> {
  if (mlDsaLib) return true;
  try { mlDsaLib = await import("@noble/post-quantum/ml-dsa.js"); } catch { return false; }
  return true;
}
function mlDsaSync(): MlDsa | null {
  if (mlDsaLib) return mlDsaLib;
  try {
    const p = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
    const mod = p?.getBuiltinModule?.("node:module") as { createRequire?: (from: string) => (id: string) => MlDsa } | undefined;
    if (mod?.createRequire && typeof import.meta.url === "string") mlDsaLib = mod.createRequire(import.meta.url)("@noble/post-quantum/ml-dsa.js");
  } catch { /* not here: loadSignerPq() is the way */ }
  return mlDsaLib;
}
const ML_DSA_NAME = { "ml-dsa-44": "ml_dsa44", "ml-dsa-65": "ml_dsa65", "ml-dsa-87": "ml_dsa87" } as const;
const isMlDsa = (a: SignatureAlgorithm): a is keyof typeof ML_DSA_NAME => a.startsWith("ml-dsa-");

/** DER prefixes of SubjectPublicKeyInfo for the fixed-size keys (RFC 8410, RFC 5480, RFC 9881). */
const SPKI_PREFIX: Record<SignatureAlgorithm, string> = {
  ed25519: "302a300506032b6570032100",
  "ecdsa-p256-sha256": "3059301306072a8648ce3d020106082a8648ce3d030107034200",
  "ml-dsa-44": "30820532300b06096086480165030403110382052100",
  "ml-dsa-65": "308207b2300b0609608648016503040312038207a100",
  "ml-dsa-87": "30820a32300b060960864801650304031303820a2100",
};

/** The raw public key of a DER SubjectPublicKeyInfo of that algorithm; bad_public_key for anything else. */
export function rawFromSpki(algorithm: SignatureAlgorithm, der: Uint8Array): Uint8Array {
  const prefix = Buffer.from(SPKI_PREFIX[algorithm], "hex");
  const b = Buffer.from(der);
  if (b.length <= prefix.length || !b.subarray(0, prefix.length).equals(prefix)) throw new SignerError("bad_public_key", `the published public key is not an ${algorithm} SubjectPublicKeyInfo`);
  const raw = new Uint8Array(b.subarray(prefix.length));
  checkRawPublicKey(algorithm, raw);
  return raw;
}

/** The DER SubjectPublicKeyInfo of a raw public key. */
export const spkiFromRaw = (algorithm: SignatureAlgorithm, raw: Uint8Array): Uint8Array => new Uint8Array(Buffer.concat([Buffer.from(SPKI_PREFIX[algorithm], "hex"), raw]));

/** The raw public key in a PEM SubjectPublicKeyInfo ("-----BEGIN PUBLIC KEY-----"). */
export function rawFromPem(algorithm: SignatureAlgorithm, pem: string): Uint8Array {
  const m = /^-----BEGIN PUBLIC KEY-----\r?\n([A-Za-z0-9+/=\r\n]+)-----END PUBLIC KEY-----\s*$/.exec(pem.trim() + "\n");
  if (!m) throw new SignerError("bad_public_key", "the published public key is not a PEM SubjectPublicKeyInfo");
  return rawFromSpki(algorithm, new Uint8Array(Buffer.from(m[1]!.replace(/\s+/g, ""), "base64")));
}

function checkRawPublicKey(algorithm: SignatureAlgorithm, raw: Uint8Array): void {
  const want = algorithm === "ed25519" ? 32 : algorithm === "ecdsa-p256-sha256" ? 65 : ML_DSA_PUBLIC[algorithm];
  if (raw.length !== want) throw new SignerError("bad_public_key", `an ${algorithm} public key is ${want} bytes, not ${raw.length}`);
  if (algorithm === "ed25519" || algorithm === "ecdsa-p256-sha256") {
    try { createPublicKey({ key: Buffer.from(spkiFromRaw(algorithm, raw)), format: "der", type: "spki" }); } catch { throw new SignerError("bad_public_key", `not a valid ${algorithm} public key`); }
  }
}

export const sha256Hex = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");

const shake256 = (...parts: Uint8Array[]): Uint8Array => {
  const h = createHash("shake256", { outputLength: 64 });
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
};

/**
 * FIPS 204's message representative mu (Algorithm 7, line 6; pure ML-DSA, section 5.2): SHAKE256(tr || M', 64) with
 * tr = SHAKE256(pk, 64) and M' = 0 || |ctx| || ctx || M. What AWS KMS (MessageType EXTERNAL_MU) and Cloud KMS
 * (Digest.externalMu) sign in place of the message, so the context string is chosen here and any length can be signed.
 */
export function externalMu(publicKey: Uint8Array, message: Uint8Array, context: Uint8Array = new Uint8Array(0)): Uint8Array {
  if (context.length > 255) throw new SignerError("context_unsupported", "a FIPS 204 context string is at most 255 bytes");
  return shake256(shake256(publicKey), new Uint8Array([0, context.length]), context, message);
}

// --- Verification (independent of every provider) --------------------------------------------------------------------

/** Whether `signature` is valid for `message` (and context) under the raw public key. Never throws. */
export function verifySignature(algorithm: SignatureAlgorithm, publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array, context?: Uint8Array): boolean {
  try {
    if (isMlDsa(algorithm)) {
      const lib = mlDsaSync();
      return !!lib && lib[ML_DSA_NAME[algorithm]].verify(signature, message, publicKey, { context: context ?? new Uint8Array(0) });
    }
    if (context && context.length) return false;
    const key = createPublicKey({ key: Buffer.from(spkiFromRaw(algorithm, publicKey)), format: "der", type: "spki" });
    if (algorithm === "ed25519") return signature.length === 64 && nodeVerify(null, message, key, signature);
    // DER is the default; Cloudflare's runtime takes no key object beside an option (test/cloud-laptop-attest-workerd.test.ts).
    return nodeVerify("sha256", message, key, signature);
  } catch {
    return false;
  }
}

/** The FIPS 204 checks on a context string, and the refusal of one where the algorithm has none. */
export function checkContext(algorithm: SignatureAlgorithm, context: Uint8Array | undefined): void {
  if (!context || context.length === 0) return;
  if (!isMlDsa(algorithm)) throw new SignerError("context_unsupported", `${algorithm} signs without a context string (pure Ed25519 and ECDSA have none)`);
  if (context.length > 255) throw new SignerError("context_unsupported", "a FIPS 204 context string is at most 255 bytes");
}

// --- The checked signer ------------------------------------------------------------------------------------------------

/**
 * Opens a provider for one key: reads its published public key and refuses it unless it is the expected algorithm, key
 * id and (when pinned) public key. The Signer it returns refuses every answer that is not that key's valid signature.
 */
export async function openSigner(provider: SignatureProvider, expect: Expectation): Promise<Signer> {
  if (!ALGORITHMS.includes(expect.algorithm)) throw new SignerError("bad_config", `unknown algorithm ${String(expect.algorithm)}`);
  const k = await provider.describe();
  if (k.algorithm !== expect.algorithm) throw new SignerError("algorithm_mismatch", `${provider.name} key ${k.keyId} is ${k.algorithm}, not the configured ${expect.algorithm}`);
  if (k.keyId !== expect.keyId) throw new SignerError("key_id_mismatch", `${provider.name} published key ${k.keyId}, not the configured ${expect.keyId}`);
  checkRawPublicKey(k.algorithm, k.publicKey);
  const publicKey = new Uint8Array(k.publicKey);
  const fingerprint = sha256Hex(publicKey);
  if (expect.publicKeySha256 && expect.publicKeySha256 !== fingerprint) {
    throw new SignerError("public_key_mismatch", `${provider.name} key ${k.keyId} has public key ${fingerprint.slice(0, 16)}…, not the pinned ${expect.publicKeySha256.slice(0, 16)}…`);
  }
  const { algorithm, keyId } = expect;
  return {
    algorithm, keyId, publicKey, fingerprint,
    async sign(message: Uint8Array, o: SignOptions = {}): Promise<Uint8Array> {
      checkContext(algorithm, o.context);
      const r = await provider.signRaw(message, { algorithm, ...(o.context ? { context: o.context } : {}) });
      if (r.algorithm !== algorithm) throw new SignerError("algorithm_mismatch", `${provider.name} signed with ${r.algorithm}, not ${algorithm}`);
      if (r.keyId !== keyId) throw new SignerError("key_id_mismatch", `${provider.name} signed with key ${r.keyId}, not ${keyId}`);
      if (isMlDsa(algorithm)) await loadSignerPq();
      if (!verifySignature(algorithm, publicKey, message, r.signature, o.context)) {
        throw new SignerError("bad_signature", `${provider.name}'s signature does not verify under key ${keyId}'s published public key (${fingerprint.slice(0, 16)}…)`);
      }
      return new Uint8Array(r.signature);
    },
  };
}
