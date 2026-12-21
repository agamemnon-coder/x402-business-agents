<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Cyber Resilience Act readiness

**Which of Purser's downloads and devices are products with digital elements, whether the open-source exemption holds, and what Purser has for the CRA's vulnerability handling, its reporting duty since 11 September 2026 and its product rules from 11 December 2027.**

[![Reporting: since 11 Sep 2026](https://img.shields.io/badge/reporting-since_11_Sep_2026-f43f5e?style=flat-square&labelColor=1f2937)](#the-dates)&nbsp;[![Product rules: 11 Dec 2027](https://img.shields.io/badge/product_rules-11_Dec_2027-f59e0b?style=flat-square&labelColor=1f2937)](#the-dates)&nbsp;[![SBOM: 5 of 5 products](https://img.shields.io/badge/SBOM-5_of_5_products-0ea5e9?style=flat-square&labelColor=1f2937)](#the-products)&nbsp;[![Support period: not declared](https://img.shields.io/badge/support_period-not_declared-475569?style=flat-square&labelColor=1f2937)](#what-is-missing)&nbsp;[![Review by 2027-03-21](https://img.shields.io/badge/review_by-2027--03--21-f59e0b?style=flat-square&labelColor=1f2937)](#document-control)

[Dates](#the-dates) · [Products](#the-products) · [Commercial or not](#commercial-activity-and-the-open-source-question) · [Annex I Part II](#vulnerability-handling-annex-i-part-ii) · [Reporting](#reporting-article-14) · [Missing](#what-is-missing) · [Workflow change](#the-workflow-change-for-the-owner) · [Sources](#sources)

</div>

## Document control

| Owner | Version | Written | Review by | Sources |
|---|---|---|---|---|
| The maintainer (@agamemnon-coder) | 1.0 | 21 December 2026 | 21 March 2027, before the Purser Key is sold or Purser OS is offered for a fee, and by 11 June 2027 at the latest | Regulation (EU) 2024/2847 (the CRA); the Commission's CRA reporting page (updated 23 November 2026); [Sources](#sources) |

> [!IMPORTANT]
> **Test money / sandbox; not legal advice.** Purser's own reading of the CRA against its repository; no lawyer or
> notified body has reviewed it. Nothing here says a product meets the CRA's essential requirements: no conformity
> assessment has been made and nothing carries a CE marking. The reporting runbook is
> [cra-vulnerability-reporting.md](cra-vulnerability-reporting.md); the summary row is in
> [regulatory-perimeter.md](regulatory-perimeter.md).

## The dates

| Date | What applies | Source |
|---|---|---|
| 10 December 2024 | The CRA enters into force | Regulation (EU) 2024/2847, Art. 71(1) |
| 11 June 2026 | The rules on conformity assessment bodies (Chapter IV) | Art. 71(2) |
| **11 September 2026** | **Manufacturers report actively exploited vulnerabilities and severe incidents (Art. 14)** through ENISA's Single Reporting Platform, operational since that day; this applies to products already on the market too (Art. 69(3)) | Art. 71(2); [Commission, CRA reporting obligations](https://digital-strategy.ec.europa.eu/en/policies/cra-reporting) (updated 23 November 2026) |
| 11 December 2027 | Everything else: essential requirements, conformity assessment, CE marking, technical documentation; open-source stewards' reporting (Art. 24(3)) | Art. 71(2); same page |

Products placed on the market before 11 December 2027 come under the product rules only if they are substantially
modified after it (Art. 69(2)); the reporting duty does not wait for that.

## The products

A *product with digital elements* is software or hardware, with its remote data processing solutions, made available on
the EU market (Art. 3(1)). SaaS on its own is outside the CRA unless it is the remote data processing of such a product.

| Product | A product with digital elements? | SBOM today | Updates | Class (reading) |
|---|---|---|---|---|
| **Purser OS appliance** (mkosi image) | Yes: a downloadable operating system image | Per build, CycloneDX 1.6 from the image's own RPM database plus the source-built components ([appliance/scripts/sbom.sh](../../appliance/scripts/sbom.sh), [appliance/SUPPLY-CHAIN.md](../../appliance/SUPPLY-CHAIN.md#sbom)) | Signed `SHA256SUMS` (SLH-DSA), checked by `install.sh` and `purser-update` | Annex III class I lists operating systems. **Counsel: open** |
| **Purser OS Workstation** (bootc image on ghcr.io) | Yes | CycloneDX 1.6 from the built image's own `rpm -qa` (`scripts/sbom.ts`, `src/imageSbom.ts`; 21 Dec 2026), uploaded on every build and attested to the pushed digest by [.github/workflows/workstation-image.yml](../../.github/workflows/workstation-image.yml); first attested at the next publish | Signed with the owner's sigstore key, pulled by bootc | As the appliance |
| **Purser Key** firmware and device (in progress) | Yes, once offered: hardware with its firmware | [docs/security/sbom/rust-purser-key-firmware.cdx.json](../security/sbom/rust-purser-key-firmware.cdx.json) (the Cardputer prototype was removed from the repo, so it has none) | Not designed yet | An authenticator with a secure element may be Annex III (identity and access hardware) or Annex IV (secure elements, hardware devices with security boxes). Radio parts also bring the Radio Equipment Directive's cybersecurity act (Delegated Regulation (EU) 2022/30, since 1 August 2025). **Counsel: open** |
| **Packages** on npm and PyPI (`purser-client`, `n8n-nodes-purser`, `purser-pq-webauthn`, `purser-pq-scan`) and the MCP server entry | Yes: downloadable software | The runtime SBOM ([docs/security/sbom.cdx.json](../security/sbom.cdx.json), [sbom.spdx.json](../security/sbom.spdx.json), `npm run sbom`), each release's SBOM attested in [release.yml](../../.github/workflows/release.yml), the Python client's ([python-purser-client.cdx.json](../security/sbom/python-purser-client.cdx.json)) | npm provenance and PyPI trusted publishing ([publish.yml](../../.github/workflows/publish.yml)) | Default class (reading) |
| **Purser Cloud** (SaaS on Cloudflare Workers) | No, as a service; it would count as the remote data processing of the Purser Key or Purser OS if they cannot work without it. **Counsel: open** | The runtime SBOM above covers its code | Continuous deployment | — |

Four of the five rows have an SBOM in the repository or an SBOM step in their build (the appliance's is written per
build, not committed); the Workstation image has neither.

## Commercial activity and the open-source question

The CRA reaches a manufacturer that places a product on the market **in the course of a commercial activity**. Free
and open-source software that its manufacturer does not monetise is not placed on the market that way (Recitals 18 and
19). Purser's downloads are MIT-licensed and free today, but Purser is a commercial undertaking (an eenmanszaak) whose
Purser Cloud is meant to be sold, and the downloads serve that business.

- **The reading Purser works by:** treat Purser OS, the Purser Key and the packages as in scope from the first paid
  pilot, a paid support offer, or the first Purser Key sold, whichever comes first; and run the reporting runbook now,
  voluntarily (Art. 15 allows voluntary notifications), so the process exists before it is a duty.
- **Counsel: open:** whether the free downloads are already "monetised" because Purser Cloud is a paid service in the
  same business; whether Purser could ever be an open-source software steward (Art. 24) instead of a manufacturer.

## Vulnerability handling (Annex I Part II)

What a manufacturer must do for each product during its support period, against what the repository has. Status is
Purser's own reading.

| Annex I Part II | What Purser has | Status |
|---|---|---|
| (1) Identify and document vulnerabilities and components, including an SBOM in a common machine-readable format | CycloneDX and SPDX SBOMs above; the cryptography inventory ([docs/security/cbom.cdx.json](../security/cbom.cdx.json)) | Met in the repo: every product has an SBOM; the Workstation's is attested at the next publish |
| (2) Address and remediate vulnerabilities without delay, including by security updates | OSV-Scanner on every change ([osv-scanner.yml](../../.github/workflows/osv-scanner.yml)), Dependabot, dependency review; exploitability statements in OpenVEX ([docs/security/vex/purser.openvex.json](../security/vex/purser.openvex.json), `test/vex-document.test.ts`) | In place for the npm and Rust code; the OS images' vulnerability report is a separate online step ([SUPPLY-CHAIN.md](../../appliance/SUPPLY-CHAIN.md#sbom)) |
| (3) Regular tests and reviews of security | CI, CodeQL, fuzzing, DAST, the weekly AI security audit, the red-team suites | In place (self-run; no independent penetration test) |
| (4) Publicly disclose fixed vulnerabilities, with a description, severity and remedy | GitHub security advisories, disclosure within 90 days ([SECURITY.md](../../SECURITY.md#reporting-a-vulnerability)) | In place as a policy; no advisory published yet |
| (5) A coordinated vulnerability disclosure policy | [docs/security/disclosure-policy.md](../security/disclosure-policy.md) | In place |
| (6) A contact address for reporting vulnerabilities | GitHub private vulnerability reporting; `/.well-known/security.txt` (`test/security-txt.test.ts`) | In place |
| (7) Secure distribution of updates | Signed appliance releases, sigstore-signed Workstation image, SLSA provenance and SBOM attestations on releases ([docs/security/release-verification.md](../security/release-verification.md)) | In place |
| (8) Security updates without delay and free of charge, with an advisory | Fixes ship on `main` and in a PATCH release, at no charge | Policy in [SECURITY.md](../../SECURITY.md#supported-versions); no statement that they stay free for the support period |

## Reporting (Article 14)

The steps, the clocks and the content of each report are in the runbook,
[cra-vulnerability-reporting.md](cra-vulnerability-reporting.md): an early warning within **24 hours** of becoming aware,
a notification within **72 hours**, and a final report within **14 days** after a fix is available (actively exploited
vulnerability) or within **one month** of the notification (severe incident), through ENISA's Single Reporting
Platform to the CSIRT designated as coordinator where Purser has its main establishment (the Netherlands).

## What is missing

| Gap | Owner action | By |
|---|---|---|
| **No support period** declared per product. The CRA asks for one that reflects the expected use, at least five years unless the product is expected to be used for less (Art. 13(8)); SECURITY.md supports only `main` and the latest release | Decide and publish a support period and its end date for Purser OS, the Purser Key and each package (SECURITY.md, the release notes) | Before the first paid offer; 11 December 2027 at the latest |
| **Workstation SBOM attested** (built 21 Dec 2026) | Check the attestation on ghcr.io after the next publish | Next Workstation publish |
| **No account on ENISA's Single Reporting Platform** | Register Purser as a manufacturer on the platform and note the coordinating CSIRT for the Netherlands it shows | 31 January 2027 |
| **No conformity assessment, technical documentation or EU declaration of conformity** | Choose the route per product class once counsel has classified the Purser Key and Purser OS; for a class I product, harmonised standards or a third party; for class II or Annex IV, a notified body or the scheme the Commission names | Go or no-go on selling the Purser Key by 30 June 2027, to leave time before 11 December 2027 |
| **Information to users** (Annex II): manufacturer's name and address, the point of contact, the support period's end, how to install updates | Add a CRA information page to each product's README once the support periods are decided | With the support periods |

## The workflow change for the owner

`.github/workflows/` is not edited from this branch (CLAUDE.md). To give the Workstation image an SBOM, add after the
push step in the publish job of `workstation-image.yml`, pinning each tool by version and checksum as the other steps
do:

```yaml
      - name: SBOM of the pushed image (CycloneDX, listing only)
        run: |
          # Trivy pinned by version and SHA-256, as appliance/scripts/sbom.sh uses it; offline listing, no vulnerability DB.
          trivy image --offline-scan --skip-db-update --skip-java-db-update --format cyclonedx \
            --output "purser-os-workstation-$TAG.cdx.json" "ghcr.io/agamemnon-coder/purser-os-workstation:$TAG"
      - name: Attest the SBOM to the image (sigstore)
        uses: actions/attest-sbom@<full commit SHA>   # or cosign attest --type cyclonedx with the owner's key
        with:
          subject-name: ghcr.io/agamemnon-coder/purser-os-workstation
          subject-digest: ${{ steps.push.outputs.digest }}
          sbom-path: purser-os-workstation-${{ env.TAG }}.cdx.json
```

The job then needs `id-token: write` and `attestations: write`, and Harden-Runner's egress list needs the host the
Trivy binary is fetched from. Name the step's outputs as the push step names them; `steps.push.outputs.digest` is a
placeholder.

## Sources

Read on 21 December 2026 unless another date is given.

- Cyber Resilience Act, Regulation (EU) 2024/2847, Arts. 3, 13, 14, 15, 24, 69, 71, Annexes I to IV: https://eur-lex.europa.eu/eli/reg/2024/2847/oj/eng
- European Commission, Cyber Resilience Act: reporting obligations (last update 23 November 2026): https://digital-strategy.ec.europa.eu/en/policies/cra-reporting
- ENISA, Single Reporting Platform: https://www.enisa.europa.eu/topics/product-security/single-reporting-platform-srp
- Commission Delegated Regulation on CSIRTs delaying dissemination (adopted 11 December 2025): https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32026R0881
- Radio Equipment Directive, Commission Delegated Regulation (EU) 2022/30 (applies from 1 August 2025): https://eur-lex.europa.eu/eli/reg_del/2022/30/oj/eng
