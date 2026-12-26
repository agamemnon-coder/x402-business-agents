// Hybrid post-quantum signatures (30 Nov; docs/security/post-quantum.md): ML-DSA-65 (FIPS 204) beside Ed25519 on the
// audit checkpoints and the signed manifests of the audit pack and the compliance evidence; since 4 Dec also on each
// money row's intent and on the engine's countersignature of a /try proof bundle. A record signed this way
// names its scheme (sig_scheme "ed25519+ml-dsa-65") inside what both keys sign, and verifies only when BOTH signatures
// do: a forger who can make Ed25519 signatures (a large quantum computer running Shor's algorithm, one day) still has to
// forge ML-DSA-65, and a forger who breaks ML-DSA-65 (a flaw in a young scheme or in this library) still has to forge
// Ed25519. Records signed before carry Ed25519 alone and are labelled so.
//
// 25 Dec: the runner's ML-DSA key can be made on its own (mlDsaFromOwnSeed, src/audit/pqSeed.ts): 32 random bytes that
// share nothing with the Ed25519 key, so whoever gets one of the two files still lacks the other. New keys are made so
// (npm run verify-audit -- keygen); a chain begun with the derived key keeps it until its next rotation.
//
// The derived key (Purser Cloud's, and a runner key made before 25 Dec): the ML-DSA-65 key pair is derived from the Ed25519 key's 32-byte seed, HKDF-SHA256 with its own salt
// and info ML_DSA_INFO, then ML-DSA-65 key generation from that 32-byte seed (FIPS 204 ML-DSA.KeyGen_internal). The
// seed is what the PKCS#8 file holds and what Purser Cloud derives from its Worker secret. Someone who solves the
// discrete logarithm of the Ed25519 public key learns its secret scalar (SHA-512 of the seed, clamped), not the seed:
// SHA-512 is not undone by it, so the ML-DSA key stays out of their reach.
//
// The library is @noble/post-quantum (pure JavaScript, no native code: the same in Node and in a Cloudflare Worker),
// pinned exactly in package.json; its version, licence and audit status are in docs/security/post-quantum.md. It is
// loaded lazily, never on an ordinary request: loadPq() (a dynamic import: the Worker's engine awaits it where it sets a
// company's checkpoints up), or in Node synchronously the first time a checkpoint is signed or a hybrid record verified.
// A verifier without it still checks the Ed25519 half and says the ML-DSA-65 half was NOT checked (pqVerify answers
// "unavailable"; callers never count that as verified). Signing is deterministic (FIPS 204 allows it; extraEntropy
// false), so the same manifest signs to the same bytes, as Ed25519 does.
//
// 4 Dec: a second hybrid suite at the highest level, "ed25519+ml-dsa-87" (ML-DSA-87, FIPS 204 category 5), for the
// audit checkpoints, the money rows' intents and the proof bundles' countersignature, after CIRG statement 1
// (https://cirg.org/statements/1/: "choose the highest security level each application can support"). Its key is
// derived from the same Ed25519 seed under its own HKDF info (ML_DSA_87_INFO), so it is never the ML-DSA-65 key, and a
// record names its suite inside what both keys sign. The FIPS 204 context strings stay as they are: the suite inside
// the signed body, and the key and signature sizes, already tell the two apart. A new chain is signed with the first
// hybrid suite of the crypto-agility list (src/config/cryptoAgility.ts recordSuiteForNewChains); a chain keeps the
// suite it has, and src/audit/checkpoint.ts refuses a step down. The signed manifests of the audit pack and the
// compliance evidence stay ML-DSA-65.

import { createHash, hkdfSync, type KeyObject } from "node:crypto";
import type { ml_dsa65 as MlDsa65, ml_dsa87 as MlDsa87 } from "@noble/post-quantum/ml-dsa.js";
import { mlDsaVerifyDual } from "../crypto/pqVerify.js";

/** The scheme of a record signed with both keys, ML-DSA-65. */
export const HYBRID_SCHEME = "ed25519+ml-dsa-65" as const;
/** The scheme of a record signed with both keys, ML-DSA-87 (4 Dec). */
export const HYBRID_SCHEME_87 = "ed25519+ml-dsa-87" as const;
/** What a record without a scheme marker is: signed with Ed25519 alone (every record made before 30 Nov). */
export const ED25519_ONLY = "ed25519" as const;
export type HybridScheme = typeof HYBRID_SCHEME | typeof HYBRID_SCHEME_87;
export type SigScheme = HybridScheme | typeof ED25519_ONLY;
/** The ML-DSA parameter set of a hybrid record (FIPS 204: 65 is category 3, 87 category 5). */
export type PqLevel = 65 | 87;
/** Each level's suite, and back. */
export const HYBRID_SCHEMES: Readonly<Record<PqLevel, HybridScheme>> = { 65: HYBRID_SCHEME, 87: HYBRID_SCHEME_87 };
export const levelOfScheme = (s: unknown): PqLevel | null => (s === HYBRID_SCHEME ? 65 : s === HYBRID_SCHEME_87 ? 87 : null);
export const isHybridScheme = (s: unknown): s is HybridScheme => levelOfScheme(s) !== null;

