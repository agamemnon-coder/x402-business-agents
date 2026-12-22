// HQC as the HQC team's specification v5.1 (2026-11-09) defines it, PRE-STANDARD (docs/security/pq-encryption.md,
// "HQC v5.1 (pre-standard)"): the code-based second KEM family, quasi-cyclic codes, beside X-Wing, never instead of it.
//
// - Named with its version. FIPS 207 is not published (not even as an initial public draft, 4 December 2026), and the
//   HQC team has announced a new sampling algorithm for the draft's comment period, so the standard's outputs will
//   differ. So these KEMs are hqc-128-v5.1, hqc-192-v5.1 and hqc-256-v5.1 (HQC-1, HQC-3, HQC-5), never "hqc-256": that
//   id is kept for FIPS 207 (./kems.ts, UNAVAILABLE). An envelope names each KEM it carries (its header's recipient.kems
//   and enc[].kem), so an archive sealed under v5.1 says so, and keeps opening under its own id when the standard's id
//   is added beside it.
// - Implementation: @webpqc/hqc 0.1.0 (pinned exactly; MIT; TypeScript, no dependencies; by the author of hpke-js; npm
//   provenance: built by GitHub Actions from github.com/dajiaji/webpqc at e303bd06, tag webpqc-hqc-0.1.0). Not audited.
//   Held here to the HQC team's own known answers, all 100 counts of each parameter set from the reference
//   implementation v5.1.0 (gitlab.com/pqc-hqc/hqc at 06567ccb; test/hqc.test.ts, fixture by scripts/hqc-kat.ts), byte
//   for byte: key generation, encapsulation and decapsulation.
// - Side channels: the library follows the reference's countermeasures (no use of the secret vectors' sparsity, no
//   secret-dependent indices, decoders that run the same operations for any word) but JavaScript guarantees no timing.
//   An archive is opened on the owner's machine, not on a request path.
// - Derandomised like every KEM here: key generation takes the 32-byte seed_kem (which is also the secret key, the
//   specification's compressed format), encapsulation takes m || salt (k + 16 bytes) from the caller (src/crypto/random.ts
//   in production; the KAT's DRBG in the tests).
// - Asynchronous: the library's API returns promises, and it is loaded only when an HQC suite is used (it is off by
//   default), so nothing that merely imports the envelope pays for it.

import type * as HqcLib from "@webpqc/hqc";
import { KemError, type AsyncKem } from "./kems.js";

/** The HQC specification these KEMs implement. */
export const HQC_SPEC = "HQC specification v5.1 (2026-11-09), reference implementation v5.1.0; not FIPS 207" as const;
export const HQC_LIBRARY = "@webpqc/hqc 0.1.0" as const;

type Lib = typeof HqcLib;
interface HqcParams {
  /** The specification's name for the parameter set. */
  name: "HQC-1" | "HQC-3" | "HQC-5";
  category: 1 | 3 | 5;
  /** k: the message m's length in bytes. */
  k: number;
  publicKey: number;
  ciphertext: number;
  keyPair(l: Lib, seed: Uint8Array): Promise<[Uint8Array, Uint8Array]>;
  encapsulator(l: Lib, pk: Uint8Array): ReturnType<Lib["createHqc1Encapsulator"]>;
  decapsulator(l: Lib, sk: Uint8Array): ReturnType<Lib["createHqc1Decapsulator"]>;
}

/** The parameter sets of specification v5.1, by Purser's id (sizes: the specification's Table 5, the reference's api.h). */
export const HQC_V51: Readonly<Record<"hqc-128-v5.1" | "hqc-192-v5.1" | "hqc-256-v5.1", HqcParams>> = {
  "hqc-128-v5.1": { name: "HQC-1", category: 1, k: 16, publicKey: 2241, ciphertext: 4433, keyPair: (l, s) => l.deriveHqc1KeyPair(s), encapsulator: (l, pk) => l.createHqc1Encapsulator(pk), decapsulator: (l, sk) => l.createHqc1Decapsulator(sk) },
  "hqc-192-v5.1": { name: "HQC-3", category: 3, k: 24, publicKey: 4514, ciphertext: 8978, keyPair: (l, s) => l.deriveHqc3KeyPair(s), encapsulator: (l, pk) => l.createHqc3Encapsulator(pk), decapsulator: (l, sk) => l.createHqc3Decapsulator(sk) },
  "hqc-256-v5.1": { name: "HQC-5", category: 5, k: 32, publicKey: 7237, ciphertext: 14421, keyPair: (l, s) => l.deriveHqc5KeyPair(s), encapsulator: (l, pk) => l.createHqc5Encapsulator(pk), decapsulator: (l, sk) => l.createHqc5Decapsulator(sk) },
};
export type HqcId = keyof typeof HQC_V51;

const SEED_BYTES = 32;
const SALT_BYTES = 16;
const SHARED_SECRET_BYTES = 32;

/** The library once loaded, never the promise of it (cloud/src/oncePerDb.ts). */
let lib: Lib | null = null;
const loadHqc = async (): Promise<Lib> => (lib ??= await import("@webpqc/hqc"));

function need(what: string, got: Uint8Array, len: number): void {
  if (!(got instanceof Uint8Array) || got.length !== len) throw new KemError("bad_length", `${what} is ${got?.length ?? "no"} bytes, not ${len}`);
}

/** One HQC v5.1 parameter set as an (asynchronous) KEM. */
export function hqcKem(id: HqcId): AsyncKem {
  const p = HQC_V51[id];
  return {
    async: true,
    id,
    families: [`quasi-cyclic codes (${p.name}, HQC specification v5.1, pre-standard)`],
    publicKeyBytes: p.publicKey,
    secretKeyBytes: SEED_BYTES,
    encBytes: p.ciphertext,
    seedBytes: SEED_BYTES,
    encapRandomBytes: p.k + SALT_BYTES,
    async keygen(seed) {
      need(`an ${p.name} seed`, seed, SEED_BYTES);
      const [publicKey, secretKey] = await p.keyPair(await loadHqc(), seed);
      return { publicKey, secretKey };
    },
    async encap(publicKey, randomness) {
      need(`an ${p.name} public key`, publicKey, p.publicKey);
      need(`${p.name} encapsulation randomness (m || salt)`, randomness, p.k + SALT_BYTES);
      let e;
      // The library refuses a public key with an unused bit set: not a key, whatever its length.
      try { e = await p.encapsulator(await loadHqc(), publicKey); } catch { throw new KemError("bad_key", `the ${p.name} public key is not a valid encoding`); }
      const [enc, sharedSecret] = await e.encap({ seed: randomness });
      need(`the ${p.name} shared secret`, sharedSecret, SHARED_SECRET_BYTES);
      return { enc, sharedSecret };
    },
    async decap(enc, secretKey, publicKey) {
      need(`an ${p.name} ciphertext`, enc, p.ciphertext);
      need(`an ${p.name} secret key`, secretKey, SEED_BYTES);
      need(`an ${p.name} public key`, publicKey, p.publicKey);
      // The secret key is seed_kem: the library derives the key pair from it again (the re-encryption check uses that
      // public key; the two-family combiner binds the given one). An invalid ciphertext gives a pseudorandom secret
      // (implicit rejection), never an error.
      const d = await p.decapsulator(await loadHqc(), secretKey);
      try { return await d.decap(enc); } finally { d.destroy(); }
    },
  };
}

/** The pre-standard second family of the archive suite purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1 (off by default). */
export const HQC_256_V5_1: AsyncKem = hqcKem("hqc-256-v5.1");
