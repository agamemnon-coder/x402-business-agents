<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Security controls mapped to SSDF, OWASP LLM Top 10 and DORA

**Purser's existing controls mapped to three public frameworks: a map, not a claim of compliance; every gap named.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Controls mapped: 24](https://img.shields.io/badge/controls_mapped-24-007f78?style=flat-square&labelColor=0b1c2c)](#the-controls)&nbsp;[![Frameworks: NIST SSDF 1.1, OWASP Top 10 for LLM Applications 2025, EU DORA](https://img.shields.io/badge/frameworks-SSDF_1.1_%C2%B7_OWASP_LLM_2025_%C2%B7_DORA-007f78?style=flat-square&labelColor=0b1c2c)](#nist-sp-800-218-ssdf-11)&nbsp;[![A map, not a claim of compliance or certification](https://img.shields.io/badge/compliance-mapped%2C_not_certified-46596a?style=flat-square&labelColor=0b1c2c)](#security-controls-mapped-to-ssdf-owasp-llm-top-10-and-dora)&nbsp;[![The gaps, named in one list](https://img.shields.io/badge/gaps-named_in_one_list-46596a?style=flat-square&labelColor=0b1c2c)](#gaps-in-one-list)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../../README.md#built-with)

[The controls](#the-controls) · [SSDF](#nist-sp-800-218-ssdf-11) · [OWASP LLM Top 10](#owasp-top-10-for-llm-applications-2025) · [DORA](#eu-dora-regulation-eu-20222554) · [Gaps](#gaps-in-one-list) · [Security index](README.md)

</div>

This page maps Purser's existing controls to three public frameworks. It is a map, not a claim of compliance or
certification: nobody has audited Purser against any of them. Purser is a hackathon project that moves test money
only (the Airwallex sandbox, Alta (formerly Metal) testnet). Each row links the file or the record that shows the
control. Where a framework expects something Purser does not have, the row says **gap**.

Frameworks and versions used (ids and names checked on 19 November 2026 against the official sources):

- **NIST SP 800-218, SSDF version 1.1** (February 2022), the final version. A draft version 1.2 (SP 800-218 Rev. 1, initial public draft) exists; the ids below are those of 1.1. Source: [csrc.nist.gov/pubs/sp/800/218/final](https://csrc.nist.gov/pubs/sp/800/218/final).
- **OWASP Top 10 for LLM Applications 2025** (LLM01:2025 to LLM10:2025). Source: [genai.owasp.org/llm-top-10](https://genai.owasp.org/llm-top-10/).
- **EU DORA, Regulation (EU) 2022/2554**: Chapter II ICT risk management (Articles 5 to 16), Chapter III ICT-related incident management, classification and reporting (17 to 23), Chapter IV digital operational resilience testing (24 to 27), Chapter V managing of ICT third-party risk (28 to 44). Source: [eur-lex.europa.eu/eli/reg/2022/2554/oj](https://eur-lex.europa.eu/eli/reg/2022/2554/oj/eng). DORA binds financial entities. Purser is not one; the rows show which of its controls would support such an entity.

## The controls

| # | Control | Where it is | Evidence |
|---|---|---|---|
| C1 | Hash-locked terms: the CFO signs the SHA-256 of the exact terms; the executor refuses terms that no longer hash to it, before any outside call | `src/lib/terms.ts`, `src/policy/hashFirst.ts`, `beginExecution` in `src/policy/approvals.ts` | [tamper-matrix.md](../evidence/tamper-matrix.md): 894 changed copies, 894 refused |
| C2 | Passkey signing: above the limit only a WebAuthn assertion over the terms hash approves; high-risk needs a second key, some kinds four eyes | `decide` in `src/policy/approvals.ts`, `src/passkey/` | [chaos-money.md](../evidence/chaos-money.md) (I2), [redteam-api.md](../evidence/redteam-api.md) |
| C3 | Unicode and injection screening of every incoming document (hidden characters, orders to the AI, approval claims); documents are data, never instructions | `src/policy/injection.ts` | [fraud-and-injection.md](../fraud-and-injection.md), [redteam-api.md](../evidence/redteam-api.md) |
| C4 | Split-invoice detection: invoices from one supplier received within a window (on Purser's clock, never the dates or months the supplier prints) that together pass the agent's limit go to the CFO; code never approves alone a payment that, with what it approved alone to the same payee in that window, passes the limit | `src/ap/checkerCore.ts` (`possible_split`), `src/policy/approvals.ts` (`approveWithinLimit`) | [adversarial-v2.md](../evals/adversarial-v2.md), [adversarial-v3.md](../evals/adversarial-v3.md) |
| C5 | Scoped Airwallex keys, one per role (read, payout, issuing, spend) | `src/airwallex/keyScopes.ts` | [2026-11-19-hardening.md](2026-11-19-hardening.md) |
| C6 | Rate limits on the relay, `/try`, `/try/sign`, outside agents, and Airwallex calls | `worker/src/`, `src/airwallex/client.ts`, `src/config/policy.ts` | [security.md, rate limits](../security.md#security-headers-and-rate-limits-checked-2-november) |
| C7 | Fail-closed caps: model spend ceilings, per-payment and daily caps, the emergency stop, velocity stops | `src/engine/budget.ts`, `src/claude/budget.ts`, `src/policy/velocity.ts`, `src/policy/rules.ts` | [controls.md](../controls.md), [runbook.md](../runbook.md#the-emergency-stop) |
| C8 | Idempotency and the outbox: every Airwallex create carries a `request_id`; a lost answer is looked up, never resent blind; one live payout per invoice, and per bill: a negotiation's agreed invoice and the bill as issued are one bill, paid once | `src/policy/saga.ts`, `src/executors/invoicePayment.ts`, `src/agents/euroBill.ts` (`invoiceAlreadyHandled`, `otherPayoutForBill`), `src/db/schema.sql` (`one_live_transfer_per_invoice`, `one_live_transfer_per_bill`) | [chaos-money.md](../evidence/chaos-money.md) (I1), [formal-model.md](../evidence/formal-model.md) |
| C9 | Webhooks only record: HMAC checked twice (relay and runner), recorded once, never move money | `src/policy/cardHooks.ts`, `src/policy/airwallexEvents.ts` | [chaos-money.md](../evidence/chaos-money.md) (I5), [formal-model.md](../evidence/formal-model.md) |
| C10 | Hash-chained audit log, anchored on chain, and the hourly reconciliation against Airwallex | `src/audit/log.ts`, `src/anchor/`, `src/finance/reconcile.ts` | [verification-2026-11-15.md](../evidence/verification-2026-11-15.md) |
| C11 | gitleaks on every push and the whole history | `.github/workflows/ci.yml` (job `secrets`), `.gitleaksignore` | CI |
| C12 | Static analysis: Semgrep (blocking, public sets and our own rules); CodeQL through GitHub's default setup | `.github/workflows/ci.yml` (job `security`), `.semgrep/purser.yml` | [README.md](README.md) |
| C13 | SBOM (CycloneDX), locked installs, every Action pinned by SHA, Dependabot | `docs/security/sbom.cdx.json`, `.github/workflows/`, `.github/dependabot.yml` | [README.md](README.md) |
| C14 | Signed releases: build provenance and SBOM attestations through Sigstore, `SHA256SUMS` | `.github/workflows/release.yml` | Ran for v1.2.0 (19 Nov 2026): [record](../evidence/release-v1.2.0.json) |
| C15 | OSV-Scanner daily and on lockfile changes, with OpenVEX statements | `.github/workflows/osv-scanner.yml`, `docs/security/vex/` | [vex/README.md](vex/README.md): 0 in the product's lockfiles, 51 in CI tooling and test fixtures |
| C16 | Harden-Runner on 94 of 96 CI jobs (not on Windows or macOS): egress blocked to a list of hosts in 64, audited in the rest | `.github/workflows/*.yml` | Runs in CI on every job that has it (`supplyChain()` in `src/redesign/securityEvidence.ts` counts them) |
| C17 | Chaos for money movement: the real executor against a faulty Airwallex stand-in, crashes and webhook storms | `src/chaos/`, `npm run chaos:money` | [chaos-money.md](../evidence/chaos-money.md): 317 scenarios, 0 invariants broken |
| C18 | Fuzzing of the reader, canonical terms, verifiers, webhook signatures, MCP schemas | `src/fuzz/`, `npm run fuzz` | [fuzzing.md](../evidence/fuzzing.md): 315,305 runs, 17 properties held, 0 failed (3 Dec) |
| C19 | Formal model of the payment state machine, model-checked with TLC, with planted bugs it must catch | `formal/`, `npm run formal`, CI job `formal` | [formal-model.md](../evidence/formal-model.md) |
| C20 | Red team of the public API, the agents and the payables flow | `src/redteamApi/`, `src/redteam/` | [redteam-api.md](../evidence/redteam-api.md), [agents-autonomy-redteam.md](../agents-autonomy-redteam.md) |
| C21 | Threat model (STRIDE, trust zones), assurance case, zero-trust matrix | `docs/security.md`, `docs/assurance.md`, `docs/zero-trust.md` | the documents themselves |
| C22 | Vulnerability disclosure policy and scope | `SECURITY.md` | the document itself |
| C23 | Incident runbook: emergency stop, leaked key, outages, recovery | `docs/runbook.md` | the document itself |
| C24 | Licence and copyright of every file on record (REUSE 3.3) | `REUSE.toml`, `LICENSES/`, CI job `reuse` | `reuse lint` (reuse 6.3.0, 19 Nov): compliant, 3,325 of 3,325 files |

```mermaid
%%{init: {"themeVariables": {"pie1": "#10b981", "pie2": "#f59e0b", "pie3": "#f43f5e", "pie4": "#0ea5e9"}}}%%
pie showData
  title The four frameworks' rows by status
  "mapped" : 39
  "partial" : 10
  "gap" : 2
  "not applicable" : 1
```

<sub>Record: [the four framework tables below](SECURITY-MAPPING.md#nist-sp-800-218-ssdf-11), counted by `test/docs-charts.test.ts` from their Status column: 52 rows; mapped 39, partial 10, gap 2, not applicable 1.</sub>

## NIST SP 800-218 (SSDF 1.1)

| Practice | What it asks | Mapped to | Status |
|---|---|---|---|
| PO.1 Define security requirements for software development | Written security requirements | C21 ([security.md](../security.md), [assurance.md](../assurance.md)), C22 | mapped |
| PO.2 Implement roles and responsibilities | Named roles for security | `.github/CODEOWNERS`, [runbook.md](../runbook.md#who-and-what) | partial: one maintainer; **gap**: no separate security role or training record |
| PO.3 Implement supporting toolchains | Tools that check security, configured and kept | C11, C12, C13, C15, C16, C19 | mapped |
| PO.4 Define and use criteria for software security checks | Checks that block on failure | C11, C12 (Semgrep blocks), C15 (product scan blocks), C19 (formal job blocks) | mapped |
| PO.5 Implement and maintain secure environments | Separated, hardened build environments | GitHub-hosted runners, least token permissions per workflow, C16 | partial: **gap**: Harden-Runner only audits egress outside the 27 jobs that block it (the ruleset on `main`, since 19 Nov, requires a pull request and, read on 2 Dec, 13 checks: [owner-actions.md](owner-actions.md#3-a-ruleset-on-main-done-19-november)) |
| PS.1 Protect all forms of code from unauthorized access and tampering | Code under access control | GitHub, C11, C13 (pinned Actions) | partial: **gap**: no signed commits; the ruleset on `main` (since 19 Nov) requires a pull request and 14 checks, but no review |
| PS.2 Provide a mechanism for verifying software release integrity | Hashes and signatures for releases | C14 ([README.md, Verify a release](README.md#verify-a-release)) | mapped; ran for v1.2.0 |
| PS.3 Archive and protect each software release | Kept releases and provenance | C14, C13 (SBOM per release) | mapped; not run yet |
| PW.1 Design software to meet security requirements and mitigate security risks | Threat modelling | C21, C19 | mapped |
| PW.2 Review the software design | Design review against requirements | [decisions.md](../decisions.md), [adr/](../adr/), C19 | mapped |
| PW.4 Reuse existing, well-secured software | Vetted third-party components | C13, C15, `scripts/audit-check.ts` | mapped |
| PW.5 Create source code adhering to secure coding practices | Input validation, safe APIs | C1, C3, `.semgrep/purser.yml` (no shell strings) | mapped |
| PW.6 Configure the compilation, interpreter and build processes | Safe build settings | `tsconfig.json` (strict), `npm ci` only | partial |
| PW.7 Review and/or analyze human-readable code | Code review and static analysis | C12, pull requests with CODEOWNERS | partial: **gap**: one maintainer, so most changes have no second human reviewer |
| PW.8 Test executable code | Security testing | C17, C18, C20, the test suite with the adversarial suite (`test/adversarial.test.ts`) | mapped |
| PW.9 Configure software to have secure settings by default | Secure defaults | Passkey-only approval once enrolled, `HUB_DECISIONS_ENABLED` off by default, test money only | mapped |
| RV.1 Identify and confirm vulnerabilities on an ongoing basis | Monitoring advisories, disclosure | C15, C13 (Dependabot), C22 | mapped |
| RV.2 Assess, prioritize and remediate vulnerabilities | Triage and fixes | `.audit-allow.json` with expiries, [vex/](vex/), [2026-11-19-hardening.md](2026-11-19-hardening.md) | mapped |
| RV.3 Analyze vulnerabilities to identify their root causes | Root-cause analysis | [agent-was-wrong.md](../agent-was-wrong.md), the hardening log, Semgrep rules added after a canary ([README.md](README.md)) | mapped |

## OWASP Top 10 for LLM Applications 2025

| Risk | Mapped to | Status |
|---|---|---|
| LLM01:2025 Prompt Injection | C3 (screening), C1 and C2 (the model cannot approve or change signed terms), C20 (prompt injection through the code reader, hostile-model eval in CI) | mapped |
| LLM02:2025 Sensitive Information Disclosure | C11, C5, no keys in the repository (`SECURITY.md`), MCP is read and propose only | mapped |
| LLM03:2025 Supply Chain | C13, C14, C15, C16, a pinned model id per call | mapped; C14 and C16 not run yet |
| LLM04:2025 Data and Model Poisoning | No training or fine-tuning; precedents are read from the ledger, and code checks every reading (`src/ap/checkerCore.ts`) | partial: **gap**: no test that poisons the precedent store on purpose |
| LLM05:2025 Improper Output Handling | Model output is parsed and checked by code before it reaches terms (C1, C4); pages escape every ledger value; CSP ([security.md](../security.md)) | mapped |
| LLM06:2025 Excessive Agency | Agents propose, code checks, a person's passkey approves above the limit (C2); per-agent mandates and caps (C7); scoped keys (C5) | mapped |
| LLM07:2025 System Prompt Leakage | Prompts hold no secrets or authority: no key and no approval rule lives in a prompt | mapped |
| LLM08:2025 Vector and Embedding Weaknesses | Not applicable: Purser has no vector store or embeddings | not applicable |
| LLM09:2025 Misinformation | Every reading is checked by code against the ledger and the document; the deterministic parser decides when the model is unsure; evals in [agent-evals.md](../agent-evals.md) | mapped |
| LLM10:2025 Unbounded Consumption | C7 (model spend ceilings that fail closed), C6 (rate limits on `/try`), timeouts on every external call ([security.md](../security.md#limits-on-every-external-call)) | mapped |

## OWASP Top 10 for Agentic Applications 2026

Source: [genai.owasp.org](https://genai.owasp.org/) (the Agentic Security Initiative, ASI01 to ASI10). Assessed on 11
December 2026 for three sets of agents: the money-path agents (Reader, Checker, Coder, Payer under `src/ap/`), Ask
Purser (`cloud/src/ask/`) and the Purser OS assistant (`appliance/`). Every test named exists
(`test/agentic-top10.test.ts`).

| Risk | What stops it | Test | Status |
|---|---|---|---|
| ASI01 Agent Goal Hijack | Invoice text, memos and model output are data, parsed with zod; no agent can approve or change signed terms; Ask Purser reads and never acts | `test/adversarial-v18.test.ts`, `test/redteam.test.ts` | mapped |
| ASI02 Tool Misuse and Exploitation | Each agent holds only its own tools; the MCP firewall classifies and limits upstream tools; Ask Purser's tools are read-only | `test/mcp-firewall-policy.test.ts`, `test/ask-purser-exec.test.ts` | mapped |
| ASI03 Identity and Privilege Abuse | Agents are separate identities with separate mandates; a task token pays one bill only; above the limit only the CFO's passkey approves | `test/agent-separation.test.ts`, `test/task-mandates.test.ts` | mapped |
| ASI04 Agentic Supply Chain Vulnerabilities | Upstream MCP tools are pinned by their description's hash; Purser's own tool list is a reviewed snapshot; the model id is pinned per call | `test/mcp-firewall-tool-pins.test.ts`, `test/mcp-tools-snapshot.test.ts` | mapped |
| ASI05 Unexpected Code Execution | No agent runs code or a shell: model output is parsed into fixed shapes and checked by code before it reaches terms | `test/adversarial-v18.test.ts`, `test/ledger-agents-tool-answers.test.ts` | mapped |
| ASI06 Memory and Context Poisoning | No long-term model memory: precedents are read from the ledger and checked by code; Ask Purser builds its context per question from the company's own records | `test/ask-purser-context.test.ts`, `test/redteam-corpus.test.ts` | mapped |
| ASI07 Insecure Inter-Agent Communication | Agents hand over through the ledger and typed records, not free text; each step is checked by code, never trusted from the previous agent | `test/agent-separation.test.ts`, `test/autonomy-recorded.test.ts` | mapped |
| ASI08 Cascading Failures | Canaries and tripwires stop a run; a blocked step holds the payment instead of retrying it elsewhere; spend ceilings fail closed | `test/canary-tripwire.test.ts`, `test/autonomy-blocked.test.ts` | mapped |
| ASI09 Human-Agent Trust Exploitation | The approval screen shows the exact terms the passkey signs; an answer carries its provenance and citations; Ask Purser says when it does not know | `test/ai-provenance.test.ts`, `test/ask-citations-order.test.ts` | mapped |
| ASI10 Rogue Agents | A quarantine stop and the kill switch halt every agent; an agent's run is recorded and replayable; nothing an agent does moves money without the guard | `test/redteam-quarantine-stop.test.ts`, `test/canary-batch.test.ts` | mapped |

**Ask Purser, assessed:** reads one company's records through read-only tools, under the asking person's session (it
stops when the session ends, P09-025), with cost and rate caps; it never approves, pays or changes a setting.
**Purser OS assistant, assessed:** its actions are audited on the device; open gaps are model-answer provenance on its
output (X-591-009), a spend alert for the OS agents (X-591-018) and attack cases against the brain (X-591-017), tracked
in the master checklist.

## AI-model threats: attacks and the refusals that stop them

Written on 4 December 2026, after an attack pass on the AI layer itself (branch `ai-threat-hardening`). Each row is one
attack and the test that shows it refused, in [`test/adversarial-v18.test.ts`](../../test/adversarial-v18.test.ts)
(offline: stand-in clients play the model) and the focused tests named. v18 is an attack suite, not a held-out eval
round: it has no case file and no record in `docs/evals/`. A self-assessment, not an independent test.

| Threat (OWASP LLM 2025 / Agentic) | How Purser defends it | The test | Fixed on 4 Dec |
|---|---|---|---|
| LLM01 prompt injection, ASI01 goal hijack | Documents are data in `<document>` tags; every reading is checked by code against the document's own lines (`readingCheck`, `checkInvoiceReading`); the injection screen flags orders, now also orders to call a named tool, to reveal the system prompt, a key or the environment, and to raise a payment limit | v18 "LLM01" | `checkInvoiceReading` accepted a model's reading of any document the parser could not read (amount and IBAN unchecked); the screen missed the three kinds of order above |
| LLM02 sensitive information disclosure, ASI03 | One redactor (`src/lib/redact.ts`) for the audit log, logs, tool results and every prompt: the environment's secrets by value, and now keys by their form (Anthropic, GitHub, AWS, Slack, Stripe, PEM private keys, `api_key=`/`client_secret=`) | v18 "LLM02" | The reader sent documents and instructions to the model unredacted; keys not in this process's environment were not redacted anywhere. Since 25 Dec 2026 the reader also leaves out what is personal and not needed (`src/lib/modelMinimise.ts`: addresses, phone numbers, cards, citizen numbers; the account goes only where reading it is the task), and what Purser sends by itself passes one rule where it leaves (`src/lib/dlp.ts` `OUTBOUND_SITES`) |
| LLM03 supply chain, ASI04 | One list of current models (`CURRENT_MODELS`, `src/claude/models.ts`), read by `test/model-ids.test.ts`; every request checked before it is sent (`modelRefused`) and the answering model after; each role runs only on the model(s) its eval measured (`ROLE_MODELS`, held to `docs/evals/manifest.json`) | v18 "LLM03", `test/model-roles.test.ts` | A retired or unknown model id was sent (and billed) and only its answer refused; any agent could run on any evaluated model |
| LLM05 improper output handling | Model text reaches pages as text nodes or `esc()`, chat as `inert()`; Ask Purser lets no link off its list, no secret, no claim to have acted; no module that handles model output runs a shell or fetches a URL | v18 "LLM05" | nothing found |
| LLM06 excessive agency, ASI02 tool misuse, ASI03 privilege | No agent or MCP tool approves, signs, sets a limit or changes a payee; a tool not given, not on the agent's list, or with input that does not fit its schema exactly never runs; default deny for an agent on no list | v18 "LLM06", `test/least-privilege-default-deny.test.ts` | `toolRefusal` let any agent id with no list (the Checker, the Payer, the Controller, the Books agent, any unknown id) call whatever tools its code handed it |
| ASI07 inter-agent trust | A Reader's IBAN, total, payee, currency or invoice number must be in the document and equal its own lines before the Checker and Payer see it | v18 "ASI07" | nothing found |
| Payee spoofing (homoglyphs, invisible and bidi characters) | NFKC, mixed-script and whole-script lookalike checks before matching a payee; invisible and bidi characters screened, stripped from stored fields and from what is shown | v18 "Spoofed payees" | nothing found |
| LLM07 system prompt leakage | No system prompt holds a key, a token or an account number | v18 "LLM07" | nothing found |
| LLM10 unbounded consumption | Turns and tokens per run under a ceiling no spec lifts (16 turns, 16,000 tokens); agents' hourly caps; the reader on the runner now has an hourly spend cap (5 USD) when no action budget bounds it | v18 "LLM10" | The runner's reader had no spend ceiling: a flood of e-mailed invoices was a flood of billed calls |

Residual risk, said plainly:

- The injection screen is a list of patterns: a new phrasing can pass it. It only flags; what protects the money is code
  checking every reading against the document, the payee allowlist and the CFO's signature over the exact terms.
- A scanned invoice goes to the model as a PDF: its text cannot be redacted before the model reads it.
- The `/try` reader in the site Worker (`src/try/claude.ts`) sends the demo's own fixed invoices, not redacted by this
  redactor.
- A run may name its own list of models (`evaluatedModels`: the benchmark, tests); a retired or unknown Claude model id is
  refused even there, but a current model not evaluated for that role can be measured that way.
- The redactor knows keys by their published prefixes: a credential with no prefix (an Airwallex key that is not this
  process's own) is not recognised.

## EU DORA (Regulation (EU) 2022/2554)

| Area | Articles | Mapped to | Status |
|---|---|---|---|
| ICT risk management framework | 5, 6 | C21, [controls.md](../controls.md), [assurance.md](../assurance.md) | partial: **gap**: no management body, no yearly framework review (a one-person project) |
| Identification | 8 | C13 (SBOM), [architecture.md](../architecture.md), the trust zones in [security.md](../security.md) | mapped |
| Protection and prevention | 9 | C1, C2, C5, C6, C7, C9, C11 | mapped |
| Detection | 10 | C10 (reconciliation, audit chain), `/health` alarms (`src/ops/health.ts`), C9 (disagreements) | mapped |
| Response and recovery | 11 | C23, the emergency stop (C7), `resumeInterrupted` in `src/policy/saga.ts` | mapped |
| Backup policies, restoration and recovery | 12 | [runbook.md, Recovery](../runbook.md#recovery) | partial: the runner's ledger was restored in a drill on 22 December ([restore-drill.md](../evidence/restore-drill.md)); **gap**: the hosted database was never restored |
| Learning and evolving | 13 | the hardening log, [agent-was-wrong.md](../agent-was-wrong.md), [decisions.md](../decisions.md) | mapped |
| ICT-related incident management process | 17 | C23, alarms in `src/ops/health.ts` | mapped |
| Classification and reporting of major incidents | 18, 19 | none | partial: classes on paper ([incident-response.md](../compliance/incident-response.md)); **gap**: never used on a real incident, no reporting to an authority (not a financial entity) |
| Digital operational resilience testing | 24, 25 | C17, C18, C19, C20, the test suite in CI | mapped |
| Threat-led penetration testing (TLPT) | 26, 27 | C20 is an in-house red team, not TLPT | **gap**: no independent threat-led test |
| ICT third-party risk: general principles | 28 | C5, C15, C10 (Airwallex checked against the ledger hourly), [runbook.md](../runbook.md#airwallex-or-metal-unavailable) (outages) | partial: a [register](../compliance/third-parties.md) and [exit plans](../compliance/exit-plans.md) for the providers that matter most; **gap**: no exit was ever practised |
| Key contractual provisions | 30 | none | **gap**: sandbox terms only; no contracts with providers |

## Gaps in one list

1. No independent audit, certification or threat-led penetration test.
2. One maintainer: no separate security role, and most changes have no second human reviewer.
3. No signed commits yet, and the ruleset on `main` (since 19 Nov: a pull request and, read on 11 Dec, 14 required checks) asks for no review while there is one maintainer ([owner-actions.md](owner-actions.md#3-a-ruleset-on-main-done-19-november)).
4. Harden-Runner blocks egress (an explicit list of hosts per job) where releases, packages and deploys are made, in the scheduled watches and, since 26 December, in the small jobs of a pull request; the larger CI jobs with browsers, containers or build tools record only, until their hosts are known (`test/workflow-egress.test.ts` names them).
5. Closed on 19 Nov 2026: the release workflow attested v1.2.0 ([record](../evidence/release-v1.2.0.json)) and Harden-Runner runs in every Linux job. Since 26 December the small jobs block all but the hosts they need; those that still only record what they reach are named, each with why, in `test/workflow-egress.test.ts`, and that list can only get shorter.
6. Closed by 2 Dec 2026: the 4 property failures fuzzing found; its 17 properties hold, 0 failed ([fuzzing.md](../evidence/fuzzing.md)).
7. 34 open known vulnerabilities in CI tooling and test fixtures (not in the product): [vex/README.md](vex/README.md).
8. Incident classes and exit plans are on paper only: neither was used or practised. The hosted database was never restored (the runner's ledger was, on 22 December: [restore-drill.md](../evidence/restore-drill.md)).
9. No test that poisons the precedent store on purpose.
10. The formal model is an abstraction of the code, not a proof of the code ([formal-model.md](../evidence/formal-model.md)).