/** HKDF-SHA256 info for the ML-DSA-65 seed: domain separation from every other key derived from the same seed. */
export const ML_DSA_INFO = "purser/checkpoint/ml-dsa-65/v1";
/** HKDF-SHA256 info for the ML-DSA-87 seed (4 Dec): another key than the ML-DSA-65 one, from the same seed. */
export const ML_DSA_87_INFO = "purser/checkpoint/ml-dsa-87/v1";
const ML_DSA_SALT = "purser.hybrid-signature/v1";

/** The library, pinned exactly in package.json (docs/security/post-quantum.md, docs/security/cbom.cdx.json). */
export const PQ_LIBRARY = "@noble/post-quantum";

/** FIPS 204 sizes for ML-DSA-65, in bytes, and their base64url lengths (no padding). */
export const ML_DSA_65 = { publicKey: 1952, signature: 3309, publicKeyB64: 2603, signatureB64: 4412 } as const;
/** FIPS 204 sizes for ML-DSA-87, in bytes, and their base64url lengths (no padding). */
export const ML_DSA_87 = { publicKey: 2592, signature: 4627, publicKeyB64: 3456, signatureB64: 6170 } as const;
export const ML_DSA_SIZES: Readonly<Record<PqLevel, { publicKey: number; signature: number; publicKeyB64: number; signatureB64: number }>> = { 65: ML_DSA_65, 87: ML_DSA_87 };

/**
 * The FIPS 204 context string each kind of record is signed under, so a signature over one kind is never valid as
 * another (the records' own schema names, which their signed bodies also carry).
 */
export const PQ_CONTEXT = {
  checkpoint: "purser.checkpoint/v1",
  manifest: "purser.signed-manifest/v1",
  /** A money row's intent (4 Dec): signed per money row, before the row is committed. */
  intent: "purser.checkpoint-intent/v1",
  /** The engine's countersignature on a /try proof bundle (4 Dec; src/proof/bundleSignature.ts). */
  proofBundle: "purser.proof-bundle/v2",
  /** A signed tree head of a company's approver-key log (4 Dec; src/keylog/head.ts, docs/security/key-transparency.md). */
  keyLogHead: "purser.keylog.head/v1",
  /** A signed tree head of a company's approval log (25 Dec; src/approvallog/, docs/security/approval-log.md). */
  approvalLogHead: "purser.approval-log.head/v1",
  /** A deploy's code manifest (4 Dec; src/codeTransparency/, docs/security/code-transparency.md). */
  codeManifest: "purser.code-manifest/v1",
  /** The measured engine's image manifest (4 Dec; src/attest/engineManifest.ts, docs/security/confidential-engine.md). */
  engineImage: "purser.engine-image-manifest/v1",
  /** A key rotation: the old key and the new key each sign the rotation's hash (4 Dec; src/crypto/rotation/). */
  keyRotation: "purser.key-rotation/v1",
  /** A signed tree head of a company's key-rotation log (4 Dec; src/crypto/rotation/log.ts). */
  keyRotationHead: "purser.key-rotation.head/v1",
  /** A message between Purser and an approval notary, end to end (4 Dec; src/notary/link.ts). */
  notaryLink: "purser.notary-link/v1",
  /** The nightly agent run's record (25 Dec; src/nightly/agentsNight.ts seal). */
  agentsNight: "purser.agents-night/v1",
  /** The head log's own checkpoint, beside its Ed25519 signature (25 Dec; src/witness/tlog.ts). */
  headLog: "purser.head-log/v1",
  /** The hybrid co-signature on a transparency statement logged in Rekor (4 Dec; src/transparency/hybridCosign.ts). */
  transparencyStatement: "purser.transparency-statement.hybrid/v1",
  /** A payment's dispute evidence pack (10 Dec; src/evidence/disputePack.ts, docs/evidence-for-disputes.md). */
  disputeEvidence: "purser.dispute-evidence/v1",
  /** A payment's whole authorisation dossier (24 Dec; src/dossier/signature.ts, docs/dossier.md). */
  paymentDossier: "purser.payment-dossier/v1",
} as const;
export type PqContext = keyof typeof PQ_CONTEXT;

