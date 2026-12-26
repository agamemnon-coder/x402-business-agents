// The Crypto Steward's policy (docs/security/post-quantum.md#crypto-steward): a pinned, versioned table of the dates,
// targets, minimum sizes and crypto-periods its findings are measured against. A change to a rule is a change to this
// file, reviewed and merged by a person, with a new POLICY_VERSION; every report and every proposal names the version
// it was computed under. Facts only: nothing here is a key, a secret or a configuration value.

/** Bumped on any change to a rule below. */
export const POLICY_VERSION = "purser.crypto-policy/v4 (2026-12-04)";

/**
 * NIST IR 8547, final (published 27 October 2026, "Transition to Post-Quantum Cryptography Standards";
 * https://csrc.nist.gov/pubs/ir/8547/final, https://doi.org/10.6028/NIST.IR.8547), section 4.1, Tables 2 and 4: every
 * quantum-vulnerable digital signature (ECDSA, EdDSA, RSA) and key-establishment scheme (finite-field and elliptic-curve
 * DH and MQV, RSA) is "Deprecated after 2030" and "Disallowed after 2035", whatever its classical strength (at or above
 * 112 bits). The draft of 12 November 2024 (ipd), which policy v3 pinned, deprecated only the 112-bit ones after 2030;
 * the final report deprecates them all, so 128-bit ECDSA, EdDSA and ECDH P-256 now become deprecated from 2031 too.
 * "After 2030" is read as from 1 January 2031 (UTC), "after 2035" as from 1 January 2036. The report also points
 * federal high-value assets to the earlier dates of EO 14412 and OMB M-26-15 (key establishment by 31 December 2030,
 * signatures 2031); Purser is not a federal system, and the general dates are the ones enforced here, the earlier ones
 * cited in docs/security/post-quantum.md for whoever must meet them.
 */
export const NIST_IR_8547 = {
  document: "NIST IR 8547 (final, 27 Oct 2026)",
  source: "https://csrc.nist.gov/pubs/ir/8547/final",
  /** Every quantum-vulnerable public-key algorithm at or above the minimum strength is deprecated from `deprecatedFrom` (Tables 2 and 4). */
  deprecatedFrom: "2031-01-01T00:00:00.000Z",
  disallowedFrom: "2036-01-01T00:00:00.000Z",
  /** What the final report replaced: the draft's dates, kept so a reader of an old report can tell why it differed. */
  supersedes: "NIST IR 8547 ipd (12 Nov 2024): 112-bit deprecated after 2030, all disallowed after 2035",
} as const;

/** The post-quantum standards Purser moves to, each beside its classical counterpart while the transition lasts. */
export const PQ_TARGETS = {
  kem: "ML-KEM-768 (FIPS 203), hybrid with X25519 (X25519MLKEM768)",
  signature: "ML-DSA-65 (FIPS 204), hybrid with the classical signature (both must verify)",
  // The highest level each application supports for what must last (CIRG statement 1, https://cirg.org/statements/1/).
  longLivedSignature: "ML-DSA-87 (FIPS 204) hybrid, or SLH-DSA (FIPS 205) for a key meant to last years",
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
    // v2 (4 Dec): agent identity keys, signed agent requests and signed offers are hybrid (src/crypto/agentIdentitySuite.ts).
    notCovered: "agent keys made before 4 December 2026, until their next rotation; Visa TAP, RFC 9421 message signatures and the A2A card's JWS, which outside formats fix (WAITING_ON_OUTSIDE)",
  },
  ecdsa_p256: {
    target: "ML-DSA-65 passkeys (COSE -49, RFC 9964) beside ES256, when WebAuthn platforms offer them", owner: "platform",
  },
  ecdh_p256: { target: `${PQ_TARGETS.kem}, when the Web Push standard (RFC 8291) defines one; until then a push carries no terms (src/lib/pushPayload.ts)`, owner: "platform" },
  rsa: { target: "ML-DSA (FIPS 204), when the outside parties that chose RSA (OIDC, eIDAS, Apple) move", owner: "partner" },
  rsa_oaep: { target: "ML-KEM-768 (FIPS 203) key transport, when the ICC exchange's format allows it; until then inside TLS offering X25519MLKEM768 alone (src/icc/pqTransport.ts)", owner: "partner" },
  ecdsa_secp256k1: { target: "the chain's own post-quantum signature scheme, when the EVM chain has one", owner: "chain" },
  // The confidential notary's attestation (src/attest/; docs/security/confidential-notary.md): AMD's chain, checked at
  // the time a notary key is accepted, so what matters is a forgery then, not later.
  ecdsa_p384: { target: "a post-quantum attestation report signature (ML-DSA), when AMD's SEV-SNP firmware offers one", owner: "platform" },
  rsassa_pss_4096_sha384: { target: "a post-quantum AMD endorsement chain (ML-DSA or SLH-DSA ARK and ASK), when AMD's KDS publishes one", owner: "platform" },
  frost_ed25519_sha512: {
    target: "a standardized threshold post-quantum signature (NIST IR 8214C calls for threshold ML-DSA and SLH-DSA; none is standardized yet)", owner: "purser", hybridWith: "ml_dsa_65",
    notCovered: "the quorum itself: the ML-DSA-65 half is one key, for a KMS or HSM to hold (docs/security/key-custody.md)",
  },
};

