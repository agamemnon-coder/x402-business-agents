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

## The scan of 10 December 2026

Six advisories were open on main (api.osv.dev, every committed lockfile read): `RUSTSEC-2026-0649`, `RUSTSEC-2026-0650` and
`RUSTSEC-2026-0659` (serde_json, in 13 Rust lockfiles; the last published on 6 December), `RUSTSEC-2026-0220` (ruint, the zk guest), `RUSTSEC-2026-0387` (crypto-bigint, two
lockfiles) and `GHSA-3924-r96c-gp9w` (minimatch, the TAP proxy's lockfile). What changed:

- **serde_json 1.0.154 / 1.0.145 -> 1.0.157** (semver-compatible) where nothing committed is built from it: the Purser Key
  firmware's three lockfiles and `wasm/libcrux-ml-dsa/` (serde_json is only under the `hax-lib-macros-types` proc macro there;
  `scripts/libcrux-wasm.sh` still rebuilds the committed WebAssembly byte for byte) and `node-linux/pq-key-host/` (its exact pin
  and lockfile; its tests pass). Both advisories are in code behind serde_json's `raw_value` feature, which no lockfile of the
  repository turns on (`cargo tree --target all -e features -i serde_json` on each of the 13), so the one statement per
  advisory is `not_affected` / `vulnerable_code_not_present` for all of them. `RUSTSEC-2026-0659` (a bool-keyed map, fixed in 1.0.156) is
  `not_affected` / `vulnerable_code_not_in_execute_path`: no crate of Purser's declares such a type.
- **Held, with an `osv-scanner.toml` ignore until 2027-03-10** (a statement each, as above): `stark/` and `mpctls/`, because
  1.0.157 changes the code in their committed WebAssembly (rebuilt here from the new lockfiles: stark 396d50d6 instead of aa17f728,
  mpctls cf992170 instead of 65c09961; the old lockfiles rebuild the old files byte for byte). Raising them means raising their
  SHA-256 pins together, including the list in `.github/workflows/binary-artifacts.yml`, which only a person edits. And `verified/`
  (six lockfiles, 1.0.145): `verified/guard-io` pins `=1.0.145` for the guard core's WebAssembly and the zkVM guest, whose image id and
  committed receipt a new serde_json would change. Remove the ignores when those are rebuilt.
- **`RUSTSEC-2026-0220` (ruint 1.17.2)** is now `not_affected` / `vulnerable_code_not_in_execute_path`: risc0-binfmt uses ruint only in
  its proof-of-work nonce, with constant shifts, which the guest never builds; the guest's lockfile stays (image id), ignored in
  `verified/zk/methods/guest/osv-scanner.toml` until 2027-03-10.
- **`RUSTSEC-2026-0387` (crypto-bigint) stays `affected`**, re-read: 0.5.5 under TLSNotary's pinned `tlsn` (elliptic-curve 0.13; its
  `p256` and `k256` scalar code calls the affected subtraction on secrets in the research demo; their 0.14 releases exist but `tlsn`
  main still asks for 0.13) and 0.2.5 under Trussed 0.2.1 through `p256-cortex-m4` 0.1.0-alpha.6 (both the newest releases; there the
  crate only carries a U256, encodes and decodes it, and range-checks with one branch-free `ct_lt`). Not ignored.
- **`GHSA-3924-r96c-gp9w` (minimatch 11.0.9 -> 11.0.10)** in `test/interop/tap-ref-cdn-proxy.package-lock.json`, `fixed`. The
  tap-interop job's `npm pkg set overrides.minimatch` (`.github/workflows/tap-interop.yml`) reads `11.0.10` with it, as `npm ci`
  refuses the lockfile otherwise.

## The alerts of 21 December 2026

- **`RUSTSEC-2026-0664` / `GHSA-h586-79f8-86p4` (ark-crypto-primitives 0.5.0 -> 0.5.1)** in the zk verifier's, guest's and host's
  lockfiles, `fixed`: `MultiPath::verify` accepted a Merkle multi-proof in which only the first opening was valid. No crate of
  Purser's calls it (it arrives under risc0-zkvm's Groth16 verifier). The verifier's WebAssembly was rebuilt (SHA-256 `bf0ab82e…`,
  pinned in `src/verified/zkGuard.ts` and `docs/security/binary-blobs.json`; `.github/workflows/binary-artifacts.yml` is raised by a
  person with them) and still verifies the committed receipts.
