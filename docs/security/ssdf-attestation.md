# NIST SP 800-218 SSDF: self-attestation (P24-006)

Purser's answer to the CISA Secure Software Development Attestation Form's four practice groups, each with where it is
shown. Mapping by task: [SECURITY-MAPPING.md](SECURITY-MAPPING.md). Self-attested by the maintainer; not third-party
assessed. SSDF 1.2 (draft) is tracked: when final, the mapping is re-run against it.

| Form section | SSDF | How Purser meets it | Evidence |
|---|---|---|---|
| 1. Secure build environments | PO.5, PS.1 | Builds on GitHub-hosted runners, pinned actions by SHA, harden-runner, least-privilege tokens; reproducible double build before deploy | `.github/workflows/`, `scripts/deploy.ts` |
| 2. Trusted source code supply chains | PS.3, PW.4 | Lockfiles, pinned registry, dependency cooldown, OSV/VEX, malicious-code scan baseline | [package-threats](policies/package-threats.md), `docs/security/vex/`, `docs/security/code-scan.json` |
| 3. Provenance | PS.3 | SBOM and CBOM per release, signed commits, build attestations | `docs/security/cbom.cdx.json`, releases |
| 4. Vulnerability management | RV.1–RV.3 | Scanners block merges by severity; deadlines per severity; private reporting | [code-scanning](policies/code-scanning.md), [vulnerability-management](policies/vulnerability-management.md), `SECURITY.md` |

Known gaps (named, not hidden): no third-party assessment; code-transparency signing staged until its key is made.
