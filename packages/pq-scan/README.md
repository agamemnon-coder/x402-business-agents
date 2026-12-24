# purser-pq-scan

**Find the cryptography in a repository and how ready it is for quantum computers.** `purser-pq-scan` reads your
source and writes a CycloneDX 1.6 CBOM (cryptographic bill of materials), a post-quantum readiness report with NIST
IR 8547 deadlines and a score, and SARIF for GitHub code scanning.

> **Status: experimental, version 0.1.0.** It reads source text with patterns: it finds the cryptography a repository
> calls by name, not what a library does underneath, and it cannot see keys, certificates, the TLS of the hosts you
> talk to or advisories. JavaScript/TypeScript is supported; **Python, Go and Java/Kotlin are partial** (common
> standard-library and well-known library calls only), and the report says so.

## Why

- **Harvest now, decrypt later.** Traffic protected by RSA, ECDH or X25519 key exchange today can be recorded and
  decrypted once a large enough quantum computer exists; signatures (RSA, ECDSA, Ed25519, ES256 passkeys) can be
  forged from then on. The replacements are standardised: ML-KEM (FIPS 203), ML-DSA (FIPS 204), SLH-DSA (FIPS 205).
- **Deadlines.** NIST IR 8547 (final, 27 Oct 2026) deprecates every quantum-vulnerable algorithm from 2031 and
  disallows all of them from 2036. A migration starts with an inventory.
- **Hybrid is a state worth seeing.** Many teams move through hybrids first (X25519MLKEM768 for TLS, ES256 beside an
  ML-DSA passkey as RFC 9964 COSE AKP keys make possible, Ed25519 beside ML-DSA). The scanner reports a classical
  algorithm the repository declares paired with a post-quantum one as `hybrid`, and says when a post-quantum algorithm
  merely sits beside a classical one (`pqAlongside`) rather than guessing which it is.
- **One file auditors and tools read.** CycloneDX's CBOM is the standard format for a cryptographic inventory; SARIF
  puts each finding on its line in GitHub code scanning.

## Install

**Not on npm yet.** Until it is, install it only from a clone of this repository: a package that answers to this name on
npm before we say so here is not ours.

```sh
(cd packages/pq-scan && npm install && npm pack)                                  # in the clone: writes the tarball
npm install --save-dev /path/to/clone/packages/pq-scan/purser-pq-scan-0.1.0.tgz   # in your project
```

Node.js `^22.20.0 || >=24.5.0`; ESM with TypeScript declarations; **no runtime dependencies**. Offline: it reads files
and writes its three outputs, nothing else.

## Use it

```sh
npx --no purser-pq-scan . --out pq-scan-out       # writes cbom.cdx.json, pq-readiness.json, pq-scan.sarif
npx --no purser-pq-scan . --fail-under 50         # exit 1 under a score of 50, for CI
```

`--no` makes npx run the copy you installed and never download one.

From code (runs as is: save it as `example.mjs` and run `node example.mjs`):

<!-- example: run by check-pack -->
```js
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyse, formatReport } from "purser-pq-scan";

// A two-file repository: ECDSA P-256 through WebCrypto, and ML-DSA-65 from @noble/post-quantum.
const repo = mkdtempSync(join(tmpdir(), "pq-scan-demo-"));
mkdirSync(join(repo, "src"));
writeFileSync(join(repo, "src/sign.js"), `export const key = () => crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);\n`);
writeFileSync(join(repo, "src/pq.js"), `import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";\nexport const pq = () => ml_dsa65.keygen();\n`);

const { report, cbom, sarif } = analyse(repo, { asOf: new Date() });
console.log(formatReport(report)); // Score 50/100 (grade C); 2 asset(s): 1 post-quantum, 0 hybrid, 1 classical, ...
console.log(cbom.components.length, "CBOM components,", sarif.runs[0].results.length, "SARIF result(s)");
```

This exact block is run from the packed tarball, outside the repository, before every publish
(`npm run check-pack`).

### Command line

`purser-pq-scan [path] [--out <dir>] [--roots a,b] [--as-of YYYY-MM-DD] [--fail-under <0-100>] [--json]`

`path` defaults to `.` and `--out` to `pq-scan-out`. `--roots` lists the directories to scan (instead of
`.pq-scan.json`'s), `--as-of` the day the deadlines are measured on (default today), `--fail-under` exits 1 under
that score, `--json` prints the report as JSON. It writes:

| File | What |
|---|---|
| `cbom.cdx.json` | CycloneDX 1.6: one `cryptographic-asset` per algorithm or protocol found, its properties and OID, every file and line that uses it, and its status. Deterministic: the same tree gives the same bytes. |
| `pq-readiness.json` | Each asset's status (below), its NIST IR 8547 dates, the findings with evidence and a proposed action, and the score. |
| `pq-scan.sarif` | SARIF 2.1.0: one result per file that uses a finding's asset, at the line of its first use. |

Exit codes: 0; 1 under `--fail-under`; 2 for a usage or configuration error.

### In GitHub Actions

```yaml
permissions:
  contents: read
  security-events: write          # for the SARIF upload (upload-sarif: "false" needs none)
