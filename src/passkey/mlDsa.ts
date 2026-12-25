// Post-quantum passkeys (4 Dec): a WebAuthn credential whose key is ML-DSA (FIPS 204), as RFC 9964 (May 2026) puts it
// in COSE, verified here the day Apple, Google, Microsoft or a security key ships one. Nothing else changes: the
// passkey signs the same bytes (authenticatorData ‖ SHA-256(clientDataJSON)) over the same challenge
// (SHA-256("purser/approve/v1" ‖ terms_sha256)), and every check around the signature stays as it is for ES256.
//
// The COSE key, exactly as RFC 9964 registers it (sections 3, 5, 8.1.1 to 8.1.3):
//   kty (label 1)  = 7, AKP ("Algorithm Key Pair")
//   alg (label 3)  = -48 ML-DSA-44, -49 ML-DSA-65, -50 ML-DSA-87 (REQUIRED for every AKP key)
//   pub (label -1) = bstr, the FIPS 204 public key (pkEncode): 1312, 1952 or 2592 bytes (REQUIRED)
//   priv (label -2) MUST NOT be present in a public key
// Signatures are the FIPS 204 encoding (2420, 3309 or 4627 bytes), pure ML-DSA (never HashML-DSA) with the empty
// context string (RFC 9964 section 5). A key is refused unless all of that holds; nothing is guessed.
//
// The fingerprint a person compares (src/passkey/ledger.ts) is SHA-256 of the key's SubjectPublicKeyInfo, as the phone
// computes it from getPublicKey(): for ML-DSA, RFC 9881 section 4: AlgorithmIdentifier with the NIST OID
// (2.16.840.1.101.3.4.3.17, .18, .19) and no parameters, and the raw public key as the BIT STRING.
//
// The library is @noble/post-quantum (pinned exactly, docs/security/post-quantum.md), loaded lazily as the hybrid
// checkpoints load it (src/audit/pq.ts): loadPasskeyMlDsa() (a dynamic import; the async verifier awaits it), or in
// Node synchronously the first time a post-quantum passkey's signature is checked. Where it cannot be loaded, a
// post-quantum signature is refused, never passed.

import type * as MlDsa from "@noble/post-quantum/ml-dsa.js";
import { mlDsaVerifyDual, type MlDsaLevel } from "../crypto/pqVerify.js";

/** COSE key type AKP (RFC 9964 section 8.1.2). */
export const COSE_KTY_AKP = 7;
/** COSE key labels: kty, alg (common), pub and priv (AKP, RFC 9964 section 8.1.3). */
const KTY = 1, ALG = 3, PUB = -1, PRIV = -2;

export interface MlDsaParams { name: "ML-DSA-44" | "ML-DSA-65" | "ML-DSA-87"; publicKey: number; signature: number; oid: string; lib: "ml_dsa44" | "ml_dsa65" | "ml_dsa87" }

/** The three COSE algorithms of RFC 9964, with FIPS 204 Table 2 sizes (bytes) and RFC 9881 OIDs. */
export const ML_DSA_COSE: Readonly<Record<number, MlDsaParams>> = {
  [-48]: { name: "ML-DSA-44", publicKey: 1312, signature: 2420, oid: "2.16.840.1.101.3.4.3.17", lib: "ml_dsa44" },
  [-49]: { name: "ML-DSA-65", publicKey: 1952, signature: 3309, oid: "2.16.840.1.101.3.4.3.18", lib: "ml_dsa65" },
  [-50]: { name: "ML-DSA-87", publicKey: 2592, signature: 4627, oid: "2.16.840.1.101.3.4.3.19", lib: "ml_dsa87" },
};

/**
 * The COSE algorithms a new passkey may have, in the order the browser is asked for them (WebAuthn: the Relying
 * Party's order is its preference): ML-DSA-87, ML-DSA-65, ML-DSA-44, then ES256 (-7, every platform today) and RS256
 * (-257, some Windows Hello keys). A platform skips an algorithm it does not support, so today's pick ES256 as before.
 * ML-DSA-87 first since 4 Dec 2026: the highest security level an authenticator offers (CIRG statement 1,
 * https://cirg.org/statements/1/: "choose the highest security level each application can support").
 */
export const PASSKEY_ALGORITHMS = [-50, -49, -48, -7, -257] as const;

/** The name of a passkey's COSE algorithm, for what a check says. */
export function coseAlgName(alg: number | null | undefined): string {
  if (alg === -7) return "ES256";
  if (alg === -257) return "RS256";
  return typeof alg === "number" && ML_DSA_COSE[alg] ? ML_DSA_COSE[alg].name : `COSE algorithm ${String(alg)}`;
}

/** Whether a decoded COSE key says it is an AKP key (kty 7): such a key is checked here, never by the ES256 path. */
export const isAkpKey = (cose: Map<number, unknown>): boolean => cose.get(KTY) === COSE_KTY_AKP;

