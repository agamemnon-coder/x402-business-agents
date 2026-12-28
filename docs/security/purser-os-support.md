# Purser OS Workstation: security support, secure defaults and the pilot list

*21 December 2026. For the owner's pilot machine (ThinkPad X1 Carbon Gen 12, dual boot, updated with
`sudo bootc upgrade`) and for anyone who is later offered Purser OS. Test money only: the Airwallex sandbox and the
Alta testnet. Not legal advice; the CRA reading across Purser's products is `docs/compliance/cra.md`.*

Purser OS Workstation is a product with digital elements in the Cyber Resilience Act's sense (a downloadable operating
system image, Art. 3(1)), so this page says, for this one product, what a user can rely on: how long it gets security
updates, how a vulnerability is handled, what it is made of (the SBOM), and which defaults are secure out of the box.
The design is [purser-os-workstation.md](purser-os-workstation.md); the roadmap
[appliance/workstation/ROADMAP.md](../../appliance/workstation/ROADMAP.md).

## Security support statement

| | |
|---|---|
| **Product** | Purser OS Workstation, the signed bootc image `ghcr.io/agamemnon-coder/purser-os-workstation` (Fedora Silverblue 45 with Purser layered on top) |
| **Manufacturer and contact** | Purser (the maintainer, @agamemnon-coder); vulnerabilities through GitHub's private vulnerability reporting ([SECURITY.md](../../SECURITY.md#reporting-a-vulnerability), [disclosure-policy.md](disclosure-policy.md)) |
| **What gets updates** | Only the latest published image (tag `latest` and the newest `v*` tag). An older image is updated by `bootc upgrade` to the latest, never patched in place |
| **How updates arrive** | `purser-update-stage.timer` stages the newest signed image every 6 hours (`bootc upgrade`, verified against the committed sigstore key by the containers policy; unsigned or wrongly signed images are refused) and it applies at the next restart the person chooses. Nothing restarts the machine by itself; bootc's own apply-and-reboot timer is masked. Rollback to the previous deployment is one boot-menu choice, or Updates behind the PIN and the key |
| **Support period** | **To be confirmed by the owner before the first paid pilot or offer.** Proposed: five years from the first image offered to anyone but the owner (CRA Art. 13(8): at least five years unless the expected use is shorter), kept by moving the image to each new Fedora release before the previous one reaches its end of life. The end date is then written here, in SECURITY.md and in the release notes |
| **The base's own support** | Fedora supports a release until four weeks after the release two versions later ships: Fedora 45 until four weeks after Fedora 47. Purser OS moves to Fedora 46 before that date, tested on a copy first (ROADMAP #773); an image on an unsupported Fedora is not published |
| **Free of charge** | Proposed, with the support period: security updates free for the whole support period, with an advisory for each fix of a vulnerability ([SECURITY.md](../../SECURITY.md)) |
| **What it is made of** | A CycloneDX 1.6 SBOM per image, from the built image's own rpm database (every RPM, the base by digest, Firecracker and its jailer by SHA-256, Claude Code by version, Purser's layer at its commit), attested to the pushed image's digest. Verify: `gh attestation verify oci://ghcr.io/agamemnon-coder/purser-os-workstation:<tag> --owner agamemnon-coder` ([appliance/workstation/scripts/sbom.ts](../../appliance/workstation/scripts/sbom.ts), `test/purser-os-image-sbom.test.ts`) |
| **End of support** | Proposed, with the support period: announced at least six months ahead in the release notes and in the Updates page; after it the image is no longer rebuilt, and Updates says so |

## Vulnerability handling for the image

