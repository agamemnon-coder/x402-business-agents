# Turning Purser Security on

**The owner's checklist, in order.** Many of Purser's security layers are built and tested but off, because each needs
a key or a machine only the owner has. Each step below says who does it and where, the one command, what it prints,
where the **public** value goes, how to check that it is on, and how to turn it off again. Test money only: nothing
here adds a live key, a production endpoint or a real account.

Three rules hold in every step:

- **Keys are made on the owner's own device and never leave it as plain text.** A private key goes from its file to its
  place (a GitHub environment secret, a share medium) by a command that reads the file; it is never typed, pasted into
  a chat, put in an argument, committed or printed. Every command here prints public values only.
- **What is committed is public:** public keys, fingerprints, key ids, URLs. `ops/go-live/public-values.json` holds the
  notaries' URLs and key ids for the status check; the notaries Purser trusts are those of the CFO-signed notary
  policy, never that file.
- **Check before and after:** `npm run go-live:status` (add `-- --offline` for configuration only) says which layers are
  `on`, `off`, `staged` (built and partly set up: what is left is named), `wrong` (an endpoint answers with a key other
  than the pinned one) or `n/a`. It exits 1 on `wrong`, and while the live cloud cannot mail a company's owners
  (`owner-mail`; not with `--offline`).

