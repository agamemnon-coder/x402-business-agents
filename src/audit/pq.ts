// Hybrid post-quantum signatures (30 Nov; docs/security/post-quantum.md): ML-DSA-65 (FIPS 204) beside Ed25519 on the
// audit checkpoints and the signed manifests of the audit pack and the compliance evidence; since 4 Dec also on each
// money row's intent and on the engine's countersignature of a /try proof bundle. A record signed this way
// names its scheme (sig_scheme "ed25519+ml-dsa-65") inside what both keys sign, and verifies only when BOTH signatures
// do: a forger who can make Ed25519 signatures (a large quantum computer running Shor's algorithm, one day) still has to
// forge ML-DSA-65, and a forger who breaks ML-DSA-65 (a flaw in a young scheme or in this library) still has to forge
// Ed25519. Records signed before carry Ed25519 alone and are labelled so.
//
// No new secret: the ML-DSA-65 key pair is derived from the Ed25519 key's 32-byte seed, HKDF-SHA256 with its own salt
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

import { createHash, hkdfSync, type KeyObject } from "node:crypto";
import type { ml_dsa65 as MlDsa65 } from "@noble/post-quantum/ml-dsa.js";

/** The scheme of a record signed with both keys. */
export const HYBRID_SCHEME = "ed25519+ml-dsa-65" as const;
/** What a record without a scheme marker is: signed with Ed25519 alone (every record made before 30 Nov). */
export const ED25519_ONLY = "ed25519" as const;
export type SigScheme = typeof HYBRID_SCHEME | typeof ED25519_ONLY;

/** HKDF-SHA256 info for the ML-DSA-65 seed: domain separation from every other key derived from the same seed. */
export const ML_DSA_INFO = "purser/checkpoint/ml-dsa-65/v1";
const ML_DSA_SALT = "purser.hybrid-signature/v1";

/** The library, pinned exactly in package.json (docs/security/post-quantum.md, docs/security/cbom.cdx.json). */
export const PQ_LIBRARY = "@noble/post-quantum";

/** FIPS 204 sizes for ML-DSA-65, in bytes, and their base64url lengths (no padding). */
export const ML_DSA_65 = { publicKey: 1952, signature: 3309, publicKeyB64: 2603, signatureB64: 4412 } as const;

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
  /** A deploy's code manifest (4 Dec; src/codeTransparency/, docs/security/code-transparency.md). */
  codeManifest: "purser.code-manifest/v1",
} as const;
export type PqContext = keyof typeof PQ_CONTEXT;

export interface PqSigner {
  secretKey: Uint8Array;
  /** The raw ML-DSA-65 public key, base64url (1952 bytes). */
  publicKey: string;
  /** The first 16 hex of SHA-256 over the raw public key, as an Ed25519 key's id. */
  keyId: string;
}

type Lib = typeof MlDsa65;
let lib: Lib | null = null;
let blocked = false;

/** Loads the ML-DSA-65 code (a dynamic import, so a Worker evaluates it only here). True when it is there. */
export async function loadPq(): Promise<boolean> {
  if (lib) return true;
  if (blocked) return false;
  try {
    lib = (await import("@noble/post-quantum/ml-dsa.js")).ml_dsa65;
  } catch {
    return false;
  }
  return true;
}

/** The library when loaded; in Node, loaded now (synchronously) the first time it is needed; else null. */
function ml(): Lib | null {
  if (lib || blocked) return lib;
  try {
    const p = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
    const mod = p?.getBuiltinModule?.("node:module") as { createRequire?: (from: string) => (id: string) => { ml_dsa65: Lib } } | undefined;
    if (mod?.createRequire && typeof import.meta.url === "string") lib = mod.createRequire(import.meta.url)("@noble/post-quantum/ml-dsa.js").ml_dsa65;
  } catch { /* not installed, or no require here (a Worker): loadPq() is the way */ }
  return lib;
}

/** Whether ML-DSA-65 can be used here (loads it in Node when it can). */
export const pqAvailable = (): boolean => ml() !== null;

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

function need(): Lib {
  const l = ml();
  if (!l) throw new Error(`ML-DSA-65 is not available: ${PQ_LIBRARY} is not installed or not loaded (loadPq)`);
  return l;
}

/**
 * HKDF-SHA256 info for the code transparency key's ML-DSA-65 half (4 Dec): derived from that key's own Ed25519 seed,
 * under its own label, so it is never the same key as a checkpoint's even from the same seed.
 */
export const ML_DSA_CODE_INFO = "purser/code-manifest/ml-dsa-65/v1";

/** The ML-DSA-65 key pair derived from an Ed25519 seed (32 bytes): HKDF-SHA256 (salt, info: ML_DSA_INFO unless named), then KeyGen. */
export function mlDsaFromSeed(edSeed: Uint8Array, info: string = ML_DSA_INFO): PqSigner {
  if (edSeed.length !== 32) throw new Error(`an Ed25519 seed is 32 bytes, not ${edSeed.length}`);
  const seed = new Uint8Array(hkdfSync("sha256", edSeed, ML_DSA_SALT, info, 32));
  const { secretKey, publicKey } = need().keygen(seed);
  const pub = b64u(publicKey);
  return { secretKey, publicKey: pub, keyId: pqKeyIdOf(pub) };
}

// Key generation costs a few milliseconds: once per key object.
const derived = new WeakMap<KeyObject, PqSigner>();

/** The ML-DSA-65 key pair that goes with an Ed25519 private key. Throws when the library is not available. */
export function pqSignerFor(key: KeyObject): PqSigner {
  let s = derived.get(key);
  if (!s) derived.set(key, (s = mlDsaFromSeed(ed25519Seed(key))));
  return s;
}

/** ML-DSA-65 over the message (deterministic), under the context of its kind of record; base64url. */
export function pqSign(ctx: PqContext, message: string, s: PqSigner): string {
  return b64u(need().sign(enc.encode(message), s.secretKey, { context: enc.encode(PQ_CONTEXT[ctx]), extraEntropy: false }));
}

/**
 * Whether an ML-DSA-65 signature (base64url) verifies over the message with the public key (base64url): true, false,
 * or "unavailable" when the library is not there (the ML-DSA-65 half was not checked: never to be read as verified).
 */
export function pqVerify(ctx: PqContext, message: string, signature: string, publicKey: string): boolean | "unavailable" {
  const l = ml();
  if (!l) return "unavailable";
  try {
    const sig = Buffer.from(signature, "base64url"), pub = Buffer.from(publicKey, "base64url");
    if (sig.length !== ML_DSA_65.signature || pub.length !== ML_DSA_65.publicKey) return false;
    return l.verify(sig, enc.encode(message), pub, { context: enc.encode(PQ_CONTEXT[ctx]) });
  } catch {
    return false;
  }
}

const B64URL = /^[A-Za-z0-9_-]+$/;
/** A raw ML-DSA-65 public key, base64url. */
export const isMlDsaPublicKey = (s: unknown): s is string => typeof s === "string" && s.length === ML_DSA_65.publicKeyB64 && B64URL.test(s);
/** An ML-DSA-65 signature, base64url. */
export const isMlDsaSignature = (s: unknown): s is string => typeof s === "string" && s.length === ML_DSA_65.signatureB64 && B64URL.test(s);

/** How a record's scheme is said to a reader. */
export function schemeWords(scheme: SigScheme): string {
  return scheme === HYBRID_SCHEME ? "Ed25519 + ML-DSA-65 (hybrid post-quantum)" : "Ed25519 only (signed before hybrid signatures)";
}
