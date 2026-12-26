<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Release verification: SLSA Build Level 3 and a reproducible build

**Every release since v1.5.0 passes slsa-verifier (v1.6.1 and v1.7.0, built by hand, for main at a pinned commit), and its source tarball rebuilds from the tag byte for byte; both are checked again every night.**

[![SLSA 3](https://slsa.dev/images/gh-badge-level3.svg)](#slsa-build-level-3)&nbsp;[![reproducible build: source tarball, byte for byte](https://img.shields.io/badge/reproducible_build-source_tarball%2C_byte_for_byte-007f78?style=flat-square&labelColor=0b1c2c)](#reproducible-build)&nbsp;[![release-verify](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/release-verify.yml/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/release-verify.yml)&nbsp;[![Bill of materials: CycloneDX, in the release](https://img.shields.io/badge/SBOM-CycloneDX_%C2%B7_in_the_release-007f78?style=flat-square&labelColor=0b1c2c)](#the-bill-of-materials)

[SLSA Build L3](#slsa-build-level-3) · [Reproducible build](#reproducible-build) · [The bill of materials](#the-bill-of-materials) · [Every night](#every-night) · [Run it yourself](#run-it-yourself) · [Verify a release](README.md#verify-a-release)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/pages/release-verification-dark.svg"><img src="../assets/pages/release-verification-light.svg" alt="From a tag to a release you can check: release.yml's jobs gate, release, slsa-provenance and publish; then release-verify.yml, nightly and after each release, runs slsa-verifier (PASSED) and rebuilds the tarball from the tag (REPRODUCED) (animated)" width="100%"></picture>

What a release is: `.github/workflows/release.yml` turns a version tag into a GitHub release with the source tarball
(`git archive` of the tag), its CycloneDX bill of materials, `SHA256SUMS`, GitHub's Sigstore attestations and, from the
SLSA project's generic generator, SLSA Build Level 3 provenance (`x402-business-agents-<tag>.slsa3.intoto.jsonl`); once
the maintainer's key is set, also a post-quantum signature over `SHA256SUMS`, `SHA256SUMS.slh-dsa.sig`
([below](#post-quantum-signature-slh-dsa)). This page is what was checked on 30 November 2026, on a Linux machine outside CI, and what
[release-verify.yml](../../.github/workflows/release-verify.yml) checks again every night and after every release run.

```mermaid
flowchart LR
  T["Tag vX.Y.Z"] --> R["release.yml<br/>git archive, npm sbom"]
  R --> G["slsa-github-generator<br/>isolated job, Sigstore"]
  R --> P["GitHub release<br/>tarball, SBOM, SHA256SUMS"]
  G --> P
  P --> V["slsa-verifier<br/>source and tag pinned"]
  T --> B["Rebuild from the tag<br/>git archive, twice"]
  B --> C{"Same bytes as<br/>the release?"}
  P --> C
```

## SLSA Build Level 3

[slsa-verifier](https://github.com/slsa-framework/slsa-verifier) v2.7.1 (`slsa-verifier-linux-amd64`, SHA-256
`946dbec729094195e88ef78e1734324a27869f03e2c6bd2f61cbc06bd5350339`, which is the hash the project lists in its
`SHA256SUM.md`) against each release's files downloaded from GitHub, with the source and the tag pinned:

```sh
slsa-verifier verify-artifact x402-business-agents-v1.5.4.tar.gz x402-business-agents-v1.5.4.sbom.cdx.json \
  --provenance-path x402-business-agents-v1.5.4.slsa3.intoto.jsonl \
  --source-uri github.com/agamemnon-coder/x402-business-agents --source-tag v1.5.4
```

The output for v1.5.4 (30 November 2026):

```text
Verified build using builder "https://github.com/slsa-framework/slsa-github-generator/.github/workflows/generator_generic_slsa3.yml@refs/tags/v2.1.0" at commit 4a089c6ec80552d31633bbb978b1abc239cb5a20
Verifying artifact x402-business-agents-v1.5.4.tar.gz: PASSED

Verified build using builder "https://github.com/slsa-framework/slsa-github-generator/.github/workflows/generator_generic_slsa3.yml@refs/tags/v2.1.0" at commit 4a089c6ec80552d31633bbb978b1abc239cb5a20
Verifying artifact x402-business-agents-v1.5.4.sbom.cdx.json: PASSED

PASSED: SLSA verification passed
```

| Release | Tarball and bill of materials, tag pinned | `sha256sum -c SHA256SUMS` |
|---|---|---|
| v1.3.2 | **FAILED** with `--source-tag v1.3.2`: `verifying tag: invalid ref: "": unexpected ref type: ""`. PASSED without the tag. | OK |
| v1.4.0 | PASSED | OK |
| v1.5.0 | PASSED | OK |
| v1.5.1 | PASSED | OK |
| v1.5.2 | PASSED | OK |
| v1.5.3 | PASSED | OK |
| v1.5.4 | PASSED | OK |
| v1.6.0 | PASSED | OK |
| v1.6.1 | **FAILED** with `--source-tag v1.6.1` (built by hand from main, [below](#a-release-built-by-hand)); PASSED with `--source-branch main`, at the pinned commit | OK |
| v1.7.0 (latest) | **FAILED** with `--source-tag v1.7.0` (built by hand from main, [below](#a-release-built-by-hand)); PASSED with `--source-branch main`, at the pinned commit | OK |

What it means: the provenance is signed (Sigstore) by the SLSA generator's own reusable workflow, which runs in jobs
isolated from the build; it names this repository, the ref the release workflow ran on, the commit and the files'
SHA-256. That is SLSA Build Level 3 for these files, as the SLSA project states it for this generator (its provenance
format is SLSA provenance v0.2).

v1.3.2 is the exception, and it is stated here: it was built by running release.yml by hand (`workflow_dispatch`) on the
branch `claude/charming-maxwell-pezr3l`, so its provenance names that branch
(`refs/heads/claude/charming-maxwell-pezr3l`, commit `09c7b960e`), not the tag; it verifies for this repository but not
for the tag. v1.2.0 and v1.3.1 have no SLSA provenance (the generator was added after them). The badge is for the
releases that pass with the tag pinned: v1.4.0 and every release since v1.5.0 but v1.6.1 and v1.7.0, which pass for
main at a pinned commit ([below](#a-release-built-by-hand)). The nightly check verifies the latest release with the tag
pinned, but for those two, so a release made the way v1.3.2 was would turn it red.

### A release built by hand

v1.6.1 and v1.7.0 (2 December 2026) were built the same way as v1.3.2: by running release.yml by hand
(`workflow_dispatch`, input `tag`) from `main` at commit `31244f541d87217abb92e152c5ecc1bade1b60fe`, after their signed tag
pushes had not started a release run in time (the push runs came 20 minutes later and stopped, the releases being
published by then). The generator records the ref and commit the run was started on, so their provenance names
`refs/heads/main` and that commit, not the tag; with `--source-tag` slsa-verifier says `verifying tag: invalid ref: "":
unexpected ref type: ""` (the nightly run of 3 December). What does hold, and is checked every night instead:

```sh
slsa-verifier verify-artifact x402-business-agents-v1.7.0.tar.gz x402-business-agents-v1.7.0.sbom.cdx.json \
  --provenance-path x402-business-agents-v1.7.0.slsa3.intoto.jsonl \
  --source-uri github.com/agamemnon-coder/x402-business-agents --source-branch main \
  --print-provenance > verified.jsonl
TAG=v1.7.0 REPO=agamemnon-coder/x402-business-agents \
  TAG_COMMIT="$(git rev-parse 'v1.7.0^{commit}')" node scripts/release-provenance.ts check verified.jsonl
```

The output for v1.7.0 (3 December 2026, slsa-verifier v2.7.1):

```text
Verified build using builder "https://github.com/slsa-framework/slsa-github-generator/.github/workflows/generator_generic_slsa3.yml@refs/tags/v2.1.0" at commit 31244f541d87217abb92e152c5ecc1bade1b60fe
Verifying artifact x402-business-agents-v1.7.0.tar.gz: PASSED

Verified build using builder "https://github.com/slsa-framework/slsa-github-generator/.github/workflows/generator_generic_slsa3.yml@refs/tags/v2.1.0" at commit 31244f541d87217abb92e152c5ecc1bade1b60fe
Verifying artifact x402-business-agents-v1.7.0.sbom.cdx.json: PASSED

PASSED: SLSA verification passed
v1.7.0: PASSED, built by workflow_dispatch from refs/heads/main at 31244f5 for v1.7.0 (not from a tag push): the provenance names main's commit, which contains the tag's commit 43a423c; the tarball is tied to the tag by the reproducible build
```

The same for v1.6.1 (tag commit `c1d52d7d`). That is: the files were built by this repository's release.yml, in a run
started by hand for that very tag (the run's input, `inputs.tag`, in the signed provenance), from main's commit
`31244f5`, which contains the tag's commit; [scripts/release-provenance.ts](../../scripts/release-provenance.ts) pins
both commits for these two releases and no other, so a release built from a branch again fails the nightly check. The
provenance itself does not name the tag; what ties the tarball to the tag is the [reproducible build](#reproducible-build)
(a rebuild from the tag, byte for byte), which the nightly run does for these two as for every release. Rebuilding them
from a tag push is not possible: the releases are immutable.

Since 3 December release.yml's gate refuses a run by hand that is not started on the tag itself, so a release built
again by hand verifies like one from a tag push:

```sh
gh workflow run release.yml -R agamemnon-coder/x402-business-agents --ref vX.Y.Z -f tag=vX.Y.Z
```

## Reproducible build

The tarball is `git archive --format=tar.gz --prefix=x402-business-agents-<tag>/` of the tag's commit. git writes every
entry with the commit's time as its time, fixed modes and owner, and gzips it with its own built-in gzip, with no
timestamp in the gzip header: the same commit gives the same bytes on any machine. No `SOURCE_DATE_EPOCH` is needed;
the commit's time is the source date. [scripts/release-reproduce.sh](../../scripts/release-reproduce.sh) builds it twice
from the tag and compares both with the hash in the release's `SHA256SUMS`:

```text
tag:              v1.5.4 (commit 4a089c6ec80552d31633bbb978b1abc239cb5a20)
git:              git version 2.43.0
published SHA-256: 779b7c26be15f35659aa9837347acdb828261f53a89ed9747982cb4b7432981e
rebuild 1:        779b7c26be15f35659aa9837347acdb828261f53a89ed9747982cb4b7432981e
rebuild 2:        779b7c26be15f35659aa9837347acdb828261f53a89ed9747982cb4b7432981e
REPRODUCED: x402-business-agents-v1.5.4.tar.gz rebuilt from the tag is the published file, byte for byte
```

v1.5.0, v1.5.1, v1.5.2 and v1.5.3 reproduced the same way (30 November 2026). The published files were built on
GitHub's `ubuntu-24.04` runner; the rebuild here used git 2.43.0 on another Linux machine. What could break it: a git
whose built-in gzip or tar writer changes its output (none has since git 2.38 made the built-in gzip the default); the
nightly run would show it.

## The bill of materials

The CycloneDX file lists every package the lockfile installs at runtime: `npm sbom` on a clean `npm ci` of the tag,
kept to the lockfile's runtime entries by [scripts/sbom-reproducible.mjs](../../scripts/sbom-reproducible.mjs)
(`runtime`), which fails when one is missing. Up to v2.0.0 it was made with `npm sbom --omit dev`, which also leaves out
a runtime package that a development tool needs too: 18 were missing, `zod` among them (found and put right on 24
December 2026; what Purser runs did not change).

npm writes a random `serialNumber` and the time of the run (`metadata.timestamp`) into the file. From the first release
after 24 December 2026 release.yml derives both from the tag's commit (`normalise`), so the file no longer changes from
run to run. For the releases before it, a rebuild with the same npm in a folder of the same name (npm names the root
component after the folder) is the published file line for line with those two fields set aside (`compare`); v1.5.4:

```text
SAME: 10306 lines, with only serialNumber and metadata.timestamp set aside
```

A rebuild with another npm differs in one more line, the tool's version, and in a folder named otherwise, in the root
component's name; both are expected. The nightly check compares with the two fields set aside, for old and new releases
alike.

### What the npm bill leaves out (12 December, P17-010)

`npm sbom` covers the Node runtime only. `npm run sbom:workspaces` writes a CycloneDX 1.6 bill for each of the 13 Rust
workspaces with a `Cargo.lock` (the Purser Key firmware, its probes, the verified guard core and
its WASM build, the zero-knowledge host, guest, statement and verifier, the STARK prover, the MPC-TLS notary, the
post-quantum key host and the ML-DSA WASM build: each crate's `pkg:cargo` URL, Cargo's registry SHA-256 and its
dependencies), and for the Python SDK (`purser-client`: no runtime dependency; the hash-pinned build tools, scope
`excluded`), into [sbom/](sbom/). They are byte for byte what the lockfiles give (no timestamp; the serial number is
derived from the content), and `test/sbom-workspaces.test.ts` fails when one is stale or a new `Cargo.lock` has none.
The Cardputer board target has no dependencies and so no `Cargo.lock` (since d4283fd9), and no bill: it is only its own
code. The Purser OS appliance's bill comes from its mkosi build (`appliance/scripts/sbom.sh`); the Purser OS
Workstation's is written by every `workstation-image` run from the built image's own rpm database
(`appliance/workstation/scripts/sbom.ts`) and attested to the pushed image's digest at a publish
(`gh attestation verify oci://ghcr.io/agamemnon-coder/purser-os-workstation:<tag> --owner agamemnon-coder`;
`test/purser-os-image-sbom.test.ts`). Not covered yet: a release step that attaches the workspace files (release.yml, the owner's).

The Purser OS Workstation image (`.github/workflows/workstation-image.yml`) goes out only with a bill of its own: the
publish job refuses a bill that is missing, or that names another version, another commit or too few packages. Before that,
every layer of the saved image is read for keys and tokens (`npm run secret-scan:artifacts -- --image`,
`src/ops/imageSecrets.ts`): the base's layers and files exactly as Fedora ships them (by the hash in the image's rpm
database) are counted; any other finding in our layers stops the run, named by its path and never by its value, and so
does a part the scan could not open. The publish job pushes only the file whose SHA-256 was scanned.

## The report and the signed test result

From the first release after 26 December 2026 each release carries `x402-business-agents-<tag>.report.json`: the commit, the
machine and tools it was built with, the tools its lock file fixes, every required check with its run on exactly that
commit, and the SHA-256 of every file the release had when the report was made (the signed statement about it and the SLSA provenance come after). `…tests.json` is GitHub's own answer about those checks, as the
release gate read it, and `…tests.intoto.jsonl` the same result signed for the archive and the report (an in-toto test-result
statement, Sigstore). In a clone, with the release's files in one folder:

```sh
npm run release:report -- x402-business-agents-<tag>.report.json --repo .
gh attestation verify x402-business-agents-<tag>.tar.gz -R agamemnon-coder/x402-business-agents --predicate-type https://in-toto.io/attestation/test-result/v0.1
```

The first refuses a file, a check, a commit, a Node version or a tool that is not the one named
([test/release-report.test.ts](../../test/release-report.test.ts)). That a person reviewed the release is not claimed, and
the report says so.

## Post-quantum signature (SLH-DSA)

Every signature above is classical (ECDSA P-256 for Sigstore and SLSA, the maintainer's SSH key for the tag). From 4
December 2026 release.yml's `release` job can also sign `SHA256SUMS` with **SLH-DSA-SHA2-192s** (FIPS 205, hash-based,
NIST security category 3) and publish `SHA256SUMS.slh-dsa.sig` with the other files: one step, right after
`SHA256SUMS` is written, with the maintainer's secret key from the `release` environment's secret
`PQ_RELEASE_SIGNING_KEY` in that step's `env` alone. Without the secret it writes a notice and the release is made as
before. v2.0.0 (14 December 2026) is the first release that carries it. Why this parameter set, the maintainer's steps and what it
does not cover: [post-quantum.md](post-quantum.md#release-signature-slh-dsa).

To check it, in the folder with the release's files and with a clone of this repository (`npm ci` once there):

```sh
sha256sum -c SHA256SUMS
npm --prefix <your clone> run pq-release-verify -- SHA256SUMS SHA256SUMS.slh-dsa.sig --key <your clone>/docs/security/pq-release-key.pub
```

It prints `OK: SHA256SUMS (sha256 …) is signed with slh-dsa-sha2-192s (FIPS 205) by the key …` and exits 0, or
`REFUSED:` with the reason and exits 1: a changed `SHA256SUMS`, another key, a changed signature
(`test/pq-release-sign.test.ts`). Compare the key's SHA-256 it prints with the one in the release notes; for a release
signed before a key rotation, use the key its own tag holds (`git show <tag>:docs/security/pq-release-key.pub`). The
nightly checks below do not check this signature yet.

## Every night

[release-verify.yml](../../.github/workflows/release-verify.yml), at 02:41 UTC, after every run of release.yml that
succeeds, and on demand (with a tag):

| Job | What it runs | Fails when |
|---|---|---|
| `slsa` | slsa-verifier v2.7.1, downloaded and checked against its SHA-256, on the latest release's tarball and bill of materials; `scripts/release-provenance.ts check` on the provenance it verified | the provenance does not verify for this repository and tag (for v1.6.1 and v1.7.0, main at the pinned commit), or names another commit than the tag's, another workflow than release.yml, or a run by hand for another tag |
| `reproduce` | the tag checked out where release.yml checks it out; `scripts/release-reproduce.sh` (the tarball, twice); the tag's Node, `npm ci --ignore-scripts`, `npm sbom`, `scripts/sbom-reproducible.mjs compare` | a rebuild differs from the published tarball, or the bill of materials differs in anything but the two random fields |

Read-only: a read token, no credentials kept, nothing uploaded. Every step is pinned (Actions by commit SHA, the
verifier by SHA-256) and the runner hardened (Harden-Runner, auditing egress).

## Run it yourself

```sh
gh release download v1.5.4 -R agamemnon-coder/x402-business-agents
sha256sum -c SHA256SUMS
slsa-verifier verify-artifact x402-business-agents-v1.5.4.tar.gz --provenance-path x402-business-agents-v1.5.4.slsa3.intoto.jsonl \
  --source-uri github.com/agamemnon-coder/x402-business-agents --source-tag v1.5.4
git clone https://github.com/agamemnon-coder/x402-business-agents && cd x402-business-agents
scripts/release-reproduce.sh v1.5.4
```

For a release that has `SHA256SUMS.slh-dsa.sig` (none yet), the post-quantum signature too:
[above](#post-quantum-signature-slh-dsa).

The full steps, with `gh attestation verify` for GitHub's own attestations: [Verify a release](README.md#verify-a-release).
