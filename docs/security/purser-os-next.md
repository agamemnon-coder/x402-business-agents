# Purser OS: the next ten improvements, ranked

Written after Purser OS v2 (branch `purser-os-v2`, 4 December 2026), critically. Ranked by how much each removes a
risk that is real for this appliance (the CFO's approvals, notary N2's co-signature, a ThinkPad that travels), against
what it costs. What v2 does is in [purser-os.md](purser-os.md); its residual risks are in "Threats, end to end" there.
Test money only. Status after the hardening branch (`purser-os-hardening`, [purser-os-hardening.md](purser-os-hardening.md)):
#2 is partly done (auto reboot after 18 h locked clears keys from RAM; power-off on lid close is still a setting, not the
default), **#3 is built** (TPM quote verifier, AK bound to the EK, the policy N1 checks; the N1 handshake wiring is a
follow-up), **#4's expiring "latest" metadata is built** (TUF-style timestamp; the HSS ceremony and the appliance release
workflow remain), **#7 has its script and CI job** (no comparison has run yet), **#8 is partly done** (the fwupd HSI
firmware panel and offline cabinet installs; not yet in the attestation), #9 is still open (a systemd-only userns policy
stands in), and #10 is met the other way round: untrusted files now open in a Firecracker DisposableVM. The rest below
is not built. After the upgrade of 5 December 2026 (branch `claude/purser-os-upgrade`): #5 has a stopgap until the
key arrives (a provisional PIN + phone TOTP factor that fails closed, purser-os.md); on the Workstation, kernel
lockdown (`integrity`), the sysctls, USBGuard's base policy, auditd rules for the vault and the keys, the screen lock
with the key, AIDE and ostree integrity and the tamper seal are in the image (purser-os-workstation.md, "More
hardening"), and the owner's own uptime monitor watches Purser's hosts, the N1 link and the vault from the laptop.

| # | Improvement | Why it ranks here | Cost |
|---|---|---|---|
| 1 | **A trusted display for approvals: the key host's own window, not the page** | The largest residual risk in purser-os.md is "a convincing fake page inside Purser Cloud's own origin": the person must compare the PQ key host's window with what they meant to approve. Today that window is drawn by the same compositor session as the kiosk. Give the key host a surface the kiosk cannot draw over or imitate (a compositor-owned layer with a fixed, unforgeable frame, or the terms on the Purser Key's own screen), showing the amount, payee and SHA-256 it recomputed. This is what makes "the CFO signs the exact terms" true for a human, not only for the signature | Medium (compositor work, or hardware) |
| 2 | **Power off when the lid closes, by default** | A stolen laptop is the likeliest physical threat, and suspended it holds the disk key in RAM (cold boot, DMA before the IOMMU is up). Power off is one click today; make it the default and keep boot fast. The cost is usability only | Small |
| 3 | **Measured boot attestation that N1 checks before it accepts N2's co-signature** | Today "boot integrity verified" is N2's own word, shown on N2's own screen. A TPM quote of PCR 11 (the signed UKI) and PCR 7, checked by N1 against blessed image digests on every link handshake, lets N1 refuse a co-signature from a tampered N2, and lets Purser Cloud show "N2 attested" from outside. The globe's N2 node would then be green by someone else's check | Medium |
| 4 | **Finish the release path the Updates centre checks** | v2 requires five checks and refuses a release missing any; nothing published yet passes. Needed: the HSS key ceremony (KEYS.md) and its public key in the image, an appliance release workflow that attests the image's SHA256SUMS (release.yml attests the app's today), and signed, expiring "latest" metadata (a TUF-style timestamp) so a withheld update stops looking like "no update" (the freeze in purser-os.md) | Medium |
| 5 | **The settings PIN off the kiosk** | The operator's PIN is typed into the web shell and travels on loopback to settingsd; a kiosk compromise could read it (it would still need the key). Use the FIDO2 key's own user verification (its PIN on the token, `uv=true`) or a PIN dialog owned by settingsd's own surface, so no secret is ever typed into a browser | Small to medium |
| 6 | **A read-only device key for Purser Cloud's security endpoints** | `/v1/security/posture`, `/signals` and Sentinel Guard answer a signed-in owner's session only, so the Guard screen's Cloud column is refused today (it says so). A scoped, read-only, revocable device key (`security:read`, bound to this appliance, listed in the Cloud's key log) makes the Guard screen and the Sentinel widget work without a session token ever being on the device | Small (Cloud side) |
| 7 | **Reproducible image builds, checked by a second builder** | The image is pinned input by input, but nobody has rebuilt it independently and compared. Two builders, the same SHA256SUMS, recorded beside the release (as release-verify.yml does for the app's tarball): a compromised build machine then shows | Medium to large |
| 8 | **Firmware supply chain** | Secure Boot starts at the UEFI; below it the firmware is trusted blindly. fwupd offline from a stick with LVFS signature checks (jcat), the firmware's versions and the Supervisor password, Boot Order Lock and Tamper Detection settings read and shown by the self-test, and included in the attestation of #3 | Medium |
| 9 | **SELinux enforcing, with a real policy** | settingsd is root, confined by systemd's sandbox only (exposure 3.7); the browser and fetchd are unprivileged but share the kernel. A labelled erofs `/usr`, the targeted policy and a module for settingsd, the shell, fetchd and the browser would bound a bug in any of them by type, not by path lists. Ranked here because the systemd sandbox already does much of it, and a policy that has never run is a claim | Large |
| 10 | **The secure browser in a microVM, or not at all** | The browser's systemd sandbox keeps it from the keys, the notary and the shell, but shares the kernel with them: a browser exploit plus a kernel exploit reaches everything. Running it in Firecracker (as the research sandbox runs) puts a hypervisor between them. The honest alternative is to leave general browsing off this machine entirely, which is the default today | Medium |

Smaller items, not ranked: an online Rekor inclusion proof when the network allows (v2 checks the signed entry
timestamp offline); refreshing the pinned Sigstore trust root by signed update before the Fulcio CA's 2031 expiry; a
status source for N3 in the fleet view; the link reporting its round-trip time (the widget shows "not reported" until
it does); the Defense console's escape validation (`validation/escape-probe.md`) run in defense mode on the ThinkPad.
