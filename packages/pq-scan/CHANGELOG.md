# Changelog

All notable changes to `purser-pq-scan`. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/) (before 1.0.0, a minor version may break the API, the
report's schema or the score rule; each carries its own version string).

## [Unreleased]

- RSASSA-PSS with SHA-256 (`crypto/algorithm/rsassa-pss-sha256`): WebCrypto's `"RSA-PSS"` and a JWT's `"PS256"`, classical.
- `.pq-scan.json` `composites`: a hybrid a file builds from its parts (e.g. X-Wing from ML-KEM-768 and X25519) counts
  there as the hybrid, not as its classical half; the parts used anywhere else are reported as before.
- A TLS signature-algorithms asset (`crypto/protocol/tls-signature-algorithms`): code that pins the TLS signature
  schemes (`sigalgs:` in Node), post-quantum only when the list holds ML-DSA or SLH-DSA.
- Policy v2: NIST IR 8547's final report (27 Oct 2026) deprecates every quantum-vulnerable algorithm from 2031, not
  only those under 128 bits; findings and scores change for 128-bit ECDSA, EdDSA and ECDH from 2031.

## [0.1.0] - first npm release

The first published version, under the name `purser-pq-scan` (developed inside the Purser repository as
`@purser/pq-scan`, never published under that name). The command is `purser-pq-scan`.

### Added

- `purser-pq-scan [path]`: scans a repository's source for the cryptography it calls and writes a CycloneDX 1.6 CBOM
  (`cbom.cdx.json`), a post-quantum readiness report (`pq-readiness.json`) and SARIF 2.1.0 (`pq-scan.sarif`).
  Options `--out`, `--roots`, `--as-of`, `--fail-under`, `--json`.
- Statuses `post-quantum`, `hybrid`, `classical` and `not-affected`; NIST IR 8547 (initial public draft) deprecation
  and disallowance dates; findings by severity; the score rule `purser-pq-scan.score/v1`.
- `.pq-scan.json`: roots, excludes, the repository's own patterns, legacy exceptions, owners, targets and declared
  hybrid pairings, validated strictly.
- The library API (`analyse`, `scanRepository`, `buildCbom`, `toSarif`, `formatReport`, ...).
- JavaScript/TypeScript supported; Python, Go and Java/Kotlin partial (common standard-library and well-known library
  calls only).
- No runtime dependencies.

[Unreleased]: https://github.com/agamemnon-coder/x402-business-agents/commits/main/packages/pq-scan
[0.1.0]: https://github.com/agamemnon-coder/x402-business-agents/tree/main/packages/pq-scan
