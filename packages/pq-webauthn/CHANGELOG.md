# Changelog

All notable changes to `purser-pq-webauthn`. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/) (before 1.0.0, a minor version may break the API).

## [Unreleased]

## [0.1.0] - first npm release

The first published version, under the name `purser-pq-webauthn` (developed inside the Purser repository as
`@purser/pq-webauthn`, never published under that name).

### Added

- `verifyRegistration` (attestation `"none"`) and `verifyAssertion` for ES256 and ML-DSA-44, -65 and -87 passkeys:
  clientDataJSON type, challenge and origin, rpIdHash, UP, UV, the BE/BS rule, the signature counter and the
  signature over `authenticatorData || SHA-256(clientDataJSON)`.
- `parseCosePublicKey`: COSE keys exactly as RFC 9964 (AKP, ML-DSA) and RFC 9053 (EC2, ES256) define them.
- `verifyHybridAssertion` and `assertNoDowngrade`: a hybrid ES256 + ML-DSA policy over one challenge that refuses a
  downgrade.
- `spkiFingerprint`: SHA-256 of the RFC 9881 (ML-DSA) or RFC 5480 (P-256) SubjectPublicKeyInfo.
- `setMlDsaLoader`: swap the ML-DSA verifier; `@noble/post-quantum` 0.7.1 (pinned) by default, loaded only when an
  ML-DSA key is checked.
- Every refusal returns `{ ok: false, code, reason }` with a stable code.
- Tests against C2SP Wycheproof ML-DSA verify vectors and NIST ACVP ML-DSA sigVer vectors through the package's own
  COSE path.

[Unreleased]: https://github.com/agamemnon-coder/x402-business-agents/commits/main/packages/pq-webauthn
[0.1.0]: https://github.com/agamemnon-coder/x402-business-agents/tree/main/packages/pq-webauthn
