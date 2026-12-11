<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../docs/assets/brand/purser-mark-dark.svg"><img src="../docs/assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Purser Security

**The department that keeps defending Purser: its layers from the money path out to the infrastructure, where each
control lives, the agent that watches them, the runbooks for a bad day and how to tell us.**

[The layers](layers.md) · [Purser Sentinel](#purser-sentinel-the-agent) · [Command centre](#the-command-centre) · [Research runs](research-runs.md) · [Runbooks](runbooks/README.md) · [Policies](#policies) · [Report a vulnerability](#how-to-report)

</div>

Test money only: the Airwallex sandbox and the Alta (formerly Metal) testnet. Nothing here is a certificate: no auditor
has tested these controls ([what is not in place yet](../docs/controls.md#not-in-place-summary)). The detailed security
documentation stays where it is, in [docs/security/](../docs/security/README.md) (the index of every measure and its
record), [docs/assurance.md](../docs/assurance.md) (each money invariant argued with its code, tests and record) and
[docs/security.md](../docs/security.md) (the threat model); this folder is the map to them and the home of what is
new: the agent, its record, the runbooks and the policies.

## Mission

Money moves only as the CFO allowed, on the exact terms the CFO signed, once. Purser Security keeps that true as the
code, the models, the dependencies, the cryptography and the hosting change: every defence layer is enforced by code
that does not trust the layer before it, every layer has a test that shows it refusing, and every layer is checked
again by Purser Sentinel, every night, against the records the repository commits. No model, agent, tool or API
approves a payment; nothing in this department approves, pays, changes a limit or rotates a key on its own: it finds,
explains and proposes, and a person decides.

## The layers

```mermaid
flowchart LR
  A["AI agents propose<br/>(untrusted)"] --> M["1 Money path<br/>Purser's checks, exact terms"]
  M --> P["2 Approvals and passkeys<br/>the CFO signs SHA-256 of the terms"]
  P --> O["3 Never pay twice<br/>row before the bank, derived ids"]
  O --> R["Rails' own controls<br/>card limits, mandates"]
  FR["4 Fraud and payees"] -.-> O
  ID["6 Identity and access"] -.-> P
  D["6 Tenant isolation and data"] -.-> M
  Q["7 Post-quantum"] -.-> P
  AI["8 AI-model defences"] -.-> A
  RT["9 Red team"] -.-> A
  DE["10 Detection and response"] -.-> O
  S["11 Supply chain"] -.-> CI["12 Code integrity"]
  CI -.-> M
  OS["13 Purser OS"] -.-> P
  I["14 Infrastructure, notary, witness"] -.-> M
  RU["15 Runtime (Purser Cloud)"] -.-> P
  SEN(["Purser Sentinel<br/>scores all 15, nightly"]) --- M & P & O & FR & ID & D & Q & AI & RT & DE & S & CI & OS & I & RU
  classDef layer fill:#0f2647,stroke:#7cc4ff,color:#edf3ff
  classDef agent fill:#10b981,stroke:#047857,color:#111827
  classDef untrusted fill:#f43f5e,stroke:#be123c,color:#111827
  class M,P,O,FR,ID,D,Q,AI,RT,DE,S,CI,OS,I,RU layer
  class SEN agent
  class A untrusted
```

Each layer, its enforcing functions and its refusal tests: [layers.md](layers.md).

## Where every control lives

| Layer | Enforced in | Shown refusing | Evidence |
|---|---|---|---|
| Money path | [`beginExecution`](../src/policy/approvals.ts), [`reserveSpend`](../src/policy/holds.ts), [`signedTermsRefusal`](../src/ledger/termsLock.ts), [`payoutRequestId`](../src/payouts/requestId.ts), [`checkEvent`](../src/policy/airwallexEvents.ts) | [one-cent-three-locks](../test/one-cent-three-locks.test.ts), [payout-request-id](../test/payout-request-id.test.ts), [zero-trust](../test/zero-trust.test.ts) | [zero-trust report](../docs/zero-trust/report.json), [assurance case](../docs/assurance.md) |
| Approvals and passkeys | [`decide`](../src/policy/approvals.ts), [`verifyApprovalSignature`](../src/passkey/webauthn.ts) | [approvals](../test/approvals.test.ts), [passkey-failures](../test/passkey-failures.test.ts), [passkey-pq](../test/passkey-pq.test.ts) | [approval resilience](../docs/security/approval-resilience.md), [passkeys and post-quantum](../docs/security/post-quantum.md#passkeys-not-post-quantum-yet) |
| Post-quantum | [the Crypto Steward](../src/crypto/steward/findings.ts), [`verifySeal`](../src/anchor/rootSeal.ts), [the kill-switch](../src/config/cryptoAgility.ts), [`secureRandomBytes`](../src/crypto/random.ts) | [crypto-steward](../test/crypto-steward.test.ts), [quantum-margin](../test/quantum-margin.test.ts), [randomness](../test/randomness.test.ts), [anchor-root-seal](../test/anchor-root-seal.test.ts) | [CBOM](../docs/security/cbom.cdx.json), [steward record](../docs/evidence/crypto-steward.json), [post-quantum](../docs/security/post-quantum.md) |
| AI-model defences | [`unexpectedModel`](../src/claude/models.ts), [the agent loop](../src/agents/loop.ts), [`canaryOfTerms`](../src/policy/canary.ts), [the scope monitor](../src/sentinel/scope.ts) | [model-ids](../test/model-ids.test.ts), [model-pinning](../test/model-pinning.test.ts), [canary-tripwire](../test/canary-tripwire.test.ts), [purser-security-scope](../test/purser-security-scope.test.ts) | [eval manifest](../docs/evals/manifest.json), [held-out evals](../docs/evals/), [system card](../docs/system-card.md) |
| Supply chain | [the workflows](../.github/workflows/), [`supplyChain`](../src/redesign/securityEvidence.ts) | [ci-workflows](../test/ci-workflows.test.ts) | [SBOM](../docs/security/sbom.cdx.json), [VEX](../docs/security/vex/) |
| Infrastructure, notary and witness | [`verifyEntry`](../src/transparency/transparency.ts), [`verifySeal`](../src/anchor/rootSeal.ts), [`recordSecurityEvent`](../cloud/src/securityLog.ts) | [transparency](../test/transparency.test.ts), [cloud-security-log](../test/cloud-security-log.test.ts) | [transparency log](../docs/transparency/README.md), [anchors](../docs/runs/) |
| Runtime (Purser Cloud) | [`runtimeSignals`](../cloud/src/securitySignals.ts), [`reportCanaryTrips`](../cloud/src/engine/canaryAlarm.ts) | [purser-security-cloud](../test/purser-security-cloud.test.ts), [cloud-engine-canary](../test/cloud-engine-canary.test.ts) | a company's own signals, in its command centre |

## Purser Sentinel, the agent

A deterministic sensor layer and an optional Claude analyst, modelled on the Crypto Steward's split
([post-quantum.md](../docs/security/post-quantum.md#crypto-steward)): code computes every fact, finding, severity and
score; the model only explains and prioritises.

| Sensor | Reads | Layer |
|---|---|---|
| `crypto-steward` | the Crypto Steward's findings over the CBOM and the crypto libraries ([sensors/steward.ts](../src/sentinel/sensors/steward.ts)) | post-quantum, approvals (ES256 passkeys), supply chain (libraries) |
| `keys` | key ages and algorithms: the transparency key, and when given a checkpoint chain, a checkpoint-keys answer, the ledger's identity keys | post-quantum |
| `pq-tls` | the committed ML-KEM TLS measurements and their age | post-quantum |
| `guards` | the quantum-margin and randomness guards in place and run by CI; a vitest report when given ([sensors/guards.ts](../src/sentinel/sensors/guards.ts)) | post-quantum |
| `kill-switch` | the anchor seal's suites and the families each rests on ([sensors/transparency.ts](../src/sentinel/sensors/transparency.ts)) | post-quantum |
| `advisories` | an OSV-Scanner output when given, else unknown (said so) ([sensors/advisories.ts](../src/sentinel/sensors/advisories.ts)) | supply chain |
| `ci` | pinned actions, Harden-Runner first and its egress policy, workflow permissions, counted as `/security` counts them ([sensors/ci.ts](../src/sentinel/sensors/ci.ts)) | supply chain |
| `zero-trust` | the zero-trust report's totals and open risks ([sensors/zeroTrust.ts](../src/sentinel/sensors/zeroTrust.ts)) | money path, approvals, AI, infrastructure |
| `evals` | held-out eval records and their thresholds ([sensors/evals.ts](../src/sentinel/sensors/evals.ts)) | AI-model defences |
| `models` | every agent's model on the evaluated list | AI-model defences |
| `scope` | research runs: declared scope, transcript and egress log ([research-runs.md](research-runs.md)) | AI-model defences |
| `transparency` | transparency entries, anchors, a notary or witness once in the tree | infrastructure |
| `runtime` | a company's runtime signals export ([sensors/runtime.ts](../src/sentinel/sensors/runtime.ts)) | runtime |

**The scoring rule** ([layers.ts](../src/sentinel/layers.ts), deterministic, one for every layer): score = 100 minus
40 per critical, 20 per high, 8 per medium and 2 per low finding (info weighs 0), at least 0. Status: critical on any
critical finding; needs attention on a high one or a score under 70; watch on a medium one or a score under 90; ok
otherwise; not measured when none of the layer's sensors had anything to read (never "ok"). The overall is the lowest
measured layer's score: a defence is as strong as its weakest layer. A finding counts once, in the layer it names.

**Every finding** carries its evidence (the record and the figure) and a proposal whose `approvedBy` names the human
step that approves it: a reviewed pull request merged by a person, the owner's own rotation command, the CFO's passkey.

```sh
npm run purser-security                       # the report for today, offline, no key
npm run purser-security -- --json             # as JSON
npm run purser-security -- --record           # writes security/record/ (deterministic for its day)
npm run purser-security -- --check            # fails when the committed record is not what its day gives now
npm run purser-security -- --brief            # the analyst's briefing (needs KIT11_ANTHROPIC_API_KEY)
npm run purser-security -- --osv osv.json --guards guards.json --signals signals.json --runs runs/
npm run purser-security -- --sarif out.sarif --fail-on-new-critical
```

**What it cannot do**, held by [test/purser-security.test.ts](../test/purser-security.test.ts): everything under
`src/sentinel/` reaches only itself, the Crypto Steward, the model list, the crypto-agility switch, zod, yaml,
`node:fs` and `node:path`; its code calls nothing that signs, pays, approves, rotates, writes or uses the network. The
analyst (claude-opus-5-5, on the evaluated list, through the repository's agent loop) never holds, sees or generates a
key: everything it is shown passes the steward's `stripKeyMaterial`, and a text that still looks like key material
stops the call. It has one tool, `submit_briefing`, which changes nothing; its answer is parsed with zod and kept only
where it names a finding the report has. It cannot add, drop or re-grade a finding or change a score. Offline by
default; with no key there is no briefing and the report stands alone.

**Its record**: [record/purser-security.json](record/purser-security.json) (the full report),
[record/public-summary.json](record/public-summary.json) (scores, statuses and counts only, for the public `/security`
page: no finding's words, no company's signal), [record/briefing.json](record/briefing.json) (the latest briefing, or
why there is none) and [record/research-runs.json](record/research-runs.json) (the scope monitor's verdicts).

## Design and operation: the layer registry

`npm run sentinel` ([src/cli/sentinel.ts](../src/cli/sentinel.ts)) is Sentinel's single view: a registry of every
security layer the current rounds add (the execution guard, passkeys and hybrid post-quantum passkeys, Secure Payment
Confirmation, notaries, key and code transparency, payment controls, customer-held keys, post-quantum TLS, anchors, the
kill-switch, the held-out evaluation, the formal model, the supply chain, the runtime signals and the go-live state).
Each declares the evidence that must exist and the live check that shows it switched on; its status (live, integrated
but not live, in progress, planned) follows from them and is never set by hand. Two scores: **design** (built and
tested) and **operation** (switched on and verified live); "integrated, not live" counts for design only. Drift alarms
flag a status going down, a key past its rotation age, a stale record and a CBOM entry the kill-switch disables but the
code still uses. An advisor (advice only, its limits first) explains the weakest layers and proposes three actions,
each with its owner step. The method: [docs/security/sentinel.md](../docs/security/sentinel.md). The record:
[record/sentinel.json](record/sentinel.json), dated copies in [record/sentinel/](record/sentinel/), the advice in
[record/sentinel-advice.json](record/sentinel-advice.json).

## The command centre

Purser Cloud's console, Settings, **Purser Security** (`#/security`; a signed-in owner only): first Sentinel's design
and operation scores, each registry layer with its status and owner step, the drift alarms and the advice; then the overall posture,
each layer's status, score, last check and evidence link, the CBOM's post-quantum coverage, the open findings with who
approves each proposal, the analyst's latest briefing, the research runs' verdicts, and the company's own runtime
signals in the last 24 hours, scored live with the same rule. Its API: `GET /v1/security/posture` and
`GET /v1/security/signals` ([docs/cloud.md](../docs/cloud.md)); every query carries the company's id, and
[test/purser-security-cloud.test.ts](../test/purser-security-cloud.test.ts) shows another company's signals never
appear. "Download the signals" saves the export (`purser.runtime-signals/v1`, [runtime.ts](../src/sentinel/runtime.ts))
for `npm run purser-security -- --signals <file>`.

## Scheduled runs

[.github/workflows/purser-security.yml](../.github/workflows/purser-security.yml): every night the deterministic part
(no key) runs the sensors, checks the committed record, sends the findings to code scanning as SARIF (category
`purser-security`, which only people with write access read) and fails loudly on a critical finding the committed
record does not have; every Monday the analyst writes its briefing over the same findings. Nothing goes to an issue, a
comment, the log or the summary but counts.

## Owners

One maintainer today ([GOVERNANCE.md](../GOVERNANCE.md#the-model-a-single-maintainer)): the owner is the security lead,
receives every escalation (a research run's terminate recommendation, a new critical finding, a canary trip) and
approves every proposal. AI assistants draft; a person reviews and merges.

## How to report

Privately, as [SECURITY.md](../SECURITY.md#reporting-a-vulnerability) says: answered within 3 working days. Never in a
public issue.

## Policies

- [policies/crypto.md](policies/crypto.md): the cryptography policy, pointing to the pinned rules in
  [src/crypto/steward/policy.ts](../src/crypto/steward/policy.ts).
- [policies/ai-models.md](policies/ai-models.md): which models may run, and where that is enforced.
- [research-runs.md](research-runs.md): research runs, their declared scope, retention and the scope monitor.

## This folder

```
security/
  README.md          this page
  layers.md          each layer, its enforcing function and its refusal test
  research-runs.md   the research-run schema and the scope monitor's rules
  runbooks/          key compromise, Cloudflare account, model compromise, quantum break, lost passkey
  policies/          crypto, AI models
  record/            Purser Sentinel's committed record (npm run purser-security -- --record)
```
