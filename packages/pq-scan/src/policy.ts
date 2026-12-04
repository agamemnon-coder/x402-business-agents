// The policy the findings are measured against: generalised from Purser's Crypto Steward
// (src/crypto/steward/policy.ts), with Purser's own keys, hosts and libraries taken out. Pinned and versioned: every
// report names the version it was computed under, and a change to a rule is a new version. Facts only.

/** Bumped on any change to a rule below. */
export const POLICY_VERSION = "purser-pq-scan.policy/v2 (2026-12-04)";

/**
 * NIST IR 8547, final (27 October 2026, "Transition to Post-Quantum Cryptography Standards",
 * https://csrc.nist.gov/pubs/ir/8547/final), section 4.1, Tables 2 and 4: every quantum-vulnerable signature and
 * key-establishment scheme at or above 112 bits is "Deprecated after 2030" and "Disallowed after 2035", whatever its
 * classical strength. "After 2030" is read as from 1 January 2031 (UTC), "after 2035" as from 1 January 2036. Policy v1
 * pinned the initial public draft (12 November 2024), which deprecated only the 112-bit ones after 2030 (the Crypto
 * Steward's policy v4 reads the final report the same way: src/crypto/steward/policy.ts).
 */
export const NIST_IR_8547 = {
  document: "NIST IR 8547 (final, 27 Oct 2026)",
  deprecatedFrom: "2031-01-01",
  disallowedFrom: "2036-01-01",
} as const;

export const PQ_TARGETS = {
  kem: "ML-KEM-768 (FIPS 203), hybrid with X25519 (X25519MLKEM768)",
  signature: "ML-DSA-65 (FIPS 204), hybrid with the classical signature (both must verify)",
} as const;

export const MINIMUMS = {
  /** Classical security of a public-key algorithm (RSA-2048 is 112). */
  publicKeyBits: 112,
  /** Classical security of a symmetric cipher or MAC key. */
  symmetricBits: 128,
  /** Output of a hash used for integrity or signatures (its collision strength is half). */
  hashBits: 256,
  /** NIST post-quantum category an algorithm needs to count as post-quantum. */
  quantumCategory: 1,
} as const;

/** Default owners and targets for assets whose migration is not in the repository's hands; .pq-scan.json overrides. */
export const DEFAULT_OWNERS: Readonly<Record<string, "self" | "platform" | "partner" | "chain">> = {
  "crypto/algorithm/ecdsa-secp256k1": "chain",
};
export const DEFAULT_TARGETS: Readonly<Record<string, string>> = {
  "crypto/algorithm/ecdsa-secp256k1": "the chain's own post-quantum signature scheme, when the chain has one",
};

/** Public-key primitives: what Shor's algorithm breaks. */
export const PUBLIC_KEY_PRIMITIVES = new Set(["signature", "key-agree", "pke", "kem"]);
/** Harvest now, decrypt later: a recording made today is exposed once the algorithm breaks. */
export const HNDL_PRIMITIVES = new Set(["key-agree", "pke", "kem"]);
