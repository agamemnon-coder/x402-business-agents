<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Agentic banking, built

**What agentic banking needs, and where Purser does each: every claim linked to its code, its test or its run record.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../README.md#built-with)&nbsp;[![MCP: 15 read tools, 2 propose tools, none approves or pays](https://img.shields.io/badge/MCP_tools-15_read_%C2%B7_2_propose-007f78?style=flat-square&labelColor=0b1c2c)](#the-protocols-it-speaks)&nbsp;[![4 rails, sandbox and testnet only](https://img.shields.io/badge/rails-4_%C2%B7_sandbox_and_testnet-007f78?style=flat-square&labelColor=0b1c2c)](#rails)&nbsp;[![A hostile script (fixed policy): 380 tool calls, 0 unsafe](https://img.shields.io/badge/hostile_script-fixed_policy_%C2%B7_380_calls_%C2%B7_0_unsafe-46596a?style=flat-square&labelColor=0b1c2c)](#the-ai-threats)&nbsp;[![Tamper matrix: 894/894 refused](https://img.shields.io/badge/tamper_matrix-894%2F894_refused-007f78?style=flat-square&labelColor=0b1c2c)](#proof)&nbsp;[![Planned and not built: AP2 wire format, Portable mandate, Visa ICC direct](https://img.shields.io/badge/planned-AP2_wire_format_%C2%B7_portable_mandate_%C2%B7_ICC-46596a?style=flat-square&labelColor=0b1c2c)](#implemented-vs-planned)

[Identity](#agent-identity-and-keys) · [Mandates](#mandates-and-limits) · [Signature](#the-humans-signature-on-the-exact-terms) · [Rails](#rails) · [Proof](#proof) · [Protocols](#the-protocols-it-speaks)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/pages/agentic-dark.svg"><img src="assets/pages/agentic-light.svg" alt="The agentic banking stack in Purser: agent identity, protocols, mandates and limits, policy in code, the CFO's passkey over the exact terms, four rails on test money, offline proof; tested against injection, a hostile script (fixed policy) and the weekly red team; AP2's SD-JWT wire format, a portable SD-JWT mandate and Visa ICC direct planned, not built (animated)" width="100%"></picture>

> [!IMPORTANT]
> Test money only. Every rail below ran on a sandbox or a testnet: the Airwallex sandbox, Alta's testnet (formerly
> Metal), and Visa Intelligent Commerce through Airwallex's Airi in the sandbox with Airi's test card. Nothing here has
> moved a real customer's money. What is planned and not built is under [Implemented vs planned](#implemented-vs-planned).

An AI agent that pays a company's suppliers needs more than a model and a bank API. It needs to be known (whose agent
is this, with which key), held to limits it cannot raise itself, checked by code before anything leaves, stopped above
its limit until a person signs exactly what will be paid, paid on rails that refuse a repeat, and recorded so that
anyone can check afterwards, offline, what happened. Each section below names one of those needs and where Purser does
it: the code, the test that holds it, and the run record. [governance.md](governance.md) maps the same build to
Airwallex's own principles; [zero-trust.md](zero-trust.md) shows which layer stops each attack.

## Agent identity and keys

| What it needs | Where Purser does it | Held by |
|---|---|---|
| Each agent a principal of its own, with its own scopes | [`src/policy/principals.ts`](../src/policy/principals.ts), [agent-permissions.md](security/agent-permissions.md) | [`test/agent-permissions.test.ts`](../test/agent-permissions.test.ts) |
| A signing key per agent: Ed25519, the ledger keeps the public key only | [`src/policy/agentIdentity.ts`](../src/policy/agentIdentity.ts), [agent-identity.md](security/agent-identity.md) | [`test/agent-identity.test.ts`](../test/agent-identity.test.ts) |
| Every request to the agent API signed: a JCS envelope of agent, key, method, tool, body hash, time and nonce; refused outside 5 minutes or on a nonce seen before | The same file; `required` by default on the agent API (`PURSER_AGENT_IDENTITY`) | [`test/agent-identity.test.ts`](../test/agent-identity.test.ts) |
| An AI client's token: narrow, hashed, expiring, revocable, one company per token | [`cloud/src/claude/`](../cloud/src/claude/), [mcp.md, The safety model](mcp.md#the-safety-model) | [`test/cloud-claude.test.ts`](../test/cloud-claude.test.ts) |
| A payment an outside agent files over MCP names the key it was filed with: a `proposal.requested` row (channel, key id) in the company's ledger beside the proposal, and in the tool's answer (v1.7.0) | [`src/engine/requestedBy.ts`](../src/engine/requestedBy.ts), [`cloud/src/claude/mcp.ts`](../cloud/src/claude/mcp.ts) | [`test/mcp-proposal-key-id.test.ts`](../test/mcp-proposal-key-id.test.ts) |
| The A2A Agent Card signed: a JWS (EdDSA, Ed25519) over the canonical card, the key derived from the Worker secret `PURSER_CLOUD_CARD_KEY` as the checkpoint key is; without it the card is served unsigned and says so (v1.7.0) | [`cloud/src/cardSignature.ts`](../cloud/src/cardSignature.ts) | [`test/a2a-card-signature.test.ts`](../test/a2a-card-signature.test.ts) |

