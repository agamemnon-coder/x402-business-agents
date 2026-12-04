// The Crypto Steward's policy (docs/security/post-quantum.md#crypto-steward): a pinned, versioned table of the dates,
// targets, minimum sizes and crypto-periods its findings are measured against. A change to a rule is a change to this
// file, reviewed and merged by a person, with a new POLICY_VERSION; every report and every proposal names the version
// it was computed under. Facts only: nothing here is a key, a secret or a configuration value.

/** Bumped on any change to a rule below. */
export const POLICY_VERSION = "purser.crypto-policy/v2 (2026-12-04)";

/**
 * NIST IR 8547 (initial public draft, 12 November 2024, "Transition to Post-Quantum Cryptography Standards"):
 * quantum-vulnerable public-key algorithms (RSA, ECDSA, EdDSA, DH, ECDH) at 112 bits of classical security are
 * deprecated after 2030, and every quantum-vulnerable algorithm, whatever its strength, is disallowed after 2035.
 * "After 2030" is read as from 1 January 2031 (UTC), "after 2035" as from 1 January 2036. A draft: when NIST finalises
 * it, these dates are re-read and the version bumped.
 */
export const NIST_IR_8547 = {
  document: "NIST IR 8547 ipd (12 Nov 2024)",
  /** Below this classical strength a quantum-vulnerable algorithm is deprecated from `deprecatedFrom`. */
  deprecatedBelowBits: 128,
  deprecatedFrom: "2031-01-01T00:00:00.000Z",
  disallowedFrom: "2036-01-01T00:00:00.000Z",
} as const;

/** The post-quantum standards Purser moves to, each beside its classical counterpart while the transition lasts. */
export const PQ_TARGETS = {
  kem: "ML-KEM-768 (FIPS 203), hybrid with X25519 (X25519MLKEM768)",
  signature: "ML-DSA-65 (FIPS 204), hybrid with the classical signature (both must verify)",
  longLivedSignature: "ML-DSA-65 (FIPS 204) hybrid, or SLH-DSA (FIPS 205) for a key meant to last years",
} as const;

/** Minimum sizes for anything Purser itself chooses. */
export const MINIMUMS = {
  /** Classical security of a public-key algorithm (RSA-2048 is 112). */
  publicKeyBits: 112,
  /** Classical security of a symmetric cipher or MAC key. */
  symmetricBits: 128,
  /** Output of a hash used for integrity or signatures. */
  hashBits: 256,
  /** NIST post-quantum category an algorithm needs to count as quantum-safe (CBOM nistQuantumSecurityLevel). */
  quantumCategory: 1,
} as const;

/** Who can change an asset: Purser's code, a platform's standard, a partner's format, or the chain. */
export type Owner = "purser" | "platform" | "partner" | "chain";

export interface AlgorithmRule {
  /** The post-quantum target for this asset. */
  target: string;
  owner: Owner;
  /** The CBOM asset that already pairs with it (hybrid), where Purser has paired some of its uses. */
  hybridWith?: string;
  /** What the pairing does not cover yet. */
  notCovered?: string;
}

/**
 * The tables below are keyed by asset id: a CBOM bom-ref after "crypto/algorithm/", with "_" for "-" (assetId). Not by
 * the algorithms' own names: scripts/cbom.ts finds where an algorithm is used by such names in the code, and this table
 * uses none of them.
 */