/** A use whose algorithm an outside party's standard fixes: Purser keeps it as the standard says and invents no format. */
export interface OutsideUse {
  /** Stable: the finding's id is "outside-party-use:" and this. */
  id: string;
  use: string;
  algorithm: string;
  /** The standard that fixes the algorithm. */
  fixedBy: string;
  owner: Exclude<Owner, "purser">;
  /** Who has to move. */
  who: string;
  /** What Purser moves to, and when. */
  target: string;
}

/**
 * The Crypto Steward's "waiting on outside party" list: uses that stay classical because an outside standard fixes their
 * algorithm: the report lists them (StewardReport.waiting_on_outside), each tracked until its owner moves. Where Purser
 * alone decides (agent identity keys, agents' signed requests and offers, the transparency statements), it went hybrid
 * instead (v2, 4 December 2026).
 */
export const WAITING_ON_OUTSIDE: readonly OutsideUse[] = [
  {
    id: "visa-tap", use: "card actions: the Visa Trusted Agent Protocol signature on an agent's checkout (src/visa/tapSig.ts, src/visa/tap.ts)",
    algorithm: "Ed25519", fixedBy: "Visa TAP (alg=\"ed25519\", read by Visa's reference proxy)", owner: "partner", who: "Visa",
    target: "the post-quantum algorithm Visa's TAP adopts, when it does",
  },
  {
    id: "http-message-signatures", use: "HTTP message signatures to merchants and partners (RFC 9421: Purser's body signature over TAP's headers, src/visa/tapSig.ts)",
    algorithm: "Ed25519", fixedBy: "RFC 9421 and IANA's HTTP Signature Algorithms registry (no post-quantum algorithm registered)", owner: "partner", who: "the IETF HTTP working group; merchants' verifiers",
    target: "a post-quantum algorithm registered for RFC 9421 and accepted by the merchants' verifiers",
  },
  {
    id: "a2a-agent-card", use: "the A2A Agent Card's signature (cloud/src/cardSignature.ts)",
    algorithm: "Ed25519 (EdDSA JWS)", fixedBy: "A2A 0.3 AgentCard.signatures, a JWS (RFC 7515)", owner: "partner", who: "the A2A project; JOSE (IETF) for ML-DSA in JWS",
    target: "ML-DSA in JWS, when A2A verifiers accept it",
  },
  {
    id: "x402-onchain", use: "x402 payments and the testnet mandates' signatures",
    algorithm: "ECDSA secp256k1", fixedBy: "EIP-712 and EIP-3009 on the EVM (ecrecover)", owner: "chain", who: "the chain (every EVM chain)",
    target: "the chain's post-quantum account signatures",
  },
  {
    id: "four-eyes-onchain", use: "four eyes on chain: the smart account owners' signatures (src/metal/fourEyes.ts; its nonce lane is a random number, not a signature)",
    algorithm: "ECDSA secp256k1 (ERC-7913 signers over the EIP-712 Execute digest)", fixedBy: "MetalAccount's executeSigned (Alta, formerly Metal)", owner: "chain", who: "Alta and the chain",
    target: "post-quantum ERC-7913 signers on the smart account",
  },
  {
    id: "ssh-signatures", use: "admin SSH: the host keys (ssh-ed25519) and the owner's FIDO key (sk-ssh-ed25519) that authenticate a session whose key exchange is post-quantum",
    algorithm: "Ed25519", fixedBy: "OpenSSH (no post-quantum signature algorithm in any release through 10.6)", owner: "partner", who: "the OpenSSH project; FIDO authenticators",
    target: "a post-quantum or hybrid SSH signature algorithm in OpenSSH, with FIDO keys that make one",
  },
  {
    id: "git-signatures", use: "git's own tag and commit signatures (the maintainer's SSH key)",
    algorithm: "Ed25519 (SSH signatures)", fixedBy: "git (gpg.format: openpgp, x509 or ssh)", owner: "partner", who: "git, OpenSSH and OpenPGP implementations",
    target: "a post-quantum git signature format; until then Purser's hybrid release attestation (scripts/release-attest.ts) stands beside it",
  },
];

