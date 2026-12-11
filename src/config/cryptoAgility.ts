// The crypto-agility switch (docs/security/post-quantum.md, "Crypto agility"): ONE allow-list of every cryptographic
// scheme Purser verifies or makes, by kind. Each verifier asks it (cryptoRefusal) before it accepts a record, and refuses,
// fail closed, with a reason that names the switch (`<kind>:<id>`), when the scheme is not on it. To disable a scheme
// (a broken algorithm, a weak parameter set, an old format), remove it here, in one reviewed change; every verifier
// refuses it from the next deploy. Since 4 Dec 2026 (CIRG statement 1, https://cirg.org/statements/1/: "designing agile
// systems so that individual schemes can be replaced quickly"), the switch covers:
//
//   passkey-alg        COSE algorithms of approval passkeys: -50/-49/-48 ML-DSA-87/65/44 (RFC 9964), -7 ES256, -257 RS256
//                      (src/passkey/webauthn.ts at enrolment and approval, src/passkey/storedSignature.ts at the
//                      execution guard's re-check)
//   record-suite       signatures on Purser's own records: audit checkpoints, money rows' intents and the engine's
//                      countersignature of a proof bundle (src/audit/checkpoint.ts, src/proof/bundleSignature.ts). A NEW
//                      chain is signed with PURSER_RECORD_SUITE when set, else the first hybrid suite listed
//                      (recordSuiteForNewChains); a chain that has records keeps its own suite
//   anchor-seal-suite  the anchor seal over anchor heads and Merkle roots (src/anchor/rootSeal.ts); the first a sealer's
//                      keys can sign is what a new seal uses
//   sealed-format      Purser Cloud's sealed values at rest: v1 and v2 under Purser's key (cloud/src/sealed.ts, where a
//                      value is parsed), v3 under a company's own key (cloud/src/envelope.ts, BYOK/HYOK, made and opened),
//                      v4 under a company's data key wrapped by Purser's key (cloud/src/tenantDek.ts, made and opened)
//   challenge-version  what an approval passkey signs: v1 SHA-256("purser/approve/v1" || terms_sha256), v0 the raw hash
//                      (approvals made before 1 Dec 2026; src/passkey/storedSignature.ts)
//   tls-group          the key exchange the PQ TLS check counts as post-quantum (scripts/pq-tls-check.ts)
//   pq-encryption-suite  what a sealed export, archive or ledger backup is sealed or opened under (src/crypto/pqenc/
//                      suites.ts resolveSuite, before any key is touched)
//   psi-suite          shared fraud intelligence (src/fraudintel/suite.ts, asked by the client, the evaluator and the
//                      store at every use): RFC 9497 VOPRF over ristretto255 with SHA-512, CLASSICAL (discrete log),
//                      carried in X-Wing HPKE (post-quantum in transit; that leg also asks pq-encryption-suite).
//                      docs/security/fraud-intel.md
//   agent-suite        the suite of a key that signs an agent's capability statement or a mandate of an AP2 chain
//                      (src/ap2/sign.ts, before either leg is checked; docs/security/agent-attestation.md)
//   threshold-signature  threshold ML-DSA, a research prototype (src/crypto/threshold/mlDsa.ts, docs/security/
//                      threshold-mldsa.md): known, and on NO committed list, so every entry point refuses it unless a
//                      caller acknowledges the prototype explicitly; nothing on the money path calls it
//   pq-channel-suite   the post-quantum approval channel to Purser's app (src/approve/pqchannel/ratchet.ts): X-Wing HPKE
//                      to open it, an X-Wing ratchet after; off, no message is sealed or opened (fail closed)
//   fhe-scheme         the FHE prototype's scheme and parameter set (src/fhe/gate.ts, asked first by every client and
//                      evaluator entry; docs/security/fhe.md). Listed, so the switch can take it out, but OFF by default
//                      all the same: it also needs FHE_PROTOTYPE_ENV=1, and it never approves or pays
//   mpc-tls-proof      the MPC-TLS prototype's receipts (src/proof/mpcTls.ts, docs/security/mpc-tls.md): a TLSNotary
//                      v0.1.0-beta.1 presentation of a bank's answer (TLS 1.2, ECDHE P-256, AES-128-GCM; the notary's
//                      ECDSA P-256 signature), all CLASSICAL. Listed, so the switch can take it out, but OFF by default
//                      all the same: it also needs PURSER_MPC_TLS_PROTOTYPE=1, and it never approves or pays
//   notary-link        the end-to-end link to the approval notaries: X-Wing HPKE and Ed25519 + ML-DSA-65 signatures on
//                      every request and answer (src/notary/link.ts). Off: nothing is sent to a linked notary (never in
//                      plaintext instead), so a payment that needs a notary stops; the link also asks pq-encryption-suite
//                      for X-Wing
//   artifact-signature a post-quantum signature beside SLH-DSA on what Purser ships (src/crypto/artifactSignature.ts):
//                      hss-lms-sha256 (RFC 8554 HSS, SP 800-208, stateful; appliance images and Purser Key firmware,
//                      src/crypto/lms/signer.ts), fn-dsa-512 (FIPS 206, known and disabled: not published, see
//                      below) and falcon-512-round3 (Falcon round 3, PRE-STANDARD, off by default; src/crypto/falcon.ts).
//                      The SLH-DSA release and image signatures themselves are checked by self-contained scripts
//                      run with plain Node (scripts/pq-release-sign.ts, scripts/appliance-pq-sign.ts) and by OpenSSL on
//                      the appliance, outside this module's reach: they are not on this switch
//
//   session-mac        Purser Cloud's session (pcs.) and access (pca.) tokens' HMAC-SHA256, named by the token's prefix
//                      (cloud/src/auth.ts callerOf, before a token is checked; ASVS V6.2.4)
//   terms-hash         SHA-256 of a payment's canonical terms, terms_sha256 (src/lib/terms.ts termsHash; ASVS V6.2.4):
//                      off, no terms are hashed, so nothing is proposed, approved or paid
//
//   pq-channel-auth    the hybrid proof on Purser's own channels (src/crypto/pqChannelAuth.ts): each end signs the TLS
//                      exporter (or, where no TLS session reaches the code, the request) with Ed25519 AND ML-DSA-65 under
//                      a pinned key; the notary dial-out speaks the same bytes (notary/src/dialout.ts). Off: every
//                      handshake and request proof is refused, never accepted classically instead (fail closed)
//
//   icc-mle            the ICC exchange's Message-Level Encryption (src/icc/pqTransport.ts): the service's RSA-OAEP JWE
//                      (its format, which only it can change) carried in TLS 1.3 offering X25519MLKEM768 alone (the
//                      hybrid wrapper, the default), or over ordinary TLS (the migration path while the test host is not
//                      measured). Neither in force: no ICC call is made
//
// The list can only narrow what the code knows (KNOWN_SCHEMES, each held equal to the code that implements it by
// test/crypto-agility.test.ts): an id the code does not know is refused here, at load, and by every parser, so no
// entry can enable a scheme that does not exist. Two operational overrides narrow it further and never widen it:
// PURSER_CRYPTO_DISABLE ("kind:id,kind:id", e.g. "passkey-alg:-257,sealed-format:v1") and, in Node,
// PURSER_CRYPTO_POLICY_FILE (a JSON file {"allow": {kind: [ids]}}, intersected with this list): npm run crypto-drill
// uses them to rehearse a cut-over (docs/evidence/crypto-drill-*.json). A malformed override refuses EVERY scheme of
// every kind, with the reason, rather than guess.
//
// Each anchor seal suite needs ALL its legs to verify (AND, never OR), so a suite falls only when every family in it falls:
//   ed25519+ml-dsa-87+slh-dsa-sha2-192s  the same three families, ML-DSA at category 5 (the default since 4 Dec)
//   ed25519+ml-dsa-65+slh-dsa-sha2-192s  elliptic curve + module lattice + hash-based: stands while lattices OR hashes hold
//   ed25519+slh-dsa-sha2-192s            elliptic curve + hash-based: stands while SHA-2 holds (no lattice assumption)
// Shor's algorithm takes the Ed25519 leg from both; then the first stands on ML-DSA-65 and SLH-DSA, the second on
// SLH-DSA alone. Were SHA-2 (or SLH-DSA-SHA2) to fall as well, remove the second line; were it to fall while lattices
// stand, the first still holds through ML-DSA-65.

