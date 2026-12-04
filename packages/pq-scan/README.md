# @purser/pq-scan

**Scan a repository's cryptography: a CycloneDX CBOM, a post-quantum readiness report with NIST IR 8547 deadlines and
a score, and SARIF for GitHub code scanning.** Part of [Purser Security](../../docs/security/products.md)'s open tools,
generalised from Purser's own CBOM generator (`scripts/cbom.ts`) and its Crypto Steward's deterministic policy
(`src/crypto/steward/policy.ts`, `findings.ts`).

> **Status: experimental.** Version 0.1.0, not published to npm yet. It reads source text with patterns: it finds the
> cryptography a repository calls by name, not what a library does underneath, and it cannot see keys, certificates,
> the TLS of the hosts you talk to or advisories. JavaScript/TypeScript is supported; **Python, Go and Java/Kotlin are
> partial regex stubs** (common standard-library and well-known library calls only), and the report says so.

## Use it

```sh
npx tsx packages/pq-scan/src/cli.ts path/to/repo --out pq-scan-out        # from this repository, no build
# or, built:  cd packages/pq-scan && npm run build && node dist/cli.js path/to/repo
```

Options: `--roots src,lib` (directories to scan), `--as-of YYYY-MM-DD` (the day the deadlines are measured on;
default today), `--fail-under <0-100>` (exit 1 under that score), `--json` (print the report as JSON). It writes:

| File | What |
|---|---|
| `cbom.cdx.json` | CycloneDX 1.6: one `cryptographic-asset` per algorithm or protocol found, its properties and OID, every file and line that uses it, and its status. Deterministic: the same tree gives the same bytes. |
| `pq-readiness.json` | Each asset's status (below), its NIST IR 8547 dates, the findings with evidence and a proposed action, and the score. |
| `pq-scan.sarif` | SARIF 2.1.0: one result per file that uses a finding's asset, at the line of its first use. |

Exit codes: 0; 1 under `--fail-under`; 2 for a usage or configuration error. It reads files and writes those three;
nothing else, and no network.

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

The composite action ([`action.yml`](action.yml)) sets up Node with `actions/setup-node` pinned by SHA, installs its
only build tool (TypeScript) with `npm ci` from its own lockfile, scans, uploads the SARIF with
`github/codeql-action/upload-sarif` pinned by SHA, then holds the score. No secret is needed. Inputs: `path`,
`roots`, `out`, `fail-under`, `upload-sarif`, `category`; outputs: `score`, `grade`, `cbom`, `sarif`. The SARIF's
paths are relative to `path`: leave it at the repository root (the default; narrow the scan with `roots`) so code
scanning places each result on its file.

## Status, deadlines, findings

Each asset found is one of:

| Status | Means |
|---|---|
| `post-quantum` | ML-DSA, SLH-DSA, ML-KEM: NIST category 1 or more |
| `hybrid` | a quantum-vulnerable public-key algorithm the repository pairs with a post-quantum one of its family, declared in `.pq-scan.json` `hybridWith`; TLS whose configured groups include X25519MLKEM768 |
| `classical` | quantum-vulnerable (RSA, ECDSA, Ed25519, ECDH, X25519, secp256k1) with no declared pairing. `pqAlongside` says when a post-quantum algorithm of its family is in the same file: hybrid or algorithm-agile, which a pattern cannot tell apart, so it is reported, not assumed |
| `not-affected` | hashes, MACs, KDFs, symmetric ciphers, randomness: Grover's search at most halves their strength |

NIST IR 8547 (initial public draft, 12 Nov 2024): quantum-vulnerable algorithms under 128 bits of classical strength
(RSA-2048) are deprecated from 2031-01-01, and all are disallowed from 2036-01-01. Findings follow Purser's Crypto
Steward rule for rule: a classical asset is medium (low when an outside party owns it or it is hybrid; harvest-now-
decrypt-later key exchange stays medium), high once deprecated, critical once disallowed; an algorithm below the
minimum sizes (hash 256, symmetric 128, public key 112 bits) is high, or low where `.pq-scan.json` says an outside
format fixes it. `test/purser.test.ts` holds the findings on Purser to the steward's own, today, in 2031 and 2036.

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
  "hybridWith": { "crypto/algorithm/ed25519": "crypto/algorithm/ml-dsa-65" }
}
```

`patterns` teaches the scanner the repository's own wrappers. Purser's own file is [`/.pq-scan.json`](../../.pq-scan.json).

## Tests

`packages/pq-scan/test/` (from the repository root: `npx vitest run packages/pq-scan`; no network): a classical-only
toy repository and a hybrid one (files, lines, statuses, deadlines, findings, score, CBOM, SARIF), the partial
Python/Go/Java stubs, weak algorithms, 2031 and 2036, the walk's limits (dependencies, builds, generated files,
symbolic links, large files), configuration refusals, the command's exit codes, the packed bin under plain `node`,
the action's pins, and Purser itself: the scan agrees with `docs/security/cbom.cdx.json` (every asset and file it
lists, and nothing more: the single-quoted `SHA-256` calls in browser scripts it found first are in the CBOM since
4 December 2026) and with
the Crypto Steward's findings.

## Licence

MIT. Copyright 2026 Max Geurtsen.