/**
 * Purser's own channels, where Purser runs both ends, so Purser alone decides how each end proves who it is (4 Dec 2026,
 * docs/security/post-quantum.md, "Our own channels"). A channel still authenticated by classical keys alone is a
 * finding (own-channel-classical-auth) until it is bound to a hybrid proof; the public TLS certificate (browsers, the
 * Cloudflare edge) is tls-classical-auth, not this.
 */
export interface OwnChannel { id: string; what: string; auth: "pq-hybrid" | "classical"; how: string; next?: string }
export const OWN_CHANNELS: readonly OwnChannel[] = [
  { id: "notary-dial-out", what: "N2 (the appliance) dialing out to N1's hub", auth: "pq-hybrid", how: "TLS 1.3, X25519MLKEM768 only; each end signs the TLS exporter with Ed25519 AND ML-DSA-65 under a pinned key (notary/src/dialout.ts, the same bytes as src/crypto/pqChannelAuth.ts); the hub's certificate may be ML-DSA-65 from Purser's private CA (npm run pq-ca), then N2 asks for an ML-DSA-65 CertificateVerify" },
  { id: "notary-link", what: "Purser's requests to the approval notaries and their answers", auth: "pq-hybrid", how: "X-Wing HPKE end to end, signed inside with Ed25519 AND ML-DSA-65 under pinned keys, whatever TLS negotiated (src/notary/link.ts)" },
  { id: "admin-ssh-kex", what: "admin SSH to N1, N2 and the appliance (key exchange)", auth: "pq-hybrid", how: "mlkem768x25519-sha256 and sntrup761x25519-sha512 only, on every committed server and client configuration (ops/go-live/sshPq.ts, go-live:status ssh-pq); the SSH signatures stay classical, waiting on OpenSSH (WAITING_ON_OUTSIDE)" },
  { id: "release-tags", what: "release tags and their tree", auth: "pq-hybrid", how: "a detached attestation over the tag object, the commit and a SHA-256 of every file, signed with Ed25519 AND ML-DSA-87 AND SLH-DSA-SHA2-192s (scripts/release-attest.ts, npm run verify-release, the appliance's update check); git's own tag signature stays classical, waiting on git (WAITING_ON_OUTSIDE)" },
  { id: "cloud-sync", what: "the runner's sync with Purser Cloud (/v1/sync)", auth: "pq-hybrid", how: "each POST /v1/sync and GET /v1/sync/state carries a proof by the runner's hybrid key pinned to its sync API key: Ed25519 AND ML-DSA-65 over the method, path, body, time and a single-use nonce (cloud/src/syncChannel.ts); required for every company made from 4 Dec 2026, optional for one made before (turning it off is a loosening only a signed-in owner makes with a fresh passkey). The TLS certificate stays Cloudflare's, classical" },
];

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
  ownHosts: ["kit11.max-31b.workers.dev", "purser-try.max-31b.workers.dev", "purseragent.com", "app.purseragent.com"],
  /** The addresses added to the check later are watched from that day on: an earlier day's record stays what that day gave. */
  ownHostsSince: { "purseragent.com": "2026-12-26", "app.purseragent.com": "2026-12-26" } as Readonly<Record<string, string>>,
  /** The partners' API hosts the runner and the Workers talk to (public names, taken from the code). */
  partnerHosts: [
    { host: "api.sandbox.airwallex.com", partner: "Airwallex (sandbox)" },
    { host: "api.anthropic.com", partner: "Anthropic" },
    // 21 Dec 2026: the first hop of the Claude calls when ANTHROPIC_GATEWAY_URL is set; Cloudflare (already a sub-processor)
    // relays them to Anthropic, its logging off (src/lib/anthropicBase.ts). Watched from `since` on, so a record of an
    // earlier day stays what that day gave (findings.ts tlsFindings).
    { host: "gateway.ai.cloudflare.com", partner: "Cloudflare AI Gateway, relaying to Anthropic", since: "2026-12-21" },
    { host: "testnet.metalntwx.com", partner: "Alta (testnet)" },
    { host: "rekor.sigstore.dev", partner: "Sigstore Rekor" },
  ],
  /** A measurement older than this is stale: the nightly check should have renewed it. */
  maxAgeDays: 14,
} as const;

