# The appliance image's supply chain

What goes into the image, how each input is pinned, how a build is checked against the pins, what the SBOM lists,
which signatures an image carries, and how far a rebuild reproduces it.

## Every input, pinned (`pins/inputs.env`)

| Input | Pinned by | Checked by |
|---|---|---|
| mkosi | v27.1, commit `ecf7f570…` | `build.sh` refuses another version |
| Fedora 45 packages | Two frozen composes on kojipkgs: GA `Fedora-45-20261028.1` and updates `Fedora-45-updates-20270101.0`, each by the SHA-256 of its `repomd.xml` (which names `primary.xml` by hash, which names every RPM by SHA-256) | `verify-pins.sh` before every build; dnf sees only these two repositories (`mkosi.sandbox` repo file), `gpgcheck=1` |
| Fedora's RPM key | The key file in `pins/`, fingerprint `4F50 A611 4CD5 C697 6A7F 1179 655A 4B02 F577 861E` as published on fedoraproject.org/security | `verify-pins.sh` |
| The resolved package set | `pins/packages.lock` (name, version, architecture of every RPM), written once with `--write-lock`, reviewed, committed | `build.sh` diffs the image's manifest against it and stops on any difference |
| Rosenpass | v0.2.3, commit `512fe426…`; crates by `Cargo.lock` | `fetch-inputs.sh` (`git rev-parse`, `cargo vendor --locked`) |
| Purser's components | This repository's commit (recorded in the image, `/usr/lib/purser/source-commit`, and the manifest); Rust crates by `Cargo.lock`, npm by `package-lock.json` | `build.sh` refuses a dirty tree unless told, and marks the image |
| Firecracker + jailer (sandbox) | v1.18.0: the release tarball and both binaries by SHA-256 | `fetch-inputs.sh`; the build again; the preflight before every run |
| Guest kernel (sandbox) | Linux 6.1.193 tarball by SHA-256 (kernel.org's signed `sha256sums.asc`); Firecracker's guest config at the release commit, by SHA-256 | `fetch-inputs.sh` |
| Claude Code (sandbox VM) | 2.1.336, both npm tarballs by their registry `sha512` integrity | `fetch-inputs.sh`; `claude --version` in the VM build |
| SLH-DSA check of the image's OpenSSL | A known answer made with `@noble/post-quantum` (`pins/slh-dsa-kat/`) | `mkosi.postinst.chroot`: must verify, and must refuse a changed message and another context |

Where the values came from (4 December 2026; the updates compose moved to 11 December 2026 for a kernel and a Chromium
security advisory, and to 1 January 2027 for a critical Chromium one, both found by `npm run os:advisories`; no image was
built from the last one yet): the composes' `STATUS` (`FINISHED`) and `repomd.xml` were fetched from
kojipkgs and hashed; Fedora's key from src.fedoraproject.org, its fingerprint compared with fedoraproject.org/security;
mkosi, Rosenpass and Firecracker commits from `git ls-remote` of their repositories; Firecracker's hashes from the
release's `.sha256.txt` and the tarball's own `SHA256SUMS`, both recomputed; Claude Code's integrity from the npm registry.

**Rebuilding later.** kojipkgs removes an updates compose after about ten days. Keep a copy:
`appliance/scripts/mirror-composes.sh <dir>` (its `repomd.xml` must keep the pinned hash), then set
`FEDORA_COMPOSE_BASE=file://<dir>` for that build. **Security updates** mean moving the updates compose pin forward: a
reviewed commit that changes `FEDORA_UPDATES_COMPOSE`, its hash, and `packages.lock`. `npm run os:advisories -- --pin`
moves the first two to the newest finished compose and writes down which security advisories it already holds
(`pins/updates-security.txt`), so the weekly look never needs a compose Fedora has removed.
`npm run os:advisories` says when (every Wednesday `os-advisories.yml` runs it and turns red when a Critical or Important
fix waits): it reads Fedora's security advisories (updateinfo) of the newest
compose, checked against its repomd.xml, sets them beside that list, and records in `docs/security/os-advisories.json` every advisory
published since the pin for a package the image carries, a kernel one marked (it needs a new UKI); `--check` exits 1
on a Critical or Important one. Until `packages.lock` is written it matches the packages mkosi.conf names, not their
dependencies.

## The image's signatures

| Signature | Over | Key | Checked by, when |
|---|---|---|---|
| Authenticode (Secure Boot) | systemd-boot and each UKI | `db` (RSA-2048) | the firmware, every boot |
| PCR 11 policy (in the UKI) | the expected PCR 11 values of the UKI and each boot phase | `pcr` (RSA-2048) | the TPM, when the disk key is unsealed |
| dm-verity root hash (PKCS#7) | `/usr`, every block | `verity` (RSA-3072) | the initrd, every boot (`usr=signed`) |
| SLH-DSA-SHA2-192s (FIPS 205) | `SHA256SUMS` (every artifact, the SBOM and the image manifest) | `appliance-release` | `install.sh` before installing, `purser-update` before staging |

The SLH-DSA signature follows `scripts/pq-release-sign.ts`'s conventions (pure SLH-DSA over the exact bytes, a FIPS 205
context string, one-line key files, a text signature file) with its own context, `purser.appliance-image/v1`, and its
own file tags, so it can never be mistaken for a repository release signature (`test/appliance-pq-sign.test.ts`).
On the appliance it is verified with OpenSSL's SLH-DSA and an RFC 9909 SubjectPublicKeyInfo of the key.

## SBOM

`build.sh` runs `sbom.sh`: the `/usr` partition is opened read-only with verity (`systemd-dissect`), Trivy lists the
installed RPMs from the image's own rpm database as **CycloneDX** (offline: no vulnerability database is fetched or
claimed), and the components built from source are added with their pinned versions and commits. What Trivy makes up
anew on each run (serial number, time, random references) is taken out (`sbom-normalize.jq`), so a second builder's
bill can be compared. The file, `purser-appliance_<version>.cdx.json`, is listed in `SHA256SUMS`, so the SLH-DSA
signature covers it. `sign-release.sh` refuses to sign a `SHA256SUMS` that leaves out the disk image, the UKI, this
bill or the CBOM below, or a bill that is about another image. A vulnerability
report is a separate, online step (`trivy sbom <file>` with a current database) and its result is not part of the image.

