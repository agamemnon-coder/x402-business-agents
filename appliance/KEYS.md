# The appliance's keys: the ceremony

Every key that makes the appliance trust an image is the owner's, made on the owner's **offline** machine, backed up
with the repository's own threshold split (`npm run key-split`, [docs/security/key-management.md](../docs/security/key-management.md#splitting-the-root-keys)),
and never in a repository, a log, a CI secret or a message. The disk key and the on-device signing keys (the key host's
ML-DSA seed, notary N2, WireGuard/Rosenpass) are made **on the appliance** at first boot and never leave it.

## Part 1. The offline machine

1. Any x86-64 computer you can keep off the network for the ceremony (not the ThinkPad). Boot it from a Fedora 45
   Workstation live USB whose ISO you checked: `sha256sum -c` against Fedora's `CHECKSUM` file, and that file's GPG
   signature against the key fingerprinted on <https://fedoraproject.org/security/>.
2. Disconnect it: Wi-Fi off in the firmware or the adapter removed, no Ethernet cable. Work in RAM (`/run/user/1000`
   is tmpfs): nothing is written to the machine's own disk.
3. Bring on a stick: a copy of this repository **with `node_modules`** (made with `npm ci` on the build machine) and
   its commit hash, to compare with `git rev-parse HEAD` here. Bring three more media: `KEYS-BUILD` (a LUKS2-encrypted
   USB stick, or a YubiKey 5 / Nitrokey HSM 2: part 4) and the custodians' share media (part 5).

## Part 2. Make the keys

