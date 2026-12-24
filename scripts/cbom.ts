// npm run cbom: the Cryptography Bill of Materials (CycloneDX 1.7, docs/security/cbom.cdx.json). Every cryptographic
// asset the product code uses (src, cloud/src, worker/src, notary/src; generated *.gen.ts copies aside), where each is used (the
// files, found by scanning the code with each asset's own patterns, never typed by hand), and its quantum status: what a
// large quantum computer would do to it, and what stands against that here (docs/security/post-quantum.md).
// test/cbom.test.ts greps the code with its own list of tokens and holds this file to it, so it cannot go stale.
//
//   npm run cbom            writes docs/security/cbom.cdx.json
//   npm run cbom -- --check exits 1 when the committed file is not what this generates
//
// CycloneDX 1.7 (4 Dec 2026; released 21 Oct 2025, ECMA-424 2nd edition, https://cyclonedx.org/specification/overview/;
// schema https://cyclonedx.org/schema/bom-1.7.schema.json and cryptography-defs.schema.json): what changed for this
// file is that algorithmProperties.curve is deprecated for ellipticCurve (a value from the cryptography-defs enum, e.g.
// "other/Ed25519", "nist/P-256", "secg/secp256k1"), algorithmProperties gains algorithmFamily (from the same file's
// enum: "SHA-2", "ML-DSA", "EdDSA"...), and a protocol's cipher suite gains tlsGroups.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CRYPTO_ALLOW_LIST, type SchemeKind } from "../src/config/cryptoAgility.js";

export const CBOM_PATH = "docs/security/cbom.cdx.json";
// 4 Dec: and the Purser PQ Authenticator browser extension (pq-authenticator/src, docs/security/pq-passkey.md).
export const SCAN_ROOTS = ["src", "cloud/src", "worker/src", "notary/src", "pq-authenticator/src"] as const;

const root = resolve(import.meta.dirname, "..");

type Primitive = "drbg" | "mac" | "signature" | "hash" | "kdf" | "key-agree" | "kem" | "ae" | "block-cipher" | "pke" | "other";
/** CycloneDX 1.7 cryptography-defs.schema.json: the values of ellipticCurvesEnum and algorithmFamiliesEnum this file uses. */
export type EllipticCurve = "other/Ed25519" | "other/Curve25519" | "nist/P-256" | "nist/P-384" | "secg/secp256k1";
export type AlgorithmFamily = "SHA-1" | "SHA-2" | "SHA-3" | "HMAC" | "HKDF" | "AES" | "EdDSA" | "ML-DSA" | "SLH-DSA" | "ECDSA" | "ECDH" | "RSASSA-PKCS1" | "RSAES-OAEP";
type Fn = "generate" | "keygen" | "encrypt" | "decrypt" | "digest" | "tag" | "keyderive" | "sign" | "verify" | "encapsulate" | "decapsulate" | "other";


interface Asset {
  name: string;
  ref: string;
  /** Algorithm properties (CycloneDX 1.7 cryptoProperties.algorithmProperties), or a protocol. */
  algorithm?: { primitive: Primitive; algorithmFamily?: AlgorithmFamily; parameterSetIdentifier?: string; ellipticCurve?: EllipticCurve; mode?: string; cryptoFunctions: Fn[]; classicalSecurityLevel?: number; nistQuantumSecurityLevel: number };
  oid?: string;
  protocol?: { type: "tls"; version: string; cipherSuites: { name: string; algorithms: string[]; identifiers: string[]; tlsGroups?: string[] }[] };
  /** Whether a file uses it (its text); none: no file in this repository (a property of a platform). */
  uses?: (text: string, path: string) => boolean;
  usedFor: string;
  quantum: string;
  /** Who implements it here. */
  implementation: string;
  /** Set for an algorithm Purser ships but keeps off: why it is experimental, and the kill-switch entry that keeps it off. */
  experimental?: { why: string; killSwitch: { kind: SchemeKind; id: string } };
  /**
   * Set for an algorithm Purser ships before its standard exists (purser:status "pre-standard: ..."): why, and every
   * kill-switch entry that uses it (each off by default; one purser:kill-switch property each).
   */
  preStandard?: { why: string; killSwitch: { kind: SchemeKind; id: string }[] };
  /** Set for a standard algorithm Purser ships off, for a company to turn on (purser:status "opt-in: ..."). */
  optIn?: { why: string; killSwitch: { kind: SchemeKind; id: string } };
}

// A pattern names a string literal with double quotes; it matches any quote style (single quotes and backticks too: a
// browser script inside a TypeScript string, such as crypto.subtle.digest('SHA-256', ...) in cloud/src/console.ts).
const anyQuote = (r: RegExp) => new RegExp(r.source.replace(/"/g, "[\"'`]"), r.flags);
const has = (...res: RegExp[]) => { const all = res.map(anyQuote); return (text: string) => all.some((r) => r.test(text)); };
// The name as a literal, a call on @noble/curves' ed25519, or an import of that binding (not of the module alone: it
// also holds x25519 and ristretto255) (FROST's own Ed25519 arithmetic in
// src/crypto/frost/, the second channel's signed notices, Roughtime's signed responses).
const ed25519Re = anyQuote(/"(?:Ed25519|ed25519)"|\bed25519\.(?:sign|verify|getPublicKey)\(|\{[^}]*\bed25519\b[^}]*\}\s*from\s*"@noble\/curves\/ed25519\.js"/);

