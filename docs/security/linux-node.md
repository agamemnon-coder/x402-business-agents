# The Purser Security Node on Linux

> **First: never an employer's laptop.** This node holds the CFO's post-quantum passkey, a notary's keys and a witness's
> key. It must run on the owner's **own** machine. A laptop owned by an employer is out of the question: company IT
> policy (device management, monitoring, the right to wipe or inspect it) and intellectual-property terms would apply
> to Purser's keys and code. The machine here is the owner's own ThinkPad X1 Carbon Gen 12, wiped (Windows removed)
> and **dedicated to this node: nothing else runs on it**.

Test money only: Purser pays on the Airwallex sandbox and the Alta testnet. Nothing here adds a live key, a production
endpoint or a real account number, and no figure below comes from a run on the ThinkPad itself: every result quoted
was measured in this repository's build container with a software TPM, and says so.

## What the node does

1. **PQ key host** ([pq-key-host.md](pq-key-host.md)): the CFO's ML-DSA-65 passkey, its seed sealed by the TPM 2.0 to
   the boot state and a PIN (and optionally a YubiKey), behind Chrome native messaging. Every signature: one OS window
   showing what the host recomputed from the terms, one PIN.
2. **Notary N2 and a witness**: the approval notary (approval-notary branch, `notary/`) and the checkpoint witness
   (witness-ers branch, `witness-server/`) run here too, beside the owner's Windows VPS: two operating systems, two key
   stores. Their code is used unchanged; this node adds systemd sandboxing, keys as TPM-encrypted credentials, a
   default-deny firewall, and exposure only through WireGuard to the VPS, never an open port at home. The node can also
   hold, offline, the Shamir-split recovery notary key ([recovery-notary-key.md](../../node-linux/provision/recovery-notary-key.md)).
3. **Hardening and checks** of the ThinkPad itself (this document), verified read-only by
   [`node-linux/check.sh`](../../node-linux/check.sh).
4. Optional: a **local, offline AI security reader** (an open-weights model on the ThinkPad) that writes an advisory
   from the deterministic findings and the node's logs. Advisory only.

What the node does not do: it approves nothing by itself, holds no bank key, and runs no agent that pays. Above the
CFO's limit a payment still needs the CFO's passkey signature over the exact terms, checked by the server again before
any transfer.

## The machine: ThinkPad X1 Carbon Gen 12

From Lenovo's PSREF for the X1 Carbon Gen 12 (spec sheet dated May 06 2026) and its User Guide, opened 4 Dec 2026:

- **Processor**: Intel Core Ultra 5 (Series 1, Meteor Lake): 125U, 135U or 125H in this model. Intel's specification
  page for the Core Ultra 5 125U lists Intel Boot Guard, OS Guard, VT-d and Trusted Execution Technology as "Yes",
  **Total Memory Encryption - Multi Key: "No"**, vPro eligibility "Intel vPro Essentials", and an NPU ("Intel AI
  Boost", 11 TOPS, OpenVINO among its frameworks).
- **TPM**: PSREF, Security Chip: **"Discrete TPM 2.0, TCG certified, FIPS 140-2 certified"**. So the seal is done by a
  separate TPM chip, not by Intel PTT (a firmware TPM inside the CPU's management engine). `check.sh` reads the TPM's
  manufacturer: `INTC` would mean PTT is selected; anything else is the discrete chip. Keep the BIOS's Security Chip
  setting on the discrete TPM.
- **Microsoft Pluton**: the Gen 12 PSREF's security section does not list Pluton (nor do the Gen 13 and Gen 13 Aura
  Edition PSREFs, whose security chip is a discrete TPM 2.0, FIPS 140-3). This document found no Lenovo statement that
  Pluton is present on this model, and assumes it plays no part: the TPM in use is the discrete one.
- **What the discrete TPM means for the seal**: the sealed objects are bound to that chip (fixedTPM); its own
  dictionary-attack counter limits PIN guesses; the bus between CPU and TPM is an attack surface a firmware TPM does not
  have, which is why the unseal uses a salted session with response encryption and PolicyAuthValue (an HMAC, not the
  PIN in clear). FIPS 140-2 certification is Lenovo's statement about the chip; this repository did not examine the
  certificate.
- **Memory encryption (cold boot)**: the User Guide mentions a "Total Memory Encryption setting change in UEFI BIOS"
  (memory retraining). If the BIOS offers Total Memory Encryption, turn it on; `check.sh` reports what the CPU and the
  kernel say. Intel's page lists only TME-MK (No) for the 125U, so whether single-key TME is available on the owner's
  exact CPU is for the BIOS to show. Without it, cold-boot protection rests on the disk lock and powering off (not
  suspending) when the node is unattended.
- **Thunderbolt 4** on both USB-C ports (User Guide). DMA from a Thunderbolt or USB4 device is the classic way into a
  locked laptop; see "BIOS settings" and `check.sh`.
- **BIOS security** (PSREF): supervisor password, power-on password, system management password, NVMe password,
  certificate-based BIOS authentication, self-healing BIOS. The BIOS event log records "System Tamper" events (User
  Guide).

## Which Linux, and why: Fedora 45

**Fedora Linux 45 Workstation** (current: on 4 Dec 2026 Fedora's package site lists kernel-core 7.3.6 for Fedora 45 and
OpenSSH 10.6p1). Why Fedora:

- **A current kernel for Meteor Lake**: kernel 7.3.6 in Fedora 45 on 4 Dec 2026. The NPU's kernel driver is upstream
  (`intel_vpu`; Intel's linux-npu-driver README says the NPU is integrated "starting from Intel Core Ultra ... (formerly
  known as Meteor Lake)" and that the kernel driver uses the older name "Versatile Processing Unit"). Debian stable ships
  an older long-term kernel; this document did not check its exact version and does not recommend it for this hardware.
- **systemd's measured-boot tooling** (ukify, systemd-measure, systemd-cryptenroll with signed PCR policies,
  systemd-creds with TPM2), which this node relies on.