export interface PqSigner {
  /** The ML-DSA parameter set: 65 (also when absent: a signer made before 4 Dec) or 87. */
  level?: PqLevel;
  secretKey: Uint8Array;
  /** The raw ML-DSA public key, base64url (1952 bytes for ML-DSA-65, 2592 for ML-DSA-87). */
  publicKey: string;
  /** The first 16 hex of SHA-256 over the raw public key, as an Ed25519 key's id. */
  keyId: string;
}

type Lib = typeof MlDsa65;
interface Libs { 65: Lib; 87: typeof MlDsa87 }
let lib: Libs | null = null;
let blocked = false;

/** Loads the ML-DSA code (a dynamic import, so a Worker evaluates it only here). True when it is there. */
export async function loadPq(): Promise<boolean> {
  if (lib) return true;
  if (blocked) return false;
  try {
    const m = await import("@noble/post-quantum/ml-dsa.js");
    lib = { 65: m.ml_dsa65, 87: m.ml_dsa87 };
  } catch {
    return false;
  }
  return true;
}

/** The library when loaded; in Node, loaded now (synchronously) the first time it is needed; else null. */
function libs(): Libs | null {
  if (lib || blocked) return lib;
  try {
    const p = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
    const mod = p?.getBuiltinModule?.("node:module") as { createRequire?: (from: string) => (id: string) => { ml_dsa65: Lib; ml_dsa87: typeof MlDsa87 } } | undefined;
    if (mod?.createRequire && typeof import.meta.url === "string") {
      const m = mod.createRequire(import.meta.url)("@noble/post-quantum/ml-dsa.js");
      lib = { 65: m.ml_dsa65, 87: m.ml_dsa87 };
    }
  } catch { /* not installed, or no require here (a Worker): loadPq() is the way */ }
  return lib;
}
const ml = (level: PqLevel): Lib | null => libs()?.[level] ?? null;

/** Whether ML-DSA can be used here (loads it in Node when it can). */
export const pqAvailable = (): boolean => libs() !== null;

/** Tests: as if the library were not installed (true), or back to normal (false). */
export function simulatePqMissing(missing: boolean): void {
  blocked = missing;
  if (missing) lib = null;
}

const enc = new TextEncoder();
const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");

export const pqKeyIdOf = (publicKey: string): string => createHash("sha256").update(Buffer.from(publicKey, "base64url")).digest("hex").slice(0, 16);

/** The 32-byte seed of an Ed25519 private key (its JWK d: what its PKCS#8 file holds). */
export function ed25519Seed(key: KeyObject): Uint8Array {
  if (key.type !== "private" || key.asymmetricKeyType !== "ed25519") throw new Error("an ML-DSA-65 key is derived from an Ed25519 private key");
  const d = key.export({ format: "jwk" }).d;
  if (typeof d !== "string") throw new Error("the Ed25519 key has no seed");
  const seed = Buffer.from(d, "base64url");
  if (seed.length !== 32) throw new Error(`an Ed25519 seed is 32 bytes, not ${seed.length}`);
  return seed;
}

function need(level: PqLevel): Lib {
  const l = ml(level);
  if (!l) throw new Error(`ML-DSA-${level} is not available: ${PQ_LIBRARY} is not installed or not loaded (loadPq)`);
  return l;
}

/**
 * HKDF-SHA256 info for the code transparency key's ML-DSA-65 half (4 Dec): derived from that key's own Ed25519 seed,
 * under its own label, so it is never the same key as a checkpoint's even from the same seed.
 */
export const ML_DSA_CODE_INFO = "purser/code-manifest/ml-dsa-65/v1";

/** The level of a signer (one made before 4 Dec names none: ML-DSA-65). */
export const levelOf = (s: PqSigner): PqLevel => s.level ?? 65;

/**
 * The ML-DSA key pair derived from an Ed25519 seed (32 bytes): HKDF-SHA256 (salt, and the info `info` names, else
 * ML_DSA_INFO for ML-DSA-65 or ML_DSA_87_INFO for ML-DSA-87), then KeyGen.
 */
export function mlDsaFromSeed(edSeed: Uint8Array, level: PqLevel = 65, info: string = level === 87 ? ML_DSA_87_INFO : ML_DSA_INFO): PqSigner {
  if (edSeed.length !== 32) throw new Error(`an Ed25519 seed is 32 bytes, not ${edSeed.length}`);
  const seed = new Uint8Array(hkdfSync("sha256", edSeed, ML_DSA_SALT, info, 32));
  const { secretKey, publicKey } = need(level).keygen(seed);
  const pub = b64u(publicKey);
  return { level, secretKey, publicKey: pub, keyId: pqKeyIdOf(pub) };
}