export const ASSETS: Asset[] = [
  {
    name: "SHA-256", ref: "crypto/algorithm/sha-256", oid: "2.16.840.1.101.3.4.2.1",
    algorithm: { primitive: "hash", algorithmFamily: "SHA-2", parameterSetIdentifier: "256", cryptoFunctions: ["digest"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 2 },
    uses: has(/createHash\("sha256"/, /digest\("SHA-256"/, /hash: "SHA-256"/, /@noble\/hashes\/sha2\.js/),
    usedFor: "the audit log's and the ledger's hash chains, terms hashes (the passkey's challenge), checkpoint and key ids, manifests' row digests, content hashes; the approver-key log's RFC 9162 Merkle tree (leaf 0x00, node 0x01) and its keys' fingerprints (SHA-256 of the SPKI); AP2 checkout_hash and transaction_id (base64url of the terms hash) and agents' code digests (src/ap2/)",
    quantum: "Not broken by a known quantum attack: Grover's search leaves about 128 bits against preimages; collisions stay out of reach (NIST category 2). Kept.",
    implementation: "node:crypto and WebCrypto (the platform's)",
  },
  {
    name: "SHA-384", ref: "crypto/algorithm/sha-384", oid: "2.16.840.1.101.3.4.2.2",
    algorithm: { primitive: "hash", algorithmFamily: "SHA-2", parameterSetIdentifier: "384", cryptoFunctions: ["digest"], classicalSecurityLevel: 192, nistQuantumSecurityLevel: 4 },
    uses: has(/"sha384"/, /digest\("SHA-384"/),
    usedFor: "eIDAS time-stamp tokens (RFC 3161), where the authority's token names it; the code manifest's file and script hashes and the Subresource Integrity of the app's script (since 4 Dec, docs/security/code-transparency.md)",
    quantum: "Not broken by a known quantum attack (NIST category 4).",
    implementation: "node:crypto",
  },
  {
    name: "SHA-512", ref: "crypto/algorithm/sha-512", oid: "2.16.840.1.101.3.4.2.3",
    algorithm: { primitive: "hash", algorithmFamily: "SHA-2", parameterSetIdentifier: "512", cryptoFunctions: ["digest"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    uses: has(/"sha512"/, /digest\("SHA-512"/),
    usedFor: "eIDAS time-stamp tokens (RFC 3161), where the authority's token names it; inside Ed25519; the hash of the RFC 9497 VOPRF under shared fraud intelligence (its Finalize and DLEQ seed, src/fraudintel/voprf.ts)",
    quantum: "Not broken by a known quantum attack (NIST category 5).",
    implementation: "node:crypto",
  },
  {
    name: "SHAKE256", ref: "crypto/algorithm/shake256", oid: "2.16.840.1.101.3.4.2.12",
    algorithm: { primitive: "hash", algorithmFamily: "SHA-3", parameterSetIdentifier: "512 (64-byte output)", cryptoFunctions: ["digest"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    uses: has(/createHash\("shake256"/),
    usedFor: "ML-DSA's message representative mu (FIPS 204 Algorithm 7, external mu), computed locally so a KMS signs Purser's FIPS 204 context strings: AWS KMS MessageType EXTERNAL_MU, Cloud KMS Digest.externalMu (src/crypto/signer/; since 10 Dec the owner's option for the ML-DSA-65 half of Purser Cloud's checkpoint anchors, PURSER_GCP_KMS_ML_DSA_KEY, src/crypto/signer/googleKmsSigner.ts); FrodoKEM's hashes and noise (G, H, F and the samples' seed expansion; src/crypto/pqenc/frodokem.ts, experimental)",
    quantum: "Not broken by a known quantum attack (FIPS 202 XOF, 256-bit security strength). Kept.",
    implementation: "node:crypto (OpenSSL)",
  },
  {
    name: "SHAKE128", ref: "crypto/algorithm/shake128", oid: "2.16.840.1.101.3.4.2.11",
    algorithm: { primitive: "hash", algorithmFamily: "SHA-3", parameterSetIdentifier: "256 (variable output)", cryptoFunctions: ["digest"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 2 },
    uses: has(/createHash\("shake128"/),
    usedFor: "FrodoKEM's public matrix A, generated row by row from SHAKE128(row || seedA) (the SHAKE variants; src/crypto/pqenc/frodokem.ts, experimental and off by default)",
    quantum: "Not broken by a known quantum attack (FIPS 202 XOF, 128-bit security strength): here a public pseudorandom expansion, not a secret.",
    implementation: "node:crypto (OpenSSL)",
  },
  {
    name: "SHA3-256", ref: "crypto/algorithm/sha3-256", oid: "2.16.840.1.101.3.4.2.8",
    algorithm: { primitive: "hash", algorithmFamily: "SHA-3", parameterSetIdentifier: "256", cryptoFunctions: ["digest"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 2 },
    uses: has(/"sha3-256"/),
    usedFor: "evidence records (RFC 4998, src/ers/ers.ts): a hash a record's tree may be renewed onto, and the time-stamp it asks for; the per-payment STARK's Merkle commitments and Fiat-Shamir (stark/, Rust)",
    quantum: "Not broken by a known quantum attack (FIPS 202; NIST category 2). A different construction (Keccak) from SHA-2: a renewal target if SHA-2 weakens.",
    implementation: "node:crypto",
  },
  {
    name: "SHA3-512", ref: "crypto/algorithm/sha3-512", oid: "2.16.840.1.101.3.4.2.10",
    algorithm: { primitive: "hash", algorithmFamily: "SHA-3", parameterSetIdentifier: "512", cryptoFunctions: ["digest"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    uses: has(/"sha3-512"/),
    usedFor: "evidence records (RFC 4998, src/ers/ers.ts): the hash a record's tree is renewed onto when SHA-256 is retired (hash-tree renewal)",
    quantum: "Not broken by a known quantum attack (FIPS 202; NIST category 5).",
    implementation: "node:crypto",
  },
  {
    name: "SHA-1", ref: "crypto/algorithm/sha-1", oid: "1.3.14.3.2.26",
    algorithm: { primitive: "hash", algorithmFamily: "SHA-1", parameterSetIdentifier: "160", cryptoFunctions: ["digest"], classicalSecurityLevel: 63, nistQuantumSecurityLevel: 0 },
    uses: has(/"sha1"/, /digest\("SHA-1"/),
    usedFor: "only where an outside format requires it: Apple Wallet pass manifests, and certificate or time-stamp identifiers that name it; never for a signature Purser relies on",
    quantum: "Already weak against collisions without a quantum computer; used only as the outside formats require, never to sign or to pin anything here.",
    implementation: "node:crypto and WebCrypto",
  },
  {
    name: "HMAC-SHA-256", ref: "crypto/algorithm/hmac-sha-256", oid: "1.2.840.113549.2.9",
    algorithm: { primitive: "mac", algorithmFamily: "HMAC", parameterSetIdentifier: "256", cryptoFunctions: ["tag", "verify"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 2 },
    uses: has(/createHmac\("sha256"/, /"HMAC"/),
    usedFor: "webhook signatures (ours and the partners'), session and API-key digests, the relay's tokens, AWS Signature Version 4 on the KMS signer's requests (src/crypto/signer/awsKms.ts; since 5 Dec 2026 the owner's option for Purser Cloud's checkpoint anchors, PURSER_SIGNER)",
    quantum: "Symmetric: Grover's search at most halves the key's strength; a 256-bit key keeps about 128 bits. Kept.",
    implementation: "node:crypto and WebCrypto",
  },
  {
    name: "HKDF-SHA-256", ref: "crypto/algorithm/hkdf-sha-256",
    algorithm: { primitive: "kdf", algorithmFamily: "HKDF", parameterSetIdentifier: "256", cryptoFunctions: ["keyderive"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 2 },
    uses: has(/hkdf(?:Sync)?\("sha256"/, /"HKDF"/, /\bhkdfExpand\(/),
    usedFor: "each company's checkpoint key from the Worker secret; each company's approver-key log key and blinded log id from the same secret (salt purser.keylog/v1); the ML-DSA-65 and ML-DSA-87 seeds from the Ed25519 seed (info purser/checkpoint/ml-dsa-65/v1, purser/checkpoint/ml-dsa-87/v1; the code transparency key's under purser/code-manifest/ml-dsa-65/v1); the sealing subkeys; Web Push content keys (RFC 8291); in the console's dedicated worker, the key that wraps the default post-quantum leg's ML-DSA-87 seed, from the hardware passkey's PRF output (info purser/pq-approval-key/wrap/v1, src/passkey/pqClient.ts); the RFC 9180 HPKE key schedule of sealed exports and ledger backups (src/crypto/pqenc/hpke.ts), and the two-family KEM combiner; the approval channel's root, chain and message keys (src/approve/pqchannel/ratchet.ts: HKDF-Extract over each X-Wing step, HMAC-SHA-256 chain steps written as HKDF-Extract)",
    quantum: "Symmetric (HMAC-SHA-256 inside): not broken by a known quantum attack. Kept.",
    implementation: "node:crypto and WebCrypto",
  },
  {
    name: "PBKDF2-HMAC-SHA-256", ref: "crypto/algorithm/pbkdf2-hmac-sha-256", oid: "1.2.840.113549.1.5.12",
    algorithm: { primitive: "kdf", parameterSetIdentifier: "1200000 iterations, 32-byte salt", cryptoFunctions: ["keyderive"], classicalSecurityLevel: 0, nistQuantumSecurityLevel: 0 },
    uses: has(/"PBKDF2"/),
    usedFor: "the passphrase of a sealed export and of an accountant's key file (src/sealedout/passphrase.ts): the slow derivation every browser has",
    quantum: "A password derivation: its strength is the passphrase's entropy times its cost (Grover at most halves the exponent of a guess). The passphrase Purser proposes has 125 random bits.",
    implementation: "WebCrypto",
  },
  {
    name: "scrypt", ref: "crypto/algorithm/scrypt",
    algorithm: { primitive: "kdf", parameterSetIdentifier: "N=131072,r=8,p=1", cryptoFunctions: ["keyderive"], classicalSecurityLevel: 0, nistQuantumSecurityLevel: 0 },
    uses: has(/@noble\/hashes\/scrypt/),
    usedFor: "the Purser PQ Authenticator's PIN fallback: the key that wraps its vault key from a PIN of 8 characters or more (pq-authenticator/src/core/vault.ts); weaker than the platform passkey's PRF and refused by a company unless allowed",
    quantum: "A password hash: its strength is the PIN's entropy times scrypt's cost (Grover at most halves the exponent of a guess). Weaker than PRF by design, said so in the signed purser-uv.",
    implementation: "@noble/hashes 2.4.0 (pinned exactly in pq-authenticator/package.json; MIT; pure JavaScript)",
  },
  {
    name: "AES-256-GCM", ref: "crypto/algorithm/aes-256-gcm", oid: "2.16.840.1.101.3.4.1.46",
    algorithm: { primitive: "ae", algorithmFamily: "AES", parameterSetIdentifier: "256", mode: "gcm", cryptoFunctions: ["encrypt", "decrypt"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    uses: (t) => anyQuote(/createCipheriv\("aes-256-gcm"|createDecipheriv\("aes-256-gcm"/).test(t) || (anyQuote(/"AES-GCM"/).test(t) && !/aes128gcm/.test(t)),
    usedFor: "sealed data at rest in Purser Cloud (tokens, alert targets, webhook secrets: OAUTH_TOKEN_KEY's subkeys; each company's files and its engine's documents, under the company's data key), the ICC exchange's content keys, and the AEAD of sealed exports, audit packs and ledger backups (src/crypto/pqenc/, HPKE AEAD id 0x0002), and the default post-quantum leg's wrapped ML-DSA-87 seed (wrapped and unwrapped only in the console's dedicated worker under the passkey's PRF output; the engine keeps it and cannot unwrap it, src/passkey/pqClient.ts)",
    quantum: "Grover's search leaves about 128 bits: fine against harvest-now-decrypt-later for what is sealed at rest. Kept.",
    implementation: "node:crypto and WebCrypto",
  },
  {
    name: "AES-128-GCM", ref: "crypto/algorithm/aes-128-gcm", oid: "2.16.840.1.101.3.4.1.6",
    algorithm: { primitive: "ae", algorithmFamily: "AES", parameterSetIdentifier: "128", mode: "gcm", cryptoFunctions: ["encrypt"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    uses: (t) => anyQuote(/"AES-GCM"/).test(t) && /aes128gcm/.test(t),
    usedFor: "Web Push messages (RFC 8188 aes128gcm, as the push standard fixes it), a short notice to the CFO's phone",
    quantum: "Grover's search leaves about 64 bits in theory; the standard fixes it, and the message is a short-lived notice. The ECDH P-256 key agreement in front of it is the weaker part (below).",
    implementation: "WebCrypto",
  },
  {
    name: "Ed25519", ref: "crypto/algorithm/ed25519", oid: "1.3.101.112",
    algorithm: { primitive: "signature", algorithmFamily: "EdDSA", ellipticCurve: "other/Ed25519", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    uses: (t) => ed25519Re.test(t),
    usedFor: "audit checkpoints and their money rows' intents, the audit pack's and the compliance evidence's manifests, Purser's signature on a /try proof bundle, each deploy's code manifest (the code transparency key, its own key), the approver-key log's signed tree heads (hybrid with ML-DSA-65), agent identity keys, agents' signed requests and signed offers (the classical leg of suites purser.agent-id/ed25519+ml-dsa-65/v1 and +ml-dsa-87/v1), AP2 capability statements and mandates (src/ap2/: contexts purser.agent-attestation/v1 and purser.ap2-mandate/v1, the same suites), Visa TAP and RFC 9421 message signatures, the A2A card's JWS",
    quantum: "Broken by Shor's algorithm on a large quantum computer. Since 30 Nov 2026 checkpoints and manifests are hybrid with ML-DSA-65 (both must verify), since 4 Dec 2026 money rows' intents, proof bundles' signatures, the approver-key log's tree heads, agent identity keys, agents' signed requests and offers too (an Ed25519-only proof from a hybrid agent is refused as a downgrade); records and agent keys before are Ed25519-only and labelled. Visa TAP, RFC 9421 message signatures and the A2A card's JWS stay Ed25519 as their standards fix it (the Crypto Steward's waiting-on-outside-party list).",
    implementation: "node:crypto and WebCrypto",
  },
  {
    name: "ML-DSA-65", ref: "crypto/algorithm/ml-dsa-65", oid: "2.16.840.1.101.3.4.3.18",
    algorithm: { primitive: "signature", algorithmFamily: "ML-DSA", parameterSetIdentifier: "65", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 192, nistQuantumSecurityLevel: 3 },
    uses: has(/\bml_dsa65\b/, /name:\s*"ML-DSA-65"/, /"2\.16\.840\.1\.101\.3\.4\.3\.18"/),
    usedFor: "the post-quantum half of hybrid audit checkpoints, money rows' intents, signed manifests, Purser's signature on a /try proof bundle, the approver-key log's tree heads (context purser.keylog.head/v1), the measured engine's image manifests (purser.engine-image-manifest/v1, src/policy/measuredEngine.ts) and each deploy's code manifest (sig_scheme ed25519+ml-dsa-65; still the suite a new chain is signed with, by the measured rule in docs/evidence/pq-cost-2026-12-04.json); key derived from the Ed25519 seed by HKDF-SHA-256; not checked in a browser (/verify: WebCrypto has no ML-DSA-65). The post-quantum half of agent identity keys, agents' signed requests (context purser.agent-request/v2), signed offers (purser.agent-offer/v2), key rotations (purser.agent-key-rotation/v1), agents' capability statements (purser.agent-attestation/v1), AP2 mandates (purser.ap2-mandate/v1, src/ap2/) and AI provenance records (purser.ai-provenance/v1, src/provenance/), with its own random seed, never derived from the Ed25519 key (src/crypto/agentIdentitySuite.ts). And post-quantum passkeys (COSE alg -49, key type AKP, RFC 9964): asked for first at enrolment, verified at approval and by the execution guard (src/passkey/mlDsa.ts). And, behind the pluggable signer, a key held by AWS KMS, Cloud KMS or an HSM (src/crypto/signer/; since 5 Dec 2026 the owner's option, PURSER_SIGNER, for Purser Cloud's checkpoint anchors and the runner's audit-pack manifests: src/crypto/signer/fromConfig.ts). And since 4 Dec 2026 the app-enclave leg: a key Purser's iOS app makes in the Secure Enclave (CryptoKit SecureEnclave.MLDSA65, iOS 26), bound through Apple App Attest, which signs approvals and opens the approval channel (src/passkey/appEnclave.ts, src/approve/pqchannel/server.ts). Since 4 Dec also key rotations (each rotated key's proof, context purser.key-rotation/v1, and the key-rotation log's heads, purser.key-rotation.head/v1; src/crypto/rotation/) and the notary link's signatures (purser.notary-link/v1; src/notary/link.ts, notary/src/link.ts)",
    quantum: "Post-quantum (FIPS 204, module-lattice). On the audit record paired with Ed25519, never alone: a flaw in either is not enough to forge. A passkey is one key, as its platform makes it.",
    implementation: "@noble/post-quantum 0.7.1 (pinned exactly; MIT; pure JavaScript; self-audited at 0.6.1 in April 2026, not independently audited), loaded lazily; checked a second time by the platform's own ML-DSA where it passes a self-test (OpenSSL 3.5 through node:crypto in Node; BoringSSL in workerd builds from December 2026), both must accept (src/crypto/pqVerify.ts; docs/security/pq-assurance.md)",
  },
  {
    name: "SLH-DSA-SHA2-192s", ref: "crypto/algorithm/slh-dsa-sha2-192s", oid: "2.16.840.1.101.3.4.3.22",
    algorithm: { primitive: "signature", algorithmFamily: "SLH-DSA", parameterSetIdentifier: "192s", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 192, nistQuantumSecurityLevel: 3 },
    uses: has(/@noble\/post-quantum\/slh-dsa\.js/),
    usedFor: "the hash-based leg of the anchor seal over anchor heads and Merkle roots (purser.anchor-seal/v1, context purser.anchor-root/v1); its own key from PURSER_SEAL_SLH_DSA_SEED, never derived from another. The same key co-signs the transparency statements logged in Rekor (purser.transparency-cosign/v1, its own context purser.transparency-statement/v1), beside their ECDSA P-256 entry (src/transparency/pqCosign.ts)",
    quantum: "Post-quantum (FIPS 205, stateless hash-based): rests only on SHA-2 (SHA-256 and SHA-512), no lattice or group assumption. Paired with Ed25519 and, in the full suite, ML-DSA-65; every leg must verify.",
    implementation: "@noble/post-quantum 0.7.1 (pinned exactly; MIT; pure JavaScript; not independently audited), loaded lazily",
  },
  {
    name: "ML-DSA-44", ref: "crypto/algorithm/ml-dsa-44", oid: "2.16.840.1.101.3.4.3.17",
    algorithm: { primitive: "signature", algorithmFamily: "ML-DSA", parameterSetIdentifier: "44", cryptoFunctions: ["verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 2 },
    uses: has(/\bml_dsa44\b/, /name:\s*"ML-DSA-44"/, /"2\.16\.840\.1\.101\.3\.4\.3\.17"/),
    usedFor: "post-quantum passkeys (COSE alg -48, key type AKP, RFC 9964), verified only: accepted at enrolment after ML-DSA-65 and ML-DSA-87 (src/passkey/mlDsa.ts); the pluggable signer checks a KMS's or an HSM's ML_DSA_44 signature before returning it (src/crypto/signer/; not wired in); witnesses' checkpoint cosignatures (c2sp.org/tlog-cosignature), which since 4 Dec also make a key rotation count (src/crypto/rotation/log.ts)",
    quantum: "Post-quantum (FIPS 204, module-lattice), NIST category 2. Verify only: no passkey platform ships it yet; a passkey is one key, as its platform makes it.",
    implementation: "@noble/post-quantum 0.7.1 (pinned exactly; MIT; pure JavaScript; not independently audited), loaded lazily; checked a second time by the platform's own ML-DSA where it passes a self-test (OpenSSL 3.5 through node:crypto in Node; BoringSSL in workerd builds from December 2026), both must accept (src/crypto/pqVerify.ts; docs/security/pq-assurance.md)",
  },
  {
    name: "ML-DSA-87", ref: "crypto/algorithm/ml-dsa-87", oid: "2.16.840.1.101.3.4.3.19",
    algorithm: { primitive: "signature", algorithmFamily: "ML-DSA", parameterSetIdentifier: "87", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    uses: has(/\bml_dsa87\b/, /name:\s*"ML-DSA-87"/, /"2\.16\.840\.1\.101\.3\.4\.3\.19"/),
    usedFor: "post-quantum passkeys (COSE alg -50, key type AKP, RFC 9964): asked for first at enrolment since 4 Dec 2026 (the highest level), verified at approval and by the execution guard (src/passkey/mlDsa.ts); made and signed by the Purser PQ Authenticator extension as the post-quantum leg beside the hardware passkey, the highest level a page offers (pq-authenticator/src/core/webauthn.ts, src/passkey/pqLeg.ts); and the default kind of that leg, the hybrid post-quantum approval: made, unwrapped (the passkey's PRF) and signed in Purser Cloud's own dedicated Web Worker (src/passkey/pqWorker.ts, pqClient.ts). And the hybrid record suite ed25519+ml-dsa-87 (4 Dec 2026): audit checkpoints, money rows' intents and Purser's signature on a proof bundle, verified everywhere and signed for a chain whose suite it is (PURSER_RECORD_SUITE, or first on the crypto-agility list); key derived from the Ed25519 seed by HKDF-SHA-256 (info purser/checkpoint/ml-dsa-87/v1). The post-quantum half of an agent identity, offer or AP2 issuer key of suite purser.agent-id/ed25519+ml-dsa-87/v1, when its owner chooses that level (the default is ML-DSA-65). The pluggable signer checks a KMS's or an HSM's ML_DSA_87 signature before returning it (src/crypto/signer/; not wired in)",
    quantum: "Post-quantum (FIPS 204, module-lattice), NIST category 5: the highest level, as CIRG statement 1 advises. On the audit record paired with Ed25519, never alone; a chain at ML-DSA-87 refuses a later ML-DSA-65 or Ed25519-only line. As the passkey's PQ leg it signs beside the ES256 passkey, never alone: both must verify; a passkey is one key, as its platform makes it. For agent keys paired with Ed25519, both must verify.",
    implementation: "@noble/post-quantum 0.7.1 (pinned exactly; MIT; pure JavaScript; not independently audited), loaded lazily; checked a second time by the platform's own ML-DSA where it passes a self-test (OpenSSL 3.5 through node:crypto in Node; BoringSSL in workerd builds from December 2026), both must accept (src/crypto/pqVerify.ts; docs/security/pq-assurance.md)",
  },
  {
    name: "X-Wing (ML-KEM-768 + X25519)", ref: "crypto/algorithm/x-wing", oid: "1.3.6.1.4.1.62253.25722",
    algorithm: { primitive: "kem", parameterSetIdentifier: "ML-KEM-768+X25519", cryptoFunctions: ["keygen", "encapsulate", "decapsulate"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 3 },
    // Not where the same module combines other KEMs (createKitchenSink: the next entry).
    uses: (t) => !/\bcreateKitchenSink\b/.test(t) && has(/@noble\/post-quantum\/hybrid\.js/, /\bX_WING\.(?:keygen|encap|decap)\(/, /\bxwing(?:Keygen|Encap|Decap)\(/)(t),
    usedFor: "post-quantum encryption of what Purser stores or hands out: exports and audit packs sealed to a recipient (npm run export-sealed), the runner's ledger backups sealed to the owner's key (npm run ledger-backup --to); RFC 9180 HPKE base mode, KEM 0x647a, HKDF-SHA256, AES-256-GCM (src/crypto/pqenc/); the requests and answers of shared fraud intelligence, the answer under keys exported from the request's context (RFC 9180 section 9.8; src/fraudintel/transport.ts); since 4 Dec 2026 the approval channel to Purser's app: HPKE with X-Wing to open it, a fresh X-Wing encapsulation at every round trip and every 8 messages after (src/approve/pqchannel/ratchet.ts, suite purser.pqchannel/x-wing-ratchet/v1); since 4 Dec also every request to an approval notary and its answer, end to end (src/notary/link.ts, notary/src/link.ts)",
    quantum: "Post-quantum hybrid KEM (draft-connolly-cfrg-xwing-kem-11; HPKE codepoint 0x647a, draft-ietf-hpke-pq-05): a recorded envelope stays secret while ML-KEM-768 (FIPS 203, module lattice) OR X25519 holds, so against harvest-now-decrypt-later while lattices hold. Held to the draft's vectors byte for byte. A second, code-based family for 10-year archives exists pre-standard and off (HQC-256 v5.1, beside X-Wing, never instead); its FIPS 207 slot waits for the standard (docs/security/pq-encryption.md).",
    implementation: "@noble/post-quantum 0.7.1 ml_kem768_x25519 (pinned exactly; MIT; pure JavaScript; self-audited at 0.6.1 in April 2026, not independently audited); in Purser Cloud's Worker (12 Dec 2026, the hybrid wrap of each company's data keys, cloud/src/tenantDek.ts) the same KEM from @noble/post-quantum's ML-KEM-768, @noble/curves' X25519 and @noble/hashes' SHA3-256 and SHAKE256, combined exactly as the draft writes it (src/crypto/xwingLean.ts), held byte for byte to the library's X-Wing",
  },
  {
    name: "ML-KEM-1024", ref: "crypto/algorithm/ml-kem-1024", oid: "2.16.840.1.101.3.4.4.3",
    algorithm: { primitive: "kem", parameterSetIdentifier: "1024", cryptoFunctions: ["keygen", "encapsulate", "decapsulate"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    uses: has(/\bml_kem1024\b/, /\bML_KEM_1024\.(?:keygen|encap|decap)\(/),
    usedFor: "the CNSA 2.0 suite of post-quantum encryption (purser.pqenc/ml-kem-1024-hkdf-sha384-aes256gcm/v1, src/crypto/pqenc/mlkem1024.ts; X-PLAN-022), off by default; and the official-vector checks of FIPS 203 (scripts/pq-vectors.ts)",
    quantum: "Post-quantum (FIPS 203, module lattice), NIST category 5, the KEM CNSA 2.0 names; alone, with no classical leg, as CNSA 2.0 asks; held to NIST's ACVP vectors (240 of 240)",
    implementation: "@noble/post-quantum 0.7.1 ml_kem1024 (pinned exactly; MIT; pure JavaScript; not independently audited), loaded lazily",
    optIn: { why: "a NIST standard (FIPS 203) shipped off: a company that must meet CNSA 2.0 lists the suite in the kill switch", killSwitch: { kind: "pq-encryption-suite", id: "purser.pqenc/ml-kem-1024-hkdf-sha384-aes256gcm/v1" } },
  },
  {
    name: "X25519 + ML-KEM-1024", ref: "crypto/algorithm/x25519-ml-kem-1024",
    algorithm: { primitive: "kem", parameterSetIdentifier: "X25519+ML-KEM-1024", cryptoFunctions: ["keygen", "encapsulate", "decapsulate"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 5 },
    uses: has(/\bcreateKitchenSink\b/),
    usedFor: "a company's export sealed for its accountant (src/sealedout/kem.ts): the file's key is wrapped to the key the accountant made and the company checked by phone",
    quantum: "Post-quantum hybrid KEM: the file stays secret while ML-KEM-1024 (FIPS 203, module lattice) OR X25519 holds. The combiner is HKDF-SHA-256 over both secrets, both ciphertexts, both public keys and a label; the combination itself is no published standard.",
    implementation: "@noble/post-quantum 0.7.1 createKitchenSink (pinned exactly; MIT; pure JavaScript; not independently audited) with @noble/curves' X25519 and @noble/hashes' SHA-256 and SHAKE256",
  },
  {
    name: "VOPRF(ristretto255, SHA-512)", ref: "crypto/algorithm/voprf-ristretto255-sha512",
    algorithm: { primitive: "other", parameterSetIdentifier: "ristretto255-SHA512", ellipticCurve: "other/Curve25519", mode: "VOPRF (RFC 9497 mode 0x01)", cryptoFunctions: ["keygen", "keyderive", "other"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    uses: has(/\bristretto255\b/),
    usedFor: "shared fraud intelligence (src/fraudintel/, docs/security/fraud-intel.md): private set intersection of reported fraud accounts and supplier VAT ids; participants blind identifiers, the evaluator returns them multiplied by its key with a batched DLEQ proof, tags are HKDF-SHA256 of the output. Held to RFC 9497 appendix A.1.2 byte for byte. Suite purser.fraudintel/voprf-ristretto255-sha512+x-wing-hpke/v1 on the crypto-agility switch (kind psi-suite)",
    quantum: "CLASSICAL: pseudorandomness rests on One-More Gap CDH in ristretto255 (RFC 9497 section 7.2.1), broken by Shor's algorithm. A quantum attacker recovers the key from the published public key and can then test guessed accounts against any tag it holds, so a list held today is exposed once such a computer exists. Its transport is post-quantum (X-Wing HPKE), its input secrecy unconditional; no lattice OPRF is standardised or mature enough to replace it (docs/security/fraud-intel.md). Each key also loses log2(Q)/2 bits to Q oracle queries (RFC 9497 section 7.2.3): budgeted per participant.",
    implementation: "Purser's own (src/fraudintel/voprf.ts) on @noble/curves 1.9.7 ristretto255 and hash_to_ristretto255 (RFC 9380); node:crypto SHA-512",
  },
  {
    name: "HQC-256", ref: "crypto/algorithm/hqc-256",
    algorithm: { primitive: "kem", parameterSetIdentifier: "HQC-5", cryptoFunctions: ["keygen", "encapsulate", "decapsulate"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    uses: has(/@noble\/post-quantum\/hqc\.js/, /\bhqc256\b/),
    usedFor: "nothing yet: the slot of HQC as FIPS 207 will standardise it, in the two-family archive suite (purser.pqenc/x-wing+hqc-256-aes256gcm/v1), whose combiner and refusals exist and are tested with a stand-in; the suite is not in the kill switch's list (src/config/cryptoAgility.ts). The pre-standard HQC of specification v5.1 is its own entry, under its own id (hqc-256-v5.1)",
    quantum: "Post-quantum, code-based (quasi-cyclic codes), selected by NIST on 11 March 2025 as a backup to ML-KEM on different mathematics; FIPS 207 not yet published (not even as an initial public draft, 4 December 2026). Unavailable under this id until the standard exists (src/crypto/pqenc/kems.ts, UNAVAILABLE).",
    implementation: "none under this id (FIPS 207 not published); the v5.1 specification's HQC-5 is shipped pre-standard as hqc-256-v5.1 (the next entry)",
  },
  {
    name: "HQC-256 (specification v5.1)", ref: "crypto/algorithm/hqc-256-v5.1",
    algorithm: { primitive: "kem", parameterSetIdentifier: "HQC-5 (HQC specification v5.1, 2026-11-09)", cryptoFunctions: ["keygen", "encapsulate", "decapsulate"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    uses: has(/"@webpqc\/hqc"/, /\bHQC_256_V5_1\b/),
    usedFor: "nothing by default: the second, code-based family of the pre-standard archive suite purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1 (X-Wing AND HQC-5 v5.1, the two-family combiner of src/crypto/pqenc/kems.ts), for archives meant to last 10+ years; through the asynchronous envelope API (sealToRecipientAsync, openWithRecipientAsync)",
    quantum: "Post-quantum, code-based (quasi-cyclic codes): the HQC team's specification v5.1, which FIPS 207 (not published, 4 December 2026) will change. Only ever beside X-Wing, so an archive under it stays secret while ML-KEM-768 OR HQC OR X25519 holds: it cannot weaken X-Wing; what it risks is availability (the archive needs this v5.1 code to open). FIPS 207's HQC gets its own id (hqc-256) beside it.",
    implementation: "@webpqc/hqc 0.1.0 (pinned exactly; MIT; TypeScript, no dependencies; npm provenance from github.com/dajiaji/webpqc e303bd06; not audited), held here to all 100 counts of the HQC team's v5.1.0 KAT files for HQC-1, HQC-3 and HQC-5 (src/crypto/pqenc/hqc.ts, test/hqc.test.ts)",
    preStandard: {
      why: "HQC specification v5.1, not FIPS 207 (unpublished): kept off by the kill switch until a person enables it, and named with its version so the standard gets its own id",
      killSwitch: [{ kind: "pq-encryption-suite", id: "purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1" }],
    },
  },
  {
    name: "FrodoKEM-976-SHAKE", ref: "crypto/algorithm/frodokem-976-shake",
    algorithm: { primitive: "kem", parameterSetIdentifier: "FrodoKEM-976-SHAKE (standard, salted)", cryptoFunctions: ["keygen", "encapsulate", "decapsulate"], classicalSecurityLevel: 192, nistQuantumSecurityLevel: 3 },
    uses: has(/\bFRODOKEM_976_SHAKE\b/),
    usedFor: "nothing by default: the second lattice family of the experimental archive suite purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1 (X-Wing AND FrodoKEM-976, the two-family combiner of src/crypto/pqenc/kems.ts), for archives meant to last 10+ years; FrodoKEM-1344-SHAKE is implemented and KAT-tested beside it, in no suite",
    quantum: "Post-quantum, plain (unstructured) LWE: ISO/IEC 18033-2:2006/Amd 2:2026 (5 June 2026), recommended at 976 and 1344 by BSI TR-02102-1 (2026-01) and named by ANSSI (2023) as a conservative option; not a NIST standard. Beside ML-KEM-768, never instead: an attack on ML-KEM's module structure does not reach it, a general LWE break reaches both (docs/security/pq-families-research.md).",
    implementation: "src/crypto/pqenc/frodokem.ts (in this repository: a port of the reference C at PQCrypto-LWEKE e1edeb3a, all 100 counts of the official FrodoKEM-976-SHAKE and -1344-SHAKE KAT files matched; not independently audited)",
    experimental: {
      why: "an ISO standard, not a NIST one, and Purser's own unaudited port: kept off by the kill switch until a person enables it",
      killSwitch: { kind: "pq-encryption-suite", id: "purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1" },
    },
  },
  {
    name: "HSS/LMS (SHA-256, two levels of H10/W4)", ref: "crypto/algorithm/hss-lms-sha256", oid: "1.2.840.113549.1.9.16.3.17",
    algorithm: { primitive: "signature", parameterSetIdentifier: "HSS L=2, LMS_SHA256_M32_H10 / LMOTS_SHA256_N32_W4 at both levels (RFC 8554; SP 800-208)", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    uses: (t, path) => path.startsWith("src/crypto/lms/") || /crypto\/lms\/[a-z]+\.js"/.test(t),
    usedFor: "the second post-quantum signature, beside SLH-DSA, over appliance images' SHA256SUMS (context purser.appliance-image/v1) and Purser Key firmware images (purser.key-firmware/v1), made on the owner's offline machine by scripts/lms-sign.ts and checked by appliance/scripts/install.sh; on the kill switch as artifact-signature:hss-lms-sha256 (since 4 Dec 2026)",
    quantum: "Post-quantum, stateful hash-based: rests only on SHA-256 (NIST IR 8547, October 2026, Table 3: LMS/HSS with SHA-256, category 5). Stateful: each signature spends a one-time key, so the index is reserved on disk (journal, monotonic counter, state) before signing, and a restored state is refused (src/crypto/lms/state.ts). Software on an offline machine, not the FIPS 140 level 3 module SP 800-208 section 8.1 requires: not conformant for federal use. Never alone: SLH-DSA signs the same files.",
    implementation: "src/crypto/lms/ (in this repository, no dependency: node:crypto SHA-256; RFC 8554 Appendix F test cases matched byte for byte, verification and signing; not independently audited)",
  },
  {
    name: "FN-DSA-512 (Falcon)", ref: "crypto/algorithm/fn-dsa-512",
    algorithm: { primitive: "signature", parameterSetIdentifier: "FN-DSA-512", cryptoFunctions: ["sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    uses: has(/@noble\/post-quantum\/fn-dsa\.js/, /\bfn_dsa(?:512|1024)\b/),
    usedFor: "nothing yet: the slot of FN-DSA as FIPS 206 will standardise it, an optional leg of the anchor seal (purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+fn-dsa-512/v1) and of a release's signatures (artifact-signature:fn-dsa-512), whose slots and refusals exist and are tested; neither is in the kill switch's list (src/config/cryptoAgility.ts). Falcon round 3 is its own entry, under its own id (falcon-512-round3)",
    quantum: "Post-quantum, NTRU lattice (FIPS 206 when published; not even an initial public draft on 4 December 2026). Unavailable under this id: no implementation can be held to FN-DSA's known answers before the standard exists; @noble/post-quantum 0.7.1 implements Falcon round 3, which FIPS 206 will change, so it is shipped pre-standard under falcon-512-round3 instead (docs/security/post-quantum.md).",
    implementation: "none under this id (src/crypto/artifactSignature.ts, UNAVAILABLE)",
  },
  {
    name: "Falcon-512 (round 3)", ref: "crypto/algorithm/falcon-512-round3",
    algorithm: { primitive: "signature", parameterSetIdentifier: "Falcon-512 (round 3 specification v1.2, detached, variable length)", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    uses: has(/@noble\/post-quantum\/falcon\.js/, /\bFALCON_512_ROUND3\b/),
    usedFor: "nothing by default: an ADDITIONAL leg, verify-first, on the anchor seal (suite purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1, all four legs required) and on a release's or an image's signatures (artifact-signature:falcon-512-round3, beside SLH-DSA); signed only on the owner's machine (npm run anchor:seal, src/crypto/falcon.ts)",
    quantum: "Post-quantum, NTRU lattice: Falcon as submitted to NIST's round 3, not FIPS 206 (unpublished, 4 December 2026), which will change its encoding. Only ever beside legs that stand on their own (AND), so it cannot weaken a seal or a release; what it risks is availability (verifying needs round 3 code). Its signing uses floating-point Gaussian sampling that leaks through timing and power, and JavaScript is not constant-time: never on a request path. FIPS 206's FN-DSA gets its own id (fn-dsa-512) beside it.",
    implementation: "@noble/post-quantum 0.7.1 falcon512 (pinned exactly; MIT; self-audited at 0.6.1 in April 2026, not independently audited), held here to all 100 counts of the official round 3 falcon512-KAT.rsp: verification (attached and detached), key generation and signing byte for byte (test/falcon.test.ts)",
    preStandard: {
      why: "Falcon round 3, not FIPS 206 (unpublished): kept off by the kill switch until a person enables it, and named with its round so FN-DSA gets its own id",
      killSwitch: [{ kind: "artifact-signature", id: "falcon-512-round3" }, { kind: "anchor-seal-suite", id: "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1" }],
    },
  },
  {
    name: "MAYO-1 (round 3)", ref: "crypto/algorithm/mayo-1-r3",
    algorithm: { primitive: "signature", parameterSetIdentifier: "MAYO_1 (NIST additional signatures round 3)", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    uses: has(/"mayo-1-r3"/),
    usedFor: "nothing by default: an EXTRA leg, beside the legs already required, on the anchor seal (purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+mayo-1-r3/v1, src/anchor/rootSeal.ts) and on a release or image (artifact-signature:mayo-1-r3, src/crypto/pqzoo/artifactLeg.ts); neither is in the kill switch list (src/config/cryptoAgility.ts). Never on the payment approval path",
    quantum: "Post-quantum, multivariate (oil and vinegar, whipped UOV). The round-2 wedge attack took MAYO2 about 30 bits below category 1, not MAYO1 (NIST IR 8610, 3.12); the December 2026 divided-power wedge and Schur-Macaulay attacks affect alternative MAYO sets, not the main ones (PQShield zoo, 2 Dec 2026). The family is still being attacked: a new assumption beside lattices and hashes, kept as an extra leg.",
    implementation: "liboqs 0.17.0-rc1 (Open Quantum Safe, MIT; commit 7a3ace82) compiled to WebAssembly, one module per family (src/crypto/pqzoo/, built reproducibly by npm run pq-zoo:wasm with wasi-sdk 25.0); all 100 counts of the official PQCsignKAT_24_MAYO_1.rsp (MAYO.zip) matched (test/pq-zoo.test.ts, npm run pq-zoo-kat -- check); not independently audited",
    experimental: {
      why: "a NIST round-3 candidate, not a standard, run by a liboqs release candidate: kept off by the kill switch (artifact-signature:mayo-1-r3 and its anchor-seal suite) until a person enables it",
      killSwitch: { kind: "artifact-signature", id: "mayo-1-r3" },
    },
  },
  {
    name: "UOV Is-pkc-skc (round 3)", ref: "crypto/algorithm/uov-is-pkc-skc-r3",
    algorithm: { primitive: "signature", parameterSetIdentifier: "OV(16,160,64) pkc-skc (uov-Is, UOV specification 3.0)", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    uses: has(/"uov-Is-pkc-skc-r3"/),
    usedFor: "nothing by default: an EXTRA leg, beside the legs already required, on the anchor seal (purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+uov-Is-pkc-skc-r3/v1, src/anchor/rootSeal.ts) and on a release or image (artifact-signature:uov-Is-pkc-skc-r3, src/crypto/pqzoo/artifactLeg.ts); neither is in the kill switch list (src/config/cryptoAgility.ts). Never on the payment approval path",
    quantum: "Post-quantum, multivariate (UOV over GF(16)). uov-Is is the round-2 set the wedge and small-field attacks did not take below its level (NIST IR 8610, 3.11); round 3 kept it unchanged; the December 2026 divided-power wedge attack lowers Ip, III and V by 2 bits, not Is (PQShield zoo, 2 Dec 2026). 66,576-byte public key, 96-byte signature.",
    implementation: "liboqs 0.17.0-rc1 (Open Quantum Safe, MIT; commit 7a3ace82) compiled to WebAssembly, one module per family (src/crypto/pqzoo/, built reproducibly by npm run pq-zoo:wasm with wasi-sdk 25.0); all 100 counts of the official PQCsignKAT_32.rsp of KAT/Is-pkc-skc (UOV-KAT-round3.zip) matched (test/pq-zoo.test.ts, npm run pq-zoo-kat -- check); not independently audited",
    experimental: {
      why: "a NIST round-3 candidate, not a standard, run by a liboqs release candidate: kept off by the kill switch (artifact-signature:uov-Is-pkc-skc-r3 and its anchor-seal suite) until a person enables it",
      killSwitch: { kind: "artifact-signature", id: "uov-Is-pkc-skc-r3" },
    },
  },
  {
    name: "SQIsign p324_3 (round 3)", ref: "crypto/algorithm/sqisign-p324-3-r3",
    algorithm: { primitive: "signature", parameterSetIdentifier: "SQIsign_p324_3 (NIST level I, round 3)", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    uses: has(/"sqisign-p324-3-r3"/),
    usedFor: "nothing by default: an EXTRA leg, beside the legs already required, on the anchor seal (purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+sqisign-p324-3-r3/v1, src/anchor/rootSeal.ts) and on a release or image (artifact-signature:sqisign-p324-3-r3, src/crypto/pqzoo/artifactLeg.ts); neither is in the kill switch list (src/config/cryptoAgility.ts). Never on the payment approval path",
    quantum: "Post-quantum, isogeny (supersingular endomorphism ring problem): no attack on the assumption, and none of the torsion-point information that broke SIKE (NIST IR 8610, 3.3). Signing is not fully constant time and partial side-channel leakage could enable attacks (ibid.): Purser signs with it only on the owner's offline machine; verification handles public data only.",
    implementation: "liboqs 0.17.0-rc1 (Open Quantum Safe, MIT; commit 7a3ace82) compiled to WebAssembly, one module per family (src/crypto/pqzoo/, built reproducibly by npm run pq-zoo:wasm with wasi-sdk 25.0); all 100 counts of the official PQCsignKAT_270_SQIsign_p324_3.rsp (sqisign.zip) matched (test/pq-zoo.test.ts, npm run pq-zoo-kat -- check); not independently audited",
    experimental: {
      why: "a NIST round-3 candidate, not a standard, run by a liboqs release candidate: kept off by the kill switch (artifact-signature:sqisign-p324-3-r3 and its anchor-seal suite) until a person enables it",
      killSwitch: { kind: "artifact-signature", id: "sqisign-p324-3-r3" },
    },
  },
  {
    name: "FAEST-128s (round 3)", ref: "crypto/algorithm/faest-128s-r3",
    algorithm: { primitive: "signature", parameterSetIdentifier: "FAEST-128s (FAEST specification 3.0)", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    uses: has(/"faest-128s-r3"/),
    usedFor: "nothing by default: an EXTRA leg, beside the legs already required, on the anchor seal (purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+faest-128s-r3/v1, src/anchor/rootSeal.ts) and on a release or image (artifact-signature:faest-128s-r3, src/crypto/pqzoo/artifactLeg.ts); neither is in the kill switch list (src/config/cryptoAgility.ts). Never on the payment approval path",
    quantum: "Post-quantum, symmetric: a VOLE-in-the-head proof of knowledge of an AES-128 key; no attack on the scheme, side-channel and fault attacks on a masked implementation with countermeasures (NIST IR 8610, 3.5). It adds a proof system, not a new assumption, beside SLH-DSA's hash functions.",
    implementation: "liboqs 0.17.0-rc1 (Open Quantum Safe, MIT; commit 7a3ace82) compiled to WebAssembly, one module per family (src/crypto/pqzoo/, built reproducibly by npm run pq-zoo:wasm with wasi-sdk 25.0); all 100 counts of the official PQCsignKAT_faest_128s.rsp (FAEST_round3.zip) matched (test/pq-zoo.test.ts, npm run pq-zoo-kat -- check); not independently audited",
    experimental: {
      why: "a NIST round-3 candidate, not a standard, run by a liboqs release candidate: kept off by the kill switch (artifact-signature:faest-128s-r3 and its anchor-seal suite) until a person enables it",
      killSwitch: { kind: "artifact-signature", id: "faest-128s-r3" },
    },
  },
  {
    name: "Classic McEliece mceliece6688128f", ref: "crypto/algorithm/classic-mceliece-6688128f",
    algorithm: { primitive: "kem", parameterSetIdentifier: "mceliece6688128f (ISO/IEC 18033-2:2006/Amd 2:2026)", cryptoFunctions: ["keygen", "encapsulate", "decapsulate"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    uses: has(/\bCLASSIC_MCELIECE_6688128F\b/),
    usedFor: "nothing by default: the second leg of the experimental archive suite purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1 (X-Wing AND Classic McEliece, the two-family combiner of src/crypto/pqenc/kems.ts; src/crypto/pqenc/mceliece.ts), for archives; its 1,044,992-byte public key lives only in the recipient's key files",
    quantum: "Post-quantum, code-based (binary Goppa codes): ISO/IEC 18033-2:2006/Amd 2:2026, not a NIST standard. The BSI advises against it in new developments (29 September 2026) after structural attacks on Goppa codes (key recovery estimated at 2^99 to 2^102 for the sets TR-02102-1 recommends, not yet peer reviewed; no practical attack) and recommends it hybrid only; the owner keeps it as a hedge leg beside X-Wing, never alone (docs/security/post-quantum.md).",
    implementation: "liboqs 0.17.0-rc1 (Open Quantum Safe, MIT; commit 7a3ace82) compiled to WebAssembly, one module per family (src/crypto/pqzoo/, built reproducibly by npm run pq-zoo:wasm with wasi-sdk 25.0); all 10 counts of the official kat_kem.rsp of kem/mceliece6688128f (mceliece-kat-20221023) matched (test/pq-zoo.test.ts, npm run pq-zoo-kat -- check); not independently audited",
    experimental: {
      why: "an ISO standard the BSI now advises against for new developments, run by a liboqs release candidate (liboqs removes it in 0.18.0): kept off by the kill switch until a person enables it",
      killSwitch: { kind: "pq-encryption-suite", id: "purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1" },
    },
  },
  {
    name: "ECDSA P-256", ref: "crypto/algorithm/ecdsa-p256", oid: "1.2.840.10045.4.3.2",
    algorithm: { primitive: "signature", algorithmFamily: "ECDSA", ellipticCurve: "nist/P-256", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    uses: has(/"ECDSA"/, /"ES256"/, /import \{[^}]*\bp256\b[^}]*\} from "@noble\/curves\/nist\.js"/, /namedCurve: "(?:P-256|prime256v1)"/, /generateKeyPair(?:Sync)?\("ec"/, /"ecdsa-p256-sha256"/),
    usedFor: "WebAuthn passkeys (ES256: every payment approval, four eyes, enrolments), the receipts' and the proof bundle's checks, VAPID for Web Push, OIDC and eIDAS tokens; a key in a KMS or HSM behind the pluggable signer (src/crypto/signer/; not wired in); Apple App Attest's attested key and its assertions, which vouch that Purser's genuine iOS app made an app-enclave leg (src/passkey/appAttest.ts; the leg itself is ML-DSA-65)",
    quantum: "Broken by Shor's algorithm. WebAuthn platforms offer no post-quantum passkey yet; an approval expires in minutes, so the residual risk is the long-term forgery of old approvals, which the hybrid checkpoints over the audit log answer. Migration ready: enrolment asks for ML-DSA (COSE -50, -49, -48, RFC 9964; the highest level first) before ES256, and the verifiers check it, so a platform that ships one is used at once.",
    implementation: "WebCrypto, node:crypto, @simplewebauthn/server; the authenticator on the device",
  },
  {
    name: "ECDH P-256", ref: "crypto/algorithm/ecdh-p256", oid: "1.2.840.10045.2.1",
    algorithm: { primitive: "key-agree", algorithmFamily: "ECDH", ellipticCurve: "nist/P-256", cryptoFunctions: ["keygen", "keyderive"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    uses: has(/"ECDH"/),
    usedFor: "Web Push message encryption (RFC 8291), as the push standard fixes it",
    quantum: "Broken by Shor's algorithm: a recorded push could be decrypted later. Since 4 Dec 2026 a push carries only that something waits and an opaque reference, checked before every send (src/lib/pushPayload.ts: no amount, payee, IBAN or account); the terms are fetched over Purser's own hybrid TLS.",
    implementation: "WebCrypto",
  },
  {
    name: "RSA", ref: "crypto/algorithm/rsa", oid: "1.2.840.113549.1.1.11",
    algorithm: { primitive: "signature", algorithmFamily: "RSASSA-PKCS1", parameterSetIdentifier: "2048+", cryptoFunctions: ["verify", "sign"], classicalSecurityLevel: 112, nistQuantumSecurityLevel: 0 },
    uses: has(/"RSASSA-PKCS1-v1_5"/, /"RS256"/, /"rsa"/, /generateKeyPair(?:Sync)?\("rsa"/),
    usedFor: "verifying others' signatures where they use it: Google sign-in and OIDC ID tokens (RS256), WebAuthn RS256 passkeys, eIDAS and time-stamp certificates, Apple Wallet pass signing; signing the RS256 assertion with which Purser Cloud asks Google for a short-lived Cloud KMS access token for its service account (src/crypto/signer/googleServiceAccount.ts, since 10 Dec, only when PURSER_GCP_KMS_CREDENTIALS is set); the FIDO Metadata Service BLOB (RS256, chained to GlobalSign Root CA - R3) and security keys' attestation chains (src/passkey/mds.ts, src/passkey/attestation.ts)",
    quantum: "Broken by Shor's algorithm. Used only where an outside party chose it; nothing of Purser's own is signed with it to last.",
    implementation: "WebCrypto and node:crypto",
  },
  {
    name: "RSASSA-PSS (RSA-2048+, SHA-256)", ref: "crypto/algorithm/rsassa-pss-sha256", oid: "1.2.840.113549.1.1.10",
    algorithm: { primitive: "signature", parameterSetIdentifier: "2048+", cryptoFunctions: ["sign"], classicalSecurityLevel: 112, nistQuantumSecurityLevel: 0 },
    uses: has(/"RSA-PSS"/, /"PS256"/),
    usedFor: "signing the PS256 client assertion (private_key_jwt, RFC 7523) with which Purser Cloud authenticates to Microsoft Entra's token endpoint once the owner registers a certificate credential (cloud/src/oidc.ts microsoftClientAssertion, X-PLAN-008): the client secret is then never sent",
    quantum: "Broken by Shor's algorithm. Microsoft's certificate credentials choose RSA; the assertion lives five minutes and authenticates a sign-in that is read only and never approves (a passkey does). It moves when Entra accepts a post-quantum credential.",
    implementation: "WebCrypto",
  },
  {
    name: "RSASSA-PSS (RSA-4096, SHA-384)", ref: "crypto/algorithm/rsassa-pss-4096-sha384", oid: "1.2.840.113549.1.1.10",
    algorithm: { primitive: "signature", parameterSetIdentifier: "4096", cryptoFunctions: ["verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    uses: has(/"1\.2\.840\.113549\.1\.1\.10"/),
    usedFor: "verifying AMD's SEV-SNP certificate chain (ARK self-signed, ARK -> ASK/ASVK -> VCEK/VLEK; ARK pinned) before Purser trusts the confidential notary's key (src/attest/; docs/security/confidential-notary.md)",
    quantum: "Broken by Shor's algorithm. AMD's root of trust chooses it; nothing of Purser's own is signed with it. A post-quantum gap to track: when AMD publishes a post-quantum endorsement chain, the verifier moves to it.",
    implementation: "node:crypto (X509Certificate.verify, OpenSSL)",
  },
  {
    name: "ECDSA P-384", ref: "crypto/algorithm/ecdsa-p384", oid: "1.2.840.10045.4.3.3",
    algorithm: { primitive: "signature", algorithmFamily: "ECDSA", ellipticCurve: "nist/P-384", cryptoFunctions: ["verify"], classicalSecurityLevel: 192, nistQuantumSecurityLevel: 0 },
    uses: has(/"secp384r1"/),
    usedFor: "verifying an AMD SEV-SNP attestation report's signature (ECDSA P-384 with SHA-384, by the chip's VCEK or a cloud's VLEK), which binds the confidential notary's public key (src/attest/sevSnp.ts); Apple's App Attest root and intermediate (ECDSA P-384), when an app-enclave leg is bound (src/passkey/appAttest.ts)",
    quantum: "Broken by Shor's algorithm: a forged attestation would need it broken now, at verification, not later. The post-quantum gap of confidential computing (AMD's and Intel's attestation chains are classical) is tracked in docs/security/post-quantum.md.",
    implementation: "node:crypto",
  },
  {
    name: "AES-256 key wrapping in the company's KMS", ref: "crypto/algorithm/kms-symmetric-wrap",
    algorithm: { primitive: "ae", algorithmFamily: "AES", parameterSetIdentifier: "256", mode: "gcm", cryptoFunctions: ["encrypt", "decrypt"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    uses: has(/"SYMMETRIC_DEFAULT"/, /purser\.kek\/v3\|tenant=/),
    usedFor: "wrapping each per-value data key under a key in the company's own KMS (AWS KMS SYMMETRIC_DEFAULT, AES-256-GCM in its HSMs; Cloud KMS GOOGLE_SYMMETRIC_ENCRYPTION), bound to the tenant and purpose: Purser Cloud's customer-key (BYOK/HYOK) format v3 (src/crypto/kek/, cloud/src/envelope.ts)",
    quantum: "Symmetric, 256-bit: Grover's search leaves about 128 bits. The KMS API is reached over TLS; the data keys it returns travel inside that connection.",
    implementation: "the company's KMS (AWS KMS, Google Cloud KMS); called over REST from node:crypto-signed requests",
  },
  {
    name: "RSA-OAEP", ref: "crypto/algorithm/rsa-oaep", oid: "1.2.840.113549.1.1.7",
    algorithm: { primitive: "pke", algorithmFamily: "RSAES-OAEP", parameterSetIdentifier: "2048+", cryptoFunctions: ["encrypt", "decrypt"], classicalSecurityLevel: 112, nistQuantumSecurityLevel: 0 },
    uses: has(/"RSA-OAEP(?:-256)?"/, /\bRSA_PKCS1_OAEP_PADDING\b/),
    usedFor: "the ICC exchange's JWE key transport (RSA-OAEP / RSA-OAEP-256 with A256GCM), as that partner's format fixes it; and Purser OS's device attestation, which makes a TPM 2.0 credential for the device's RSA endorsement key in software (TPM2_MakeCredential, OAEP as the TCG's default EK template fixes it; src/attest/tpm2.ts)",
    quantum: "Broken by Shor's algorithm. The partner's format fixes it (the service opens no other key transport). Since 4 Dec 2026 every ICC call carries the JWE inside TLS 1.3 that offers X25519MLKEM768 alone (src/icc/pqTransport.ts, icc-mle on the kill switch): a host that will not negotiate it gets nothing, so a recording opens only if both the hybrid key exchange and RSA break.",
    implementation: "node:crypto",
  },
  {
    name: "ECDSA secp256k1", ref: "crypto/algorithm/ecdsa-secp256k1",
    algorithm: { primitive: "signature", algorithmFamily: "ECDSA", ellipticCurve: "secg/secp256k1", cryptoFunctions: ["sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    uses: has(/\b(?:privateKeyToAccount|signTypedData|recoverTypedDataAddress|secp256k1)\b/),
    usedFor: "on-chain mandates and x402 payments (EIP-712 typed data, Alta/Metal testnet; test money only)",
    quantum: "Broken by Shor's algorithm, as for every EVM chain today; the chain, not Purser, would have to move. Testnet only.",
    implementation: "viem (@noble/curves inside)",
  },
  {
    name: "Keccak-256", ref: "crypto/algorithm/keccak-256",
    algorithm: { primitive: "hash", parameterSetIdentifier: "256", cryptoFunctions: ["digest"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 2 },
    uses: has(/\bkeccak256\b/),
    usedFor: "EVM hashing: mandate references, EIP-712 digests, addresses",
    quantum: "Not broken by a known quantum attack (as SHA-256). Kept.",
    implementation: "viem (@noble/hashes inside)",
  },
  {
    name: "CSPRNG", ref: "crypto/algorithm/csprng",
    algorithm: { primitive: "drbg", cryptoFunctions: ["generate"], nistQuantumSecurityLevel: 0 },
    uses: has(/\b(?:randomBytes|getRandomValues|randomUUID|randomInt|secureRandom(?:Bytes|Hex|B64u))\b/),
    usedFor: "nonces, IVs, challenges, ids, secrets; WebAuthn challenges, session tokens, API keys, AES-GCM IVs and signed-request nonces through src/crypto/random.ts (self-tested on first use; test/randomness.test.ts holds the call sites to it and keeps Math.random out of them)",
    quantum: "The platform's generator (OpenSSL in Node, BoringSSL in workerd); a quantum computer does not predict it, so a quantum RNG would add nothing. (Level 0 here means no level claimed.)",
    implementation: "WebCrypto crypto.getRandomValues (src/crypto/random.ts) and node:crypto",
  },
  {
    name: "Rescue-Prime (Rp64_256, Rescue-XLIX)", ref: "crypto/algorithm/rescue-rp64-256",
    algorithm: { primitive: "hash", parameterSetIdentifier: "Goldilocks field (p = 2^64 - 2^32 + 1), state 12, rate 8, capacity 4, 7 rounds, 4-element (256-bit) digest", cryptoFunctions: ["digest"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    uses: (_t, path) => /^src\/proof\/stark(Node|Policy)?\.ts$/.test(path),
    usedFor: "the per-payment STARK (docs/security/stark-proofs.md): the terms and policy commitments, the payee allowlist's Merkle tree, evaluated inside the proof's trace (stark/src/rescue.rs); called from TypeScript through the pinned WebAssembly build",
    quantum: "Not broken by a known quantum attack: a sponge over a 256-bit capacity, so Grover leaves about 128 bits for a preimage and quantum collision search no better than the classical 128. Algebraic, not NIST-standardised (level 0 here: no NIST category applies), with less cryptanalysis than SHA-2 or SHA-3; winter-crypto's parameters (7 rounds, 40% margin per its authors).",
    implementation: "winter-crypto 0.13.1 (Rust, pinned in stark/Cargo.lock), in stark/wasm/purser_stark_verify.wasm",
  },
  {
    name: "STARK (Winterfell 0.13.1: FRI, DEEP-ALI)", ref: "crypto/algorithm/stark-winterfell",
    algorithm: { primitive: "other", parameterSetIdentifier: "AIR purser.payment-policy/v1, 512 x 40 trace; 64 queries, blowup 16, 20 grinding bits, cubic extension of Goldilocks, FRI folding 8; SHA3-256 Merkle commitments and Fiat-Shamir", cryptoFunctions: ["verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    uses: (_t, path) => /^src\/proof\/stark(Node|Policy)?\.ts$/.test(path),
    usedFor: "a per-payment public attestation that the payment met its tenant's committed policy (limit or the CFO's tier bit, payee allowlist, currency), verified offline in Node and in a Worker (npm run stark:verify, the proof bundle's stark part); never on the money path",
    quantum: "Hash-based: soundness rests on SHA3-256 (collision resistance) and the Fiat-Shamir transform in the random-oracle model, no lattice or elliptic-curve assumption; Winterfell reports 128 bits conjectured and 128 proven (list decoding) for the pinned options. Against a quantum adversary the hash's collision resistance (BHT) and Grover-sped grinding lower the margin; no NIST category applies (level 0 here). Not formally zero-knowledge: Winterfell 0.13.1 has no ZK mode; the trace is masked with random rows.",
    implementation: "winter-prover / winter-verifier 0.13.1 (Rust, pinned in stark/Cargo.lock); the verifier compiled to stark/wasm/purser_stark_verify.wasm (SHA-256 pinned in src/proof/stark.ts)",
  },
  {
    name: "Shamir's Secret Sharing over GF(2^8)", ref: "crypto/algorithm/shamir-gf256",
    algorithm: { primitive: "other", parameterSetIdentifier: "k-of-n, n <= 255 (2 of 3 by default)", cryptoFunctions: ["other"], nistQuantumSecurityLevel: 0 },
    uses: (t, path) => path === "src/crypto/shamir.ts" || /crypto\/shamir\.js"/.test(t),
    usedFor: "offline backup and recovery of the long-term secrets (npm run key-split): the runner's checkpoint key file, from whose Ed25519 seed the ML-DSA-65 key is derived, and the Purser Cloud Worker master secrets, split into shares held by different custodians; never at run time, never on the money path",
    quantum: "Information-theoretically secure: k-1 shares are consistent with every possible secret, whatever the attacker's computer, quantum included. (Level 0 here means no NIST category applies.) Each share also carries a SHA-256 commitment to the secret (salted with the share set's id), which a preimage search alone would open: Grover's search leaves about 128 bits for a 256-bit seed.",
    implementation: "src/crypto/shamir.ts (in this repository: no dependency offers it; byte-wise over the AES field, coefficients from WebCrypto getRandomValues; tested against FIPS 197's field arithmetic and by property tests; not independently audited)",
  },
  {
    name: "FROST(Ed25519, SHA-512)", ref: "crypto/algorithm/frost-ed25519-sha512",
    algorithm: { primitive: "signature", ellipticCurve: "other/Ed25519", parameterSetIdentifier: "t-of-n, n <= 255 (2 of 3 by default); RFC 9591 section 6.1", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    uses: (t, path) => path.startsWith("src/crypto/frost/") || /crypto\/frost\/[a-z]+\.js"/.test(t),
    usedFor: "threshold signing (npm run frost): a t-of-n quorum of custodians makes an ordinary Ed25519 signature under one group key (the checkpoint key can be split keeping its public key), so the classical key never exists whole after key generation; trusted dealer (RFC 9591 Appendix C) or a Pedersen DKG; offline today, never on the money path (docs/security/key-custody.md)",
    quantum: "Broken by Shor's algorithm like Ed25519 (RFC 9591 section 7: post-quantum security is not a goal). It protects custody, not quantum resistance: the ML-DSA-65 half of hybrid records answers that, and there is no standardized threshold ML-DSA (NIST IR 8214C, January 2026, calls for submissions; docs/security/key-custody.md).",
    implementation: "src/crypto/frost/ (in this repository, RFC 9591 Appendix E.1 test vectors matched byte for byte) over @noble/curves 1.9.7's edwards25519 (pinned exactly; MIT); not independently audited",
  },
  {
    // 4 Dec: the FHE prototype (src/fhe/, docs/security/fhe.md). Off by default; never approves or pays.
    name: "BFV (homomorphic encryption, N=16384, log q=410, t=65537)", ref: "crypto/algorithm/bfv-n16384-q410",
    algorithm: { primitive: "pke", parameterSetIdentifier: "N=16384, log2 q=410 (7 x 50 + 60 bits), t=65537 (batching), ternary secret, error s.d. 3.2", cryptoFunctions: ["keygen", "encrypt", "decrypt", "other"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    uses: has(/"node-seal"/),
    usedFor: "the FHE prototype, off by default (PURSER_FHE_PROTOTYPE=1 and the crypto-agility switch's fhe-scheme): an evaluator (a partner's fraud service or notary) checks amount <= limit and running total + amount <= limit on ciphertexts it cannot read; the client (Purser) holds the only secret key and decrypts one bit. Every message is signed (Ed25519 and ML-DSA-65): FHE gives no integrity",
    quantum: "Lattice-based (Ring-LWE): no known quantum attack beyond lattice reduction. log2 q = 410 is within the HomomorphicEncryption.org Security Standard's 128-bit post-quantum bound for N = 16384 (Table 2, BKZ.qsieve, ternary secret: 411); category 1 here is that 128-bit estimate, not a NIST evaluation (BFV is not a NIST standard). IND-CPA only: not CPA-D secure in its basic form (Checri et al., CRYPTO 2024), so decrypted results are never shown to the evaluator.",
    implementation: "node-seal 7.0.0 (MIT; pinned exactly, a dev dependency), which bundles Microsoft SEAL 4.1.2 (MIT) as WebAssembly. SEAL 4.4.0 (critical security update) hardened untrusted deserialization, which this build lacks: nothing reaches SEAL's loader before its signatures and digest verify. Not independently audited",
  },
  {
    name: "TLS 1.3 (Cloudflare edge)", ref: "crypto/protocol/tls-1.3",
    protocol: {
      type: "tls", version: "1.3",
      cipherSuites: [
        { name: "TLS_AES_128_GCM_SHA256 with X25519MLKEM768", algorithms: ["crypto/algorithm/aes-128-gcm", "crypto/algorithm/sha-256"], identifiers: ["0x13,0x01", "group 0x11EC"], tlsGroups: ["X25519MLKEM768"] },
        { name: "TLS_AES_256_GCM_SHA384 with X25519MLKEM768", algorithms: ["crypto/algorithm/aes-256-gcm", "crypto/algorithm/sha-384"], identifiers: ["0x13,0x02", "group 0x11EC"], tlsGroups: ["X25519MLKEM768"] },
      ],
    },
    usedFor: "every connection to kit11.max-31b.workers.dev and purser-try.max-31b.workers.dev (terminated by Cloudflare, not by code here)",
    quantum: "Key exchange hybrid post-quantum (X25519MLKEM768: X25519 + ML-KEM-768, FIPS 203) when the client offers it: recorded on 2026-11-30 for both hosts (scripts/pq-tls-check.ts, nightly). A client that offers only X25519 gets X25519 (classical). Certificates are classical (ECDSA/RSA): forgery needs a quantum computer at connection time, not later. The chain (4 Dec 2026, recorded nightly): leaf ECDSA P-256, CAs ECDSA P-384 (Let's Encrypt YE2, ISRG Root YE, ISRG Root X2) and RSA 4096 (ISRG Root X1): no P-256 CA key, which Chrome distrusts from 15 March 2027; the nightly check fails on one.",
    implementation: "Cloudflare's edge (BoringSSL)",
  },
  {
    name: "TLS 1.3 (runner, outbound to partners)", ref: "crypto/protocol/tls-1.3-runner-outbound",
    protocol: {
      type: "tls", version: "1.3",
      cipherSuites: [
        { name: "Node's default TLS 1.3 suites; key exchange: OpenSSL 3.5's default groups with X25519MLKEM768 required, first, key shares for X25519MLKEM768 and X25519", algorithms: [], identifiers: ["group 0x11EC", "group 0x001D", "group 0x0017", "group 0x001E", "group 0x0018", "group 0x0019", "group 0x0100", "group 0x0101"], tlsGroups: ["X25519MLKEM768", "x25519", "secp256r1", "x448", "secp384r1", "secp521r1", "ffdhe2048", "ffdhe3072"] },
      ],
    },
    uses: has(/\bensurePqTls\(/, /\bDEFAULT_ECDH_CURVE\b/, /\becdhCurve:\s*TLS_GROUP\b/, /\becdhCurve:\s*ICC_PQ_GROUP\b/, /\becdhCurve:\s*PQ_TLS_GROUP\b/),
    usedFor: "every HTTPS connection the runner (Node) opens: the Airwallex sandbox, the Anthropic API, Alta's testnet RPC and facilitator (src/lib/pqTls.ts sets tls.DEFAULT_ECDH_CURVE once per process: OpenSSL 3.5's default list, so TLS servers in the process see no change); since 4 Dec also the notary dial-out link (N2 dials out to N1's hub), both ends TLS 1.3 only with X25519MLKEM768 as the only group (notary/src/dialout.ts TLS_OPTIONS); the ICC exchange, TLS 1.3 with X25519MLKEM768 as the only group, refused otherwise (src/icc/pqTransport.ts); and mutual TLS between Purser's own Node endpoints, X25519MLKEM768 as the only group (src/crypto/pqCa.ts; its ML-DSA-65 certificates are the next asset)",
    quantum: "Key exchange hybrid post-quantum (X25519MLKEM768: X25519 + ML-KEM-768, FIPS 203) offered first; all five partner hosts accepted it alone on 2026-12-04 (npm run pq-tls-partners, docs/evidence/pq-tls-partners-2026-12-04.json). A server without it gets classical X25519 from its key share at once (no HelloRetryRequest), or P-256, X448, P-384, P-521, ffdhe2048/3072; a Node without OpenSSL 3.5 offers classical only, and says so. The Workers' own fetch() is Cloudflare's TLS client: not measured. Certificates are classical, verified as before.",
    implementation: "Node's OpenSSL 3.5 (node:tls, used by fetch/undici)",
  },
  {
    name: "TLS 1.3 with ML-DSA-65 certificates (Purser's own channels)", ref: "crypto/protocol/tls-1.3-pq-mtls-own-channels",
    protocol: {
      type: "tls", version: "1.3",
      cipherSuites: [
        { name: "Node's default TLS 1.3 suites; key exchange X25519MLKEM768 only; signature scheme mldsa65 only (ML-DSA-65 certificates from Purser's private CA, both ends)", algorithms: ["crypto/algorithm/ml-dsa-65"], identifiers: ["group 0x11EC", "signature scheme 0x0905"], tlsGroups: ["X25519MLKEM768"] },
      ],
    },
    uses: has(/\bsigalgs:\s*PQ_TLS_SIGALG\b/, /sigalgs:\s*"mldsa65"/),
    usedFor: "the channels where Purser runs both ends (4 Dec 2026): the notary dial-out (N2 to N1's hub) when the hub's certificate is from Purser's private CA (notary/src/dialoutClient.ts asks for an ML-DSA-65 CertificateVerify then), and mutual TLS between Purser's own Node endpoints (src/crypto/pqCa.ts, npm run pq-ca). On top of either, each end signs the TLS exporter with Ed25519 AND ML-DSA-65 under a pinned key (src/crypto/pqChannelAuth.ts; the dial-out speaks the same bytes)",
    quantum: "Post-quantum end to end: key exchange hybrid (X25519MLKEM768, FIPS 203) and authentication ML-DSA-65 (FIPS 204) in the handshake, plus the hybrid Ed25519 + ML-DSA-65 exporter proof above it. Measured on Node 22.23.5 with OpenSSL 3.5.9 (test/pq-channel-auth.test.ts: a real loopback handshake, shared signature scheme id-ml-dsa-65). Not for public hosts or Purser Cloud: no browser trusts a post-quantum WebPKI chain, and a Worker can neither present nor check such a certificate",
    implementation: "Node's OpenSSL 3.5 (node:tls); certificates made by src/crypto/pqCa.ts (DER by hand, ML-DSA-65 by @noble/post-quantum 0.7.1, RFC 9881 identifiers)",
  },
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|js)$/.test(f) && !/\.gen\.ts$/.test(f) && !/\.d\.ts$/.test(f) ? [p] : [];
  }).sort();
}

/** Where each asset is used: the files whose text its patterns match. */
export function occurrences(): Map<string, string[]> {
  const out = new Map<string, string[]>(ASSETS.map((a) => [a.ref, []]));
  for (const dir of SCAN_ROOTS) {
    for (const f of files(join(root, dir))) {
      const rel = f.slice(root.length + 1).split("\\").join("/");
      const text = readFileSync(f, "utf8");
      for (const a of ASSETS) if (a.uses?.(text, rel)) out.get(a.ref)!.push(rel);
    }
  }
  return out;
}

export function buildCbom(): Record<string, unknown> {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name: string; version: string; dependencies: Record<string, string> };
  const where = occurrences();
  const components = ASSETS.map((a) => ({
    type: "cryptographic-asset",
    "bom-ref": a.ref,
    name: a.name,
    cryptoProperties: {
      assetType: a.protocol ? "protocol" : "algorithm",
      ...(a.algorithm ? { algorithmProperties: { ...a.algorithm, executionEnvironment: "software-plain-ram", implementationPlatform: "generic", certificationLevel: ["none"] } } : {}),
      ...(a.protocol ? { protocolProperties: a.protocol } : {}),
      ...(a.oid ? { oid: a.oid } : {}),
    },
    ...(where.get(a.ref)!.length ? { evidence: { occurrences: where.get(a.ref)!.map((location) => ({ location })) } } : {}),
    properties: [
      { name: "purser:quantum-status", value: a.quantum },
      { name: "purser:used-for", value: a.usedFor },
      { name: "purser:implementation", value: a.implementation },
      ...(a.experimental
        ? [
          { name: "purser:status", value: `experimental: ${a.experimental.why}` },
          { name: "purser:kill-switch", value: `${a.experimental.killSwitch.kind}:${a.experimental.killSwitch.id} (${CRYPTO_ALLOW_LIST[a.experimental.killSwitch.kind].includes(a.experimental.killSwitch.id) ? "listed: on" : "not listed: off"}; src/config/cryptoAgility.ts)` },
        ]
        : []),
      ...(a.optIn
        ? [
          { name: "purser:status", value: `opt-in: ${a.optIn.why}` },
          { name: "purser:kill-switch", value: `${a.optIn.killSwitch.kind}:${a.optIn.killSwitch.id} (${CRYPTO_ALLOW_LIST[a.optIn.killSwitch.kind].includes(a.optIn.killSwitch.id) ? "listed: on" : "not listed: off"}; src/config/cryptoAgility.ts)` },
        ]
        : []),
      ...(a.preStandard
        ? [
          { name: "purser:status", value: `pre-standard: ${a.preStandard.why}` },
          ...a.preStandard.killSwitch.map((k) => ({ name: "purser:kill-switch", value: `${k.kind}:${k.id} (${CRYPTO_ALLOW_LIST[k.kind].includes(k.id) ? "listed: on" : "not listed: off"}; src/config/cryptoAgility.ts)` })),
        ]
        : []),
    ],
  }));
  const body = {
    bomFormat: "CycloneDX",
    specVersion: "1.7",
    version: 1,
    metadata: {
      component: { type: "application", "bom-ref": "purser", name: pkg.name, version: pkg.version },
      tools: { components: [{ type: "application", name: "scripts/cbom.ts (npm run cbom)" }] },
      properties: [
        { name: "purser:scope", value: `${SCAN_ROOTS.join(", ")} (generated *.gen.ts copies aside), the TLS that Cloudflare terminates in front of the two public Workers, and the runner's outbound TLS client` },
        { name: "purser:post-quantum", value: "docs/security/post-quantum.md" },
        { name: "purser:pq-library", value: `@noble/post-quantum ${pkg.dependencies["@noble/post-quantum"] ?? "(not a dependency)"}` },
      ],
    },
    components,
    dependencies: [{ ref: "purser", dependsOn: ASSETS.map((a) => a.ref) }],
  };
  // A serial number from the content: the same code gives the same file, byte for byte.
  const h = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const { bomFormat, specVersion, ...rest } = body;
  return { bomFormat, specVersion, serialNumber: `urn:uuid:${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`, ...rest };
}

function main(argv: string[]): void {
  const text = `${JSON.stringify(buildCbom(), null, 2)}\n`;
  const path = join(root, CBOM_PATH);
  if (argv.includes("--check")) {
    let committed = "";
    try { committed = readFileSync(path, "utf8"); } catch { /* missing */ }
    if (committed !== text) { console.error(`cbom: ${CBOM_PATH} is not what npm run cbom generates now; run it and commit the file`); process.exit(1); }
    console.log(`cbom: ${CBOM_PATH} is up to date`);
    return;
  }
  writeFileSync(path, text);
  const n = ASSETS.length;
  console.log(`cbom: wrote ${CBOM_PATH}: ${n} cryptographic assets`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