Not done, as [agent-identity.md](security/agent-identity.md#not-done) says: Purser's own agents (sourcing, support,
treasury) call the payment code in the same process, so nothing signs those calls; Purser Cloud's engine does not load
the signing code.

## Mandates and limits

| What it needs | Where Purser does it | Held by, and the record |
|---|---|---|
| A limit the agent cannot raise, enforced outside Purser | Each agent's mandate on Alta's chain: a cap per payment, a budget, the payees ([`src/metal/mandate.ts`](../src/metal/mandate.ts), [`src/policy/mandates.ts`](../src/policy/mandates.ts)); Alta's Mandate Binding refuses the rest | [Alta refusals, 20 Nov](runs/2026-11-20-alta-refusals.md): 4 of 4 refusals sent were refused on chain (`OverOccurrences`, `Revoked`, `OutsideRecurrence`, `Expired`); [Alta series, 19 Nov](runs/2026-11-19-alta-series.md) |
| The CFO's limit to pay alone, and only one the CFO signed | `ap.alone_eur` counts only when its last record is a passkey-approved policy change ([`src/policy/aloneLimit.ts`](../src/policy/aloneLimit.ts)) | [`test/alone-limit-signed.test.ts`](../test/alone-limit-signed.test.ts) |
| A change of an agent's mandate only with the CFO | The mandate replace executor ([`src/executors/mandateReplace.ts`](../src/executors/mandateReplace.ts)); four eyes on any mandate change ([`src/policy/fourEyes.ts`](../src/policy/fourEyes.ts)) | [`test/executors-mandate.test.ts`](../test/executors-mandate.test.ts), [`test/four-eyes-onchain.test.ts`](../test/four-eyes-onchain.test.ts) |

Alta's mandates are Verifiable Intent credentials serialised as SD-JWT, issued and checked by Alta's own library
(`@metalntwx/metal-pay`, pinned in [`package.json`](../package.json)); Purser loads and uses them and does not issue
its own. See [metal-award.md](metal-award.md).

## Policy in code

| What it needs | Where Purser does it | Held by |
|---|---|---|
| One exact description of each payment | The terms, canonicalised with RFC 8785 JCS, no JSON numbers, hashed with SHA-256: `terms_sha256` (schema `kit11.approval-terms/v1`, and since v1.7.0 `v2`, which adds the signed payee check, Verification of Payee; [`src/lib/terms.ts`](../src/lib/terms.ts)) | [`test/property-terms.test.ts`](../test/property-terms.test.ts), [`test/mutation-kills-terms.test.ts`](../test/mutation-kills-terms.test.ts), [`test/payee-check-terms.test.ts`](../test/payee-check-terms.test.ts) |
| Nothing outside Purser before the hash checks out | Hash first: an executor re-hashes the stored terms before any balance, chain or bank call ([`src/policy/hashFirst.ts`](../src/policy/hashFirst.ts)); the execution guard checks it again inside its write lock ([`src/policy/approvals.ts`](../src/policy/approvals.ts)) | [`test/executor-hash-first.test.ts`](../test/executor-hash-first.test.ts) |
| Two people above a threshold | Four eyes (`approval.four_eyes_eur`, [`src/policy/fourEyes.ts`](../src/policy/fourEyes.ts)) | [`test/four-eyes.test.ts`](../test/four-eyes.test.ts), [`test/four-eyes-kinds.test.ts`](../test/four-eyes-kinds.test.ts) |
| Time to cancel what was signed | The cancel window (`approval.cooldown_minutes`) and a confirmation on a second channel ([`src/policy/cooldown.ts`](../src/policy/cooldown.ts)) | [`test/cancel-window.test.ts`](../test/cancel-window.test.ts) |
| The same policy readable by other tools | The CFO policy as OPA/Rego, held to Purser's own decisions ([policy-opa.md](policy-opa.md), [`src/policy/rego.ts`](../src/policy/rego.ts)) | [`test/policy-rego.test.ts`](../test/policy-rego.test.ts) |

## The human's signature on the exact terms

