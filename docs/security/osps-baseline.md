<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# OpenSSF OSPS Baseline, control by control

**Every control of the Open Source Project Security Baseline (version 2026-08-28), levels 1 to 3, against the repository: of 64, 57 Met, 2 for the owner to check, 3 Not met, 2 not applicable.**

[![OSPS Baseline level 1: 22 Met, 1 owner check, 1 N/A of 24](https://img.shields.io/badge/OSPS_level_1-22_Met%2C_1_owner_check%2C_1_N%2FA_of_24-007f78?style=flat-square&labelColor=0b1c2c)](#level-1)&nbsp;[![OSPS Baseline level 2: 17 Met, 1 owner check, 1 Not met of 19](https://img.shields.io/badge/OSPS_level_2-17_Met%2C_1_owner_check%2C_1_Not_met_of_19-007f78?style=flat-square&labelColor=0b1c2c)](#level-2)&nbsp;[![OSPS Baseline level 3: 18 Met, 2 Not met, 1 N/A of 21](https://img.shields.io/badge/OSPS_level_3-18_Met%2C_2_Not_met%2C_1_N%2FA_of_21-007f78?style=flat-square&labelColor=0b1c2c)](#level-3)

[Summary](#summary) · [Owner actions](#owner-actions) · [Level 1](#level-1) · [Level 2](#level-2) · [Level 3](#level-3) · [Security Insights](../../SECURITY-INSIGHTS.yml) · [OpenSSF gold](openssf-gold.md)

</div>

The [OSPS Baseline](https://baseline.openssf.org/) is the OpenSSF's set of security controls for open-source projects, in
three maturity levels; the OpenSSF Best Practices badge site has a form for it
(<https://www.bestpractices.dev/en/projects/16923>, the *baseline* tabs). This page checks each control of
[version 2026-08-28](https://baseline.openssf.org/versions/2026-08-28) (the current one, read on 30 November 2026 from
its checklist) against this repository, with the evidence to paste. **Met** is backed by a file or a setting read on 30
November 2026 (repository settings through GitHub's read-only REST API: the ruleset on `main`, private vulnerability
reporting, secret scanning, immutable releases); **Owner check** is a setting a session cannot read; **Not met** says
what is missing. Nothing here is certified: these are the project's own answers.

Links point to `main`; they resolve once this page is merged.

## Summary

| Level | Controls | Met | Owner check | Not met | N/A |
|---|---|---|---|---|---|
| 1 | 24 | 22 | 1 | 0 | 1 |
| 2 | 19 | 17 | 1 | 1 | 0 |
| 3 | 21 | 18 | 0 | 2 | 1 |
| **All** | **64** | **57** | **2** | **3** | **2** |

<sub>Counted from the tables below. Level 1 has one control that is Met only with a caveat the owner should read (`OSPS-QA-05.01`, the compiled contract artifacts).</sub>

## Owner actions

1. **Not met, `OSPS-LE-01.01` (level 2): sign-off on every commit.** The `dco` check lists commits without a
   `Signed-off-by` line but never fails ([dco.yml](../../.github/workflows/dco.yml), `BLOCKING`). To meet it: sign off
   your own commits (`git commit -s`), then set `BLOCKING: "true"` in dco.yml; the ruleset on `main` already requires
   the check. Until then, answer Not met.
2. **Not met, `OSPS-QA-07.01` (level 3): a non-author human approval before merge.** The ruleset on `main` requires 0
   approving reviews. This needs a second person with review rights (the same blocker as gold's `two_person_review`,
   [openssf-gold.md](openssf-gold.md#what-blocks-gold-30-november-2026)). Answer Not met.
3. **Not met, `OSPS-VM-05.03` (level 3): every change checked against a policy for known-vulnerable and malicious
   dependencies, and blocked.** `npm audit` (in the required job `test`) blocks known vulnerabilities, and the
   dependency-review check (high and critical, licences) is a required check of the ruleset *main protection* (read
   from GitHub's API on 2 December 2026). What is left: nothing checks for malicious packages separately from the
   advisory database. To meet it: a check for malicious packages on every change (for example OSV-Scanner's
   malicious-package data, or a package firewall), blocking. Then answer Met.
4. **Owner checks** (a session cannot read these settings):
   - `OSPS-AC-01.01`: two-factor authentication on your GitHub account (checked by you on 19 November 2026,
     [openssf-gold.md](openssf-gold.md#2-check-two-factor-authentication-require_2fa-secure_2fa)); confirm it is still on.
   - `OSPS-AC-04.01`: Settings → Actions → General → *Workflow permissions*: **Read repository contents and packages
     permissions**. Every workflow already sets its own permissions (`permissions: {}` or `contents: read` at the top),
     so this is the default for anything new.
5. **Fill the form:** <https://www.bestpractices.dev/en/projects/16923>, the *baseline-1*, *baseline-2* and *baseline-3*
   tabs, with the status and the evidence from the tables below.

## Level 1

| Control | Status | Evidence |
|---|---|---|
| `OSPS-AC-01.01` MFA for sensitive resources | Owner check | Only the maintainer's account can change the repository; 2FA was confirmed by the owner on 19 Nov 2026 (authenticator app or security key, not SMS only): [openssf-gold.md](openssf-gold.md#require_2fa-must-met-checked-by-the-owner-19-november-2026). |
| `OSPS-AC-02.01` least privilege for new collaborators | Met | A user-owned repository: a collaborator exists only after the owner invites them by hand (Settings → Collaborators). There is none besides the owner (GitHub's contributors list: the owner, Claude sessions' commits and Dependabot; no collaborator). [GOVERNANCE.md](../../GOVERNANCE.md#how-a-second-maintainer-joins) says how one would be added. |
| `OSPS-AC-03.01` no direct commits to the primary branch | Met | Ruleset *main protection* (id 27665711, active, no bypass actors): changes only through a pull request ([repo-settings.md](../repo-settings.md#branch-protection-main)). |
| `OSPS-AC-03.02` deleting the primary branch | Met | The same ruleset has the `deletion` rule (and `non_fast_forward`). |
| `OSPS-BR-01.01` untrusted CI metadata sanitised | Met | No workflow uses `pull_request_target`; pull-request text reaches a script only through environment variables, never `${{ }}` inside `run:` ([threat-model.yml](../../.github/workflows/threat-model.yml), [dco.yml](../../.github/workflows/dco.yml)); dispatch inputs are checked against a pattern before use ([release.yml](../../.github/workflows/release.yml), [nightly-evidence.yml](../../.github/workflows/nightly-evidence.yml)). |
| `OSPS-BR-01.03` untrusted code gets no privileged credentials | Met | Pull requests run on `pull_request` (a fork gets a read-only token and no secrets); checkouts set `persist-credentials: false`; the two workflows with deployment or registry credentials run only by hand (or called by another workflow), each job in a GitHub environment that holds its secrets ([deploy.yml](../../.github/workflows/deploy.yml), [publish.yml](../../.github/workflows/publish.yml)). |
| `OSPS-BR-03.01` official channels over encrypted channels | Met | Every official URL is HTTPS: the repository, the site (https://kit11.max-31b.workers.dev, HSTS preloaded: [observatory.md](../evidence/observatory.md)), Purser Cloud, the MCP Registry entry ([SECURITY-INSIGHTS.yml](../../SECURITY-INSIGHTS.yml)). |
| `OSPS-BR-03.02` distribution channels authenticated | Met | Releases are downloaded from GitHub over HTTPS, with SHA256SUMS, Sigstore attestations and SLSA provenance ([release-verification.md](release-verification.md)). |
| `OSPS-BR-07.01` no unencrypted secrets in version control | Met | gitleaks on every push and over the whole history (CI job `secrets`); GitHub secret scanning and push protection on (read through the API, 30 Nov 2026); `.gitignore` keeps keys out ([key-management.md](key-management.md)). |
| `OSPS-DO-01.01` user guides | Met | [README.md](../../README.md#verify-it-yourself-in-3-commands), [docs/install.md](../install.md), [docs/README.md](../README.md). |
| `OSPS-DO-02.01` guide for reporting defects | Met | [SUPPORT.md](../../SUPPORT.md), the issue forms ([.github/ISSUE_TEMPLATE/](../../.github/ISSUE_TEMPLATE/bug_report.yml)), [CONTRIBUTING.md](../../CONTRIBUTING.md). |
| `OSPS-GV-02.01` public discussion | Met | Issues and GitHub Discussions are on (Discussions read through the API: `has_discussions: true`). |
| `OSPS-GV-03.01` contribution process | Met | [CONTRIBUTING.md](../../CONTRIBUTING.md). |
| `OSPS-LE-02.01` OSI licence for the source | Met | MIT ([LICENSE](../../LICENSE)); third-party files under OFL-1.1 and ISC, each per file in [REUSE.toml](../../REUSE.toml). |
| `OSPS-LE-02.02` OSI licence for released assets | Met | The release tarball is the source under MIT; the bill of materials lists the dependencies' licences. |
| `OSPS-LE-03.01` licence in the repository | Met | [LICENSE](../../LICENSE) and [LICENSES/](../../LICENSES/MIT.txt); `reuse lint` in CI (job `reuse`). |
| `OSPS-LE-03.02` licence with released assets | Met | The tarball is `git archive` of the tag, so it contains LICENSE, LICENSES/ and REUSE.toml. |
| `OSPS-QA-01.01` publicly readable repository | Met | https://github.com/agamemnon-coder/x402-business-agents (public). |
| `OSPS-QA-01.02` public record of changes | Met | git history on GitHub; force pushes to `main` blocked by the ruleset. |
| `OSPS-QA-02.01` dependency list | Met | `package.json` and `package-lock.json` (root), `worker/`, `sdk/`, `integrations/n8n/`, `fuzz/`; the CI tooling's Python pinned by hash (`.semgrep/requirements.txt`). |
| `OSPS-QA-04.01` list of codebases | N/A | One repository holds the whole project ([SECURITY-INSIGHTS.yml](../../SECURITY-INSIGHTS.yml), `project.repositories`). |
| `OSPS-QA-05.01` no generated executable artifacts | Met (caveat) | No binaries are committed. The caveat: the compiled Solidity contracts (`contracts/*.json`, bytecode next to each `.sol`) and generated TypeScript (`cloud/src/*.gen.ts`, `formal/dafny/out/reference.js`) are committed; each is rebuilt from its source by a script and compared in the tests, so none is an unreviewable executable. If the form's reviewer reads bytecode as an executable, answer Not met and remove them. |
| `OSPS-QA-05.02` no unreviewable binary artifacts | Met | The binary files are media for the docs and the site (PNG, WebP, JPEG, GIF, 11 MP4 and 4 WebM recordings, 5 PDFs) and one font, each covered by [REUSE.toml](../../REUSE.toml); no compiled program, archive or library. |
| `OSPS-VM-02.01` security contacts | Met | [SECURITY.md](../../SECURITY.md): GitHub private vulnerability reporting; also `/.well-known/security.txt` on the relay. |

## Level 2

| Control | Status | Evidence |
|---|---|---|
| `OSPS-AC-04.01` CI tasks default to least permissions | Owner check | Every workflow sets its permissions at the top (`permissions: {}` in all but `ci.yml`, `tap-interop.yml` and `windows.yml`, which set `contents: read`) and each job asks for what it needs. The repository default (Settings → Actions → Workflow permissions) cannot be read by a session; set it to read-only. |
| `OSPS-BR-02.01` unique version per release | Met | Semantic Versioning tags; release.yml refuses a tag that is not the version in package.json and server.json ([docs/releasing.md](../releasing.md)). |
| `OSPS-BR-04.01` change log per release | Met | [CHANGELOG.md](../../CHANGELOG.md) and release notes in [docs/releases/](../releases/), with every vulnerability fixed. |
| `OSPS-BR-05.01` standardised dependency tooling | Met | `npm ci` from the lockfile in every job and in the release; pip with `--require-hashes` for the CI tooling. |
| `OSPS-BR-06.01` signed releases or signed manifest | Met | SHA256SUMS, Sigstore-signed GitHub attestations and SLSA Build L3 provenance on every release since v1.4.0 ([release-verification.md](release-verification.md)); immutable releases on (API, 30 Nov 2026). |
| `OSPS-DO-06.01` how dependencies are selected and tracked | Met | [docs/security/README.md](README.md#the-supply-chain-details) (locked installs, Dependabot, dependency review, OSV-Scanner, npm audit), [CONTRIBUTING.md](../../CONTRIBUTING.md#code-review) (dependencies in review). |
| `OSPS-DO-07.01` build instructions | Met | [docs/install.md](../install.md) (the development environment), [CONTRIBUTING.md](../../CONTRIBUTING.md#before-you-open-a-pull-request). |
| `OSPS-GV-01.01` members with access to sensitive resources | Met | [GOVERNANCE.md](../../GOVERNANCE.md#roles-and-responsibilities): one maintainer holds every right and key. |
| `OSPS-GV-01.02` roles and responsibilities | Met | [GOVERNANCE.md](../../GOVERNANCE.md#roles-and-responsibilities). |
| `OSPS-GV-03.02` requirements for acceptable contributions | Met | [CONTRIBUTING.md](../../CONTRIBUTING.md#the-rules-this-repository-keeps), [Code review](../../CONTRIBUTING.md#code-review). |
| `OSPS-LE-01.01` contributors assert authorisation on every commit | **Not met** | The DCO is asked for ([CONTRIBUTING.md](../../CONTRIBUTING.md#sign-off-developer-certificate-of-origin)) but the check is advisory and most commits carry no sign-off. Owner action 1. |
| `OSPS-QA-03.01` status checks pass before commits reach main | Met | The ruleset requires 14 checks (`change-ticket`, `test`, `judge`, `firefox`, `webkit`, `security`, `secrets`, `formal`, `formal-dafny`, `reuse`, `sign-off`, `threat-model`, `Dependency review`, `verify-windows`; read from GitHub's API on 11 December 2026). |
| `OSPS-QA-06.01` an automated test suite before a change is accepted | Met | The full suite runs in the required job `test` on every pull request ([ci.yml](../../.github/workflows/ci.yml)). |
| `OSPS-SA-01.01` design documentation | Met | [docs/architecture.md](../architecture.md), [docs/how-it-works.md](../how-it-works.md). |
| `OSPS-SA-02.01` external interfaces | Met | [docs/agent-api.md](../agent-api.md), [openapi/](../../openapi/), [docs/mcp.md](../mcp.md). |
| `OSPS-SA-03.01` security assessment | Met | The threat model [docs/security.md](../security.md), [requirements.md](requirements.md), the red team ([docs/evidence/redteam-api.md](../evidence/redteam-api.md)). |
| `OSPS-VM-01.01` coordinated disclosure with timeframes | Met | [SECURITY.md](../../SECURITY.md#disclosure-timeline): acknowledged within 3 working days, assessed within 10, disclosed within 90. |
| `OSPS-VM-03.01` private reporting | Met | GitHub private vulnerability reporting, enabled (API, 30 Nov 2026). |
| `OSPS-VM-04.01` publish data about vulnerabilities | Met | Published advisories: https://github.com/agamemnon-coder/x402-business-agents/security/advisories (none yet); dependency findings with OpenVEX statements ([vex/](vex/README.md)). |

## Level 3

| Control | Status | Evidence |
|---|---|---|
| `OSPS-AC-04.02` minimum privileges per job | Met | No workflow grants write permissions at the top; each job that needs more than reading asks for it itself, most with the reason in a comment (for example [release.yml](../../.github/workflows/release.yml), [scorecard.yml](../../.github/workflows/scorecard.yml)). |
| `OSPS-BR-01.04` trusted collaborator input sanitised | Met | The dispatch inputs a script reads go through environment variables and are checked first (release.yml's tag against `^v[0-9A-Za-z._-]+$`, nightly-evidence.yml's numbers against `^[0-9]+$`); publish.yml's `ref` is only passed to `actions/checkout`. |
| `OSPS-BR-02.02` assets tied to the release identifier | Met | Every asset is named `x402-business-agents-<tag>.*`, and SHA256SUMS lists them. |
| `OSPS-BR-07.02` secrets policy | Met | [key-management.md](key-management.md): generation, storage, use, rotation, compromise, destruction. |
| `OSPS-DO-03.01` verifying release integrity and authenticity | Met | [README.md, Verify a release](README.md#verify-a-release), [release-verification.md](release-verification.md). |
| `OSPS-DO-03.02` verifying the release author's identity | Met | `gh attestation verify --signer-workflow .../release.yml` and `slsa-verifier --source-uri ... --source-tag` pin the identity that built it ([README.md](README.md#verify-a-release)). |
| `OSPS-DO-04.01` scope and duration of support | Met | [SECURITY.md](../../SECURITY.md#supported-versions): `main` and the latest release get security fixes. |
| `OSPS-DO-05.01` when releases stop getting security updates | Met | Same table: an older release gets none once a newer one exists ([docs/releasing.md](../releasing.md#supported-versions-and-upgrading)). |
| `OSPS-GV-04.01` collaborators reviewed before escalated permissions | Met | [GOVERNANCE.md](../../GOVERNANCE.md#how-a-second-maintainer-joins). |
| `OSPS-QA-02.02` SBOM with released assets | Met | `x402-business-agents-<tag>.sbom.cdx.json` (CycloneDX) on every release, attested. |
| `OSPS-QA-04.02` subprojects as strict as the primary | N/A | One repository. |
| `OSPS-QA-06.02` when and how tests run | Met | [CONTRIBUTING.md](../../CONTRIBUTING.md#tests-come-with-the-change), [ci.yml](../../.github/workflows/ci.yml), [nightly-evidence.yml](../../.github/workflows/nightly-evidence.yml). |
| `OSPS-QA-06.03` major changes add or update tests | Met | [CONTRIBUTING.md](../../CONTRIBUTING.md#tests-come-with-the-change). |
| `OSPS-QA-07.01` non-author human approval before merge | **Not met** | One maintainer; the ruleset requires 0 approvals. Owner action 2. |
| `OSPS-SA-03.02` threat model and attack surface analysis | Met | [docs/security.md](../security.md) (STRIDE per trust boundary), [docs/zero-trust.md](../zero-trust.md). |
| `OSPS-VM-04.02` VEX for vulnerabilities that do not affect the project | Met | [vex/purser.openvex.json](vex/purser.openvex.json). |
| `OSPS-VM-05.01` remediation threshold for SCA findings | Met | [docs/security/README.md](README.md#the-supply-chain-details): high and critical runtime advisories fail dependency review; any `npm audit` advisory fails CI unless `.audit-allow.json` accepts it (development tools only, with an expiry). |
| `OSPS-VM-05.02` SCA violations addressed before release | Met | A release is tagged from `main`, where `npm audit` (job `test`) must be green; release notes list every vulnerability fixed ([docs/releasing.md](../releasing.md#making-a-release)). |
| `OSPS-VM-05.03` changes checked against known-vulnerable and malicious dependencies, and blocked | **Not met** | `npm audit` blocks (required job `test`) and `Dependency review` is a required check (2 December 2026); no separate check for malicious packages. Owner action 3. |
| `OSPS-VM-06.01` remediation threshold for SAST findings | Met | Semgrep is blocking: any finding fails the required job `security` ([docs/security/README.md](README.md#the-supply-chain-details), "Static analysis"). |
| `OSPS-VM-06.02` changes checked against SAST policy, and blocked | Met | Semgrep in the required job `security`, with the project's own rules (`.semgrep/purser.yml`); CodeQL in code scanning. |