export type SchemeKind = "passkey-alg" | "record-suite" | "anchor-seal-suite" | "sealed-format" | "challenge-version" | "tls-group" | "pq-encryption-suite" | "psi-suite" | "agent-suite" | "threshold-signature" | "pq-channel-suite" | "fhe-scheme" | "notary-link" | "artifact-signature" | "icc-mle" | "mpc-tls-proof" | "pq-channel-auth" | "session-mac" | "terms-hash";

/** Every scheme the code implements, by kind: the ceiling of the allow-list. A versioned id never changes meaning. */
export const KNOWN_SCHEMES: Readonly<Record<SchemeKind, readonly string[]>> = {
  "passkey-alg": ["-50", "-49", "-48", "-7", "-257"],
  "record-suite": ["ed25519+ml-dsa-87", "ed25519+ml-dsa-65", "ed25519"],
  "anchor-seal-suite": ["purser.anchor-seal/ed25519+ml-dsa-87+slh-dsa-sha2-192s/v1", "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s/v1", "purser.anchor-seal/ed25519+slh-dsa-sha2-192s/v1", "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+fn-dsa-512/v1", "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1", "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+mayo-1-r3/v1", "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+uov-Is-pkc-skc-r3/v1", "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+sqisign-p324-3-r3/v1", "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+faest-128s-r3/v1"],
  "sealed-format": ["v4", "v3", "v2", "v1"],
  "challenge-version": ["v1", "v0"],
  "tls-group": ["X25519MLKEM768"],
  "pq-encryption-suite": ["purser.pqenc/x-wing-aes256gcm/v1", "purser.pqenc/local-aes256gcm/v1", "purser.pqenc/ml-kem-1024-hkdf-sha384-aes256gcm/v1", "purser.pqenc/x-wing+hqc-256-aes256gcm/v1", "purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1", "purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1", "purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1"],
  "psi-suite": ["purser.fraudintel/voprf-ristretto255-sha512+x-wing-hpke/v1"],
  "agent-suite": ["purser.agent-id/ed25519+ml-dsa-65/v1", "purser.agent-id/ed25519+ml-dsa-87/v1", "purser.agent-id/ed25519/v1"],
  "threshold-signature": ["purser.thmldsa/ml-dsa-44/v0", "purser.thmldsa/ml-dsa-65/v0", "purser.thmldsa/ml-dsa-87/v0"],
  "pq-channel-suite": ["purser.pqchannel/x-wing-ratchet/v1"],
  "fhe-scheme": ["purser.fhe/bfv-n16384-q410-t65537/v1"],
  "mpc-tls-proof": ["purser.mpctls/tlsn-0.1.0-beta.1/tls12-p256-aes128gcm+notary-p256/v0"],
  "notary-link": ["purser.notary-link/x-wing+ed25519+ml-dsa-65/v1"],
  "artifact-signature": ["hss-lms-sha256", "fn-dsa-512", "falcon-512-round3", "mayo-1-r3", "uov-Is-pkc-skc-r3", "sqisign-p324-3-r3", "faest-128s-r3"],
  "icc-mle": ["purser.icc-mle/rsa-oaep-jwe+tls-x25519mlkem768/v1", "purser.icc-mle/rsa-oaep-jwe/v1"],
  "pq-channel-auth": ["purser.pq-channel/ed25519+ml-dsa-65/v1"],
  "session-mac": ["pcs/hmac-sha256", "pca/hmac-sha256"],
  "terms-hash": ["sha256"],
};

