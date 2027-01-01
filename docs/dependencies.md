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

## Every package, signed and accounted for (25 December, P17-003, X-591-016)

`npm run npm-trust` answers one question about all npm packages the products lock (the runner, the relay, the notary and
the browser extension; 601 on 25 December): is each one what npm published, by hands we know? It needs no network: it reads
[security/npm-registry.json](security/npm-registry.json), taken by `npm run npm-trust -- --update`.

| It refuses, whatever is written | It fails until a person says why it is right |
|---|---|
| A package nobody has looked up yet, so every version that changes, or one npm gives no day for | Published by someone who neither published nor could publish the version before |
| Another file than the registry's, or one from another place | The version before proved its build, this one does not |
| No signature by npm, or one that does not hold under npm's two keys, pinned in the code | Built in another repository than the package or the version before names |
| Build provenance that does not hold | Someone can publish it now who could not at the last look |
| | Published less than five days before it was looked up |
| | It runs a script when it is installed |

"The version before" is the one npm published just before it, and the one Purser locked before it: whoever takes a package
over can put out two versions in a row. The reasons are in [security/npm-registry-explained.json](security/npm-registry-explained.json), one for one version and
one change: 22 on 25 December, among them `pdfkit` and six packages under it. 273 of the 601 prove which repository and
workflow built them; the certificate must be Sigstore's, and the statement about exactly that file. Sigstore's
transparency log is not read here (`npm audit signatures` does that). npm's signatures are checked again at every run;
the publishers and the provenance are as whoever took the record found them, so a person reads its diff. Whoever raises
a package runs `--update` and commits the result, as with the SBOM; `test/npm-trust.test.ts` fails otherwise. Rules and
code: `src/advisories/npmTrust.ts`, `src/lib/npmProvenance.ts`.

## What is inside an update (1 January 2027)

Every pull request that changes an npm lockfile, Dependabot's included, gets one table of what is new inside the packages
it brings in: [`package-contents.yml`](../.github/workflows/package-contents.yml), in that run's summary. Code reads them
([`scripts/package-contents.ts`](../scripts/package-contents.ts)): it fetches the new version and the one before from npm,
holds each to the SHA-512 in the lockfile, unpacks it in memory with limits, and compares. Nothing in a package is run.

| Red: a person reads it before merging | In the table: it does this for the first time |
|---|---|
| A script that runs at install, a new one or another one | It talks to the network, or starts other programs |
| Another file than the lockfile names, another address, or the same version with other contents | It makes code while it runs |
| An archive with a link, a path out of its folder, a name twice, or more than the limits | It names keys, or reads every environment variable |
| Code made unreadable, or hidden code that is unpacked and run | It names the settings of an editor, an AI tool or a shell |
| Code that plants a hook for an editor or an AI tool | It holds a native program, or its first packed file |
| Code that looks for keys and talks to the network | It brings in another package |

It is not a required check: a red one asks for a person, and that person decides. It finds what it knows, so a quiet table
is not a promise; how much it finds, and how seldom it is wrong, is measured in
[security/sealed-reader.md](security/sealed-reader.md). The table stands in the run's summary and not in a comment,
because a comment needs a token that may write, and this job reads what strangers wrote. The check is the base commit's, so
a pull request cannot rewrite what reads it.

## No script runs at install

`.npmrc` turns install scripts off, and each `npm ci` in a workflow, a script or an image says so itself
(`test/npm-registry.test.ts`). Checked on 1 January 2027 with a fresh install without scripts:

| Package with an install script, or with native code | Without its script |
|---|---|
| `better-sqlite3` 13.2.0 | brings a ready program for each system in the package and has no install script; nothing is built |
| `esbuild` 0.28.2 | its script only replaces a small starter by the program itself; the starter finds the program, a little slower to begin |
| `workerd` (the relay's tools) | the same; the tests on local D1 pass |
| `fsevents` | for a Mac only, and it brings its program ready-made |

A package that ever does need its script gets a step of its own, by name, after the install: `npm rebuild <package>
--ignore-scripts=false`.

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
| `minimatch` | `11.0.25` | eslint's own range resolved to versions npm audit reports: GHSA-g3hv-75wg-m249 (31 October, [decisions.md](decisions.md), D13), GHSA-cf2h-pxjq-68xw (quadratic compile time for long wildcards, fixed in 11.0.8; 1 December) and GHSA-3924-r96c-gp9w (a proto key bypassing the shared matcher cache's weighting, 11.0.6 to 11.0.9, fixed in 11.0.10; 5 December). Lint tooling only. 30 December 2026: GHSA-p9q2-3w37-w9wr (some long patterns take very long to compile, fixed in 11.0.25). Only eslint uses it, on this repository's own patterns | 2027-03-01, or once eslint's own dependency is on a fixed version. |
| `ws` | `8.23.4` | GHSA-37g9-w4hg-h9qr (memory exhaustion through unbounded pong replies, 8.0.0 to 8.22.x) reaches a runtime dependency through `viem` (which asks for 8.21.0) and `isows`; 8.23.0 was patched for that (1 December). 30 December 2026: GHSA-rx28-c24h-x234 (a message sent in many small pieces keeps far more memory than it holds, 8.0.0 to 8.23.1, fixed in 8.23.2), so 8.23.4, of 18 December; in `worker/` it is only a development tool's | 2027-03-01, or once viem's own range is on a fixed version. |

A dependency CI's audit accepts without a fix is listed apart, in `.audit-allow.json`, with its own expiry
(`scripts/audit-check.ts`); none is today.

The Rust sub-projects (the MPC-TLS and zk prototypes, the Purser Key firmware and its probes) keep their own lockfiles.
OpenSSF Scorecard counts every advisory OSV-Scanner finds in any of them. Since 5 December, an advisory with no fixed
version that a parent accepts, and whose affected code does not run here, is ignored by an `osv-scanner.toml` beside
its lockfile, with a reason and the date to look again (2027-03-05). Each has an OpenVEX statement, and the ones still
open are listed there: [security/vex/README.md](security/vex/README.md).
