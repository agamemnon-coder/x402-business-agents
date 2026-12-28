// The key encapsulation mechanisms of Purser's post-quantum encryption (docs/security/pq-encryption.md):
//
//   x-wing    X-Wing (draft-connolly-cfrg-xwing-kem-11): ML-KEM-768 (FIPS 203, module lattice) + X25519 (elliptic
//             curve), combined as the draft fixes: SHA3-256(ss_M || ss_X || ct_X || pk_X || "\.//^\"). Secure while
//             ML-KEM-768 OR X25519 holds. @noble/post-quantum's ml_kem768_x25519 implements it; test/pq-encryption.test.ts
//             holds it to the draft's appendix C vectors byte for byte, and recomputes the combiner from ML-KEM-768 and
//             X25519 itself. Not modified here: the draft says its combiner is only known secure exactly as written.
//   hqc-256   HQC (code-based, quasi-cyclic), NIST's second KEM family (selected 11 March 2025; FIPS 207 not published,
//             not even as an initial public draft, on 4 December 2026; re-checked that day: NIST's post-quantum
//             project page, updated 2 December 2026, still says its standardization "is underway"). This id is the slot
//             of the FINAL standard: no implementation fills it until FIPS 207 is published (UNAVAILABLE below). Classic
//             McEliece was considered and refused for the same slot (ibid.).
//   hqc-256-v5.1  HQC-5 of the HQC team's specification v5.1 (2026-11-09), PRE-STANDARD (./hqc.ts): @webpqc/hqc 0.1.0,
//             held to the HQC team's own known answers (reference implementation v5.1.0). Asynchronous (AsyncKem), so it
//             runs through the asynchronous envelope API. Only ever the second KEM beside X-Wing.
//
// A KEM here is the RFC 9180 interface over fixed-length byte strings, derandomised: the caller passes the randomness
// (from src/crypto/random.ts), so known-answer tests can pin every byte.

import type { ml_kem768_x25519 as XWingLib } from "@noble/post-quantum/hybrid.js";
import { concatBytes, labeledExtract } from "./hpke.js";

// @noble/post-quantum is loaded on first use, never by a static import (4 Dec 2026, integration): the execution guard's
// bundle reaches this file through the bank-key quorum, and the passkey code and Purser Cloud's engine load the library
// only lazily (test/passkey-pq.test.ts). In Node (the runner, the notary, scripts) the first use loads it synchronously;
// elsewhere, await loadXWing() first.
type XWing = Pick<typeof XWingLib, "keygen" | "encapsulate" | "decapsulate">;
let xwingLib: XWing | null = null;
/**
 * X-Wing from another build of the same draft, for a bundle with no room for the library's own module (the Cloud Worker:
 * ../xwingLean.ts, held byte for byte to the one here by test/pq-cloud-composite.test.ts). One that is loaded stays.
 */
export function provideXWing(lib: XWing): void { xwingLib ??= lib; }
/** Loads X-Wing's code (a dynamic import); false where it cannot be loaded. */
export async function loadXWing(): Promise<boolean> {
  if (xwingLib) return true;
  try { xwingLib = (await import("@noble/post-quantum/hybrid.js")).ml_kem768_x25519; } catch { return false; }
  return true;
}
function xwing(): XWing {
  if (xwingLib) return xwingLib;
  try {
    const p = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
    const mod = p?.getBuiltinModule?.("node:module") as { createRequire?: (from: string) => (id: string) => { ml_kem768_x25519: typeof XWingLib } } | undefined;
    if (mod?.createRequire && typeof import.meta.url === "string") xwingLib = mod.createRequire(import.meta.url)("@noble/post-quantum/hybrid.js").ml_kem768_x25519;
  } catch { /* not here: loadXWing() is the way */ }
  if (!xwingLib) throw new Error("X-Wing is not loaded here: await loadXWing() before using it");
  return xwingLib;
}