/**
 * The allow-list, in order of preference within each kind. Removing an id disables that scheme everywhere.
 * record-suite: ML-DSA-65 stays first for new chains on 4 Dec 2026. The rule, set before measuring: ML-DSA-87 goes
 * first when its median CPU per money row (the intent and the checkpoint after it, each signed and verified) is under
 * 25 ms; measured 25.56 ms against ML-DSA-65's 20.06 ms (the median of five rounds' medians, single rounds 24.5-27.1 ms;
 * npm run pq-cost, docs/evidence/pq-cost-2026-12-04.json; docs/security/post-quantum.md, "ML-DSA-87: the highest
 * level"), so not yet. ML-DSA-87 is verified everywhere and signs a new chain
 * where PURSER_RECORD_SUITE=ed25519+ml-dsa-87 says so; to make it every new chain's, put it first here.
 */
export const CRYPTO_ALLOW_LIST: Readonly<Record<SchemeKind, readonly string[]>> = {
  "passkey-alg": ["-50", "-49", "-48", "-7", "-257"],
  "record-suite": ["ed25519+ml-dsa-65", "ed25519+ml-dsa-87", "ed25519"],
  // Not the four-leg suites with fn-dsa-512 (known, unavailable), falcon-512-round3 (PRE-STANDARD, off by default) or
  // an experimental family's leg (mayo-1-r3, uov-Is-pkc-skc-r3, sqisign-p324-3-r3, faest-128s-r3; off by default): see
  // below. ML-DSA-87 first since 4 Dec: a seal is made once per anchor, on no request's budget
  // (docs/security/post-quantum.md, "ML-DSA-87: where it is the default").
  "anchor-seal-suite": ["purser.anchor-seal/ed25519+ml-dsa-87+slh-dsa-sha2-192s/v1", "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s/v1", "purser.anchor-seal/ed25519+slh-dsa-sha2-192s/v1"],
  "sealed-format": ["v4", "v3", "v2", "v1"],
  "challenge-version": ["v1", "v0"],
  "tls-group": ["X25519MLKEM768"],
  // Not purser.pqenc/x-wing+hqc-256-aes256gcm/v1 (known, unavailable), purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1
  // and purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1 (experimental) nor
  // purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1 (PRE-STANDARD): all off by default (see below).
  "pq-encryption-suite": ["purser.pqenc/x-wing-aes256gcm/v1", "purser.pqenc/local-aes256gcm/v1"],
  // Shared fraud intelligence (src/fraudintel/): the PRF is classical (ristretto255), the transport post-quantum
  // (X-Wing). Remove this line to stop every contribution, evaluation and check at once: each refuses, fail closed, and a
  // payment it would have checked goes to the CFO when the company turned the check on (fraud_intel.check).
  "psi-suite": ["purser.fraudintel/voprf-ristretto255-sha512+x-wing-hpke/v1"],
  // The classical suite stays listed for keys made before 4 Dec; a company that requires hybrid agents refuses it anyway
  // (src/ap2/sign.ts). Remove it here to refuse every Ed25519-only statement and mandate everywhere.
  "agent-suite": ["purser.agent-id/ed25519+ml-dsa-65/v1", "purser.agent-id/ed25519+ml-dsa-87/v1", "purser.agent-id/ed25519/v1"],
  // Off by default: threshold ML-DSA (src/crypto/threshold/mlDsa.ts) is a prototype of a scheme NIST has not yet
  // received as a full package (docs/security/threshold-mldsa.md, "Why it is not on the money path"). Listing an id
  // here is the reviewed change that would turn it on; no override can.
  "threshold-signature": [],
  // The approval channel to Purser's app: stands while ML-KEM-768 OR X25519 holds (each KEM step is X-Wing).
  "pq-channel-suite": ["purser.pqchannel/x-wing-ratchet/v1"],
  // The FHE prototype (src/fhe/, docs/security/fhe.md): listed so that removing it here, or PURSER_CRYPTO_DISABLE=
  // fhe-scheme:<id>, refuses it everywhere; still off unless FHE_PROTOTYPE_ENV=1 (below).
  "fhe-scheme": ["purser.fhe/bfv-n16384-q410-t65537/v1"],
  // The MPC-TLS prototype (src/proof/mpcTls.ts, docs/security/mpc-tls.md): listed so that removing it here, or
  // PURSER_CRYPTO_DISABLE=mpc-tls-proof:<id>, refuses every receipt; still off unless MPC_TLS_PROTOTYPE_ENV=1 (below).
  "mpc-tls-proof": ["purser.mpctls/tlsn-0.1.0-beta.1/tls12-p256-aes128gcm+notary-p256/v0"],
  // The notary link (src/notary/link.ts): off, nothing goes to a linked notary, so a payment that needs one stops.
  "notary-link": ["purser.notary-link/x-wing+ed25519+ml-dsa-65/v1"],
  // Not fn-dsa-512 (known, unavailable), falcon-512-round3 (PRE-STANDARD) nor mayo-1-r3, uov-Is-pkc-skc-r3,
  // sqisign-p324-3-r3 or faest-128s-r3 (EXPERIMENTAL): all off by default (see below).
  "artifact-signature": ["hss-lms-sha256"],
  // The ICC exchange (src/icc/pqTransport.ts): the hybrid wrapper first. The classical id stays listed as the migration
  // path (the overrides can only narrow, so it must be here for the owner to fall back to it); remove it once the ICC
  // test host is measured to negotiate X25519MLKEM768.
  "icc-mle": ["purser.icc-mle/rsa-oaep-jwe+tls-x25519mlkem768/v1", "purser.icc-mle/rsa-oaep-jwe/v1"],
  // Our own channels' hybrid proof (src/crypto/pqChannelAuth.ts): off, no channel that requires it connects.
  "pq-channel-auth": ["purser.pq-channel/ed25519+ml-dsa-65/v1"],
  // ASVS V6.2.4 (5 Dec 2026): Purser Cloud's session tokens (pcs.) and access tokens (pca.), HMAC-SHA256 under the
  // session secret, named by their prefix (cloud/src/auth.ts callerOf asks before it checks one). Off: every such
  // token is refused (401) and people sign in again once a new format is listed.
  "session-mac": ["pcs/hmac-sha256", "pca/hmac-sha256"],
  // ASVS V6.2.4: the hash of a payment's terms (src/lib/terms.ts termsHash, terms_sha256). Off: no terms are hashed,
  // so nothing is proposed, approved or paid (fail closed) until a new terms hash is listed and migrated to.
  "terms-hash": ["sha256"],
};

