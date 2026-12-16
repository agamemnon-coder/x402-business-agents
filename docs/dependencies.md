# Dependencies: the overrides, and why

`package.json` pins every dependency to an exact version, and `package-lock.json` holds them with their integrity
hashes (`npm ci` everywhere, [security/README.md](security/README.md)). Its `overrides` force a version onto a package
that another package asks for in another range. Each one is listed here with its reason and the date to look at it
again; `test/dependency-overrides.test.ts` fails when an override has no row, or a row has no override. Updates
otherwise come from Dependabot (`.github/dependabot.yml`; `solc` is left out there on purpose, see
`src/lib/solc.ts`).

## Who publishes them (12 December, P17-003)

`npm run dependency-provenance` reads the npm registry's public metadata for every direct dependency and writes
[evidence/dependency-provenance.json](evidence/dependency-provenance.json): the installed version, who published it,
how many maintainers there are, whether it carries a provenance attestation, its repository, and the signals for a
person's look: a publisher or maintainer who did not publish or maintain the version before (a hand-over, or a taken
account; a move to trusted publishing with an attestation is not one), an attestation dropped since the version
before, a version younger than Dependabot's five-day cooldown, a single maintainer. On 12 December: 48 direct
dependencies, 25 with provenance, one to look at: `pdfkit@0.21.0`, published by a new account (`blikblum-dev`) that
replaced the maintainer who published 0.17 to 0.20 (`blikblum`). `test/dependency-provenance.test.ts` holds the signals
and that every direct dependency is in the record. No scheduled job refreshes it yet.

## Overrides

| Package | Version | Why | Look again |
|---|---|---|---|
| `@x402/core` | `2.32.0` | One x402 version for the whole tree: `@metalntwx/metal-agent` 0.3.3 pins `@x402/core` 2.28.0 exactly, while Purser and `@metalntwx/metal-pay` run 2.32.0; two copies would mean two protocol versions in one process ([metal-qa-2026-11-01-week.md](metal-qa-2026-11-01-week.md)). | 2027-03-01, or when a metal-agent release accepts 2.32. |
| `@x402/evm` | `2.32.0` | The same version as `@x402/core` for `@metalntwx/metal-pay`, which needs it as a peer (`>=2.28.0 <3`). Since 2 December it is no direct dependency: Purser's own code never imports it; npm installs it as metal-pay's peer, at this version. | 2027-03-01, with `@x402/core`. |
| `@x402/fetch` | `2.32.0` | The same version as `@x402/core` for metal-pay's peer (`>=2.28.0 <3`) and Purser's own direct dependency. | 2027-03-01, with `@x402/core`. |
| `@x402/express` | `2.32.0` | The same version as `@x402/core` (Purser's direct dependency, the paywall middleware). Its own `@x402/extensions` follows it: the override that held that at 2.30.0 (from when the family was at 2.30.0) was removed on 2 December, so `@x402/express` 2.32.0 gets the `@x402/extensions` its range asks for. | 2027-03-01, with `@x402/core`. |
| `@metalntwx/metal-agent > zod` | `4.6.7` | metal-agent 0.3.3 declares `zod` `^3.25.76`; Purser runs it on zod 4, the version the rest of the code uses, and its tests pass that way ([metal-qa-2026-11-01-week.md](metal-qa-2026-11-01-week.md)). | 2027-03-01, or when a metal-agent release supports zod 4. |
| `tmp` | `0.2.7` | `solc` 0.8.36 asks for `tmp` 0.0.33, which npm audit reports as vulnerable (a development tool's dependency: it compiles the contracts); 0.2.7 is patched (30 October; npm audit: 0 that day). | 2027-03-01, or when `solc` is raised (a deliberate change, `src/lib/solc.ts`). |
| `solc > semver` | `5.7.3` | `solc` 0.8.36 asks for `semver` 5.x and resolved 5.7.2, which npm audit reports as moderate (ReDoS in range parsing; a development tool's dependency: it compiles the contracts); 5.7.3 is the patched 5.x (16 December; npm audit: 0 that day). | 2027-03-01, or when `solc` is raised (a deliberate change, `src/lib/solc.ts`). |
| `minimatch` | `11.0.10` | eslint's own range resolved to versions npm audit reports: GHSA-g3hv-75wg-m249 (31 October, [decisions.md](decisions.md), D13), GHSA-cf2h-pxjq-68xw (quadratic compile time for long wildcards, fixed in 11.0.8; 1 December) and GHSA-3924-r96c-gp9w (a proto key bypassing the shared matcher cache's weighting, 11.0.6 to 11.0.9, fixed in 11.0.10; 5 December). Lint tooling only. | 2027-03-01, or once eslint's own dependency is on a fixed version. |
| `ws` | `8.23.0` | GHSA-37g9-w4hg-h9qr (memory exhaustion through unbounded pong replies, 8.0.0 to 8.22.x) reaches a runtime dependency through `viem` (which asks for 8.21.0) and `isows`; 8.23.0 is patched (1 December). | 2027-03-01, or once viem's own range is on a fixed version. |

A dependency CI's audit accepts without a fix is listed apart, in `.audit-allow.json`, with its own expiry
(`scripts/audit-check.ts`); none is today.

The Rust sub-projects (the MPC-TLS and zk prototypes, the Purser Key firmware and its probes) keep their own lockfiles.
OpenSSF Scorecard counts every advisory OSV-Scanner finds in any of them. Since 5 December, an advisory with no fixed
version that a parent accepts, and whose affected code does not run here, is ignored by an `osv-scanner.toml` beside
its lockfile, with a reason and the date to look again (2027-03-05). Each has an OpenVEX statement, and the ones still
open are listed there: [security/vex/README.md](security/vex/README.md).
