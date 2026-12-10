# Cryptographic errors: no oracle, no downgrade (P02-020)

Reviewed 10 December 2026 against the code paths named.

| Rule | How it holds | Where |
|---|---|---|
| A failed verification says only "refused" and which check, never why inside the primitive | WebAuthn, ML-DSA, HMAC and seal failures return a fixed reason per check; no library error text is passed to the caller | `src/passkey/webauthn.ts`, `cloud/src/sealed.ts` (SealError), `src/airwallex/` webhooks |
| Constant-time comparison of secrets and MACs | `timingSafeEqual` / `sameSecret` for tokens, HMACs, admin key hashes | `cloud/src/adminKeys.ts`, `worker/src/core.ts` |
| AES-GCM tag failure is indistinguishable from a wrong key | one SealError "does not open" for both | `cloud/src/sealed.ts` |
| No downgrade: an algorithm is chosen by policy, not by the message | ES256 alone refused when the PQ leg is required; non-canonical DER refused; challenge version fixed | `src/passkey/pqLegGuard.ts`, `src/crypto/derSignature.ts`, TLA+ `formal/ApprovalMut_no_downgrade_check.cfg` |
| Bounded work before verification | wrong-length keys and signatures refused before any math; proof bundles capped at 256 KiB | `test/pq-robustness.test.ts`, `src/proof/bundle.ts` |
| Errors never carry key material | tests assert no key, token or JWT in errors or logs | `test/kms-mldsa-signer.test.ts`, `test/bundle-secrets.test.ts` |