/** The suites a seal may be made or verified under, in order of preference (the first is what a new seal uses when it can). */
export const ANCHOR_SEAL_ALLOWED_SUITES: readonly string[] = CRYPTO_ALLOW_LIST["anchor-seal-suite"];

// Post-quantum encryption (src/crypto/pqenc/; docs/security/pq-encryption.md): the one list of suites a sealed export,
// archive or ledger backup may be sealed or opened under. Self-contained: nothing above reads it. Same rules as the
// seal list: a suite not listed here is refused when an envelope is opened (`suite_disabled`, fail closed) and is never
// sealed, and the list can only narrow what src/crypto/pqenc/suites.ts knows and can run.
//   purser.pqenc/x-wing-aes256gcm/v1            RFC 9180 HPKE with X-Wing (ML-KEM-768 + X25519): stands while lattices OR X25519 hold
//   purser.pqenc/local-aes256gcm/v1             a 256-bit key the owner holds (env or a TPM-sealed file): symmetric only
// Known but NOT listed (off by default, a company that must meet CNSA 2.0 turns it on): purser.pqenc/ml-kem-1024-hkdf-
// sha384-aes256gcm/v1, ML-KEM-1024 alone with HKDF-SHA384 and AES-256-GCM (src/crypto/pqenc/mlkem1024.ts; X-PLAN-022).
// Known but NOT listed (disabled): purser.pqenc/x-wing+hqc-256-aes256gcm/v1, the two-family archive suite (X-Wing AND
// HQC-256, code-based), because no HQC implementation for JavaScript can be trusted yet (src/crypto/pqenc/kems.ts,
// UNAVAILABLE). Were ML-KEM to fall, remove the first line; X25519 alone would not keep a recorded archive secret.
// Known but NOT listed (EXPERIMENTAL, off by default): purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1, X-Wing AND
// FrodoKEM-976-SHAKE (src/crypto/pqenc/frodokem.ts; ISO/IEC 18033-2:2006/Amd 2:2026, not a NIST standard): a second
// lattice family on plain, unstructured LWE, held to the reference KATs (test/frodokem.test.ts). The overrides only
// narrow, so nothing outside this file turns it on: a test or a drill may name it (resolveSuite's allowedSuites), and
// enabling it for real is adding it above, in one reviewed change. docs/security/pq-families-research.md says what it
// adds and what it does not.