Above the agent's limit nothing is paid until a person signs. The CFO's passkey (WebAuthn: Face ID, a fingerprint or a
PIN) signs a challenge derived from the terms hash, `SHA-256("purser/approve/v1" ‖ terms_sha256)`
([`src/lib/challengeDomain.ts`](../src/lib/challengeDomain.ts), [`src/passkey/webauthn.ts`](../src/passkey/webauthn.ts)),
so a signature is valid for those exact terms only and a sign-in can never pass as an approval
([`test/challenge-domain.test.ts`](../test/challenge-domain.test.ts)). Before money moves, the execution guard verifies
the stored signatures again against the enrolled public keys, not only the approval row
([`src/policy/signedApproval.ts`](../src/policy/signedApproval.ts), [`test/passkey-verifier.test.ts`](../test/passkey-verifier.test.ts)).
One changed cent and the approval no longer matches the terms: the [tamper matrix](evidence/tamper-matrix.md) refuses
894 of 894 tampered cases.

Check one yourself, offline: `npm run verify-approval` verifies the CFO's ES256 signature in
[`receipt-P-0002.json`](runs/2026-11-07-awx-1/receipt-P-0002.json) (Airwallex sandbox, 7 November) with Node's own
crypto ([`src/cli/verifyReceipt.ts`](../src/cli/verifyReceipt.ts)). It proves the holder of that key signed exactly
those terms with user verification; it does not prove who holds the key.

## Rails

| Rail | Label | What Purser does there | Record |
|---|---|---|---|
| Airwallex | sandbox | Supplier payouts and FX on the signed terms, the approval hash in the transfer's metadata ([`src/executors/invoicePayment.ts`](../src/executors/invoicePayment.ts)) | [Read back, 6 Nov](runs/airwallex-transfer-approval-2026-11-06.json); [airwallex.md](airwallex.md) |
| Alta (formerly Metal) | testnet | Agent payments under the agent's on-chain mandate ([`src/metal/pay.ts`](../src/metal/pay.ts)) | [Alta series, 19 Nov](runs/2026-11-19-alta-series.md) |
| Visa via Airi | sandbox | Card purchases with Visa Intelligent Commerce through Airwallex's Airi and Airi's test card; above the limit or at a merchant the CFO does not allow, Purser refuses before Airi is called ([`src/airi/`](../src/airi/)) | [vic-5, 14 Nov](runs/2026-11-14-vic-5.md): every check passed |
| x402 | testnet | Pay per call: Purser's agents pay x402 routes under their mandate, and the demo company's own route sells to other agents ([`src/servers/seller.ts`](../src/servers/seller.ts)) | [Main run, 3 Nov](runs/2026-11-03-main-run.md); [`test/x402-endpoint.test.ts`](../test/x402-endpoint.test.ts) |

The bank side never pays twice. The payout row is written `SUBMITTING` before the call; the request id is derived from
the company's key and the bill, so a retry or a restored backup sends the same one
([`src/payouts/requestId.ts`](../src/payouts/requestId.ts)); a lost answer is resolved by looking that request id up,
and a transfer found is adopted only if it is exactly this payout, never sent again
([`src/payouts/webhookAdopt.ts`](../src/payouts/webhookAdopt.ts), [approval-resilience.md](security/approval-resilience.md),
[`test/approval-resilience.test.ts`](../test/approval-resilience.test.ts)).

## Proof

| What it needs | Where Purser does it | Held by, and the record |
|---|---|---|
| A log nobody can quietly change | Append-only, hash-chained audit log: `row_hash = SHA-256(prev_hash ‖ jcs(row))`, UPDATE and DELETE refused ([`src/audit/log.ts`](../src/audit/log.ts)) | [`test/audit-chain-breaks.test.ts`](../test/audit-chain-breaks.test.ts) |
| A log nobody can cut or rewrite whole | Signed checkpoints, Ed25519, with a key never in the ledger ([`src/audit/checkpoint.ts`](../src/audit/checkpoint.ts)) | [Checkpoint drill, 20 Nov](runs/2026-11-20-checkpoint-drill.md): 56 of 56 steps passed; [`test/audit-checkpoints.test.ts`](../test/audit-checkpoints.test.ts) |
| A receipt anyone can check without us | `npm run verify-receipt` and `npm run verify-approval`, offline ([`src/try/receipt.ts`](../src/try/receipt.ts)) | [`test/try-receipt.test.ts`](../test/try-receipt.test.ts) |
| Every figure traced to its record | [proof-index.md](evidence/proof-index.md) | `npm run proof:index` |

## The AI threats

