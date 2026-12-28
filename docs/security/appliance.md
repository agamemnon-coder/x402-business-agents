# The Purser Security appliance: threat model

The appliance is one ThinkPad X1 Carbon Gen 12 given over to Purser Security: the approver's browser with the Purser PQ
authenticator, the TPM-held ML-DSA-65 key host, notary N2 and the witness, Purser's own security checks, and optionally
the local AI reader and the CVP research sandbox ([research-sandbox.md](research-sandbox.md)). Its operating system is
an immutable, signed image built with mkosi ([appliance/README.md](../../appliance/README.md), which also says why
mkosi and not bootc). Test money only: nothing on it moves real money, and no live key or production endpoint is in it.

This page says what each mechanism stops and what it does not. **Written down, not yet run**: as of 4 December 2026 no
image has been built or booted (the build needs the owner's keys and a machine with KVM); what was checked is listed
at the end of [appliance/README.md](../../appliance/README.md#checked-here-and-not).

## What is worth attacking

| Asset | Where | Why it matters |
|---|---|---|
| The approver's ML-DSA-65 key | sealed by the TPM, used by the key host (`node-linux/pq-key-host`) | It co-signs approvals beside the passkey |
| Notary N2's key | two `systemd-creds` credentials sealed to the TPM 2.0 + host key under the signed PCR 11 policy (+ PCR 7 dedicated), on the encrypted state partition | One of the quorum's three notaries |
| What the approver sees | Chromium + the PQ authenticator | An approval is only as good as the screen it was given on |
| The research sandbox's transcripts and the API key | encrypted state partition; a TPM-bound credential | CVP obligations: retention, no key leakage |
| The image itself | the disk, the update stick, the build machine | Whoever changes it owns everything above |

## The attackers and what stops them

### Theft (the laptop is taken, powered off)

| Mechanism | Stops | Does not stop |
|---|---|---|
| LUKS2 on the only writable partition, key sealed by the TPM to a signed PCR 11 policy (+ PCR 7 in dedicated mode) **and a PIN** | Reading the disk elsewhere; booting another OS to read it; the TPM's dictionary-attack lockout limits PIN guessing | A thief who also learned the PIN (shoulder-surfing, a camera, a keylogger) and has the laptop |
| Supervisor password, Boot Order Lock, Bottom Cover Tamper Detection | Changing boot settings, booting a stick, opening the cover without the firmware noticing | Firmware-level attacks on the flash chip itself (an attacker with a clip and hours) |
| No hibernation, no disk swap (zram only) | The disk key in a hibernation image | Memory attacks on a running or suspended machine (below) |
| FIDO2 as a second unlock, the recovery key split 2-of-3 | Losing the PIN or the TPM does not lose the data | |

**Suspend vs power off.** A suspended (s2idle) laptop keeps the disk key in RAM. Kernel DMA Protection (the IOMMU, on
by firmware setting and `iommu=force`) stops the usual DMA attacks over Thunderbolt, and `lockdown=confidentiality`
stops reading kernel memory from user space, but a powered, suspended machine is still a target for cold-boot and
hardware memory attacks. **Shut it down** when it is out of your sight.

### Evil maid (repeated physical access while you are away)

| Mechanism | Stops | Does not stop |
|---|---|---|
| Secure Boot with **the owner's own keys** (PK, KEK, db made offline); systemd-boot and every UKI signed | A changed boot loader, kernel, initrd or command line runs no code (the firmware refuses it) | A firmware implant below Secure Boot (a reflashed SPI chip); a hardware keylogger in the keyboard cable path |
| Signed PCR 11 policy + PIN | A boot chain that is not a UKI the owner signed cannot unseal the disk key even if it ran | A **genuine but older** UKI the owner once signed: signed policies do not expire (see "Known limits"; the gate in the initrd stops one below the TPM's security version) |
| `/usr` under dm-verity with a signed root hash; the image policy refuses an unsigned `/usr` | Changing any byte of the OS on disk | Changes to `/etc` and `/var` on the encrypted partition by someone who already has root on the running system |
| Bottom cover tamper detection, Supervisor password | Opening the machine to attach something unnoticed | An attacker who also has the Supervisor password |

A **fake PIN prompt** (an evil maid boots her own OS that looks like ours to capture the PIN) is the classic attack on
TPM+PIN. With the owner's own Secure Boot keys and the Microsoft third-party CA removed, her OS does not start at all;
in dual-boot mode (Microsoft's Windows CA kept) she would need a Windows-signed boot loader to show it, and the PIN
alone still opens nothing without this machine's TPM in our boot chain. Look at the screen you type the PIN into: it
is systemd's prompt, on the Purser image, after the Lenovo logo.

### Remote compromise (the network, the browser, untrusted content, a model)

| Mechanism | Stops | Does not stop |
|---|---|---|
| nftables **default deny** in, out and forward; out only DHCP and WireGuard/Rosenpass to N1 outside the tunnel, and inside it a **per-service allowlist** by the socket's user: the kiosk only through `purser-egress` to the one Purser Cloud host, chrony only to its NTS servers, DNS over TLS from the local resolver alone, the update check only to the release host ([purser-os.md](purser-os.md#network-default-deny-per-service-allowlists)) | Scanning and reaching the machine from the local network; exfiltration to arbitrary hosts; DNS leaks and rebinding (private answers are refused) | A compromise of the one allowed host; root on the machine (it can change the rules until the next boot) |
| WireGuard with a **Rosenpass** post-quantum PSK | Interception and, for recorded traffic, later decryption by a quantum computer (harvest now, decrypt later) | A compromise of N1 itself |
| Notary N2's **outbound link** to N1: no listening socket (`SocketBindDeny=any`, no input rule), TLS 1.3 with X25519MLKEM768 only, both ends proven by pinned Ed25519 + ML-DSA-65 keys over the TLS exporter, increasing request ids, zod-parsed frames | Reaching N2 from the internet or the home network; a man in the middle; a replayed handshake or request; a classical-only downgrade | N1 (the hub) delaying or dropping N2's answers (it cannot forge them: Purser checks N2's pinned key); the hub reading what it relays until end-to-end encryption to N2 exists |
| Chromium policy: only the Purser OS shell and the one Purser Cloud host, every request through the filtering proxy, only the PQ authenticator (force-installed), only its native-messaging host, no downloads, no devtools; it locks after inactivity and when the security key is pulled | Phishing pages, malicious extensions, drive-by downloads, other programs posing as the key host | A browser zero-day on a Purser origin |
| No sshd by default; no package manager; read-only `/usr`; kernel lockdown; module signatures enforced; Bluetooth, FireWire, Thunderbolt networking not loadable; sysctl hardening; usbguard | Most ways in, and most ways to persist after a compromise (nothing can be installed into `/usr`, an update needs an SLH-DSA-signed release) | Root persistence in `/etc` or `/var` after a successful exploit; it is cleared only by a factory reset |
| Audit rules locked at boot (`-e 2`), journal forwarded to the Purser Security agent | An intruder erasing the record of what was done before forwarding | An intruder who stops forwarding first (the agent should alert on silence) |
| The research sandbox: no network device in the VM, a key-injecting proxy, a scope monitor | A model reaching anything but the Anthropic API, or seeing the API key ([research-sandbox.md](research-sandbox.md)) | A VM escape through a KVM or Firecracker vulnerability (the jailer and seccomp narrow it) |

**Why no sshd by default.** The appliance is used at its own keyboard; every remote way in is attack surface that
default-deny then has to defend. The `remote-admin` profile adds OpenSSH 10.5 listening on the tunnel address only, for
the operator only, with a FIDO2 key only (touch and its PIN), and only post-quantum hybrid key exchange
(`mlkem768x25519-sha256`, `sntrup761x25519-sha512`). Build it in only when remote administration is worth that surface.

**The certificate that ends by itself** (P06-029). The machine keeps no list of keys that may log in. The owner's CA, a
second FIDO2 key, signs a certificate over the operator's key for one working session, an hour unless you ask for more:
`appliance/scripts/ssh-certificate.sh purser-ssh-ca ~/.ssh/id_ed25519_sk.pub 2`. sshd checks the signature against
`/etc/purser/ssh-user-ca.pub`, which you put there once at the console, and `purser-ssh-principals` refuses any
certificate made for more than eight hours or without an end. A lost laptop or key is out by itself the same day. Without
the CA file nobody logs in remotely; the console always works. Checked with OpenSSH 10.6 from Fedora 45: the file is
read, and with software keys in place of the FIDO2 ones a one-hour certificate got in while a two-day one, an endless one,
an ended one, another CA's and another name's did not.

### Supply chain (the image, the build, the keys, the firmware)

| Mechanism | Stops | Does not stop |
|---|---|---|
| Every input pinned: two frozen Fedora composes by `repomd.xml` SHA-256, Fedora's key fingerprint, the resolved package set (`packages.lock`), commits and hashes for everything else ([SUPPLY-CHAIN.md](../../appliance/SUPPLY-CHAIN.md)) | A mirror or a moving repository changing what goes into the image | A malicious package Fedora itself signed into those composes |
| An SLH-DSA-SHA2-192s signature over `SHA256SUMS`, made offline, checked before install and before every update | A changed or substituted image on the stick or the build machine's output; downgrades through `purser-update` | A build machine compromised before signing (the owner signs what it built): `repro-check.sh` on a second machine is the answer |
| The image's own OpenSSL must pass the SLH-DSA known answer at build time | An image that could not check its own updates | |
| SBOM (CycloneDX) of the installed packages, signed with the image | Not knowing what is inside | Known vulnerabilities (a separate, online scan) |
| Keys made offline, split 2-of-3, build keys optionally on a hardware token | One stolen stick or one custodian giving away a key | Two custodians colluding; malware on the offline machine during the ceremony |
| fwupd with signed cabinets from LVFS, Secure Rollback Prevention | Unsigned or downgraded firmware | Vulnerabilities in Lenovo's or Intel's firmware (CSME, the embedded controller) |

## Post-quantum: which layers are, and which are not

| Layer | Algorithm | Quantum-safe? |
|---|---|---|
| Release signature over the image | SLH-DSA-SHA2-192s (FIPS 205) | Yes (hash-based) |
| The approver's co-signature | ML-DSA-65 (FIPS 204), TPM-sealed seed | Yes |
| Tunnel to N1 | WireGuard (X25519) + Rosenpass PSK (Classic McEliece + ML-KEM) | Yes for confidentiality, as long as Rosenpass runs |
| N2's link to N1 | TLS 1.3 X25519MLKEM768; Ed25519 + ML-DSA-65 over the exporter | Yes: hybrid key exchange and hybrid authentication |
| SSH (remote-admin profile) | mlkem768x25519-sha256 | Yes for key exchange |
| Secure Boot, the PCR policy, the verity signature | RSA-2048 / RSA-3072 | **No.** Firmware and TPMs verify only classical signatures today. A quantum attacker could forge them; the SLH-DSA check before install and update narrows the window to an attacker who can also write the disk directly. |
| Disk encryption | AES-256-XTS (LUKS2), the TPM's sealing (symmetric) | Symmetric: Grover's algorithm halves the margin; 256-bit keys keep 128 |

## Dual-boot: what it costs

The owner may keep Windows for daily use and run the appliance from its own partitions (`install.sh --mode dual-boot`).
It works, and it is weaker than a dedicated machine. Use it as a transition; **the dedicated mode is the end state.**

1. **Secure Boot keeps Microsoft's Windows CA.** db holds the owner's db certificate **and** the factory entries Windows
   needs; KEK keeps Microsoft's KEK so Windows Update can still deliver dbx revocations (`make-sb-auth.sh --mode
   dual-boot`, the equivalent of `sbctl enroll-keys --microsoft`, [sbctl](https://github.com/Foxboron/sbctl)). The
   appliance's UKIs are signed with the owner's db key either way. Turn "Allow Microsoft 3rd Party UEFI CA" off unless
   an option ROM needs it: that CA is what lets other vendors' shim boot loaders start.
2. **A separate ESP.** The installer gives the appliance its own ESP (label `purser-esp`), and systemd-boot, the UKIs
   and the image filter use only that one; the X1's firmware boots an entry from any ESP. Windows's ESP is not touched.
   An administrator on Windows can still write to **any** partition, ours included: it can delete or corrupt the
   appliance's ESP, UKIs or `/usr`. What it cannot do is make the appliance run its code or give it the disk key: a
   changed UKI fails Secure Boot, a changed `/usr` fails verity, and a boot chain that is not an owner-signed UKI does
   not satisfy the signed PCR 11 policy, so the TPM does not unseal. Tampering becomes **denial of service, not a key
   compromise**. The same holds for the Windows side's malware.
3. **Two encrypted systems, each sealed to its own boot path.** BitLocker (TPM+PIN) protects Windows; LUKS2 (TPM2+PIN)
   protects the appliance's state partition. Windows cannot read the LUKS2 partition (no key) and cannot unseal its key:
   the TPM releases it only under the appliance's signed PCR 11 policy, which Windows' boot never produces. In dual-boot
   mode the appliance is **not** bound to PCR 7, because Windows Update changes dbx (and so PCR 7) on its own schedule;
   binding to it would lock the appliance out after a Windows update. The signed PCR 11 policy and the PIN remain.
4. **Availability of notary N2.** While the laptop runs Windows (or is off), N2 does not answer. The notary quorum must
   then rely on **N1 (the VPS) and N3 (the recovery notary)**: approvals continue as long as those two do, and a third
   failure at that time stops them. The command centre's notary status shows N2 as unreachable with the time it was
   last seen (the heartbeat of the witness, CONTRACT.md §3); that is expected in Windows, and it should never be read as
   "N2 is fine". This is the main operational reason to move to the dedicated mode.
5. **The CVP research sandbox runs only in the appliance**, never in Windows: the isolation, the proxy, the key's
   TPM-bound credential and the retained logs exist only there ([research-sandbox.md](research-sandbox.md)).
6. **The shared machine is the risk.** Malware on Windows shares the hardware, the firmware, the TPM and the keyboard
   with the appliance: it can try to attack the firmware, sniff a USB keyboard's PIN if it can install a device, or
   wipe the appliance. The dedicated mode removes all of that; the dual-boot mode only keeps it from turning into a
   compromise of the appliance's keys.

## Known limits (said plainly)

- **Signed PCR policies do not expire.** Any UKI the owner ever signed with the current `pcr` key unseals the disk.
  An attacker who kept an old, vulnerable signed image could boot it. What stands against it: `purser-update` refuses
  to install anything below the highest version the machine ever blessed, `purser-health-check` refuses to bless an
  older slot booted by hand, and the **security version** is held outside the disk. Blessing a release sets its number
  in the TPM (NV index `0x1500102`, type "bits": the TPM only adds bits, and wiping the disk does not reach it). Every
  image, inside its signed initrd, asks the TPM before the disk key is unsealed (`purser-svn gate`): an image below it
  says so and turns the machine off, also when it was once blessed. `purser-update-verify` asks the same before it
  writes anything.
  **Raise `appliance/security-version` in every release that fixes a security hole** (1 to 64); without that the old
  image stays good. What it does not stop: root on the running system can remove the TPM's index, and an image with a
  hole in the kernel or initrd itself, before the gate runs. For those: revoke the old UKIs' hashes in dbx (KEYS.md, part 7), or install afresh with
  a new `pcr` key. `purser-disk-key` can move a disk to a new `pcr` key without that, but notary N2's key and the approver's
  passkey do not move with it yet, so an update with another key is refused where they are. Checked against a software TPM
  (`test/purser-os-svn.test.ts`), not yet on the laptop's own.
- **Firmware TPM or discrete TPM.** `purser-firstboot` shows which one the machine has. A firmware TPM lives in Intel's
  CSME (its bugs are its bugs); a discrete TPM's bus can be sniffed with physical access (systemd uses encrypted TPM
  sessions against that). Either way the PIN is what stands between a thief and the key.
- **The Supervisor password** is a single point: whoever has it can reset Secure Boot to setup mode. It does not give
  them the disk key (the signed policy and the PIN still hold), but it gives them the boot chain.
- **Firmware and hardware.** Nothing here defends against a malicious or vulnerable firmware below Secure Boot, the
  embedded controller, or a hardware implant.
- **Root on the running system** can change `/etc` and `/var` and persist until a factory reset; it cannot change `/usr`
  or the boot chain without the owner's keys.
- **One approver at one screen.** The appliance makes the approver's screen and key hard to subvert; it does not make
  the approver right.

## Sources

- mkosi v27.1 manual (`mkosi.1.md` in the package) and [systemd/particleos](https://github.com/systemd/particleos)
- [systemd-cryptenroll(1)](https://www.freedesktop.org/software/systemd/man/latest/systemd-cryptenroll.html):
  `--tpm2-with-pin`, `--tpm2-public-key`, `--tpm2-public-key-pcrs`, `--fido2-device`, `--recovery-key`
- [systemd-measure(1)](https://www.freedesktop.org/software/systemd/man/latest/systemd-measure.html),
  [ukify(1)](https://www.freedesktop.org/software/systemd/man/latest/ukify.html),
  [systemd-stub(7)](https://www.freedesktop.org/software/systemd/man/latest/systemd-stub.html) (PCR 11, `.pcrsig`)
- [systemd-sysupdate(8)](https://www.freedesktop.org/software/systemd/man/latest/systemd-sysupdate.html),
  [sysupdate.d(5)](https://www.freedesktop.org/software/systemd/man/latest/sysupdate.d.html),
  [Automatic Boot Assessment](https://systemd.io/AUTOMATIC_BOOT_ASSESSMENT/)
- [systemd-boot(7)](https://www.freedesktop.org/software/systemd/man/latest/systemd-boot.html) (`secure-boot-enroll`)
- [sbctl](https://github.com/Foxboron/sbctl) (`enroll-keys --microsoft`, `--tpm-eventlog`)
- [Rosenpass](https://rosenpass.eu/) and `rp(1)` at the pinned commit; [OpenSSH 10.0 release notes](https://www.openssh.com/txt/release-10.0)
  (mlkem768x25519-sha256 the default)
- [RFC 9909](https://www.rfc-editor.org/rfc/rfc9909.html) (SLH-DSA in X.509), FIPS 204 and 205
- [Firecracker](https://github.com/firecracker-microvm/firecracker) v1.18.0 and its jailer