- **OpenSSH 10.6p1**: post-quantum key exchange (mlkem768x25519-sha256) is OpenSSH's default since 10.0.
- **dnf5-automatic** for unattended security updates; **fwupd** for firmware.

## Installing without a USB stick (and why to buy one)

The reliable path is a **USB stick** (8 GB or more): write the Fedora 45 Workstation image, verify its checksum file's
signature with Fedora's key, boot it (F12 boot menu), install. Buy one; it is also the recovery and offline-ceremony
medium later.

Without a stick: UEFI HTTP(S) boot of the Fedora netinstall image would avoid it, but this document found **no Lenovo
document describing HTTPS boot for the X1 Carbon Gen 12**: the one Lenovo HTTPS-boot paper the search turned up
(Lenovo Press LP1584) is about ThinkSystem servers, and the Gen 12 User Guide describes installing from a drive selected
in Startup > Boot. The model also has no Ethernet port. If the BIOS shows a network or HTTPS boot option, it may work
over a USB-C Ethernet adapter; it is untested here and not recommended as the only way in.

## BIOS settings (F1 at power-on)

In this order, before installing:

1. **Supervisor password** (strong, written down offline). Without it every setting below can be undone by anyone with
   the laptop. The User Guide warns there is no service procedure to remove a forgotten supervisor password.
2. **Security Chip**: enabled, the discrete TPM 2.0 (not Intel PTT). The attestation's EK root
   (`src/attest/deviceAttestation.ts`) is then the discrete chip's manufacturer's, read from its EK certificate at
   enrolment (`purser-attest enrol`), never Intel's.
3. **Secure Boot**: on. After the install, if the firmware offers it, put Secure Boot in **deployed mode**
   (`check.sh` reads the `DeployedMode` UEFI variable).
4. **Kernel DMA Protection / VT-d**: on. **Thunderbolt**: the highest security level the BIOS offers (user
   authorization or secure connect), and no "BIOS assist" or pre-boot PCIe tunnelling. Linux then reports
   `iommu_dma_protection=1` for the Thunderbolt domain: the IOMMU confines each device to the memory its driver gave it,
   which makes the security levels largely redundant (kernel admin guide, "USB4 and Thunderbolt").
5. **Boot**: after the install, disable booting from USB and other external media and lock the boot order (supervisor
   password protects it). Re-enable only for a recovery or an offline ceremony, then lock again.
6. **Bottom cover tamper detection**: on, if this model's BIOS offers it (the BIOS event log records System Tamper events;
   whether the X1 Carbon Gen 12 has a bottom-cover switch setting was not confirmed from a Lenovo document here).
7. **Total Memory Encryption**: on, if offered.
8. **Radios and sensors you do not need**: Bluetooth, WWAN, the camera and microphone off. Wi-Fi stays only if the node
   has no Ethernet adapter.
9. **Intel AMT**: Disabled. **Absolute Persistence Module**: **Permanently Disable**, as
   [appliance/INSTALL.md](../../appliance/INSTALL.md) part C says: it is a firmware agent that can reinstall software
   into the operating system, and only the permanent setting keeps a later BIOS reset from turning it back on. The User
   Guide notes that it cannot be undone; on this machine that is the point.

Firmware updates: **fwupd** (`fwupdmgr refresh && fwupdmgr get-updates`), from the LVFS; the kernel's Thunderbolt guide
also points to fwupd for Thunderbolt firmware. A firmware or Secure Boot database update changes PCR 7 and PCR 0: read
"Updates" below before applying one.

## The disk: LUKS2 with TPM2 + PIN (and a YubiKey)