export interface Kem {
  /** Purser's name for it, as it appears in an envelope's header. */
  readonly id: string;
  /** The hardness assumptions it rests on: a suite needs every family it names broken before it falls. */
  readonly families: readonly string[];
  readonly publicKeyBytes: number;
  readonly secretKeyBytes: number;
  readonly encBytes: number;
  /** Key generation is deterministic from a seed of this length. */
  readonly seedBytes: number;
  /** Encapsulation randomness, in bytes. */
  readonly encapRandomBytes: number;
  keygen(seed: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array };
  encap(publicKey: Uint8Array, randomness: Uint8Array): { enc: Uint8Array; sharedSecret: Uint8Array };
  /** The recipient's public key too: a combiner that binds it needs it, and the recipient's key file carries it. */
  decap(enc: Uint8Array, secretKey: Uint8Array, publicKey: Uint8Array): Uint8Array;
}

/**
 * The same KEM, where the implementation's operations are asynchronous (a library whose API returns promises, loaded
 * on first use): the envelope's asynchronous functions take either kind; the synchronous ones refuse this one.
 */
export interface AsyncKem extends Omit<Kem, "keygen" | "encap" | "decap"> {
  readonly async: true;
  keygen(seed: Uint8Array): Promise<{ publicKey: Uint8Array; secretKey: Uint8Array }>;
  encap(publicKey: Uint8Array, randomness: Uint8Array): Promise<{ enc: Uint8Array; sharedSecret: Uint8Array }>;
  decap(enc: Uint8Array, secretKey: Uint8Array, publicKey: Uint8Array): Promise<Uint8Array>;
}
export type AnyKem = Kem | AsyncKem;
export const isAsyncKem = (k: AnyKem): k is AsyncKem => (k as Partial<AsyncKem>).async === true;

export class KemError extends Error {
  constructor(readonly code: "bad_length" | "bad_key", message: string) { super(message); }
}

function need(what: string, got: Uint8Array, len: number): void {
  if (!(got instanceof Uint8Array) || got.length !== len) throw new KemError("bad_length", `${what} is ${got?.length ?? "no"} bytes, not ${len}`);
}

/** X-Wing: the 32-byte decapsulation key is the seed itself (draft section 5.2); 1216-byte public key, 1120-byte ciphertext. */
export const X_WING: Kem = {
  id: "x-wing",
  families: ["module-lattice (ML-KEM-768)", "elliptic-curve (X25519)"],
  publicKeyBytes: 1216,
  secretKeyBytes: 32,
  encBytes: 1120,
  seedBytes: 32,
  encapRandomBytes: 64,
  keygen(seed) {
    need("an X-Wing seed", seed, 32);
    const { publicKey, secretKey } = xwing().keygen(seed);
    return { publicKey, secretKey };
  },
  encap(publicKey, randomness) {
    need("an X-Wing public key", publicKey, 1216);
    need("X-Wing encapsulation randomness", randomness, 64);
    const { cipherText, sharedSecret } = xwing().encapsulate(publicKey, randomness);
    return { enc: cipherText, sharedSecret };
  },
  decap(enc, secretKey, publicKey) {
    need("an X-Wing ciphertext", enc, 1120);
    need("an X-Wing secret key", secretKey, 32);
    need("an X-Wing public key", publicKey, 1216);
    // X-Wing's decapsulation derives pk_X from the secret key itself (draft section 5.5); publicKey is not used.
    return xwing().decapsulate(enc, secretKey);
  },
};

/**
 * The second-family slot's candidates, and why none is used. Read on 4 December 2026 (sources in
 * docs/security/pq-encryption.md); change this only with a reviewed implementation and its reference KATs in the tests.
 */
