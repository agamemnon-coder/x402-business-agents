# Constant-time review (P02-018)

Reviewed 10 December 2026. Question: can an attacker learn a secret from how long Purser takes?

| Where a secret is compared or used | How | Verdict |
|---|---|---|
| Tokens, HMACs, admin-key hashes, step-up tokens, webhook signatures | `timingSafeEqual` / `sameSecret` (29 call sites in `src`, `cloud/src`, `worker/src`) | constant time |
| Task tokens (`src/policy/taskTokens.ts`) | looked up by SHA-256 of the token in SQL, never compared as text | no secret-dependent compare |
| Public values (terms hashes, challenges) | plain `===` (`src/redesign/verifyTerms.ts`) | public data, no secret |
| Local run locks (`src/ops/runnerLock.ts`, `stopWorld.ts`) | plain `===` on a random lock token, not reachable from the network | not attacker-facing |
| Ed25519, P-256, ML-DSA (`@noble/curves` 1.9.7, `@noble/post-quantum` 0.7.1) | audited libraries written for constant-time arithmetic over secret scalars; JS cannot promise it fully (JIT, GC) | accepted; measured for ML-DSA-65 signing ([pq-timing record](../evidence/pq-timing-2026-12-04.json)) |
| WebCrypto (AES-GCM, HKDF, ECDSA verify) | the platform's native implementation | constant time per platform |
| Passkey private keys | never in Purser: in the authenticator | out of scope |

Residual: JavaScript timing guarantees are best effort; signing keys that matter most (checkpoint ML-DSA half) can move
to Google Cloud KMS ([google-kms-signer](runbooks/google-kms-signer.md)).