| # | Step | Who, where | Turns on |
|---|---|---|---|
| 1 | [Release key and code transparency key](#1-the-release-key-and-the-code-transparency-key) | owner, own laptop (offline is fine) | SLH-DSA release signatures; the deploy gate leaves "staged" |
| 2 | [The domain](#2-the-domain) | owner, registrar and Cloudflare dashboard | DNSSEC, CAA, HSTS preload, mail policy, security.txt, the Workers on the domain |
| 3 | [N1 on the Windows VPS](#3-notary-n1-on-the-windows-vps) | owner, the VPS over Remote Desktop | notary N1 |
| 4 | [The appliance's keys](#4-the-appliances-keys-the-offline-ceremony) | owner, an offline machine | Secure Boot, verity and PCR keys; the appliance release key |
| 5 | [The ThinkPad, end to end](#5-the-thinkpad-end-to-end-the-appliance-image-and-n2) | owner, the ThinkPad | the appliance OS (dual-boot) and notary N2 |
| 6 | [N3, offline](#6-notary-n3-offline-recovery) | owner, the offline machine | notary N3's key, as shares |
| 7 | [The genesis pin and the notary policy](#7-the-genesis-pin-and-the-notary-policy) | owner and CFO, the runner | the notary quorum above the CFO's solo limit |
| 8 | [The payment controls](#8-the-payment-controls-only-tightenings) | the CFO, per company | cooling-off, second channel, secure time |

**Two changes to the order you might expect.** The domain comes before the notaries and the passkeys, because a
passkey is bound to its RP ID (the host name) and the notary policy pins the CFO passkey's origin and RP ID: moving to
the domain afterwards means enrolling every passkey and signing a new policy version again. The genesis pin comes after
N3, because it is the SHA-256 of the first notary policy, and that policy names the keys of N1, N2 and N3: it cannot
exist before they do.

## 1. The release key and the code transparency key

**Who, where:** the owner, on their own laptop, in a clone of the reviewed commit with `npm ci` done. No network needed.

```sh
npm run go-live:keys -- --out-dir ~/purser-keys            # on step 4's offline machine: add --with-appliance
```

**Prints** (public only): the release public key line (`purser-release-key-v1 slh-dsa-sha2-192s …`) and its key-sha256;
the code transparency key's Ed25519 and ML-DSA-65 key ids; the two files it wrote into the clone; the GitHub secret
names with the command that sets each from its file. It refuses a folder inside any git working tree or readable by
others, and refuses to overwrite anything (an existing key file, or an already committed public key).

**Where the public values go:** commit `docs/security/pq-release-key.pub` and
`docs/transparency/code/purser-code-transparency.pub.json` on a branch, merged by pull request. The private files go,
from the files, to two GitHub environments (Settings → Environments):

| Environment | Protection | Secret (name only here) | Set it with |
|---|---|---|---|
| `release` | deployment tags `v*` | `PQ_RELEASE_SIGNING_KEY` | `gh secret set PQ_RELEASE_SIGNING_KEY --env release -R agamemnon-coder/x402-business-agents < ~/purser-keys/purser-release-slh-dsa.key` |
| `code-transparency` | branch `main`, a required reviewer | `PURSER_CODE_TRANSPARENCY_KEY` | `gh secret set PURSER_CODE_TRANSPARENCY_KEY --env code-transparency -R agamemnon-coder/x402-business-agents < ~/purser-keys/purser-code-transparency.key.pem` |
| `code-transparency` | (same) | `PURSER_TRANSPARENCY_KEY` | the existing Rekor submission key, from its own file, the same way |

Back each private file up 2 of 3 with `npm run key-split -- split --k 2 --n 3 --in <file> --out <share media> --labels
<three custodians>` ([key-management.md](../../docs/security/key-management.md#splitting-the-root-keys)).

**Check it is on:**

```sh
npm run go-live:status -- --offline     # ON  Release signature …; ON  Code transparency … enforced
npm run go-live:status                  # after the next tag: "the latest release (vX.Y.Z) carries SHA256SUMS.slh-dsa.sig"
npm run code-transparency -- check-live # after the next deploy: every site's served manifest verifies
```

The release run's summary shows `SHA256SUMS.slh-dsa.sig: OK: …` ([post-quantum.md](../../docs/security/post-quantum.md#release-signature-slh-dsa));
a deploy no longer prints `CODE TRANSPARENCY IS STAGED` ([code-transparency.md](../../docs/security/code-transparency.md#staged-until-the-key-exists)).

**Turn it off:** release signatures: delete the `PQ_RELEASE_SIGNING_KEY` secret (the release job then writes a notice
and signs nothing); to retire the key, a pull request removes the public file. Code transparency goes back to staged
only by a pull request that removes the public file: that loosens the deploy gate, so it is a reviewed change to
`main`. Rotation is its own decision: `npm run code-transparency -- keygen --out <new file> --replace`, and
`npm run pq-release-keygen` with a new file.

## 2. The domain

**Who, where:** the owner, at the registrar and in Cloudflare's dashboard (the zone's DNS), then one pull request.
Nothing here names a real domain: replace `<domain>` with yours, `<app>` and `<relay>` with the host names you give
Purser Cloud (today `purser-try`) and the relay (today `kit11`). The full reasoning and every standard:
[docs/security/domain.md](../../docs/security/domain.md).

**The records** (a domain that sends and takes no mail, the likely start; with a mail provider, its MX, its DKIM
selectors and the MTA-STS rows replace the null MX):

| Name | Type | Value | Why |
|---|---|---|---|
| `<domain>` | CAA | `0 issue "letsencrypt.org"` | only Let's Encrypt may issue (RFC 8659 4.2); its YE/YE2 chain is still issued under this identifier |
| `<domain>` | CAA | `0 issuewild ";"` | no wildcard certificates |
| `<domain>` | CAA | `0 iodef "mailto:security@<domain>"` | a refused request is reported |
| `<domain>` | MX | `0 .` | takes no mail (RFC 7505) |
| `<domain>` | TXT | `v=spf1 -all` | sends no mail (RFC 7208) |
| `_dmarc.<domain>` | TXT | `v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s; rua=mailto:dmarc-reports@<domain>` | anything claiming to be from it is rejected (RFC 7489) |
| `*._domainkey.<domain>` | TXT | `v=DKIM1; p=` | no DKIM key is valid (RFC 6376 3.6.1: an empty `p=` revokes); with a provider, its selectors instead |
| `_smtp._tls.<domain>` | TXT | `v=TLSRPTv1; rua=mailto:tls-reports@<domain>` | once the domain takes mail (RFC 8460) |
| `_mta-sts.<domain>` | TXT | `v=STSv1; id=<yyyymmddhhmmss>` | once the domain takes mail (RFC 8461); the policy below at `https://mta-sts.<domain>/.well-known/mta-sts.txt` |

The MTA-STS policy file, once there is mail (served by a Worker route on `mta-sts.<domain>`):

```
version: STSv1
mode: enforce
mx: <your provider's MX host>
max_age: 604800
```

**DNSSEC:** Cloudflare → the zone → DNS → Settings → DNSSEC → Enable; copy the DS record it shows into the registrar's
DNSSEC page. **Registrar:** transfer lock on, two-factor sign-in.

**The Workers on the domain.** In `cloud/wrangler.try.jsonc` and `worker/wrangler.jsonc`, a route per host
(`"routes": [{ "pattern": "<app>.<domain>", "custom_domain": true }]`), and the variables that name the origin:
`RP_ID` and `ORIGIN` (Purser Cloud), `KIT11_ORIGIN` (the pages' build input), the `TARGETS` URLs in
`scripts/deploy.ts` (the code manifest is per origin), and `SECURITY_TXT_CANONICAL` in `src/lib/securityTxt.ts`. The
Content-Security-Policy and Permissions-Policy are set by the Workers' own code (`cloud/src/baseHeaders.ts`, each
page's CSP, `worker/src/core.ts`), so they come along unchanged; check them below. **HSTS preload:** the code sends
`max-age=31536000; includeSubDomains` today; in the same pull request make it
`max-age=63072000; includeSubDomains; preload` in `cloud/src/baseHeaders.ts` and `worker/src/core.ts` (with their
tests), deploy, check that every subdomain serves HTTPS, then submit the domain at <https://hstspreload.org>.

**security.txt (RFC 9116):** both Workers serve `/.well-known/security.txt` already; sign it as
[domain.md, "security.txt"](../../docs/security/domain.md#securitytxt) says (an OpenPGP key for `security@<domain>` on
the owner's machine, `gpg --clearsign`), after the canonical URL above names the domain.

**Prints:** the dashboard shows the DS record; nothing else is secret or printed.

**Check it is on:**

```sh
npm run domain-check -- <domain> --ca letsencrypt.org --no-mail          # every check pass; exit 0
npm run go-live:status -- --domain <domain> --host <app>.<domain> --host <relay>.<domain> --no-mail
# ON for dnssec, caa, dmarc, spf, null-mx, hsts, security-txt; n/a for mta-sts, tls-rpt, dkim (no mail);
# ON "Headers on <host> (CSP, Permissions-Policy, HSTS)" for the domain and each host
npm run domain-check -- ct <domain> --allow "Let's Encrypt" --out docs/evidence    # the CT watch, then daily
```

**Turn it off:** DNSSEC: remove the DS record at the registrar first, wait out its TTL, then disable it in Cloudflare
(the other order takes the domain off the air for validating resolvers). CAA, DMARC, SPF: delete the records. HSTS
preload cannot be undone quickly: removal at hstspreload.org reaches browsers only with their releases, months later.
Routes: remove them; the `workers.dev` addresses keep working, but passkeys enrolled on the domain do not.

## 3. Notary N1 on the Windows VPS

**Who, where:** the owner, on the Windows Server VPS in France, in an elevated Windows PowerShell 5.1, after step 1 and
a release tag that contains this kit. Point `notary1.<domain>` at the VPS first.

1. On your own computer, check the release and take the tarball's SHA-256 from its `SHA256SUMS`:
   `npm run pq-release-verify -- SHA256SUMS SHA256SUMS.slh-dsa.sig` in the release's folder.
2. Copy [`n1-windows.ps1`](n1-windows.ps1) from that release to the VPS, then:

```powershell
powershell -ExecutionPolicy Bypass -File .\n1-windows.ps1 -Tag vX.Y.Z -SourceSha256 <the tarball's sha256> `
    -Domain notary1.<domain> -AdminIp <your address>          # -WhatIf first shows what it would do
```

It downloads the release tarball and refuses it on any other SHA-256, runs the repository's installer
([notary/deploy/windows/install.ps1](../../notary/deploy/windows/install.ps1): pinned Node.js, WinSW and Caddy; the
services under `NT SERVICE\PurserNotary` and `NT SERVICE\PurserCaddy`; the data folder ACL'd to the notary's account
and Administrators; inbound blocked but TCP 443, Remote Desktop from `-AdminIp` only), and, when the witness
([witness-vps.md](../../docs/security/witness-vps.md)) installed the shared Caddy first, adds the notary's site to that
Caddyfile. The notary makes its own key pair (Ed25519 + ML-DSA-65) on its first start, in its data folder. Why not the
MSI, DPAPI or an address allowlist on 443: the script's header says.

**Prints:** the endpoint, `key_id`, the Ed25519 and ML-DSA-65 public keys, and the line for `public-values.json`.

**Where the public values go:** `notaries.N1` in `ops/go-live/public-values.json` (`url`, `key_id`) by pull request;
`keys.N1` of the notary policy's settings file on the runner (the JSON of `node dist\cli.js keys`, step 7). Write the
`key_id` on paper too. Back up the two key files now ([approval-notary.md, Key backup](../../docs/security/approval-notary.md#key-backup)).

**Check it is on:**

```sh
curl -s https://notary1.<domain>/healthz      # {"ok":true,"key_id":"<the key_id>","scheme":"ed25519+ml-dsa-65"}
npm run go-live:status                        # ON  Notary N1 (Windows VPS)  … answers with the pinned key_id
```

On the VPS: `Get-Service PurserNotary, PurserCaddy` (both Running), `icacls C:\ProgramData\PurserNotary\data` (the
notary's account and Administrators only).

**Turn it off:** `Stop-Service PurserNotary; Set-Service PurserNotary -StartupType Disabled`. While a notary policy
names N1, that is an outage, never a loosening: tier B then pays through N2 only, tier C stops (fail closed). Taking N1
out of the policy is a new policy version the CFO signs.

**N1 is also N2's hub.** N2 on the ThinkPad dials out to N1 and answers over that one connection, so nothing on the
laptop listens and no tunnel is needed ([linux-node.md, "Notary N2 on Purser OS: the outbound (dial-out)
link"](../../docs/security/linux-node.md#notary-n2-on-purser-os-the-outbound-dial-out-link)). Once N2 has printed its
`key_sha256` (step 5.5), run this script again with `-LinkPeerN2 <that key_sha256>`: the notary service then also
listens on TCP 7443 (TLS 1.3, X25519MLKEM768 only, N2's pinned hybrid key), the firewall opens that port, and N2's
routes appear at `https://notary1.<domain>/peer/n2/`. It prints N1's own `key_sha256` (`node dist\cli.js dialout-key`),
which N2 pins. The WireGuard + Rosenpass tunnel (`purser-tunnel`) is still not set up on N1 (Rosenpass has no Windows
peer): the approver's browser on the appliance has no way out until it is, or until the firewall allows it directly
(see "Still open" in step 5).

### Admin SSH, post-quantum only (N1)

**Who, where:** the owner, on the VPS over Remote Desktop. SSH to N1 is optional; when it is on, it uses post-quantum
key exchange only ([post-quantum.md, Admin SSH](../../docs/security/post-quantum.md#admin-ssh)).

1. Install Win32-OpenSSH **10.0.0.0p2-Preview or later** from [PowerShell/Win32-OpenSSH releases](https://github.com/PowerShell/Win32-OpenSSH/releases)
   (the optional feature Windows ships is older and lacks `mlkem768x25519-sha256`). Check it with `sshd -V`.
2. Copy [`ssh/n1-sshd_config`](ssh/n1-sshd_config) to `C:\ProgramData\ssh\sshd_config`. Put the public half of your
   FIDO2 key (`ssh-keygen -t ed25519-sk -O verify-required`) in `C:\ProgramData\ssh\administrators_authorized_keys`.
3. Run `sshd -t` (it must print nothing), then `Restart-Service sshd`, and `sshd -T | findstr kexalgorithms` (it must
   print only `mlkem768x25519-sha256,sntrup761x25519-sha512,sntrup761x25519-sha512@openssh.com`).
4. On your own computer, `Include` [`ssh/admin-ssh_config`](ssh/admin-ssh_config) from `~/.ssh/config` and connect with
   `ssh purser-n1`.

**Check:** `npm run go-live:status` shows `ssh-pq` as `staged` while the committed files are post-quantum only (`wrong`
if one regresses). **Off again:** `Stop-Service sshd; Set-Service sshd -StartupType Disabled`.

## 4. The appliance's keys: the offline ceremony

**Who, where:** the owner, on an offline machine booted from a checked Fedora 45 live USB (not the ThinkPad), with the
repository and `node_modules` on a stick. Follow [appliance/KEYS.md](../../appliance/KEYS.md) parts 1 to 5: the
`PK`, `KEK`, `db`, `verity`, `pcr` and `crx` keys and the SLH-DSA `appliance-release` key (already made if step 1
ran on this machine with `--with-appliance`),
the Secure Boot `.auth` files (part 3, `make-sb-auth.sh --mode dual-boot`), and the 2-of-3 splits (part 5).

**Prints:** certificates and `PUBLIC-FINGERPRINTS.txt`; the appliance public key line and its key-sha256.

**Where the public values go:** commit `appliance/pins/appliance-release-key.pub`; `sb-auth/` goes to the
`PURSER-INSTALL` stick; `db`, `verity`, `pcr` keys and certificates to `KEYS-BUILD`.

**Check it is on:** `npm run go-live:status -- --offline` shows the appliance release key under "Appliance image"
(what is still missing is named), and "Secure Boot keys: staged" (whether they are enrolled shows only on the device,
step 5).

**Turn it off / compromise:** [KEYS.md part 7](../../appliance/KEYS.md#part-7-rotation-and-compromise).

## 5. The ThinkPad, end to end: the appliance image and N2

**Who, where:** the owner, with the ThinkPad X1 Carbon Gen 12. **Dedicated is the end state**
([appliance.md](../../docs/security/appliance.md), "dual-boot": "the dedicated mode is the end state"): dual-boot is
only the transition while Windows is still needed, and the table below starts there; once the appliance has run for a
while, reinstall it with `--mode dedicated` (Windows wiped, PCR 7 added to every seal). Every step below links the part of
[appliance/INSTALL.md](../../appliance/INSTALL.md) that has the details; each has its check.

**What changed:** the components that stopped the build now exist (`node-linux/install.sh`, N2's `notary-n2` and its
units, the extension's `pack`), so `appliance/scripts/check-components.sh` prints `all components present` on this
branch. `appliance/pins/packages.lock` is still written by the first real build (5.1, `--write-lock`). N2 no longer
waits for a tunnel: it dials N1 itself (step 3, "N1 is also N2's hub").

| Step | Command (details) | Check |
|---|---|---|
| 5.1 Build the image | On the ThinkPad from the Fedora live USB, an external SSD as work space (no second Fedora machine needed): `sudo appliance/scripts/build.sh --keys /run/media/$USER/KEYS-BUILD --write-lock` ([INSTALL B](../../appliance/INSTALL.md#part-b-the-build-machine), which also says why it is not a GitHub workflow: mkosi signs inside the build and the build keys never go to CI) | `appliance/scripts/check-components.sh` prints `all components present`; the build ends `built purser-appliance_<v> from <commit>`; `git diff appliance/pins/packages.lock` reviewed and committed |
| 5.2 Sign it offline | On the offline machine: `appliance/scripts/sign-release.sh <stick>/mkosi.output appliance-release.secret`, then `shred -u appliance-release.secret` ([KEYS part 6](../../appliance/KEYS.md#part-6-signing-a-release-every-update)) | it ends `OK: SHA256SUMS … is signed with slh-dsa-sha2-192s …` |
| 5.3 Write the sticks | The Fedora 45 live USB with Fedora Media Writer or `dd`, read back and hashed; `PURSER-INSTALL` with `mkosi.output/`, `sb-auth/` and the repository ([INSTALL B9, B10](../../appliance/INSTALL.md#part-b-the-build-machine)) | `sudo head -c <iso size> /dev/sdX \| sha256sum` equals the ISO's; `repo/appliance/scripts/verify-release.sh mkosi.output` on the stick prints `release ok: …` |
| 5.4 Dual-boot install | Back up Windows and its BitLocker key, shrink C: by 32 GB or more, suspend BitLocker, then from the live USB: `sudo appliance/scripts/install.sh --mode dual-boot --disk /dev/nvme0n1 --release <stick>/mkosi.output --sb-auth <stick>/sb-auth --gpt-backup <stick>/gpt-backup-$(date +%F).bin`; then Setup Mode, F12, hold the space bar, enrol ([INSTALL A, C](../../appliance/INSTALL.md#part-c-install)) | `lsblk -o NAME,SIZE,PARTLABEL /dev/nvme0n1`: `purser-esp`, slot A, three `_empty`, Windows unchanged; firmware: Secure Boot On, User Mode; Windows still boots (BitLocker re-armed, C6) |
| 5.5 First boot | `purser-firstboot` on tty1: PIN, optional YubiKey, the recovery key once (split it, KEYS part 5), two passwords, Purser's host name for the key host, N2's key pair (made and sealed to the TPM under the signed PCR 11 policy; it prints the public keys and `key_sha256`), and N1's link settings (leave empty the first time: 5.6) ([INSTALL D](../../appliance/INSTALL.md#part-d-first-boot-of-the-appliance)) | `run0 /usr/libexec/purser/purser-boot-check` (every line ok); `run0 purser-status` (Secure Boot on, PCR 11 policy signed by the image's key, a discrete TPM, N2's key sealed); after a reboot the PIN opens the disk ([INSTALL E](../../appliance/INSTALL.md#part-e-checks)) |
| 5.6 Pin N1 and N2 to each other | On N1: step 3's script again with `-LinkPeerN2 <N2's key_sha256>` and either the link's attestation (`-LinkDevicePolicy`, `-AttestVerifier` with its pinned `-AttestVerifierSha256`, `-Company`) or, only until N2's TPM is enrolled, `-AllowUnattestedLink` (it refuses an unattested link otherwise); it prints N1's `key_sha256` and its `hub_cert`, and writes the certificate to `C:\ProgramData\PurserNotary\link\hub_cert.b64`. On the appliance: `run0 /usr/libexec/purser/notary-n2 --configure-link <N1's IP> 7443 <N1's key_sha256> @hub_cert.b64` (that file, copied on a stick; N2 pins it; the base64 itself also works). A link configured before 4 December 2026 lacks it and does not start: run the command again. N2's public keys: `run0 /usr/libexec/purser/notary-n2 --public` is their source of truth | Both hashes compared on paper (their first 16 hex are the key_ids); `notaries.N2` in `public-values.json` is `{ "url": "https://notary1.<domain>/peer/n2", "key_id": <N2's key_id> }`; `keys.N2` in the policy settings file is the JSON `--public` printed |
| 5.7 N2 answers | On the appliance: `run0 purser-status` shows `Notary N2 link  authenticated since …`; `run0 systemctl status purser-notary-n2` (active). From anywhere: `curl -s https://notary1.<domain>/peer/n2/healthz` gives N2's key_id | `npm run go-live:status`: `ON  Notary N2 … answers with the pinned key_id` while the appliance runs; `OFF` (`peer_unreachable`) while the ThinkPad is off or in Windows (expected: tier B then pays through N1) |
| 5.8 Updates | `run0 purser-update <stick>/mkosi.output` (a newer signed release): it refuses a bad or foreign signature, a changed file, a DEV build, and any version older than the running one or the highest this machine ever blessed. The new slot boots on trial (3 tries): if `purser-health-check` fails (N2's key does not unseal, the key host does not run) it reboots, and the previous slot boots after the last try | `run0 purser-status`: `Boot counting  blessed` and `Version floor` the new version after a good boot |

**Only on the ThinkPad** (no container can check these): that the image builds and boots, the TPM seal and unseal of
N2's key under the signed PCR 11 policy, that the link to N1 comes up through the home router (and that N1's Node
offers X25519MLKEM768: Node 26's bundled OpenSSL), the A/B update and its fallback, and that the key host's dialogs
(zenity, pinentry-gnome3) show over Chromium in cage.

**Still open:** the approver's browser leaves the appliance only through `wg0`, whose Rosenpass peer on N1 does not
exist (step 3). Until it does (or the firewall gets a direct, allowlisted HTTPS rule for the approver), the browser on
the appliance cannot reach Purser Cloud. The witness on the appliance listens on 127.0.0.1 only and is not relayed by
the link yet.

**Turn it off:** N2: `run0 systemctl disable --now purser-notary-n2` (an outage, as for N1); or on N1, run step 3's
script without `-LinkPeerN2` (the hub and its port close; N2 is then unreachable). The appliance: boot
Windows; to remove it, restore the GPT backup (`sgdisk --load-backup=<file> /dev/nvme0n1`) and "Restore Factory Keys"
in the firmware (Supervisor password).

## 6. Notary N3, offline recovery

**Who, where:** the owner, on the offline machine of step 4, in a clone with `node_modules`
([approval-notary.md, N3](../../docs/security/approval-notary.md#the-recovery-notary-n3)):

```sh
cd notary && npm ci && npm run build
NOTARY_DATA_DIR=/run/user/1000/n3 timeout 10 node dist/main.js      # first start: the key pair is made, then stopped
NOTARY_DATA_DIR=/run/user/1000/n3 node dist/cli.js keys              # prints { key_id, ed25519, ml_dsa_65 }
```

**Where the public values go:** `notaries.N3.key_id` in `public-values.json`; `keys.N3` in the policy settings file.
Then split both key files 2 of 3 (`npm run key-split -- split …` for `notary-ed25519.pem` and
`notary-ml-dsa-65.seed`), check one recovery, and `shred -u` the folder. At every policy version (step 7) N3 is brought
up the same way to record it.

**Check it is on:** `npm run go-live:status -- --offline`: `ON  Notary N3 (offline recovery) key made and pinned`.

**Turn it off:** it is off by design; in a recovery it is brought online and taken offline again
(`npm run notary -- url N3 off`).

## 7. The genesis pin and the notary policy

**Who, where:** the owner on the runner (the machine that holds the company's ledger), and the CFO with the passkey;
for Purser Cloud, the owner with Cloudflare access. Purser Cloud reads the pin per company from its Worker secret
`PURSER_NOTARY_GENESIS_BY_TENANT` (`{"<tenant id>": ["<sha256>"]}`; `cloud/src/engine/hostWorker.ts` hands each
company's engine its own entry, [approval-notary.md](../../docs/security/approval-notary.md#the-policy-cannot-be-lowered-from-one-place));
the runner reads `PURSER_NOTARY_GENESIS`. A company without an entry has no pin in the Cloud.

1. A settings file on the runner (not committed): the company id, the policy (currency, the most for one payment,
   people, the payee beneficiary ids, the longest window), the thresholds, and `keys.N1`, `keys.N2`, `keys.N3` (steps
   3, 5, 6). `npm run notary -- enrol settings.json` prints the proposal id and its `terms_sha256`.
2. The CFO approves it with the passkey, reading the notaries' key ids on the confirm screen.
3. The pin (not a secret; keep a copy with the key backups): in the runner's environment
   `PURSER_NOTARY_GENESIS=<that terms_sha256>`; in Purser Cloud, the company's entry of the Worker secret
   (`cd cloud && npx wrangler secret put PURSER_NOTARY_GENESIS_BY_TENANT`, the whole JSON object, every company's
   entries kept).
4. `npm run notary -- bundle <proposal id> > bundle.json`; on each notary's console `node dist/cli.js enrol bundle.json`
   (compare the passkey fingerprints, type yes), keep each receipt; then
   `npm run notary -- adopt bundle.json receipt-N1.json receipt-N2.json receipt-N3.json --url N1=https://notary1.<domain> --url N2=https://notary1.<domain>/peer/n2` (N2 listens nowhere: N1's hub relays
   its routes, step 5.6).

**Check it is on:** `npm run notary -- show` ends `"stands": "yes"`; `npm run go-live:status` shows `ON  Notary policy
genesis pin`.

**Turn it off:** there is no switch that loosens it. Unsetting `PURSER_NOTARY_GENESIS` with a policy in the ledger
refuses every payment out above the first tier (fail closed); a change of notaries or tiers is a new version the CFO
signs and the online notaries record ([approval-notary.md](../../docs/security/approval-notary.md#the-policy-cannot-be-lowered-from-one-place)).

## 8. The payment controls: only tightenings

Each is a CFO policy key per company ([payment-controls.md](../../docs/security/payment-controls.md)); turning one on is a
tightening (one passkey, no extra Face ID), turning it off a loosening. Which can be on by default without any owner
key, for the demo:

| Control | Default now | Decision | Why |
|---|---|---|---|
| `payee.cooling_hours` (new-payee cooling-off) | off in Purser Cloud and /try | **stays off for /try**; recommended 72 for a real company | A tightening that needs no network, but /try's flow adds a new supplier from an invoice and pays it in the same visit: with cooling-off on, that payment would wait 72 hours and the demo would stop there |
| `approval.second_channel_eur` | off | **stays off** | Needs a second registered device (Web Push) or a second approver; a /try visitor has one passkey, so any payment at or above the threshold would wait until it expires |
| `time.secure_required` (Roughtime) | off | **stays off** in Purser Cloud and /try; on for a runner with UDP | Workers cannot send UDP and the TCP path has not been seen to work against the pinned servers: on in a Worker it refuses every payment |
| `approval.browser_confirmed_eur` | not on this base | **not ported** | It lives on branch `spc-approvals`; it is decided there |

So nothing is switched on by this kit: each of the four would break /try or needs code this base does not have, and a
threshold set where it never triggers would be theatre. For a real company, the CFO turns them on:

```sh
npm run policy -- set payee.cooling_hours 72
npm run policy -- set payee.micro_verify on
npm run policy -- set approval.second_channel_eur 10000.00      # at the four-eyes threshold; needs a second device or approver
npm run policy -- set time.secure_required on                   # on the runner only
```

**Check it is on:** `npm run policy` lists the values; a payment to a payee changed within the window is refused with
`cooling-off` ([payee-cooling.test.ts](../../test/payee-cooling.test.ts) shows the refusal). `npm run go-live:status`
reports the defaults Purser Cloud and /try start a company with.

**Turn it off:** `npm run policy -- set <key> <off value>`: a loosening, so it needs the CFO's Face ID.

## What these tools are, and their tests

| File | What | Tests |
|---|---|---|
| [`owner-keys.ts`](owner-keys.ts) | step 1 (and the appliance release key): the repository's own key formats, private files 0600 outside every git tree, nothing overwritten, public values printed | [test/go-live-owner-keys.test.ts](../../test/go-live-owner-keys.test.ts) |
| [`status.ts`](status.ts) | every layer on, off, staged, wrong or n/a, from configuration and public endpoints; `--offline`; `--domain` with `--domain-fixture` for recorded answers | [test/go-live-status.test.ts](../../test/go-live-status.test.ts) |
| [`n1-windows.ps1`](n1-windows.ps1) | step 3; idempotent; `-WhatIf` | not run: no Windows here, and no PowerShell to lint it with |
| [`public-values.json`](public-values.json) | the notaries' public URLs and key ids, for the status check only | read by the status tests |
| `appliance/scripts/verify-release.sh` | step 5.3: the stick checked as the installer checks it | [test/appliance-install-plan.test.ts](../../test/appliance-install-plan.test.ts) |
