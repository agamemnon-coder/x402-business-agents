# Purser OS hardening: what was borrowed, from whom, and what it closes

Branch `purser-os-hardening` (4 December 2026), on Purser OS v2. Every control below is real code in `appliance/hardening/`
(or `src/attest/`, `src/notary/revocation.ts`), tested without the ThinkPad in `test/purser-os-hardening.test.ts` and
`test/attest-tpm2.test.ts`. What only the X1 Carbon Gen 12 can show is said per item. The Settings rule holds for all of
them: turning a protection on is one click; turning it off (or anything that can destroy keys, install firmware or grant
an app more) needs the operator's PIN and a touch of the security key, and is logged. Test money only.

| # | Control | Source project (its own docs) | Threat it closes | Where |
|---|---|---|---|---|
| 1 | DisposableVMs for untrusted files; "convert to trusted PDF" | Qubes OS [DisposableVMs](https://doc.qubes-os.org/en/latest/user/how-to-guides/how-to-use-disposables.html), [qubes-app-linux-pdf-converter](https://github.com/QubesOS/qubes-app-linux-pdf-converter) | A malicious invoice, PDF or attachment exploiting a parser on the machine that holds the keys | `src/dispvm.ts`, `dispvm/vm/`, `purser-dispvm@.service` |
| 2 | Boot TOTP sealed to the PCRs (anti-evil-maid) | [tpm2-totp](https://github.com/tpm2-software/tpm2-totp), [Heads TPM TOTP](https://osresearch.net/Keys/#tpm-totp) | Firmware, its settings or Secure Boot's keys changed while the laptop was out of sight; typing the disk PIN into a fake prompt | `src/totp.ts`, `purser-totp-enrol`, `purser-totp-show`, the splash panel |
| 3a | Auto reboot after N hours locked (default 18) | [GrapheneOS features](https://grapheneos.org/features) (auto reboot) | Keys in RAM on a powered, locked, stolen laptop (cold boot, DMA) | `src/graphene.ts`, `purser-auto-reboot.timer` |
| 3b | Duress PIN (off by default) | GrapheneOS [duress PIN](https://grapheneos.org/features#duress) | Coercion to unlock | `purser-duress-check`, `purser-ask-password-agent` (initrd), PAM |
| 3c | Per-app network permission | GrapheneOS "Network" permission; `flatpak override --unshare=network` (flatpak-override(1)) | An app phoning home or exfiltrating | `apps.network`, nftables `socket cgroupv2`, `purser-appnet-sync` |
| 3d | hardened_malloc preloaded | [GrapheneOS hardened_malloc](https://github.com/GrapheneOS/hardened_malloc), as [secureblue](https://secureblue.dev/features) ships it | Heap memory-corruption exploits in every dynamically linked program | `mkosi.build.hardening.chroot`, `tmpfiles.d/purser-hardening.conf` |
| 4 | Lockdown Mode | Apple [Lockdown Mode](https://support.apple.com/en-us/105120) | The rare targeted attack: JIT bugs, document previews, new USB devices, optional egress | `src/settings.ts` (render, commands) |
| 5 | secureblue kernel arguments, sysctls, userns policy, disabled services | secureblue [kargs](https://secureblue.dev/articles/kargs), [sysctl](https://github.com/secureblue/secureblue/blob/live/files/system/usr/lib/sysctl.d/55-hardening.conf), [userns](https://secureblue.dev/articles/userns), [features](https://secureblue.dev/features) | Kernel attack surface, speculative-execution leaks, user-namespace privilege escalation | `mkosi.conf.d/50-hardening.conf`, `91-purser-secureblue.conf`, `service.d/50-purser-userns.conf`, `05-purser-secureblue.preset` |
| 6 | Signed, expiring timestamp per release | [TUF specification](https://theupdateframework.github.io/specification/latest/) (timestamp role, client workflow 5.4) | Freeze attacks ("no update" while one is withheld), rollback of the metadata | `src/tuf.ts`, step 6 of `purser-update-verify` |
| 7 | Remote attestation to N1 and Purser Cloud | [Keylime](https://keylime.dev/) (registrar, verifier); TPM 2.0 Library Parts 1-3 | A tampered N2 laptop co-signing; "boot verified" being only N2's own word | `src/attest/tpm2.ts`, `src/attest/deviceAttestation.ts`, `purser-attest` |
| 8 | Local triage model on the NPU | OpenVINO (Fedora: `openvino`, `python3-openvino`, `libopenvino-intel-npu-plugin`, `intel-npu-driver`, `intel-npu-compiler`) | Dependence on one cloud model for first-pass triage; data leaving the machine | `src/npu.ts`, `purser-npu-triage`, profile `npu-triage` |
| 9a | Login and run0 with the FIDO2 key and its PIN | [pam-u2f](https://developers.yubico.com/pam-u2f/) | A shoulder-surfed or guessed PIN alone opening the session or root | `etc/pam.d/{greetd,login,polkit-1}`, `purser-u2f-enrol` |
| 9b | Encrypted backups, key wrapped hybrid | [restic](https://restic.readthedocs.io/); the repository's X-Wing envelope (`src/crypto/pqenc/`) | Loss of the laptop's data; a backup stick that opens without the owner | `src/backup.ts`, `purser-backup.service` |
| 9c | Firmware panel | fwupd [Host Security ID](https://fwupd.github.io/libfwupdplugin/hsi.html) | Blindness below Secure Boot (Boot Guard, ME, SPI lock, dbx age) | `src/firmware.ts` |
| 10 | Report a lost laptop | Purser's passkey ceremony | A stolen N2 key or vault key still trusted | `src/notary/revocation.ts`, `purser-lost-check`, `purser-lost-wipe` |
| 11 | Signed rescue USB | systemd's ParticleOS model (signed UKI, verity /usr) | A broken update or hardware change with no trusted way back | `rescue/`, `src/rescue.ts` |
| 12 | Platform passkeys | [passkeyd](https://github.com/bjn7/passkeyd) (v1.9.3, Nov 2026); see also [tpm-fido](https://github.com/psanford/tpm-fido), [credentialsd](https://github.com/linux-credentials/credentialsd) | Phishable passwords for the desktop's other web logins | `src/platformPasskey.ts`, profile `platform-passkeys` |
| 13 | Independent rebuild check | Reproducible Builds; GitHub build provenance | A compromised build machine | `src/rebuild.ts`, `scripts/rebuild-check.sh`, `.github/workflows/purser-os-rebuild.yml` |
| 14 | App permissions manager | [Flatseal](https://github.com/tchx84/Flatseal); flatpak-override(1), flatpak-metadata(5) | Apps holding more than they need (sockets, devices, folders, portals) | `src/flatpakPerms.ts`, the Security Center |
| 15 | Tamper seal: screws photographed with a nonce, PCRs 0/2/4/7 checked at boot | [Heads](https://osresearch.net/) (measured-boot checks before the PIN); tamper-evident nail-polish seals (common practice for travelling laptops) | A laptop opened or its firmware changed while out of sight | `purser-seal`, `purser-seal-check.service` |

## 1. DisposableVMs

A file enters only through the inbox (`/var/lib/purser/dispvm/inbox`): `admitInput` refuses a relative path, a symlink,
anything that resolves outside the inbox or under the vault, the keys, `/home`, `/etc` or `/run/purser`, an unknown type
(PDF, PNG and JPEG only, by magic bytes) and anything over 32 MiB. A fresh Firecracker microVM (the research sandbox's
pinned binaries, under the jailer, its own user `purser-dispvm`) boots with exactly three drives: its read-only root,
the input (read-only) and a fixed-size output device. **No network device, no vsock, no host share**; its kernel is
built without `VIRTIO_NET`, `VSOCKETS` or `INET`. Inside, `pdftoppm`/`pdftotext` (or ImageMagick for images) render the
pages; the guest writes only width, height, RGB pixels and UTF-8 text. The host reads those numbers under hard limits
(`parseOutput`), strips control, bidirectional and zero-width characters from the text, and writes a **new PDF from the
pixels alone** plus PNGs and the text. The rebuilt PDF is scanned (`activeContent`) and refused if it held any active
name. The jail is deleted whatever happened. Purser's invoice reading uses this path through `src/ap/pdfText.ts`'s
`usePdfReader` hook (the reader to install is the DispVM's; see follow-ups). **Tests:** a hostile PDF with a JavaScript
OpenAction, a link, a launch action, an embedded file and a form comes out with none of them and still readable; the VM
spec has no network device; every refused path. **ThinkPad only:** the VM itself (KVM).

## 2. The boot TOTP

tpm2-totp is not packaged in Fedora 45, so the same scheme is done with tpm2-tools: a 20-byte secret in TPM NV index
`0x018094AF` whose **only** read authorisation is TPM2_PolicyPCR over PCRs 0, 2 and 7 (configurable, firmware PCRs only,
0 and 7 always); no owner or auth read. `run0 purser-totp-enrol` shows the QR code once, checks the code by unsealing
exactly as the boot does, and shreds the secret. In the initrd, before the disk PIN, `purser-totp-show` puts the code on
the splash in large digits ("compare with your authenticator app"), or a red "NO BOOT CODE: do not type your PIN" when
the TPM refuses. **Owner steps:** enrol after the first boot and after every firmware update (PCR 0 changes).
**Tests:** RFC 6238 vectors, the bash and TS codes agree, the PCR policy digest, and against swtpm: enrol, the code
matches, the NV index has no owner read, an extended PCR 7 shows no code.

## 3. GrapheneOS-style controls

- **Auto reboot** (Security Center; 6-72 h or off; default 18): "locked" is no active unlocked user session; counted
  from boot if nobody unlocked since; never during an update install.
- **Duress PIN** (off by default). At the disk prompt (Purser's initrd password agent, which replaces systemd's Plymouth
  agent) or the login (PAM `pam_exec`, before `pam_unix`), the duress PIN runs TPM2_Clear: the storage seed changes, so
  every TPM-sealed key is gone (the vault's, N2's, the systemd credentials, the TOTP, the disk's TPM slot); at the login
  the sealed-key files in `/usr/lib/purser/duress/targets.conf` are removed too; scope "disk" also erases the LUKS2 key
  slots. Then it fails like a wrong PIN. **Trade-offs, read before enabling:** destroying data under coercion can be an
  offence (obstruction, destruction of evidence) in some jurisdictions and can provoke a coercer; a forensic examiner may
  see that a wipe happened (a cleared TPM, missing files), and the record of a duress PIN exists (a salted SHA-256 in
  `/etc/purser/duress` and a TPM NV index, which also reveals that one is set; guessing it offline yields only the duress
  PIN). The data stays readable with the owner's split recovery key in "vault" scope. Without Plymouth (a console
  fallback), the disk prompt is systemd's console agent and does not check it.
- **Per-app network:** a Flatpak override `shared=!network;` for every app unless allowed (Lockdown: all), and an nftables
  table rejecting the sockets of any denied app's cgroup (`app-flatpak-<id>-*.scope`), synced every 5 s; the override is
  the primary control, the kernel set the backstop.
- **hardened_malloc** (GrapheneOS, tag 2026113000, commit `c5b1ae0b…`) built in the image and preloaded by
  `/etc/ld.so.preload` (made by tmpfiles at boot, so the build never runs with it), with `vm.max_map_count = 1048576`.
  Statically linked programs (Firecracker) are unaffected. **ThinkPad only:** compatibility of every program with it.
- **CPU control-flow protection** (P05-031): the Security Center reads, never sets, whether every CPU has Intel CET
  shadow stack (`user_shstk`) and indirect branch tracking (`ibt`), or Arm pointer authentication (`paca`) and branch
  target identification (`bti`), from `/proc/cpuinfo`, and lists each vulnerability
  `/sys/devices/system/cpu/vulnerabilities/` reports as still vulnerable (`appliance/hardening/src/cpu.ts`,
  `test/purser-os-cpu-protections.test.ts`). A laptop without them shows Off, never counted as protected. Not done: the
  userspace shadow stack is the kernel's and glibc's to turn on per program; no image setting forces it yet.

## 4. Lockdown Mode

On (one click): Chromium's `DefaultJavaScriptJitSetting: 2` (no JIT, so no WebAssembly), `AlwaysOpenPdfExternally`
(previews go to the DisposableVM; `/etc/purser/lockdown.conf` says `PREVIEWS=dispvm`, `KNOWN_ONLY=1` for the apps), the
device APIs and downloads off; USBGuard rejects every hot-plugged device except the enrolled security keys (so Lockdown
can still be turned off); `usb.allow_once` and firmware installs are refused; the optional egress users
(`purser-fetch`, the secure browser and their proxies, the sandbox proxy) get nothing out; the optional services are
masked for this boot; every app loses its network. Off needs the PIN and the key.

### Panic lock (X-591-054)

`Ctrl+Alt+Shift+L` from any screen, or the Security Center's button, asks settingsd for `panic.lock`. It runs three
steps in order: it stops every agent (`purser-assistant@*`), takes down the link to N1 (`wg0`, so nothing is
co-signed), and ends the approver's session. Each step runs even if the one before it failed, and the answer names any
step that did not happen. The time is written to `/var/lib/purser/panic/last.json`. It only takes things away, so it
needs no PIN. Undoing it is the operator's job (PIN and security key) or a reboot. Tests are in
`test/purser-os-hardening.test.ts`.

**Travel mode** (`travel.start`, a button in the Security Center) turns on Lockdown Mode and sets the automatic reboot
to within 6 hours (unless a shorter one is already set), so keys go back to rest. It then pulls the panic lock. What
was set before is kept in `/var/lib/purser/travel.json` for the operator. Ending it (`travel.end`) needs the PIN and
the security key, and Lockdown is then turned off separately, in Settings.

## 5. secureblue, merged

Kernel arguments from secureblue's "standard" list that `mkosi.conf` did not already set (Intel only; `loglevel` and
`rd.emergency` keep Purser's values), plus `bdev_allow_write_mounted=0` and `oops=panic` from its "unstable" list;
`nosmt=force` is not adopted (it halves the cores; `mitigations=auto,nosmt` already disables SMT where needed). Sysctls:
only those not in `90-purser.conf` (the test holds the two files to no common key; Purser's `ptrace_scope = 2` stays).
User namespaces: secureblue confines them with SELinux; Purser OS, until SELinux enforces, denies them to every system
service (`RestrictNamespaces=~user` type-wide) and allows them for the user manager (Flatpak), the browser and the
greeter. **Trivalent** is not in Fedora's repositories (secureblue's own), so it is not adopted; Lockdown carries the
policies that matter for this kiosk. Services secureblue disables (cups, geoclue, passim, avahi, ModemManager…) are
disabled by preset; sshd is left to the remote-admin profile.

## 6. TUF-style freshness

Each release gets three signed files, in the shape of The Update Framework's roles:

| File | Signed by | Says |
|---|---|---|
| `timestamp.json` | the release key and the timestamp key | which release is current, until when (at most 31 days); the hash and length of SHA256SUMS and of `snapshot.json` |
| `snapshot.json` | the timestamp key | which `targets.json` is current, by version, hash and length |
| `targets.json` | the release key, under its own context `purser.appliance-targets/v1` | every file of the release with its hash and length, the version, the channel and the security version |

The device walks them in that order (`checkRepository` in `appliance/hardening/src/tuf.ts`). A part of another release,
though validly signed once, is not the one named above it and is refused (mix-and-match); each role's version only
rises on a device; files must be exactly SHA256SUMS's, each of the signed length; a security version below the running
image's is refused before a byte is written. Tests: `test/purser-os-tuf-roles.test.ts`.

The timestamp: version (only rises), expiry (at most 31 days), the release, SHA256SUMS's hash and
length; signed twice: SLH-DSA-SHA2-192s by the existing release key under its own context
`purser.appliance-timestamp/v1`, and Ed25519 + ML-DSA-65 by the timestamp key (the scheme of Purser OS's signed bundles).
`purser-update-verify` step 6 refuses a missing, expired, too-long, rolled-back (lower version, or same version with
other content), wrongly signed or mismatching timestamp; the update check fetches it and the Updates centre shows the
freshness. **Owner steps:** `purser-hardening timestamp-keygen` once on the offline machine, commit the public file as
`appliance/pins/appliance-timestamp-keys.json`; per release and at least every 31 days, `timestamp-sign` offline (it writes all three files).

## 7. Remote attestation

`src/attest/tpm2.ts` parses TPMS_ATTEST, TPMT_PUBLIC and TPMT_SIGNATURE, verifies the AK's signature, our nonce, and the
PCR digest; `makeCredential` does TPM2_MakeCredential in software (KDFa, AES-CFB, OAEP "IDENTITY") so the AK is bound to
the EK, whose certificate must chain to a pinned manufacturer root. The policy pins the AK's Name, firmware PCRs 0/2/7,
and PCR 11 by the **signed PCR policy digests of the blessed releases** (systemd-measure's `.pcrs`), plus an optional IMA
allowlist (replayed into PCR 10). `mayCoSign` is N1's rule: a passing attestation younger than `max_age_seconds`, from a
laptop not reported lost. **Tests:** a quote recorded from swtpm (fixtures) and every refusal; with swtpm installed, live
credential activation for the right AK and not for another. N1's link hub calls it on every link
(`notary/src/linkAttestConfig.ts`).

**The engine's own feed** (`src/notary/deviceFeed.ts`; routes `POST /v1/engine/notary/devices`, `.../{device}/nonce`,
`.../{device}/attest`). The payment guard (`src/notary/guard.ts countedQuorum`) counts a laptop's N2 co-signature only
while that laptop's latest attestation, checked by the engine itself, passed within the policy's max age, and never
after a lost report. The owner pins the laptop's device policy and its N2 key in the engine (a signed-in owner with a
fresh passkey; only tightens: until then the key counts as before). The engine hands out a one-time nonce, the laptop
quotes over it, and the engine checks the quote against the pinned policy (`attestDevice`). No verdict is taken on
anyone's word; a failing quote is recorded too. **Owner steps (on the device):** enrol the laptop's TPM
(`purser-attest enrol` and `activate`, as for N1) and write its `purser.device-attestation-policy/v1`; pin it with N2's
key id (`notary-n2 --public`) through `POST /v1/engine/notary/devices`; make the laptop its **device-attest key**
(`POST /v1/security/device-attest-keys` with `{ device, name }`: a signed-in owner with a fresh passkey; shown once) and
seal it on the laptop as the credential `purser-device-attest-key`
(`systemd-creds encrypt --with-key=tpm2 --name=purser-device-attest-key - /etc/credstore.encrypted/purser-device-attest-key`);
then write `/etc/purser/attest-feed.conf` with two lines, `url=https://<Purser Cloud's host>` and `device=<the
device name in its policy>`. From then on `purser-attest-feed` (P07-017, 12 Dec 2026) fetches the engine's nonce,
runs `purser-attest quote` over exactly it and posts the evidence to `.../attest`: every 10 minutes
(`purser-attest-feed.timer`, enabled in the image) and at every trigger of `purser-attest.service` (each boot, so
after every update and recovery; daily; after every change under `/etc/purser`). It reads the config, never sources
it; it takes an `https://` host only; the key goes in a header file, never on a command line; an engine that gives
no nonce (a lost laptop: 409) gets no quote; a failing verdict fails the unit with the engine's reason. A policy with
`max_age_seconds` under 15 minutes needs a shorter `OnUnitActiveSec` in a drop-in. Until the first passing quote the
laptop's N2 co-signatures do not count, so pin a laptop only once the feed is configured. Tested with curl and the
TPM faked: test/purser-os-attest-triggers.test.ts.

**The BIOS settings in the quote** (`src/attest/biosEvidence.ts`, 24 Dec 2026). The PCRs do not say that the supervisor
password was taken off or the boot order was opened. The engine's nonce answer says `bios: true`; the laptop then reads
its settings (think-lmi, read only: `appliance/hardening/src/biosSettings.ts`), and `purser-attest quote <nonce> --bios`
has the TPM sign over SHA-256("purser/attest-bios/v1\n" || nonce || SHA-256(the settings' exact text)) in place of the
bare nonce. Settings that were changed, left out or taken from another quote fail the quote. What it proves: this is what
the signed system in that quote read from its BIOS. A BIOS that lies to its own system is not found this way. A policy may
say `bios: { required, must_be_on }`; without it the settings are only recorded in the verdict, and an older image that
sends none still passes. N1's link (`quote-stdin`) carries no settings yet. **The way back:** settings that cannot be read
never stop a quote (it is made without them). A policy is pinned once and one laptop is one device, so a policy refuses
only what the owner can put right on the laptop: a setting that is off is turned on in the BIOS (F1 at start; keep the
disk's recovery key at hand) and the next quote passes; a setting this model does not offer is recorded, never refused.
`required` refuses a laptop that sends no settings at all: pin it only after a verdict showed them once, and if a later
image loses them, roll that image back. A laptop that fails keeps working and the CFO keeps approving with Face ID; only
its notary key stops counting. Tested: test/attest-bios.test.ts (a software key signs
the quotes; the real TPM and the real setting names are the ThinkPad's to confirm).

**What started, proved (P05-009, 25 Dec 2026).** The PCRs say that a boot was an allowed one; the firmware's boot event
log says what was measured to get there. The engine's nonce answer now says what it takes for this laptop: `pcrs` (the
PCRs its pinned policy names, so a policy may name PCR 4 too), `boot_log`, `release` and `recovery`; `purser-attest-feed`
hands that to `purser-attest quote`, which sends the log (`binary_bios_measurements`) along. The log needs no trust of its
own: `src/attest/eventLog.ts` replays it, and every PCR the policy names must come out exactly as the TPM quoted it over
this nonce. Then each boot application in it must be one the policy lists (`boot_log.applications`: the shim, the UKIs),
and an event type the policy refuses (an option ROM's driver) stops it. Refused, and tested as such: a log of another boot,
one event left out, no log where the policy requires it, a replayed quote, an old nonce, another TPM.

**Checked by someone else (P05-009, P05-033).** The engine keeps the last evidence it judged for each laptop, whole. An
owner reads it (`GET /v1/engine/notary/devices/{device}/evidence`) and gives it to whoever should not have to take
Purser's word, with `scripts/verify-laptop-evidence.py`: Python's standard library only, no network, no code shared with
the engine, written from the TPM and TCG specifications. It checks the key, the signature, the nonce with what is bound
into it, the PCRs, the release, the boot log and the IMA list again, and says so when the engine recorded another verdict
or when the policy in the file is not the one you kept (`--policy`). test/laptop-measured-boot.test.ts gives both the same
good and bad evidence. It cannot see whether the nonce was fresh or whether the key lives in a real TPM; nobody outside
Purser runs it as a service yet.

**New releases, and one taken back (P05-033).** A policy may pin the key the releases' PCR 11 is signed with (`pcr11_key`,
the SHA-256 of its DER; the disk is sealed under the same signature). The laptop then sends that signature for the boot it
quotes (`/run/systemd/tpm2-pcr-signature.json`), the engine works the digest out from the quoted PCR 11 itself, and a new
release needs no new pin (`src/attest/releaseKey.ts`). An owner takes a release, a firmware value or a boot application
back with `POST /v1/engine/notary/measurements/withdrawn` (a fresh passkey; every owner is told): a laptop whose last
passing quote had it stops counting at once, and none that measures it attests again, whatever its policy or the release
key says. It is never undone; the laptop is updated.

All of this is the engine's check, the one the payment guard reads. N1's own check over its link still asks for PCRs 0, 2, 7
and 11 and no log, and does not hear of a withdrawal: a policy pinned on N1 names no PCR 4 and requires no log.

**The device-attest key** (`cloud/src/auth.ts DEVICE_ATTEST_PREFIX`) is bound to one device: read scope, at most 90
days, and it calls that device's `.../nonce` and `.../attest` and nothing else (every other route and every other device
answer 403). The two routes take **only** that key: an admin key, a session or another device's key is refused, so a
stolen admin key can no longer spend a laptop's nonces or post a failing quote that takes its N2 key's trust away, and
the laptop holds no admin key at all. A lost-laptop report for the device revokes its device-attest keys in the same
batch as the report (`cloud/src/deviceLost.ts`), and none is made for a device reported lost (409). Tested:
test/notary-attestation-feed.test.ts, test/cloud-device-attest-key.test.ts.

**The firmware of extra cards (P05-014).** A network card, a graphics card or a dock brings firmware of its own that runs
before the system (an option ROM), and the measured boot has its hash. When the laptop's proof covers PCR 2 and carries the
boot log, the engine lists each one with its hash and the place the firmware gives for it, and compares them with the first
known-good proof (`src/attest/eventLog.ts cardRoms`, `src/notary/deviceFeed.ts`). A new one is named in the refusal and on
the Laptops page, where the owner is asked whether they added a card. The list is only believed when the log replays to
the PCR 2 the TPM quoted; the place is what the firmware says, not something the TPM proves.

## 8. The local model

Fedora 45 packages OpenVINO with the NPU plugin and the NPU user-space driver; OpenVINO GenAI is not packaged, so the
model is a small sequence classifier (OpenVINO IR + WordPiece vocab), pinned by SHA-256, run by `purser-npu-triage`
(socket-activated, user `purser-ai`, no network, the NPU device only) on the NPU when OpenVINO lists one, else the CPU.
Its answer is three scores, zod-parsed into advice; it never reaches a command, a setting or an approval. No model is
committed: the runner answers `no_model` until the owner installs one and pins its hash.

## 9. Login, backups, firmware

- greetd, the console login and polkit (run0): faillock, the duress check (login only), the account PIN, then for an
  enrolled person (`run0 purser-u2f-enrol <user>`, group `purser-u2f`) pam_u2f with `pinverification=1 userpresence=1`.
- restic to the backup stick; its password a TPM-sealed systemd credential, and wrapped with X-Wing to the owner's
  recipient key beside the repository (restore path). Never on a command line. **Owner steps:** put the recipient
  public key at `/etc/purser/backup-recipient.pub`; `systemd-creds encrypt --with-key=tpm2 --name=purser-backup.password`
  of `purser-hardening backup-password`.
- Firmware panel from `fwupdmgr security --json` and `get-devices --json`: Boot Guard (enabled, verified, ACM, policy,
  OTP), ME version and modes, SPI lock, Secure Boot, dbx version and age; cabinet files from a stick, installed with PIN +
  key. **ThinkPad only:** every value.

### The lid and the TPM's lockout (P05-021, P05-007)

- **Closing the lid powers off** by default. The disk key leaves RAM, so a laptop taken shut offers no cold-boot or
  DMA window (`logind.conf.d/50-purser.conf`). Settings, Screen lock can make the lid suspend instead; that is a
  loosening and needs the operator's PIN and key.
- **What is in RAM, state by state** (the review, 25 Dec 2026). The disk's key is in RAM whenever the machine runs; the
  question is what someone who takes it can do with that.

  | State | The disk key | What stands in the way | What is left |
  |---|---|---|---|
  | On and signed in | in RAM | the screen locks when the key is pulled or after idling; the IOMMU is strict, so a device on a port reads no memory | a person at an open screen |
  | On and locked | in RAM | as above, and it reboots after 18 hours locked | the hours until then |
  | Lid closed | gone | it powers off (the default) | the seconds until RAM fades |
  | Suspended (only if chosen in Settings) | in RAM | the login on waking; the IOMMU | the whole time it sleeps: the reason it is not the default |
  | Hibernated | never | off three ways: `sleep.conf.d/50-purser.conf`, kernel lockdown, no swap on disk | nothing |
  | Reset while on, then started from a stick | in RAM until wiped | the firmware is asked to wipe RAM at the next start (`purser-ram-wipe.service`, on every boot), and Secure Boot starts only what its keys signed | a firmware that ignores the request; the first seconds of a boot, before it is asked |
  | Off | gone | the TPM and the PIN open the disk, and only for this boot chain | the PIN itself |

  Freed memory is cleared at once (`init_on_free=1`), so what a closed program held is not lying about. Not stopped by any
  of this: memory chips cooled, taken off the board and read. **Not tested on the ThinkPad yet**: that its firmware honours
  the wipe (`purser-ram-wipe check` says whether it offers it), and a cold-boot attempt itself. Tests:
  test/purser-os-power-states.test.ts.
- **The TPM's dictionary-attack lockout** is set once on the device by `purser-tpm-lockout.service`. After 32 wrong
  PINs guessed against the TPM (the disk unlock, the boot TOTP, the duress check) the TPM locks. One try comes back
  every 10 minutes, and the lockout hierarchy waits 24 hours after a failed use. To recover, wait for the counter to
  decay, or use the lost path's TPM2_Clear, which ends every sealed key. Nothing in Purser OS resets the counter.
  Tests: `test/purser-os-tpm-lockout.test.ts`. Not run on the ThinkPad yet.

## 9e. A throwaway window shares nothing unless asked

An untrusted file opens in a VM that can share nothing: `appliance/hardening/src/windowShare.ts` reads the VM's own start
file before it starts and stops at anything but its three disks (a network, a vsock, a shared folder, a fourth disk, a word
it does not know), and there is no option to ask for one. A remote desktop to the owner's own server is closed as well,
in every direction the `.rdp` format knows; the owner may ask for a file that shares the clipboard, which says so in its name,
and the next one is closed again. A file that was saved opens the same way each time: delete it after use. `test/purser-os-window-share.test.ts`; the VM itself has not run on the laptop yet.

## 9d. No service can use up the machine

Every unit of both images has a limit on memory and on processes, or a written reason why not
(`test/purser-os-limits.test.ts` holds the list: one short step at a start or a stop, the initrd, the health check).
What the approval needs has the opposite: `purser-shell`, `purser-lock`, `purser-browser` and `purser-settingsd` on the
appliance, `purser-gated`, `purser-vault-broker` and the two secure screens on the workstation have a minimum of memory
reserved (`MemoryMin=`, and 1 GB for the slice they are in) and more of the processor when it is scarce. There is no
Landlock: systemd's own closing-in (what a unit sees, writes, reaches and calls) already covers these services. The
numbers are chosen, not measured on the laptop.

## 10. A lost or stolen laptop

The owner signs a `purser/device-lost/v1` report with their passkey, in the report's own domain, never the approval's
(hash = SHA-256("purser/device-lost/v1" || 0 || JCS(report)); challenge = SHA-256("purser/device-lost/v1" || 1 || hash ||
nonce), the nonce one-time, issued by Purser Cloud). N1, N3 and Purser Cloud each verify it
(`acceptLostReport`) and log the revocations: N2's notary key and the vault's approval keys. `countedWithRevocations`
then drops a revoked key's co-signature from the quorum, and `mayCoSign` refuses the laptop. If the laptop boots online
and receives the report over its N2 link, `purser-lost-check` verifies it with the owner's pinned passkeys and runs
`purser-lost-wipe` (TPM2_Clear and the sealed-key files). **Follow-up:** N3's key-log endpoint that calls it.

**The page (25 Dec 2026).** Purser Cloud, Laptops (`#/laptops`, from Settings, Security; it fits a phone): an owner picks
the laptop, reads what happens, and signs once with their passkey. The page writes the report, hashes it itself and stops
when the server's hash is another one (`cloud/src/consoleLaptops.ts`; test/cloud-laptops-page.test.ts runs the page
against the cloud). A lost laptop that someone asked to let back in stands on the same page, for the owners and the CFO.

**The device itself is revoked by every report.** The company's engine records the reported device (not only the notary
keys a report names; `src/notary/guard.ts recordNotaryRevocations`, `notary_device_revocations`): a report that names
only the laptop's vault keys, or no key at all, still stops the N2 key pinned to that laptop from counting
(`deviceRefusal`), and the engine hands that laptop no attestation nonce and takes no quote from it
(`src/notary/deviceFeed.ts`). Tested: test/notary-attestation-feed.test.ts and test/purser-os-followups.test.ts (a report
with `notary_key_ids: []`).

**N1 hears it at once.** With its trust list on and the sender running on the ledger the laptops are enrolled on, N1 gets the
lost laptops and the withdrawn releases in a signed, numbered list, and stops working when that list is too old ([approval-notary.md](approval-notary.md#the-trust-list)).

**A lost laptop is not enrolled again by one owner (P07-020, 12 Dec 2026).** The engine refuses to pin a device policy
for a laptop reported lost, under its own name (the same or a new N2 key) and under a new name whose policy carries a
lost laptop's TPM attestation key (its AK Name): `src/notary/deviceFeed.ts registerNotaryDevice`. Those two are refused
for good. A new policy also names the TPM itself (`ek_name`, the EK's Name from the enrolment, `enrolChallenge`'s
`ekName`); one without it is not pinned. TPM2_Clear (`purser-lost-wipe`) gives the laptop a new AK but keeps its EK, so a
lost laptop that comes back is recognised. Its TPM with a new AK, under a new device name, is let back in only when all of
these hold (`src/notary/deviceFeed.ts`; since 25 December 2026):

1. **It is the same TPM.** An owner asks (`POST /v1/engine/notary/devices/reenrolments`) with the new policy and the TPM's
   EK and AK themselves (`purser-attest enrol` prints both). Their Names must be the ones the policy pins. The engine makes
   a credential (TPM2_MakeCredential) and answers it; on the laptop `purser-attest activate <file>` prints 64 hex
   characters, and an owner sends those (`POST .../reenrolments/{id}/proof`). Only the TPM that holds that EK opens it, and
   only for that AK, so a copied EK, or an AK of another TPM, stops here. The engine keeps the secret's hash only.
2. **Two people, or one and a wait.** Another person, an owner or the CFO, confirms (`POST .../reenrolments/{id}/confirm`),
   signed in with their own passkey after a fresh assertion. Another account under the same display name is the same
   person, and an account or a passkey that decides here for less than a day is no second person (`cloud/src/deciders.ts`,
   the rule of every loosening), so an owner cannot make one up on the spot. Or the owner who asked confirms alone, **72
   hours** after every owner and the CFO were told of it; when that notice could not be written there is no way alone.

A request lives five days. Any owner can cancel one that waits. Every pinning rule is checked again when it is confirmed,
in one transaction with the pin. One TPM is one device (an EK already pinned to another laptop that is not lost is
refused), one re-enrolment of a lost laptop waits at a time, and the person who asked must still be an owner when it is
confirmed (the Cloud hands the engine the company's current owners). Every owner is told of each step, and each is in the
engine's audit log. Tested: test/notary-attestation-feed.test.ts ("another TPM", "one person alone", "a second person who
is new", the routes). What this does not cover: the first enrolment of a laptop still takes the EK Name the owner posts;
holding that one to a real TPM's maker needs the ThinkPad TPM maker's EK root pinned from a real laptop's chain (hardware).

**The EK names the chip (P05-033, 12 Dec 2026).** Clearing a TPM gives it a new AK but keeps its EK (the endorsement
seed survives `TPM2_Clear`), so a policy now also pins the EK's Name (`ek_name`, from `enrolChallenge`). With it pinned,
a lost laptop's chip is not enrolled again under any name, cleared or not (`registerNotaryDevice`), and a re-enrolment of
a pinned device (a new AK) is accepted only from the EK it first enrolled with (`src/attest/deviceAttestation.ts
reenrolChallenge`, `ekBindingRefusal`); a policy pinned before `ek_name` cannot be re-enrolled, only enrolled afresh with
the owner present. A new laptop is pinned only with its EK: the engine refuses a new policy without `ek_name`, and
`enrolledPolicy` writes it (and the AK's name) from `enrolChallenge`'s own parse of what the laptop sent; a policy pinned
before may be sent again unchanged. Tested: test/attest-tpm2.test.ts, test/notary-attestation-feed.test.ts ("its EK is
the same", "pinned without its EK").
The verifier that decides is still Purser's own engine; anyone can check its last verdict again with another program
(section 7, "Checked by someone else").

**Device-bound passkeys only.** In Purser Cloud (`POST /v1/security/devices/lost/challenge`, then
`POST /v1/security/devices/lost`; cloud/src/deviceLost.ts) the report is signed by the signed-in owner's own passkey, and
only a device-bound one: an assertion whose authenticator data says the credential is backup eligible (a synced passkey,
in iCloud Keychain, Google Password Manager or another synced password manager) is refused, so a copy of the owner's
passkey in a cloud account can neither revoke the company's notary and vault keys nor be used to. That decision stays.
An owner who has no device-bound passkey gets a 403 with the code `device_bound_passkey_required` that says how to add
one; nothing is recorded and the one-time challenge stays usable for five minutes:

1. Start your own passkey enrolment: `POST /v1/users/<your id>/enrolment` (a signed-in owner; it returns the invite
   link and its QR code).
2. Open the link and enrol a **security key** (a FIDO2 key such as a YubiKey) or a passkey kept **on this device only**,
   not saved to a synced password manager.
3. Report the laptop again, signing with that passkey.

Keep that key apart from the laptop it may have to revoke. Tested: test/purser-os-followups.test.ts, "the lost-laptop
report in Purser Cloud's key log" (the refusal, its code and its instructions, unit and route).

## 11. The rescue USB

`appliance/hardening/rescue/`: Fedora 45, ESP + signed UKI + verity-signed `/usr`, no network drivers, `purser-rescue`
with `check`, `rollback` (marks the newest UKI bad, `+0`, so systemd-boot starts the previous slot; the version floor is
not lowered; refused when that slot's security version is below the one the TPM holds, since it would turn itself off),
`export-logs` and `re-enrol` (a new TPM2+PIN slot under the signed PCR 11 policy after a hardware change).
It holds no key: the recovery key is typed when needed. **Write and verify:** `sudo build-rescue.sh --keys <dir>`;
offline `purser-hardening rescue-sign`; before `dd`, `purser-hardening rescue-verify --sums SHA256SUMS --sig
SHA256SUMS.rescue.sig --key appliance/pins/appliance-release-key.pub`. Its context `purser.appliance-rescue/v1` means a
rescue signature never passes as a release, nor the other way (tested).

**A factory reset leaves a record (P07-009).** The wipe takes every log on the machine with it, so the record sits where
it does not reach: `purser-recovery-record.service` runs on the factory-reset boot only, counts the reset in the TPM's
NV counter `0x1500100` (a TPM counter only goes up) and adds a line with that count to `/efi/purser/recovery.log`. On
every boot `purser-recovery-check.service` compares the two: fewer lines than counts means a line was taken away, and
says so in the journal. The rescue USB's `rollback` and `re-enrol` count and record themselves the same way
(`rescue-rollback`, `rescue-re-enrol`), counted first; a TPM that does not count stops them before they change anything.

**And leaves the machine (P07-009, 25 Dec 2026).** With every quote the laptop sends its engine the count and the lines,
and the TPM signs over them: the quote's nonce becomes SHA-256("purser/attest-recovery/v1\n" || the nonce so far ||
SHA-256(the record's exact text)), as with the BIOS settings (`src/attest/recoveryEvidence.ts`). A record that was changed,
left out on the way or taken from another quote fails the quote. The engine keeps each exception once, tells every owner
("A laptop was reset or repaired outside its normal checks"), writes it in its audit log and shows it with the laptop on
the Laptops page; counts without a line are shown as that, in one sentence and one message. While the TPM does not answer,
no line is taken over (anyone with the disk can write one); the next quote with a count tells them. A TPM's new counter
starts at the highest value any counter on it held, so on a machine that used one before Purser the first reset can also
show counts without a line. A count that goes down fails the attestation, because a TPM
counter cannot. A record with a missing line does not stop the laptop by itself (no one could ever put that right on the
machine); the owners see it and can lock the laptop out. A laptop with an older image sends no record and still attests:
the view says so (`recovery.told: false`), it is not shown as "none". The record goes from the signed system in that quote;
a system that lies about its own TPM counter is not found this way. Tested: test/laptop-measured-boot.test.ts, with
swtpm installed against a live software TPM; the real TPM is the ThinkPad's to confirm.

## 12. Platform passkeys

passkeyd (pinned v1.9.3, built from source in profile `platform-passkeys`) presents a TPM-backed FIDO2 authenticator over
uhid; Purser OS configures it TPM-only, user verification always (PAM: a fingerprint when a reader and a finger exist,
else the account PIN), and refuses to start it otherwise (`passkeyd-check`). tpm-fido is U2F-only and unmaintained since
2023; credentialsd is an API proposal whose TPM authenticator is not there yet. Purser's own origin keeps the PQ key host's
hybrid ML-DSA leg; a passkeyd credential is not an enrolled approval passkey, so it approves nothing. **ThinkPad only:**
the build and the browser flow; not run here.

## 13. The independent rebuild

`rebuild-check.sh` verifies the release's signature, rebuilds its source commit with the rebuilder's own signing keys and
the owner's published public certificates, and compares file by file: the `/usr` partition, its verity root hash and the
manifest must match; signed artifacts (UKIs, the verity signature, the full disk image) are expected to differ and are
listed. The manual workflow `purser-os-rebuild.yml` attests SHA256SUMS only when that holds; the Updates centre shows
"independently rebuilt: yes" only for an attestation from that workflow's identity. **Honest status:** no build has been
compared yet (no KVM or keys here); appliance/SUPPLY-CHAIN.md lists what may still differ (signing times, the rpm
database, the initrd's cpio).

## 14. App permissions

For each Flatpak app: what it asks for (`flatpak info --show-permissions`), the owner's overrides, and what results:
network, IPC, sockets, devices, folders (none/ro/rw/create) and bus names. Revoking is one click, granting needs the PIN
and the key; the override is Flatpak's own keyfile in `/var/lib/flatpak/overrides/`.

## 15. The tamper seal

The laptop travels; a quiet change while it was out of sight (a bottom cover opened, a chip clipped onto the flash, a
firmware or Secure Boot change) must be visible before the owner types a PIN. Two halves, each weak alone:

1. **The screws, with a nonce.** `run0 purser-seal new` prints a fresh nonce (12 hex) and the record's SHA-256. Write
   both on a card, lay it beside the bottom cover's screws, and photograph the cover with the card in frame (on the
   iPhone, which stays with you). The nonce proves the photo was taken at that seal, not earlier; optionally, a drop of
   glitter nail polish on each screw head makes a pattern no one can repeat.
2. **The firmware's measurements.** The same command records TPM PCRs 0 (firmware), 2 (option ROMs), 4 (boot loader)
   and 7 (Secure Boot's state and keys) in `/var/lib/purser/seal/seal.json`. `purser-seal-check.service` compares them
   at every boot and writes `last.json`; the Security panel and the status view show "seal changed" in red, naming the
   PCR. It changes nothing by itself.

When the laptop comes back: compare the screws (and the polish) with the photo, then look at the panel's seal line
before the disk PIN on the next boot (the boot TOTP, 2, covers the moment before the PIN). A firmware update you made
yourself changes PCR 0: make a new seal right after it. **Tests:** test/purser-os-owner-kit.test.ts (a fake
`tpm2_pcrread`: the record, a match, PCR 7 changed and named, no record, a TPM that gives no PCRs). **ThinkPad only:**
the PCR values themselves and the photo.

## Follow-ups (not done on this branch)

- The lost-report page in Purser Cloud's console, and N3's key-log endpoint calling `acceptLostReport` (the Cloud's
  routes, N1's link attestation and forwarding, and the engine's attestation feed are done).
- Run on the ThinkPad: N1's link attestation (each handshake and every five minutes, `notary/src/dialoutHub.ts`) and
  the engine's feed (`purser-attest-feed`, section 7) are wired and tested with the TPM faked, not yet against a real
  TPM.
- Done 10 December (P06-022): on Purser OS, `pdfText` refuses to parse a PDF in-process when no reader is installed
  (`src/ap/pdfText.ts`, the image's `/usr/libexec/purser/purser-hardening` marks Purser OS), and the payables runner
  installs `purserOsPdfReader` (`src/ap/pdfTextPurserOs.ts`), which hands the bytes by file to `purser-hardening
  invoice-text` (the DisposableVM) and takes back only its checked JSON (`test/ap-pdftext-purser-os.test.ts`). Still to
  do: run it on the ThinkPad, and give the runner's user the right to start `purser-dispvm@` (until then it fails closed).
- Run every image-level item on the ThinkPad: the DispVM boot, the initrd agent and TOTP panel, hardened_malloc
  compatibility, passkeyd, the rescue image, a first reproducibility comparison.
- SELinux enforcing (purser-os-next.md #9) to replace the systemd-only userns policy with secureblue's.
- The PAM stacks replace greetd's, login's and polkit-1's: the workstation branch must not ship its own copies.
