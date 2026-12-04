// The crypto-agility switch of the anchor seal (src/anchor/rootSeal.ts; docs/security/post-quantum.md, "Beyond
// post-quantum"): the one list of signature suites a seal over an anchor head or a Merkle root may be made or verified
// under. To disable an algorithm family, remove every suite that would be left resting on it alone, in this one change:
// a seal under a suite not listed here is refused when it is verified (`suite_disabled`, fail closed, with the reason)
// and is never made. The list can only narrow what src/anchor/rootSeal.ts knows (an unknown suite is refused before
// this list is read), so adding a name here cannot invent a suite.
//
// Each suite needs ALL its legs to verify (AND, never OR), so a suite falls only when every family in it falls:
//   ed25519+ml-dsa-65+slh-dsa-sha2-192s  elliptic curve + module lattice + hash-based: stands while lattices OR hashes hold
//   ed25519+slh-dsa-sha2-192s            elliptic curve + hash-based: stands while SHA-2 holds (no lattice assumption)
// Shor's algorithm takes the Ed25519 leg from both; then the first stands on ML-DSA-65 and SLH-DSA, the second on
// SLH-DSA alone. Were SHA-2 (or SLH-DSA-SHA2) to fall as well, remove the second line; were it to fall while lattices
// stand, the first still holds through ML-DSA-65.

/** The suites a seal may be made or verified under, in order of preference (the first is what a new seal uses when it can). */
export const ANCHOR_SEAL_ALLOWED_SUITES: readonly string[] = [
  "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s/v1",
  "purser.anchor-seal/ed25519+slh-dsa-sha2-192s/v1",
];

// Post-quantum encryption (src/crypto/pqenc/; docs/security/pq-encryption.md): the one list of suites a sealed export,
// archive or ledger backup may be sealed or opened under. Self-contained: nothing above reads it. Same rules as the
// seal list: a suite not listed here is refused when an envelope is opened (`suite_disabled`, fail closed) and is never
// sealed, and the list can only narrow what src/crypto/pqenc/suites.ts knows and can run.
//   purser.pqenc/x-wing-aes256gcm/v1            RFC 9180 HPKE with X-Wing (ML-KEM-768 + X25519): stands while lattices OR X25519 hold
//   purser.pqenc/local-aes256gcm/v1             a 256-bit key the owner holds (env or a TPM-sealed file): symmetric only
// Known but NOT listed (disabled): purser.pqenc/x-wing+hqc-256-aes256gcm/v1, the two-family archive suite (X-Wing AND
// HQC-256, code-based), because no HQC implementation for JavaScript can be trusted yet (src/crypto/pqenc/kems.ts,
// UNAVAILABLE). Were ML-KEM to fall, remove the first line; X25519 alone would not keep a recorded archive secret.

/** The suites a sealed envelope may be made or opened under, in order of preference. */
export const PQ_ENCRYPTION_ALLOWED_SUITES: readonly string[] = [
  "purser.pqenc/x-wing-aes256gcm/v1",
  "purser.pqenc/local-aes256gcm/v1",
];
