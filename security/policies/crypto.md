# Policy: cryptography

**The rules are code, not prose.** The pinned, versioned table every cryptographic finding is measured against is
[src/crypto/steward/policy.ts](../../src/crypto/steward/policy.ts) (`POLICY_VERSION`); a change to a rule is a change to
that file, reviewed and merged by a person, with a new version. This page says what the rules are for and where each
is enforced. The detail is [docs/security/post-quantum.md](../../docs/security/post-quantum.md) and
[docs/security/key-management.md](../../docs/security/key-management.md).

| Rule | Where it is held |
|---|---|
| Quantum-vulnerable public-key algorithms are measured against NIST IR 8547's dates: deprecated after 2030 under 128 bits, disallowed after 2035 | `NIST_IR_8547` in policy.ts; the Crypto Steward's findings ([test/crypto-steward.test.ts](../../test/crypto-steward.test.ts)) |
| Targets: ML-KEM-768 hybrid with X25519 for key exchange; ML-DSA-65 hybrid (both must verify) for signatures; SLH-DSA for keys meant to last years | `PQ_TARGETS`, `ALGORITHM_RULES` |
| Minimums for what Purser chooses: 112-bit public key, 128-bit symmetric key, 256-bit hash | `MINIMUMS`; the quantum-margin guard ([test/quantum-margin.test.ts](../../test/quantum-margin.test.ts)) refuses AES-128, MD5, SHA-1, short tags and randoms in shipped code |
| Every secret, key, nonce and challenge from the OS CSPRNG | [src/crypto/random.ts](../../src/crypto/random.ts); [test/randomness.test.ts](../../test/randomness.test.ts) |
| Crypto-periods: checkpoint and transparency keys 1 year, agent identity keys 90 days | `KEY_RULES`; a key past its period is a finding and a proposal to rotate it, which the owner does with the key's own command |
| Purser's own TLS offers X25519MLKEM768; partner hosts are measured | `TLS_RULES`; the nightly PQ TLS check |
| The crypto libraries are pinned and their advisories read | `LIBRARY_RULES` |
| An algorithm family can be removed from the anchor seal in one change | [src/config/cryptoAgility.ts](../../src/config/cryptoAgility.ts); [runbooks/quantum-break.md](../runbooks/quantum-break.md) |
| Every cryptographic asset is in the CBOM | [docs/security/cbom.cdx.json](../../docs/security/cbom.cdx.json); `npm run cbom -- --check` |

Who checks: the Crypto Steward (`npm run crypto-steward`) and Purser Sentinel (`npm run purser-security`), nightly.
Who decides: the owner, through a reviewed pull request or the key's own command. No agent holds, sees or generates a
key.