steps:
  - uses: actions/checkout@<sha>
  - uses: agamemnon-coder/x402-business-agents/packages/pq-scan@<sha>
    with:
      fail-under: "50"            # optional
```

The composite action ([`action.yml`](https://github.com/agamemnon-coder/x402-business-agents/blob/main/packages/pq-scan/action.yml))
sets up Node with `actions/setup-node` pinned by SHA, installs its only build tool (TypeScript) with `npm ci` from its
own lockfile, scans, uploads the SARIF with `github/codeql-action/upload-sarif` pinned by SHA, then holds the score.
No secret is needed. Inputs: `path`, `roots`, `out`, `fail-under`, `upload-sarif`, `category`; outputs: `score`,
`grade`, `cbom`, `sarif`. The SARIF's paths are relative to `path`: leave it at the repository root (the default;
narrow the scan with `roots`) so code scanning places each result on its file.

## API

| Export | What it does |
|---|---|
| `analyse(repo, { asOf, config?, roots?, component? })` | The whole run: reads `.pq-scan.json` (unless `config` is given), scans, and returns `{ scan, report, cbom, sarif }`. `component` names the scanned component in the CBOM. |
| `formatReport(report)` | The report as plain text, as the command prints it. |
| `loadConfig(repo)`, `parseConfig(json)`, `EMPTY_CONFIG`, `ConfigError` | `.pq-scan.json`, read and validated strictly; the defaults; what an invalid one throws. |
| `scanRepository(repo, config?, catalogue?)` | The walk alone: every catalogue asset found, with its files and lines. Skips dependencies, builds, generated files, symbolic links and files over `MAX_FILE_BYTES` (1 MB). |
| `readiness(scan, asOf)`, `findings(assets, scan)`, `score(assets, findings)` | Each asset's status and dates; the findings by severity; the score and grade. |
| `buildCbom(scan, assets, options?)`, `toSarif(scan, findings, informationUri?)` | The CycloneDX 1.6 CBOM and the SARIF 2.1.0 log as plain objects. |
| `CATALOGUE`, `LANGUAGE_SUPPORT`, `languageOf(path)` | The algorithms and protocols it knows, with their patterns per language, and which languages are supported or partial. |
| `NIST_IR_8547`, `MINIMUMS`, `PQ_TARGETS`, `POLICY_VERSION`, `SCORE_RULE`, `SEVERITIES`, `transitionStage`, `TOOL`, `CONFIG_FILE` | The policy's facts and version strings. |

## Status, deadlines, findings

Each asset found is one of:

| Status | Means |
|---|---|
| `post-quantum` | ML-DSA, SLH-DSA, ML-KEM: NIST category 1 or more |
| `hybrid` | a quantum-vulnerable public-key algorithm the repository pairs with a post-quantum one of its family, declared in `.pq-scan.json` `hybridWith`; TLS whose configured groups include X25519MLKEM768 |
| `classical` | quantum-vulnerable (RSA, ECDSA, Ed25519, ECDH, X25519, secp256k1) with no declared pairing. `pqAlongside` says when a post-quantum algorithm of its family is in the same file: hybrid or algorithm-agile, which a pattern cannot tell apart, so it is reported, not assumed |
| `not-affected` | hashes, MACs, KDFs, symmetric ciphers, randomness: Grover's search at most halves their strength |

NIST IR 8547 (final, 27 Oct 2026; policy v2): every quantum-vulnerable algorithm, whatever its classical strength, is
deprecated from 2031-01-01 and disallowed from 2036-01-01 (the initial public draft of 12 Nov 2024 deprecated only those
under 128 bits). Findings follow Purser's Crypto
Steward rule for rule: a classical asset is medium (low when an outside party owns it or it is hybrid; harvest-now-
decrypt-later key exchange stays medium), high once deprecated, critical once disallowed; an algorithm below the
minimum sizes (hash 256, symmetric 128, public key 112 bits) is high, or low where `.pq-scan.json` says an outside
format fixes it.

### The score

One rule, `purser-pq-scan.score/v1`:

1. Each public-key asset in use earns post-quantum 1, hybrid 1, classical with post-quantum alongside 0.5, classical
   0. Key agreement, key transport and KEMs (harvest now, decrypt later) weigh 2; signatures weigh 1.
   base = 100 x earned / possible (100 when no public-key cryptography is found).
2. Minus 10 per asset below the minimum sizes (2 if legacy-allowed), 15 per asset NIST IR 8547 deprecates on the
   report's date, 30 per asset it disallows.
3. score = max(0, round(base - penalties)); grade A 90+, B 75+, C 50+, D 25+, F below.

It measures what the code shows. A high score is not an audit.

## `.pq-scan.json`

Optional, at the scanned repository's root; validated strictly (an unknown key, an unknown asset or a pattern that
does not compile is refused):

```json
{
  "roots": ["src"],
  "exclude": ["^src/legacy/"],
  "patterns": { "crypto/algorithm/csprng": ["\\bsecureRandomBytes\\("] },
  "legacyAllowed": { "crypto/algorithm/sha-1": "a partner's file format fixes it" },
  "owners": { "crypto/algorithm/ecdsa-p256": "platform" },
  "targets": { "crypto/algorithm/ecdsa-p256": "ML-DSA-65 passkeys when platforms ship them" },
  "hybridWith": { "crypto/algorithm/ed25519": "crypto/algorithm/ml-dsa-65" },
  "composites": { "crypto/algorithm/x-wing": { "files": ["^src/crypto/xwing\\.ts$"], "parts": ["crypto/algorithm/x25519", "crypto/algorithm/ml-kem-768"] } }
}
```

`patterns` teaches the scanner the repository's own wrappers. `composites` names the files that build a hybrid from
its parts (an X-Wing written from ML-KEM-768 and X25519): there, a use of a part is the hybrid's, not a classical use
of its own; the same part anywhere else is reported as itself. A worked example: [Purser's own file](https://github.com/agamemnon-coder/x402-business-agents/blob/main/.pq-scan.json).

## Security model and limits

- **It reads, it does not run.** The scanner reads text files under the roots and writes three files; it executes
  nothing from the scanned repository, follows no symbolic links, never leaves the repository (a root such as `../..`
  is refused) and makes no network call. `.pq-scan.json` is data, validated strictly.
- **Patterns, not proofs.** It finds the cryptography the code names. It misses cryptography reached through
  indirection it has not been taught (teach it with `patterns`), inside dependencies, in binaries, or chosen at run
  time, and a pattern can match code that never runs. A clean report is not evidence that no vulnerable cryptography
  is in use.
- **Not covered:** keys, certificates and their sizes in files or stores, the TLS configuration of hosts you talk to,
  vulnerability advisories, and languages beyond the partial Python, Go and Java/Kotlin stubs.
- **The score measures what the code shows.** A high score is not an audit.

Report a vulnerability privately: [SECURITY.md](https://github.com/agamemnon-coder/x402-business-agents/blob/main/SECURITY.md).

## Test vectors and tests

There are no standard test vectors for a scanner (ACVP and Wycheproof test cryptographic implementations, and this
package implements none). Its tests, run from the repository root with `npx vitest run packages/pq-scan` (no network):

- A classical-only toy repository and a hybrid one: files, lines, statuses, deadlines, findings, score, CBOM, SARIF.
- The partial Python, Go and Java stubs, weak algorithms, the dates in 2031 and 2036, the walk's limits
  (dependencies, builds, generated files, symbolic links, large files), configuration refusals and the command's exit
  codes.
- The Purser repository itself: the scan agrees with Purser's committed CBOM (`docs/security/cbom.cdx.json`, every
  asset and file it lists, and nothing more) and with its Crypto Steward's findings, today, in 2031 and 2036.
- The GitHub Action's pins.
- The packed tarball: only `dist/`, README, CHANGELOG, LICENSE and package.json; the bin runs under plain `node`, and
  the example above runs from the tarball outside the repository (`npm run check-pack`).

## Provenance

Published from GitHub Actions ([publish.yml](https://github.com/agamemnon-coder/x402-business-agents/blob/main/.github/workflows/publish.yml))
with npm **trusted publishing** (OpenID Connect, no npm token stored anywhere) and **npm provenance**: each version
after the first carries a Sigstore-signed statement of the repository, commit and workflow run that built it. Check
it on the package's npm page, or with `npm audit signatures` in a project that installs it. The first version, 0.1.0,
is published by hand by the maintainer (npm only lets a trusted publisher be added to a package that exists), so it has
no provenance statement.

Source: [packages/pq-scan](https://github.com/agamemnon-coder/x402-business-agents/tree/main/packages/pq-scan) in the
Purser repository, generalised from Purser's own CBOM generator and its Crypto Steward's deterministic policy.
Changes: [CHANGELOG.md](CHANGELOG.md).

## Licence

MIT. Copyright 2026 Max Geurtsen.