export const UNAVAILABLE: Readonly<Record<string, string>> = {
  "hqc-256":
    "this id is kept for HQC as FIPS 207 will standardise it, and nothing implements that yet; the pre-standard HQC of specification v5.1 "
    + "has its own id, hqc-256-v5.1 (./hqc.ts, off by default), so that an archive sealed under it is never read as the standard's. "
    + "On 4 December 2026: no HQC implementation for JavaScript that Purser can hold to a standard: FIPS 207 is not published (not even as an initial public draft) and the HQC "
    + "specification changed again on 2025-08-22, 2026-10-12 and 2026-11-09 (v5.1), with a new sampling algorithm announced for the FIPS 207 "
    + "draft's comment period, so there is no final standard to hold one to and an archive sealed now could need that exact pre-standard "
    + "code to open; @webpqc/hqc 0.1.0 (3 December 2026; 0.0.1 on 28 November) implements v5.1 and passes the HQC team's v5.1.0 known "
    + "answers (run here, test/hqc.test.ts), but is days old, unaudited and its outputs will change with FIPS 207; @oqs/liboqs-js 0.15.1 bundles liboqs 0.15.1, "
    + "whose HQC predates the 2025-08-22 specification that answered CVE-2025-48946 (liboqs took it in 0.16.0, 9 July 2026; no JavaScript "
    + "build of that has been published), and the Open Quantum Safe project itself advises against production use; @lib-q/hqc 0.0.12 is a "
    + "0.0.x release without an outside review; the old WebAssembly hqc 1.0.5 (2023) implements a superseded round-4 specification",
  "classic-mceliece":
    "refused for the slot: in JavaScript only stale WebAssembly builds (mceliece 5.0.4, 2023) or the unaudited @oqs/liboqs-js exist; "
    + "although ISO/IEC 18033-2:2006/Amd 2:2026 standardises it, BSI advised on 1 October 2026 against new deployments after key-recovery "
    + "cryptanalysis of Goppa codes (no real parameter set is broken, but the estimates fall below the claimed levels), and liboqs is "
    + "dropping it (off by default in 0.17.0, removed in 0.18.0); its 0.26 MB to 1.36 MB public keys would also be carried in every recipient file. "
    + "(Since 4 Dec 2026 it has its own experimental suite instead, by the owner's decision: ./mceliece.ts, off by default)",
};

/** The second-family KEMs Purser can run, by id: none today (UNAVAILABLE says why). */
export const SECOND_FAMILY_KEMS: Readonly<Record<string, Kem>> = {};

function combineSecrets(first: AnyKem, second: AnyKem) {
  const label = new TextEncoder().encode(`purser.pqenc/kem/${first.id}+${second.id}/v1`);
  return (ss1: Uint8Array, ss2: Uint8Array, enc1: Uint8Array, enc2: Uint8Array, pk1: Uint8Array, pk2: Uint8Array) =>
    labeledExtract(label, new Uint8Array(0), "two_family_shared_secret", concatBytes(ss1, ss2, enc1, enc2, pk1, pk2));
}

/**
 * Two KEMs from different families as one: both encapsulate, and the shared secret is HKDF-SHA256 (RFC 9180
 * LabeledExtract under this composite's own label) over BOTH shared secrets, both ciphertexts and both public keys,
 * so it stays secret while either KEM holds (a generic combiner: unlike X-Wing's own, it relies on no property of
 * either KEM, and binds every ciphertext and key, as draft-connolly-cfrg-xwing-kem-11 section 6 warns a general
 * combiner must). Public key, secret key and ciphertext are the two concatenated, first then second.
 */