/** Our own addresses watched on a day. */
export const ownHostsOn = (now: Date): string[] => TLS_RULES.ownHosts.filter((h) => (TLS_RULES.ownHostsSince[h] ?? "") <= now.toISOString().slice(0, 10));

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
  { name: "@noble/curves", why: "edwards25519 for FROST threshold signing (src/crypto/frost/); elliptic curves inside viem and @noble/post-quantum", pinExactly: true },
  { name: "@noble/hashes", why: "hashes inside viem and @noble/post-quantum", pinExactly: false },
  { name: "@noble/ciphers", why: "ciphers inside @noble/post-quantum", pinExactly: false },
  { name: "@simplewebauthn/server", why: "passkey (WebAuthn) verification on every approval", pinExactly: true },
  { name: "viem", why: "the testnet mandates' EVM signatures and hashes", pinExactly: true },
  { name: "http-message-sig", why: "Visa TAP message signatures (Ed25519)", pinExactly: true },
];

// --- v3 (4 Dec 2026): post-quantum readiness ----------------------------------------------------------------------------

/**
 * Key rotation's crypto-periods (src/crypto/rotation/policy.ts POLICIES, held equal by test/key-rotation.test.ts; the
 * steward imports nothing outside its folder). A key older than maxAgeDays is over its rotation policy; within leadDays
 * of it, its rotation is due; an old key still OVERLAPping after its window means the sweep has not run.
 */
export const ROTATION_RULES: Readonly<Record<"approver-pq-leg" | "notary" | "checkpoint" | "byok-data-key", { maxAgeDays: number; leadDays: number; overlapDays: number }>> = {
  "approver-pq-leg": { maxAgeDays: 365, leadDays: 30, overlapDays: 14 },
  notary: { maxAgeDays: 365, leadDays: 30, overlapDays: 7 },
  checkpoint: { maxAgeDays: 365, leadDays: 30, overlapDays: 30 },
  "byok-data-key": { maxAgeDays: 90, leadDays: 14, overlapDays: 30 },
};

/** The release's post-quantum public key (docs/security/post-quantum.md, "Release signature"): without it no release is signed. */
export const RELEASE_KEY = {
  path: "docs/security/pq-release-key.pub",
  line: /^purser-release-key-v1 slh-dsa-sha2-192s [A-Za-z0-9+/]+={0,2}$/,
} as const;

/** Something Purser keeps for years, and what protects it (CBOM asset ids, assetId()). One post-quantum asset in use suffices. */
export interface LongLivedUse {
  id: string;
  what: string;
  /** The signature or key-agreement assets that protect it. */
  protectedBy: readonly string[];
  owner: Owner;
  /** What already covers a classical-only use (another record that pins it). */
  coveredBy?: string;
}

/**
 * Long-lived secrets and records, and their protection (v3). A use whose protection is classical only is a finding:
 * medium for Purser's own, low where another record already pins it or an outside party fixes the format.
 */
export const LONG_LIVED: readonly LongLivedUse[] = [
  { id: "audit-checkpoints", what: "audit checkpoints, money rows' intents, audit-pack and evidence manifests", protectedBy: ["ed25519", "ml_dsa_65", "ml_dsa_87"], owner: "purser" },
  { id: "approver-key-log", what: "the approver-key transparency log's signed heads", protectedBy: ["ed25519", "ml_dsa_65"], owner: "purser" },
  { id: "key-rotation-log", what: "the key-rotation transparency log: hybrid heads and witnesses' cosignatures", protectedBy: ["ed25519", "ml_dsa_65", "ml_dsa_44"], owner: "purser" },
  { id: "notary-cosignatures", what: "the approval notaries' co-signatures over each payment's terms", protectedBy: ["ed25519", "ml_dsa_65"], owner: "purser" },
  { id: "anchor-seal", what: "the anchor seal over anchor heads and Merkle roots", protectedBy: ["ed25519", "ml_dsa_65", "slh_dsa_sha2_192s"], owner: "purser" },
  { id: "transparency-statements", what: "transparency statements in Sigstore's Rekor", protectedBy: ["ecdsa_p256", "slh_dsa_sha2_192s"], owner: "purser" },
  { id: "release-files", what: "release files (SHA256SUMS)", protectedBy: ["ecdsa_p256", "slh_dsa_sha2_192s"], owner: "purser" },
  {
    id: "passkey-approvals", what: "each approval's stored passkey signature (ES256) over the exact terms", protectedBy: ["ecdsa_p256"], owner: "platform",
    coveredBy: "the hybrid audit checkpoints pin every approval row recorded since 30 November 2026; ML-DSA legs where a company bound one",
  },
  { id: "eidas-time-stamps", what: "eIDAS time-stamp tokens (RFC 3161) on evidence", protectedBy: ["rsa", "ecdsa_p384"], owner: "partner", coveredBy: "the evidence they stamp is also hash-chained and signed with the hybrid checkpoints" },
];