| Key | Algorithm | Signs | Lives |
|---|---|---|---|
| `PK` | RSA-2048 | the KEK, once (Secure Boot's platform key) | offline only, as shares |
| `KEK` | RSA-2048 | the db, and later db/dbx updates | offline only, as shares |
| `db` | RSA-2048 | systemd-boot and every UKI | `KEYS-BUILD` (or a token), and shares |
| `verity` | RSA-3072 | the `/usr` root hash (PKCS#7) | `KEYS-BUILD` (or a token), and shares |
| `pcr` | RSA-2048 | the expected PCR 11 values of every UKI | `KEYS-BUILD` (or a token), and shares |
| `crx` | RSA-2048 | the PQ authenticator's CRX (its extension id) | `KEYS-BUILD`, and shares |
| `appliance-release` | SLH-DSA-SHA2-192s | every release's SHA256SUMS (post-quantum) | offline only, as shares |
| `appliance-hss` (optional, second post-quantum signature) | HSS/LMS (RFC 8554, SP 800-208): two levels of LMS_SHA256_M32_H10 / LMOTS_SHA256_N32_W4 | every release's SHA256SUMS, beside SLH-DSA | the secret offline only, as shares; its **state** on the `HSS-STATE` stick and its **counter** on `KEYS-BUILD`, never backed up |
| `appliance-timestamp` | Ed25519 + ML-DSA-65 (hybrid, the scheme of Purser OS's signed bundles) | each release's `timestamp.json` (TUF-style freshness: version, expiry of at most 31 days, SHA256SUMS's hash), beside the `appliance-release` key's SLH-DSA signature under its own context | offline only, as shares |

RSA-2048 for what the firmware and the TPM verify: UEFI requires RSA-2048 support and not more, and every TPM 2.0
verifies RSA-2048; a larger key risks a firmware or TPM that refuses it. These classical signatures are what boot
checks today (no firmware or TPM verifies a post-quantum signature yet); the SLH-DSA signature is the post-quantum layer
over every release, checked before an image is installed or staged (docs/security/appliance.md, "Post-quantum").

```sh
cd /run/user/1000 && mkdir -m 700 keys && cd keys
for k in PK KEK db pcr; do
  openssl req -new -x509 -newkey rsa:2048 -sha256 -days 3650 -nodes \
    -subj "/CN=Purser appliance $k (owner)/" -keyout $k.key -out $k.crt
done
openssl req -new -x509 -newkey rsa:3072 -sha256 -days 3650 -nodes \
  -subj "/CN=Purser appliance verity (owner)/" -keyout verity.key -out verity.crt
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out crx.pem
chmod 600 *.key crx.pem
# The post-quantum release key, with the repository's tool (never printed; mode 600; refuses to overwrite)
node ~/repo/scripts/appliance-pq-sign.ts keygen --out appliance-release.secret --pub appliance-release-key.pub
# Optional: the second post-quantum key, stateful (HSS/LMS). Its state and journal go on their own stick (HSS-STATE),
# its monotonic counter on another medium (KEYS-BUILD): restoring one never restores the other.
npx tsx ~/repo/scripts/lms-sign.ts keygen --secret appliance-hss.secret --pub appliance-hss-key.pub \
  --state /run/media/$USER/HSS-STATE/hss.state --counter /run/media/$USER/KEYS-BUILD/hss.counter
# The time-stamp key (docs/security/purser-os-hardening.md, 6): signs timestamp.json, so a withheld update stops looking
# like "no update" (purser-update-verify step 6 refuses a missing, expired or rolled-back one).
npx tsx ~/repo/appliance/hardening/bin/purser-hardening.ts timestamp-keygen \
  --secret-out appliance-timestamp.secret --public-out appliance-timestamp-keys.json
sha256sum *.crt appliance-release-key.pub appliance-hss-key.pub appliance-timestamp-keys.json > PUBLIC-FINGERPRINTS.txt
```

**The HSS key is stateful.** Each signature spends one of its 1,048,576 one-time keys for good; signing twice with one
of them, over two files, gives the key away (RFC 8554 section 4.1). So, unlike every other key here: never copy or
back up `hss.state`, `hss.state.journal` or `hss.counter`; never sign from two machines; split only the secret
(part 5), which is safe to back up because the tool refuses to sign without the state it belongs to. The tool reserves
the index on disk (journal, then counter, then state, each synced) before it signs, and refuses when the state is
missing, older than its journal, or restored from a backup (the counter on `KEYS-BUILD` ahead of it). If a stick is
lost: `lms-sign.ts resume --rebuild-state --past <the latest published SHA256SUMS.hss.sig>`, which only moves forward.

Copy the **public** files (`*.crt`, `appliance-release-key.pub`, `appliance-hss-key.pub`, `appliance-timestamp-keys.json`,
`PUBLIC-FINGERPRINTS.txt`)
to the repository stick. On the build machine, commit `appliance-release-key.pub` as
`appliance/pins/appliance-release-key.pub` (it is public; the image carries it and `purser-update` checks every update
against it), and, if you made one, `appliance-hss-key.pub` as `appliance/pins/appliance-hss-key.pub`: from then on
`sign-release.sh` refuses to sign without the HSS key too and `install.sh` refuses a release without both signatures.
Commit `appliance-timestamp-keys.json` as `appliance/pins/appliance-timestamp-keys.json` (public; the image checks every
`timestamp.json` against it).
`purser-update` on the appliance checks SLH-DSA only: Fedora 45's OpenSSL is built without LMS
([docs/security/post-quantum.md](../docs/security/post-quantum.md#lmshss-for-firmware-and-images)).

## Part 3. Secure Boot: the enrolment files

Secure Boot keeps four lists in the firmware: PK (who may change KEK), KEK (who may change db and dbx), db (what may
boot), dbx (what may never boot). The appliance boots only what the owner's db key signed. Which Microsoft entries stay
depends on the install mode and on the hardware.

**Before anything, on the ThinkPad**, booted from the Fedora live USB (Secure Boot still on with Lenovo's keys):

```sh
sudo dnf install -y efitools tpm2-tools
efi-readvar -v db -o db.esl ; efi-readvar -v KEK -o KEK.esl ; efi-readvar -v dbx -o dbx.esl   # the factory lists
sudo tpm2_eventlog /sys/kernel/security/tpm0/binary_bios_measurements > eventlog.txt
grep -c -E "EV_EFI_BOOT_SERVICES_DRIVER|EV_EFI_RUNTIME_SERVICES_DRIVER" eventlog.txt  # option ROMs loaded at boot
```

Take `db.esl`, `KEK.esl`, `dbx.esl` and `eventlog.txt` to the offline machine (they are public).

- **Option ROMs.** Firmware drivers on add-in devices (a discrete GPU, a network card, some Thunderbolt docks and
  eGPUs) are signed by Microsoft's third-party "UEFI CA". The X1 Carbon Gen 12 has no discrete GPU and its integrated
  graphics' firmware driver is part of Lenovo's own firmware, so with nothing attached the count above is normally 0.
  If it is not 0, or you boot with a dock or eGPU attached, keep Microsoft's UEFI CA in db, or that device's display or
  network will not work before the OS starts (and in the worst case, no picture in the firmware setup either).
- **Recovery** if the screen stays black after enrolment: power off, detach every device, start the firmware setup
  (F1) and choose "Restore Factory Keys" under Security → Secure Boot. That needs the Supervisor password: **never lose
  it**. On ThinkPads a lost Supervisor password cannot be reset by the owner (Lenovo's service replaces the system board).

Make the files (offline machine):

```sh
# Dedicated mode: only the owner's keys (add --keep-microsoft-uefi-ca if the option-ROM check said so,
# after exporting that certificate's entry from db.esl into appliance/pins/microsoft-uefi-ca.esl)
appliance/scripts/make-sb-auth.sh --mode dedicated --keys keys --out sb-auth
# Dual-boot mode: the owner's PK, KEK and db, and the factory KEK and db entries Windows needs
appliance/scripts/make-sb-auth.sh --mode dual-boot --keys keys --out sb-auth --firmware-dump <dir with db.esl KEK.esl>
```

The `.auth` files hold only certificates, signed by PK and KEK: copy `sb-auth/` to the repository stick. This is what
`sbctl enroll-keys` (dedicated) and `sbctl enroll-keys --microsoft` (dual-boot) do ([sbctl](https://github.com/Foxboron/sbctl));
sbctl is not packaged in Fedora 45, so the same lists are made with efitools and enrolled by systemd-boot
(`secure-boot-enroll manual` in its `loader.conf`, [systemd-boot(7)](https://www.freedesktop.org/software/systemd/man/latest/systemd-boot.html)).

Which firmware reset to use (INSTALL.md, step C5):

| Mode | Firmware action | Why |
|---|---|---|
| dedicated, no Microsoft entry kept | "Clear All Secure Boot Keys" | Nothing Microsoft-signed is trusted, so the old dbx revocations are not needed |
| dedicated, Microsoft UEFI CA kept | "Reset to Setup Mode" | Keeps dbx: the revocations of vulnerable Microsoft-signed boot loaders stay in force |
| dual-boot | "Reset to Setup Mode" | Keeps dbx; KEK and db are replaced by lists that still contain Microsoft's Windows entries |

In dual-boot mode, turn **"Allow Microsoft 3rd Party UEFI CA" off** afterwards unless an option ROM needs it: Windows
needs only Microsoft's Windows CA; the third-party CA is what lets other vendors' shim boot loaders (and so other
operating systems) start.

## Part 4. Optional: the build keys on a hardware token

Instead of files on `KEYS-BUILD`, import `db.key`, `verity.key` and `pcr.key` into a YubiKey 5 (PIV, retired slots
82-84) or a Nitrokey HSM 2, keep the certificates as files, and give `build.sh` a PKCS#11 URI per key in
`<keys>/db.key.uri`, `<keys>/verity.key.uri`, `<keys>/pcr.key.uri` (mkosi `--*-key-source=provider:pkcs11`; the
`pkcs11-provider` OpenSSL provider). The token then has to be present for each build, and a stolen build machine
holds no signing key. (mkosi v27.1 needs the verity **certificate** as a file; the key can be on the token.)

## Part 5. Backups: split every secret 2 of 3

For each secret file, on the offline machine, with the repository's tool (it refuses a file others can read, never
writes into a git working tree, never prints a secret, and recovers the secret from the shares before it reports
success):

```sh
for f in PK.key KEK.key db.key verity.key pcr.key crx.pem appliance-release.secret; do
  npm --prefix ~/repo run key-split -- split --k 2 --n 3 --in "$PWD/$f" --out "/media/shares/$f" \
    --labels "CFO,Second director,Offline safe"
done
npm --prefix ~/repo run key-split -- combine /media/shares/PK.key/<two share files> --out /run/user/1000/test.key
cmp PK.key /run/user/1000/test.key && shred -u /run/user/1000/test.key   # one recovery test
```

The custodians and the rules are those of [key-management.md](../docs/security/key-management.md#splitting-the-root-keys):
never two shares in one place, never a share beside the key. Then copy `db.key db.crt verity.key verity.crt pcr.key
pcr.crt crx.pem` to `KEYS-BUILD` (LUKS2, its passphrase known to the owner only), and shut the offline machine down:
`PK.key`, `KEK.key` and `appliance-release.secret` now exist only as shares.

**The disk's recovery key** is shown once by `purser-firstboot`. Type it on the offline machine into a file in
`/run/user/1000`, split it the same way, check one recovery, shred the file.

## Part 6. Signing a release (every update)

On the build machine, `build.sh` writes `mkosi.output/` with `SHA256SUMS`. Copy that directory to a stick, recover
`appliance-release.secret` from two shares on the offline machine (part 5, `combine`), then:

```sh
appliance/scripts/sign-release.sh <stick>/mkosi.output appliance-release.secret
# with an HSS key pinned (recover appliance-hss.secret from its shares too; HSS-STATE and KEYS-BUILD plugged in):
appliance/scripts/sign-release.sh <stick>/mkosi.output appliance-release.secret \
  --hss appliance-hss.secret /run/media/$USER/HSS-STATE/hss.state /run/media/$USER/KEYS-BUILD/hss.counter
# the time-stamp (recover appliance-timestamp.secret from its shares; N only rises, at most 31 days, then sign again)
npx tsx appliance/hardening/bin/purser-hardening.ts timestamp-sign --sums <stick>/mkosi.output/SHA256SUMS --version <N> \
  --expires-days 31 --slh-secret-file appliance-release.secret --hybrid-keys-file appliance-timestamp.secret \
  --out <stick>/mkosi.output/timestamp.json   # and snapshot.json and targets.json beside it
shred -u appliance-release.secret appliance-hss.secret appliance-timestamp.secret
```

The three files are published with the release. They are signed again **at least every 31 days** even without a new
release (a higher version, the same SHA256SUMS): an expired one makes every appliance refuse updates, which is the point (a freeze shows).

It refuses a DEV, dirty or placeholder build and a key that is not the committed public key's, and verifies what it
signed. Copy `SHA256SUMS.slh-dsa.sig` (and `SHA256SUMS.hss.sig`) back beside `SHA256SUMS`. If the HSS step stops
half-way, the index it reserved is spent: `lms-sign.ts status` says what to do, and `resume` never goes back. Before
publishing, `npx tsx scripts/lms-sign.ts audit --key appliance/pins/appliance-hss-key.pub <every published
SHA256SUMS.hss.sig>` shows any index used for two files (which only restoring all three state files together could
cause): if it ever does, treat the key as leaked (part 7).

## Part 7. Rotation and compromise

| If this leaks | Do |
|---|---|
| `db` key | Make a new db key; sign a db update (new certificate) and a dbx update (old certificate) with the KEK; apply both from the firmware or `efi-updatevar`; rebuild. Images signed by the old key no longer boot. |
| `verity` key | New verity key, new image (its certificate is inside the signed initrd), install it; then forbid the old images' UKIs ("A list of systems that may never start again" below). |
| `pcr` key | New pcr key, new image, and a **fresh install** (INSTALL.md part C): the disk, notary N2's key pair and the approver's passkey are all sealed to the old one. |
| `appliance-release` | Commit a new public key, build, and install that image from a USB stick **by a fresh install** (INSTALL.md part C): an update signed by the leaked key proves nothing. |
| `appliance-hss` (or an index used twice) | Remove `appliance/pins/appliance-hss-key.pub` (or commit a new one), build, and fresh-install as for `appliance-release`. The SLH-DSA signature still stands alone meanwhile; that is why HSS is never the only one. |
| `appliance-timestamp` | Commit a new `appliance/pins/appliance-timestamp-keys.json`, build, and fresh-install as for `appliance-release`; until then a leaked key can only keep an old release looking fresh, never sign an image (the release key's signature is still required). |
| `PK` or `KEK` | Reset to Setup Mode, enrol new lists (part 3). |
| Supervisor password | Change it in the firmware at once. |

### One disk key per security version

The disk's TPM slot opens for every system signed with the `pcr` key it names, old ones included. A release signed with a
new `pcr` key can end that: `purser-disk-key` gives the new key a slot, proves it and takes the old one away.

**Not on a laptop that is set up, yet.** Notary N2's key pair and the approver's passkey are sealed to the same `pcr` key, and
nothing seals them anew. In a release with another key N2 would not start and the passkey would not open, so `purser-update`
refuses that release while N2's sealed key is there. Until that step is built, raise `appliance/security-version` and keep the
`pcr` key: the TPM's own number then turns an older system off before the disk opens (docs/security/appliance.md, "Known
limits"). A new key goes with a fresh install.

On a machine without N2's key, make `pcr.key` and `pcr.crt` as in part 2 on the offline machine, split and check them (part
5), put them on `KEYS-BUILD` in place of the old pair, and keep the old pair's shares until every machine went over. The
release carries the new public key in its signed manifest. Then:

1. Install the release as always. `purser-update` says that it has a new disk key; automatic restarts wait.
2. **Before the restart**: `run0 /usr/libexec/purser/purser-disk-key add`. It asks for the disk's PIN and gives the new
   key a slot beside the old one. Forgotten? The new release then asks for the recovery key at its start; run
   `add /usr/lib/purser/tpm2-pcr-public-key.pem` there.
3. Restart. Once the new version passed its health check and was kept: `run0 /usr/libexec/purser/purser-disk-key retire`.
   It proves with the PIN that this system's own slot opens the disk, and only then takes the old key's slot away. It
   refuses while the version is on trial, without a recovery key, and when the proof fails; then nothing changed.

From then on a system signed with the old key gets no disk, also with the right PIN. The previous version is therefore no
way back any more after step 3; the recovery key and the rescue stick are. A power cut between two steps leaves at least
one slot that opens. A copy of the disk's header made before step 3 still holds the old slot: with that copy, an old
signed system, the PIN and this laptop's own TPM the disk could still be opened, and only a new volume key
(`cryptsetup reencrypt`) ends that. Tried with systemd's own tools on a software TPM (`test/purser-os-disk-key.test.ts`);
the first time on the laptop is still to come.

### A list of systems that may never start again

The disk key above keeps a withdrawn system away from the disk; the firmware's forbidden list (dbx) keeps it from
starting at all. On the offline machine, with the withdrawn UKIs, the one that runs, the newest one and
`systemd-bootx64.efi` copied beside the keys:

```sh
npx tsx appliance/hardening/scripts/make-dbx.ts make --withdraw purser-appliance_<old>.efi \
  --keep purser-appliance_<running>.efi --keep purser-appliance_<newest>.efi --keep systemd-bootx64.efi \
  --kek-key keys/KEK.key --kek-cert keys/KEK.crt --owner "$(cat keys/owner-guid.txt)" --out dbx.auth
```

It refuses to forbid a file that must keep starting, a file that is not one of Purser's systems and one whose security
version is not lower than that of every system that stays. It says in words what it wrote. Before enrolling, on another
machine, read the file back: `make-dbx.ts show dbx.auth --kek-cert KEK.crt --keep … --withdraw …`. Read each line; then,
from the Fedora live USB on the laptop, `sudo efi-updatevar -a -f dbx.auth dbx`. Three things to know first: the entries
are added and cannot be taken off again without resetting the Secure Boot keys in the firmware setup; the change moves
PCR 7, so in dedicated mode the next start asks once for the recovery key (INSTALL.md, "Firmware and dbx"); and a slot
that holds a forbidden system is no way back any more. The file's bytes are checked against the UEFI layout and with
openssl (`test/purser-os-dbx.test.ts`); enrolling one on the laptop is still to come.