Install Fedora with "Encrypt my data" (LUKS2), a long passphrase you keep offline, then enrol the TPM with a PIN and add a
recovery key (systemd-cryptenroll(1)):

```sh
sudo systemd-cryptenroll --recovery-key /dev/nvme0n1p3            # print it, keep it offline
sudo systemd-cryptenroll --tpm2-device=auto --tpm2-with-pin=yes \
     --tpm2-pcrs=7 --tpm2-public-key=/etc/systemd/tpm2-pcr-public-key.pem --tpm2-public-key-pcrs=11 /dev/nvme0n1p3
sudo systemd-cryptenroll --fido2-device=auto /dev/nvme0n1p3       # optional: the YubiKey as a second way in
```

Until the signed UKI below is set up, enrol with `--tpm2-pcrs=7` alone and re-enrol later (`--wipe-slot=tpm2`). The
man page: the PIN is hardened with Argon2id, "any character can be used, not just numbers", and wrong PINs count against
the TPM's dictionary-attack lockout, a global TPM setting systemd-cryptenroll does not control (`tpm2_getcap`,
`tpm2_dictionarylockout`). The page advises against PCRs 0 and 2 (they change on every firmware update and are covered
indirectly by the certificates in PCR 7) and suggests 7, 11 and 14 (with shim/MOK).

Swap: Fedora uses zram (in RAM) by default; keep it that way, no disk swap, no hibernation (`check.sh` checks both).

## One boot policy for everything

