// X-Wing (draft-connolly-cfrg-xwing-kem; ML-KEM-768 + X25519) for Purser Cloud's Worker bundle (12 Dec 2026), built
// from the parts the bundle can carry: @noble/post-quantum's ML-KEM-768 alone and @noble/curves' X25519, instead of
// @noble/post-quantum's hybrid module, which brings every other hybrid with it (P-256, P-384 and their curve code:
// test/cloud-engine-bundle.test.ts holds the Worker under 3 MiB gzipped). The combiner is the draft's, exactly as
// written (its security argument holds only so): ss = SHA3-256(ss_M ‖ ss_X ‖ ct_X ‖ pk_X ‖ "\.//^\"). The key is
// expanded from its 32-byte seed with SHAKE256 to 96 bytes, as the draft says. test/pq-cloud-composite.test.ts holds
// every output to src/crypto/pqenc/kems.ts X_WING (held there to the draft's own vectors) byte for byte.
import { x25519 } from "@noble/curves/ed25519.js";
import { sha3_256, shake256 } from "@noble/hashes/sha3.js";
import type * as MlKem from "@noble/post-quantum/ml-kem.js";

// ML-KEM-768 is loaded lazily (12 Dec 2026): the Cloud Worker awaits loadXwing() when its PQ data-key secret is set
// (cloud/src/worker.ts); in Node it is required synchronously the first time it is needed. Without it, every function
// here throws: a data key is never wrapped or opened without its post-quantum half.
type MlKem768 = typeof MlKem.ml_kem768;
let kemLib: MlKem768 | null = null;
/** Loads ML-KEM-768 (a dynamic import). True when it is there. */
export async function loadXwing(): Promise<boolean> {
  if (kemLib) return true;
  try { kemLib = (await import("@noble/post-quantum/ml-kem.js")).ml_kem768; } catch { return false; }
  return true;
}
function ml_kem(): MlKem768 {
  if (kemLib) return kemLib;
  const p = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
  const mod = p?.getBuiltinModule?.("node:module") as { createRequire?: (from: string) => (id: string) => { ml_kem768: MlKem768 } } | undefined;
  if (mod?.createRequire && typeof import.meta.url === "string") kemLib = mod.createRequire(import.meta.url)("@noble/post-quantum/ml-kem.js").ml_kem768;
  if (!kemLib) throw new Error("ML-KEM-768 is not loaded here: await loadXwing() first");
  return kemLib;
}

const LABEL = new Uint8Array([0x5c, 0x2e, 0x2f, 0x2f, 0x5e, 0x5c]);
const PK_M = 1184, CT_M = 1088;

const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const need = (what: string, b: Uint8Array, n: number) => { if (!(b instanceof Uint8Array) || b.length !== n) throw new Error(`${what} is ${b?.length ?? "no"} bytes, not ${n}`); };
const combine = (ssM: Uint8Array, ssX: Uint8Array, ctX: Uint8Array, pkX: Uint8Array) => sha3_256(cat(ssM, ssX, ctX, pkX, LABEL));

function expand(seed: Uint8Array): { pkM: Uint8Array; skM: Uint8Array; skX: Uint8Array; pkX: Uint8Array } {
  need("an X-Wing seed", seed, 32);
  const e = shake256(seed, { dkLen: 96 });
  const { publicKey: pkM, secretKey: skM } = ml_kem().keygen(e.subarray(0, 64));
  const skX = e.slice(64, 96);
  return { pkM, skM, skX, pkX: x25519.getPublicKey(skX) };
}

/** The 1216-byte public key of a 32-byte decapsulation key (its seed). */
export function xwingKeygen(seed: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array } {
  const k = expand(seed);
  return { publicKey: cat(k.pkM, k.pkX), secretKey: Uint8Array.from(seed) };
}

/** Encapsulation with 64 bytes of randomness: a 1120-byte ciphertext and a 32-byte shared secret. */
export function xwingEncap(publicKey: Uint8Array, randomness: Uint8Array): { enc: Uint8Array; sharedSecret: Uint8Array } {
  need("an X-Wing public key", publicKey, PK_M + 32);
  need("X-Wing encapsulation randomness", randomness, 64);
  const pkM = publicKey.subarray(0, PK_M), pkX = publicKey.subarray(PK_M);
  const { cipherText: ctM, sharedSecret: ssM } = ml_kem().encapsulate(pkM, randomness.subarray(0, 32));
  const ekX = randomness.subarray(32, 64);
  const ctX = x25519.getPublicKey(ekX);
  const ssX = x25519.getSharedSecret(ekX, pkX);
  return { enc: cat(ctM, ctX), sharedSecret: combine(ssM, ssX, ctX, pkX) };
}

/** Decapsulation with the 32-byte seed (implicit rejection: a changed ciphertext gives another secret, never an error). */
export function xwingDecap(enc: Uint8Array, seed: Uint8Array): Uint8Array {
  need("an X-Wing ciphertext", enc, CT_M + 32);
  const k = expand(seed);
  const ctM = enc.subarray(0, CT_M), ctX = enc.subarray(CT_M);
  return combine(ml_kem().decapsulate(ctM, k.skM), x25519.getSharedSecret(k.skX, ctX), ctX, k.pkX);
}
