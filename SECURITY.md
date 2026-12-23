<div align="center">

<a href="README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/purser-mark-dark.svg"><img src="docs/assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Security

**How to report a vulnerability in Purser privately, how fast you hear back, and what is in scope.**

[![Report privately: GitHub advisory](https://img.shields.io/badge/report_privately-GitHub_advisory-46596a?style=flat-square&labelColor=0b1c2c)](https://github.com/agamemnon-coder/x402-business-agents/security/advisories/new)&nbsp;[![Acknowledged: within 3 working days](https://img.shields.io/badge/acknowledged-within_3_working_days-007f78?style=flat-square&labelColor=0b1c2c)](#disclosure-timeline)&nbsp;[![Disclosure: within 90 days](https://img.shields.io/badge/disclosure-within_90_days-007f78?style=flat-square&labelColor=0b1c2c)](#disclosure-timeline)&nbsp;[![Supported: main and the latest release](https://img.shields.io/badge/supported-main_%C2%B7_latest_release-007f78?style=flat-square&labelColor=0b1c2c)](#supported-versions)&nbsp;[![CodeQL](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/github-code-scanning/codeql/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/github-code-scanning/codeql)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](#scope)

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/agamemnon-coder/x402-business-agents/badge)](https://scorecard.dev/viewer/?uri=github.com/agamemnon-coder/x402-business-agents)&nbsp;[![OpenSSF Best Practices](https://img.shields.io/badge/openssf_best_practices-silver-46596a?style=flat-square&labelColor=0b1c2c)](https://www.bestpractices.dev/projects/16923)&nbsp;[![Secrets: gitleaks on every push](https://img.shields.io/badge/secrets-gitleaks_on_every_push-007f78?style=flat-square&labelColor=0b1c2c)](#no-secrets-in-this-repository)

[Purser Security](#purser-security) · [Report](#reporting-a-vulnerability) · [Handling](#how-a-report-is-handled) · [Scope](#scope) · [Controls](#security-controls-at-a-glance) · [Trust boundaries](#trust-boundaries-and-the-money-path)

</div>

## Purser Security

<!-- Purser Security: the wide shield, the figures, the globe, the architecture, the six cards (scripts/page-heroes/security.ts) -->

<a href="https://purseragent.com/security"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/pages/security-shield-wide-dark.svg"><img src="docs/assets/pages/security-shield-wide-light.svg" alt="Purser Security: Purser's mark turns into a shield around the feather; then four layers: the passkey over the exact terms, hybrid ML-DSA signatures on the audit record, ML-KEM TLS on both workers.dev hosts, and the crypto inventory; passkeys still classical (animated)" width="100%"></picture></a>

**Purser Security · new in [v1.8.0](docs/releases/v1.8.0.md)** · 3,001 of 3,001 post-quantum test vectors pass · a CBOM of 51 assets · 53 of 53 attacks stopped before money moved (test money only)

**Purser Security** is how Purser guards a payment and its record, and the department that keeps checking it
([security/](security/README.md)): every defence layer is enforced by code that does not trust the layer before it, and
has a test that shows it refusing ([the layers](security/layers.md)). Nothing here is quantum-proof.

<img src="docs/assets/security/trust-globe-3200x1800.png" alt="The Purser Security trust network as of 4 December 2026: Purser Cloud and Sigstore Rekor live; notaries N1 (France) and N2 (Netherlands) and OpenTimestamps integrated, not live; partner notaries planned" width="100%">

<sub>**Live:** Purser Cloud, Sigstore Rekor · **Integrated, not live:** N1 · France, N2 · Netherlands, OpenTimestamps · **Planned:** Partner notary · statuses as of 4 December 2026; the partner notaries' places are illustrative; test money only</sub>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/security/trust-architecture-dark.svg"><img src="docs/assets/security/trust-architecture-light.svg" alt="The trust architecture as of 4 December 2026: seven layers from the AI proposal to the bank, each part's status and cryptographic family (animated)" width="100%"></picture>

<table>
<tr><td><a href="docs/security/pq-passkey.md"><img src="docs/assets/security/cards/purser-security-01-passkeys.png" alt="01 Passkeys: The CFO signs the exact terms. ES256 passkey: live; ML-DSA passkeys verified: integrated, not live; Chip + ML-DSA-65 on a TPM: integrated, not live" width="260"></a></td><td><a href="docs/security/post-quantum.md#families-beyond-ml-kem-ml-dsa-and-slh-dsa"><img src="docs/assets/security/cards/purser-security-02-families.png" alt="02 Post-quantum families: No single assumption to break. ML-KEM-768: live; ML-DSA-65: integrated, not live; SLH-DSA: integrated, not live; HQC · McEliece: planned" width="260"></a></td><td><a href="docs/security/approval-notary.md"><img src="docs/assets/security/cards/purser-security-03-notaries.png" alt="03 Notary network: No single machine approves. N1 · N2 quorum: integrated, not live; N3 offline recovery: integrated, not live; Confidential VM: planned" width="260"></a></td></tr>
<tr><td><a href="docs/transparency/README.md"><img src="docs/assets/security/cards/purser-security-04-transparency.png" alt="04 Transparency: History no one can quietly rewrite. Rekor entry 4128274903: live; Checkpoint-head witnesses: integrated, not live; Approver-key log: integrated, not live" width="260"></a></td><td><a href="docs/security/agent-separation.md"><img src="docs/assets/security/cards/purser-security-05-ai.png" alt="05 AI defence: Agents propose. Code checks each one. Parsed with zod: live; TLA+ model, 0 errors: live; Hybrid agent identities: integrated, not live" width="260"></a></td><td><a href="docs/security/appliance.md"><img src="docs/assets/security/cards/purser-security-06-appliance.png" alt="06 The appliance: A notary you can hold. N2 notary: integrated, not live; TPM-sealed ML-DSA-65: integrated, not live" width="260"></a></td></tr>
</table>

The six layers as cards: [PDF](docs/assets/security/cards/purser-security-cards.pdf) · [all the visuals](docs/assets/security/README.md) · [/security](https://purseragent.com/security) · [every measure, with its record](docs/security/README.md) · [post-quantum: what holds now, and what does not](docs/security/post-quantum.md)

<!-- /Purser Security -->

## Reporting a vulnerability

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/pages/security-dark.svg"><img src="docs/assets/pages/security-light.svg" alt="From your private report to the advisory: reported through GitHub's private form, acknowledged within 3 working days, assessed within 10, fixed in private, a PATCH release, disclosed within 90 days, with credit by name (animated)" width="100%"></picture>

> [!CAUTION]
> **Never report a vulnerability in a public issue, pull request or discussion.** Use GitHub's private form below.
> Test money only (the Airwallex sandbox, Alta (formerly Metal) testnet): do not test against the hosted relay with real
> credentials, and do not test partners' systems.

| Channel | How |
|---|---|
| **GitHub private vulnerability reporting** (enabled; preferred) | https://github.com/agamemnon-coder/x402-business-agents/security/advisories/new (Security → Advisories → Report a vulnerability). Only you and the maintainer see it; the fix is prepared in the advisory's private fork. |
| If you cannot use GitHub's form | Ask the maintainer for a private channel through their GitHub profile, https://github.com/agamemnon-coder, with no details in public. |
| Machine-readable | `/.well-known/security.txt` on the relay (https://purseragent.com/.well-known/security.txt). Published advisories: https://github.com/agamemnon-coder/x402-business-agents/security/advisories |

Include what is affected (the route, file or commit), how to reproduce it, and what an attacker gains.

The full policy (scope, how to test, safe harbour, service levels, and how a report becomes a private advisory and a
fix): [docs/security/disclosure-policy.md](docs/security/disclosure-policy.md).

### Disclosure timeline

| When | What happens |
|---|---|
| Within 3 working days of the report | We acknowledge it and say who is looking at it. |
| Within 10 working days | We tell you whether it is in scope and how severe we think it is (CVSS where it helps). |
| As soon as a fix is ready | A PATCH release, and the hosted test preview redeployed if it is affected. |
| Within 90 days of the report at the latest | Coordinated public disclosure: the GitHub security advisory is published (with a CVE requested through GitHub when the issue affects users), sooner once the fix is out, at a date agreed with you. |

If we cannot fix it within 90 days, we agree a later date with you and say why in the advisory. You are free to disclose
after 90 days if we have stopped answering.

## How a report is handled

```mermaid
flowchart LR
  R["You report privately<br/>GitHub private<br/>vulnerability reporting"]:::purser --> A1["1 · Acknowledge<br/>within 3 working days"]:::cash
  A1 --> A2["2 · Assess<br/>within 10 working days:<br/>in scope? how severe?"]:::cash
  A2 --> A3["3 · Fix in private<br/>in the advisory's private fork,<br/>a regression test that<br/>fails before the fix"]:::cash
  A3 --> A4["4 · Release<br/>a PATCH release; the test<br/>preview redeployed if affected"]:::paid
  A4 --> A5["5 · Disclose<br/>the advisory published,<br/>normally within 90 days"]:::cash
  A5 --> C["Credit<br/>in the advisory and<br/>the release notes"]:::purser
  classDef purser fill:#246bdd,stroke:#89b5fc,color:#fff
  classDef cash fill:#0369a1,stroke:#38bdf8,color:#fff
  classDef paid fill:#047857,stroke:#34d399,color:#fff
```

Each step in a sentence:

- **Acknowledge** in the advisory, with who is looking at it.
- **Assess** together with the reporter, who hears the outcome either way.
- **Fix in private** with a regression test that fails before the fix ([CONTRIBUTING.md](CONTRIBUTING.md#tests-come-with-the-change)),
  checked against the assurance case ([docs/assurance.md](docs/assurance.md)) when it touches the money rules.
- **Release** a PATCH ([docs/releasing.md](docs/releasing.md)) whose notes name the advisory.
- **Disclose** the advisory, with a CVE requested through GitHub when the issue affects users.

## Supported versions

| Version | Gets security fixes |
|---|---|
| `main` | ✅ Yes |
| The latest release ([docs/releases/](docs/releases/)) | ✅ Yes ([docs/releasing.md](docs/releasing.md#supported-versions-and-upgrading)) |
| Older releases | ❌ No: upgrade to the latest release |
| The submission tags `v1.0-submission` and `v1.1-submission` | ❌ No: the hackathon submissions |

No other release branches. The submission tags are lightweight tags on GitHub: `v1.0-submission` names `b704672c0`
(8 November) and `v1.1-submission` names `a1807f2ef` (15 November, the merge of #400); an earlier annotated
`v1.1-submission` made on the maintainer's machine named `c431a4689` (#358) and is not the tag on GitHub. Release tags:
[docs/releasing.md](docs/releasing.md) (signed and verified on GitHub: `v1.4.0`, `v1.6.0` and `v1.7.0`, the latest;
`v1.5.0` to `v1.5.4` and `v1.6.1` are annotated tags without a signature, `v1.6.1` made without the maintainer's key;
every release since v1.5.0 carries SLSA Build Level 3 provenance and an attested SBOM, signed with Sigstore by the
release workflow).

## Security support periods

Each product's security support period (the Cyber Resilience Act's, at least five years for a product on the market) is
declared in [docs/security/support-periods.md](docs/security/support-periods.md) and on the `/security` page. Nothing of
Purser is on the market yet: Purser OS, the Purser Key firmware, the npm packages and Purser Cloud are each pre-release,
with no support period running; at each product's first release it gets 5 years of security updates.

## Scope

| ✅ In scope | ❌ Out of scope |
|---|---|
| The relay Worker (`worker/`): the site, `/try/sign`, and the relay's Durable Object that carries proposals and approvals | The partners' own systems (the Airwallex sandbox, Alta testnet, Airi, T:0, Moneybird): report those to them |
| Purser Cloud (`cloud/`): the console, its API, its engine, and the MCP server at `/mcp` (read and propose only: no tool can approve or pay) | Denial of service against the hosted test preview |
| The passkey approval flow, the policy and money executors (`src/policy`, `src/executors`), and the hash-chained audit log with its on-chain anchor (`src/audit`, `src/anchor`) | Anything that needs a real person's device or account |
| The TAP merchant layer (`src/visa`) | |

The threat model is [docs/security.md](docs/security.md); the controls are [docs/controls.md](docs/controls.md).

## Security controls at a glance

What stands between an agent and the money, and what keeps the code honest. Each badge opens the control's own
document or code: blue for Purser and the CFO's approval, green for what CI checks, amber for test money.

| Control | What it does | Where |
|---|---|---|
| [![Approval: passkey-signed terms](https://img.shields.io/badge/approval-passkey--signed_terms-007f78?style=flat-square&labelColor=0b1c2c)](src/lib/terms.ts) | Above a limit, the CFO's passkey (Face ID) signs the SHA-256 of the exact terms; one cent changed and it no longer verifies. | [src/lib/terms.ts](src/lib/terms.ts), [src/policy/approvals.ts](src/policy/approvals.ts) |
| [![Execution: re-checks the signed hash](https://img.shields.io/badge/execution-re--checks_the_signed_hash-007f78?style=flat-square&labelColor=0b1c2c)](src/policy/hashFirst.ts) | Before anything leaves for a rail, the executor checks that the stored terms still hash to what was signed. | [src/policy/hashFirst.ts](src/policy/hashFirst.ts), [src/executors/](src/executors/) |
| [![Agent identity: Ed25519-signed requests](https://img.shields.io/badge/agent_identity-Ed25519_signed_requests-007f78?style=flat-square&labelColor=0b1c2c)](docs/security/agent-identity.md) | Each agent that can move money has its own key; a money-relevant request carries a signature over that exact request, and a replay is refused. | [docs/security/agent-identity.md](docs/security/agent-identity.md) |
| [![Audit: hash-chained, anchored](https://img.shields.io/badge/audit-hash--chained%2C_anchored-007f78?style=flat-square&labelColor=0b1c2c)](src/audit/log.ts) | Every event goes into a hash-chained log whose head is anchored on Alta testnet. | [src/audit/log.ts](src/audit/log.ts), [src/anchor/](src/anchor/) |
| [![Releases: SBOM and SLSA L3 provenance](https://img.shields.io/badge/releases-SBOM_%C2%B7_SLSA_L3_provenance-007f78?style=flat-square&labelColor=0b1c2c)](docs/security/README.md#verify-a-release) | A release carries a CycloneDX bill of materials and Sigstore-signed attestations; releases after `v1.2.0` also carry SLSA Build Level 3 provenance. | [docs/security/README.md](docs/security/README.md#verify-a-release), [release.yml](.github/workflows/release.yml) |
| [![Static analysis: CodeQL](https://img.shields.io/badge/static_analysis-CodeQL-007f78?style=flat-square&labelColor=0b1c2c)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/github-code-scanning/codeql) | GitHub's code scanning on the repository. | [Code scanning](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/github-code-scanning/codeql) |
| [![AI findings: code scanning, not public](https://img.shields.io/badge/AI_findings-code_scanning%2C_not_public-007f78?style=flat-square&labelColor=0b1c2c)](docs/ai-engineering.md#the-weekly-ai-security-audit) | What the weekly AI security audit finds, and every attack of the weekly red team that got through, goes to GitHub code scanning (people with write access only), never in a public issue, comment, log or artifact; a red-team success is held back until fixed. | [docs/ai-engineering.md](docs/ai-engineering.md#the-weekly-ai-security-audit), [learning-loop.md](docs/redteam/learning-loop.md#how-a-finding-becomes-a-fix) |
| [![Secrets: gitleaks](https://img.shields.io/badge/secrets-gitleaks-007f78?style=flat-square&labelColor=0b1c2c)](#no-secrets-in-this-repository) | gitleaks on every push and on the whole history of the commit under check. | [ci.yml](.github/workflows/ci.yml), [below](#no-secrets-in-this-repository) |
| [![OpenSSF: Scorecard and Best Practices](https://img.shields.io/badge/OpenSSF-Scorecard_%C2%B7_Best_Practices-007f78?style=flat-square&labelColor=0b1c2c)](https://www.bestpractices.dev/projects/16923) | The OpenSSF Scorecard workflow, and the project's OpenSSF Best Practices entry. | [scorecard.yml](.github/workflows/scorecard.yml), [bestpractices.dev](https://www.bestpractices.dev/projects/16923) |
| [![Money: test only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](#scope) | The Airwallex sandbox, Alta testnet and Visa via Airwallex's Airi (sandbox): no real money moves. | [Scope](#scope) |

## Trust boundaries and the money path

What a report is measured against: a payment crosses these boundaries, and Purser's checks, the CFO's passkey, the
executor's re-check and the rails' own limits can each stop it. The full diagram, with what crosses each arrow and what
checks it: [docs/security.md](docs/security.md#trust-boundaries).

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/anim/money-path-security-dark.svg"><img src="docs/assets/anim/money-path-security.svg" alt="One payment on test money: the agent proposes, Purser's checks, the CFO's passkey and the executor's re-check each light green, the rail pays and the audit chain records it; then a payment whose terms changed by one cent after signing turns red at the executor and is refused, nothing paid" width="100%"></picture>

```mermaid
flowchart LR
  subgraph U["Untrusted"]
    IN["Invoices, emails, x402 servers,<br/>visitors, outside agents"]:::refused
    CL["Claude<br/>no key, fixed tools"]:::agent
    W["Relay Worker<br/>queues proposals and approvals"]:::proof
  end
  subgraph T["Trusted: the runner"]
    CK["Purser's checks in code<br/>limits, payee, duplicates,<br/>the CFO's emergency stop"]:::purser
    EX["Executor<br/>re-checks the approved terms' hash<br/>and the passkey signature"]:::purser
    LOG["Hash-chained audit log<br/>anchored on Alta testnet"]:::proof
  end
  subgraph P["The CFO's phone"]
    PK["Passkey, Face ID<br/>signs the SHA-256<br/>of the exact terms"]:::purser
  end
  subgraph Q["The rails, each with its own limits"]
    AW["Airwallex sandbox"]:::testmoney
    AL["Alta testnet"]:::testmoney
    VI["Visa via Airwallex's Airi<br/>sandbox"]:::testmoney
  end
  IN -- "data, never instructions" --> CK
  CL -- "typed answers, checked by code" --> CK
  CK -- "within the limits" --> EX
  CK -- "above a limit: the exact terms" --> W
  W --> PK
  PK -- "signature over the terms' hash" --> W
  W -- "verified on the runner" --> EX
  EX -- "one cent changed" --> X["Refused.<br/>Nothing paid."]:::refused
  EX -- "terms match" --> AW & AL & VI
  EX --> LOG
  classDef purser fill:#246bdd,stroke:#89b5fc,color:#fff
  classDef agent fill:#356fcd,stroke:#89b5fc,color:#fff
  classDef paid fill:#047857,stroke:#34d399,color:#fff
  classDef refused fill:#be123c,stroke:#fb7185,color:#fff
  classDef testmoney fill:#b45309,stroke:#fbbf24,color:#fff
  classDef proof fill:#334155,stroke:#94a3b8,color:#fff
  style U fill:#be123c1a,stroke:#fb7185
  style T fill:#246bdd1a,stroke:#89b5fc
  style P fill:#246bdd1a,stroke:#89b5fc
  style Q fill:#b453091a,stroke:#fbbf24
```

> [!NOTE]
> The CFO's emergency stop ran live for payments on the Airwallex sandbox on 26 November: a signed stop held a supplier
> payout at the rail with no create sent, and lifting it took the passkey (a virtual test passkey;
> [record](docs/runs/2026-11-26-stop-at-rail-live.md)). Freezing every card on a stop is tested against stand-ins only
> ([docs/claims.md](docs/claims.md)).

## Credit

Every reporter of a vulnerability that is resolved is credited by name (or handle) in the published advisory and in the
release notes, unless they ask to stay anonymous. Resolved reports, with their credit, are listed below.

| Date | Advisory | Reported by |
|---|---|---|
| (none yet) | No vulnerability has been reported through this process as of 1 December 2026. | |

The reviews and sweeps the project ran itself (the security reviews of 1, 8 and 13 November, the sweeps of
15 November) are in [docs/security.md](docs/security.md) and their tests; they were not outside reports.

## No secrets in this repository

No key, token, password or environment value is committed: gitleaks scans every push and the whole history of the
commit under check (CI job `secrets`), and its accepted false positives are listed by fingerprint, each with the reason,
in `.gitleaksignore`. Live runs read their keys from the environment or a proxy, never from a file in the repository;
`.env.example` lists variable names only. If you find a secret here, report it privately as above.

<details><summary><b>Where to read more</b></summary>

| Document | What it holds |
|---|---|
| [docs/security.md](docs/security.md) | The threat model: what we protect, the attackers and attacks, what stops each one, the accepted risks |
| [docs/controls.md](docs/controls.md) | Every control, how it works, and its evidence |
| [docs/security/README.md](docs/security/README.md) | The security artefacts: the software bill of materials, the supply-chain and static-analysis checks, how to verify a release |
| [docs/assurance.md](docs/assurance.md) | The assurance case: each invariant about money, the function that enforces it, its tests |
| [GOVERNANCE.md](GOVERNANCE.md) | Who holds the security response role |

</details>