The disk, the service credentials and the PQ key host all require the **same boot state**: PCR 7 (Secure Boot state
and its certificates) literally, and PCR 11 (a Unified Kernel Image's kernel, initrd, command line and boot phases)
through a **signed policy**. A kernel, initrd or command line the owner did not sign (`init=/bin/sh` on the command
line, a swapped initrd) changes PCR 11 to a value no signature covers, and all three refuse; a signed OS update keeps
working.

How (ukify(1), systemd-measure(1)):

1. Boot a UKI with systemd-boot. `ukify genkey` makes the PCR-signing key pair (and, if you use your own Secure Boot
   keys, those too). Put the settings in `/etc/kernel/uki.conf` (`[UKI]` and a `[PCRSignature:...]` section with
   `PCRPrivateKey=` and `PCRPublicKey=`); kernel-install's `60-ukify.install` plugin then builds and signs every new
   kernel's UKI with those settings. ukify computes the expected PCR 11 values for the phases `enter-initrd`,
   `enter-initrd:leave-initrd`, `enter-initrd:leave-initrd:sysinit` and `...:ready`, signs them through
   systemd-measure, and stores them in the UKI's `.pcrsig` section with the public key in `.pcrpkey`. At boot they are
   published where systemd-cryptenroll and systemd-creds look by default: `/run/systemd/tpm2-pcr-signature.json` and
   `tpm2-pcr-public-key.pem` in `/etc/systemd/`, `/run/systemd/` or `/usr/lib/systemd/`.
2. The UKI itself must pass Secure Boot: sign it with a key the firmware trusts (your own Secure Boot keys enrolled in
   the firmware, or Fedora's shim with a MOK). This is a deliberate change from Fedora's default boot path and the one
   step that can leave the machine unbootable if done wrong: keep the USB stick and the recovery key at hand.
3. Enrol the disk as above (`--tpm2-pcrs=7 --tpm2-public-key-pcrs=11`), seal the service credentials with
   [`provision/seal-credential.sh`](../../node-linux/provision/seal-credential.sh) (`--with-key=host+tpm2
   --tpm2-pcrs=7 --tpm2-public-key=... --tpm2-public-key-pcrs=11`, systemd-creds(1)), and set the key host's
   `pcrPolicy` to `signed`.

Where the PCR-signing private key lives is the honest weak point: kernel updates must be signed, so it is on the node,
readable by root only. An attacker with root can sign a malicious kernel's PCR 11 — but with root they already have
everything the boot policy protects. The policy is against a stolen or tampered laptop, not a root compromise.

Without the signed UKI (the **literal** fallback): seal to PCR 0, 2, 4, 7 and 9. Simpler, and it catches a tampered
boot loader, kernel or initrd too, but every firmware or kernel update changes a PCR: the disk asks for its recovery key
and the credentials and the passkey must be sealed again.

### Updates

- **Kernel or initrd update, signed UKI**: nothing to do. kernel-install signs the new PCR 11 values; after the reboot
  all three open as before. (Tested for the key host on swtpm: a new PCR 11 value with the owner's signature opens the
  seal; an unsigned one and one signed by another key do not.)
- **Firmware, Secure Boot database (db/dbx) or Secure Boot state change**: PCR 7 (and 0) change and **nothing opens by
  the TPM**. Before applying one: (1) note that the disk will ask for its recovery key once; (2) decrypt each service
  credential to a tmpfs (`systemd-creds decrypt`), keep them there, apply the update, reboot, re-seal them with
  `seal-credential.sh`, shred the plaintext; (3) for the PQ passkey, which cannot be re-sealed without opening it,
  enrol a second passkey in Purser first (or after, through Purser's recovery path) and retire the old one; (4)
  re-enrol the disk's TPM slot (`systemd-cryptenroll --wipe-slot=tpm2 --tpm2-device=auto ...`).
- **Security updates**: [`updates/automatic.conf`](../../node-linux/updates/automatic.conf), dnf5-automatic(8):
  `upgrade_type = security`, `apply_updates = yes`, `reboot = never` (an unattended reboot would wait at the disk's PIN
  prompt). `check.sh` fails while a reboot is pending; reboot by hand the same day.

## Notary N2 and the witness on this node

Code used unchanged; what each needs:

| | Notary N2 | Witness |
|---|---|---|
| Code | approval-notary branch: `notary/`, `npm ci && npm run build`, entry `notary/dist/main.js`; installed at `/opt/purser/notary` | witness-ers branch: `witness-server/`, `npm ci`, entry `server.mjs`; installed at `/opt/purser/witness-server` |
| Runtime | Node 22.13+ (`engines`), run with `--jitless` | same |
| Configuration | `NOTARY_DATA_DIR`, `NOTARY_HOST`/`NOTARY_PORT` (127.0.0.1:8787), `NOTARY_TRUST_PROXY=1` | `WITNESS_NAME`, `WITNESS_LOG_VKEYS` (from `/etc/purser/witness.env`), `WITNESS_DATA_DIR`, `WITNESS_KEY_ALG=ml-dsa-44`, 127.0.0.1:8441, `WITNESS_TRUST_PROXY=1` |
| Keys | `notary-ed25519.pem`, `notary-ml-dsa-65.seed` (mode 0600, refused otherwise) | `witness.key` (hex seed) |
| Here | credentials `/etc/credstore.encrypted/purser-notary-*.cred`, made by `provision/notary-keys.sh` | `/etc/credstore.encrypted/purser-witness.key.cred`, `provision/witness-key.sh` |
| Unit | [`purser-notary.service`](../../node-linux/systemd/purser-notary.service) | [`purser-witness.service`](../../node-linux/systemd/purser-witness.service) |

The keys never rest in plain text: `LoadCredentialEncrypted=` has systemd decrypt them (TPM2 + host key, PCR 7 + signed
PCR 11) into the unit's private credentials directory at start; an `ExecStartPre` copies each into the unit's
`RuntimeDirectory` (tmpfs, 0600) where a symlink in the state directory points; at stop both are gone.

Sandbox (systemd.exec(5)), in every unit: a dedicated system user (`systemd/purser-node.sysusers`),
`ProtectSystem=strict`, `ProtectHome=yes`, `PrivateTmp=yes`, `PrivateDevices=yes`, `NoNewPrivileges=yes`, an empty
`CapabilityBoundingSet=`, `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`, `SystemCallFilter=@system-service` (the
man page's "recommended starting point" for services) minus `@privileged @resources`,
`SystemCallArchitectures=native`, `RestrictNamespaces=yes`, `LockPersonality=yes`, `ProtectKernel*`, `ProtectClock`,
`ProtectProc=invisible`, `IPAddressDeny=any` except localhost, and **`MemoryDenyWriteExecute=yes`**. That last one is
"incompatible with programs that generate code at runtime, including JIT execution engines" (systemd.exec(5)), so Node
runs with `--jitless`. Cost, measured on the build container on 4 Dec 2026 under heavy load: noble's ML-DSA-65 sign
went from 66 ms to 645 ms, verify from 17 ms to 241 ms; acceptable for a notary's few signatures. `check.sh` holds each
unit to a `systemd-analyze security` exposure of 2.0 or less.

The **recovery notary key** for the quorum is never on this node while it runs: it is made offline from a live boot,
Shamir-split 2-of-3 with `npm run key-split`, and put together only in a recovery ceremony
([recovery-notary-key.md](../../node-linux/provision/recovery-notary-key.md)).

## Notary N2 on Purser OS: the outbound (dial-out) link

On the appliance image (Purser OS, [appliance/](../../appliance/README.md)) N2 is reached without any open port on the
ThinkPad and without a tunnel: **N2 dials out** to a hub in N1's notary process and keeps one long-lived connection;
N1 relays requests for N2 over it and carries the answers back. The ThinkPad sits behind home NAT, and Rosenpass (the
planned WireGuard PSK) has no Windows build for N1's side, so the tunnel could not come up; the link needs neither.

```
Purser runner ──HTTPS──▶ Caddy on N1 ──▶ N1's notary (127.0.0.1:8787) ── /peer/n2/... ──▶ hub (TCP 7443)
                                                                                         ▲
                       ThinkPad: notary-n2 ── dials out, TLS 1.3 X25519MLKEM768 ─────────┘  (nothing listens)
```

| Layer | What | Where |
|---|---|---|
| Transport | TLS 1.3 only, **X25519MLKEM768 as the only group** either end offers: a classical-only peer cannot finish the handshake | [`notary/src/dialout.ts`](../../notary/src/dialout.ts) `TLS_OPTIONS` |
| Who is at each end | The hub's TLS certificate is pinned (since 4 Dec 2026): N1 keeps one beside its keys (`link-tls-cert.pem`, printed at start as `notary.link_tls_cert`), and N2 trusts only it (`HUB_CERT` in `notary-link.conf`), with certificate validation on; another certificate fails the TLS handshake. Above that, each end signs, with **Ed25519 and ML-DSA-65** (its notary key, context `purser.notary/dial-out/v1`), its role, the TLS session's **exporter value** (RFC 8446 7.5), both ends' fresh nonces and both key hashes. Each end pins the other's key hash (SHA-256 of the two public keys; its first 16 hex are the key_id). A man in the middle has two TLS sessions with two exporter values and cannot sign for either end | `Handshake` in `dialout.ts` |
| Messages | 4-byte length + JSON, at most 1 MiB, parsed with zod (strict) before use: data, never instructions. Requests carry ids that only go up; a repeated or older id, a frame before the handshake, or a frame of any other shape ends the connection | `RequestIds`, `reqSchema` |
| What N2 answers | Only the notary's own routes (`/healthz`, `/v1/keys`, `/v1/notarize`, `/v1/enrol`, and pq-phase3's `/v1/link`, `/v1/link-key`), through the same `handler` N1 runs (notarize.ts): the same checks, its own key, its own store | [`notary/src/n2.ts`](../../notary/src/n2.ts) |
| The hub | Optional in N1's process (`NOTARY_DIALOUT_LISTEN`, `NOTARY_DIALOUT_PEERS=n2=<key_sha256>`), N1's own key. It relays `/peer/n2/...` and can delay or drop, never forge: Purser checks each co-signature against N2's pinned key (`src/notary/client.ts`) | [`notary/src/dialoutHub.ts`](../../notary/src/dialoutHub.ts), `install.ps1 -LinkPeerN2` |
| Reconnect | After a drop N2 dials again, 1 s doubling to 60 s with jitter; pings every 25 s keep the NAT mapping, 75 s of silence drops the link. A new authenticated link from N2 replaces the old one at the hub | [`notary/src/dialoutClient.ts`](../../notary/src/dialoutClient.ts) |

**What N2 carries besides the link** (since the runbook review, December 2026; `notary/src/n2.ts` `n2Features`, the
same variables as N1's `main.ts`): with `notary-n2 --configure-features --purser-link <Purser's link keys>` it answers
the post-quantum `/v1/link` and `/v1/link-key` (an X-Wing key made once in its state directory; `--link-required` turns
its plaintext routes off); with `--bank-key` it holds a share of a company's bank key
([bank-key-quorum.md](bank-key-quorum.md); `notary-n2 --console bank-key-pub`, then `bank-key-install`); and it
answers N1's attestation request on every link with a TPM quote from `purser-attest-quote.socket` (root's
`purser-attest quote-stdin`; N2 itself has no TPM access). N1 prints its link certificate at install (`cli.js
hub-cert --out`), and `notary-n2 --configure-link ... @hub_cert.b64` or `HUB_CERT_FILE=` loads it from that file.
Tests: test/purser-os-runbook.test.ts.

On the ThinkPad, `purser-notary-n2.service` runs as `purser-notary` with an empty capability set,
`ProtectSystem=strict`, `PrivateTmp`, `NoNewPrivileges`, `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`,
`SystemCallFilter=@system-service` minus `@privileged @resources`, `MemoryDenyWriteExecute` (Node `--jitless`),
`IPAddressDeny=any` with **only the hub's address** allowed (a drop-in `notary-n2 --configure-link` writes), and
**`SocketBindDeny=any`: it cannot bind a socket at all.** The firewall has no input rule for it; its output rule lets
only the `purser-notary` user reach the one hub address and port. `systemd-analyze security --offline` scores the unit
0.9 on the build container (4 Dec 2026).

**N2's key.** Generated on the ThinkPad at its first start (or by `purser-firstboot`): `notary-n2 --init` makes the
hybrid pair with the notary's own code on a private tmpfs, seals both files with `systemd-creds` to the **TPM 2.0 and
the host key under the owner's signed PCR 11 policy** (plus PCR 7 in dedicated mode; not in dual-boot, where Windows
Update changes PCR 7), checks each opens to the same bytes, and shreds the plaintext. systemd unseals them into the
unit's private credentials at each start: a boot the owner did not sign cannot. The PQ key host's own TPM seal
([pq-key-host.md](pq-key-host.md)) is **not** used for this: it seals only its own ML-DSA seed, behind the approver's
PIN, in an interactive dialog, and a notary must start unattended. `systemd-creds` applies the same boot policy.

**Tests** ([test/notary-dialout.test.ts](../../test/notary-dialout.test.ts), real TLS on 127.0.0.1): a hub with another key
is refused by N2 and gets no answer; a notary not pinned is refused by the hub; a classical-only TLS client cannot
connect; a recorded handshake replayed into another session does not verify, nor does one end's signature reflected
back; each half of the hybrid signature is required; a repeated request id gets one answer and ends the link; a request
before the handshake, or of another shape, gets none; after the hub goes away and comes back, N2 reconnects and
answers; the running N2 process holds no listening socket. [test/purser-os.test.ts](../../test/purser-os.test.ts)
covers the unit, the seal (systemd-creds faked) and the firewall.

**With the end-to-end post-quantum link (HPKE, branch `pq-phase3`).** Branch `pq-phase3` (commit 8e5d9952, 4 December
2026) adds a different layer with a similar name: Purser seals each notary request to the notary's X-Wing key with RFC
9180 HPKE and signs it with Ed25519 + ML-DSA-65 (`POST /v1/link`, its key at `GET /v1/link-key`, its own
`notary/src/link.ts` and `test/notary-link.test.ts`). The two compose without change: the dial-out link here is the
transport that gets a request to N2 at all; HPKE is end to end between Purser and N2 inside it. The hub relays
`/peer/n2/v1/link` and `/peer/n2/v1/link-key` as it relays the other routes, so with HPKE it carries a sealed body it
cannot read (today it sees the same plaintext terms N1 itself is sent). To keep the two from colliding when the
branches meet, this one's code is named dial-out (`notary/src/dialout*.ts`, `NOTARY_DIALOUT_*`, context
`purser.notary/dial-out/v1`, `cli.js dialout-key`). Neither depends on the other.

## A USB Purser Key, later (the M5Stack Cardputer)

The owner has an M5Stack Cardputer (ESP32-S3). Nothing is built for it here. If it becomes a USB "Purser Key" (a
hardware confirm-and-sign device), it plugs into the **appliance's key host**: `pq-key-host` is the one process that
talks to the approver's extension over native messaging and already takes an external second factor
(`secondFactor.program`: JSON in on stdin, 32 bytes out, [`second_factor.rs`](../../node-linux/pq-key-host/src/second_factor.rs)). A Purser Key would be one more such
program (or a host-side signer behind the same protocol), and `usbguard`'s rules on the appliance would have to allow
that one device by its id.

## Network: no open port at home, post-quantum links

- **nftables** ([`purser-node.nft`](../../node-linux/nftables/purser-node.nft)): input and output policy drop. In:
  WireGuard from the VPS's address; on the tunnel only, Caddy's 8443 and SSH. Out: DNS, NTP, HTTPS for updates, the
  WireGuard handshake. `check.sh` checks both policies and that nothing listens beyond loopback and the tunnel address.
- **WireGuard**: the node dials out to the VPS ([`wg-purser.conf.example`](../../node-linux/wireguard/wg-purser.conf.example)),
  so nothing is opened on the home router. WireGuard's handshake is classical (X25519), so:
- **Mutual TLS 1.3 with X25519MLKEM768 inside the tunnel** ([`caddy/Caddyfile`](../../node-linux/caddy/Caddyfile)):
  Caddy v2.11.9 (released 5 Nov 2026; Go 1.26 is the minimum to build Caddy since v2.11.6), built with a Go whose
  crypto/tls enables X25519MLKEM768 by default when no curve preferences are set (Go 1.24 release notes); the Caddyfile
  also names it (`curves x25519mlkem768 x25519`, from the `tls` directive's documented values) and requires a client
  certificate from the node's own CA (`client_auth`, `mode require_and_verify`, `trust_pool file`). This is the
  quantum-safe layer for the link to the Windows VPS (notary N1). Check it from the VPS or the admin laptop with an
  OpenSSL 3.5 or later client: `openssl s_client -connect 10.77.0.2:8443 -groups X25519MLKEM768 -cert ... -key ...`
  completes only if the server chose the hybrid group. (`npm run pq-tls-check` checks public hosts against Node's root
  store, so it does not apply to this private CA.)
- **Rosenpass** (post-quantum key exchange feeding WireGuard's preshared key) documents Linux only; there is no Windows
  peer for it, so N1's link relies on the mTLS layer, and Rosenpass is for Linux-to-Linux peers
  ([rosenpass.md](../../node-linux/wireguard/rosenpass.md)). On Purser OS, N2 needs neither: it dials N1 over its own
  outbound link ("Notary N2 on Purser OS: the outbound (dial-out) link" above).
- **SSH**: [`50-purser-node.conf`](../../node-linux/ssh/50-purser-node.conf) offers only `mlkem768x25519-sha256` and
  `sntrup761x25519-sha512`, keys only, FIDO keys only, on the tunnel address. OpenSSH 10.0 made
  mlkem768x25519-sha256 the default; 10.1 warns when a connection negotiates a non-post-quantum key exchange; Fedora 45
  ships 10.6p1. On Windows, Win32-OpenSSH 10.0.0.0p2-Preview "add[s] support for mlkem768x25519-sha256 and
  sntrup761x25519-sha512"; which OpenSSH the VPS's Windows ships was not checked here: run `ssh -V` there and, if it is
  older, install that release and set `KexAlgorithms mlkem768x25519-sha256,sntrup761x25519-sha512` in its
  `ssh_config` and `sshd_config` too.

## YubiKeys (YubiKey 5, USB-C + NFC)

- **Disk**: `systemd-cryptenroll --fido2-device=auto` adds a FIDO2 slot (hmac-secret) beside the TPM2+PIN slot.
- **PQ key host, second factor**: set `secondFactor.program` to `/usr/local/lib/purser/fido2-hmac-secret.sh`; then the
  seed opens only with the PIN **and** the key's touch (both feed the sealed object's authValue; a wrong key counts
  against the TPM's lockout). Tested with a fake program; not yet with a YubiKey.
- **SSH**: `ssh-keygen -t ed25519-sk -O verify-required` (ssh-keygen(1): the private key works only with the
  authenticator attached; `verify-required` asks the key's PIN for every signature). Register two keys (one spare).
- **Signing the owner's commits**: an `ed25519-sk` key signs git commits as SSH signatures: `git config gpg.format ssh`
  (git-config(1): values "openpgp", "x509", "ssh"), `user.signingKey` the `.pub` of the sk key, `commit.gpgSign true`,
  and an allowed-signers file (`gpg.ssh.allowedSignersFile`: "ssh public keys which you are willing to trust";
  verification fails for a key not in it). Every signed commit then needs the YubiKey's touch.

## The local AI security reader (optional)

Vendor diversity without sending anything off the machine: an open-weights model on the ThinkPad reads what code found
and writes an **independent advisory** for the owner.

- **Model**: Qwen3-8B, Q4_K_M GGUF, 5,027,783,488 bytes, Apache-2.0, pinned by SHA-256
  `d98cdcbd…5745785` at a fixed Hugging Face revision ([`ai-reader/model.json`](../../node-linux/ai-reader/model.json),
  read from the Hugging Face API on 4 Dec 2026). About 5 GB: it fits the 32 GB comfortably with its context cache.
  `purser-llm.service` refuses a file with any other hash.
- **Runtime**: llama.cpp's `llama-server` with `--offline` on a **Unix socket** (`--host` accepts a path ending in
  `.sock`; server README), CPU by default. The Meteor Lake NPU (11 TOPS) is reachable through OpenVINO, not llama.cpp;
  whether OpenVINO runs this model on this NPU was **not verified** here, so the unit keeps `PrivateDevices=yes` and the
  CPU. Output is constrained with `response_format` `json_schema` (server README).
- **Reader** ([`src/linuxNode/aiReader.ts`](../../src/linuxNode/aiReader.ts), `purser-ai-reader.service`, daily): input
  is `check.sh --json`, the Crypto Steward's report, the Purser Security agent's findings files, and the last lines of
  the node's units' logs. Everything key-shaped is stripped (the Crypto Steward's `stripKeyMaterial`), network addresses
  are masked, and the input is refused if anything key-shaped is left. The answer is parsed with zod (`summary`,
  `concerns` by finding id, `log_notes`), may name only findings the input has, cannot change a status, and is stripped
  again; anything else (an "action" field, non-JSON) is dropped. It is written to
  `/var/lib/purser-ai-reader/advisory.json`; nothing it says is executed.
- **Reach**: both units have no network (`PrivateNetwork=yes`, `IPAddressDeny=any`, `AF_UNIX` only), no devices, no
  credentials, and the reader cannot see `/etc/credstore.encrypted`, the notary's or the witness's state, or WireGuard's
  configuration. It can sign, unseal, approve and change nothing. Tested with a fake model
  (`test/linux-node-ai-reader.test.ts`); no weights are downloaded in tests.

## check.sh

`sudo node-linux/check.sh` (or `--json`) prints PASS, FAIL, WARN or SKIP per check and changes nothing (a test holds
the script to read-only commands): UEFI Secure Boot on and in user mode, deployed mode; kernel lockdown; TPM present,
discrete (not `INTC`), its lockout limit and lockout authorization; every LUKS volume LUKS2, a TPM2 token with PIN, PCR
7 literal, PCR 11 signed, a FIDO2 token; the signed PCR policy published for this boot; swap only zram or encrypted,
hibernation off; IOMMU groups present, Thunderbolt `iommu_dma_protection=1` and a non-`none` security level; TME;
Bluetooth and WWAN blocked; nftables input and output policy drop; listeners only on loopback and the tunnel; WireGuard
up with a PresharedKey; Caddy 2.11.9 with `x25519mlkem768` first and client certificates required; the SSH client's
first key exchange post-quantum; each Purser unit's `systemd-analyze security` exposure ≤ 2.0; dnf5-automatic enabled; no reboot pending; sshd's key
exchange post-quantum only and OpenSSH ≥ 10; the key host installed with a root-owned 0644 config and a real extension
id; at most two human accounts. `purser-check.timer` runs it every six hours for the AI reader.

## Owner steps, in order

1. Buy a USB stick (and two YubiKey 5 USB-C/NFC). Write Fedora 45 Workstation to the stick; verify the image.
2. BIOS (F1): supervisor password; discrete TPM; Secure Boot on; VT-d / Kernel DMA Protection on; Thunderbolt highest
   level; TME on if offered; tamper detection on if offered; Bluetooth, WWAN, camera, microphone off; AMT and Absolute
   off (not permanently).
3. Install Fedora with LUKS2 encryption, no other user than yours; then create `purser-admin` for SSH.
4. `sudo dnf install tpm2-tools tpm2-tss swtpm wireguard-tools nftables fido2-tools pinentry-gnome3 zenity fwupd
   dnf5-plugin-automatic` (names as Fedora packages them; check with `dnf search` if one differs). `fwupdmgr update`.
5. BIOS: Secure Boot deployed mode if offered; disable USB boot; lock the boot order.
6. Disk: recovery key, TPM2+PIN (PCR 7 for now), YubiKey FIDO2 slot.
7. Signed UKI: `ukify genkey`, `/etc/kernel/uki.conf`, systemd-boot, Secure Boot signing of the UKI; reboot; re-enrol the
   disk with `--tpm2-pcrs=7 --tpm2-public-key-pcrs=11`.
8. Firewall (`purser-node.nft` with the VPS's address), WireGuard (key as a credential), `sshd` drop-in, dnf5-automatic.
9. PQ key host: `node-linux/pq-key-host/install/install.sh <extension id>`, edit `/etc/purser/pq-key-host.json`
   (relying parties, `pcrPolicy: signed`, optionally `secondFactor`), add yourself to group `tss`, `create` from the
   extension, register the passkey in Purser, test one approval of test money.
10. Notary N2 and witness: install their code at `/opt/purser`, `sysusers`, `provision/notary-keys.sh`,
    `provision/witness-key.sh`, Caddy with the node's CA, start, pin their public keys in Purser.
11. Optional: llama.cpp and the model (check its SHA-256), `purser-llm`, `purser-ai-reader.timer`.
12. `sudo node-linux/check.sh`: every line PASS, or a WARN you chose with a reason written down.

## Sources (opened 4 Dec 2026)

- Lenovo PSREF: ThinkPad X1 Carbon Gen 12 (spec sheet, May 06 2026); X1 Carbon Gen 13 and Gen 13 Aura Edition (security
  chip); ThinkPad X1 Carbon Gen 12 User Guide (Security Chip, boot priority, BIOS event log, Total Memory Encryption).
- Intel: Core Ultra 5 processor 125U specifications (intel.com).
- TCG, TPM 2.0 Library Part 1: Architecture, Level 00 Revision 01.83 (25 Jan 2024): 19.6.11 salted sessions,
  19.7.7 policy assertions, 19.7.11 modification of policies, 19.8 dictionary attack protection (19.8.6 non-orderly
  shutdown), 21 session-based encryption, 25.2.1 fixedTPM and fixedParent.
- systemd man pages (freedesktop.org, "latest"): systemd-cryptenroll(1), systemd-creds(1), systemd.exec(5),
  systemd-measure(1), ukify(1); systemd source `src/shared/predict-measure.c` (the PCR signature JSON).
- tpm2-tools `man/common/authorizations.md` (the test rig's tools).
- Chrome for Developers, "Native messaging".
- Linux kernel admin guide, "USB4 and Thunderbolt".
- Fedora packages: kernel-core and openssh (packages.fedoraproject.org); dnf5-automatic(8).
- OpenSSH release notes (openssh.org); PowerShell/Win32-OpenSSH releases; OpenBSD ssh-keygen(1); git-config(1).
- Go 1.24 release notes (crypto/tls); Caddy `tls` directive docs and GitHub releases.
- Rosenpass docs, "rosenpass tool".
- llama.cpp `tools/server/README.md`; Hugging Face API for Qwen/Qwen3-8B-GGUF; intel/linux-npu-driver README.
- libfido2 manuals: fido2-cred(1), fido2-assert(1).
- Cryspen libcrux-ml-dsa 0.0.12 README (crate source).
