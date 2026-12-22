<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Architecture

**How Purser is built: the layers a payment crosses, where each part runs, where the data lives, and the road to production.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Runs on: Cloudflare Workers and a Node runner](https://img.shields.io/badge/runs_on-Cloudflare_Workers_%C2%B7_a_Node_runner-007f78?style=flat-square&labelColor=0b1c2c)](#where-it-runs)&nbsp;[![TypeScript: strict](https://img.shields.io/badge/TypeScript-strict-007f78?style=flat-square&labelColor=0b1c2c)](../CONTRIBUTING.md#coding-style)&nbsp;[![Airwallex: sandbox](https://img.shields.io/badge/Airwallex-sandbox-46596a?style=flat-square&labelColor=0b1c2c)](airwallex.md)&nbsp;[![Alta (formerly Metal): testnet](https://img.shields.io/badge/Alta_%28formerly_Metal%29-testnet-46596a?style=flat-square&labelColor=0b1c2c)](metal-award.md)&nbsp;[![Claude: Anthropic API](https://img.shields.io/badge/Claude-Anthropic_API-46596a?style=flat-square&labelColor=0b1c2c)](claude.md)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../README.md#built-with)

[At a glance](#at-a-glance) · [One payment](#one-payments-life) · [Where it runs](#where-it-runs) · [Data](#where-the-data-lives) · [Security](#security) · [The backend today](#agentic-banking-backend-what-it-is-now-and-the-road-to-production) · [Code map](#code-map) · [Tooling](#tooling-used)

</div>

> [!NOTE]
> **"Now" is in the code on this branch.** Every part below runs on test money: the Airwallex sandbox, Alta (formerly
> Metal) testnet, Visa via Airwallex's Airi (sandbox). What production would add is said per question, in
> [the backend table](#agentic-banking-backend-what-it-is-now-and-the-road-to-production). Back to the [README](../README.md).

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/anim/architecture-live-dark.svg"><img src="assets/anim/architecture-live-light.svg" alt="Animated system map, from the /try proof files of 15 Nov 2026: invoice BTX-2026-21 from Bergtex Textil GmbH, EUR 1,850.00, comes in by e-mail, upload or your AI over MCP; Claude agents (Reader, Checker, Payer) propose; Purser's policy hashes the exact terms; the CFO's passkey signs that hash with Face ID; a confirmation goes out on a second channel, with a cancel window if one is set; the execution guard re-checks the hash; the Airwallex sandbox pays; every step is a row of the hash-chained audit log, an Ed25519 checkpoint signs its head and the customer's webhook keeps a copy. The same signature with EUR 1,850.01 is refused: nothing sent. Test money only." width="100%"></picture>

<sub>The whole system, live: drawn by `npm run visuals` (scripts/docs-anim.ts) from the /try proof files, [proof/try-paid.json](proof/try-paid.json) and [try-refused.json](proof/try-refused.json); every card names its code. It stops moving for a reader who asks for reduced motion.</sub>

## At a glance

AI agents propose; they never hold a key or approve. Three layers that do not trust each other can each stop a payment:
Purser's checks in code, the CFO's passkey over the exact terms above a limit, and the rail's own controls. The
execution guard sits between the approval and the money: what is sent must hash to what was signed.

```mermaid
flowchart LR
  subgraph AG["AI agents · propose only"]
    A1["Purser's agents<br/>src/agents/"]
    A2["Your AI over MCP<br/>read and propose only"]
  end
  subgraph PU["Purser · code the agents cannot change"]
    P1["Policy and terms<br/>limits, payee, duplicates;<br/>the exact terms, hashed<br/>src/policy/, src/lib/terms.ts"]
    P2["Passkey approval<br/>the CFO signs the SHA-256<br/>of the exact terms<br/>src/passkey/"]
    P3{"Execution guard<br/>sent hash = signed hash?<br/>src/policy/hashFirst.ts,<br/>beginExecution"}
    P4["Executors<br/>the only code that moves money<br/>src/executors/"]
  end
  subgraph RA["Rails · their own limits · test money"]
    R1["Airwallex sandbox"]
    R2["Alta testnet"]
    R3["Visa via Airi, sandbox"]
  end
  A1 & A2 --> P1
  P1 -- "within the limits" --> P3
  P1 -- "above a limit" --> P2 --> P3
  P3 -- "yes" --> P4 --> R1 & R2 & R3
  P3 -- "one cent changed" --> X["Refused<br/>nothing paid"]
  P4 --> L[("Hash-chained audit log<br/>head anchored on Alta testnet")]
  classDef purser fill:#246bdd,stroke:#89b5fc,color:#fff
  classDef agent fill:#356fcd,stroke:#89b5fc,color:#fff
  classDef refused fill:#be123c,stroke:#fb7185,color:#fff
  classDef testmoney fill:#b45309,stroke:#fbbf24,color:#fff
  classDef proof fill:#334155,stroke:#94a3b8,color:#fff
  class A1,A2 agent
  class P1,P2,P3,P4 purser
  class R1,R2,R3 testmoney
  class X refused
  class L proof
```

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/architecture-wide-dark.svg"><img src="assets/architecture-wide-light.svg" alt="AI agents propose; three layers that do not trust each other can each stop a payment: Purser's checks in code, the CFO's Face ID over the exact terms above a limit, the rail's own controls; then the ledger. Sandbox and testnet runs, test money." width="100%"></picture>

## One payment's life

One recorded walk through /try (21 November 2026), stage by stage, and the same signature sent with one cent more.

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/anim/payment-life-dark.svg"><img src="assets/anim/payment-life-light.svg" alt="One payment's life, from the recorded /try walk of 21 Nov 2026: invoice BTX-2026-21 from Bergtex Textil GmbH, EUR 1,850.00. Proposed: Claude reads the invoice. Checked: three checks pass in Purser's code; above the agent's EUR 500.00 limit the CFO signs. Signed: the CFO's passkey signs the SHA-256 of the exact terms. The execution guard checks that the hash sent is the hash signed. Executed: the Airwallex sandbox payout, PAID. The same signature sent with EUR 1,850.01 is refused at the execution guard: nothing paid. Test money only." width="100%"></picture>

<sub>Drawn by `npm run visuals` (scripts/docs-anim.ts) from the walk's record, [runs/2026-11-21-phone-try/run-1.json](runs/2026-11-21-phone-try/run-1.json); it stops moving for a reader who asks for reduced motion. The proof files of a /try payment: [proof/README.md](proof/README.md).</sub>

## Where it runs

One engine, two hosts. The **runner** (Node, `npm run up`) runs it for the live sandbox and testnet runs, with the keys.
**Purser Cloud** runs the same engine (`src/engine/host.ts`) in a Durable Object per company, behind the console, the
API and the MCP server. The **site Worker** serves the pages and the relay between the runner and the CFO's phone.

```mermaid
flowchart LR
  U["Browser or phone"] --> K
  F["CFO's phone<br/>passkey"] <--> RO
  subgraph K["Worker kit11 · worker/"]
    S["Site: Home, Try, Proof, /security<br/>the hands-on demo"]
    RO["Durable Object RelayObject<br/>the relay: proposals, approvals"]
  end
  RN["Runner · Node, src/cli<br/>the live runs"] <--> RO
  K -- "service binding TRY_ENGINE" --> API
  subgraph C["Worker purser-try · cloud/"]
    API["Console and API"]
    MCP["/mcp · MCP server<br/>read, propose only"]
    E["Durable Object CompanyEngine<br/>one per company"]
    D[("D1 database")]
  end
  AI["Your AI · any MCP client"] --> MCP
  API & MCP --> E --> D
  RN --> AW["Airwallex sandbox"] & M["Alta testnet"] & V["Airi · Visa Intelligent Commerce"]
  S -- "FX quote, read-only" --> AW
  S & E --> CL["Claude · Anthropic API"]
```

| Part | Runs on | Can it move money? |
|---|---|---|
| Runner (`src/cli`, `npm run up`) | Node, one process, one machine | Yes, through the executors, with the sandbox and testnet keys |
| Site Worker `kit11` (`worker/`) | Cloudflare Workers; the relay is the `RelayObject` Durable Object | No: it queues proposals and approvals, and can refuse but never approve or pay |
| Purser Cloud `purser-try` (`cloud/`) | Cloudflare Workers; one `CompanyEngine` Durable Object per company; D1 | Test money only: a stand-in bank; on /try, the same signed payment also goes to the Airwallex sandbox as one transfer, through the site Worker (`AwxFx`), when that switch is on |
| MCP server (`/mcp`, in `cloud/`) | the same Worker | No: read and propose only; no tool can approve or pay |

## Where the data lives

| Store | Where | What it holds |
|---|---|---|
| The runner's ledger | one SQLite file (`src/db/schema.sql`) | proposals, approvals, holds, the step log (`money_steps`), the books and the hash-chained audit log |
| A company's engine | its `CompanyEngine` Durable Object's own SQLite (`src/db/doSql.ts`) | the same schema as a runner's ledger, and the company's documents |
| The relay | the `RelayObject` Durable Object's SQLite (`worker/`) | what the runner pushes and what the phone submits |
| The cloud's read model | D1; R2 where configured (the /try deployment has none and keeps the archive in D1) | what the console shows, the archive, the latest signed audit checkpoint |
| The audit anchor | Alta testnet | the audit log's head, so an edited log no longer matches |

## Security

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/anim/defence-layers-dark.svg"><img src="assets/anim/defence-layers-light.svg" alt="Six layers that do not trust each other, as rings around the money: L1 the agent (the model): trusted by nothing; L2 Purser's own checks (Purser's code): 16 stopped; L3 the CFO's signature (the CFO's device): 21 stopped; L4 four eyes (a second person): 5 stopped; L5 the rail's own controls (the rail): 8 stopped; L6 the record and the stop (the record): 5 stopped. 55 attacks run, 55 stopped, money moved in 0 (docs/zero-trust/report.json, 10 Dec 2026). Test money only." width="100%"></picture>

<sub>Drawn from [zero-trust/report.json](zero-trust/report.json); the layers and every attack: [docs/zero-trust.md](zero-trust.md).</sub>

The threat model, the attacks and what stops each one, the limits on every outside call, the least-privilege Airwallex
key and the accepted risks: [docs/security.md](security.md). `test/adversarial.test.ts` names each attack (overspend;
forged, replayed or late approval; changed terms; double payment; tampered log; invoice fraud; injection; a key reaching
a model) and proves it fails safely; CI runs it on every push, with gitleaks on every pushed and pull-request commit.

## Agentic banking backend: what it is now, and the road to production

Purser moves money for AI agents, so its backend is held to a bank's questions: can two agents overspend together, what
happens when the process dies mid-payment, which rule held, who is acting, who notices when something is wrong. Per
question: what the hackathon build does now (with the code and the test), what it does not, and what production needs.

### The shape today

One **runner** holds the ledger (one SQLite file), the agents, the executors and the keys. The **relay** on Cloudflare
is its public face: the dashboard, the CFO's phone pages and Airwallex's webhooks reach it. Money moves on two rails:
Alta testnet (agent mandates, `mandate pull`, x402) and the Airwallex sandbox (FX, SWIFT payouts, Issuing cards). Every
decision is a row in the hash-chained audit log; `npm run verify` re-checks it against the chain and Airwallex.

Each money action is a state machine, and every outside call a step written before and after it (the row "Crash in the
middle of a payment" below):

```mermaid
stateDiagram-v2
  direction LR
  [*] --> proposed
  proposed --> approved
  approved --> executing
  executing --> settled
  executing --> failed
  executing --> cancelled
  note right of executing
    each outside call a step in money_steps,
    STARTED with its idempotency key, then DONE
  end note
```

| Question | Now (hackathon) | Not now | Production path |
|---|---|---|---|
| **Concurrency: can agents together pass a limit?** | No. Every Alta payment reserves its amount first, in one exclusive SQLite transaction that checks the CFO policy cap, the mandate cap and budget, the agents' shared 20.00 total and the speed limits together (`src/policy/holds.ts`). Card limits are enforced by Airwallex itself, atomically; a card hold records the authorisation under way. `test/holds-concurrency.test.ts`: 128 reservations from 8 processes at once, no limit crossed. | One database file, so one machine. | The same reserve-then-settle logic on Postgres: a budget row per agent and per tenant locked with `SELECT … FOR UPDATE` (or SERIALIZABLE with retry), holds as rows with a partial unique index. |
| **Available money** | One definition everywhere: limit or balance − paid − pending − held (`src/policy/available.ts`): the dashboard, the sweep, the euro bill, the invoice executor (which also counts other euro payouts written but not yet at Airwallex) and the agent API. Property test over random sequences (`test/property-available.test.ts`). | Pending card clearing (authorised but not yet settled at Airwallex) is not modelled separately from approved spend. | Ledger balances per account in double entry with available/pending/held buckets, closed daily against the bank. |
| **Crash in the middle of a payment** | Each money action is a state machine (proposed → approved → executing (step n) → settled / failed / cancelled). Every outside call is a step in `money_steps`, written STARTED with its idempotency key before the call and DONE after (an outbox). On start the runner releases or settles holds and resumes every action left executing; a started step is looked up by its key (an Airwallex conversion or transfer by request_id, an Alta pull by payment id), never resent blind (`src/policy/saga.ts`). `test/chaos-kill.test.ts` SIGKILLs a worker after the quote, around the conversion, the transfer and its settlement, inside a refund batch and inside a sweep: each time a fresh process finishes the action, Airwallex and the chain saw every payment once, and the ledger reconciles. | No separate queue or worker pool: the runner executes in-process, one action at a time per proposal. No general backoff or dead-letter queue: only Airwallex's `fee_unknown` and `unconfigured_client_fee` payout refusals are retried (after 15, 30, 60, 90 and 120 s, same request_id, `FEE_RETRY` in `src/executors/invoicePayment.ts`). Any other error ends the action FAILED for a person to look at (a payout whose outcome is unknown stays SUBMITTING until the reconciliation looks it up by request_id); an action left executing by a crash raises the `action_stuck` alarm until a restart resumes it. An approved action refused before it begins (the EUR floor, a hold) is recorded (`execution.blocked`), shown as BLOCKED_NEEDS_REVIEW and raises `approved_blocked`; a restart does not retry it (`src/policy/blocked.ts`). | Transactional outbox table → a queue (SQS, Pub/Sub or Kafka) → stateless idempotent workers; per-step retry with backoff; dead-letter queue with an alarm and a person to resolve it. |
| **Which rule held?** | Every distinct CFO policy is a numbered version stored whole with its hash (`src/policy/versions.ts`). Each proposal, approval and hold records the version it was made under; the audit log records what changed between versions; `npm run verify` shows the version behind every approval and fails if a stored version no longer hashes to itself. | Only the CFO policy is versioned; the code's own constants (`src/config/policy.ts`) are versioned by git, not in the ledger. | The same, with policies as signed documents (the CFO's passkey signs each version) and the code release recorded with each decision. |
| **Who is acting?** | Each agent is a principal with scoped capabilities: tools, rails, currencies and kinds of payee (`src/policy/principals.ts`). Every payment path asks it first; the agent API checks the tool and the agent's current key. A principal can be revoked at once (its card freezes at the next sync; the others carry on), can expire (only sooner without the CFO), and an outside agent's key can be rotated (0600 key file, hash only in the ledger). `test/principals.test.ts`, red team attack `revoked-agent`. `npm run principals`. | The internal agents share the runner's process and keys directory: their identity separates what they may do, not where their keys live. Reinstating a revoked agent is not built (it would be a loosening, for the CFO's Face ID). | Workload identity per agent (SPIFFE, or OAuth 2 client credentials with short-lived tokens) and a signing key per agent in a KMS whose policy only that identity can use. |
| **Keys** | The Alta account and mandate keys are files in a private keys repository, read by the `metal-agent` CLI; the Airwallex key and the relay token are environment variables; nothing secret reaches git, a log or a model (secret scan before every commit, redaction of every logged line, `docs/security.md`). The CFO's approval key is a passkey on the phone: the private key never leaves its secure element. | No KMS or HSM. A person with the runner machine has the agents' keys. | Agent signing keys in a KMS or HSM (AWS KMS / CloudHSM, Google Cloud KMS), never on disk; or MPC wallets; key use logged by the KMS; rotation on a schedule. The passkey approval stays as it is. |
| **Ledger and audit** | SQLite with exclusive write transactions; an append-only, hash-chained audit log (`src/audit/log.ts`); verify re-derives the chain and checks it against anchors (a row's number and hash printed earlier in audit reports and run logs). | One file, backed up by copying. | Postgres with point-in-time recovery; the audit log in append-only (WORM) storage, its head anchored somewhere outside (on chain, or a timestamping service) on a schedule. |
| **High availability** | The relay is on Cloudflare's network. The runner is one process; `npm run up` restarts it after a crash, and it resumes from the step log. While it is down nothing executes; the phone's submissions wait at the relay. | No second runner; the runner is a single point of failure (honestly: by design for a demo on one laptop). | Two or more runners in different zones with one leader (a Postgres advisory lock), or stateless queue consumers; multi-zone database. |
| **Multi-tenant** | One company per ledger (Northwind Outdoor); a fresh world is a fresh ledger file and its own keys folder. | No tenant id, no isolation between companies inside one database. | A tenant id on every row with row-level security, per-tenant KMS keys, per-tenant policy versions, and isolation tests. |
| **Monitoring and alarms** | `src/ops/health.ts`: alarms for the emergency stop, a speed-limit stop, a reconciliation difference or a reconciliation that stopped, an action executing over ten minutes, and a hold open over an hour; metrics (approvals waiting, actions executing, holds, stops, policy version, revoked principals). The runner logs each alarm when raised and cleared. The relay's `/health/live` answers 503 while any alarm stands, or when the runner has not synced for two minutes (`runner_down`), with codes only, no amounts or names; its public `/health` is the same while a live run is expected and says "Recorded demo · the live runner runs during live runs" (200) between live runs. Locally `/health` and Prometheus `/metrics`. `test/health.test.ts`. | No pager is connected: an uptime monitor still has to be pointed at `/health/live`, and nothing posts to Slack or sends a message (that needs Max's go). No tracing. | Prometheus and Alertmanager (or a hosted equivalent) paging on-call; SLOs on approval and payment latency; OpenTelemetry traces across runner, relay and the outside calls; logs shipped with the same redaction. |
| **Approvals: delegation and escalation** | One CFO with a passkey; above a set amount, four eyes (a second person's passkey, E1). Each proposal has a time limit and expires (nothing is paid); Opus advises, code checks, the person decides. When Opus advises rejecting, approving needs a deliberate second step. | No delegation (a deputy while the CFO is away), no escalation chain on timeout, no out-of-office. An expired proposal is made again, not escalated. | Approval rules per amount and kind with roles; time-bound delegation signed by the delegator's passkey; escalation to the next approver before a deadline; all of it versioned with the policy. |
| **Reconciliation** | A light reconciliation, run by the runner, checks every money movement against the system that moved it, by id and amount: Airwallex transfers, card transactions both ways, and each Alta sale, purchase, refund and sweep against its on-chain receipt. Every difference is an alarm (`src/finance/reconcile.ts`). | Not continuous; no formal period close. | Continuous three-way reconciliation (ledger, bank, chain) with a daily close and sign-off. |

What stays test money: Alta testnet and the Airwallex sandbox (deposits from the sweep are simulated, labelled so).
The compliance view is [docs/compliance.md](compliance.md); the threat model [docs/security.md](security.md).

## Code map

| Part | Where |
|---|---|
| Money and approval hash | `src/lib/money.ts`, `src/lib/terms.ts` |
| Policy and approvals (CFO policy: `src/policy/rules.ts`, `src/executors/policyChange.ts`) | `src/config/policy.ts`, `src/policy/` |
| Ledger and audit log | `src/db/schema.sql`, `src/audit/log.ts` |
| x402 seller and supplier | `src/servers/seller.ts`, `src/servers/supplier.ts` |
| Agents | `src/agents/` (sourcing, customer, treasury, disputes, sweep, invoice, euro bill) |
| Executors (the only code that moves money) | `src/executors/` |
| Alta | `src/metal/` (metal-agent CLI wrapper, mandate loading, x402 payments, chain reads, clearing) |
| Airwallex | `src/airwallex/` (client, port, REST adapter, Issuing, webhooks); fakes for tests in `test/fakes/` |
| Company cards | `src/policy/cards.ts` (issue, sync, record), `src/agents/cardBuyer.ts`, `src/policy/cardHooks.ts`, `src/cli/cards.ts` |
| Claude | `src/claude/` |
| Local page that only rejects (laptop, typed hash prefix) | `src/servers/approvals.ts` |
| Passkeys (enrolment, verification, offline re-check) | `src/passkey/` |
| Phone pages (approve, enrol) | `src/approve/` |
| Relay: runner side, Worker | `src/relay/`, `worker/` |
| Dashboard (read-only) | `src/dashboard/snapshot.ts`, `src/dashboard/page.html`, `src/servers/dashboard.ts` |
| Month simulation and replay | `src/sim/month.ts`, `src/dashboard/month.html` |
| Holds, availability, step log, policy versions, principals | `src/policy/holds.ts`, `src/policy/available.ts`, `src/policy/saga.ts`, `src/policy/versions.ts`, `src/policy/principals.ts` |
| Monitoring | `src/ops/health.ts`, `src/ops/publicHealth.ts` |

## Tooling used

- **Alta:** `@metalntwx/metal-agent` 0.3.3 (account create, mandate credential create, bind, replace, pull,
  status, verify), `@metalntwx/metal-pay` 0.3.4 (mandate payment client, `requireSignedOffer`, `signedOfferOf`,
  `verifyMandatePayment`, `jcs`, `hashCredential`), `@metalntwx/metal-ts` 0.3.2, x402 `exact` through Alta's
  facilitator, `/settlements`, `consensus_status` for finality.
- **Airwallex sandbox REST:** login, balances, global accounts, deposit simulation, deposits, FX quotes and
  conversions, beneficiaries (validate, create), transfers (create, list by request_id, retrieve), transfer
  simulation.
- **Anthropic:** `@anthropic-ai/sdk` 1.3.0, structured outputs, server-side fallbacks.
- **Passkeys and hosting:** `@simplewebauthn/server` 14.0.3 (runner side), WebAuthn in the browser, Cloudflare
  Workers with a SQLite Durable Object, `wrangler` 4.155.0 (in `worker/`).

## Built with Claude

Written with Claude (Anthropic) as the developer, directed and reviewed by Max Geurtsen.

## Licence

MIT ([LICENSE](../LICENSE)).