// Key generation costs a few milliseconds: once per key object and level.
const derived = new WeakMap<KeyObject, Partial<Record<PqLevel, PqSigner>>>();

const OWN_SEED_SALT = "purser.ml-dsa-own-seed/v1";
const ownSeed = new WeakMap<Uint8Array, Map<string, PqSigner>>();

/**
 * The ML-DSA key pair from a seed of its own (32 random bytes that are not the Ed25519 key's; src/audit/pqSeed.ts), one
 * per level, under its own HKDF salt: the same bytes used as an Ed25519 seed by mistake would still give another key
 * than the derived one. `info`: the key's use, when it is not the checkpoint's. Kept per seed object.
 */
export function mlDsaFromOwnSeed(seed: Uint8Array, level: PqLevel = 65, info: string = level === 87 ? ML_DSA_87_INFO : ML_DSA_INFO): PqSigner {
  if (seed.length !== 32) throw new Error(`an ML-DSA seed is 32 bytes, not ${seed.length}`);
  let m = ownSeed.get(seed);
  if (!m) ownSeed.set(seed, (m = new Map()));
  const use = `${level}|${info}`;
  let s = m.get(use);
  if (!s) {
    const { secretKey, publicKey } = need(level).keygen(new Uint8Array(hkdfSync("sha256", seed, OWN_SEED_SALT, info, 32)));
    const pub = b64u(publicKey);
    m.set(use, (s = { level, secretKey, publicKey: pub, keyId: pqKeyIdOf(pub) }));
  }
  return s;
}

/** The ML-DSA key pair (ML-DSA-65 unless `level` is 87) that goes with an Ed25519 private key. Throws without the library. */
export function pqSignerFor(key: KeyObject, level: PqLevel = 65): PqSigner {
  let m = derived.get(key);
  if (!m) derived.set(key, (m = {}));
  return (m[level] ??= mlDsaFromSeed(ed25519Seed(key), level));
}

/** ML-DSA at the signer's level over the message (deterministic), under the context of its kind of record; base64url. */
export function pqSign(ctx: PqContext, message: string, s: PqSigner): string {
  return b64u(need(levelOf(s)).sign(enc.encode(message), s.secretKey, { context: enc.encode(PQ_CONTEXT[ctx]), extraEntropy: false }));
}

/**
 * Whether an ML-DSA signature (base64url) at `level` (65 unless said) verifies over the message with the public key
 * (base64url): true, false (a key or a signature of another level's size included), or "unavailable" when the library
 * is not there (the ML-DSA half was not checked: never to be read as verified).
 */
export function pqVerify(ctx: PqContext, message: string, signature: string, publicKey: string, level: PqLevel = 65): boolean | "unavailable" {
  const l = ml(level);
  if (!l) return "unavailable";
  try {
    const sig = Buffer.from(signature, "base64url"), pub = Buffer.from(publicKey, "base64url");
    if (sig.length !== ML_DSA_SIZES[level].signature || pub.length !== ML_DSA_SIZES[level].publicKey) return false;
    // noble and, where it passes its self-test and honours the context, the platform's own ML-DSA (src/crypto/pqVerify.ts).
    return mlDsaVerifyDual({ level, publicKey: pub, message: enc.encode(message), signature: sig, context: enc.encode(PQ_CONTEXT[ctx]), noble: l, where: ctx });
  } catch {
    return false;
  }
}

const B64URL = /^[A-Za-z0-9_-]+$/;
/** A raw ML-DSA public key at `level` (65 unless said), base64url. */
export const isMlDsaPublicKey = (s: unknown, level: PqLevel = 65): s is string => typeof s === "string" && s.length === ML_DSA_SIZES[level].publicKeyB64 && B64URL.test(s);
/** An ML-DSA signature at `level` (65 unless said), base64url. */
export const isMlDsaSignature = (s: unknown, level: PqLevel = 65): s is string => typeof s === "string" && s.length === ML_DSA_SIZES[level].signatureB64 && B64URL.test(s);
/** The level of a raw ML-DSA public key by its size, or null when it is neither. */
export const mlDsaKeyLevel = (s: unknown): PqLevel | null => (isMlDsaPublicKey(s, 65) ? 65 : isMlDsaPublicKey(s, 87) ? 87 : null);

/** How a record's scheme is said to a reader. */
export function schemeWords(scheme: SigScheme): string {
  return scheme === HYBRID_SCHEME ? "Ed25519 + ML-DSA-65 (hybrid post-quantum)"
    : scheme === HYBRID_SCHEME_87 ? "Ed25519 + ML-DSA-87 (hybrid post-quantum, the highest level)"
      : "Ed25519 only (signed before hybrid signatures)";
}