## CBOM

`npm run os:cbom` writes [`docs/security/os-cbom.json`](../docs/security/os-cbom.json): every key and algorithm the OS
relies on (release signatures, Secure Boot, dm-verity, the disk, the TPM seal, SSH, the tunnel, the browser extension),
each checked against the appliance file that sets it; the script stops when a file no longer shows it. The release
path is post-quantum twice (SLH-DSA and HSS); SSH and the tunnel are hybrid. What stays classical (Secure Boot, the
verity and PCR policy signatures, the TPM seal, the extension's signature) is forced by firmware, the kernel, the TPM
or Chrome, and each entry says so. `build.sh` puts it beside the image as `purser-appliance_<version>.cbom.json`.

## What is attested

| Image | Attested, by digest (Sigstore) | When |
|---|---|---|
| The appliance | `SHA256SUMS`, and each file the independent rebuild made again bit for bit: the `/usr` image, its root hash, the image manifest, the SBOM, the CBOM. A file that carries a signature is not in it: only the owner can make that one | [purser-os-rebuild.yml](../.github/workflows/purser-os-rebuild.yml), only for a release that was reproduced |
| Purser OS Workstation | the pushed image's digest, twice: its SBOM, and how it was built (workflow, commit, run). Both are read back before the publish ends | [workstation-image.yml](../.github/workflows/workstation-image.yml), `publish: true` |
| Its base | the digest of our copy of the Fedora image | [workstation-base-copy.yml](../.github/workflows/workstation-base-copy.yml) |

Tests: `test/purser-os-attested-set.test.ts`, `test/appliance-install-plan.test.ts`. No image has been released yet.

## Reproducibility

`repro-check.sh` builds twice from the same commit, pins and keys in fresh output directories and compares every
artifact, the `/usr` verity root hash first (it covers every byte of `/usr`).

What the build does to be reproducible: `SourceDateEpoch=` (file times, repart, the kernel build of the sandbox VM via
`KBUILD_BUILD_TIMESTAMP`), a fixed `Seed=` (partition UUIDs and labels), frozen package inputs, a fixed erofs UUID and
timestamp for the VM image, esbuild bundles, `cargo --locked`.

**Not measured yet.** No build has run on this branch (no KVM here, no keys). What may still differ, to be confirmed by
the first `repro-check.sh` run and written down here:

- signatures that are randomised or time-stamped: PKCS#7 signing time in the verity signature if the signer adds one,
  RSA-PSS if used for the PCR policy (PKCS#1 v1.5 is deterministic), Authenticode time stamps (none are requested);
- the initrd's cpio and the UKI if a tool records a build time or path;
- the rpm database (an SQLite file whose page layout can depend on insertion order);
- Rust binaries if a build path leaks into them (`--remap-path-prefix` is the fix), Node native modules in the
  sandbox's staging copy;
- the sandbox VM's `vmlinux` (kernel builds are reproducible with the variables set, but this has not been compared).

A difference in a signature alone, with the same root hash and the same unsigned payloads, is expected and harmless; a
different `/usr` root hash is a finding.
