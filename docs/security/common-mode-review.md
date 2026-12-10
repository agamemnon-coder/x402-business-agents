# Shared seeds and common-mode failures (P03-013)

**The case.** The runner's checkpoint key derives its ML-DSA-65 half from the same seed as its Ed25519 half. One seed
leak breaks both legs: the hybrid then adds nothing against a thief, only against a future quantum attacker.

| Common mode | Effect | Mitigation now | Next |
|---|---|---|---|
| One seed, two legs (runner checkpoint) | A seed leak forges both signatures | Seed in a Worker secret / TPM-sealed on the node; external witness keeps its own copy of anchors | Purser Cloud: the ML-DSA half signed in Google Cloud KMS, an independent key ([google-kms-signer](runbooks/google-kms-signer.md)); runner: an independent ML-DSA key (P03-012) |
| One library family (@noble) for Ed25519 and ML-DSA | A library bug could hit both | Different algorithms, separate code paths; vectors from NIST ACVP and RFC 8032 checked in tests | A second ML-DSA implementation cross-check |
| One process signs both | A compromised Worker signs anything | The witness and anchors outside; approvals need the CFO's device | KMS leg outside the Worker |
| Approval: passkey + PQ leg on one device | A stolen unlocked device has both | The PQ leg must be device-bound (synced legs refused); cooling-off for new keys; four eyes above EUR 10,000 | The leg on a separate authenticator (Solo 2) |

Verdict: the anchor seal legs are independent; the checkpoint seed is the known common mode, closing with the KMS leg.
