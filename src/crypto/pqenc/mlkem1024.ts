// ML-KEM-1024 (FIPS 203, category 5) alone, as a KEM of Purser's post-quantum encryption: the KEM of the CNSA 2.0 suite
// (./suites.ts SUITE_ML_KEM_1024, X-PLAN-022). The decapsulation key is kept as its 64-byte seed d || z (FIPS 203
// ML-KEM.KeyGen_internal, as draft-ietf-hpke-pq keeps it) and expanded at each use; the public key is 1568 bytes, the
// ciphertext 1568, the shared secret 32. Held to NIST's ACVP vectors (test/pq-encryption-cnsa.test.ts, test/pq-vectors.test.ts).
//
// @noble/post-quantum is loaded on first use, as X-Wing's is (./kems.ts): the execution guard's bundle reaches this
// directory, and nothing there may load the library eagerly.

import type { ml_kem1024 as MlKem1024Lib } from "@noble/post-quantum/ml-kem.js";
import { KemError, type Kem } from "./kems.js";

let lib: typeof MlKem1024Lib | null = null;
/** Loads ML-KEM-1024's code (a dynamic import); false where it cannot be loaded. */
export async function loadMlKem1024(): Promise<boolean> {
  if (lib) return true;
  try { lib = (await import("@noble/post-quantum/ml-kem.js")).ml_kem1024; } catch { return false; }
  return true;
}
function mlkem(): typeof MlKem1024Lib {
  if (lib) return lib;
  try {
    const p = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
    const mod = p?.getBuiltinModule?.("node:module") as { createRequire?: (from: string) => (id: string) => { ml_kem1024: typeof MlKem1024Lib } } | undefined;
    if (mod?.createRequire && typeof import.meta.url === "string") lib = mod.createRequire(import.meta.url)("@noble/post-quantum/ml-kem.js").ml_kem1024;
  } catch { /* not here: loadMlKem1024() is the way */ }
  if (!lib) throw new Error("ML-KEM-1024 is not loaded here: await loadMlKem1024() before using it");
  return lib;
}

function need(what: string, got: Uint8Array, len: number): void {
  if (!(got instanceof Uint8Array) || got.length !== len) throw new KemError("bad_length", `${what} is ${got?.length ?? "no"} bytes, not ${len}`);
}

export const ML_KEM_1024: Kem = {
  id: "ml-kem-1024",
  families: ["module-lattice (ML-KEM-1024)"],
  publicKeyBytes: 1568,
  secretKeyBytes: 64,
  encBytes: 1568,
  seedBytes: 64,
  encapRandomBytes: 32,
  keygen(seed) {
    need("an ML-KEM-1024 seed (d || z)", seed, 64);
    return { publicKey: mlkem().keygen(seed).publicKey, secretKey: new Uint8Array(seed) };
  },
  encap(publicKey, randomness) {
    need("an ML-KEM-1024 public key", publicKey, 1568);
    need("ML-KEM-1024 encapsulation randomness", randomness, 32);
    const { cipherText, sharedSecret } = mlkem().encapsulate(publicKey, randomness);
    return { enc: cipherText, sharedSecret };
  },
  decap(enc, secretKey, publicKey) {
    need("an ML-KEM-1024 ciphertext", enc, 1568);
    need("an ML-KEM-1024 seed (d || z)", secretKey, 64);
    need("an ML-KEM-1024 public key", publicKey, 1568);
    const k = mlkem().keygen(secretKey);
    // The seed must be the recipient's: a key file whose seed does not give its own public key is refused.
    if (Buffer.compare(Buffer.from(k.publicKey), Buffer.from(publicKey)) !== 0) throw new KemError("bad_key", "the ML-KEM-1024 seed does not give this public key");
    return mlkem().decapsulate(enc, k.secretKey);
  },
};
