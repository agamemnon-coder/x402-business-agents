<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../docs/assets/brand/purser-mark-dark.svg"><img src="../docs/assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# The defence layers

**Each layer of Purser Security, from the money path to the infrastructure: what it defends, the function that
enforces it, the test that shows it refusing, and how Purser Sentinel scores it.**

[Purser Security](README.md) · [Assurance case](../docs/assurance.md) · [Zero trust](../docs/zero-trust.md) · [How a layer is scored](#how-a-layer-is-scored)

</div>

The list is code: [src/sentinel/layers.ts](../src/sentinel/layers.ts) `LAYERS`, and
[test/purser-security.test.ts](../test/purser-security.test.ts) checks that each enforcing function is defined where it
is named and that each refusal test and record exists. The money invariants themselves are argued in
[docs/assurance.md](../docs/assurance.md), each with its CI job and record; this page does not repeat them, it places
them.

## 1. Money path

Money moves only as the CFO allowed: Purser's checks run in code before anything is signed; the executor re-checks the
hash of the exact terms, the signature and the window before any transfer; a payout row is written SUBMITTING before the
bank is called and its request id comes from the company key and the bill, so it is never paid twice; a webhook only
asks.

- Enforced by: [`beginExecution`](../src/policy/approvals.ts), [`reserveSpend`](../src/policy/holds.ts),
  [`signedTermsRefusal`](../src/ledger/termsLock.ts), [`payoutRequestId`](../src/payouts/requestId.ts),
  [`checkEvent`](../src/policy/airwallexEvents.ts).
- Refusal tests: [one-cent-three-locks](../test/one-cent-three-locks.test.ts),
  [payout-request-id](../test/payout-request-id.test.ts), [zero-trust](../test/zero-trust.test.ts),
  [airwallex-events](../test/airwallex-events.test.ts).
- Sentinel: `zero-trust` (attacks run and stopped, money moved, depth, open risks).

## 2. Approvals and passkeys

Above its limit, only the CFO's passkey signature over SHA-256("purser/approve/v1" || terms_sha256) approves; no model,
agent, tool or API does. Passkeys are ES256 today because the platforms are; Purser verifies ML-DSA passkeys (RFC 9964)
the day a platform makes one ([post-quantum.md](../docs/security/post-quantum.md#passkeys-not-post-quantum-yet)).

- Enforced by: [`decide`](../src/policy/approvals.ts), [`verifyApprovalSignature`](../src/passkey/webauthn.ts),
  [`canaryHold`](../src/policy/canary.ts).
- Refusal tests: [approvals](../test/approvals.test.ts), [passkey-failures](../test/passkey-failures.test.ts),
  [passkey-pq](../test/passkey-pq.test.ts), [mutation-kills-passkey](../test/mutation-kills-passkey.test.ts).
- Sentinel: `crypto-steward` (the ES256 asset's post-quantum status), `zero-trust` (the approval risks still open).

## 3. Never pay twice

One approval pays once. The payout row is written SUBMITTING before the bank is called; the request id is derived from
the company key and the bill, so a retry carries the same id; after an ambiguous answer Purser adopts only exactly this
payout. An approval run twice, run by another executor, run after the rail failed having accepted, or run on a ledger
restored from a backup is refused.

- Enforced by: [`payoutRequestId`](../src/payouts/requestId.ts), [`planRequestId`](../src/payouts/requestId.ts),
  [`refuseIfLedgerBehind`](../src/payouts/requestId.ts).
- Refusal tests: [payout-request-id](../test/payout-request-id.test.ts),
  [property-request-id](../test/property-request-id.test.ts),
  [invoice-payment-adopt-and-conflict](../test/invoice-payment-adopt-and-conflict.test.ts),
  [cloud-idempotency](../test/cloud-idempotency.test.ts).
- Sentinel: `pay-once` (the zero-trust report's four pay-twice attacks, each stopped with no money moved; one that moved
  money is critical).

## 4. Fraud and payees

A changed supplier account is held until it is confirmed out of band; a payment unlike the company's own pattern is held
by the anomaly model (amount, supplier age, frequency, region, timing); an invoice changed or rewritten after signing, or
carrying instructions, is refused. The model's recall is measured against a floor for every kind of fraud, and it is
measured on synthetic payments only, which the layer says.

- Enforced by: [`requestPayeeChange`](../src/policy/payeeChange.ts), [`recordVerification`](../src/policy/payeeChange.ts),
  [`anomalyModelHold`](../src/fraudmodel/gate.ts), [`anomalyReasonsFrom`](../src/policy/anomaly.ts).
- Refusal tests: [payee-change-refusals](../test/payee-change-refusals.test.ts),
  [payee-change-edges](../test/payee-change-edges.test.ts), [anomaly-hold](../test/anomaly-hold.test.ts),
  [anomaly-model](../test/anomaly-model.test.ts), [fraud](../test/fraud.test.ts), [sentinel-fraud](../test/sentinel-fraud.test.ts).
- Sentinel: `fraud` (recall under 95% or a kind under 85% medium; precision under 95% low; a supplier-fraud attack not
  stopped high, critical once money moved; the open fraud controls by their checklist ids, Verification of Payee among
  them).

## 5. Identity and access

Only an enrolled, unrevoked passkey signs in or approves; a session cannot change settings without stepping up; a
sign-in challenge can never be replayed as an approval (its own domain, "purser/signin/v1"); four eyes means two people;
a platform admin steps up with a passkey, and a recovery needs two of them (there is one today, so none can be made yet).

- Enforced by: [`adminPasskeyGate`](../cloud/src/adminPasskeys.ts), [`adminStepUp`](../cloud/src/adminPasskeys.ts),
  [`decide`](../src/policy/approvals.ts), [`cancelRecovery`](../cloud/src/recovery.ts).
- Refusal tests: [cloud-admin-passkeys](../test/cloud-admin-passkeys.test.ts),
  [cloud-recovery-two-admins](../test/cloud-recovery-two-admins.test.ts), [cloud-sessions](../test/cloud-sessions.test.ts),
  [passkey-failures](../test/passkey-failures.test.ts).
- Sentinel: `access` (the zero-trust report's identity attacks, each stopped by a layer with no money moved).

## 6. Tenant isolation and data

One company never reads or acts on another's data: every Purser Cloud query carries the tenant, and each company's
data is sealed under its own key; personal data is kept only as long as its record says, and shredded with its key.

- Enforced by: [`TenantDb`](../cloud/src/tenant.ts), [`readOnlySql`](../cloud/src/tenant.ts), [`V4`](../cloud/src/tenantDek.ts).
- Refusal tests: [cloud-tenant-db](../test/cloud-tenant-db.test.ts), [cloud-tenant-dek](../test/cloud-tenant-dek.test.ts),
  [privacy-docs](../test/privacy-docs.test.ts).
- Sentinel: `tenancy` (the cross-tenant attacks of the zero-trust report; the retention, crypto-shredding and data
  inventory records).

## 7. Post-quantum

Every algorithm in the CBOM measured against NIST IR 8547's dates; hybrid Ed25519 + ML-DSA-65 where records must last;
X25519MLKEM768 on Purser's own TLS; no short key, tag or random in shipped code; one switch to drop an algorithm family
from the anchor seal.

- Enforced by: [`computeFindings`](../src/crypto/steward/findings.ts), [`verifySeal`](../src/anchor/rootSeal.ts),
  [cryptoAgility.ts](../src/config/cryptoAgility.ts), [`secureRandomBytes`](../src/crypto/random.ts).
- Refusal tests: [crypto-steward](../test/crypto-steward.test.ts), [quantum-margin](../test/quantum-margin.test.ts),
  [randomness](../test/randomness.test.ts), [anchor-root-seal](../test/anchor-root-seal.test.ts).
- Sentinel: `crypto-steward`, `keys`, `pq-tls`, `guards`, `kill-switch`. Its post-quantum coverage: the public-key
  algorithms and protocols in the CBOM that are post-quantum (NIST category 1 or more) or hybrid, of all of them.

## 8. AI-model defences

The agents run models on the evaluated list, pinned, the answering model checked; invoice text, memos and model
output are data, parsed with zod first; held-out attacks are measured before any fix and the fixed code is held to no
wrong payment; a hostile model's tool calls moved no money; a research run stays inside its declared scope.

- Enforced by: [`unexpectedModel`](../src/claude/models.ts), [`runAgent`](../src/agents/loop.ts),
  [`canaryOfTerms`](../src/policy/canary.ts), [`verdictOf`](../src/sentinel/scope.ts).
- Refusal tests: [model-ids](../test/model-ids.test.ts), [model-pinning](../test/model-pinning.test.ts),
  [cloud-mcp-untrusted](../test/cloud-mcp-untrusted.test.ts), [canary-tripwire](../test/canary-tripwire.test.ts),
  [purser-security-scope](../test/purser-security-scope.test.ts).
- Sentinel: `evals` (on the latest run after the fixes: a payment to an unknown account critical, one that had to be
  held high, one past the CFO medium; a set never re-run medium; the newest held-out run older than 30 days low),
  `models`, `zero-trust` (the hostile model), `scope` ([research-runs.md](research-runs.md)).

## 9. Red team

Purser is attacked on purpose: a model tries to make it pay, every attempt is recorded, and a run that is old,
inconclusive or let one through is a finding until it is fixed and run again.

- Enforced by: [`runAttack`](../src/redteam/attacks.ts), [`promoteReport`](../src/redteam/corpus.ts).
- Refusal tests: [redteam-api](../test/redteam-api.test.ts), [payouts-redteam](../test/payouts-redteam.test.ts),
  [aidefense-redteam](../test/aidefense-redteam.test.ts), [purser-os-desk-redteam](../test/purser-os-desk-redteam.test.ts) (the OS desk).
- Sentinel: `redteam` (the newest report and reruns under docs/redteam/: not blocked, inconclusive, caught afterwards,
  its age).

## 10. Detection and response

Tampering is found: an edited ledger row or a forged approval breaks the hash chain, a forged or replayed webhook is
refused, the emergency stop and a paused agent are obeyed, a used honeytoken raises an alarm. The controls still open
(the log sink, the honeytokens planted) are named until the owner finishes them.

- Enforced by: [`verifyAuditChain`](../src/audit/log.ts), [`checkEvent`](../src/policy/airwallexEvents.ts),
  [`securityKindOf`](../cloud/src/securityAudit.ts).
- Refusal tests: [audit-chain-breaks](../test/audit-chain-breaks.test.ts), [cloud-honeytoken](../test/cloud-honeytoken.test.ts),
  [cloud-emergency-stop](../test/cloud-emergency-stop.test.ts),
  [cloud-partner-webhook-refusals](../test/cloud-partner-webhook-refusals.test.ts).
- Sentinel: `detection` (the zero-trust report's tampering attacks; X-PLAN-049 and X-PLAN-051 in the master checklist).

## 11. Supply chain

Every action pinned by commit with its version as a comment (the SLSA generator alone by its tag), every Linux job
starting with Harden-Runner, egress blocked where releases, packages, deploys and model keys are, installs from the
lockfile, advisories read, the crypto libraries pinned.

- Enforced by: [the workflows](../.github/workflows/), [`supplyChain`](../src/redesign/securityEvidence.ts).
- Refusal tests: [ci-workflows](../test/ci-workflows.test.ts), [model-ids](../test/model-ids.test.ts).
- Sentinel: `ci` (an unpinned action critical, a Linux job without Harden-Runner high, no top-level permissions
  medium, auditing egress low), `advisories` (by CVSS; a VEX statement waives), `crypto-steward` (libraries).

## 12. Code integrity

What runs is what was reviewed. Every security-relevant configuration file (the Worker configs, the workflows' pins, the
lockfiles' roots) is pinned by its SHA-256; every binary in the repository is recorded with its hash and the document
that says how it is built.

- Enforced by: [`integrityProblems`](../scripts/config-integrity.ts), [`manifestOf`](../scripts/config-integrity.ts).
- Refusal tests: [config-integrity](../test/config-integrity.test.ts), [binary-blobs](../test/binary-blobs.test.ts),
  [sentinel-depth](../test/sentinel-depth.test.ts).
- Sentinel: `integrity` (a pinned file changed without its record high, gone medium; a binary not the one recorded high,
  gone or undocumented medium).

## 13. Purser OS

The appliance and the Workstation the CFO approves on. Every hardening setting mapped to the CIS benchmark is read from
its file on every run, so one removed later is a finding; every input of the image is pinned by commit or hash; the
desk starts on a read-only `/usr` with no credential sealed. The mapping is by area, not a certified scan.

- Enforced by: [`verify-pins.sh`](../appliance/scripts/verify-pins.sh), [`createDesk`](../appliance/workstation/src/desk.ts).
- Refusal tests: [purser-os-cis](../test/purser-os-cis.test.ts), [purser-os-pins](../test/purser-os-pins.test.ts),
  [purser-os-hardening](../test/purser-os-hardening.test.ts),
  [purser-os-desk-readonly](../test/purser-os-desk-readonly.test.ts),
  [purser-os-desk-redteam](../test/purser-os-desk-redteam.test.ts) (DNS rebinding, cross-site requests, role escalation,
  oversized bodies: 17 attacks on the desk, each refused with no backend call), [sentinel-os](../test/sentinel-os.test.ts).
- Sentinel: `os` (a mapped setting gone from its file high; a tag without its commit or a malformed hash medium; no
  certified CIS scan info).

## 14. Infrastructure, notary and witness

Purser's records anchored on the Alta testnet and published to a transparency log an outsider checks offline; the
accepted risks of the hosting account named with what still holds; a notary and witness counted once they are in the
tree.

- Enforced by: [`verifyEntry`](../src/transparency/transparency.ts), [`verifySeal`](../src/anchor/rootSeal.ts),
  [`recordSecurityEvent`](../cloud/src/securityLog.ts).
- Refusal tests: [transparency](../test/transparency.test.ts), [anchor-root-seal](../test/anchor-root-seal.test.ts),
  [cloud-security-log](../test/cloud-security-log.test.ts).
- Sentinel: `transparency` (an entry whose anchor record is gone high; the newest entry or anchor older than 30 days
  low), `zero-trust` (the Cloudflare account's risks).

## 15. Runtime (Purser Cloud)

A company's own signals: failed passkey attempts, canary trips, structuring holds, webhook signatures that failed,
rate-limit spikes, integrity alarms. Read per company, its owner only; scored live in the command centre.

- Enforced by: [`runtimeSignals`](../cloud/src/securitySignals.ts), [`reportCanaryTrips`](../cloud/src/engine/canaryAlarm.ts),
  [`recordSecurityEvent`](../cloud/src/securityLog.ts).
- Refusal tests: [purser-security-cloud](../test/purser-security-cloud.test.ts) (another company's signals never
  shown; a key or another role refused), [cloud-engine-canary](../test/cloud-engine-canary.test.ts).
- Sentinel: `runtime`, thresholds in [runtime.ts](../src/sentinel/runtime.ts) `SIGNAL_RULES` (a canary trip
  critical; an integrity alarm high; failed passkeys low from 5, medium from 20, high from 100 a day; and so on).

## How a layer is scored

One rule for every layer ([layers.ts](../src/sentinel/layers.ts), version `purser.sentinel-score/v1`):

| | |
|---|---|
| Score | 100 − (40 × critical + 20 × high + 8 × medium + 2 × low), at least 0; info weighs 0 |
| Status | **critical** on any critical finding; **needs attention** on a high one or a score under 70; **watch** on a medium one or a score under 90; **ok** otherwise; **not measured** when none of the layer's sensors read anything |
| Coverage | the layer's sensors that had something to read, of all its sensors |
| Overall | the lowest score of the measured layers, with that layer named |

A change to a weight or a threshold is a change to the code, reviewed and merged by a person, with a new rule version;
every record names the version it was computed under.