// FN-DSA (Falcon, FIPS 206), the optional third post-quantum family (4 Dec 2026; docs/security/post-quantum.md,
// "FN-DSA (Falcon)"): its slots exist, known and NOT listed, as HQC's does: the four-leg anchor seal
// purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+fn-dsa-512/v1 (src/anchor/rootSeal.ts) and the artifact
// signature fn-dsa-512 (a third leg beside SLH-DSA and HSS/LMS on a release, src/crypto/artifactSignature.ts). FIPS 206
// is not published, not even as an initial public draft, so there are no FN-DSA known answers to hold an
// implementation to; @noble/post-quantum 0.7.1 implements Falcon round 3, which its own source says FIPS 206 will change
// "in backwards-incompatible way" (UNAVAILABLE in src/crypto/artifactSignature.ts). Listing either here enables nothing:
// with no implementation, a seal or signature under it is refused as unavailable. These fn-dsa-512 and hqc-256 ids are
// kept for the FINAL standards: an id never changes meaning, so a pre-standard implementation never fills them.
//
// PRE-STANDARD (4 Dec 2026; docs/security/post-quantum.md, "Pre-standard families"): two schemes whose standards are
// not published, implemented as they stand today, each named with its exact version, each known and NOT listed:
//   falcon-512-round3   Falcon-512 as submitted to NIST's round 3 (src/crypto/falcon.ts; @noble/post-quantum 0.7.1,
//                       held to the round 3 KATs): artifact-signature:falcon-512-round3 and the anchor seal suite
//                       purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1 (all four legs AND)
//   hqc-256-v5.1        HQC-5 (category 5) of the HQC specification v5.1 (src/crypto/pqenc/hqc.ts; @webpqc/hqc 0.1.0,
//                       held to the HQC team's v5.1.0 KATs): purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1 (X-Wing AND HQC)
// Each is only ever an ADDITIONAL leg, AND-combined with legs that stand on their own (a seal needs every leg; an
// envelope's key needs both KEMs' secrets), so it can never weaken what it is added to; at worst it makes a record
// unopenable, never forgeable or readable. Enabling one is adding its id above in a reviewed change (the overrides only
// narrow); for the seal, put the four-leg suite FIRST so new seals use it. When FIPS 206 or the HQC FIPS is final, the
// standard gets its own id (fn-dsa-512, hqc-256) beside these, and records under these ids keep their own verifier.
// The experimental families (4 Dec 2026; src/crypto/pqzoo/families.ts, docs/security/pq-families-research.md, "The
// experimental families"): the owner decided to have every remaining family, as extra legs. Each is known here and NOT
// listed (EXPERIMENTAL, off by default, as FrodoKEM's suite is), each is AND-combined with the legs already required,
// and none is on the payment approval path:
//   anchor-seal-suite    the full suite's three legs AND mayo-1-r3 | uov-Is-pkc-skc-r3 (multivariate) | sqisign-p324-3-r3
//                        (isogeny) | faest-128s-r3 (VOLE-in-the-head over AES): one suite each (src/anchor/rootSeal.ts)
//   artifact-signature   the same four as an extra leg beside SLH-DSA on a release or an image (src/crypto/pqzoo/
//                        artifactLeg.ts): a verifier that pins a family's key refuses a release without that leg
//   pq-encryption-suite  purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1: X-Wing AND Classic McEliece
//                        (src/crypto/pqenc/mceliece.ts), through combineFamilies, for archives. The BSI advises against
//                        Classic McEliece in new developments (29 September 2026); the owner keeps it as a hedge leg
// Each id names its specification version; a later version is a new id beside it. liboqs 0.17.0-rc1 in WebAssembly,
// held to each submission package's known answers. Enabling one is adding it above, in one reviewed change.
// HSS/LMS (RFC 8554, SP 800-208): stateful, so it is a second signature beside SLH-DSA on appliance images and Purser Key
// firmware, never alone and never where a signer could lose its state (src/crypto/lms/state.ts).

