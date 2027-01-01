<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Purser documentation

**Every Purser document, grouped by what you need it for; test money only throughout.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Tests: from assets/test-summary.json](assets/badges/tests~2C_last_full_run-15726_passing-007f78.svg)](assets/test-summary.json)&nbsp;[![Coverage: from badges/coverage.json](assets/badges/coverage~2C_run_on_a005340a-93.3~25_statements_~C2~B7_84.4~25_branches-007f78.svg)](evidence/coverage.md)&nbsp;[![Dafny: from badges/dafny.json](assets/badges/Dafny-186_verified~2C_0_errors-007f78.svg)](evidence/formal-proofs.md)&nbsp;[![Tamper matrix: from badges/tamper-matrix.json](assets/badges/tamper_matrix-894~2F894_refused-007f78.svg)](evidence/tamper-matrix.md)&nbsp;[![Airwallex: sandbox](assets/badges/Airwallex-sandbox-46596a.svg)](airwallex.md)&nbsp;[![Alta (formerly Metal): testnet](assets/badges/Alta_~28formerly_Metal~29-testnet-46596a.svg)](metal-award.md)&nbsp;[![Test money only](assets/badges/money-test_only-46596a.svg)](../README.md#built-with)

[Start here](#start-here) · [Pick your path](#pick-your-path) · [Contents](#contents) · [Product](#product) · [Security & compliance](#security--compliance) · [Evidence & runs](#evidence--runs) · [Operations](#operations) · [Contributing](#contributing) · [History](#history)

</div>

| At a glance | Record |
|---|---|
| **15,726 tests passing**, 0 failed, in the last full run of the suite, on commit `1e5e7c80` (coverage is a separate run: [evidence/coverage.md](evidence/coverage.md)) | [assets/test-summary.json](assets/test-summary.json) |
| **40 live runs**, the last on 26 Nov 2026 | [runs/README.md](runs/README.md) |
| **262 checks passed**, 3 could not run here, 0 failed | [evidence/verification-2026-11-20.md](evidence/verification-2026-11-20.md) |
| **53 of 53** red-team attacks stopped, 0 caught afterwards (full re-run of 21 Dec, a test world, not held out) | [redteam/rerun-2026-12-21.md](redteam/rerun-2026-12-21.md) |

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/architecture-wide-dark.svg"><img src="assets/architecture-wide-light.svg" alt="AI agents propose; three layers that do not trust each other can each stop a payment: Purser's checks in code, the CFO's Face ID over the exact terms above a limit, the rail's own controls; then the ledger. Sandbox and testnet runs, test money." width="100%"></picture>

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/anim/payment-life-dark.svg"><img src="assets/anim/payment-life-light.svg" alt="One payment's life, from the recorded /try walk of 21 Nov 2026: invoice BTX-2026-21 from Bergtex Textil GmbH, EUR 1,850.00. Proposed: Claude reads the invoice. Checked: three checks pass in Purser's code; above the agent's EUR 500.00 limit the CFO signs. Signed: the CFO's passkey signs the SHA-256 of the exact terms. The execution guard checks that the hash sent is the hash signed. Executed: the Airwallex sandbox payout, PAID. The same signature sent with EUR 1,850.01 is refused at the execution guard: nothing paid. Test money only." width="100%"></picture>

## Start here

Read these five first, in this order:

1. [how-it-works.md](how-it-works.md): what Purser does, one payment from end to end, and the code in five files.
2. [architecture.md](architecture.md): the layers a payment crosses, where each part runs, where the data lives.
3. [assurance.md](assurance.md): each promise about money, the function that keeps it, its tests.
4. [runs/README.md](runs/README.md): every live run, newest first, with its ids and what was simulated; generated from the records.
5. [claims.md](claims.md): every number and factual claim, with where it comes from.

### Pick your path

Or read only the path for who you are. Test money throughout: the Airwallex sandbox, the Alta (formerly Metal) testnet, Airi's test card.

**Judges, in 3 minutes**

- [JUDGES.md](../JUDGES.md): one page: the 2-minute path, what is real and what is sandbox, how to verify, the honest limits.
- [kit11.md](kit11.md): the Starter Kit 11 brief's flow as Purser ran it live once, on 3 November, an id for every step.
- [in-depth.md](in-depth.md): every run with its ids, where each judging criterion is proven, what is real and what is mock.
- [Verify it yourself in 3 commands](../README.md#verify-it-yourself-in-3-commands): the README's quick start, offline after `npm ci`, no keys.
- The run the headline numbers come from: [3 November](runs/2026-11-03-main-run.md), the one the site replays.

**Pilot companies and CFOs**

- [pilot/guide.md](pilot/guide.md): the pilot, step by step ([in Dutch, one page](pilot/gids-proefmaand.md)); [pilot/sandbox.md](pilot/sandbox.md): the sandbox, test money and real checks; [pilot/onboarding-checklist.md](pilot/onboarding-checklist.md) and [pilot/acceptance-and-rollback.md](pilot/acceptance-and-rollback.md).
- [pilot/admin-guide.md](pilot/admin-guide.md): for a company's owners and approvers; [pilot/agreement-gate.md](pilot/agreement-gate.md): why your own invoices wait for the signed agreement, and the tick with which an upload does not; [pilot/kyb.md](pilot/kyb.md): the company check before a pilot.
- [finance-value.md](finance-value.md): the invoice job step by step, measured cost and time per invoice, the controls, the books, what is not proven yet.
- [enterprise.md](enterprise.md): what a finance team gets beyond the demo, each with where to check it.
- [cfo-policy.md](cfo-policy.md): the limits the agents work within, set by the CFO and changed only with the CFO's Face ID.
- [go-live.md](go-live.md): every item to settle before real customers and real money, where it stands and who does it.
- [business/README.md](business/README.md): who would buy Purser and why now; a hypothesis, not validated with customers yet.

**Developers**

- [install.md](install.md): install, the five-minute quick start (no keys, offline), the development environment, uninstall.
- [local.md](local.md): Purser on your own computer, with a company of your own and made-up money; how to connect a local AI.
- [how-it-works.md](how-it-works.md): the code in 5 files, and one payment end to end.
- [architecture.md](architecture.md): the layers a payment crosses, where each part runs, where the data lives.
- [integrations/README.md](integrations/README.md): every way in or out, each labelled, with a quickstart; the clients are [sdk/typescript](../sdk/typescript/README.md) and [sdk/python](../sdk/python/README.md).
- [../CONTRIBUTING.md](../CONTRIBUTING.md): your first five minutes, the rules, tests with every change.

**Security reviewers**

- [security.md](security.md): what Purser protects, who might attack it and how, what stops each attack, what is out of scope.
- [assurance.md](assurance.md): each money-path invariant, the function that enforces it, its tests and its record.
- [zero-trust.md](zero-trust.md): the attacks run layer by layer, and how many layers must fail before money moves.
- [controls-matrix.md](controls-matrix.md): each risk, its control, who enforces it, its test and its evidence.
- [security/asvs-l2.md](security/asvs-l2.md): every ASVS Level 2 requirement against the code; a self-assessment, no third party has tested it yet.
- [security/asvs-l3.md](security/asvs-l3.md): the requirements ASVS adds at Level 3, against the code, and what ASVS 5.0 changes.
- [security/README.md](security/README.md): every security measure with its committed record, and how to check each yourself.
- [security/post-quantum.md](security/post-quantum.md): what is post-quantum today, on which channel, measured, and what is still classical; nothing here is quantum-proof.
- [../SECURITY.md](../SECURITY.md): how to report a vulnerability privately.

**AI agents and the people who connect them**

- [../llms.txt](../llms.txt): Purser in one file for assistants and buying agents; the site serves it at [/llms.txt](https://purseragent.com/llms.txt), with the guide at [/for-agents](https://purseragent.com/for-agents) and the Agent2Agent card at [/.well-known/agent-card.json](https://purseragent.com/.well-known/agent-card.json).
- [mcp.md](mcp.md): connect any MCP client to Purser Cloud: every tool, resource and error code; read and propose only. The short version: [connect-any-ai.md](connect-any-ai.md).
- [agent-api.md](agent-api.md): how an outside AI agent works under the CFO's policy, with an x402 endpoint to try on test money.
- [integrations/agent-passports.md](integrations/agent-passports.md): agent passports, Know Your Agent and agent-to-agent spend checks (A2A).
- [../skills/purser-spend/SKILL.md](../skills/purser-spend/SKILL.md): the skill an outside agent loads to spend under Purser.

**Where the numbers come from.** The figures above are read from their records by a test, so they cannot drift: the
test count from [assets/test-summary.json](assets/test-summary.json) (written by `npm run test-count`), the live runs
from [runs/README.md](runs/README.md), the checks from the newest verification report,
[evidence/verification-2026-11-20.md](evidence/verification-2026-11-20.md), and the red team from its newest full re-run,
[redteam/rerun-2026-12-21.md](redteam/rerun-2026-12-21.md) (the first run, of 30 Oct, is
[redteam/report.json](redteam/report.json)). Every other headline figure is on the evidence wall,
[evidence/evidence-wall.json](evidence/evidence-wall.json) (written by `npm run evidence:wall`, shown on
[/proof](https://purseragent.com/proof#evidence)), and every claim with its source is in [claims.md](claims.md).
A document that needs a figure points to one of these instead of typing it again.

```mermaid
flowchart LR
  RUN["A run<br/>live on the sandbox or testnet,<br/>or the test suite"] --> REC["Its committed record<br/>runs/, evidence/, evals/,<br/>assets/test-summary.json"]
  REC --> T["A test reads the figure<br/>from the record"]
  T --> PAGES["The README, these docs<br/>and /proof"]
  REC --> CL["claims.md<br/>every claim and its source"]
  REC --> V["Checked offline<br/>npm run verify-approval,<br/>verify-bundle, verify-all"]
  classDef rails fill:#0ea5e9,stroke:#0369a1,color:#111827
  classDef purser fill:#5996f9,stroke:#246bdd,color:#ffffff
  classDef ok fill:#10b981,stroke:#047857,color:#111827
  class RUN rails
  class REC purser
  class T,V ok
```

The rails are the Airwallex sandbox and the Alta (formerly Metal) testnet. Alta renamed itself on 14 November; records
and file names from before keep "Metal". Back to the [README](../README.md); every pull request is in
[CHANGELOG.md](../CHANGELOG.md).

## Contents

```mermaid
flowchart LR
  subgraph PROD["Product"]
    direction TB
    P1["What it is<br/>how-it-works, architecture,<br/>diagrams, governance"]
    P2["The agents<br/>agents, claude, ask-purser,<br/>autopilot, kit11"]
    P3["Connect<br/>integrations, mcp, agentos,<br/>connect-claude, agent-api"]
    P4["Purser Cloud and the books<br/>cloud, payables, ledger,<br/>go-live"]
    P5["The rails<br/>airwallex, metal-award,<br/>t0, visa-award"]
  end
  subgraph SEC["Security and compliance"]
    direction TB
    S1["Threat model<br/>security, zero-trust"]
    S2["Controls and assurance<br/>controls, assurance"]
    S3["Compliance and privacy<br/>compliance, privacy"]
  end
  subgraph EV["Evidence and runs"]
    direction TB
    E1["Runs<br/>runs, proof"]
    E2["Evidence<br/>evidence, claims, evals"]
    E3["The submission<br/>submission, requirements"]
  end
  OPS["Operations<br/>install, run-it,<br/>runbook, releasing"]
  CON["Contributing<br/>CONTRIBUTING, GOVERNANCE,<br/>SECURITY, CODE_OF_CONDUCT,<br/>SUPPORT, decisions"]
  START["Start here<br/>the five files above"] --> PROD & SEC & EV & OPS & CON
  classDef purser fill:#5996f9,stroke:#246bdd,color:#ffffff
  classDef rails fill:#0ea5e9,stroke:#0369a1,color:#111827
  classDef stop fill:#f43f5e,stroke:#be123c,color:#111827
  classDef ok fill:#10b981,stroke:#047857,color:#111827
  class START,P1,P2,P3,P4 purser
  class P5 rails
  class S1,S2,S3 stop
  class E1,E2,E3 ok
```

| | Section | What is in it |
|---|---|---|
| 🧭 | [Product](#product) | What Purser does, how it is built, and how to connect to it. |
| 🛡️ | [Security & compliance](#security--compliance) | The threat model, the controls, the assurance case, compliance. |
| 📊 | [Evidence & runs](#evidence--runs) | Every live run, the evaluations, the hackathon submission. |
| ⚙️ | [Operations](#operations) | Install, run, release, recover. |
| 🤝 | [Contributing](#contributing) | How to contribute, who decides, how to report, where to ask. |
| 🗂️ | [History](#history) | Superseded documents, kept as they were. |

## Product

### What it is and how it works

- [how-it-works.md](how-it-works.md): the code in five files, one payment end to end, and the worst case the policy allows.
- [in-depth.md](in-depth.md): the README's sections moved out on 12 November (the README until 13 December is [readme-in-full.md](readme-in-full.md)): what ran live with one id per rail, where each judging criterion is proven, Try step by step, what is real and what is mock; what is live and what is simulated, run by run: [in-depth.md](in-depth.md#whats-live-whats-simulated-run-by-run).
- [architecture.md](architecture.md): the architecture at a glance (agents, policy and terms, the passkey, the execution guard, the rails), one payment's life animated, [where it runs](architecture.md#where-it-runs), where the data lives, the road to production and the code map.
- [diagrams.md](diagrams.md): Purser in five diagrams (who holds which limit, one payment end to end, the mandate on Alta, where it runs), drawn by GitHub from Mermaid.
- [finance-value.md](finance-value.md): for a CFO or finance reader: the invoice job step by step, measured cost and time per invoice, the controls mapped, the books, and what is not proven yet.
- [enterprise.md](enterprise.md): what a finance team gets beyond the demo, each with where to check it.
- [who-does-what.md](who-does-what.md): who does what: Purser, the rails and Claude, each with its part.
- [governance.md](governance.md): each principle of Airwallex's "Agentic banking starts with governance", with the code line that holds it, the test that proves it and the live record; what is not done, said plainly; the trust boundaries as a diagram.
- [agentic-banking.md](agentic-banking.md): **what AI agents that pay need** (agent identity, mandates and limits, policy in code, the CFO's signature on the exact terms, rails, proof, the AI threats, the protocols) and where Purser does each, linked to code, tests and run records; AP2, a portable mandate and Visa ICC direct labelled planned.
- [cfo-policy.md](cfo-policy.md): the CFO policy.
- [policy-opa.md](policy-opa.md): the CFO policy as OPA/Rego for teams on Open Policy Agent, held to Purser's own decisions by a test in CI.
- [phone-approval.md](phone-approval.md): the dashboard and approval on a phone.
- [see-it.md](see-it.md), [gallery.md](gallery.md) and [charts.md](charts.md): the product in pictures, and the proof in charts drawn from the records.

### The agents

- [agents.md](agents.md): the Kit 11 agents: Claude decides inside the mandate, the rails enforce it.
- [claude.md](claude.md): how Purser uses Claude.
- [ai-engineering.md](ai-engineering.md): Claude in the product and around the code (the security review on every pull request, `@claude`, the weekly AI audit), and each one's limits.
- [system-card.md](system-card.md): each Claude agent's model, effort, turns, prompt hash, tools, what it cannot do, its eval and date, and what is sent to Anthropic, generated from the code and [evals/manifest.json](evals/manifest.json) (the change gate); [compliance/iso42001-soa.md](compliance/iso42001-soa.md): the ISO/IEC 42001 Statement of Applicability.
- [learning.md](learning.md): how the agents learn from the CFO's past decisions (in-context precedent; no model is trained).
- [ask-purser.md](ask-purser.md): a card for one task, from one sentence.
- [autopilot.md](autopilot.md): pending invoices one step forward, until a person is needed.
- [cards-and-clearing.md](cards-and-clearing.md): company cards, clearing and the simulated month.
- [kit11.md](kit11.md): the Starter Kit 11 flow, step by step, as run live once on 3 November.

### Connect your AI and other systems

- [integrations/README.md](integrations/README.md): **Connect Purser to anything**: every way in or out (payment rails, AI over MCP, the API and webhooks, no-code tools, accounting, Peppol, chat), each with its honest label, a quickstart and its guide; the details for no-code tools, Peppol and the workplace tools are [integrations/no-code.md](integrations/no-code.md), [integrations/peppol.md](integrations/peppol.md) and [integrations/workplace.md](integrations/workplace.md).
- [mcp.md](mcp.md): **the MCP server reference**: connect Claude Code, Claude Desktop or any MCP client; every tool with its annotations; the resources, prompts and error codes; the safety model (read and propose only); how a proposal reaches the CFO.
- [agentos.md](agentos.md): Purser alongside Airwallex AgentOS (not an official integration): AgentOS reads and prepares, leaves transfers and FX to people; Purser's `route_money_out` and the CFO's passkey govern the money out.
- [connect-claude.md](connect-claude.md): every client's steps (Claude, ChatGPT, Cursor, VS Code, Gemini CLI, Windsurf), OAuth and token security; the short version is [connect-any-ai.md](connect-any-ai.md).
- [headless.md](headless.md): Purser without a dashboard: every way an ask comes in, over MCP, the API, chat or e-mail, and what each can do.
- [agent-api.md](agent-api.md): outside agents on the runner (the agent API, a separate MCP server for an agent's own company card) and the ERP export.
- [mcp-firewall.md](mcp-firewall.md): the approval firewall, a proxy MCP server in front of another finance MCP server (`npm run mcp:firewall`): reads pass, money and payee changes wait for the CFO's passkey over their exact terms and are forwarded once; tested against a fake upstream only.
- [connections.md](connections.md): the webhooks, the chat formats and the accounting exports in detail, each labelled live or format export.
- v1.7.0, files only (no live bank, DATEV or KSeF connection): [integrations/bank-file.md](integrations/bank-file.md), a signed payment as one SEPA pain.001.001.09 file through the execution guard, with Verification of Payee in the signed terms (v2); [integrations/datev.md](integrations/datev.md), a month's supplier payments as a DATEV Buchungsstapel; KSeF FA(2) invoices read from their XML without the model, in [integrations/peppol.md](integrations/peppol.md#ksef-fa2-invoices-v170).
- [bank-check/README.md](bank-check/README.md): what a bank could check itself in that file before it pays (PAY or REFUSE), as a command and a page; an example, no bank runs it.

### Purser Cloud, payables and the books (built after the kit)

Built after the hackathon kit, in a test environment with test money; each document says its own status.
[after-the-kit.md](after-the-kit.md) is the overview and where the code is; [built-after-the-kit.md](built-after-the-kit.md)
the longer list.

- [cloud.md](cloud.md): Purser Cloud, its API and what the hosted test cloud is.
- [node-host.md](node-host.md): the same cloud on Node with its ledgers on a disk, as an HTTP server in one container, for a second sandbox outside Cloudflare; how it starts, what it guarantees and what it does not. It runs on Azure since 30 December 2026; test money only.
- [exercise.md](exercise.md): what happens to payments when that server is killed, its disk is full, its bank is silent or many companies come at once: what was broken, how often, and what it does not prove (`npm run azure:exercise`, offline)
- [azure.md](azure.md): that server on Azure, a sandbox with test money: what runs where, what it costs a month, how to deploy, stop and remove it, and what is not protected. It runs since 30 December 2026, with three of its parts on.
- [payables.md](payables.md): the invoice inbox. [ledger.md](ledger.md): Purser's own books. [reconcile-books.md](reconcile-books.md): Purser's books next to the outside books.
- [supplier-questions.md](supplier-questions.md): the question to a supplier about an invoice that is wrong: the mail, the day to ask again, the corrected one beside the first, and whose turn it is. Purser sends nothing.
- [payday.md](payday.md): the payment day an owner chooses: one message, one page in groups, one batch, one signature; it files and pays nothing by itself.
- [who-said-what.md](who-said-what.md): what the reader, the checks, each agent and a person said of one invoice, what did not count, and whose turn it is, from the company's own log.
- [statement.md](statement.md): a supplier's statement of account beside the books: what never came in, what stands open there though it was paid, what differs, and a draft question; read by code, no model; made-up statements only so far.
- [book-codes.md](book-codes.md): the company's own ledger accounts and VAT codes, "Change booking", and what each bookkeeping package can import.
- [shadow/README.md](shadow/README.md): shadow mode, your past paid invoices replayed through Purser's checks and the CFO policy, code only (`npm run shadow`); test money only.
- [dossier.md](dossier.md): one payment's authorisation dossier for an auditor or a bank dispute, JSON and PDF, checked offline (`npm run dossier`); test money only.
- [payables.md, who sent it](payables.md#who-sent-an-invoice-e-mail-spf-dkim-dmarc): SPF, DKIM and DMARC on invoice e-mails, recorded on the document; a fail holds the invoice for a person; test money only.
- [receivables.md](receivables.md): money in: customer invoices with an Airwallex payment link, matching with tolerance, aged debtors and reminder drafts. [treasury.md](treasury.md): the Treasury advisor: a 13-week cash forecast and FX advice, a conversion only after the passkey.
- [vault.md](vault.md), [erp.md](erp.md) and [moneybird.md](moneybird.md): the document vault and the ERP connectors.
- [real-customers.md](real-customers.md): each company's own money account and books; behind flags that are off by default.
- [tokenize.md](tokenize.md): invoice tokens on Alta, a prototype; its run of 12 November is [runs/2026-11-12-tokenize.md](runs/2026-11-12-tokenize.md), its record template [tokenize-run-template.md](tokenize-run-template.md).
- [engine-events.md](engine-events.md): the engine's events for the hands-on page (the code wins).
- [e2e-live.md](e2e-live.md): three test companies, invoice to T:0.
- [go-live.md](go-live.md): what is open before real money.

### The rails

- [airwallex.md](airwallex.md): the Airwallex APIs Purser calls, and why. [airwallex-centre.md](airwallex-centre.md): what was new on Airwallex on 14 November.
- [airwallex-approvals.md](airwallex-approvals.md): Airwallex's own approval workflow as a second lock, and money in by card.
- [airwallex-platform.md](airwallex-platform.md): connected accounts.
- [metal-award.md](metal-award.md): what Purser uses from Alta, and the proof on Alta testnet. [metal-review.md](metal-review.md): does Purser use metal-agent and metal-pay the way Alta intends?
- [t0.md](t0.md): Purser's books in T:0's ledger; the posting of 10 November is [runs/2026-11-10-t0-journal-sandbox.md](runs/2026-11-10-t0-journal-sandbox.md).
- [visa-award.md](visa-award.md): Visa Intelligent Commerce through Airwallex's Airi, in the sandbox; [visa-icc.md](visa-icc.md): Visa Intelligent Commerce Connect from public docs (access not granted, not used); [visa/](visa/) (the VIC work reviewed against Visa's published best practices) and [plans/](plans/) (design notes and research).
- [integrations/README.md#open-banking-payment-initiation-planned-stand-in-only](integrations/README.md#open-banking-payment-initiation-planned-stand-in-only): open banking payment initiation (PSD2), planned: the rail adapter's shape, built against an in-memory stand-in; needs an aggregator contract, not connected.
- [feedback-for-metal-and-airwallex.md](feedback-for-metal-and-airwallex.md): feedback for Alta and Airwallex.

### Business

- [business/README.md](business/README.md): the business case, a hypothesis: not validated with customers yet.
- [unit-economics.md](unit-economics.md): does each agent pay for itself? Measured numbers only.
- [roadmap-v2.md](roadmap-v2.md): the roadmap after the hackathon; what the project intends to do and not do in the next year is [ROADMAP.md](../ROADMAP.md).

## Security & compliance

- [security/README.md](security/README.md): **the security artefacts**: the software bill of materials and the supply-chain and static-analysis checks.
- **Purser Security, new in [v1.8.0](releases/v1.8.0.md):** [post-quantum](security/post-quantum.md) on every channel Purser owns and [hybrid post-quantum passkeys](security/pq-passkey.md) (experimental); the AI defence, [Sentinel Guard](security/sentinel-guard.md) and [agent separation](security/agent-separation.md); the [formal proofs](evidence/formal-proofs.md) and the [verified core](security/verified-core.md); [Purser OS](security/purser-os.md) (not booted yet).
- [security.md](security.md): the threat model, the attacks and what stops each one.
- [security/requirements.md](security/requirements.md): what you can and cannot expect in terms of security: assumptions, secure design principles, the common weaknesses countered, hardening, input validation and cryptography.
- [security/openssf-silver.md](security/openssf-silver.md): the OpenSSF Best Practices silver criteria, one by one, with the evidence and what is still open.
- [zero-trust.md](zero-trust.md): the limits proven layer by layer, generated ([zero-trust/](zero-trust/)).
- [controls.md](controls.md): every control, how it works, and its evidence; [controls-matrix.md](controls-matrix.md): each risk, its control, its test and its evidence; [governance.md](governance.md): the same controls against Airwallex's governance principles.
- [spec/README.md](spec/README.md): PAP-1, the Purser Approval Protocol.
- [official-channels.md](official-channels.md): Purser's own channels; anything else is not Purser.
- [assurance.md](assurance.md): the assurance case: each invariant about money, the function that enforces it, its tests, the CI job and the record.
- [fraud-and-injection.md](fraud-and-injection.md): invoice fraud and prompt injection.
- [worst-case-ai.md](worst-case-ai.md): the worst-case AI test: Purser's AI replaced by a script that always says pay.
- [agent-was-wrong.md](agent-was-wrong.md): when the agent was wrong: what it wanted, what stopped it, what the CFO saw.
- [compliance.md](compliance.md): who does what, and how Purser supports it.
- [privacy/data-inventory.md](privacy/data-inventory.md): every place personal or financial data is stored, why, for how long, how it is deleted, and the subprocessors; [privacy/retention.md](privacy/retention.md): the retention rules and offboarding a company. An engineering inventory, not legal advice.
- [privacy/document-status.md](privacy/document-status.md): every privacy and contract document (privacy notice, DPA template, subprocessor register, record of processing, DPIA, retention, incident response, owner checklist) with its owner, what it applies to and its status, draft for all today; [privacy/where-data-is-processed.md](privacy/where-data-is-processed.md): where each store and processor (D1, R2, Durable Objects, Workers Logs, Anthropic, Resend, Twilio, Airwallex) handles the data, as the repository documents it.
- [compliance/dpia-purser-cloud.md](compliance/dpia-purser-cloud.md): the DPIA for Purser Cloud as a whole (draft); [compliance/legitimate-interest.md](compliance/legitimate-interest.md): the legitimate-interest assessments; [compliance/breach-register.md](compliance/breach-register.md): the breach register; [compliance/vendor-questionnaire.md](compliance/vendor-questionnaire.md): answers to a security questionnaire, gaps included (30 November).
- [ops/backup-and-restore.md](ops/backup-and-restore.md): what is backed up, recovery targets, the restore drill, break-glass; [ops/slo.md](ops/slo.md): service level objectives and the monitor to set up; [ops/capacity.md](ops/capacity.md): what the local cloud carried in a crowd, the limits and what gives way first; [accessibility-statement.md](accessibility-statement.md): the accessibility statement (30 November).
- [hardening.md](hardening.md): the hardening log, 30 October to the freeze on 4 November.
- [audit/README.md](audit/README.md): the audit log of the recorded run of 30 October.
- [accessibility.md](accessibility.md): accessibility (what the pages do and what CI checks) and internationalisation (the product in Dutch and English).

## Evidence & runs

### Runs

- [runs/README.md](runs/README.md): every live run, newest first, with its ids and what was simulated; generated from the records.
- [runs/2026-11-03-main-run.md](runs/2026-11-03-main-run.md): the main run of 3 November, the one the site replays.
- [runs/agents-nightly.md](runs/agents-nightly.md): the nightly agent run: every night the AI agents take a test company's month of invoices, attacks included, and every figure of [its record](runs/agents-nightly/latest.md) is read back from the ledger.
- [runs/](runs/): every run log, dated. Dated records are history: they keep the figures of their day.
- Run logs the table above does not list, by kind: Airwallex [three products switched on](runs/2026-11-13-airwallex-switch-on.md) and [deeper, 19 Nov](runs/2026-11-19-airwallex-deep-2.md); the [Alta testnet runbook](runs/RUNBOOK-alta-2026-11-15.md); the agents: [ledger agents](runs/2026-11-12-ledger-agents.md), [AP chain soak](runs/2026-11-12-chain-soak.md), [holdouts](runs/holdouts/2026-11-02/summary.md) and the [variation after the fix](runs/variation-after-fix/2026-11-02/summary.md); the partner rails, passes [1](runs/2026-11-20-partner-rails-pass1.md), [2](runs/2026-11-20-partner-rails-pass2.md), [3](runs/2026-11-20-partner-rails-pass3.md) and [4](runs/2026-11-20-partner-rails-pass4.md), and [T:0's reports](runs/2026-11-19-t0-reports.md) (blocked); data QA of [agent run 1](runs/2026-11-02-agent-run-1-data-qa.md); the [re-check during judging](runs/2026-11-18-recheck.md); dry runs [dry-180](runs/2026-11-03-dry-180.md) and [31 Oct](runs/2026-10-31-dry-run-2.md).
- [proof/README.md](proof/README.md): the proof bundles /try hands over, so anyone can check a payment without trusting the server; [demo/](demo/): the run records the site's pages read.

### Evidence and evaluations

- [evidence/README.md](evidence/README.md): what the organisers answered, in our own words, and the verification reports; the evidence wall's source is [evidence/evidence-wall.json](evidence/evidence-wall.json).
- [evidence/coverage.md](evidence/coverage.md): test coverage of the whole product (statements and branches), its scope and how it was measured.
- [badges.md](badges.md): project health: every live badge and chart (the workflows, security, activity, community), each read from its source when you open it, and what the owner can still switch on.
- [claims.md](claims.md): every number and factual claim, with where it comes from.
- [agent-evals.md](agent-evals.md) and [model-benchmark.md](model-benchmark.md): the three agents with real models, and which Claude model for which job; [agent-evals-ledger.md](agent-evals-ledger.md): evals of the ledger agents, generated.
- [agents-autonomy.md](agents-autonomy.md), [agents-autonomy-redteam.md](agents-autonomy-redteam.md) and [variation.md](variation.md): the autonomous agents: variation and safety, the red team, the holdouts.
- [/claude](https://purseragent.com/claude), measured, not asserted: the simulated worlds of the [night batch](runs/2026-11-02-night-batch.md), the [blind holdouts](runs/holdouts/2026-11-03-blind/results.md), each model on each agent ([evals/agents.json](evals/agents.json)) and the agent interface over MCP ([one session](runs/2026-11-12-mcp-transcript.json)).
- [redteam/report.json](redteam/report.json): the red team's report; [evals/](evals/): every evaluation's record.
- Reviews and evidence pages: [regression tests with their bug fixes](evidence/regression-tests.md); the [security and bug sweep of 15 November](audit/security-sweep-2026-11-15.md); the [VIC work against Visa's best-practices skill](visa/vic-best-practices-review.md); the [Visa TAP design](plans/d25-tap-design.md) (design only); before and after: [/try fixes](evidence/try-fixes/README.md), [/try polish](evidence/try-polish-2026-11-15/README.md), [the partner pages](evidence/partner-pages-1112/README.md) and [the console's enterprise pass](assets/screens/cloud-enterprise/README.md).

### The hackathon submission

- [submission/README.md](submission/README.md): the submission text, with the short Description and the jury's instructions; the long form is [submission/long-description.md](submission/long-description.md), the Visa note [submission/long-description.md#visa](submission/long-description.md#visa).
- [requirements-matrix.md](requirements-matrix.md): what the hackathon asks for, where Purser does it, and the proof.
- [idea-vs-build.md](idea-vs-build.md): the idea as submitted on 24 October, promise by promise, against what is built.
- [rules.md](rules.md): the prize and judging rules, as checked on 29 October.
- The latest Airi run (Visa Intelligent Commerce, 14 November) is [runs/2026-11-14-vic-5.md](runs/2026-11-14-vic-5.md), the first [runs/2026-11-07-vic-1.md](runs/2026-11-07-vic-1.md).
- [video/README.md](video/README.md): the film's edit guide, its scenes and where each figure comes from; [video-script.md](video-script.md): which script, voice-over text and subtitles belong to the film.
- For Demo Day: the [cheat sheet](submission/cheat-sheet.md), the [recording kit](finals/demo-recording.md), and one sheet per jury company: [Anthropic](submission/jury/anthropic.md), [AWS](submission/jury/aws.md), [Base44](submission/jury/base44.md), [Coinbase](submission/jury/coinbase.md), [Metal](submission/jury/metal.md), [Visa](submission/jury/visa.md); the films' making: [v9](video/film-v9.md) and the [short cut's script](film/under-the-hood/script-short.md); the submission's [release notes](submission/release-notes.md).

## Operations

- [install.md](install.md): install, the five-minute quick start (no keys, offline), the development environment, and uninstall.
- [local.md](local.md): Purser on your own computer, with a company of your own and made-up money; how to connect a local AI.
- [run-it.md](run-it.md): running it live, with sandbox keys and an Alta RPC.
- [runbook.md](runbook.md): incidents, the emergency stop, key rotation, recovery.
- [releasing.md](releasing.md): version numbers (SemVer from v1.2.0), signed tags, the attested release artefacts, how to verify them and how to upgrade; the release notes are [releases/v1.2.0.md](releases/v1.2.0.md) and [releases/v1.1-submission.md](releases/v1.1-submission.md).
- [dependencies.md](dependencies.md): every override in package.json, why it is there and when to look at it again.
- [ops/migrations.md](ops/migrations.md): how the database changes: forward only, one numbered file for each change.
- [repo-structure.md](repo-structure.md): the repository's folders, one line each.
- [repo-settings.md](repo-settings.md): the repository's settings on GitHub (About, social preview, releases, branch protection on main), for the owner to set by hand.

## Contributing

| Document | What it is for |
|---|---|
| [CONTRIBUTING.md](../CONTRIBUTING.md) | Your first five minutes, where the code lives, the rules, coding style, tests with every change, the sign-off (DCO), code review, first tasks. |
| [GOVERNANCE.md](../GOVERNANCE.md) | Who decides, the roles (one maintainer today), how changes and releases are made, how a second maintainer joins, continuity. |
| [SECURITY.md](../SECURITY.md) | How to report a vulnerability privately, and how a report is handled. |
| [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md) | The Contributor Covenant 3.0, and how a conduct report is made and handled, in private. |
| [SUPPORT.md](../SUPPORT.md) | Where to ask, and what to expect back. |
| [ROADMAP.md](../ROADMAP.md) and [CHANGELOG.md](../CHANGELOG.md) | What shipped and what is intended; every merged pull request. |
| [decisions.md](decisions.md) and [adr/README.md](adr/README.md) | Decisions taken during the build, each with its reason and its cost if wrong, and the same as architecture decision records. |

## Similar names, different documents

Some subjects have more than one document; each says something the other does not. Read the first for the short
answer.

| Subject | Read first | Then |
|---|---|---|
| The README | [../README.md](../README.md): the two-minute front page | [readme-in-full.md](readme-in-full.md): everything it said until 13 December; [in-depth.md](in-depth.md): the sections moved out on 12 November (each judging criterion, every run's ids) |
| Security | [../SECURITY.md](../SECURITY.md): how to report a vulnerability | [security.md](security.md): the threat model; [security/README.md](security/README.md): every measure with its record; [../security/README.md](../security/README.md): Purser Security, the defence layers in code |
| Governance | [../GOVERNANCE.md](../GOVERNANCE.md): who decides in this project | [governance.md](governance.md): Airwallex's "Agentic banking starts with governance", principle by principle, against Purser's code |
| Controls | [assurance.md](assurance.md): the money-path invariants, each with its function and tests | [controls-matrix.md](controls-matrix.md): risk by risk; [controls.md](controls.md): every control in prose |
| Claude | [ai-engineering.md](ai-engineering.md): Claude in the product and around the code | [claude.md](claude.md): how the agents use Claude; [system-card.md](system-card.md): each agent's model and limits, generated |
| Connecting an AI | [connect-any-ai.md](connect-any-ai.md): the short version | [connect-claude.md](connect-claude.md): every client's steps; [mcp.md](mcp.md): the full reference |
| After the kit | [after-the-kit.md](after-the-kit.md): the overview and where the code is | [built-after-the-kit.md](built-after-the-kit.md): the longer list |
| The roadmap | [../ROADMAP.md](../ROADMAP.md): what shipped and what is intended | [roadmap-v2.md](roadmap-v2.md): the infrastructure plan for real customer money, none of it built yet |
| The submission | [submission/README.md](submission/README.md): the text as submitted, with the short Description | [submission/long-description.md](submission/long-description.md): the long form it replaced |

## History

- [readme-in-full.md](readme-in-full.md): everything the README said until its two-minute front page (13 December): the sponsor tracks, the
  proof in detail, the questions judges ask.
- Dated records, kept where other documents cite them: [data-qa.md](data-qa.md) (the data check of the recorded run of 30 October; the main run's is [runs/2026-11-03-main-run-data-qa.md](runs/2026-11-03-main-run-data-qa.md)) and [metal-qa-2026-11-01-week.md](metal-qa-2026-11-01-week.md) (the Metal QA of 1 November).
- [archive/](archive/) ([its index](archive/README.md)): kept for history; each file says what replaced it. Working files moved out of the docs root on
  13 November, kept as evidence because a test, a script or a run log still cites them:
  - [archive/superpowers/specs/](archive/superpowers/specs/): the design specs of 8 November for what was built after the kit.
  - [archive/readme-v2-draft.md](archive/readme-v2-draft.md): a generated draft of the README's structure (`npm run readme-draft`), not the README.
  - [archive/runs/](archive/runs/): two notes of the dry runs: the acceptance list (in Dutch) and the recycling of test money.