/**
 * How a data class travels or rests: the layers that protect it, as CBOM asset ids (a protocol counts as post-quantum when
 * its groups name ML-KEM). A path is protected when ANY layer is post-quantum; exposed when every layer is classical and
 * measured; unknown when no layer is post-quantum and one is not measured (`unmeasured` says which).
 */
export interface DataPath { hop: string; assets: readonly string[]; unmeasured?: string }
export interface DataClass { id: string; what: string; confidentialYears: number; paths: readonly DataPath[] }

/**
 * Harvest now, decrypt later, per data class (v3): a class is exposed when any path that carries it rests on a
 * classical-only key agreement (a recording made today opens once that breaks), unknown when a path is not measured.
 * confidentialYears: how long it must stay secret; 0 for what is stale within the day.
 */
export const DATA_CLASSES: readonly DataClass[] = [
  { id: "payment-terms-to-notaries", what: "a payment's terms, request id and the CFO's assertions, sent to the approval notaries", confidentialYears: 7, paths: [{ hop: "Purser to N1/N2, end to end (the notary link)", assets: ["x_wing"] }] },
  { id: "approval-pages", what: "the CFO's approval pages and their terms (our hosts)", confidentialYears: 7, paths: [{ hop: "browser to our hosts (TLS at Cloudflare's edge)", assets: ["tls_1.3"] }] },
  { id: "partner-api-runner", what: "bank and model API traffic from the runner (Airwallex sandbox, Anthropic, Alta testnet)", confidentialYears: 7, paths: [{ hop: "runner to partners (TLS, Node's client)", assets: ["tls_1.3_runner_outbound"] }] },
  { id: "partner-api-workers", what: "bank and model API traffic from Purser Cloud's Workers", confidentialYears: 7, paths: [{ hop: "Workers to partners (Cloudflare's fetch)", assets: [], unmeasured: "Cloudflare's client for workers.dev subrequests to third-party hosts is not measured: no Worker was deployed to measure it; the probe is GET /v1/admin/tls-probe (cloud/src/tlsProbe.ts), run once deployed (docs/security/post-quantum.md, Outbound: the Workers to partners)" }] },
  { id: "sealed-at-rest", what: "sealed values at rest in Purser Cloud (tokens, webhook secrets) and a company's BYOK values", confidentialYears: 7, paths: [{ hop: "at rest", assets: ["aes_256_gcm", "kms_symmetric_wrap"] }] },
  { id: "exports-and-backups", what: "exported audit packs, evidence archives and ledger backups", confidentialYears: 10, paths: [{ hop: "sealed to the recipient", assets: ["x_wing", "aes_256_gcm"] }] },
  { id: "root-key-backups", what: "the root keys' offline backups", confidentialYears: 10, paths: [{ hop: "Shamir shares, offline", assets: ["shamir_gf256"] }] },
  { id: "web-push-notices", what: "approval notices pushed to the CFO's phone (that something waits and an opaque reference: no amount, payee or account; src/lib/pushPayload.ts)", confidentialYears: 0, paths: [{ hop: "Web Push (RFC 8291) through the browser's push service", assets: ["ecdh_p256"], unmeasured: "the push services' TLS is the browser vendors'" }] },
  // Since 4 Dec (policy v4): the ICC client sends nothing unless its TLS negotiates X25519MLKEM768 (src/icc/pqTransport.ts).
  { id: "icc-exchange-tokens", what: "the ICC exchange's short-lived tokens", confidentialYears: 0, paths: [{ hop: "RSA-OAEP key transport (the service's format), inside TLS 1.3 offering X25519MLKEM768 alone", assets: ["rsa_oaep", "tls_1.3_runner_outbound"] }] },
];