export const assetId = (ref: string): string => ref.replace(/^crypto\/(?:algorithm|protocol)\//, "").replace(/-/g, "_");

/** Per quantum-vulnerable asset in the CBOM: its target and who must move. */
export const ALGORITHM_RULES: Readonly<Record<string, AlgorithmRule>> = {
  ed25519: {
    target: PQ_TARGETS.signature, owner: "purser", hybridWith: "ml_dsa_65",
    notCovered: "a money row's intent, agents' signed offers, Visa TAP and agent identity keys stay Ed25519 alone",
  },
  ecdsa_p256: {
    target: "ML-DSA-65 passkeys (COSE -49, RFC 9964) beside ES256, when WebAuthn platforms offer them", owner: "platform",
  },
  ecdh_p256: { target: `${PQ_TARGETS.kem}, when the Web Push standard (RFC 8291) defines one`, owner: "platform" },
  rsa: { target: "ML-DSA (FIPS 204), when the outside parties that chose RSA (OIDC, eIDAS, Apple) move", owner: "partner" },
  rsa_oaep: { target: "ML-KEM-768 (FIPS 203) key transport, when the ICC exchange's format allows it", owner: "partner" },
  ecdsa_secp256k1: { target: "the chain's own post-quantum signature scheme, when the EVM chain has one", owner: "chain" },
};

/**
 * Assets below MINIMUMS that the code may keep because an outside format fixes them, with the reason (the CBOM's
 * own words). Without an entry here, a weak asset is a high finding.
 */
export const LEGACY_ALLOWED: Readonly<Record<string, string>> = {
  sha_1: "only where an outside format requires it (Apple Wallet pass manifests, certificate and time-stamp identifiers), never for a signature Purser relies on",
};

export type KeyKind = "checkpoint" | "transparency" | "agent-identity";

/**
 * Crypto-periods, from docs/security/key-management.md's inventory: PURSER_CLOUD_CHECKPOINT_KEY 1 year (the runner's
 * checkpoint key is held to the same), PURSER_TRANSPARENCY_KEY 1 year, AGENT_IDENTITY_KEYS 90 days. `longLived`: its
 * signatures are meant to be checked for years, so forgery later matters (a classical-only key is a finding).
 */
export const KEY_RULES: Readonly<Record<KeyKind, { maxAgeDays: number; longLived: boolean; rotateWith: string }>> = {
  checkpoint: { maxAgeDays: 365, longLived: true, rotateWith: "the owner's checkpoint key rotation (docs/security/key-management.md#rotation): a new key introduced by a checkpoint the old one signs (rotate_to)" },
  transparency: { maxAgeDays: 365, longLived: true, rotateWith: "npm run transparency -- keygen --out <file> --replace, run by the owner" },
  "agent-identity": { maxAgeDays: 90, longLived: false, rotateWith: "npm run principals -- rotate, run by the owner" },
};
/** A key this close to the end of its crypto-period gets a medium finding, before it is over age. */
export const KEY_WARN_DAYS = 30;

/** Hosts whose TLS key exchange is watched. Own hosts: scripts/pq-tls-check.ts HOSTS (a test holds them equal). */
export const TLS_RULES = {
  group: "X25519MLKEM768",
  ownHosts: ["kit11.max-31b.workers.dev", "purser-try.max-31b.workers.dev"],
  /** The partners' API hosts the runner and the Workers talk to (public names, taken from the code). */
  partnerHosts: [
    { host: "api.sandbox.airwallex.com", partner: "Airwallex (sandbox)" },
    { host: "api.anthropic.com", partner: "Anthropic" },
    { host: "testnet.metalntwx.com", partner: "Alta (testnet)" },
    { host: "rekor.sigstore.dev", partner: "Sigstore Rekor" },
  ],
  /** A measurement older than this is stale: the nightly check should have renewed it. */
  maxAgeDays: 14,
} as const;

/**
 * Certificate authorities' keys in our own hosts' chains (v2, 4 Dec 2026). Chrome stops trusting CA keys that are ECDSA
 * P-256 (secp256r1) from 15 March 2027 and shows a full-page interstitial for a site whose chain has one ("Keeping HTTPS
 * Connections Safe in Chrome", 3 Dec 2026, https://blog.google/security/keeping-https-connections-safe-in-chrome/). On
 * our hosts that is the page where the CFO approves with Face ID. Read from the chains npm run pq-tls-check records.
 */
export const CA_KEY_RULES = {
  document: "Chrome Security Team, Keeping HTTPS Connections Safe in Chrome (3 Dec 2026)",
  /** From this moment a P-256 CA key in our chain is an outage in Chrome (critical); before it, high. */
  p256DistrustFrom: "2027-03-15T00:00:00.000Z",
} as const;

/** Cryptographic libraries whose versions and advisories are watched (package-lock.json). */
export const LIBRARY_RULES: readonly { name: string; why: string; pinExactly: boolean }[] = [
  { name: "@noble/post-quantum", why: "ML-DSA-65 for the hybrid checkpoints and manifests", pinExactly: true },
  { name: "@noble/curves", why: "elliptic curves inside viem and @noble/post-quantum", pinExactly: false },
  { name: "@noble/hashes", why: "hashes inside viem and @noble/post-quantum", pinExactly: false },
  { name: "@noble/ciphers", why: "ciphers inside @noble/post-quantum", pinExactly: false },
  { name: "@simplewebauthn/server", why: "passkey (WebAuthn) verification on every approval", pinExactly: true },
  { name: "viem", why: "the testnet mandates' EVM signatures and hashes", pinExactly: true },
  { name: "http-message-sig", why: "Visa TAP message signatures (Ed25519)", pinExactly: true },
];
