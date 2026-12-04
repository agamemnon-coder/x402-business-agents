# Purser OS: the Purser Security appliance

**Purser OS** is an immutable, reproducible operating system for one machine: the owner's ThinkPad X1 Carbon Gen 12 (Intel Core Ultra 5,
Meteor Lake, 32 GB), dedicated to Purser Security. It runs the approver's browser with the Purser PQ authenticator, the
TPM-held ML-DSA key host, notary N2 and the witness, the security checks, and optionally the local AI reader on the NPU
and the CVP research sandbox. Test money only: no live key, no production endpoint, no real account number is in it.

| Read | For |
|---|---|
| [INSTALL.md](INSTALL.md) | The owner's steps: back up, firmware settings, build, install (dedicated or dual-boot), first boot, checks |
| [KEYS.md](KEYS.md) | The key ceremony on the offline machine, the backups (`npm run key-split`), Secure Boot enrolment |
| [SUPPLY-CHAIN.md](SUPPLY-CHAIN.md) | What is pinned and how, reproducibility (and what still differs), the SBOM, the signatures |
| [CONTRACT.md](CONTRACT.md) | What the image expects from `node-linux/`, `pq-authenticator/` and the Security agent |
| [research-sandbox/](research-sandbox/README.md) | The CVP research sandbox (opt-in profile) |
| [workstation/](workstation/README.md) | **Purser OS Workstation**: the ThinkPad as a daily desktop (Fedora bootc, GNOME), with the Purser Vault (N2 and the CFO's key) in a Firecracker microVM beside it; [docs/security/purser-os-workstation.md](../docs/security/purser-os-workstation.md), install: [INSTALL.md part W](INSTALL.md#part-w-purser-os-workstation) |
| [docs/security/purser-os.md](../docs/security/purser-os.md) | The boot splash, the home screen, Settings (what each writes, what loosening needs), the firewall and the other defences |
| [docs/security/appliance.md](../docs/security/appliance.md) | The threat model: what each mechanism stops, and what it does not |

## What it is

```
 ESP (vfat, label purser-esp)     systemd-boot + signed UKIs (A and B), each with a signed PCR 11 policy
 usr A   erofs + verity + sig     the whole OS, read-only; every block checked against a root hash signed by the owner
 usr B   (empty until updated)    the next version, written by systemd-sysupdate; boot counting falls back on failure
 root    LUKS2 (TPM2 + PIN)       the only writable state: /etc, /var, /home; made on the first boot, in the initrd
```

- **Read-only, verified OS.** `/usr` is an erofs image under dm-verity; its root hash is signed (PKCS#7, the owner's
  verity key) and the initrd refuses an unsigned one (`systemd.image_policy=usr=signed`).
- **Signed boot.** systemd-boot and the UKI (kernel, initrd, command line, os-release, PCR signature) are signed with
  the owner's own Secure Boot db key. The command line cannot be edited.
- **Measured boot, signed policy.** ukify/systemd-measure sign the expected PCR 11 values of each UKI (and each boot
  phase); the disk key is sealed to "any UKI the owner signed", plus a PIN, plus PCR 7 in dedicated mode.
- **TPM2 + PIN disk encryption**, optional FIDO2 (YubiKey), a recovery key split 2-of-3 with `npm run key-split`.
- **A/B updates, signature-verified, no rollback.** `purser-update` checks an SLH-DSA-SHA2-192s signature
  (post-quantum, FIPS 205) over the release's SHA256SUMS and every file's hash, and refuses any version older than the
  running one or than the highest this machine ever blessed (a version floor that only rises), before
  systemd-sysupdate writes the inactive slot; the firmware and the initrd then check the classical Secure Boot and
  verity signatures at boot. The new slot is on trial: `purser-health-check` must pass (N2's key unseals, the key host
  runs) or boot counting returns to the previous slot.
- **Notary N2 with no open port.** N2 dials out to N1 and answers over that link (TLS 1.3 with X25519MLKEM768, both
  ends proven by their pinned Ed25519 + ML-DSA-65 keys); its key is sealed by the TPM under the signed PCR 11 policy
  ([linux-node.md](../docs/security/linux-node.md#notary-n2-on-purser-os-the-outbound-dial-out-link)).
- **A branded, quiet boot**: the Plymouth theme `purser` from the initrd on (the Purser Security mark on navy, the disk
  PIN prompt in Dutch and English, the TPM, integrity and update states), then the login in the same palette.
- **The Purser OS shell** is the kiosk's home screen: a local web app on 127.0.0.1:8450 (strict CSP, no network of its
  own) with Home (the trust globe with live link state, the measured-boot tiles), Approvals, Notary N2, Updates, Keys,
  Activity and **Settings**: screen lock, USB, radios, network, time, updates, privacy, recovery, factory reset. Each
  setting writes real configuration; tightening is one click, **loosening needs the operator's PIN and a touch of their
  security key** and is logged, and a **security self-test** (the same checks as `purser-status --self-test`)
  ([purser-os.md](../docs/security/purser-os.md), with an end-to-end threat model and its residual risks).
- **A locked kiosk**: no devtools, downloads, printing, file dialogs, popups, clipboard reads or screen capture, two
  origins only, no VT switching, Ctrl+Alt+Del masked; the session ends on idle, when the security key is pulled, and
  before every sleep; no Thunderbolt authorisation daemon.
- **`purser-status`** shows, read-only: Secure Boot, the PCR 11 policy, the TPM type, N2's sealed key and link, the
  version floor and boot counting, lockdown, the hardened command line and sysctl set, USBGuard, SSH, audit, auto-lock,
  the sealed journal, NTS time, the kiosk's egress, and one boot-integrity line.
- **No package manager** on the running system; **nftables default deny** in every direction, outbound a per-service
  allowlist (N2 to N1:7443, the kiosk to the Purser Cloud host through a filtering proxy, chrony to its NTS servers,
  the update check to the release host, DNS over TLS from the local resolver alone); **WireGuard with a
  Rosenpass post-quantum PSK** to notary N1; **no sshd** by default (a `remote-admin` profile adds one, tunnel-only,
  FIDO2-only, `mlkem768x25519-sha256`); the journal with kernel audit records forwarded to the Purser Security agent;
  **fwupd** for firmware (offline cabinet files).

## Why mkosi and not bootc

Both build an image-based Fedora. The requirements decided it: a read-only `/usr` under **dm-verity with a signed root
hash**, **signed UKIs with systemd-boot**, a **signed PCR 11 policy**, **TPM2-bound LUKS2**, **A/B updates** and no
package manager on the device.

| Requirement | mkosi (v27.1) | Fedora bootc |
|---|---|---|
| dm-verity `/usr`, signed root hash | Built in: repart `Verity=data/hash/signature`, mkosi `Verity=signed` | Not with the default ostree backend; the composefs backend (fs-verity + a sealed UKI) is documented as **experimental, "not yet suitable for production use"**, on-disk formats subject to change |
| Signed UKI + systemd-boot | `Bootloader=systemd-boot`, `SecureBoot=yes` | Only in the experimental sealed-image mode; default is GRUB via shim |
| Signed PCR 11 policy | `SignExpectedPcr=yes` (systemd-measure via ukify), `SignInitrdPCRs=` | Not part of the default flow |
| A/B atomic update | systemd-sysupdate, partitions, boot counting | ostree deployments (atomic, but not partition A/B, not verity-backed by default) |
| No package manager on the device | `RemovePackages=`, `CleanPackageMetadata=` | rpm-ostree/bootc stays on the device by design |
| Reference design | systemd's own ParticleOS uses exactly this: verity-signed `/usr`, signed UKIs and PCR policies, sysupdate | Sealed Fedora Atomic Desktop images exist as test builds, not signed with Fedora's keys |

bootc's strength (OCI registries, container tooling for the build) matters less for one owner-built machine than
verified boot does. If bootc's composefs backend becomes stable, the decision should be looked at again.

Sources (read 4 December 2026): mkosi v27.1's own manual (`mkosi.1.md` in the installed package: `Verity=`,
`SignExpectedPcr=`, `SignInitrdPCRs=`, `SecureBoot=`, `UnifiedKernelImages=`, `SplitArtifacts=`, `Seed=`,
`SourceDateEpoch=`, `SysupdateDirectory=`); [systemd/particleos](https://github.com/systemd/particleos) (commit
d58b79c, 25 Nov 2026); [bootc composefs backend](https://bootc-dev.github.io/bootc/experimental-composefs.html) and
[bootc-sealed-images(7)](https://www.mankier.com/7/bootc-sealed-images); [Sealed Fedora Atomic Desktop bootable
container images](https://discussion.fedoraproject.org/t/sealed-fedora-atomic-desktop-bootable-container-images/191834);
[systemd-sysupdate(8)](https://www.freedesktop.org/software/systemd/man/latest/systemd-sysupdate.html),
[ukify(1)](https://www.freedesktop.org/software/systemd/man/latest/ukify.html),
[systemd-measure(1)](https://www.freedesktop.org/software/systemd/man/latest/systemd-measure.html),
[systemd-cryptenroll(1)](https://www.freedesktop.org/software/systemd/man/latest/systemd-cryptenroll.html), the
[Discoverable Partitions Specification](https://uapi-group.org/specifications/specs/discoverable_partitions_specification/).

## Why Fedora 45

Fedora 45 (GA compose `Fedora-45-20261028.1`) ships Linux 7.2 at release and 7.3 in the pinned updates compose, systemd
262 (`root=dissect`, `mount.usr=dissect`, signed initrd PCR policies), OpenSSL 4.0 (SLH-DSA and ML-DSA for the update
check), OpenSSH 10.5 (`mlkem768x25519-sha256` by default) and `intel-npu-driver` for the Meteor Lake NPU. Meteor Lake's
CPU, Arc graphics (i915/xe), NPU (in-tree `intel_vpu`), audio (SOF) and Wi-Fi are all upstream. Package versions above
are from the pinned composes' metadata.

## Layout of this directory

| Path | What |
|---|---|
| `mkosi.conf`, `mkosi.profiles/`, `mkosi.uki-profiles/` | The image (profiles: `research-sandbox`, `ai-reader`, `remote-admin`; the signed factory-reset UKI profile) |
| `mkosi.repart/` | The build's partitions: ESP, usr, usr-verity, usr-verity-sig |
| `mkosi.extra/usr/lib/repart.d/` | The device's layout at first boot: slot B, the encrypted root |
| `mkosi.extra/usr/lib/sysupdate.d/` | The A/B update transfers (from `purser-update`'s verified staging copy) |
| `mkosi.extra/usr/libexec/purser/` | `purser-firstboot`, `purser-boot-check`, `purser-health-check`, `purser-update`, `purser-update-verify`, `purser-tunnel` |
| `mkosi.extra/usr/bin/purser-status` | The read-only measured-boot status |
| `shell/` | The Purser OS shell (home screen), `purser-settingsd`, the egress proxy, the update check (TypeScript, bundled by `prepare-artifacts.sh`) |
| `mkosi.extra/usr/share/plymouth/`, `mkosi.initrd.conf/` | The boot splash (theme `purser`) and its place in the initrd |
| `branding/` | `render.ts` (the splash's images and the screenshots in `branding/screens/`), `sample.ts` (the labelled sample data) |
| `mkosi.build.chroot`, `mkosi.postinst.chroot`, `mkosi.finalize` | Components into the image; the SLH-DSA known-answer check; the factory `/etc` |
| `pins/` | Every pinned input (`inputs.env`), Fedora's key, the SLH-DSA known answer |
| `scripts/` | `build.sh`, `verify-pins.sh`, `fetch-inputs.sh`, `sbom.sh`, `sign-release.sh`, `repro-check.sh`, `make-sb-auth.sh`, `install.sh`, `brand-os-release.sh` |

## Checked here, and not

Checked on 4 December 2026 in a container without KVM or the owner's keys: `mkosi summary` with every profile, the
VM image's `mkosi summary`, `shellcheck` on every script, `systemd-analyze verify` on every unit (against a staging root),
`nft -c` on the ruleset with and without the `remote-admin` rule, the pin check against kojipkgs (both repomd.xml SHA-256
and the key fingerprint hold), the Firecracker release hash, the SLH-DSA tests and the sandbox tests (vitest), and an
esbuild bundle of the sandbox tools. **Not done here:** an image build, a boot, a reproducibility comparison, the
OpenSSL SLH-DSA check (it runs inside the image build, against the image's own OpenSSL 4.0). Those are the owner's first
build (INSTALL.md, part B).

Added on branch `purser-os` (4 December 2026), checked the same way: `check-components.sh` passes on the tree;
`node-linux/install.sh` into a stand-in image root (cargo faked, the notary and witness bundles real); N2's sealing
with `systemd-creds` faked; the notary link over real TLS 1.3 with X25519MLKEM768 on loopback, its refusals and a
reconnect; `purser-update-verify`'s refusals with real SLH-DSA signatures; the health check and `purser-status` with
stub commands; `systemd-analyze security --offline` on N2's unit (0.9); `nft -c` on the ruleset; shellcheck on every
changed script (test/purser-os.test.ts, test/notary-dialout.test.ts). **Only on the ThinkPad:** the TPM seal and unseal
of N2's key under the signed PCR 11 policy, the link through the home router, the A/B fallback, the boot menu's name,
and that zenity and pinentry-gnome3 show over Chromium in cage.

Added on branch `purser-os-ui` (4 December 2026), checked the same way (test/purser-os-shell.test.ts, details in
[purser-os.md](../docs/security/purser-os.md#checked-here-and-not)): the shell, settingsd and the egress proxy; every
setting's files and every loosening's refusal; the splash's files; one test per firewall rule and `nft -c`; the new
`purser-status` lines. **Only on the ThinkPad:** the splash and the PIN prompt in the initrd, Chromium's idle lock in
cage, the security keys, NTS and DNS over TLS through the tunnel, the factory reset.
