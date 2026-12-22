<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Agent attestation and AP2 mandates

**Each payables agent proves who it is and what it may do; each payment carries a chain of mandates in the shape of the Agent Payments Protocol (AP2) v0.2, ending in the CFO's passkey over the exact terms.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![AP2 v0.2.0 shape, Purser's hybrid signatures, not SD-JWT](https://img.shields.io/badge/AP2-v0.2.0_shape_%C2%B7_not_SD--JWT-46596a?style=flat-square&labelColor=0b1c2c)](#limits)&nbsp;[![Off by default; on is a tightening](https://img.shields.io/badge/mandate_chain-off_by_default-46596a?style=flat-square&labelColor=0b1c2c)](#enforcement)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../../README.md#built-with)

[Sources](#sources) · [Attestation](#agent-attestation) · [Mandates](#the-mandate-chain) · [AP2 mapping](#the-ap2-mapping) · [Checks](#the-checks) · [Enforcement](#enforcement) · [Exposure](#exposure) · [Limits](#limits)

</div>

Since 4 December 2026. Code: [`src/ap2/`](../../src/ap2/) (statements in [`attestation.ts`](../../src/ap2/attestation.ts),
mandates in [`mandates.ts`](../../src/ap2/mandates.ts), the ledger in [`ledger.ts`](../../src/ap2/ledger.ts), the guard in
[`gate.ts`](../../src/ap2/gate.ts)), the CLI [`src/cli/ap2.ts`](../../src/cli/ap2.ts). Tests, refusals first:
[`test/ap2-attestation.test.ts`](../../test/ap2-attestation.test.ts), [`test/ap2-export.test.ts`](../../test/ap2-export.test.ts).
It builds on [agent identity](agent-identity.md) (the hybrid keys) and the approval hash (`terms_sha256`,
[assurance.md](../assurance.md)). Test money only.

## Sources

Read on 4 December 2026, from Google's repository, not from memory:

| What | Where |
|---|---|
| Repository | https://github.com/google-agentic-commerce/AP2 |
| Version followed | **v0.2.0**, tag commit `b4587ac1d055888a73b4b21750973cffba961793` ("Release of V2", 28 April 2026) |
| Read at | `main`, commit `e1ea56db72a6385bce3e5c1112b3a56ce60acb43` (29 April 2026) |
| Files opened | `docs/ap2/specification.md`, `agent_authorization.md`, `payment_mandate.md`, `checkout_mandate.md`, `security_and_privacy_considerations.md`, `docs/glossary.md`, `CHANGELOG.md`, `code/sdk/schemas/ap2/*.json` (payment, open payment, checkout mandates; amount, merchant, payment instrument types), `code/sdk/python/ap2/models/mandate.py` |

**AP2 has moved on.** v0.1 (16 September 2025) had three mandates, Intent, Cart and Payment. v0.2 has two mandate types,
the **Checkout Mandate** (`mandate.checkout.1`) and the **Payment Mandate** (`mandate.payment.1`). Each is either
*open* (constraints, and the agent's key in `cnf`) or *closed* (bound to one transaction), and they are carried as
SD-JWT verifiable credentials. The roles are the Shopping Agent, Credential Provider, Merchant, Merchant Payment Processor
and Trusted Surface. The v0.1 Intent and Cart models remain only in the Python SDK (`mandate.py`). Purser follows v0.2.
What the task called the Intent Mandate is, in v0.2, the Mandate Content the Shopping Agent assembles. What it called the
Cart Mandate is the closed Checkout Mandate.

## Agent attestation

Each of the four payables agents (Reader, Checker, Coder and Payer, [`src/ap/`](../../src/ap/)) has a hybrid identity key
(Ed25519 + ML-DSA-65). This is the agent identity scheme's own key format, `newHybridKeyText`, and each half has its own
secret. Each agent also has a **capability statement** (`purser.agent-attestation/v1`):

| Field | What |
|---|---|
| `tenant` | the company's ledger id |
| `agent` | `reader`, `checker`, `coder` or `payer` |
| `agent_key` | the agent key's public halves, its suite and its `aik2_` id |
| `capabilities` | from `read_document`, `check_invoice`, `code_invoice`, `propose_payment` (and `approve_payment`, which no statement may hold) |
| `tools` | the tools its code hands the model, read from the agent's own tool list (`checkerTools`, `coderTools`, `payerTools`; none for the Reader) |
| `spend` | `null` for the Reader, Checker and Coder. For the Payer: the currencies it may propose in and the most per payment in cents (default: every payable currency, 250,000.00) |
| `model` | the model the runner pins for the role (`PAYER_MODEL`, `CHECKER_MODEL`, `CODER_MODEL`, the reader's `MODELS.act`) |
| `code_digest` | `sha256:` over each of the role's source files and its SHA-256 ([`roles.ts`](../../src/ap2/roles.ts) `codeDigest`) |
| `issuer_key_id`, `issued_at`, `expires_at`, `nonce` | who issued it, and when it holds (30 days by default) |

- **Issued by the company's key, not the agent's own.** The company has an issuer key (hybrid, `npm run ap2 --
  issuer-key`). The ledger keeps only its public halves (`ap2_issuer_keys`). A statement signed by the agent's own key is
  refused (`attestation_self_issued`), and `issueAttestation` refuses to make one.
- **The Payer's statement never grants approval.** `approve_payment` is in the vocabulary only so that it can be refused
  by name: it is refused at issue, and at every check as `attestation_grants_approval`. Approval above the limit is the
  CFO's passkey over the exact terms (invariant 1).
- **The role's ceiling.** A statement may not grant a capability, a tool or a spend scope beyond its role
  (`attestation_beyond_role`). A Reader cannot be given `propose_payment`, the Payer's tools or a spend scope.
- Signed with both legs under the context `purser.agent-attestation/v1` (added to `AGENT_CONTEXT` in
  [`agentIdentitySuite.ts`](../../src/crypto/agentIdentitySuite.ts)).

## The mandate chain

A payment's chain (`purser.ap2-chain/v1`) holds four links, each over the one before:

```mermaid
flowchart LR
  A["Capability statement<br/>signed by the company's issuer key"] --> I["Intent (purser.mandate.intent.1)<br/>signed by the agent's own key"]
  I --> C["Checkout mandate (mandate.checkout.1)<br/>checkout_hash = terms_sha256<br/>signed by the company's issuer key"]
  C --> P["Payment mandate (mandate.payment.1)<br/>transaction_id = checkout_hash<br/>signed by the company's issuer key"]
  P --> U["The CFO's passkey<br/>SHA-256(&quot;purser/approve/v1&quot; ‖ terms_sha256)"]
  classDef purser fill:#5996f9,stroke:#246bdd,color:#ffffff
  classDef ok fill:#10b981,stroke:#047857,color:#111827
  class A,I,C,P purser
  class U ok
```

1. **Intent**, from the agent's proposal. When the Payer's plan is filed ([`src/payouts/plan.ts`](../../src/payouts/plan.ts)),
   the agent signs its intent with its own key: the proposal, the payee, the amount in cents, the model that decided
   (from the proposal's origin), its statement's id, and the transaction id. The intent authorizes nothing. It says
   which attested agent proposed what.
2. **Checkout mandate**, from the checked proposal. It holds `checkout_terms`, the canonical terms (RFC 8785), and
   `checkout_hash` = base64url(SHA-256(`checkout_terms`)). These are **the same 32 bytes as `terms_sha256`**. Signed by
   the company's issuer key: Purser's code checked the proposal and produced the mandate.
3. **Payment mandate.** `transaction_id` = `checkout_hash`. The payee, `payment_amount` and `payment_instrument` are each
   a function of the terms (`paymentFields`), so a verifier recomputes them and refuses a mandate that differs by one cent.
4. **The CFO's authorization** (`user_authorizations`): the stored passkey assertion over
   SHA-256("purser/approve/v1" ‖ `terms_sha256`), with the passkey as enrolment pinned it. This is AP2's user signature
   on the closed mandates. The passkey signs the terms hash, the checkout hash is that hash, and every payment field
   follows from the terms. So the passkey binds exactly these mandates. **No agent signature takes its place**
   (`user_authorization_not_passkey`).

The chain is filed only when the runner holds the agent's key and the issuer's key (`holdAp2Key`, or the key files the
CLI writes). Otherwise nothing is filed. A payment without a chain is refused only where the company requires one.

## The AP2 mapping

| AP2 v0.2 | Purser |
|---|---|
| Shopping Agent | the payables agent that proposes (the Payer; its intent is signed with its own key) |
| Trusted Surface (MUST be non-agentic) | Purser's approval page and the passkey ceremony. Deterministic code, no model |
| User | the CFO |
| User Credential / "a directly trusted user key ... such as a passkey" | the CFO's approval passkey, as enrolled (sealed, key-logged) |
| Trusted Agent Provider's signing key | the company's issuer key: it signs capability statements and the checkout and payment mandates |
| Merchant | the supplier (the payee) |
| Credential Provider, Merchant Payment Processor | Purser's execution guard and the rail (the Airwallex sandbox, the Alta testnet) |
| Mandate Content assembled by the agent (v0.1 IntentMandate) | the intent, `purser.mandate.intent.1` (a collision-resistant name, as AP2 allows for new types) |
| Closed Checkout Mandate `mandate.checkout.1` | `checkout` |
| `checkout_jwt` (merchant-signed JWT) | `checkout_terms`: the canonical terms. No merchant signs them |
| `checkout_hash` | base64url(SHA-256(`checkout_terms`)) = `terms_sha256` |
| Closed Payment Mandate `mandate.payment.1` | `payment` |
| `transaction_id` | `checkout_hash` |
| `payee` {id, name} | supplier_payment: `beneficiary_id`, `beneficiary_name`. invoice_payment: `beneficiary_id` or `vendor:<vendor>`, `vendor`. bank_file_payment: the creditor's id and name |
| `payment_amount` {amount, currency} | the terms' amount in integer cents, and the terms' currency |
| `payment_instrument` {id, type, description} | {the terms' kind, `purser.rail_payout`, "<method> payout"} |
| `iat`, `exp` | the filing time, the terms' `expires_at` |
| `cnf` (the agent's key, open mandates) | `agent_key` in the capability statement |
| Open mandates and their constraints (Human Not Present) | the agent passport ([agent-passport.md](agent-passport.md)): the CFO's limits as constraints, the agent's key as `cnf`, the CFO's passkey as the user's authorization; `ap2OpenMandateView` (`src/agentpass/ap2View.ts`; A2A skill `agent_ap2_mandate`) gives Purser's view in AP2's terms (not the wire format) |
| Mandate Receipt | for a passport spend: the paying company's agent receipt (`purser.agent-receipt/v1`, `GET /v1/agents/receipts`); for the Human Present chain: the audit rows `ap2.mandate_chain_filed` and `ap2.mandate_chain_refused` |
| SD-JWT VC with ES256 | Purser's hybrid signature (Ed25519 + ML-DSA, both must verify), the agent identity scheme's bytes under the context `purser.ap2-mandate/v1` |

## The checks

`verifyMandateChain` checks in this order. The first refusal ends the check:

| Check | Refusal |
|---|---|
| The file parses strictly (zod, every unknown field refused: invoice text, memos and model output are data) | `ap2_malformed` |
| The chain, each mandate and the issuer's key are this company's | `ap2_wrong_tenant` |
| One proposal throughout, and the payment's own | `ap2_wrong_proposal` |
| The issuer is the company's issuer key (pinned; offline without `--trust-issuer`: NOT CHECKED) | `ap2_untrusted_issuer` |
| The statement: shape, company, not self-issued, issuer trusted, signature, hybrid where required, the switch, valid now, within the role, no approval, the code running here | `attestation_*` (`malformed`, `wrong_tenant`, `self_issued`, `untrusted_issuer`, `bad_signature`, `classical_only`, `crypto_switch`, `not_yet_valid`, `expired`, `beyond_role`, `grants_approval`, `code_changed`); in the ledger also `attestation_revoked` |
| The intent is the attested agent's, signed by its key | `intent_wrong_agent`, `ap2_bad_signature` |
| The agent was granted `propose_payment` (a Reader acting as the Payer is refused here) | `capability_not_granted` |
| The model that decided is the one pinned | `model_not_pinned` |
| The amount is within the agent's spend scope | `spend_scope` |
| The checkout: signed by the issuer, `checkout_hash` over `checkout_terms`, the payment's own terms hash, the intent's | `checkout_hash_mismatch`, `terms_mismatch`, `intent_mismatch` |
| The payment: signed by the issuer, `transaction_id`, every field the terms' own (one cent changed is refused), the intent's payee and amount, the terms' expiry, not expired | `payment_mismatch`, `intent_mismatch`, `mandate_expired` |
| The CFO: present where required, a passkey (never an agent's signature), an enrolled one, valid over the terms | `user_authorization_missing`, `user_authorization_not_passkey`, `user_authorization_untrusted`, `user_authorization_invalid` |

Every signature is checked with [`src/ap2/sign.ts`](../../src/ap2/sign.ts). The crypto-agility switch is asked about
the key's suite first (`agent-suite`, added to [`cryptoAgility.ts`](../../src/config/cryptoAgility.ts)). Then
classical-only keys are refused where hybrid is required: offline by default, and in the ledger once the company
`require-hybrid`s its agents. Then the key id is checked against its halves, then both legs. A stripped ML-DSA leg is
refused, never passed on Ed25519 alone.

## Enforcement

The policy key is `approval.mandate_chain`, `off` (the default) or `on`, set per company in the ledger's settings
([`setting.ts`](../../src/ap2/setting.ts)). With it on, the execution guard (`beginExecution` in
[`approvals.ts`](../../src/policy/approvals.ts)) runs no supplier payment whose chain does not verify **in full**: the
issuer pinned to the company's current key, the CFO's passkeys pinned to the enrolled ones, the stored terms and hash,
the code running here. It asks inside its write lock, after the passkey signature, the payee check, the second channel
and the cooling-off, and before any transfer. Policy changes (the emergency stop, a pause) are never held for a chain.

- **On is a tightening; off is a loosening.** `loosens()` ([`loosens.ts`](../../src/policy/loosens.ts)) treats on → off
  (or anything unreadable) as a loosening: proposed on the runner and approved with the passkey, like the other
  controls. Without this rule, the generic `approval.*` rule would have read "on" → "off" as not loosening.
- **Fail closed where the code is not loaded.** The chain's code registers itself through a hook
  ([`hook.ts`](../../src/ap2/hook.ts)), loaded by the runner's ledger opener. Purser Cloud's engine does not load it, so
  its Worker bundle is unchanged. A company that turns the switch on there has every payment refused, never passed.
- **Payments approved within the limit are refused while it is on.** They have no passkey authorization: that is AP2's
  Human Not Present mode, which is not built.

## Exposure

- **The proof bundle.** A bundle made for a payment with a chain carries it (`ap2`, read with SQL only,
  [`store.ts`](../../src/ap2/store.ts)), and Purser's signature covers it when the engine signs the bundle. `npm run verify-bundle -- <file>
  --trust-issuer <key id>` checks the chain as of the bundle's `made_at`, with the bundle's own passkey pinned. The
  /verify page shows the bundle's other checks, but not the chain: ML-DSA is not in WebCrypto.
- **The CLI.** `npm run ap2 -- verify <file> --tenant <id> --trust-issuer <key id> --trust-passkey <credential id>`
  takes a chain or a proof bundle. It exits 0 only when every check passed and everything was pinned. With nothing
  pinned it says NOT FULLY CHECKED. `export <proposal>`, `check <proposal>` (as the guard checks it), `issuer-key`,
  `attest <agent|all>` and `revoke <agent> "<reason>"` work on this ledger. Private keys go to key files (mode 0600)
  under `KIT11_KEYS_DIR`, and only their paths are printed.
- **Purser Cloud API: not added.** The engine does not load the signing code (see above), so it neither issues nor
  checks chains, and a read-only route would serve nothing. The pattern for one is small when the engine does
  (`dossier` in `cloud/src/engine/routes.ts`, scoped to the company by `CloudEnv.engine(tenantId)`).

The CBOM ([cbom.cdx.json](cbom.cdx.json)) names the new uses under SHA-256, Ed25519, ML-DSA-65 and ML-DSA-87.

## Limits

- **Not AP2's wire format.** The mandates follow AP2 v0.2's types and field names. They are not SD-JWT VCs: no ES256, no
  selective disclosure, no key-binding JWT, no `sd_hash`. They are signed with Purser's hybrid scheme, because no
  second signature format is added. An AP2 verifier cannot read them as they are. The mapping above is what a
  converter would follow.
- **No merchant signature.** AP2's `checkout_jwt` is signed by the merchant. Purser's suppliers sign nothing, so
  `checkout_terms` is Purser's own canonical terms. AP2 asks for a non-deterministic signature, or a salt, so that a
  `checkout_hash` cannot be guessed. Purser's terms carry a proposal id, an expiry and the bank details. They are not
  secret: the proof bundle already holds them.
- **Human Present here; Human Not Present through the agent passport.** This chain is for payments the CFO signs. AP2's
  Human Not Present mode (open mandates, constraints, `cnf`, receipts) maps to the agent passport and its receipts
  ([agent-passport.md](agent-passport.md)), in Purser's signature scheme, not as SD-JWTs. A payment Purser pays alone within the CFO's limit has no chain that verifies.
- **Amounts in cents for every currency.** Purser's terms write two decimals everywhere, so `payment_amount` is in
  cents. For a zero- or three-decimal currency (JPY, KWD), that differs from ISO 4217's minor unit.
- **Only the supplier payment path files chains** (`src/payouts/plan.ts`). The Reader, Checker and Coder are attested,
  and their statements are checked, but they file no intent: they propose no payment. An invoice payment made another
  way has a chain only if one is filed for it (`fileMandateChain`).
- **The agent API's request signatures do not ask the new `agent-suite` switch yet** (`src/policy/agentIdentity.ts`).
  The switch covers statements and mandates only.
- **The code digest is of this checkout's source files.** It says which code a statement was issued for, and the guard
  refuses when the code here differs. It is not a remote attestation of a running process.