/**
 * The suites a sealed envelope may be made or opened under, as committed, in order of preference. The kill switch in
 * force (with its overrides) is cryptoAllowList("pq-encryption-suite"), which src/crypto/pqenc/suites.ts asks.
 */
export const PQ_ENCRYPTION_ALLOWED_SUITES: readonly string[] = CRYPTO_ALLOW_LIST["pq-encryption-suite"];

/**
 * The FHE prototype's own opt-in (docs/security/fhe.md): off unless this is exactly "1". The switch above can still
 * refuse it when it is on; this can never turn on a scheme the switch refuses. Prototype only: never on the money path.
 */
export const FHE_PROTOTYPE_ENV = "PURSER_FHE_PROTOTYPE";
/**
 * The MPC-TLS prototype's own opt-in (docs/security/mpc-tls.md): off unless this is exactly "1". The switch above can
 * still refuse it (kind mpc-tls-proof); it never approves or pays.
 */
export const MPC_TLS_PROTOTYPE_ENV = "PURSER_MPC_TLS_PROTOTYPE";

export const SCHEME_KINDS = Object.keys(KNOWN_SCHEMES) as SchemeKind[];
export const CRYPTO_DISABLE_ENV = "PURSER_CRYPTO_DISABLE";
export const CRYPTO_POLICY_FILE_ENV = "PURSER_CRYPTO_POLICY_FILE";
/** The suite a new record chain is signed with, when set (it must be a hybrid suite in force). */
export const RECORD_SUITE_ENV = "PURSER_RECORD_SUITE";
const WHERE = "src/config/cryptoAgility.ts";