| Step (Annex I Part II) | For Purser OS Workstation |
|---|---|
| Know the components | The SBOM above, per image; the base's pin and package list in [base-pin.json](../../appliance/workstation/base-pin.json) |
| Find vulnerabilities | Fedora's own security updates reach the image through the base: a new copy of `fedora-silverblue:45` and the re-pin (below) bring them, with the package diff; Purser's own code is scanned as the rest of the repository (OSV-Scanner, CodeQL, Dependabot) |
| Fix without delay | A fix in Fedora reaches users with the next re-pin and publish (ROADMAP #764 asks for a scheduled rebuild); a fix in Purser's layer with the next publish. An urgent fix is published at once and staged on every machine within 6 hours |
| Tell users | A GitHub security advisory for a vulnerability in Purser's layer; the release notes of each image (`release-notes.json`, shown in Updates before the restart) |
| Report | Actively exploited vulnerabilities and severe incidents through ENISA's Single Reporting Platform within 24 hours (the runbook: `docs/compliance/cra-vulnerability-reporting.md`) |

## Our own copy of the base

quay.io prunes the untagged digests of `fedora-silverblue:45` within days, and Fedora publishes no dated tags, so a
digest pinned there stops existing and the image build breaks ("manifest unknown"; four re-pins by hand in December
2026). The build therefore uses a copy in this repository's own registry, `ghcr.io/agamemnon-coder/fedora-silverblue`,
and never reaches quay.io.

| Step | Who | What is checked |
|---|---|---|
| Copy: the workflow [Purser OS base copy](../../.github/workflows/workstation-base-copy.yml) | The owner starts it, by hand, on `main`; it has no schedule | Every manifest and the config hash to their digest; one linux/amd64 bootc image of Fedora 45; never older than the pin, never the same version under a new digest. The image is copied byte for byte (the same digest), read back and signed (Sigstore) by that workflow |
| Once: make the package `fedora-silverblue` public | The owner, in the package's settings | Until then the build says the copy is not there or not public |
| Re-pin: `repin-base.ts --write`, then a pull request | Anyone; a person merges | The newest copy, checked the same way; the Containerfile, `base-pin.json` and the package diff |
| Build ([workstation-image](../../.github/workflows/workstation-image.yml)) | Every pull request on the image | The pinned copy is there, and is signed by the copy workflow on `main`; without either the build stops and says what to do |

What this does not prove: Fedora publishes no signature beside this image (looked for on 25 December 2026), so the
first step, quay.io to our copy, rests on TLS and the digests. The tests: `test/purser-os-repin.test.ts`.

```sh
npx tsx appliance/workstation/scripts/repin-base.ts --check     # 0 current, 3 a newer copy, 4 no copy, 1 refused
npx tsx appliance/workstation/scripts/repin-base.ts --write --body /tmp/body.md
```

## The weekly re-pin

**The workflow (the owner adds it as `.github/workflows/workstation-repin.yml`):** weekly, looks for a newer copy and
opens a pull request with the new pin, never a merge; it makes no copy itself. The actions are the SHAs the
repository's other workflows pin.

```yaml
name: workstation-repin
on:
  schedule:
    - cron: "17 5 * * 1"   # Mondays 05:17 UTC
  workflow_dispatch:
permissions: {}
concurrency:
  group: workstation-repin
  cancel-in-progress: false
jobs:
  repin:
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    permissions:
      contents: write       # push the branch robot/repin-base
      pull-requests: write  # open the pull request
    steps:
      - uses: step-security/harden-runner@aebdcf6156ab6691adf63218240e476564a1ed4c # v2.23.0
        with:
          egress-policy: block
          allowed-endpoints: >
            github.com:443
            api.github.com:443
            codeload.github.com:443
            objects.githubusercontent.com:443
            nodejs.org:443
            registry.npmjs.org:443
            quay.io:443
            ghcr.io:443
            pkg-containers.githubusercontent.com:443
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version-file: .nvmrc
      - run: npm ci --ignore-scripts
      - name: Re-pin when there is a newer copy
        id: repin
        run: |
          set +e; npx tsx appliance/workstation/scripts/repin-base.ts --check; rc=$?; set -e
          if [ "$rc" = 0 ]; then echo "changed=false" >> "$GITHUB_OUTPUT"; exit 0; fi
          [ "$rc" = 3 ] || exit "$rc"   # 4: no copy (the log has the steps); 1: refused: a person looks
          npx tsx appliance/workstation/scripts/repin-base.ts --write --body "$RUNNER_TEMP/body.md"
          npx vitest run test/purser-os-repin.test.ts test/purser-os-workstation.test.ts
          echo "changed=true" >> "$GITHUB_OUTPUT"
      - name: Push the branch and open the pull request (a person merges)
        if: steps.repin.outputs.changed == 'true'
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          git config user.name "purser-repin[bot]"; git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git switch -c robot/repin-base
          git add appliance/workstation/Containerfile appliance/workstation/base-pin.json
          git commit -m "Purser OS Workstation: re-pin fedora-silverblue:45 ($(jq -r .version appliance/workstation/base-pin.json))"
          git push --force "https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git" HEAD:refs/heads/robot/repin-base
          open=$(gh api "repos/${GITHUB_REPOSITORY}/pulls?head=${GITHUB_REPOSITORY_OWNER}:robot/repin-base&state=open" --jq length)
          if [ "$open" = 0 ]; then
            gh api "repos/${GITHUB_REPOSITORY}/pulls" -f title="Purser OS Workstation: re-pin the base" \
              -f head=robot/repin-base -f base=main -F body=@"$RUNNER_TEMP/body.md"
          fi
```

Two things to know: a pull request opened with the workflow's own `GITHUB_TOKEN` does not start other workflows, so
`workstation-image` does not build it by itself (close and reopen the pull request, or give the job a GitHub App
token whose app may open pull requests); and the rule that `@claude` runs do not edit `.github/workflows/` stands, so
the file is added by the owner. For an exact version comparison of every package, add before `--write` a step that
pulls the new base and passes `--rpm-list` (6 GB; the build job's disk clean-up is then needed).

## Secure defaults (reviewed 21 December 2026)

Each row is a file in the image and a test; `test/purser-os-secure-defaults.test.ts` holds the review, the rows marked
with another test are held there too.

| Control | Default | Where | Only the ThinkPad shows |
|---|---|---|---|
| Firewall | Inbound dropped (firewalld zone `purser`, target DROP, DHCPv6 only); outbound per program for Purser's own (nftables) | `etc/firewalld/zones/purser.xml`, `workstation.nft` | that no other zone is active on Wi-Fi |
| SSH server | Off; the build fails if `sshd.service` is enabled; if turned on, keys and post-quantum key exchange only | Containerfile, `etc/ssh/sshd_config.d/05-purser-pq.conf` | |
| SELinux | Enforcing, targeted policy, and domains of our own for nine services; **the build fails** unless `/etc/selinux/config` says enforcing and every Purser service has a domain or a written reason | Containerfile, `workstation/selinux/` | `getenforce` after boot |
| Kernel | `lockdown=integrity`, signed modules only, strict IOMMU from early boot, memory zeroed, `vsyscall=none`, `debugfs=off` | `usr/lib/bootc/kargs.d/10-purser-hardening.toml` (`test/purser-os-ws-hardening.test.ts`) | every Flatpak works under them |
| Sysctls and dumps | Kernel pointers hidden, unprivileged BPF off, no core dumps (sysctl to `/bin/false`, and systemd-coredump keeps none) | `usr/lib/sysctl.d/90-purser-workstation.conf`, `usr/lib/systemd/coredump.conf.d/50-purser.conf` | |
| sudo | Password again after 5 idle minutes and per terminal, each command in its own pty, 3 tries, no length shown, `/var/log/sudo.log`; the build fails unless sudoers parses with it (`visudo -c`), so `sudo bootc upgrade` keeps working | `etc/sudoers.d/50-purser` | |
| USB | USBGuard from first boot: a keyboard that is also storage or radio refused; new devices one by one | `etc/usbguard/rules.d/10-purser-base.conf` | the X1's internal devices report hardwired |
| Firmware | fwupd in the image (required), its metadata refresh timer on; LVFS signatures checked by fwupd | Containerfile | the X1's firmware in fwupd |
| Updates | Staged every 6 hours, applied at a restart the person chooses, signed images only, rollback behind the PIN and key | `purser-update-stage.{service,timer}`, `etc/containers/policy.json` | |
| Screen lock | 10 idle minutes, at once, cannot be switched off; removing the security key locks; unlock needs the key | `etc/dconf/db/local.d/`, `90-purser-lock-on-key-removal.rules` | GNOME's unlock with the key |
| Disk and swap | The disk is LUKS2 from the installer; swap is zram (compressed RAM, never written to disk; Fedora's default) and the image adds no disk swap, so nothing in memory reaches the disk unencrypted | Fedora's installer, `zram-generator` | the TPM-bound unlock (purser-seal) |
| Crypto | TLS prefers ML-KEM hybrids system-wide; SSH client offers only post-quantum key exchange | `PURSER-PQ.pmod`, `05-purser-pq.conf` (`test/pq-os-transport.test.ts`) | |

**Not automatic, on purpose: rollback after a failed update.** A machine that rolls itself back can be made to boot an
older image with known holes by whoever can make a check fail. After the first boot of a new image `purser doctor`
runs, and a red result offers the rollback, through the gate (PIN and key), bound to the previous deployment's digest
(`src/updates.ts`).

## What is still open for a daily-driver pilot

From the roadmap and the design pages, the items that matter for the owner using this machine every day, in order.

| # | Open item | Kind | Where |
|---|---|---|---|
| 1 | The weekly re-pin workflow (the YAML above) and a scheduled rebuild (ROADMAP #764) | Owner: one workflow file each | above |
| 2 | Boot the published image on the X1 and tick the "only the ThinkPad" column: SELinux enforcing, USBGuard's hardwired devices, the key unlock, the Plymouth prompt, the 120 Hz panel | Owner, on the laptop | this page, [purser-os-workstation.md](purser-os-workstation.md#checked-here-and-not) |
| 3 | The support period and its end date (the statement above) | Owner decision | above; `docs/compliance/cra.md`, "What is missing" |
| 4 | Enrol the Purser Key for unlock (`run0 purser-unlock-enrol <you>`) so `nouserok` no longer lets a password alone unlock | Owner, on the laptop | [purser-key.md](purser-key.md) |
| 5 | Health checks after an update that offer the rollback in Updates (exists in `purser doctor`; the Updates button is UI work) | Code | ROADMAP #756 |
| 6 | Show the SBOM and the signature details in Updates | Code | ROADMAP #757, #766 |
| 7 | Sealed images (composefs, a signed UKI) when bootc's composefs backend is stable | Upstream | [purser-os-workstation.md](purser-os-workstation.md#next) |
| 8 | `run0` instead of sudo, and fewer setuid programs | Code, after testing on the laptop | ROADMAP #795 |
| 9 | N2 inside the vault image | Code | [purser-os-workstation.md](purser-os-workstation.md#next) |