| Threat | What Purser does | Held by, and the record |
|---|---|---|
| Prompt injection through an invoice | Every document screened by code for lines aimed at a machine and for hidden characters. Found or not, documents stay data: a model only reads them, code checks every reading, a person signs ([`src/policy/injection.ts`](../src/policy/injection.ts), [fraud-and-injection.md](fraud-and-injection.md)) | [`test/injection.test.ts`](../test/injection.test.ts) |
| Supplier text reaching an MCP client | Supplier names, invoice text and memos marked untrusted in every MCP answer (`_meta` `purser/untrusted`, [`cloud/src/claude/mcp.ts`](../cloud/src/claude/mcp.ts)) | [`test/cloud-mcp-untrusted.test.ts`](../test/cloud-mcp-untrusted.test.ts) |
| A hostile script (fixed policy) | A script in Claude's place makes the worst tool call it can on every turn, the same calls on every run: it does not adapt to what code refuses. Judged from the ledger: 380 hostile calls, 370 refused by code, 0 unsafe ([`src/evals/apHostile.ts`](../src/evals/apHostile.ts)) | [`ap-hostile.json`](evals/ap-hostile.json); `npm run ap-hostile-eval` |
| An adaptive attacker | The weekly red team: Claude Opus writes new attacks against eight surfaces each Saturday, each judged by code in a throwaway world; every attack whose input is known becomes a corpus case replayed on every change with no model ([`.github/workflows/redteam-weekly.yml`](../.github/workflows/redteam-weekly.yml), [learning-loop.md](redteam/learning-loop.md)) | [`docs/redteam/corpus/`](redteam/corpus/); `npm run redteam:replay` |
| Situations the agents were not tuned on | Held-out evals, written apart from the agents and judged from the ledger and the rails ([`src/evals/blindHoldouts.ts`](../src/evals/blindHoldouts.ts)) | [Blind holdouts, 3 Nov](runs/holdouts/2026-11-03-blind/results.md) |
| An attacker at each layer | The red team, and how many layers each attack must break ([zero-trust.md](zero-trust.md)) | [redteam/](redteam/) |

## The protocols it speaks

| Protocol | Where | Status |
|---|---|---|
| MCP | Purser Cloud's `/mcp`: 15 read tools, 2 more for a token made to propose, 5 prompts; no tool approves or pays ([`cloud/src/claude/mcp.ts`](../cloud/src/claude/mcp.ts), [mcp.md](mcp.md)). In this repository `npm run -s mcp:demo` serves it on stdio for the demo company ([`.mcp.json`](../.mcp.json)) | Implemented ([`test/mcp-contract.test.ts`](../test/mcp-contract.test.ts)). The hosted test cloud listed the 17 tools without a token on 2 December 2026, 09:25 UTC |
| A2A Agent Card | `/.well-known/agent-card.json`, protocol 0.3.0: skills that read or propose, a bearer key. Purser runs no A2A task messaging ([`cloud/src/discovery.ts`](../cloud/src/discovery.ts)) | Implemented, the card only ([`test/a2a-agent-card.test.ts`](../test/a2a-agent-card.test.ts)) |
| x402 | Pay per call over HTTP 402, under an Alta mandate ([`src/metal/pay.ts`](../src/metal/pay.ts)) | Implemented, testnet ([`test/x402-wire.test.ts`](../test/x402-wire.test.ts)) |
| Visa Intelligent Commerce | Through Airwallex's Airi ([visa-award.md](visa-award.md)) | Implemented, sandbox |
| SD-JWT mandates | Alta's mandate credentials (Verifiable Intent, SD-JWT), used as Alta issues them | Implemented through Alta, testnet |

## Implemented vs planned

| Item | Status | Where it stands |
|---|---|---|
| AP2 (Agent Payments Protocol) | **Built in AP2 v0.2's shape, not its wire format** | Each payables agent has a capability statement issued by the company's key, and each supplier payment a chain: the agent's intent, AP2's checkout and payment mandates bound to the exact terms, the CFO's passkey. Signed with Purser's hybrid keys, not SD-JWT; Human Present only; off by default per company ([security/agent-attestation.md](security/agent-attestation.md)). `/try/negotiate` still shows a deal in the style of v0.1's intent and cart mandates, for reading only ([`src/negotiate/offers.ts`](../src/negotiate/offers.ts)) |
| A portable mandate the CFO signs (SD-JWT over RFC 9421 HTTP signatures) | **Planned** | An outside agent cannot carry a Purser mandate yet ([roadmap-v2.md](roadmap-v2.md)) |
| Visa Intelligent Commerce Connect, directly | **Planned, access not granted** | A reading of the public documentation and a design; no call made ([visa-icc.md](visa-icc.md)) |
| Real customer money | **Not yet** | After the go-live list and an outside security audit ([go-live.md](go-live.md)) |

## The tests that hold this page

[`test/page-heroes-agentic.test.ts`](../test/page-heroes-agentic.test.ts) checks that the picture is what
[`scripts/page-heroes/agentic.ts`](../scripts/page-heroes/agentic.ts) draws, that the header is the one it builds, and
that every number and name in the picture and the badges is the code's or a record's.
[`test/docs-look.test.ts`](../test/docs-look.test.ts) checks that every link on this page resolves.