/** An ML-DSA public key read from its COSE key: the parameters and the raw key. */
export interface MlDsaKey { alg: number; params: MlDsaParams; pub: Uint8Array }

/** The ML-DSA key of a COSE AKP key, or an Error saying why it is not one (RFC 9964 sections 3, 5 and 7.3). */
export function mlDsaKeyOf(cose: Map<number, unknown>): MlDsaKey | Error {
  if (cose.get(KTY) !== COSE_KTY_AKP) return new Error(`not a COSE AKP key (kty ${String(cose.get(KTY))})`);
  const alg = cose.get(ALG);
  const params = typeof alg === "number" ? ML_DSA_COSE[alg] : undefined;
  if (!params) return new Error(`the AKP key's algorithm ${String(alg)} is not ML-DSA-44 (-48), ML-DSA-65 (-49) or ML-DSA-87 (-50)`);
  if (cose.has(PRIV)) return new Error("the passkey's public key carries a private key (AKP priv)");
  const pub = cose.get(PUB);
  if (!(pub instanceof Uint8Array)) return new Error(`the ${params.name} key has no public key bytes (AKP pub)`);
  if (pub.length !== params.publicKey) return new Error(`an ${params.name} public key is ${params.publicKey} bytes, not ${pub.length}`);
  return { alg: alg as number, params, pub };
}

type Lib = typeof MlDsa;
let lib: Lib | null = null;
let blocked = false;

/** Loads the ML-DSA code (a dynamic import, so a Worker evaluates it only when a post-quantum passkey is checked). */
export async function loadPasskeyMlDsa(): Promise<boolean> {
  if (lib) return true;
  if (blocked) return false;
  try {
    lib = await import("@noble/post-quantum/ml-dsa.js");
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
    const mod = p?.getBuiltinModule?.("node:module") as { createRequire?: (from: string) => (id: string) => Lib } | undefined;
    const { url } = import.meta as { url?: unknown }; // the site Worker's types know no import.meta.url (./worker/tsconfig.json)
    if (mod?.createRequire && typeof url === "string") lib = mod.createRequire(url)("@noble/post-quantum/ml-dsa.js");
  } catch { /* not installed, or no require here (a Worker): loadPasskeyMlDsa() is the way */ }
  return lib;
}

/** Tests: as if the library were not installed (true), or back to normal (false). */
export function simulatePasskeyMlDsaMissing(missing: boolean): void {
  blocked = missing;
  if (missing) lib = null;
}

/**
 * Whether `signature` is `key`'s ML-DSA signature over `data` (pure ML-DSA, empty context). Synchronous, so the
 * execution guard can call it. Throws only when the library is not loaded; a malformed signature is false.
 */
export function mlDsaVerifies(key: MlDsaKey, data: Uint8Array, signature: Uint8Array): boolean {
  const l = ml();
  if (!l) throw new Error(`${key.params.name} cannot be checked here: @noble/post-quantum is not installed or not loaded`);
  if (signature.length !== key.params.signature) return false;
  // Both noble and, where it passes its self-test, the platform's own ML-DSA must accept (src/crypto/pqVerify.ts).
  return mlDsaVerifyDual({ level: Number(key.params.name.slice(7)) as MlDsaLevel, publicKey: key.pub, message: data, signature, noble: l[key.params.lib], where: "passkey" });
}

/** DER: a tag, its length and its contents. */
function der(tag: number, body: Uint8Array): Uint8Array {
  const n = body.length;
  const len = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : n < 0x10000 ? [0x82, n >> 8, n & 0xff] : [0x83, n >> 16, (n >> 8) & 0xff, n & 0xff];
  const out = new Uint8Array(1 + len.length + n);
  out[0] = tag;
  out.set(len, 1);
  out.set(body, 1 + len.length);
  return out;
}

/** An OID's DER contents (base-128 arcs, the first two combined). */
function oidBytes(oid: string): Uint8Array {
  const arcs = oid.split(".").map(Number);
  const out: number[] = [];
  for (const arc of [arcs[0]! * 40 + arcs[1]!, ...arcs.slice(2)]) {
    const b = [arc & 0x7f];
    for (let v = arc >>> 7; v > 0; v >>>= 7) b.unshift((v & 0x7f) | 0x80);
    out.push(...b);
  }
  return Uint8Array.from(out);
}

/** The key's SubjectPublicKeyInfo, DER (RFC 9881 section 4): what a phone's getPublicKey() gives for it. */
export function mlDsaSpki(key: MlDsaKey): Uint8Array {
  const algorithm = der(0x30, der(0x06, oidBytes(key.params.oid)));
  const bits = new Uint8Array(1 + key.pub.length);
  bits.set(key.pub, 1); // no unused bits
  const subjectPublicKey = der(0x03, bits);
  const all = new Uint8Array(algorithm.length + subjectPublicKey.length);
  all.set(algorithm, 0);
  all.set(subjectPublicKey, algorithm.length);
  return der(0x30, all);
}
