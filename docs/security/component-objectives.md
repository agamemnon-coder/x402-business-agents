# Security objectives and adversary per component (P01-004)

| Component | Objective | Adversary assumed | Main control |
|---|---|---|---|
| AI agents (Reader, Checker, Payer) | Propose only what the invoice supports | Prompt injection, a lying model | Proposal only; zod; quarantined reader; policy decides |
| Engine and policy | Pay only terms the CFO signed, once | DB writer, buggy agent | Execution guard, signed policy, SUBMITTING + request id |
| Approval (passkey + PQ leg) | Only the CFO approves above the limit | Stolen session, malicious page | WebAuthn over SHA-256 of exact terms; PQ leg; cooling-off |
| Purser Cloud (Workers, D1, DOs) | One company never sees another's data | Another tenant, a stolen key | Tenant id on every query; one DO per company |
| Rails (Airwallex, Alta) | Status and amounts from the bank only | Forged webhook | HMAC, then read the bank's object |
| Notaries and witness | No single party rewrites history | One notary, the Cloudflare account | Quorum, external anchors, KMS-pinned key |
| Purser OS node | The runner and its keys stay on the device | Network attacker, thief | TPM-sealed keys, signed image, egress proxy |
| Supply chain | Only reviewed code ships | Malicious dependency, GitHub account | Lockfiles, pinned registry, code-scan baseline, signed releases |
