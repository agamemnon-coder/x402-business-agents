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
