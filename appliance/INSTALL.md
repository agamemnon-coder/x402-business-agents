# Installing the Purser Security appliance on the ThinkPad X1 Carbon Gen 12

The owner's steps, in order. Two modes:

- **Dedicated** (recommended end state): Windows is wiped; the whole disk is the appliance.
- **Dual-boot** (a transition): Windows stays for daily use; the appliance gets its own ESP and partitions in space
  freed from Windows. What it costs in security and availability: [docs/security/appliance.md, "Dual-boot"](../docs/security/appliance.md#dual-boot-what-it-costs).

You need: the ThinkPad; a place to **build** (a separate Fedora 45 machine is optional: part B says how to build on the
ThinkPad itself, from the live USB); an **offline machine** for the keys (KEYS.md, part 1); a Fedora 45 Workstation
**live USB**; an external drive for the Windows backup (and, when building on the ThinkPad, 100 GB on an external SSD);
USB sticks (`PURSER-INSTALL`, `KEYS-BUILD`, the custodians' share media). The whole path in one list, each step with its
check: [ops/go-live/README.md, "The ThinkPad, end to end"](../ops/go-live/README.md#5-the-thinkpad-end-to-end-the-appliance-image-and-n2). Firmware menu names below are those of the X1
Carbon Gen 12's setup (F1 at power-on); a BIOS version may word them slightly differently.

## Part A. Before anything is changed

1. **Back up Windows**, both modes: a full system image to the external drive (Windows Backup, or Clonezilla from a USB
   stick), your files, and the **BitLocker recovery key** (`manage-bde -protectors -get C:`, or your Microsoft account):
   write it down and keep it off the laptop. Check the image restores (Clonezilla can verify it).
2. **Update the firmware first**, from Windows (Lenovo Vantage / Commercial Vantage) or from the live USB with
   `fwupdmgr`: enrolling keys and binding the disk to the TPM should happen on the firmware you will run.
3. Choose the mode. If in doubt, dual-boot now and dedicated later (part G).

## Part B. The build machine

**A build machine is optional.** Any x86-64 machine booted from the Fedora 45 Workstation live USB can build, the
ThinkPad itself included, with an external SSD (100 GB, ext4 or XFS) for the work: mount it, put the clone there, and
run every command below from it (the live system's own RAM disk is too small). mkosi builds its own Fedora 45 tools
tree from the pinned composes (`ToolsTree=default` in `mkosi.conf`), so the host only needs the packages of step 1 for
the session. `KEYS-BUILD` is mounted for step 6 only and unplugged afterwards.

**Why not a GitHub workflow.** mkosi itself runs on GitHub's hosted Ubuntu runners (its own CI does), so the runner is
not the obstacle. The signing is: this image's Secure Boot signature (UKI and systemd-boot, the `db` key), its dm-verity
signature (the `verity` key) and its signed PCR 11 policy (the `pcr` key) are made **inside** the mkosi build
(`SecureBoot=yes`, `Verity=signed`, `SignExpectedPcr=yes`), and these keys never go to CI (KEYS.md). mkosi v27.1 has no
pass that applies detached signatures to an image built without them (upstream issue
[systemd/mkosi#1759](https://github.com/systemd/mkosi/issues/1759), "Support offline signing", open); its
`Verity=defer` only reserves the verity signature partition. An unsigned CI build would therefore need a second,
hand-written pass (sign the root hash, write the signature partition, add `.pcrsig` with `systemd-measure`, `sbsign`
the UKI and systemd-boot, rewrite the ESP, recompute SHA256SUMS) that no one has run against this image: code on the
boot chain that is not tested is not committed. The offline signature that **is** separate, SLH-DSA over SHA256SUMS,
stays offline (part B8, `sign-release.sh`). When mkosi gains offline signing, a manual-dispatch workflow can build the
unsigned image and this part shrinks to the signing.

1. Packages:
   ```sh
   sudo dnf install -y git jq curl gnupg2 zstd openssl efitools systemd-ukify systemd-boot-unsigned systemd-repart \
     python3 cargo rust nodejs24 nodejs24-npm trivy erofs-utils dnf-utils pkcs11-provider \
     gcc make flex bison bc elfutils-libelf-devel openssl-devel     # the last line: research-sandbox profile only
   ```
2. mkosi at the pinned commit (v27.1; it is not on PyPI):
   ```sh
   python3 -m venv ~/mkosi && ~/mkosi/bin/pip install "git+https://github.com/systemd/mkosi@ecf7f5702bb2052b7a69cab3fe7d37bc3b9ad77b"
   ~/mkosi/bin/mkosi --version          # mkosi 27.1
   sudo ln -sf ~/mkosi/bin/mkosi /usr/local/bin/mkosi
   ```
3. The repository at the commit you mean to build, with its dependencies: `git clone … && git checkout <commit> && npm ci`.
4. The keys: KEYS.md parts 1 to 5 (offline). Commit `appliance/pins/appliance-release-key.pub`.
5. Optional, a trial run without the real keys, in a VM: `sudo appliance/scripts/build.sh --dev-keys --allow-placeholders`
   then `sudo mkosi vm` from `appliance/` (QEMU, OVMF and swtpm). A DEV image never passes `purser-boot-check` and can
   never accept a real release.
6. The first real build, with the build keys mounted (or the token inserted, KEYS.md part 4):
   ```sh
   sudo appliance/scripts/build.sh --keys /run/media/$USER/KEYS-BUILD --write-lock \
        [--profile research-sandbox] [--profile ai-reader] [--profile remote-admin]
   git diff appliance/pins/packages.lock     # review: every package and version in the image; then commit it
   ```
   Later builds drop `--write-lock`: any package that resolves differently stops the build.
7. Optional: `sudo appliance/scripts/repro-check.sh --keys … [--profile …]` (two builds, compared; SUPPLY-CHAIN.md).
8. Sign the release offline: KEYS.md part 6.
9. Copy to `PURSER-INSTALL`: `appliance/mkosi.output/` (with `SHA256SUMS.slh-dsa.sig`), the `sb-auth/` directory
   (KEYS.md part 3) and the repository with `node_modules`. Then check the stick where it sits, as the installer will:
   ```sh
   cd /run/media/$USER/PURSER-INSTALL && repo/appliance/scripts/verify-release.sh mkosi.output
   # release ok: purser-appliance_<version> (signature, <n> files, release build) in …
   ```
10. The Fedora live USB: download the Fedora 45 Workstation live ISO and its `CHECKSUM` file, check them
    (`gpg --verify` the CHECKSUM against Fedora's key from <https://fedoraproject.org/security/>, then
    `sha256sum -c --ignore-missing Fedora-Workstation-*-CHECKSUM`), and write it with Fedora Media Writer ("Select .iso
    file"), or with `dd`, then read it back:
    ```sh
    lsblk -d -o NAME,SIZE,MODEL,TRAN                     # the stick: TRAN usb; never the internal nvme0n1
    sudo dd if=Fedora-Workstation-Live-45-<n>.x86_64.iso of=/dev/sdX bs=4M conv=fsync oflag=direct status=progress
    sudo head -c "$(stat -c %s Fedora-Workstation-Live-45-<n>.x86_64.iso)" /dev/sdX | sha256sum   # = the ISO's sha256
    ```

## Part C. Install

1. **Firmware settings** (F1):
   - Security → Password: set a **Supervisor Password** (long; in your password manager and on paper in the safe; a lost
     one is a system-board replacement). "Lock UEFI BIOS Settings": On. "Password at Boot Device List": On. A
     Power-On Password is optional (one more gate against theft).
   - Security → Security Chip: On (TPM 2.0). Do not clear it.
   - Security → Virtualization: "Intel Virtualization Technology" On, "Intel VT-d Feature" On, **"Kernel DMA
     Protection" On**.
   - Security → I/O Port Access: Bluetooth Off; anything you do not use Off.
   - Config → Thunderbolt: "Thunderbolt BIOS Assist Mode" Off; "Security Level" User Authorization if offered (with
     Kernel DMA Protection some versions fix it); "Support in Pre Boot Environment" Off.
   - Config → Network: Wake on LAN Off; UEFI IPv4/IPv6 Network Stack Off (no network boot).
   - Security → **"Bottom Cover Tamper Detection" On** (needs the Supervisor password: after the cover is opened, the
     machine will not start without it).
   - Security → "Absolute Persistence Module": Permanently Disable (cannot be undone). Intel AMT (vPro models): Disabled.
   - Security → "Secure Rollback Prevention" On. "Device Guard" Off.
   - Startup → "UEFI/Legacy Boot": UEFI Only, CSM Off. Leave Secure Boot On with Lenovo's keys for now.
2. **Dual-boot only, in Windows:** Disk Management → shrink C: by at least 32 GB (80 GB or more if you use the research
   sandbox); turn off Fast Startup (Control Panel → Power Options); suspend BitLocker for three reboots:
   `manage-bde -protectors -disable C: -RebootCount 3`.
3. Boot the Fedora live USB (F12). Connect to the network (the live session only), then:
   `sudo dnf install -y nodejs24 efitools efibootmgr gdisk systemd-repart zstd jq`, and mount `PURSER-INSTALL`.
   Check: `repo/appliance/scripts/verify-release.sh mkosi.output` again, from the stick, says `release ok`.
4. Install (`/dev/nvme0n1` is the X1's disk; check with `lsblk`):
   ```sh
   cd <stick>/repo
   # dedicated: everything on the disk is erased; you type the disk model to confirm
   sudo appliance/scripts/install.sh --mode dedicated --disk /dev/nvme0n1 --release <stick>/mkosi.output --sb-auth <stick>/sb-auth
   # dual-boot: no existing partition is touched; the GPT is backed up to the stick first
   sudo appliance/scripts/install.sh --mode dual-boot --disk /dev/nvme0n1 --release <stick>/mkosi.output --sb-auth <stick>/sb-auth \
        --gpt-backup <stick>/gpt-backup-$(date +%F).bin
   ```
   It verifies the release first (SLH-DSA signature, every SHA-256, a release build), refuses when the free space
   would not also hold the 16 GB state partition the first boot makes, shows the partition plan, and writes only after
   you type yes. Check: `lsblk -o NAME,SIZE,PARTLABEL /dev/nvme0n1` lists `purser-esp`, the slot A partitions
   (`purser-appliance_<version>`, `…_verity`, `…_verity_sig`) and three `_empty` ones; Windows's partitions unchanged. The encrypted state partition is not made here: the installed system makes it at its
   first boot, sealed to its own boot chain.
5. **Enrol your Secure Boot keys.** Reboot, F1 → Security → Secure Boot:
   - dedicated: "Clear All Secure Boot Keys" (or "Reset to Setup Mode" if you keep Microsoft's UEFI CA, KEYS.md part 3);
   - dual-boot: "Reset to Setup Mode" (keeps dbx and Microsoft's Windows entries, which are also in your new lists).
   Save, F12 → "Purser appliance", and **hold the space bar** as it starts: the loader has no menu timeout
   (`loader.conf`, `timeout 0`), so without a key press it boots the image straight away, in Setup Mode, and the first
   boot would make the state partition on the wrong boot chain (if that happens: power off and install again). In the
   menu, systemd-boot offers "Enroll Secure Boot keys: purser": choose it; the firmware
   takes PK, KEK and db and restarts. F1 again: Secure Boot status is On, User Mode. Dual-boot: "Allow Microsoft 3rd
   Party UEFI CA" Off (unless an option ROM needs it). Startup: Purser appliance first (dedicated: the only entry);
   **"Boot Order Lock" On**.
6. **Dual-boot, back in Windows** (F12 → Windows Boot Manager): BitLocker may ask for the recovery key once (the
   Secure Boot lists changed PCR 7). Then re-arm it with TPM and PIN:
   `manage-bde -protectors -enable C:` and `manage-bde -protectors -add C: -TPMAndPIN` (the group policy "Require
   additional authentication at startup" must allow a PIN).

## Part D. First boot of the appliance

1. The initrd makes slot B and the encrypted state partition (a minute or two), then `purser-firstboot` starts on the
   screen.
2. It shows the Secure Boot state and the TPM (manufacturer `INTC` = Intel PTT, a firmware TPM; anything else = a
   discrete chip), then asks for the **disk PIN** (asked at every boot from now on), offers a **FIDO2 key** (YubiKey),
   and shows the **recovery key once**: write it down, then split it on the offline machine (KEYS.md part 5).
3. It asks the passwords of `approver` (the browser) and `operator` (administration, tty2, `run0`), then the
   operator's **settings PIN** (8 to 32 digits, twice; not the disk PIN) and a touch of the operator's **FIDO2 security
   key** (YubiKey, Solo 2 or a Purser Key) to enrol it for Settings. Purser OS Settings asks for both before any change
   that loosens security; without them it can only tighten. Use a key you keep with you: it also locks the screen when
   you pull it out.
   **D3a. No security key yet** (the Solo 2 comes later): answer "no" when it asks whether the key is plugged in. It
   then shows a QR code: scan it with the iPhone's authenticator (Settings, Passwords, or any TOTP app) and type the
   6-digit code. Until a key is enrolled, Settings takes the **PIN and a fresh code** for anything that loosens; what
   needs the key itself (factory reset, firmware, a duress PIN) stays refused, and home shows "PROVISIONAL: no security
   key" in amber. When the key arrives, log in on tty2 at the laptop (Ctrl+Alt+F2) and run `run0 /usr/libexec/purser/purser-settingsd
   --enrol-key` there: type the word it shows back at the prompt, then the PIN and a current code on tty2, and touch the key. The TOTP fallback is then switched off for good
   and the change is in the settings audit. Run first boot again if it stopped: it skips what is done (the recovery
   key, a FIDO2 disk key, the enrolled Settings key).
4. It asks **Purser's host name** (the passkey's relying party) and writes the key host's configuration; the approver
   makes the passkey later, from the extension, with a PIN of their own (its seed is sealed by the TPM then). It makes
   **notary N2's key pair**, seals it to the TPM (signed PCR 11 policy; + PCR 7 in dedicated mode) and prints the
   **public** keys and their `key_sha256`; then asks for **N1's link settings** (leave them empty the first time) and
   makes the WireGuard/Rosenpass keys. N2's printed JSON goes into the notary policy's settings file (`keys.N2`), its
   `key_id` into `ops/go-live/public-values.json` (`notaries.N2`), its `key_sha256` to N1 (`-LinkPeerN2`):
   ops/go-live/README.md, steps 3 and 5. Copy `/etc/purser/rosenpass/public` to N1 (a stick: `run0 usbguard
   allow-device <id>` first; `usbguard list-devices` shows the id).
   It then writes the settings' files from the strict defaults, with Purser's host name as the kiosk's one allowed
   host (Settings, Network changes it later), and seals the journal: it shows the journal's **verification key once**
   (Forward Secure Sealing); write it down with the recovery key (KEYS.md), it is a secret.
5. **N2's link to N1** (once N1 runs with `-LinkPeerN2` and has printed its own `key_sha256`): as operator,
   `run0 /usr/libexec/purser/notary-n2 --configure-link <N1's IPv4 or IPv6> 7443 <N1's key_sha256> <N1's hub_cert>`
   (`hub_cert` is the base64 certificate N1 prints at start in its `notary.link_tls_cert` line; N2 pins it, and a hub
   with another certificate is refused at TLS). A link configured before 4 December 2026 has no `HUB_CERT` line and
   does not start: run the command again. N2 dials out to N1 (TLS 1.3, X25519MLKEM768, both ends proven by their
   pinned hybrid keys); nothing on this machine listens.
   `run0 purser-status` shows `Notary N2 link  authenticated since …`.
6. Wi-Fi, as operator on tty2: `run0 iwctl station wlan0 connect "<network>"`.
7. The tunnel to N1 (the approver's browser, DNS over TLS and NTS time go through it; N2 does not need it): write `/etc/purser/network/tunnel.conf` (`run0 nano` is not installed: use `run0 tee`):
   ```
   N1_ENDPOINT=<N1's public IPv4>
   WG_PORT=51820
   RP_PORT=9999
   TUNNEL_ADDRESS=10.73.0.2/24
   ALLOWED_IPS=0.0.0.0/0
   N1_PUBLIC_DIR=/etc/purser/rosenpass/n1-public
   ```
   copy N1's Rosenpass public directory to `/etc/purser/rosenpass/n1-public`, then
   `run0 systemctl restart purser-network purser-tunnel`.
8. USBGuard blocks every new USB device. Enrol your security keys (and an external keyboard, if you use one) in the
   shell: **Settings, USB, Blocked devices, Enrol** (the operator's PIN and key; it writes
   `/etc/usbguard/rules.d/50-purser-enrolled.conf` by exact id and serial). By hand it still works, but a rule file must
   be 0600 or usbguard-daemon refuses to start: `run0 sh -c 'umask 077; usbguard generate-policy | grep -i yubico >
   /etc/usbguard/rules.d/50-yubikey.conf'`, then `run0 systemctl restart usbguard`.
9. The Security agent's journal forwarding: CONTRACT.md §6.
10. Research sandbox (profile `research-sandbox`): docs/security/research-sandbox.md, "Setting up" (the API key into a
   TPM-bound credential, the allowed countries, the validation runs) before any research run.
11. Reboot once and enter the PIN in the Purser splash: the disk opens; without the PIN, or after tampering with the
   boot chain, it does not (the splash then asks for the recovery key instead, in red: report it).
12. The kiosk cannot switch to another console (Ctrl+Alt+Fn does nothing inside it: cage runs without VT switching). To
   reach tty2 as operator, end the kiosk session first (pull the security key, close the window with Alt+F4, or let
   it lock), then press Ctrl+Alt+F2 at the login screen.
13. Log in as approver: the kiosk opens the Purser OS shell. Home should show **Boot integrity verified**, every tile
   green except those not set up yet, and the globe's arc to N1 green once N2's link is up
   ([docs/security/purser-os.md](../docs/security/purser-os.md)). Run **Settings, Security self-test** once: every
   line should say PASS except what you have not set up yet (N2's key before step 4 is done, NTS before the tunnel).

## Part E. Checks

```sh
run0 /usr/libexec/purser/purser-boot-check        # platform invariants: every line "ok"
run0 /usr/libexec/purser/purser-health-check      # Purser's health: the key host runs, N2 unsealed its key and stays up
run0 purser-status --self-test                    # PASS/FAIL per check with the fix (the shell: Settings, Security self-test)
run0 purser-status                                # Secure Boot, the PCR 11 policy, the TPM, N2's key and link, and
                                                  # lockdown, cmdline, sysctl, USBGuard, SSH, audit, auto-lock, journal,
                                                  # time; last line "Boot integrity  verified: ..."
run0 /usr/libexec/purser/check.sh                 # Purser's own checks (node-linux)
bootctl status | grep -E "Secure Boot|Setup Mode" # enabled (user); no setup mode
run0 systemd-cryptenroll "$(run0 cryptsetup status root | awk '/device:/{print $2}')"   # tpm2 (with PIN), recovery, fido2; no PIN-less tpm2
cat /sys/kernel/security/lockdown                 # [confidentiality]
run0 nft list ruleset | grep policy               # every chain: policy drop
run0 nft list set inet purser cloud_host          # the Purser Cloud host's addresses only (purser-egress-sets)
resolvectl status | grep -E "DNSSEC|DNSOverTLS"   # DNSSEC=yes, DNSOverTLS=yes
chronyc -N authdata                               # every source NTS
run0 usbguard list-devices --blocked              # anything new is blocked
```

In Chromium (as approver): `chrome://policy` lists the extension as force-installed and every other extension blocked.
Optional, dedicated mode, with the recovery key at hand: turn Secure Boot off in the firmware and boot. The PIN no
longer opens the disk (PCR 7 changed); turn Secure Boot back on.

## Part F. Updates

1. Build the next version (`appliance/mkosi.version` bumped, `build.sh`), sign it offline (KEYS.md part 6), copy
   `mkosi.output/` to a stick.
2. On the appliance: plug in the stick and allow it once (the shell: **Settings, USB, Allow once**, with the operator's
   PIN and key; or as operator `run0 usbguard allow-device <id>`), then, as operator,
   `run0 /usr/libexec/purser/purser-update <stick>/mkosi.output`, then `systemctl reboot`.
3. It refuses an unsigned, altered, older or DEV release before writing anything (`purser-update-verify`), and any
   version older than the highest this machine ever blessed (the version floor, `/var/lib/purser/update/version-floor`,
   raised after each good boot and never lowered: booting an older slot by hand does not lower it).
4. The new version boots **on trial** (3 tries). Before `boot-complete.target`, `purser-boot-check` (the platform) and
   `purser-health-check` (Purser: the key host runs; N2's key unseals under this boot's signed PCR 11 policy and N2
   stays up; not below the floor) must pass, or the try is not blessed and the machine reboots; after the third,
   systemd-boot boots the previous version. `run0 purser-status` shows `Boot counting  blessed` once it is kept.
   A power cut during the installation leaves the running version as the first choice: the new boot file is written last,
   when the rest of that version is there. Run `purser-update` again; it starts that slot anew. It refuses while the
   running version is itself still on trial.
   Firmware's own downgrades are refused by the BIOS's "Secure Rollback Prevention" (Part C).

With a release host set (Settings, Updates; empty by default), `purser-update-check` fetches only a release's signed
metadata from it every day and the shell's Updates screen shows whether a newer, verified version exists; the image
itself still comes by stick and is installed by the operator. A **candidate** release installs only when Settings,
Updates allows candidates.

**Firmware and dbx.** fwupd's online metadata refresh is off (its timer is disabled: firmware comes as offline cabinet
files). Download Lenovo's `.cab` for the X1 Carbon Gen 12 from LVFS on the build machine, then
`run0 fwupdmgr install <file>.cab` (fwupd checks the cabinet's signature). In dedicated mode the disk is bound to PCR 7,
so a firmware or dbx change asks once for the recovery key; afterwards re-bind with the first-boot command
(`systemd-cryptenroll … --wipe-slot=tpm2 --tpm2-with-pin=yes --tpm2-public-key=/usr/lib/purser/tpm2-pcr-public-key.pem
--tpm2-public-key-pcrs=11 --tpm2-pcrs=7`).

## Part G. From dual-boot to dedicated

Back up anything on Windows you still need, then repeat part C with `--mode dedicated` (it erases the disk, Windows
included) and, in step C5, "Clear All Secure Boot Keys" with lists made by `make-sb-auth.sh --mode dedicated`. The
appliance's state partition is erased too: run part D again (new disk PIN, new on-device keys to register with N1 and
the notary quorum).

## Part W. Purser OS Workstation

The daily desktop with the Purser Vault beside it ([docs/security/purser-os-workstation.md](../docs/security/purser-os-workstation.md)).
**Dual-boot as the transition, dedicated as the end state** (as for the appliance, docs/security/appliance.md): Windows
and its BitLocker volume stay as they are until the Workstation has run for a while; then Windows goes (W9 below). The
dedicated appliance (parts A to G) and the Workstation are two ways to use the ThinkPad; the strongest setup is still
the appliance on its own machine.

**Get Purser OS, in order.** Each step is below, with its check.

| Step | Where | What | Done when |
|---|---|---|---|
| Look first | any machine with a clone | `npm ci`, then `npm run os:preview`: the apps on a sample machine at `http://127.0.0.1:8470/`, offline, made-up data ([workstation/OFFLINE.md](workstation/OFFLINE.md)) | the apps open in your browser |
| W1a | GitHub | our own copy of the Fedora base: the `Purser OS base copy` workflow, the package made public once, the re-pin merged | `npx tsx appliance/workstation/scripts/repin-base.ts --check` says `current` |
| W1 | the build machine, then GitHub | the image's signing key; the public half committed; the `workstation-image` workflow run with `publish: true` | `ghcr.io/agamemnon-coder/purser-os-workstation:latest` exists, signed |
| W0, W2 | Windows, then the installer | BitLocker's recovery key kept off the laptop; Windows shrunk; Fedora Silverblue 45 installed into the free space, encrypted | the boot menu offers both systems |
| W3 | the new Silverblue | the key and the signature policy on `/etc`; `bootc switch --enforce-container-sigpolicy` | `bootc status` shows the image, signed |
| W3a | Purser OS | the preview: the password logs in until a security key is enrolled; nothing that needs the PIN and key is loosened | you are at the desktop |
| W4, W6, W7 | Purser OS, before the key | the disk bound to the TPM and a PIN; the Claude and read-only tokens sealed in Settings; Move from Windows | you work on the desktop; what needs the PIN and key is still refused |
| W5, W6, W7a | Purser OS, with the key | the operator and the vault; the tokens sealed on the secure screen; the key for login and unlock; the tamper seal | `purser vault` shows `vault ready` |
| W8 | Purser OS | the checks | `purser status` all green, or saying why |
| W9 | after a month | Windows goes; the whole disk is Purser OS | W3 to W6 done again on the whole disk |

**The vault in the published image.** The workflow builds the image with the vault's placeholder
(`workstation/vault/out/PLACEHOLDER`): it boots, but has no vault: `purser-vault-measure` refuses and the Security
Center says so. The vault's own image (`rootfs.erofs` and the pinned kernel) comes from `workstation/vault/build-vault.sh`
on a machine with KVM and mkosi; an image built with it in `vault/out/` (the commands at the top of
`workstation/Containerfile`) carries the vault. W5's vault step needs that image.

**W0. Before anything changes.** In Windows: note the BitLocker recovery key (Microsoft account or `manage-bde
-protectors -get C:`) and keep it off this laptop; back up; export the Wi-Fi networks you want to keep onto a USB stick
(`netsh wlan export profile key=clear folder=E:\`), copy Edge's or Chrome's `Bookmarks` file there if you like. In the
firmware (F1): Secure Boot on, Intel VT-x and VT-d on, Kernel DMA Protection on, the TPM on, a Supervisor password.

**W1a. Our own copy of the base.** Fedora deletes each daily image within days, so the build uses a copy in this
repository's registry. On `main`: Actions, `Purser OS base copy`, Run workflow (only the repository's owner can). The
first time, make the package `fedora-silverblue` public (Packages, Package settings, Change visibility). Then, on a
branch, `npx tsx appliance/workstation/scripts/repin-base.ts --write` and a pull request. Without the copy the image
build stops at its first step and says which of these is missing. Again whenever Fedora has something newer.

**W1. The image's signing key (once, on the build machine, not the ThinkPad).** Make a sigstore key pair with
`podman`/`skopeo generate-sigstore-key --output-prefix purser-ws` (keep the private key and its passphrase offline),
commit the public key as `appliance/workstation/keys/image-signing.pub`. On GitHub: Settings, Environments, New
environment `workstation-signing`; under Deployment branches and tags, Selected branches and tags with the rule `main`;
and in it the secrets `WORKSTATION_SIGNING_KEY` and `WORKSTATION_SIGNING_PASSPHRASE` (not as repository secrets, which
every workflow may ask for). Then run the `workstation-image` workflow with `publish: true` on main: it builds, lints, signs and pushes `ghcr.io/agamemnon-coder/purser-os-workstation`.
`main` takes changes only through a pull request, so the public key goes in through one. Without the
secrets or the public key, the publish job refuses: nothing is published unsigned. The workflow's image has no vault
(see "The vault in the published image" above).

**W2. Dual-boot install.** In Windows, shrink the Windows volume (Disk Management, "Shrink volume": at least 120 GB
free). BitLocker stays on: Windows can shrink an encrypted volume. Boot Fedora Silverblue 45's installer from a stick,
install into the free space only (Custom, "Reclaim" nothing; let it create `/boot/efi` in the existing ESP), with disk
encryption on. Do not touch the Windows partitions.

**W3. Switch to Purser OS Workstation, signed.** On the new Silverblue, as root (its `/usr` is read-only, so the first
policy goes on `/etc`): `install -D image-signing.pub /etc/pki/containers/purser-ws.pub`, add the `ghcr.io/agamemnon-coder/purser-os-workstation`
entry of `appliance/workstation/rootfs/etc/containers/policy.json` to `/etc/containers/policy.json` with that key path,
and `appliance/workstation/rootfs/etc/containers/registries.d/purser.yaml` to `/etc/containers/registries.d/`. Then
`bootc switch --enforce-container-sigpolicy ghcr.io/agamemnon-coder/purser-os-workstation:latest` and reboot. From now
on the image carries the policy and the key itself; `bootc status` shows it as signed.

**W3a. A preview before the security key arrives.** The image boots and logs in with the password alone until a key is
enrolled: the screen lock's key requirement starts only in Settings, *Your key* (W7a), and until then the Security
panel says it is not on. Everything that needs the PIN and the key (outward actions, an export of the passwords, a
payment's approval) stays refused until the key is there; nothing is loosened for the preview. For a quicker unlock in
the meantime, a ThinkPad's fingerprint reader works with Fedora's own `fprintd` (`fprintd-enroll`, then Settings,
Users, Fingerprint Login): it is in the image's base and needs no third-party package. Face unlock (Howdy) is not in
Fedora's repositories and is not added to the signed image; like a fingerprint it would only ever unlock the screen,
never approve money (X-591-046).

**W4. The disk and the first login.** Bind the disk to the TPM and a PIN (`systemd-cryptenroll --tpm2-device=auto
--tpm2-pcrs=7 --tpm2-with-pin=yes /dev/nvme0n1pN`, the LUKS partition), keep the installer's passphrase as the recovery
key. Log in; the Welcome app opens: it shows this command for your LUKS partition and, on Check, lists the disk's key
slots (`purser-disk-status`, as root, read-only) to mark the step done; it never runs `systemd-cryptenroll` itself. `purser-firstboot` has made USBGuard's policy from the devices plugged in at that
moment (plug in your keyboard, mouse and security keys first), set Flathub to its verified subset, and made the audit's
signing key sealed to the TPM.

**W5. The operator and the vault.** As root: `run0 /usr/libexec/purser/purser-operator-setup` (the operator PIN, twice, and one touch of the
operator's key), then `run0 /usr/libexec/purser/purser-vault-setup <your Purser Cloud host>` (the three words, one touch of the vault's key, the
seed sealed under PCR 7 + 15). It prints the vault passkey's public key: enrol it in Purser Cloud as the post-quantum
leg of the CFO's passkey (Settings, Passkeys). Reboot; `purser vault` shows `vault ready`. For N2's link, write N1's address for
the relay (`/etc/purser/notary-link.conf`: `HUB=<N1's IPv4>:7443`); N2 itself runs inside the vault when its bundle is in
the vault image (see "Limits" in the design page: that step is not wired yet).

**W6. Connect.** In Settings: seal the Claude key and pick your model; seal a read-only GitHub token (Contents and
Actions: read, this repository only) and a Purser Cloud connector token; on the secure screen, seal the dispatch token
(Actions: read and write, this repository only) and, if you use the API, the LinkedIn token (`w_member_social`).

**W7. Move from Windows.** Open "Move from Windows": it finds the Windows volume; BitLocker volumes are shown and left
untouched, so import from the USB stick of W0 (documents in `Documents`, `Desktop`, `Pictures` at the stick's top level,
`Bookmarks`, the Wi-Fi exports). "See what is on it" counts the files first; each import shows its progress and a
summary. Everything is copied from a
read-only mount; nothing on Windows changes. Import the bookmarks in Purser Browser (Bookmarks and lists, Import
bookmarks and settings, Bookmarks HTML file, `~/Windows/bookmarks.html`).

**W7a. The upgrade's protections (5 December 2026).** In Settings, *Your key*: your recovery key on
paper, then a normal FIDO2 key and a spare for login and unlock ([YOUR-KEY.md](workstation/YOUR-KEY.md)). As root, once: `purser-seal new` (photograph the bottom cover's screws with the
printed nonce, docs/security/purser-os-hardening.md section 15), and, if first boot ran before this image,
`purser-integrity init`. A USB device you use (a stick, a dock's keyboard) is blocked until `purser-usb-enrol` lists
it and `purser-usb-enrol <n>` enrols it; a YubiKey needs its OTP keyboard off (`ykman config usb --disable OTP`).
**Before rebooting into this image the first time**, check that `usbguard list-devices` shows the laptop's own keyboard
and touchpad as `with-connect-type "hardwired"` (if not, enrol them first, or pick the previous deployment in the boot
menu to come back). Then open **Status**: every line green or saying why, the uptime probes up.

**W8. Checks.** `purser status` (all green, or says why), `bootc status` (signed, a rollback deployment), `getenforce`
(Enforcing), `firewall-cmd --get-default-zone` (purser), `usbguard list-devices`, `systemctl --failed`. Test the trusted
path: from Approvals, send a test approval; VT 9 shows your three words; press Esc. Test an outward action: Release
centre, "Run publish.yml as a dry run": the secure screen asks your PIN and key; the audit log shows it.
The whole test, in order and with the way back at each line: [docs/purser-os-laptop-test.md](../docs/purser-os-laptop-test.md).

**W9. The full switch (after a month of dual-boot).** When nothing is left on Windows: back up `~/Purser` and `~/Windows`,
then reinstall Silverblue 45 on the whole disk (this erases Windows and its BitLocker volume; the recovery key is then
moot) and repeat W3 to W6; or write the signed image to the disk directly from a live system with `bootc install
to-disk --enforce-container-sigpolicy` from the image itself. The vault's seed is sealed to this installation's TPM
state: run W5 again and enrol the new public key in Purser Cloud (revoke the old one).