const isKind = (k: string): k is SchemeKind => Object.hasOwn(KNOWN_SCHEMES, k);

/** Why an allow-list (by kind) is not a subset of what the code knows, or null. */
export function unknownSchemes(list: Readonly<Record<string, readonly string[]>>): string | null {
  for (const [kind, ids] of Object.entries(list)) {
    if (!isKind(kind)) return `unknown scheme kind ${JSON.stringify(kind.slice(0, 40))}`;
    const bad = ids.find((id) => !KNOWN_SCHEMES[kind].includes(id));
    if (bad !== undefined) return `${kind}:${String(bad).slice(0, 80)} is not a scheme this code knows (${KNOWN_SCHEMES[kind].join(", ")})`;
  }
  return null;
}

// At load: the committed list can name only what the code knows.
{
  const bad = unknownSchemes(CRYPTO_ALLOW_LIST);
  if (bad) throw new Error(`${WHERE}: ${bad}`);
}

/** "kind:id,kind:id" as the disable override writes it; throws on an unknown kind or id. */
export function parseDisable(text: string): { kind: SchemeKind; id: string }[] {
  return text.split(",").map((s) => s.trim()).filter(Boolean).map((entry) => {
    const at = entry.indexOf(":");
    const kind = at > 0 ? entry.slice(0, at) : "";
    const id = entry.slice(at + 1);
    if (!isKind(kind)) throw new Error(`${CRYPTO_DISABLE_ENV}: ${JSON.stringify(entry.slice(0, 80))} is not kind:id with a known kind (${SCHEME_KINDS.join(", ")})`);
    if (!KNOWN_SCHEMES[kind].includes(id)) throw new Error(`${CRYPTO_DISABLE_ENV}: ${kind}:${id.slice(0, 80)} is not a scheme this code knows`);
    return { kind, id };
  });
}

/** A policy file's body, {"allow": {kind: [ids]}}: data, parsed strictly; an unknown kind or id throws. */
export function parsePolicyFile(raw: unknown): Partial<Record<SchemeKind, string[]>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("the crypto policy file is not a JSON object");
  const keys = Object.keys(raw);
  if (keys.length !== 1 || keys[0] !== "allow") throw new Error(`the crypto policy file has one field, "allow" (it has ${keys.join(", ") || "none"})`);
  const allow = (raw as { allow: unknown }).allow;
  if (!allow || typeof allow !== "object" || Array.isArray(allow)) throw new Error("the crypto policy file's allow is not an object");
  const out: Partial<Record<SchemeKind, string[]>> = {};
  for (const [kind, ids] of Object.entries(allow as Record<string, unknown>)) {
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string")) throw new Error(`the crypto policy file's ${kind.slice(0, 40)} is not a list of ids`);
    const bad = unknownSchemes({ [kind]: ids as string[] });
    if (bad) throw new Error(`the crypto policy file: ${bad}`);
    out[kind as SchemeKind] = ids as string[];
  }
  return out;
}

