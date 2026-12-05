# VEX: which known vulnerabilities affect Purser

[purser.openvex.json](purser.openvex.json) is an [OpenVEX](https://github.com/openvex/spec) 0.2.0 document. It says, for each known
vulnerability OSV-Scanner reports in this repository, whether it affects Purser and why.

## The scan of 19 November 2026

OSV-Scanner 2.7.1 (release binary, SHA-256 checked against the release's `osv-scanner_SHA256SUMS`), `scan source`, on every lockfile in the repository:

| Lockfile | What it is | Packages | Known vulnerabilities |
|---|---|---|---|
| `package-lock.json` | the product | 434 | **0** |
| `worker/package-lock.json` | the relay Worker | 92 | **0** |
| `.semgrep/requirements.txt` | Semgrep, CI job `security` only | 66 | 0 since 19 Nov (`mcp` and `opentelemetry-api` raised past Semgrep's own pins with `.semgrep/overrides.txt`) |
| `test/interop/tap-ref-cdn-proxy.package-lock.json` | a third-party reference proxy, CI job `tap-interop` only | 115 | 34 (`axios` 1.12.2, which the proxy pins exactly, and the dev-only `minimatch`; `body-parser` and `follow-redirects` fixed on 19 Nov, `http-proxy-middleware` on 2 Dec) |
| `test/interop/tap-ref-requirements.txt` | a third-party reference registry, CI job `tap-interop` only | 24 | 0 since the evening of 19 Nov (`fastapi`, `starlette`, `anyio` and `pydantic` raised; all 22 interop cases still hold). The first raise that day left `starlette` 0.50.0 with 5 advisories while this row already said 0; corrected the same evening. |

The 34 open findings are all in CI tooling and test fixtures. None is in the product's lockfiles, so none is present in
Purser or reachable in the payment path. Each has a `not_affected` / `component_not_present` statement.

They are still real vulnerabilities in what CI runs. The interop job runs the reference proxy and registry on the
runner's loopback, with a test key made per run. They are reported here, not hidden:

- Semgrep's `mcp` and `opentelemetry-api`: closed on 19 Nov. Semgrep pins them exactly, so `.semgrep/overrides.txt` raises them (`mcp` 1.30.0, the OpenTelemetry packages 1.45.2) and CI installs the hashed file with `--no-deps`; the scan still runs with 143 rules.
- The TAP reference's Python packages (`starlette`, `anyio`, `fastapi`, `pydantic`): closed on 19 Nov, raised in `test/interop/tap-ref-requirements.in` (starlette 1.10.0 needs pydantic 2.9 or later, so the reference's pin of pydantic 2.5.0 is raised too).
- The proxy's `body-parser` and `follow-redirects`: fixed on 19 Nov inside the proxy's own ranges; their statements say `fixed`.
- The proxy's `http-proxy-middleware`: 2.0.10 to 2.0.12 on 2 Dec, inside the proxy's own range; its two statements say `fixed`.
- The TAP reference's proxy packages (`axios` and the rest): our lockfiles reproduce the reference's own ranges as of 19 October, on purpose (the interop test runs it unchanged). Open: move to a newer reference commit, or patch the copies.

## The scan of 5 December 2026

OpenSSF Scorecard's Vulnerabilities check (main at 8a806624) counted 33 known vulnerabilities: it runs OSV-Scanner over
every lockfile in the repository, the Rust research builds included, and every finding counts against the score, report
only or not. OSV-Scanner 2.7.1 (`scan source -r`, release binary checked against its SHA-256) found 35 that day, all in
Rust lockfiles off the payment path (none in the product's lockfiles). What changed:

- **Fixed** in `mpctls/Cargo.lock` by semver-compatible updates (17 `fixed` statements: 13 RustSec ids and 4 GitHub
  aliases): `anyhow`, `crossbeam-epoch`, `ctutils`, `curve25519-dalek`, `h2`, `rustls` (four advisories),
  `rustls-webpki`, `tokio`, `webpki-roots` and `webpki-root-certs`; and `crypto-bigint` 0.7.5 to 0.7.11, whose advisory
  stays open for two older copies (below). The verifier's WebAssembly was rebuilt from the new lockfile
  (the old lockfile rebuilds the old file byte for byte on the same machine) and its SHA-256 pinned again in
  `src/proof/mpcTls.ts`.
- **Ignored with a reason and an end date (2027-03-05)** in an `osv-scanner.toml` beside each lockfile, each with a
  `not_affected` statement here: the informational notices with no fixed version (`atomic-polyfill`, `bare-metal`,
  `bincode`, `chrono`, `derivative`, `paste`, `proc-macro-error2`, `rustls-pemfile`), and four with no fixed version any
  parent accepts whose affected code does not run here: `heapless` 0.7 (nine advisories, functions postcard and Trussed
  never call), `tracing-subscriber` 0.2 (the fmt layer, not built), `rsa` 0.9 (private-key operations, none here) and
  `ruzstd` 0.7 (only the repository's own guest ELF is read).
- **Open, `affected`**: RUSTSEC-2026-0387 (`crypto-bigint` 0.5.5 under TLSNotary's pinned core in `mpctls/`, 0.2.5 under
  Trussed 0.2.1 in the Purser Key firmware; signing code reaches both, so they are not ignored) and RUSTSEC-2026-0220
  (`ruint` 1.17.2 in the zkVM guest; the update needs the guest rebuilt with RISC Zero's toolchain and a new proof).

## The process

1. CI runs OSV-Scanner daily, on every pull request that changes a lockfile, and on demand (`.github/workflows/osv-scanner.yml`). Results go to code scanning (categories `osv-product` and `osv-tooling`).
2. A finding in `package-lock.json` or `worker/package-lock.json` fails the job. It is fixed by an update. A VEX `not_affected` statement is written only when a person has read the vulnerable code and shown it is not reachable from Purser's code, with the call path in the `impact_statement`. Otherwise it stays `affected` until fixed. A finding with no fixed version that is not a vulnerability (an informational RustSec notice) may be ignored by an `osv-scanner.toml` beside its lockfile, with a reason and an `ignoreUntil` date, and only with a statement here; `test/vex-document.test.ts` holds each ignore to that. Since 4 December: RUSTSEC-2026-0173 (`proc-macro-error2` unmaintained, a compile-time macro under libcrux-ml-dsa's `core-models`; no release removes it), in `node-linux/pq-key-host/` and `wasm/libcrux-ml-dsa/`, until 4 March 2027.
3. A finding in CI tooling or test fixtures is reported, never blocking. It gets a statement here naming where the package is installed.
4. Each change to the document raises `version` and `timestamp`. Statements are never deleted; a fixed one changes to `fixed`.

Checked on every change since v1.7.0: `test/vex-document.test.ts` (in CI's `test` job) holds the document to OpenVEX
v0.2.0's required fields, each status to what it requires (`not_affected` a justification from the spec's list and an
impact statement, `affected` an action statement), one statement per vulnerability and product, and the document's
`timestamp` to be no older than its newest statement (version 3 and 2 December 2026 since the `http-proxy-middleware`
statements turned `fixed`). It is a structure check, not `vexctl`, which would be a download to pin. OSV-Scanner does
not read OpenVEX, so the tooling scan is kept non-blocking instead of being filtered by these statements.