export function combineFamilies(first: Kem, second: Kem): Kem;
/** With an asynchronous KEM on either side, the composite is asynchronous: the same bytes, the same combiner. */
export function combineFamilies(first: AnyKem, second: AnyKem): AnyKem;
export function combineFamilies(first: AnyKem, second: AnyKem): AnyKem {
  if (isAsyncKem(first) || isAsyncKem(second)) return combineFamiliesAsync(first, second);
  const combine = combineSecrets(first, second);
  const split = (b: Uint8Array, at: number) => [b.subarray(0, at), b.subarray(at)] as const;
  return {
    id: `${first.id}+${second.id}`,
    families: [...first.families, ...second.families],
    publicKeyBytes: first.publicKeyBytes + second.publicKeyBytes,
    secretKeyBytes: first.secretKeyBytes + second.secretKeyBytes,
    encBytes: first.encBytes + second.encBytes,
    seedBytes: first.seedBytes + second.seedBytes,
    encapRandomBytes: first.encapRandomBytes + second.encapRandomBytes,
    keygen(seed) {
      need("a two-family seed", seed, first.seedBytes + second.seedBytes);
      const [s1, s2] = split(seed, first.seedBytes);
      const a = first.keygen(s1), b = second.keygen(s2);
      return { publicKey: concatBytes(a.publicKey, b.publicKey), secretKey: concatBytes(a.secretKey, b.secretKey) };
    },
    encap(publicKey, randomness) {
      need("a two-family public key", publicKey, first.publicKeyBytes + second.publicKeyBytes);
      need("two-family encapsulation randomness", randomness, first.encapRandomBytes + second.encapRandomBytes);
      const [pk1, pk2] = split(publicKey, first.publicKeyBytes);
      const [r1, r2] = split(randomness, first.encapRandomBytes);
      const a = first.encap(pk1, r1), b = second.encap(pk2, r2);
      return { enc: concatBytes(a.enc, b.enc), sharedSecret: combine(a.sharedSecret, b.sharedSecret, a.enc, b.enc, pk1, pk2) };
    },
    decap(enc, secretKey, publicKey) {
      need("a two-family ciphertext", enc, first.encBytes + second.encBytes);
      need("a two-family secret key", secretKey, first.secretKeyBytes + second.secretKeyBytes);
      need("a two-family public key", publicKey, first.publicKeyBytes + second.publicKeyBytes);
      const [e1, e2] = split(enc, first.encBytes);
      const [sk1, sk2] = split(secretKey, first.secretKeyBytes);
      const [pk1, pk2] = split(publicKey, first.publicKeyBytes);
      return combine(first.decap(e1, sk1, pk1), second.decap(e2, sk2, pk2), e1, e2, pk1, pk2);
    },
  };
}

/** combineFamilies when either KEM is asynchronous: the same sizes, splits, checks and combiner, awaited. */
function combineFamiliesAsync(first: AnyKem, second: AnyKem): AsyncKem {
  const combine = combineSecrets(first, second);
  const split = (b: Uint8Array, at: number) => [b.subarray(0, at), b.subarray(at)] as const;
  return {
    async: true,
    id: `${first.id}+${second.id}`,
    families: [...first.families, ...second.families],
    publicKeyBytes: first.publicKeyBytes + second.publicKeyBytes,
    secretKeyBytes: first.secretKeyBytes + second.secretKeyBytes,
    encBytes: first.encBytes + second.encBytes,
    seedBytes: first.seedBytes + second.seedBytes,
    encapRandomBytes: first.encapRandomBytes + second.encapRandomBytes,
    async keygen(seed) {
      need("a two-family seed", seed, first.seedBytes + second.seedBytes);
      const [s1, s2] = split(seed, first.seedBytes);
      const a = await first.keygen(s1), b = await second.keygen(s2);
      return { publicKey: concatBytes(a.publicKey, b.publicKey), secretKey: concatBytes(a.secretKey, b.secretKey) };
    },
    async encap(publicKey, randomness) {
      need("a two-family public key", publicKey, first.publicKeyBytes + second.publicKeyBytes);
      need("two-family encapsulation randomness", randomness, first.encapRandomBytes + second.encapRandomBytes);
      const [pk1, pk2] = split(publicKey, first.publicKeyBytes);
      const [r1, r2] = split(randomness, first.encapRandomBytes);
      const a = await first.encap(pk1, r1), b = await second.encap(pk2, r2);
      return { enc: concatBytes(a.enc, b.enc), sharedSecret: combine(a.sharedSecret, b.sharedSecret, a.enc, b.enc, pk1, pk2) };
    },
    async decap(enc, secretKey, publicKey) {
      need("a two-family ciphertext", enc, first.encBytes + second.encBytes);
      need("a two-family secret key", secretKey, first.secretKeyBytes + second.secretKeyBytes);
      need("a two-family public key", publicKey, first.publicKeyBytes + second.publicKeyBytes);
      const [e1, e2] = split(enc, first.encBytes);
      const [sk1, sk2] = split(secretKey, first.secretKeyBytes);
      const [pk1, pk2] = split(publicKey, first.publicKeyBytes);
      return combine(await first.decap(e1, sk1, pk1), await second.decap(e2, sk2, pk2), e1, e2, pk1, pk2);
    },
  };
}
