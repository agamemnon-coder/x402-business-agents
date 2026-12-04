# Runbook: a signature family is broken

**Signs:** a credible public break of elliptic-curve signatures (a cryptographically relevant quantum computer), of
module lattices (ML-DSA) or of SLH-DSA / SHA-2; a seal, checkpoint or approval that verifies but nobody made. Drill:
`npm run gameday -- quantum-break` ([src/gameday/quantumBreak.ts](../../../src/gameday/quantumBreak.ts)). Background:
[post-quantum.md](../post-quantum.md).

| Step | Who | Target | What |
|---|---|---|---|
| 1. Decide which families fell | owner | 1 day | From the published break: elliptic curve, module lattice, hash-based. |
| 2. Cut over | owner | 1 hour after 1 | Remove from `ANCHOR_SEAL_ALLOWED_SUITES` ([src/config/cryptoAgility.ts](../../../src/config/cryptoAgility.ts)) every suite whose legs all rest on fallen families, in one change; a seal under a removed suite is then refused as `suite_disabled` (fail closed). |
| 3. Re-seal | owner | 1 week | Seal the existing anchor heads again under a surviving suite. |
| 4. Passkeys | CFO | as the platforms allow | ES256 passkeys are elliptic-curve: move approvers to ML-DSA passkeys where their authenticators offer them ([src/passkey/mlDsa.ts](../../../src/passkey/mlDsa.ts)); until then the runner's own checks and the hybrid checkpoints carry the integrity of the record. |

What the drill checks: with Ed25519 broken, a seal whose Ed25519 leg is forged over another root is refused under
both suites (the ML-DSA-65 or SLH-DSA leg does not verify), and a hybrid checkpoint chain refuses an Ed25519-only
checkpoint after it (`downgrade`). With the hash-based family broken as well (hypothetical, to exercise the switch),
the suite that rests on Ed25519 and SLH-DSA alone falls: its forgery verifies, the drill sees that, the cutover removes
it, the same forgery is then refused as `suite_disabled`, and a genuine seal under the full suite still verifies.

The drill runs through an interface (`CryptoBreakDrill` in [src/gameday/drill.ts](../../../src/gameday/drill.ts)): the
default works on the anchor seal; the crypto-drill of branch `pq-hardening-2` is not on this base and would be passed
in when it lands. Not covered: approvals already signed with ES256 passkeys (their integrity then rests on the audit
chain and the hybrid checkpoints, not on the passkey signature).