const env = (name: string): string | undefined => {
  try { return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[name] || undefined; } catch { return undefined; }
};

let fileCache: { path: string; allow: Partial<Record<SchemeKind, string[]>> | Error } | null = null;
function policyFile(path: string): Partial<Record<SchemeKind, string[]>> {
  if (fileCache?.path !== path) {
    let allow: Partial<Record<SchemeKind, string[]>> | Error;
    try {
      const p = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
      const fs = p?.getBuiltinModule?.("node:fs") as { readFileSync(path: string, enc: "utf8"): string } | undefined;
      if (!fs) throw new Error("this runtime cannot read a file");
      allow = parsePolicyFile(JSON.parse(fs.readFileSync(path, "utf8")));
    } catch (e) {
      allow = new Error(`${CRYPTO_POLICY_FILE_ENV}=${path}: ${(e as Error).message}`);
    }
    fileCache = { path, allow };
  }
  if (fileCache.allow instanceof Error) throw fileCache.allow;
  return fileCache.allow;
}

/** Tests and the drill: an override in this process (null: back to the environment's). */
let processOverride: { disable?: string; allow?: Partial<Record<SchemeKind, string[]>> } | null = null;
export function setCryptoOverride(o: { disable?: string; allow?: Partial<Record<SchemeKind, string[]>> } | null): void {
  if (o?.allow) { const bad = unknownSchemes(o.allow); if (bad) throw new Error(bad); }
  if (o?.disable) parseDisable(o.disable);
  processOverride = o;
}

/** The allow-list in force for one kind: the committed list, narrowed by the overrides. Throws on a malformed override. */
export function cryptoAllowList(kind: SchemeKind): readonly string[] {
  const disable = processOverride ? processOverride.disable : env(CRYPTO_DISABLE_ENV);
  const file = env(CRYPTO_POLICY_FILE_ENV);
  const allow = processOverride ? processOverride.allow?.[kind] : file ? policyFile(file)[kind] : undefined;
  const off = new Set(disable ? parseDisable(disable).filter((d) => d.kind === kind).map((d) => d.id) : []);
  return CRYPTO_ALLOW_LIST[kind].filter((id) => !off.has(id) && (allow === undefined || allow.includes(id)));
}

/** Why `kind:id` may not be used (fail closed, naming the switch), or null when it may. Never throws. */
export function cryptoRefusal(kind: SchemeKind, id: string): string | null {
  let allowed: readonly string[];
  try { allowed = cryptoAllowList(kind); } catch (e) {
    return `the crypto-agility switch (${WHERE}) is misconfigured, so every ${kind} is refused: ${(e as Error).message}`;
  }
  if (allowed.includes(id)) return null;
  if (!KNOWN_SCHEMES[kind].includes(id)) return `${kind} ${JSON.stringify(id.slice(0, 80))} is not a scheme this code knows (crypto-agility switch, ${WHERE}): refused`;
  return `${kind}:${id} is disabled by the crypto-agility switch (${WHERE}${CRYPTO_ALLOW_LIST[kind].includes(id) ? `, overridden by ${CRYPTO_DISABLE_ENV} or ${CRYPTO_POLICY_FILE_ENV}` : ""}): refused, fail closed`;
}

export const cryptoAllowed = (kind: SchemeKind, id: string): boolean => cryptoRefusal(kind, id) === null;

/**
 * The suite a NEW record chain is signed with: PURSER_RECORD_SUITE when it names a hybrid suite in force, else the first
 * hybrid record suite in force. Null (a broken configuration, fail closed) when none is, or when PURSER_RECORD_SUITE
 * names one that is not.
 */
export function recordSuiteForNewChains(): "ed25519+ml-dsa-87" | "ed25519+ml-dsa-65" | null {
  let list: readonly string[];
  try { list = cryptoAllowList("record-suite"); } catch { return null; }
  const hybrid = list.filter((s) => s !== "ed25519") as ("ed25519+ml-dsa-87" | "ed25519+ml-dsa-65")[];
  const chosen = env(RECORD_SUITE_ENV);
  if (chosen !== undefined) return (hybrid as string[]).includes(chosen) ? (chosen as "ed25519+ml-dsa-87" | "ed25519+ml-dsa-65") : null;
  return hybrid[0] ?? null;
}
