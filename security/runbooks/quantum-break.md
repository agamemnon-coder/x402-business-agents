# Runbook: an algorithm family breaks (the kill-switch)

**When a family Purser signs with is broken, or credibly about to be**: elliptic curves to Shor's algorithm, a lattice
attack on ML-DSA, a flaw in SLH-DSA or SHA-2. Purser's long-lived signatures are hybrid, so one family falling does not
forge them; this runbook removes what rests on the broken family, in one reviewed change.

## How you notice

A NIST or CFRG announcement, a published attack, Purser Sentinel's findings moving from low to high or critical
(`classical-asset`, under NIST IR 8547's dates in [src/crypto/steward/policy.ts](../../src/crypto/steward/policy.ts)), or
the `kill-switch` sensor reporting a suite on one family.

## The switch

[src/config/cryptoAgility.ts](../../src/config/cryptoAgility.ts) `ANCHOR_SEAL_ALLOWED_SUITES` is the one list of
signature suites an anchor seal may be made or verified under. Each suite needs **all** its legs to verify, so a suite
falls only when every family in it falls:

| Broken | Remove | Still stands |
|---|---|---|
| elliptic curves (Ed25519) | nothing at once: both suites keep a post-quantum leg | `ed25519+ml-dsa-65+slh-dsa-sha2-192s` on ML-DSA-65 and SLH-DSA; `ed25519+slh-dsa-sha2-192s` on SLH-DSA |
| module lattices (ML-DSA) | nothing at once | both, on Ed25519 (until Shor) and SLH-DSA |
| hash-based (SLH-DSA-SHA2) or SHA-2 | `ed25519+slh-dsa-sha2-192s` | the three-leg suite, on Ed25519 and ML-DSA-65 |
| elliptic curves and lattices | the three-leg suite stays (its SLH-DSA leg holds); prefer `ed25519+slh-dsa-sha2-192s` | SLH-DSA alone |

## Steps

1. **Decide which family is broken** and write it down (the source, the date).
2. **Edit the list** in a pull request: remove every suite that would be left resting on the broken family alone. A
   seal under a removed suite is then refused when verified (`suite_disabled`, fail closed) and is never made.
3. **Run the refusal test**: `npx vitest run test/anchor-root-seal.test.ts test/crypto-steward.test.ts`, and
   `npm run purser-security` (the `kill-switch` sensor must show no `no-suite`).
4. **Merge it** (a person); deploy.
5. **Re-seal** what must last under a suite that still stands (a new anchor, a new transparency entry), and move the
   rest of the CBOM's uses of the family to their post-quantum targets ([post-quantum.md](../../docs/security/post-quantum.md#transition-plan)).
6. **TLS and passkeys**: TLS already offers X25519MLKEM768 on Purser's hosts; for partner hosts without ML-KEM, ask the
   partner (the steward's `ask-partner-for-ml-kem`). Passkeys are the platforms': Purser verifies ML-DSA passkeys
   (RFC 9964) the day a platform makes them; until then an approval expires in minutes and is pinned by hybrid
   checkpoints.

## Over when

No allowed suite rests on the broken family alone, everything meant to last is sealed again, and the Crypto Steward's
findings for the family are resolved or accepted by the owner.