- **`RUSTSEC-2026-0387` (crypto-bigint) stays `affected`**, read again: `tlsn` main still asks for `p256`/`k256` 0.13, and Trussed
  0.2.1 and `p256-cortex-m4` 0.1.0-alpha.6 are still the newest releases, so no fixed copy can be chosen. Not ignored.
- **`GHSA-rfgr-cjwv-66j6` / `CVE-2026-137201` (semver 7.8.5 -> 7.8.6)** in `test/interop/tap-ref-cdn-proxy.package-lock.json`, `fixed`:
  the dev-only copy under nodemon (`^7.5.3`), never installed by the tap-interop job (`--omit=dev`).

## The advisories of 25 December 2026

The first look with [the committed snapshots](../advisories/README.md) found four that no statement named, or that could be closed:

- **`RUSTSEC-2026-0387` (crypto-bigint) in the Purser Key firmware: fixed.** Trussed's P-256 calls `p256-cortex-m4`, whose newest
  release brings crypto-bigint 0.2.5 for every machine that is not a Cortex-M4. The workspace now puts its own small crate
  there (`hardware/purser-key/firmware/p256-host/`, `[patch.crates-io]`): the same calls on `p256` 0.14 and crypto-bigint 0.7.12.
  21 old crates left the lockfile with it. The Solo 2 build has its own workspace and keeps the Cortex-M assembly.
- **The same in `mpctls/` stays `affected`**: TLSNotary still asks for `p256` and `k256` 0.13. Its day to be fixed by, 22 November,
  has passed; `docs/security/advisories/waiting.json` says why, and that a person reads it again by 5 March 2027.
- **`GHSA-6746-99mh-37fc` and `GHSA-26pv-57r2-4g6r` (axios)**: raised to 1.22.0 in `integrations/n8n/` (a development dependency,
  by an override); still 1.12.2 in the TAP reference's proxy, as with its other axios advisories.
- **`GHSA-5fhc-4v76-7q52` (wcmatch 12.0.3 -> 13.0.2)** in `.semgrep/requirements.txt`, `fixed`: Semgrep's install in CI.

## The process

1. CI runs OSV-Scanner daily, on every pull request that changes a lockfile, and on demand (`.github/workflows/osv-scanner.yml`). Results go to code scanning (categories `osv-product` and `osv-tooling`).
2. A finding in `package-lock.json` or `worker/package-lock.json` fails the job. It is fixed by an update. A VEX `not_affected` statement is written only when a person has read the vulnerable code and shown it is not reachable from Purser's code, with the call path in the `impact_statement`. Otherwise it stays `affected` until fixed. A finding with no fixed version that is not a vulnerability (an informational RustSec notice) may be ignored by an `osv-scanner.toml` beside its lockfile, with a reason and an `ignoreUntil` date, and only with a statement here; `test/vex-document.test.ts` holds each ignore to that. Since 10 December the same holds for three serde_json advisories in `stark/Cargo.lock` (the code is behind a feature no build turns on; the committed WebAssembly's pin is raised by a person with the lockfile). Since 4 December: RUSTSEC-2026-0173 (`proc-macro-error2` unmaintained, a compile-time macro under libcrux-ml-dsa's `core-models`; no release removes it), in `node-linux/pq-key-host/` and `wasm/libcrux-ml-dsa/`, until 4 March 2027.
3. A finding in CI tooling or test fixtures is reported, never blocking. It gets a statement here naming where the package is installed.
4. Each change to the document raises `version` and `timestamp`. Statements are never deleted; a fixed one changes to `fixed`.

Checked on every change since v1.7.0: `test/vex-document.test.ts` (in CI's `test` job) holds the document to OpenVEX
v0.2.0's required fields, each status to what it requires (`not_affected` a justification from the spec's list and an
impact statement, `affected` an action statement), one statement per vulnerability and product, and the document's
`timestamp` to be no older than its newest statement (version 3 and 2 December 2026 since the `http-proxy-middleware`
statements turned `fixed`). It is a structure check, not `vexctl`, which would be a download to pin. OSV-Scanner does
not read OpenVEX, so the tooling scan is kept non-blocking instead of being filtered by these statements.

## Review (P17-013)

Every not-affected statement is re-read at least every 90 days: the reviewer checks each justification still holds and
moves the document's `timestamp`. CI fails when the document is older than 90 days (`test/vex-document.test.ts`), so a
stale claim cannot stand unnoticed. The osv-scanner ignores carry their own expiry dates in `osv-scanner.toml`.
