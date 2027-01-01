# Purser OS Workstation: a daily desktop with the vault beside it

The owner's ThinkPad X1 Carbon Gen 12 (Intel Core Ultra 5, Arc graphics, 32 GB, a discrete TPM 2.0) as his everyday
computer: a browser, mail, documents and apps, and still the place where the CFO's approvals are signed and notary N2
co-signs. This page says how that is built, what it protects against, and where it is weaker than the appliance
([purser-os.md](purser-os.md)) it grows out of. The files are under [appliance/workstation/](../../appliance/workstation/README.md);
the owner's steps are [appliance/INSTALL.md, part W](../../appliance/INSTALL.md#part-w-purser-os-workstation). Test money only.

**The upgrade of 5 December 2026** (branch `claude/purser-os-upgrade`): the owner's own [uptime monitor](#the-owners-uptime-monitor)
and the Status app, [more hardening](#more-hardening-the-upgrade-of-5-december-2026) (kernel arguments with lockdown, sysctls,
USBGuard's base policy, auditd rules for the vault and the keys, the screen lock with the key, AIDE and ostree
integrity, the tamper seal), and the [security panel](#the-security-panel). Tested here; nothing of it has run on the
ThinkPad yet ("Not done", at the end of each section).

**Written, tested and built here. A first build started on a ThinkPad on 19 December 2026**: commit `45a7b17c` says what that
showed and what it fixed; there is no run record of it in [runs/](../runs/README.md). The build of [v2.1.1](../releases/v2.1.1.md) has
not run on a laptop yet. As of 4 December 2026 (branch `purser-os-workstation`): the code
and its 54 tests run here; the image's Purser layer was built here on Fedora's small bootc base and passed
`bootc container lint`; the full desktop image (about 8 GB unpacked) is built by the `workstation-image` workflow, not
here. What runs only on the ThinkPad is listed at the end. The pictures below: the apps are the real pages with
**sample data** (labelled in their top bar); the desktop, the login and lock screens, the terminal and the vault's
screen are **renders** of what GNOME, GDM, Ptyxis and the trusted prompt draw with these themes (labelled "Render").

| | |
|---|---|
| ![The desktop: GNOME with the Purser theme, the Security Center, the top-bar indicator with the companion, an approval notification (render)](../../appliance/branding/screens/workstation-desktop.png) | ![The vault's trusted screen on VT 9, for a real request from the vault (render)](../../appliance/branding/screens/workstation-approval.png) |
| ![The login screen (render)](../../appliance/branding/screens/workstation-login.png) | ![The lock screen (render)](../../appliance/branding/screens/workstation-lock.png) |
| ![Security Center](../../appliance/branding/screens/workstation-security-center.png) | ![Approvals](../../appliance/branding/screens/workstation-approvals.png) |
| ![Agents hub: the network of Purser's agents, pulses on the running tasks](../../appliance/branding/screens/workstation-agents.png) | ![Knowledge: notes, backlinks, the graph, the repository's docs read-only](../../appliance/branding/screens/workstation-kb.png) |
| ![Release centre](../../appliance/branding/screens/workstation-releases.png) | ![Socials: a draft and its preview, publishing only after PIN and key](../../appliance/branding/screens/workstation-socials.png) |
| ![Ask Purser, answering with citations to the notes](../../appliance/branding/screens/workstation-ask.png) | ![The command palette (Ctrl+K)](../../appliance/branding/screens/workstation-palette.png) |
| ![Settings: the grouped sidebar with its search, and the Claude page](../../appliance/branding/screens/workstation-settings-claude.png) | ![Purser Cloud](../../appliance/branding/screens/workstation-cloud.png) |
| ![The terminal: the Purser palette, the prompt's guard, vault and N1 segment, the purser command (render)](../../appliance/branding/screens/workstation-terminal.png) | ![The audit log, hash-chained and signed](../../appliance/branding/screens/workstation-audit.png) |
| ![Welcome: the first run](../../appliance/branding/screens/workstation-welcome.png) | ![Move from Windows: read-only, BitLocker untouched](../../appliance/branding/screens/workstation-migrate.png) |
| ![The auditor's view: fewer apps, nothing that changes anything](../../appliance/branding/screens/workstation-role-auditor.png) | ![Status, Security: every protection as its own command reports it](../../appliance/branding/screens/workstation-status-security.png) |
| ![Status, Uptime: Purser's hosts, the N1 link, N2, the witness and the vault, from this laptop](../../appliance/branding/screens/workstation-status-uptime.png) | |

## The problem, and the answer in one picture

Purser OS is safe because it does one thing: a kiosk that reaches one host, notary N2 and the key host. A daily desktop
renders anything from anyone, runs apps from Flathub, opens mail attachments. Putting N2 and the CFO's key into that
desktop, behind nothing but a user account, would make every browser bug a path to the approval keys. So the laptop
holds two worlds that meet at one narrow door:

```
 ┌───────────────────────────── the desktop (Purser OS Workstation) ─────────────────────────────┐
 │ GNOME, Purser Browser, Flatpaks, Ptyxis    Purser's apps (purser-desk, 127.0.0.1:8470, strict CSP) │
 │ the indicator and the companion            the confined Purser Cloud profile (Chromium)            │
 │          │ typed requests only                         │ an approval's exact terms                 │
 │          ▼                                             ▼                                           │
 │   /run/purser-vault/api.sock ◄──────────── purser-vault-nm (the PQ authenticator's native host)    │
 └──────────┼───────────────────────────────────────────────────────────────────────────────────────┘
            │ purser-vault-broker (user purser-vault): zod on every request and every reply
            ▼ vsock 5100 (Firecracker's Unix socket; no network device, no shared file, no shared memory)
 ┌──────── the Purser Vault (Firecracker microVM, its own erofs image, measured) ────────┐
 │ purser-vault-agent: hashes the terms itself, asks the person, verifies the touch, signs │
 │ notary N2: dials N1 through vsock 5102 ──► the broker's relay ──► N1:7443 only         │
 │ the seed: unsealed by the host's TPM under the vault's own policy, handed over once    │
 └──────────┼─────────────────────────────────────────────────────────────────────────────┘
            ▼ vsock 5101
   purser-vault-prompt on VT 9: its own session (user purser-vaultui), the three words,
   the terms and their hash, the security key's touch (only this user can open the key)
```

The strongest setup is still **notary N2 on separate hardware** (the Purser OS appliance on a machine that does nothing
else) and, for the approval itself, the **Purser Key** with its own screen ([hardware/purser-key](../../hardware/purser-key/README.md)).
The vault is the best compromise on one laptop: much better than a user boundary, not as good as a second machine.
"Limits", below, says exactly where it falls short.

## What was chosen, and why

### The desktop: Fedora bootc (Silverblue 45's bootable container image)

| Choice | Why | Source (read 4 December 2026) |
|---|---|---|
| **bootc** for the image and its updates | The CLI and API "are now considered stable"; the image is an OCI container, built and signed like any other, and every update is an atomic new deployment with the previous one kept for rollback (`bootc rollback`) | [bootc.dev](https://bootc.dev/bootc/) ("Status") |
| The base: **`quay.io/fedora/fedora-silverblue:45`, as our own unchanged copy in `ghcr.io/agamemnon-coder/fedora-silverblue`, pinned by digest** (quay.io deletes each daily image within days; the digest is in the Containerfile's `ARG BASE`, its record in `base-pin.json`; how the copy is made: [purser-os-support.md](purser-os-support.md#our-own-copy-of-the-base)) | Fedora's own GNOME desktop as a bootable container (SELinux enforcing, firewalld, Flatpak, rpm-ostree and bootc on board). These images "are unsigned" ([atomic-desktops/config](https://forge.fedoraproject.org/atomic-desktops/config)), so the base is pinned by its content digest, and Purser signs its own image | `docker buildx imagetools inspect`, 4 Dec 2026 |
| **Not** the Atomic Desktops bootc preview images | Built outside Fedora's infrastructure, "not signed by the Fedora production keys", and they "expire after one month" | [atomic-desktops/bootc-preview](https://forge.fedoraproject.org/atomic-desktops/bootc-preview) (27 Nov 2026) |
| **Not yet** sealed images (composefs, UKI, systemd-boot) | The fully verified chain is what Purser OS has with mkosi; for bootc it needs the composefs backend, which is "required for sealed images" and still experimental; the sealed Atomic Desktop images are "test images", "not signed with the official keys from Fedora" | [bootc composefs backend](https://bootc.dev/bootc/experimental-composefs.html), [Fedora Magazine, 28 Apr 2026](https://fedoramagazine.org/sealed-atomic-desktops-test-images/) |
| A ready security update at a quiet hour: `purser-auto-restart.timer` (every 10 minutes) | Off until the owner turns it on (`run0 purser-auto-restart on <hour>`). Then a staged image with a higher security version starts by itself: within three hours from that hour, on mains power, when every session was locked for half an hour, never while the camera or microphone is in use or the secure screen waits for a person, never into a version that fell back here. A feature release never restarts the laptop. The rules are the appliance's own (`appliance/hardening/src/autoUpdate.ts`). The disk's PIN is asked afterwards; not yet seen on a real machine | `src/autoRestart.ts`, `bin/purser-auto-restart.ts` |
| Updates: `purser-update-stage.timer` (every 6 hours, `bootc upgrade`, stage only) | Automatic and signed (containers-policy refuses any image for `ghcr.io/agamemnon-coder/purser-os-workstation` that is not signed with the owner's sigstore key), but never an unasked restart: bootc's own `bootc-fetch-apply-updates.timer` (which reboots) is masked. An image with a lower security version than the machine's, or none, is dropped right after staging (`purser-update-floor`), since a staged image starts at any restart; the floor is the higher of the booted image's own version and the one the TPM remembers (`purser-svn`: raised by `purser-boot-health` once an image proved healthy; wiping the disk does not lower it); an older image still on the disk that is started by hand asks the TPM in its own initrd, before the disk is opened (`purser-svn gate`, dracut module `91purser-svn`), says that it is too old and turns the machine off; the newest image, or a stick with the recovery key, opens the disk. The gate is in every image built from here on. A TPM with no number yet, or a cleared one, lets the machine go on. Tested on a software TPM; not yet seen on a real machine | `etc/containers/policy.json`, `usr/lib/systemd/system/purser-update-*`, `usr/lib/dracut/modules.d/91purser-svn` |
| **GNOME** (not KDE) | Fedora's flagship, what Silverblue ships and tests; GDM and the GNOME Shell extension API are what the indicator and the login need; no reason strong enough to carry a second desktop | |

Why not reuse the appliance's mkosi pipeline? It gives a verity-protected, signed `/usr` and signed UKIs (purser-os.md,
"Why mkosi and not bootc"), and for a single-purpose appliance that is the right trade. A daily desktop needs what bootc
and Silverblue give: the GNOME stack as Fedora composes and tests it, Flatpak, layered packages when the owner needs
one, rollback by one command. The strict pieces moved into the **vault's own image** instead (erofs, read-only,
measured at every start). When bootc's sealed images are stable, the desktop can follow (see "Next").

### The vault: Firecracker, not a user account and not systemd-vmspawn

| | Firecracker (chosen) | systemd-vmspawn (QEMU) |
|---|---|---|
| Device model the guest can touch | virtio-vsock, virtio-block (read-only), a serial console: nothing else | QEMU's (much larger), optionally a vTPM, USB, a display |
| Already pinned and checked in this repository | Yes: the research sandbox's release, by SHA-256 (`appliance/pins/inputs.env`), with its jailer | No |
| A display or USB for the vault | None, on purpose: the trusted prompt is a separate session on the host, and the security key is the prompt user's | Possible, but every device is attack surface |
| A TPM inside the guest | None: the host unseals the vault's seed under the vault's own policy and hands it over once | A vTPM (its state still kept by the host) |

The vault's keys: a 32-byte seed (the ML-DSA-65 passkey is derived from it, FIPS 204) is sealed with `systemd-creds`
to the TPM under **PCR 7 + PCR 15**: PCR 7 is Secure Boot's state (the owner's keys); PCR 15 is extended once per boot by
`purser-vault-measure` with the SHA-256 of the vault's kernel, its root image and this machine's config disk (the touch
key, the three words, the relying party). Another vault image, a changed config, or a second extend (only root can)
gives another PCR 15, and the seed does not unseal. The seed reaches the vault once per start, over vsock port 5103.

### The door: a typed vsock API, zod on both sides

| Operation | The desktop sends | The vault answers |
|---|---|---|
| `status` | an id | ready / sealed / degraded, measured, the image id, the key host, N2's link, how many approvals wait, whether a security key is enrolled |
| `approval.request` | the exact terms (kit11.approval-terms/v1 or v2; no numbers, at most 40 members, bounded strings) and the hash Purser Cloud claims for them | `waiting`, or a refusal: `hash_mismatch` (its own RFC 8785 hash differs), `expired`, `busy` (at most 4 wait), `duplicate`, `sealed`, `bad_terms` |
| `approval.result` | the request's id | `waiting`, `approved` (with the ML-DSA-65 assertion), `refused` (and why), `expired`, `cancelled` |
| `approval.cancel` | the request's id | the state after it |

What the API cannot carry, on purpose: a challenge or a hash to sign (the vault computes SHA-256("purser/approve/v1" ‖
terms_sha256) itself, CLAUDE.md invariant 1), an origin or relying party (the vault's own, from its config disk), a
confirmation (only the person at the trusted prompt, with the key), a file, a path, a command or a key. The broker
(`broker.ts`) parses every request before it forwards it and every reply before it passes it back; the vault
(`vault.ts`) parses again and refuses anything else (`test/purser-os-workstation.test.ts`, "the vault's vsock API").

### The trusted path: VT 9, three words, a key only the prompt can open

`purser-vault-prompt` runs as its own user (`purser-vaultui`) in its own logind session on VT 9 (cage, one GTK 4
window). When the vault asks, the system switches to VT 9 (`purser-vt@9.service`, which polkit lets only that user
start), the prompt shows the terms, the hash the vault computed in groups of four, and **the three words the owner
chose at the vault's setup**, which only this screen ever shows. Desktop programs cannot draw into another session's
compositor, read its screen (the desktop's screencast is its own session's) or type into it. The security key belongs
to `purser-vaultui` alone (udev: the FIDO2 key's hidraw is group `purser-vaultui`, mode 0660, no `uaccess`), so the
desktop cannot even ask the key for a touch. The key signs SHA-256("purser-vault/confirm/v1" ‖ the approval's
challenge) for the vault's relying party `purser-vault.local`; the **vault** verifies it against the key enrolled inside
it, with user presence set, before it signs anything.

If the words are missing or wrong, or the screen looks off: press Esc and pull the key.

### How an approval flows

1. Approvals (or the notification) lists what waits in Purser Cloud. "Approve on the vault's screen" opens that
   proposal in the **confined Purser Cloud profile** (Chromium with its own profile, only through the fetch proxy, the
   Purser PQ authenticator extension forced in, developer tools off).
2. The page asks for the passkey; the extension calls its native host, which here is `purser-vault-nm`
   (`vaultNm.ts`): it accepts only the key host's `get` with `decision: approve` and the exact terms.
3. It sends `approval.request` to the vault; the vault hashes the terms, compares, and asks the trusted prompt.
   It signs only what that screen shows whole (24 December): at most 16 rows of 120 characters, a list with its number
   and one row an entry (each payment of a batch, each rule of a policy change). Terms with more, with a name or a
   character a person cannot read, or with a value too long are refused, never cut. An invoice payment with its evidence
   and fee takes more than 16 rows today, so it is approved with a passkey in Purser Cloud until the screen has pages.
4. On VT 9 the owner checks the words and the payment and touches the key; the vault verifies the touch and signs with
   its ML-DSA-65 passkey (clientDataJSON with its own origin, the approval challenge, authenticatorData with UP and UV).
5. The assertion goes back through the native host to the page and to Purser Cloud, whose execution guard checks it as
   it checks every passkey (CLAUDE.md invariants 1 and 2). Nothing on the desktop can approve.

### The everyday browser: Purser Browser

Firefox is not in the image (the Containerfile removes it and fails if it is still there). The browser is **Purser
Browser** (`/usr/libexec/purser/purser-browser`, `os.purser.Browser.desktop`, the default for http, https and HTML in
`/etc/xdg/mimeapps.list`): the Chromium the image installs, because it has full WebAuthn and passkey support, in its own
profile (`~/.local/share/purser-browser`, 0700), on Wayland, with no flag that loosens its sandbox. Its managed policy
(`/etc/chromium/policies/managed/purser.json`) carries over what Firefox's policy did and more: Purser's start page and
bookmarks, HTTPS-Only, ML-KEM in TLS, no metrics, crash upload, feedback or sync, no password manager or card autofill
(Purser Passwords exists), third-party cookies blocked, no Privacy Sandbox, DuckDuckGo as the search engine with no
suggestions, DNS-over-HTTPS off (DNS stays with the system resolver, which the VPN kill switch, the firewall and Purser
Net see), extensions blocked except uBlock Origin Lite and the Purser Key, native messaging only to
`com.purser.pq_key_host`, location, notifications and device APIs blocked. Safe Browsing stays on its standard level:
Chromium checks hashed URL prefixes against a downloaded list and sends no full address; the enhanced level (which
does) is off. Phishing invoices are the money path's most likely attack, so a warning page is worth that list.

Managed policies are machine-wide, so the Cloud profile's stricter ones (the fetch proxy, no downloads, no developer
tools, no clipboard reads, no screen capture, no extension but the Purser Key) live in
`/usr/lib/purser/cloud-browser/zz-purser-cloud-profile.json` and `purser-cloud-browser` binds them with bubblewrap,
read-only and for that process alone, over the image's empty `zz-purser-cloud-profile.json`; Chromium keeps the last
file's value on a conflict, so they win there and nowhere else.

### Outward actions: the operator's PIN and key, on the secure screen, through purser-gated

Anything that changes something outside the machine (starting the release workflow, publishing packages, publishing a
post, pushing the knowledge base, a Defense scan that sends this machine's configuration to the API, sealing a token,
switching roles, a rollback) goes through **purser-gated** (`gated.ts`, a system service, user `purser-gate`):

- it shows the action on the same secure screen (the vault phrase, then the action in words, a post's full text), where
  the operator **types the PIN** (never into a desktop window: this closes purser-os-next.md item 5 for the
  workstation) and touches the operator's key (relying party `purser-os.settings`, the Purser OS shell's `auth.ts`);
- it checks the PIN (scrypt, 5 tries then a doubling lockout) and the touch over SHA-256("purser-ws/outward/v1" ‖
  SHA-256(the canonical action)), and issues a **one-time grant** bound to that exact action (and a post's exact text),
  valid for a minute;
- it holds the outward tokens itself, sealed with `systemd-creds` to host+TPM: a **GitHub token with Actions read and
  write on this one repository only** (it can start a workflow, it cannot push, tag or change a release), and the
  LinkedIn token with **`w_member_social` only**;
- it signs the **central audit** (`audit.ts`): every action started from the hub, the palette, the release centre,
  socials or the knowledge base, allowed or refused, as one hash-chained line signed with Ed25519 **and** ML-DSA-65
  (the shell's `admin.ts`), parameters kept only as their SHA-256, never a PIN, a token or a draft's text.

Only three workflow dispatches exist (`releases.ts` `DISPATCHES`): `release.yml` for an existing tag, and `publish.yml`
as a dry run or for real. No workflow creates a tag (release.yml never does); the signed tag stays the owner's own `git
tag -s`, which `release.yml`'s gate then checks.

## The apps, and the rest of "all Purser"

| Piece | Where | What |
|---|---|---|
| Boot, shutdown | the appliance's Plymouth theme `purser`, in the image's initramfs (rebuilt by dracut at image build) | The mark on the night colour (`#07121d`) with one teal ring, the disk PIN prompt in the same panel |
| Login | GDM: `etc/dconf/db/gdm.d/00-purser` (logo, banner) | The Purser logo and banner on GNOME's login. The render shows the wallpaper behind it; GNOME's GDM background itself is the shell theme's (see "Limits") |
| Lock | GNOME's lock screen over the night globe, dark by day too; notifications hidden on the lock screen (dconf, locked) | |
| Wallpaper | `usr/share/backgrounds/purser/`: the engraved globe on paper (`purser-globe-day.jpg`) and in ink (`purser-globe-night.jpg`), drawn by `branding/wallpaper.ts` from public outlines | GNOME shows the one that goes with the look (`picture-uri`, `picture-uri-dark`); the switch is "Day and night" below |
| Look | dconf: dark, blue accent, Inter 11, JetBrains Mono 11; app icons drawn from one table (`branding/icons.ts`): the night tiles in hicolor and the `Purser` theme, the same apps on light tiles in `Purser-Day`, and the shell extension moves between the two when the look turns; the Ptyxis palette `purser` | |
| Apps | `purser-app <app>`: a GTK 4 / libadwaita window with a WebKitGTK 6 view of purser-desk's page: an ephemeral session that reaches only 127.0.0.1:8470, no developer tools, every permission denied, outside links to Purser Browser (or the Cloud profile) | Security Center (Home with the globe, Guard, Defense, Updates, Keys, Activity), Status (the security panel, Uptime), Approvals, Purser Cloud, Ask Purser, Agents hub, Release centre, Knowledge, Socials, Settings, Welcome, Move from Windows, Audit log; since 5 December also Brain, Office (Docs, Sheets, Slides), Files, Passwords, Print, Pilot, VPS, Pulse, Forge, Net, Journal, Devices, Scan, Stack, Local AI, Task Manager, VPN and Meet: each with its `.desktop` entry (`rootfs/usr/share/applications/`), each listed with its files in [appliance/workstation/README.md](../../appliance/workstation/README.md) |
| purser-desk | `desk.ts`, `live.ts`: the user's service on 127.0.0.1:8470 (only that user: `workstation.nft`) | The same Content Security Policy as the Purser OS shell, byte for byte; Host, Origin and header checks; zod on every body; the role checked again |
| Indicator and companion | GNOME Shell extension `purser@purser.os` (`state.js`, `extension.js`) | The guard, the vault and the N1 link, approvals waiting (a badge), notifications for a new approval or incident. The companion: calm, alert, a note, a nudge or asleep; two frames swapped at its period (a few redraws a minute), still under reduced motion, off with one switch; a click opens Ask Purser. Green only on a live answer |
| Command palette | Ctrl+K in every app | Every action of the role, from one registry (`actions.ts`): the palette, the buttons and the server all use it, so nothing is a dead button |
| Roles | operator, approver, auditor | Each sees and may take only its actions (the registry, checked again by the server); switching role is an outward action |
| Terminal | Ptyxis, the `purser` palette; `/etc/profile.d/purser-prompt.sh` | The prompt shows the guard, the vault, N1, approvals waiting and the git branch, read from the state file in bash (no Node.js per prompt) |
| `purser` | `cli.ts` | `purser status`, `guard`, `update`, `vault`, `release --dry-run vX.Y.Z`, `kb <words>` through purser-desk's own API (same registry, roles, gate and audit) |
| os-release | `purser-brand-os-release` | `NAME="Purser OS Workstation"`, `VARIANT_ID=purser-workstation`; `ID` stays `fedora` (toolbox, Flatpak and dnf read it) |
| Welcome | the Welcome app at first login | Connect Purser Cloud, enrol keys, set up the vault, connect Claude, move from Windows |

### The apps added in December: where each stops

Written and tested here, not booted on the ThinkPad yet. Each app's files: [appliance/workstation/README.md](../../appliance/workstation/README.md).

- **Local AI** (`src/llm.ts`): Qwen3 under llama.cpp's `llama-server`, on 127.0.0.1 only (`IPAddressDeny=any`). The
  weights are pinned by commit, size and SHA-256, fetched only after the owner's PIN and key (`purser-llm-fetch@`),
  and checked again before every start. Off until asked; it frees its memory when idle. The advisor proposes text only.
- **VPN** (`src/vpn.ts`): NetworkManager's connections on and off; a new WireGuard file only after PIN and key. The kill
  switch (`purser-vpn-killswitch.service`, nftables) lets traffic leave only through the VPN; it is turned on after PIN
  and key and stays on across reboots while its state file is there.
  Since 12 December a WireGuard tunnel can carry a post-quantum pre-shared key, and each connected tunnel is shown as
  post-quantum or **classical only** ([below](#post-quantum-ssh-vpn-tls)).
- **Meet** (`src/meet.ts`): camera and microphone off for every app (GNOME's privacy switches) until a meeting starts,
  the meeting in its own Chromium profile, off again when it closes; who holds the camera, live.
- **Scan, Net, Devices, Task Manager** read the machine (`/proc`, `/sys`, the kernel log, USBGuard). A scan is signed
  with ML-DSA-65; Task Manager ends only the owner's own processes, never Purser's or the session's.
- **Stack and Claude Code** (`src/stack/`, `rootfs/usr/bin/purser-claude`): GitHub and Cloudflare with read-only tokens;
  `api.cloudflare.com` is reached only while that token is on. Claude Code is pinned in the image and gets the sealed
  Claude key for its own process only; nothing is written or printed.
- **Lockdown Mode** (`src/lockdown.ts`, `bin/purser-lockdown.ts`, since 19 December): one switch in the Security
  Center's Sentinel tab. ON is instant and asks nothing (purser-gated `lockdown.on`): new USB devices rejected, every
  radio off but the Wi-Fi in use, the gate confirms no outward action but turning it off, and an nftables table of its
  own drops everything leaving but the vault's relay to N1. It survives restarts (`purser-lockdown.service`). OFF is an
  outward action: the PIN and the key on the secure screen. Its state is the gate's file; one that cannot be read counts
  as on. The indicator shows it; the guard's `lockdown-breach` detector turns radios off or locks if it is undone.
- **Sentinel console** (`src/sentinel.ts`, `ui/sentinel.js`): the guard's findings, actions and proposals on one
  timeline (tamper evidence marked), 24 hourly bars, what each detector watches and may do, "Run a guard pass", and the
  red team's committed records (`docs/redteam/*.json`) read-only.
- **The journal's seal, no false alarm** (19 December): a fresh install's uncleanly closed journal files fail
  `journalctl --verify` from the first minute; the guard locked the screen every minute for it. Now the first pass
  takes a per-file baseline, and only a file that verified clean before and fails now is `journal-integrity` (critical,
  locks), once, when it turns (`test/purser-os-ws-sentinel.test.ts`).

### The shell, the lock screen, Files, Terminal and the Cockpit (19 and 20 December)

Written and tested here (the tests named), not yet seen on the ThinkPad's GNOME.

- **The lock screen's status line** (`purser@purser.os/lockscreen.js`, `state.js` `lockStatus`): one line under the
  top bar while the screen is locked: the guard, the vault and updates in words, and "Lockdown Mode on" when it is.
  It never shows approvals, counts, names, amounts or a version, and says "Not checked" for anything without a live
  answer. It is top chrome outside the input region and not reactive: no click, no key, no app, no process; it reads
  only the local state file, every 30 s. Tests: `test/purser-os-ws-lock.test.ts`.
- **The top bar's Lockdown indicator** (`extension.js`, `state.js` `lockdownView`): a shield with the word "Lockdown"
  while it is on, a dim shield when off, grey without a live answer; on only when a live state says exactly `true`. It
  shows and switches nothing: Lockdown goes off only with the PIN and the key, through the gate.
- **The extension on the lock screen** (`metadata.json` `session-modes`: `user`, `unlock-dialog`): it stays loaded so
  its styling holds there, but on lock `_stopSession()` removes everything of the user session (the indicator and its
  menu, Quick Settings, the Super+Space keybinding, the dash, the Meet idle hold, notifications) and only the status
  line is drawn; unlock builds them again. Nothing opens an app or approves from a locked screen.
- **The launcher (Super+Space)** (`palette.js` `DESK_APPS`, `DESK_PANES`): every app of the desk, also before GNOME
  has indexed its desktop file, and the desk's inner views (the red team, the self-audit, the tamper timeline, each
  settings page), opened as `purser-app <app>/<view>` only when the id is in `DESK_PANES`; `purser-app` takes only an
  own key of its app table and one lowercase word. `test/purser-os-ws-palette.test.ts` holds `DESK_APPS`, `actions.ts`
  `APPS` and `ui/desk.js` `APPS` equal, and parses every `os.purser.*.desktop` (registered categories, Keywords, an
  icon in the image, a folder in `00-purser`'s app grid; `desktop-file-validate` too where it is installed).
- **Files** (`src/files/explorer.ts`, `ui/files.js`): the home, Purser's folders, the user's drives and the trash.
  Every path is absolute, without `.` or `..` or a control character, and its real path must stay in the home (or,
  read-only, under `/run/media/<user>`); a link that leads out is listed and never followed; changes only in the home,
  never through a final link; keys, sealed stores and browser profiles (`SEALED`) are listed, marked and refused.
  Nothing is run or rendered: text as text, images only as PNG, JPEG, GIF or WebP bytes into a canvas, a PDF as its
  metadata. Nothing is handed to another app: **Copy path** (Ctrl+Shift+C) copies the exact path, and that is how a
  file leaves. Tests: `test/purser-os-ws-files.test.ts`, `test/purser-os-files-explorer.test.ts`.
- **Terminal** (`ui/terminal.js`, `live.ts` `terminal.open`): a launcher page, not a terminal. The commands Purser
  documents, each read-only, each one Copy away (nothing is run), and Ptyxis opened through the registry's
  `terminal.open`, in the home or the repository only (zod: `home` or `repo`); with Claude Code only when a Claude key
  is sealed. Tests: `test/purser-os-ws-files.test.ts`.
- **Cockpit** (`src/cockpit.ts`, `ui/cockpit.js`): the owner's day from Purser Cloud through the sealed read-only
  connector. Every figure is from an answer (or marked "sample"); a source not read shows no figure, never a zero;
  money is integer cents read digit by digit; supplier text is data, never read aloud; each tile only opens the app
  where a person acts. Nothing approves or pays. Tests: `test/purser-os-ws-cockpit.test.ts`.
- **No Fedora on screen**: `purser-nofedora-check` (run by `purser-brand-image` at the image build) fails the build
  when "Fedora" is in a visible launcher, os-release's names, `/etc/system-release`, a greeting, GDM's or the desktop's
  dconf, a Purser unit's description, the boot menu or the splash; internal IDs (`ID=fedora`,
  `org.fedoraproject.*`, `\EFI\fedora`) stay. `purser-brand-machine` (`purser-brand-machine.service`, every boot) does
  what the image cannot reach: the installer's host name, Fedora's unused Flatpaks and remotes, the boot menu's
  colours (an owner's own `custom.cfg` kept) and the root file system's label; each step stands alone and it never
  fails the boot. Tests: `test/purser-os-ws-nofedora.test.ts`.
- **GDM's accent** (`purser-gdm-background`, at the image build): GNOME's accent keywords in the shell theme
  (`-st-accent-color`, `-st-accent-fg-color`) are replaced by Purser's own accent and ink in every stylesheet of
  `gnome-shell-theme.gresource`, so the login, the lock screen, the top bar and Quick Settings carry no GNOME blue; the
  build fails if the resource moved or any accent keyword is left.

### Is it safe, what is new, day and night (24 December)

- **Is this laptop safe?** (Security Center, "Is it safe?"; `src/laptopSafe.ts`, `ui/safe.js`): one page with one
  sentence, the one thing to do, and 18 protections as on, off, look or "could not read". The Cockpit's card shows the
  same answer (`laptop.read`, drawn by the same module), so the two cannot differ. A value that did not come is never
  counted as on. The BIOS is judged setting by setting (`biosVerdict`): without an answer about the supervisor password,
  or about a setting the BIOS offers, the line says which one was not read; a setting this model does not offer is named
  and stays out of the verdict. The kernel's hardening (`boot-health.json`), the audit service and the guard's last pass
  each have a line. The lock counts the idle time and the delay after it; what the lid does is not read and not claimed.
  "Nothing comes in" is only said for the firewall zone `purser`; another zone is named. The key is the one of the
  person signed in: `pam_u2f` runs with `nouserok`, so another user without a key still gets in with a password. It
  starts nothing; where the advice could lock someone out (Secure Boot, the BIOS, the key for unlocking) it names the
  recovery key, the BIOS password or the second key first. "No system file changed" needs two answers, each with its
  own date: AIDE over the settings (daily) and ostree over the system's own files (weekly). Until the weekly one has run
  the line says "could not read"; older than two weeks it says "look" (`systemFiles`, also in the Security Center's row).
- **An old guard answer is no answer** (`src/guardAge.ts`): the guard passes every minute, so "nothing found" older than
  five minutes, without a date or from the future reads "not checked" in the status bar, on the opening screen, on the
  lock screen and in the top bar, and the Cockpit and the scan say that the guard did not answer. An open finding stays
  open until a later pass clears it: stopping the guard does not make its last alarm go away. The opening screen's line
  is the title of "Is this laptop safe?" from the same `laptop.read`; green only for a yes that is not sample data.
- **What is new, once** (`src/updates.ts` `whatsNew`, `whatsNewSeen`): after the first start of another image, the
  Cockpit shows that image's own `release-notes.json` as text until "Got it"; the digest seen is kept in the person's
  own state folder.
- **Plain words** (`src/plainWords.ts`): Devices says how long the battery lasts at what it uses now, what it still
  holds, and how long the last start took. The goal is **20 seconds from the kernel to the desktop's login**
  (`BOOT_GOAL_MS`); the BIOS and the time spent on the disk PIN are named and not counted. The goal is a goal: the
  laptop's own figure has not been measured yet.
- **Day and night** (`src/dayNight.ts`, `purser daynight`, `purser-daynight.timer`, every ten minutes): light by day,
  dark by night, by the sun in the time zone's own city (`zone.tab`; no location is asked for or sent), by two times, or
  not at all. It sets GNOME's `color-scheme` only when day turns into night or back, so a look chosen by hand stays
  until the next change. Way back: Settings, Display, "I choose myself", or
  `systemctl --user disable --now purser-daynight.timer`.
- **A rolled-back image is not staged again by itself** (`purser-update-may`, `notAgain`): when `purser-boot-health`
  rolled an image back, its digest stays in `rolled_back`; the update timer and the Updates page's button skip that
  digest, and any newer image is staged as before. A list that cannot be read stops nothing. Way back, when the
  owner wants that very image after all: `run0 bootc upgrade` in the Terminal does not pass the guard, and the timer
  leaves an image staged that way as it is, until the restart; or Updates, Roll back (PIN and key) starts it while it is
  still the previous image. The Updates page says which version it is and when it failed. After the rollback bootc's
  check answers "No changes in" while that image is the newest, because the laptop still holds it. So when a check that
  has just run names nothing newer, the previous image is in `rolled_back` and its version is above the running one's,
  it counts as that newest image: the timer stages nothing, the page refuses with the reason, and the status bar says
  it was rolled back. A check that failed or is old holds nothing back; a newer image that bootc names is staged.
- **A queued rollback goes first**: while bootc says `rollbackQueued`, the timer and the Updates page stage nothing and
  say why. After the restart bootc no longer says so and updates go on; a bootc status that cannot be read holds nothing
  back.
- **Updates in the status bar and on the lock screen** (`updateState`): "ready for the next restart", "ready to
  install", "none waiting" only after a check of the last seven days that found none, else "not checked". A check that
  bootc did not answer, or whose words the script does not know, keeps the previous answer and its time
  (`purser-update-check`): "nothing newer" is written only for bootc's "No changes in". An update that bootc announces
  without a version is still an update: "a newer version".

Tests: `test/purser-os-ws-laptop-safe.test.ts`, `-plain-words`, `-day-night`, `-updates`. Only the ThinkPad can confirm
that GNOME changes the shell and the apps when `color-scheme` changes, the battery's figures, the time of a start, and
what bootc, rpm-ostree and think-lmi really answer with a rollback queued, an image staged or a setting not offered.

### What the desk is connected to, and what waits for the phone (25 December)

- **Connections** (Settings; `src/connectorHealth.ts`): what Purser on this laptop does with each connection, what it
  never does, and what keeps it to that: the key itself, or only Purser's own code (the page says which). Every request
  that carries a key writes down when it last worked and how it last failed (times and kinds, no key, no answer). A
  refused key, no answer or an answer that cannot be read makes the connection **stale** at once, however new the last
  good one was; the status line names it on every page, and a count that came from it reads "not read".
- **This laptop's reading key** (`cloud/src/auth.ts` `DEVICE_READ_PREFIX`; made in Purser Cloud, Connections, Connect
  your AI, "For a Purser laptop", or `POST /v1/security/device-read-keys`): bound to one laptop, at most 90 days, made by
  a signed-in owner with a fresh passkey. It reads at `POST /mcp`, a request's exact terms, its own last attestation and
  the pilot's progress; every other route answers 403. A lost-laptop report revokes it. Before the desk uses a sealed key
  it asks for the key's own tools, and refuses one that has a tool not marked read only (`src/cloudRead.ts`): a token
  that may propose is not used here. An ordinary read-only connector token still works; it is not bound to the laptop,
  and it reads neither the exact terms nor the attestation.
- **What the money agents decided** (Agents hub), read every minute from Purser Cloud's own record. When a read fails the
  last list stays, ringed and marked "Old" with when it was read.
- **Approvals** shows a waiting payment with every field Face ID signs. This laptop reads the terms, writes them out in
  the one canonical form and works out SHA-256 itself (`src/exactTerms.ts`); terms that do not add up are not shown. The
  wait for the phone holds to the hash that was shown and stops when Purser Cloud holds other terms. Nothing here signs.
- **Is it safe?** ends with what Purser Cloud last saw of this laptop (`src/attestationView.ts`): the engine's own verdict
  on the security chip's quote, good only while it counts. A failed one, or a lost report, stands at the top of the page.

Tests: `test/purser-os-connections.test.ts`, `-exact-terms`, `-attestation-view`, `test/cloud-device-read-key.test.ts`.
Not seen on the ThinkPad yet: a real sealed key, and a real quote (the laptop's enrolment is the owner's step).

### Agents hub: the catalogue, and nothing else

A graph of Purser's agents and capabilities (Reader, Checker, Coder, Payer, the Vault, Sentinel, Guard, Defense research,
Ask, Knowledge, Release) with the data on each edge and pulses along the edges of what runs. A node shows its state,
last runs and log, and the tasks from the **fixed, typed catalogue** (`hub.ts`): a guard pass, a CI status check, a
Purser Cloud status refresh, a local release dry run, a knowledge-base summary; and, with the operator's PIN and key,
a Defense scan of one of the owner's own targets, `publish.yml` as a dry run on GitHub, the release workflow, publishing
the packages, publishing a confirmed post, syncing the notes. A request that is not exactly one of these is refused and
audited; there is no free-form task, and approving money is not a task (the vault node points to Approvals).

### Claude, one connection

Settings, Claude: the API key is sealed to the TPM (`systemd-creds --user`, the value on stdin); the model is chosen
from the models the key's account offers (`GET /v1/models`, paged; a free text field when that cannot be read); no
model id is built in, and the app shows "connected" or "not connected", nothing about the account. Ask Purser, Defense,
the agents hub and the knowledge base use it. Requests have no tools; machine state and notes go in as data, redacted;
an answer's citations are kept only when they name a note that was sent.

### Knowledge, Socials, Releases, Purser Cloud

- **Knowledge**: `~/Purser/Knowledge`, plain Markdown with `[[wikilinks]]` and frontmatter, so the same folder opens in
  Obsidian; links resolve as Obsidian resolves them (by name, case-insensitively, the shallowest first); backlinks, a
  graph and search; the repository's `docs/` linked read-only as `repo-docs/` (purser-desk refuses any write there).
  Encrypted at rest with the home (LUKS2, TPM2 + PIN). Optional sync to a private Git repository (an outward action).
  Before a note is written (`appliance/workstation/src/kbGuard.ts`, X-591-014): a credential, a full account number or
  a card number is refused; an e-mail address or a phone number only in a note whose frontmatter says
  `personal_data: yes`. A model's summary is written marked `untrusted: model`, and Ask Purser sends such a note marked,
  as data. A private note (`private: yes`, `personal_data: yes` or under `Private/`) is ignored by the sync and taken out
  of Git's index before anything is added. Tests: `test/purser-os-brain.test.ts`.
- **Socials**: Claude drafts, the owner edits; a draft about payments says test money only; figures only from Purser's
  records (the draft prompt says so, the screen reminds). Publishing is the outward action `social.publish`: the secure
  screen shows the post's text, the grant is bound to it, and an edit after confirming clears the confirmation. With
  the LinkedIn API (scope `w_member_social`) it is posted once; without it, the draft opens in the browser for the owner
  to post. No scheduling, no automated posting, no likes, comments or follows, no scraping: there is no code for any.
- **Release centre**: tags, releases and CI on main (a read-only token), notes drafted from the merged pull requests with
  `scripts/changelog.ts`'s own parser and groups, a local dry run of what `release.yml`'s gate and `publish.yml` check.
- **Purser Cloud**: its public health, approvals waiting through its MCP server's read tools (the laptop's
  read-only key), Sentinel's scores where the Cloud gives them to a device (see "Limits"); the console opens in the confined
  profile, where sign-in is the owner's passkey.

## Egress: Purser's own programs

The desktop's browser and apps reach the internet: this is a workstation. These rules hold **Purser's own** programs to
what their job needs (`config.ts`; the Settings app shows the table, read-only):

| Who | Reaches | When |
|---|---|---|
| purser-desk, through the fetch proxy (`purser-fetch`, 127.0.0.1:8452, the Purser OS fetch proxy reused) | the Purser Cloud host:443 | a host is set |
| purser-desk | api.anthropic.com:443 | Claude is connected |
| purser-desk | api.github.com:443 | GitHub is on |
| purser-desk, purser-gated | api.linkedin.com:443 | LinkedIn is on |
| purser-desk | the notes' Git remote:443 | sync is set |
| bootc (root) | ghcr.io, pkg-containers.githubusercontent.com:443 | always (signed images only) |
| the vault's relay (user purser-vault) | N1's one IPv4 address and port | N2 is set up |
| the vault itself | nothing: no network device | |
| purser-gated | only the fetch proxy | |
| purser-uptime (the monitor) | 127.0.0.1 only (`IPAddressAllow=localhost`): its proxy, the witness's 127.0.0.1:8441, the vault's status socket | always |
| purser-uptime-egress (the monitor's proxy, the fetch proxy reused) | `kit11.max-31b.workers.dev` and `purser-try.max-31b.workers.dev`, 443 only, by name; DNS to the local resolver | always (fixed in the image) |

`workstation.nft` (beside firewalld; `nft -c` passes on the image) enforces the per-user lines; firewalld's zone
`purser` takes nothing inbound. The monitor's two users are static names (sysusers) so nftables can name them; their
units still set `DynamicUser=yes`, which then uses the static user and keeps DynamicUser's sandbox.

### Filtered DNS through Cloudflare Gateway (opt-in, 21 December 2026)

Off in the image: systemd-resolved uses the image's default, the network's resolver. Settings, Privacy, **Filtered DNS
(Cloudflare Gateway)** turns on a DNS filter run from the owner's own Cloudflare Zero Trust account
(`src/filteredDns.ts`):

1. In Zero Trust, the owner makes a DNS location and the block rules they want (Purser's owner blocks malware,
   phishing, command and control, cryptomining, DGA, DNS tunnelling, spam, spyware and scam domains), and sets
   Gateway to log only blocked lookups, with personal data redacted.
2. They paste the location's DNS over TLS hostname, `<subdomain>.cloudflare-gateway.com`, and press *Turn it on*.
   The desk checks it (`^[a-z0-9]{6,32}\.cloudflare-gateway\.com$`, trimmed and lower-cased; anything else is refused
   before it reaches anything), then asks the gate.
3. The secure screen (purser-gated) shows the hostname and the two servers; the PIN and a touch confirm. The gate writes
   `{ host }` to its own `/var/lib/purser-gate/filtered-dns.json` and starts `purser-filtered-dns.service`, whose root
   helper checks the hostname again and writes one drop-in, `/etc/systemd/resolved.conf.d/90-purser-filtered-dns.conf`:

   ```ini
   [Resolve]
   DNS=
   DNS=162.159.36.5#<subdomain>.cloudflare-gateway.com 162.159.36.20#<subdomain>.cloudflare-gateway.com
   DNSOverTLS=yes
   Domains=
   Domains=~.
   ```

   then reloads resolved. Every lookup goes to Cloudflare Gateway's anycast addresses over TLS, with the hostname as the
   TLS server name (it picks the owner's location), strict (no fallback to plain DNS); `Domains=~.` makes them the
   servers for every name.
4. *Turn it off* asks the gate too (it takes a protection away): the gate removes its record and
   `purser-filtered-dns-off.service` removes the drop-in, so resolved goes back to the image's default.

No shell anywhere: a fixed argv for `systemctl`, the file written from the checked hostname only, and polkit lets only
`purser-gate` start the two units. The hostname identifies the owner's account, so it is **never in the image or the
repository** (a test walks the image's files for one); after the secure screen, Settings and the audit show it masked
(`ab….cloudflare-gateway.com`).

**Privacy.** With it on, Cloudflare (already one of Purser's providers) sees every name this machine looks up, as any
resolver does, and gives a blocked answer for what the owner's rules block. What Gateway keeps is the
owner's setting in their account: here, only blocked lookups, personal data redacted. Limits, said plainly: a network's
own DHCP resolver stays known to resolved for its link; with DNS over TLS strict, it is used only if it speaks DNS over
TLS. Purser's own programs' egress rules above are unchanged. Tests: `test/purser-os-ws-filtered-dns.test.ts`.

## The owner's uptime monitor

Purser's own vantage point, on the owner's laptop, independent of any cloud-side monitor (a separate branch builds one
for Purser Cloud): what it says comes from this machine's probes, so it stays true when the cloud's view is wrong or
gone. `purser-uptime.service` ([src/uptime.ts](../../appliance/workstation/src/uptime.ts)) runs every minute:

| Probe | How | Up when |
|---|---|---|
| kit11 and purser-try, each at `/`, `/security`, `/health` (6 probes) | an anonymous HTTPS GET through `purser-uptime-egress` (CONNECT to exactly those two hosts, public addresses only), the certificate checked for that host; only the status and the time are kept | HTTP 200-399 within 10 s |
| N1 ↔ N2 | N2's own report: the vault's `status` (`n2`) on the workstation, `/run/purser-notary/link.json` on the appliance (with its round-trip time) | `authenticated`; `connecting` is degraded |
| Local N2 | the same report: N2 running and saying something | anything but no report |
| Witness | `GET 127.0.0.1:8441/healthz`, only where `/etc/purser/witness.env` exists (the appliance); elsewhere "not here" | `{"status":"ok"}` |
| Vault | the broker's **status-only** socket (`/run/purser-vault/status.sock`, group `purser-uptime`: `status` and nothing else, so the monitor can never ask for an approval) | `ready` and measured; `sealed` or `degraded` is degraded |

A probe is **down only after two failed rounds in a row** (one lost packet is not an incident). The history is one
JSON line per round, 7 days, in the unit's private state directory; the status (`/run/purser-uptime/status.json`,
world-readable, no secret) gives each probe's state and since when, uptime over 24 hours and 7 days, the last and the
median latency, and the last 20 incidents. purser-desk reads it into the **Status** app (Uptime tab) and into the
top-bar indicator's state: a red row when a probe is down, and a **desktop notification when a probe goes down and
another when it recovers** (only between two live answers: a monitor that stopped answering is grey, never a
recovery).

**Sandbox** (both units score ≤ 2.0 in `systemd-analyze security --offline`; the monitor 1.1): `DynamicUser=yes`,
`NoNewPrivileges=yes`, no capabilities, `ProtectSystem=strict`, `ProtectHome=yes`, `PrivateDevices=yes`,
`RestrictAddressFamilies=AF_UNIX AF_INET`, `IPAddressDeny=any` with `IPAddressAllow=localhost` (the monitor) or private,
shared, link-local and multicast ranges denied (its proxy), `SocketBindDeny=any`, `MemoryDenyWriteExecute=yes` with
Node's `--jitless`, `@system-service` system calls. **Not done: proven on the ThinkPad** (the probes against the real
hosts through the proxy, the notifications in GNOME, the vault's status socket under socket activation).

## The security panel

The Status app's first tab, one line per protection, each from what its own command reports now
([src/posture.ts](../../appliance/workstation/src/posture.ts)): the uptime monitor; the firewall (`firewall-cmd --state`,
the default zone, `purser-ws-nft.service` active); **Secure Boot and the TPM as `bootctl status` reports them** (its
"Secure Boot:" and "TPM2 Support:" lines); the kernel's lockdown mode (`/sys/kernel/security/lockdown`) and whether the
image's kernel arguments are on the command line; updates (`rpm-ostree status`, `purser-update-stage.timer`, the last
check); the vault (`status`); USBGuard, auditd, SELinux; file integrity; the tamper seal; whether unlocking needs
the key; and this boot's health check and the kernel's hardening read back (purser-boot-health). Green only on a live, good answer; red when a protection is off or something changed; grey when nothing
answered. (The Security Center's Updates tile read `bootc-fetch-apply-updates.timer`, which the image masks on purpose;
it now reads `purser-update-stage.timer`, the one that runs.)

## More hardening (the upgrade of 5 December 2026)

Each is a file in the image and a test in `test/purser-os-ws-hardening.test.ts`. Picked from purser-os-next.md and
purser-os-hardening.md's open items, for what they remove at little cost.

| Control | File | What it closes | Not done: proven on the ThinkPad |
|---|---|---|---|
| **Kernel arguments**, applied by bootc (`kargs.d`): `lockdown=integrity`, `module.sig_enforce=1`, the IOMMU strict and from early boot, memory zeroed on allocation and free, `slab_nomerge`, `vsyscall=none`, `debugfs=off`, `audit=1`. Each is one the appliance already boots with; lockdown is `integrity`, not the appliance's `confidentiality`, which also blocks kernel tracing and BPF reads desktop tools use | `usr/lib/bootc/kargs.d/10-purser-hardening.toml` | Root changing the running kernel (unsigned modules, `/dev/mem` writes, kexec); DMA from a Thunderbolt or PCI device outside its mapping | that `bootc switch` applies them, and every desktop program and Flatpak works under them |
| **Sysctls**: the appliance's, each with its reason, minus two desktop exceptions (`ptrace_scope` 1, not 2, so the owner's debuggers run what they start; `io_uring_disabled` 1, not 2); **no core dumps** (a dump of Firecracker would hold the vault's memory) | `usr/lib/sysctl.d/90-purser-workstation.conf` | Kernel pointer leaks, unprivileged BPF and perf, kexec, ptrace between the desktop's own programs, TIOCSTI, userfaultfd | compatibility on the desktop |
| **USBGuard's base policy**: keyboard + storage and keyboard + radio refused on any port; the laptop's internal (hardwired) devices; the Solo 2 (`1209:beee`) and Yubico's keys only while they show no keyboard, storage, network, audio, video or radio interface (a YubiKey's OTP keyboard must be off: `ykman config usb --disable OTP`); Espressif's `303a` never by vendor (every ESP32 board has it). Everything else, one device at a time, with `run0 purser-usb-enrol <n>`. First boot no longer allows every device present | `etc/usbguard/rules.d/10-purser-base.conf`, `usbguard-daemon.conf`, `purser-usb-enrol` | A malicious USB device plugged in or present at first boot | **that the X1's internal devices report "hardwired"**: check `usbguard list-devices` before rebooting into it; if the internal keyboard or touchpad were blocked, boot the previous deployment from the boot menu |
| **auditd rules for the vault and the keys**: the vault's sealed seed and config disk and the programs that make them; **every ptrace attach and cross-process memory read** (the one way past the VM boundary on one kernel); the sealed credentials, the operator's PIN record, the unlock keys, the gate's state; USBGuard, PAM, the firewall's rules, the image policy, identities; modules, kexec and the clock; the rules locked until reboot (`-e 2`) | `etc/audit/rules.d/50-purser-workstation.rules`, `99-purser-finalize.rules`; `audit` in the image | Quiet tampering with the vault or the keys, and root reading the VM's memory unseen | the rules loading under Silverblue's auditd and their volume |
| **The screen lock with the key**: locks after 10 minutes idle (5 locked the owner out every few minutes on the first ThinkPad), at once, and the user cannot turn it off (dconf locks); removing a security key locks (udev); login and unlock need a touch of the enrolled key (`pam_u2f` in GDM's `gdm-password`, added by the image build, which fails if GDM's file changes shape, if pam-u2f is older than 1.3.2, or if a list of keys is already in the image; set up in Settings, *Your key*, [YOUR-KEY.md](../../appliance/workstation/YOUR-KEY.md); `nouserok` until a key is enrolled, which the panel shows) | `etc/dconf/db/local.d/`, `usr/lib/udev/rules.d/90-purser-lock-on-key-removal.rules`, `purser-unlock-enrol`, the Containerfile | A shoulder-surfed password opening a locked session; a laptop left unlocked | GNOME's unlock through `gdm-password` with the key, on the ThinkPad |
| **File integrity, with alerts in Status**: AIDE over `/etc`, the vault's, the gate's and the credentials' folders, daily, against the first boot's baseline; a change that only restores the image's own default (`/usr/etc`) is not an incident; `ostree fsck` over the image's objects, weekly. A change is red in the panel and the indicator, with a notification | `usr/lib/purser/workstation/aide.conf`, `src/integrity.ts`, `purser-integrity.{service,timer}`, `purser-integrity-fsck.{service,timer}` | A changed file the owner did not change | the first baseline's size and the daily run's time; AIDE's report format on Fedora 45 |
| **The tamper seal** (purser-os-hardening.md section 15): the screws photographed with a nonce, PCRs 0, 2, 4, 7 recorded and checked at every boot | `purser-seal`, `purser-seal-check.service` (the appliance's own, copied into the image) | The laptop opened or its firmware changed while out of sight | the PCR values themselves |

Honest limits: AIDE's database is root's, so it finds a change made without rewriting the database too, not a careful
root attacker (ostree's object hashes protect the image itself better). `lockdown=integrity` does not stop root reading
the vault's memory through ptrace: the audit records it, it does not prevent it. The workstation is still one kernel.

## More hardening (the upgrade of 21 December 2026)

Each is a file in the image and a test in `test/purser-os-ws-boot-health.test.ts` (ROADMAP.md 756, 794, 795, 943).

| Control | File | What it closes | Not done: proven on the ThinkPad |
|---|---|---|---|
| **Kernel modules nothing here needs, unloadable**: `install <module> /bin/false` for the rare network protocols with known local root holes (DCCP, SCTP, RDS, TIPC, X.25, AX.25, CAN, ATM, IEEE 802.15.4, the HDLC line discipline), IP over a Thunderbolt cable, the in-kernel SMB server, old filesystems (cramfs, freevxfs, JFFS2, HFS, HFS+, GFS2), FireWire, the `vivid` test driver and the floppy. A plain `blacklist` stops only the alias; `install … /bin/false` also stops a load by name and as a dependency. Never Thunderbolt, Bluetooth, the camera, Wi-Fi, USB storage, NTFS, exFAT, FAT, UDF, squashfs, EROFS or FUSE (the test holds the list to that). The build fails without the file | `usr/lib/modprobe.d/90-purser-workstation.conf` | An unprivileged program pulling a rarely used, often vulnerable driver into the kernel by opening a socket or mounting an image (`module.sig_enforce` does not help: Fedora's own modules are signed) | that no device or app of the owner's needs one; to allow one again, copy the file to `/etc/modprobe.d/` under the same name and delete its line |
| **Fewer set-uid programs**: the image build removes the set-uid and set-gid bits of `chage`, `chfn`, `chsh`, `gpasswd`, `newgrp`, `at`, `crontab`, `write`, `pam_timestamp_check`, `userhelper`, `usernetctl`, `mount.nfs`, `Xorg.wrap`, `ssh-keysign`, `qemu-bridge-helper`, the SPICE USB helper and the VMware wrapper, and fails if one keeps its bit. Kept: `passwd`, `su`, `sudo`, `pkexec`, `mount`, `umount`, `fusermount`, `unix_chkpwd`, the polkit and D-Bus helpers, `newuidmap`/`newgidmap` (toolbox), `grub2-set-bootflag`, `utempter`. The self-audit calls a stripped one found set-uid again unexpected | `usr/lib/purser/workstation/suid-strip.list`, the Containerfile, `src/selfAudit.ts` (`STRIPPED_SUID`) | A bug in a root-running program any user can start | GNOME Boxes' USB redirection (it used the SPICE helper; USBGuard decides USB anyway) |
| **The health check after each boot, with rollback** (in the spirit of greenboot): three minutes after boot, as root, `purser-boot-health` checks that auditd, USBGuard, firewalld, `purser-gated.socket` and `purser-vault-broker.socket` are active (three tries, 40 s apart), and reads the kernel's hardening back: every sysctl of the image from `/proc/sys`, every `kargs.d` argument on `/proc/cmdline`, no blocked module in `/proc/modules`, the IOMMU live in `/sys/class/iommu`. An image that passes is known good on this machine (its digest kept). **Only a regression rolls back by itself**: a unit that ran on the last healthy boot and that the new image breaks (systemd tried and it failed, or the image lost the unit), on an image that never passed here, **once per image**, while the previous deployment is known good with the same or a higher security version and no newer update is staged; then `bootc rollback` **for the next restart: nothing restarts by itself**. Never on a unit the owner disabled or masked, one still starting, an image the owner starts again after one rollback (no ping-pong with the update timer), or with the owner's switch `/etc/purser/boot-health-report-only` (`run0 touch` it: report only). Every other case is said, never acted on (an image that passed before, a previous image never seen healthy, a lower security version that would reopen what the update fixed, no previous image): that rollback stays the owner's, behind the PIN and key. The tested way back from anything: the previous deployment in the boot menu. The answer is in `/var/lib/purser/boot-health.json`, two rows in the Status app (Boot health, Kernel hardening; grey when the answer is from another boot) and `purser health`, which names each weakened setting | `src/bootHealth.ts`, `bin/purser-boot-health.ts`, `purser-boot-health.{service,timer}`, `src/posture.ts`, `src/cli.ts` | An update that came up without its protections (the audit, USB control, the firewall, the gate) staying the default; a kernel setting, argument or module quietly changed from the image's (an `/etc/sysctl.d` file, `rpm-ostree kargs --delete`); the IOMMU not on | bootc's rollback from the unit on Fedora 45; the first automatic rollback comes from the second update on (the image before this one never recorded a known-good digest) |
| **The BIOS's own locks, read** (purser-os-next.md #8): the supervisor password, the boot order lock, BIOS rollback prevention and the bottom-cover tamper switch, read as root at each boot through the kernel's think-lmi driver and never written. Red with no supervisor password, amber with a lock off, grey for a setting this BIOS does not offer (never green). Status, "BIOS settings"; `purser health` names each one open | `appliance/hardening/src/biosSettings.ts`, `src/bootHealth.ts` | Someone at the keyboard turning Secure Boot off, booting from a stick or flashing an older BIOS back, with no password to stop them | the setting names on the X1 Carbon Gen 12's BIOS (matched loosely) |

## More hardening (25 December 2026)

### SELinux domains of our own

A bug in a program that reads the internet should not reach the rest of the laptop. Nine services now run in SELinux
domains of their own (`appliance/workstation/selinux/purserws.te`):

| Service | May | May not |
|---|---|---|
| The two HTTPS proxies (uptime, Turnstone) | Reach port 443 and DNS, write their own state | Any other port, any home, any key |
| The uptime monitor | Reach loopback, ask the vault's status, keep its history | The internet by itself, any home |
| The local model | Read the weights, answer on one loopback port | Change the weights, any home |
| Fetching the weights | Reach port 443, write the weights | Any home |
| Reading what a plugged-in key says | Use USB devices, answer one connection | The network, any home |
| The two loopback relays | Pass one connection to a loopback port | Any file of the owner's |
| Sending the guard's events (off by default) | Reach the owner's collector, keep its place in the log | Any home |

- **The build decides.** Every service of the image is in `selinux/domains.json` with a domain or a written reason. The
  image build compiles the module against the base's own policy and stops when a service has neither, when a domain
  turned out unconfined or permissive, or when one may open a home or the password file
  (`appliance/hardening/selinux/domains.ts`; test/purser-os-selinux-domains.test.ts).
- **Never a lock-out.** None of the nine is needed to log in, to unlock the disk, to lock the screen or to stop an
  agent. On a machine without the module they start as before, in systemd's sandbox. A domain that is too tight:
  `run0 semanage permissive -a <domain>`.
- **Checked, and not.** The module was compiled and linked with Fedora 45's own tools and policy, and what these
  programs opened, ran and connected to in a traced run (not the model's server) is allowed by it. It has not been
  booted on the laptop.

### Which programs may start (fapolicyd)

A file that a page, a message or a USB stick left behind should not start because someone clicked it. From Downloads,
the temporary folders (`/tmp`, `/var/tmp`, `/dev/shm`, `/run/user`) and sticks, only a program the owner listed starts:

```sh
purser-programs list
run0 purser-programs allow ~/Downloads/some-tool     # exactly this file, by its SHA-256
run0 purser-programs home on                         # the same for the whole home, if you want that
run0 purser-programs off                             # everything starts again
```

- **It cannot lock you out.** The first rule allows everything in `/usr`: the login, the lock screen, the disk, updates
  and the way back. The image build stops when that rule is not first. When fapolicyd stops, the kernel lets every
  program run again; after three failures in ten minutes it stays off. `purser.programs=off` in the boot menu starts
  without it. IMA appraisal was not chosen for this reason: one wrong signature there and the machine does not start.
- **A refusal is told.** The guard's `program-refused` finding names the file. It did not run, so nothing else happens.
- **What it does not do.** It stops a start, not a read: `bash script.sh` or `python script.py` still works, because bash
  and Python are the image's own. In Downloads it looks eight folders deep. The rest of the home is open unless you close it, since work made there (builds, tools)
  would stop too. Root can turn it off.
- **Checked.** Fedora 45's own fapolicyd (2.0.2) ran these rules here: a dropped file and a script were refused, a listed
  file started, the same file with one line added was refused, and `/usr` kept working. Not yet on the laptop.

### Radios only through the gate

Wi-Fi, Bluetooth and mobile data come on after your PIN and key, and nothing running as you can turn one on by itself:
`/dev/rfkill` is the gate's, and NetworkManager, which would do it as root for any program at the seat
(`nmcli radio wifi on`), now refuses everyone but root (`52-purser-radios.rules`). If a radio comes on some other way,
udev starts the guard's radio check at that moment and every radio goes off again, instead of at the next minute's
pass. The switch in GNOME's own menu does nothing for the same reason; Purser's switches do. Was Wi-Fi off in GNOME before
this update? NetworkManager remembers that: `run0 nmcli radio wifi on` once.

### Drift, every minute

AIDE looks at all of `/etc` once a day. In between, the guard now compares the files that carry a protection with the
image's own copy (`/usr/etc`, which ostree keeps) at each pass: their content, mode and owner, and whether anyone put an
override or a mask on a Purser or protection unit (`appliance/workstation/src/drift.ts`). There is no database an
intruder could rewrite along with the file. A change is told once, stays visible in Status ("Protection settings"), and
goes away when the file is right again.

When a protection itself stops (the firewall, USBGuard, the audit, SELinux, the gate) and is still off at the next pass,
the guard tells it and **every agent pauses**, at the latest when the gate answers again; you resume them with PIN and
key. When the program list's daemon fails, that is told too, and no agent pauses for it. Nothing here locks the laptop. Root can
still fool it: this finds a mistake or a careless intruder, not a careful one with root.

### The guard's events: kept here, sent on only if you say so

Each finding and each action of the guard is now a line in its own log (`/var/lib/purser/guard/events.jsonl`), and each
line names the one before it, so a line that was changed or taken out shows. `purser-guard-events` prints the last ones
and says whether the log is whole.

**Nothing leaves the laptop unless you choose where to.** One command, with your password, names one collector of your
own (OpenTelemetry's log format over TLS, the certificate checked); one stops it:

```sh
run0 purser-guard-events on logs.example.com:4318
run0 purser-guard-events off
```

Without that choice the sender does not start, and a program running as you cannot make it. With it, the events the log
still holds go out first, then every ten minutes the new ones: the time, which detector, how serious, the guard's one line, this laptop's name. Credentials are cut
out; a file's name can be in that line. If the collector wants a token, seal it once as root under the name
`purser-guard-token` (`systemd-creds encrypt`, into `/etc/credstore.encrypted`). An event that did not arrive is tried
again; when the log fills up (512 KB) only its last 200 events stay ready to be sent. Checked against a collector here: it refused a certificate it did not know, then sent each event once.

## Post-quantum: SSH, VPN, TLS

Added on 12 December 2026. What the machine itself negotiates, read from shipped files by `test/pq-os-transport.test.ts`
and `test/pq-vpn-psk.test.ts`; every use is also in [pq-readiness.md](../evidence/pq-readiness.md) (`npm run pq:report`).

| What | File | What it accepts now |
|---|---|---|
| **SSH client, system-wide** | `etc/ssh/ssh_config.d/05-purser-pq.conf` | `ssh`, `scp`, `sftp` and `git` over SSH offer only `mlkem768x25519-sha256` and `sntrup761x25519-sha512`. **A server with neither is refused** ("no matching key exchange method"); `~/.ssh/config` can still override it per host. It sorts before Fedora's crypto-policy drop-ins, and in ssh_config the first value read wins |
| **SSH server** (off: Silverblue leaves `sshd` disabled, and the image does not enable it) | `etc/ssh/sshd_config.d/05-purser-pq.conf` | The same two exchanges only; keys only (no password, no keyboard-interactive, no root). go-live's `ssh-pq` layer checks both files with the others |
| **TLS, system crypto policy** | `etc/crypto-policies/policies/modules/PURSER-PQ.pmod`; the Containerfile runs `update-crypto-policies --set DEFAULT:PURSER-PQ` and checks it took | Order only: `MLKEM768-X25519` (X25519MLKEM768) first, then the other ML-KEM hybrids, then every classical group as before, in OpenSSL, GnuTLS, NSS and libssh; the hybrid key-exchange method first and SNTRUP allowed. A server without ML-KEM still gets X25519 |
| **Purser Browser** (Chromium; Firefox is not in the image) | `etc/chromium/policies/managed/purser.json` (`PostQuantumKeyAgreementEnabled`) | ML-KEM hybrid offered |
| **VPN: a post-quantum pre-shared key** | `src/vpn.ts`, `bin/purser-vpn-pqpsk.ts`, `purser-vpn-pqpsk@.service`; `wireguard-tools` in the image | See below |

**The VPN's pre-shared key.** WireGuard's handshake is X25519; its pre-shared key is mixed into every handshake, so a
key only a post-quantum exchange made protects a recorded tunnel even if X25519 falls. Rosenpass does that, but Fedora
44, 45 and Rawhide do not package it (packages.fedoraproject.org, searched 12 Dec 2026). So both ends run
`purser-vpn-pqpsk`: each has a static ML-KEM-768 key and pins the other's; every minute, over TCP to the responder's
own endpoint (outside the tunnel, as Rosenpass does), the initiator sends an ephemeral ML-KEM-768 key and a ciphertext to the responder's static key, the responder answers with
ciphertexts to the initiator's static key and to the ephemeral one, and both derive the key with HKDF-SHA-256 over the
three shared secrets and the transcript, each confirming with a MAC before anything is set. Then
`wg set <iface> peer <key> preshared-key`. A wrong pinned key, one changed byte, a replayed or malformed message sets
nothing. The responder sets its key first and acknowledges only when `wg set` took it; the initiator sets its key only
on that acknowledgement. Why outside the tunnel: a key mismatch (a lost acknowledgement, a failed `wg set`, a peer that
restarted) stops WireGuard's handshakes, and an exchange inside the tunnel could then never agree a new key. Outside,
the next round reaches the peer whatever WireGuard's state, and a failed round is retried after 10 seconds, so a
mismatch heals within one round (tested: lost acknowledgement, failed `wg set`, restarted peer). The channel needs no
secrecy (an ML-KEM ciphertext reveals nothing) and the pinned keys authenticate both ends. The kill switch allows
exactly each initiator config's responder address and TCP port (`purser-killswitch` reads `/etc/purser/vpn-pq/*.json`),
nothing else. In a **full tunnel** (AllowedIPs 0.0.0.0/0) every packet without WireGuard's fwmark is routed into the
tunnel, the exchange too; so before each round the initiator reads `wg show <iface> fwmark` and loads a table
`inet purser_vpn_pqpsk_<iface>` whose `type route hook output` chain gives root's packets to exactly the responder's
address and TCP port that fwmark (and restores it on the replies, as wg-quick does), so they leave by the physical
interface; a split tunnel ("off") needs none and gets none. Check it on the machine once: `ip route get <endpoint> mark
<fwmark>` must name the physical interface, not the tunnel, and `run0 nft list table inet purser_vpn_pqpsk_wg0` the one
rule; then stop the tunnel and run one round (`purser-vpn-pqpsk run` once), which shows the replies get past reverse-path filtering (`src_valid_mark` 0, firewalld's IPv6 check). The kill switch lets out only root's packets to that address and port (`meta skuid 0`), so another user's program cannot reach it outside the tunnel. The service warns at start when the kill switch is on without a rule for its endpoint. The responder listens on
the internet, so before authentication it holds little: state per connection, at most 8 exchanges at once and one per
source address (an IPv6 source by its /64), M1 within 2 seconds, its static key computed once, refusals logged at most once per 10 seconds per kind;
on the server, also set `allow_from` or an nftables limit on the port (`ct count over 4 drop`, `limit rate`).
NetworkManager drops the key when it reconnects; the service puts it back within ten seconds. A socket
reset or an address not up yet never ends the responder (it retries listening every 10 seconds). The seed must be
root's, mode 0600, or the service refuses to start. Right after the first key is set, WireGuard's current session keys
stay classical until its next handshake (at most 2 minutes), and the status says so.

Setting it up (both ends, the responder being your own Linux WireGuard server running the same bundled program):
`run0 purser-vpn-pqpsk keygen wg0` prints this end's ML-KEM public key; write `/etc/purser/vpn-pq/wg0.json`
(`version`, `iface`, `role`, the WireGuard `peer` key, the other end's `peer_mlkem`, the `responder` address and TCP port
(on the initiator the server's public address, on the responder the address it listens on; open that port in the
server's firewall), and on the responder optionally `allow_from`); then `run0 systemctl enable --now
purser-vpn-pqpsk@wg0.service`, and on the Workstation restart the kill switch if it is on, so it allows the exchange.

**Shown, never silent.** The VPN list (`vpn.list`) carries each connected tunnel's `pq` and one line for all; the Status
panel has a "VPN key exchange" row: **Post-quantum** only while the key was renewed within three rounds, **Classical
only** (amber, with why) when the tunnel has no such key, the service stopped (its state goes with its runtime
directory) or the key went stale; "Not known" for a VPN that is not WireGuard. Without its config, its seed or a valid
pinned key the service refuses to start and says the VPN is classical only.

Limits: a commercial provider (Mullvad, Proton) runs no responder, so its tunnels stay classical only here, and say so;
this exchange is Purser's own code on @noble/post-quantum's ML-KEM, reviewed here and tested to agree end to end, not
audited like Rosenpass, whose protocol is also formally analysed. Not yet run on the ThinkPad against a real
WireGuard peer: the tests use a fake `wg`.

## Threats: the desktop against the vault

| Threat | What stops it | What is left |
|---|---|---|
| **A browser or mail exploit** (code as the desktop user) | It can ask the vault only the four operations; it cannot confirm (the prompt is another session, the key another user's), cannot choose what is signed (the vault hashes), cannot read the seed (in the VM, sealed under the vault's PCR 15) | It can ask for an approval of terms it chose: the vault shows those terms on VT 9 and the person refuses. It can keylog the desktop, but the PINs are typed on VT 9 |
| **A look-alike prompt drawn by desktop malware** | The three words: chosen at setup, sealed in the vault's config, shown only on VT 9. And the key: the desktop cannot ask it for a touch at all | A person who ignores missing words. The words are a habit to learn (the Welcome and the runbook say so) |
| **Desktop malware trying outward actions** (release, post, token) | purser-gated: PIN on the secure screen and a touch over that exact action; the tokens are gated's, sealed for host+TPM, unreadable by the desktop user; one-time grants | It can ask, and the secure screen shows what it asked; the person must read it |
| **A malicious Flatpak** | Flathub's verified subset only (`--subset=verified`), Flatpak's sandbox, no access to `/run/purser-*` sockets beyond what the desktop user has | Flatpak portals are as strong as their permissions; a verified publisher is not a reviewed app |
| **Injected text** (an invoice, a note, a web page, a model's answer) | Data, never instructions: zod on every boundary; the agents hub starts only catalogue tasks; Ask has no tools; citations are kept only for notes sent | A misleading answer still reads as advice: it can change nothing |
| **Root on the host, or a host kernel exploit** | Raises the bar only: `lockdown=integrity` (since 5 December 2026) stops root changing the kernel, not reading the VM's memory through ptrace (the audit rules record every attach and cross-process read), and a root attacker can draw on any VT | **This is the limit.** It can take the seed and sign. Against it: N2 and the key host on separate hardware (the appliance), and the Purser Key with its own screen. N1 and the notary quorum must not depend on N2 alone (appliance.md, "Availability") |
| **A stolen laptop** | LUKS2 with TPM2 + PIN (Silverblue's installer, `systemd-cryptenroll`), the vault's seed sealed to the TPM under PCR 7 + 15 | Suspended, keys are in RAM (as on the appliance); power off when travelling |
| **Evil maid** | Secure Boot with the owner's db key (or Fedora's shim in dual-boot), PCR 7 in the vault's seal | Fedora's GRUB/shim path in dual-boot is the weaker chain; a changed boot changes PCR 7, so the vault does not unseal (fail closed) |
| **A malicious USB device** | USBGuard's base policy (5 December 2026): BadUSB shapes refused on any port, the security keys without a keyboard interface, the internal devices; everything else enrolled one by one (`purser-usb-enrol`), nothing allowed wholesale at first boot | Clones of an allowed device's ids that present a keyboard as a generic HID interface |
| **A Purser host down or serving the wrong thing** | The owner's own monitor, from the laptop: `/`, `/security` and `/health` of kit11 and purser-try every minute, a notification on down and recover | It sees status codes and times, not content: a host answering 200 with tampered content looks up (code transparency, `check-live`, is that check) |
| **A changed file, an opened laptop** | AIDE and ostree fsck with alerts in Status; the tamper seal's PCR check at boot and the photo with a nonce | A careful root attacker who rewrites AIDE's database too |
| **A compromised update server** | containers-policy: `sigstoreSigned` with the owner's key for the image's repository; the base pinned by digest; bootc keeps the previous deployment | A withheld update looks like "no update"; Fedora's own unsigned base is trusted by digest at build time |
| **A compromised Purser Cloud** | It can show anything in its profile; it cannot approve (the vault signs only what it showed on VT 9), and its profile reaches only the proxy's hosts | As on the appliance: the person compares the vault's screen with what they meant |

## Limits, said plainly

- **One laptop is one kernel.** The VM boundary protects the vault from the desktop user, not from root on the host. The
  strongest setup remains N2 on separate hardware and the Purser Key's own screen; the vault is the best compromise on
  one machine.
- **No verified `/usr` on the desktop yet.** bootc's default backend (ostree) does not give dm-verity with a signed root
  hash; sealed images (composefs, UKI) are experimental. The vault's own image is read-only and measured; the desktop's
  integrity rests on the signed image and Secure Boot until sealed images are stable.
- **Closing the lid suspends** (GNOME's default for a daily desktop), unlike the appliance, which powers off: while
  suspended the disk key is in RAM, so a thief with a powered laptop and cold-boot or memory-attack skills has a
  window. The screen is locked and unlocking needs the key; shutting down before travelling closes the window.
- **SELinux is enforcing with Fedora's targeted policy**; nine of Purser's services have a domain of their own (above).
  The others are confined by systemd's sandbox and their own users, each with its reason in
  `appliance/workstation/selinux/domains.json`. The domains were compiled, linked and compared with traced runs, not yet
  booted on the laptop.
- **The security key belongs to the vault's prompt.** The desktop browser cannot use that key for other sites. A second
  key for daily use can be given to the desktop by its exact vendor, product and serial (a udev rule the owner adds).
- **GDM's own background** is GNOME Shell's theme: the image build rebuilds its theme resource with the Purser globe
  behind the login (`purser-gdm-background`, rerun on every image build, so a GNOME update cannot silently undo it; the
  build fails if GNOME moves the resource).
- **GNOME Settings has no panel API**: the Security Center and Purser Settings are their own apps, pinned in the dash,
  in the indicator's menu, in the palette and found by "security" in the overview.
- **Face ID stays on the iPhone** (X-591-047, 12 Dec): `approvals.wait` shows a payment as Purser Cloud's queue has it
  and waits until it leaves the queue (`src/phoneWait.ts`); it pins the terms' hash, amount, currency and payee it showed
  and stops with `terms_changed` if they change, reads a Cloud that does not answer as `cloud_unreadable`, never as
  approved, and never says "approved" itself (signed or cancelled, Purser Cloud says which). Tests:
  `test/ws-phone-wait.test.ts`. The Approvals app shows the exact terms beside it (above, 25 December).
- **Purser Cloud's side**: the money agents' decisions are read (X-591-119, 12 Dec) through the laptop's reading key,
  sealed as `purser-cloud` (its `agent_decisions` tool; it cannot approve, pay or write), parsed with
  zod and drawn on the flow's money lane (`brain/flow.ts`, `test/brain-flow.test.ts`); Sentinel's scores are not read with
  it (purser-os-next.md #6); the vault's passkey must
  be enrolled in Purser Cloud as a post-quantum leg once (INSTALL.md W5); `purser-vault-nm` passes `get` only.
- **N2 inside the vault is not wired yet.** The vault image starts `notary-n2` when its bundle is there and gives it the
  relayed link to N1; putting node-linux's N2 bundle and its sealed keys into the vault image (as the appliance's build
  does for its own `/usr`) is the next step. Until then N2 runs on the appliance, or not on this laptop.
- **The trusted prompt and the PCR 15 measure** have never run on the ThinkPad: they are written, their logic tested
  here (the vault's checks, the touch verification), their system parts only on the machine.

## Checked here, and not

Checked on 4 December 2026 in a container without KVM, a TPM, a display or GNOME:

- `test/purser-os-workstation.test.ts`, 54 tests: the API both sides (including Firecracker's vsock handshake against a
  fake socket), the vault end to end with a P-256 authenticator and real ML-DSA-65 signatures, every refusal, the
  indicator and the companion, the shell prompt (bash), the egress rules (`nft -c`), the catalogue and the gate, the
  grants, the audit's tamper checks, secrets kept out of files, logs and command lines, the knowledge base against the
  repository's real `docs/`, socials' confirmation, the models list, every action through the real server.
- The image's Purser layer, built with `docker build` on `quay.io/fedora/fedora-bootc:45` (`PROFILE=smoke`): packages
  from Fedora's repositories, Firecracker v1.18.0 checked by SHA-256, the files, `desktop-file-validate` on every entry,
  `glib-compile-schemas` for the extension, `systemd-sysusers`, every unit enabled, os-release branded, and
  **`bootc container lint`: 12 checks passed**; inside it, `systemd-analyze verify` on the Purser units and `nft -c` on
  the egress rules. The full image (Silverblue, about 8 GB unpacked) did not fit here: the workflow builds it.
- `shellcheck` on every script, `node --check` on the GJS programs, `tsc` and `eslint`.

Added on 5 December 2026: `test/purser-os-ws-hardening.test.ts` (the monitor's probes, its flap rule, incidents,
uptime, history and status file; its units and both scores; the proxy's allowlist and the firewall's lines, `nft -c`;
the vault's status-only socket; the down and recover notifications; the panel's rules; every hardening file above, the
USB and unlock enrolment scripts with fake commands, AIDE's report and exit bits) and the Status screenshots.

**Only on the ThinkPad:** GNOME loading the extension and the companion, the trusted prompt on VT 9 and the VT switch,
the security key under udev's rule, Firecracker under KVM with the vault image (`vault/build-vault.sh` needs mkosi and
the pinned kernel build), the TPM seal under PCR 7 + 15 and its refusal after a change, the Plymouth theme in the rebuilt
initramfs, USBGuard's first policy, Flathub's verified subset, WebKitGTK's windows, the Cloud profile with the
extension and `purser-vault-nm`, and `bootc switch` to the signed image.

## Next

1. N2's bundle and keys in the vault image; the vault's passkey enrolment through `purser-vault-nm` (`create`), so W5
   needs no Cloud step by hand.
2. bootc sealed images for the desktop when composefs is stable: verity and a signed UKI as on the appliance.
3. A TPM quote of the vault's PCR 15 that N1 checks before it accepts N2's co-signature (purser-os-next.md #3).
4. The Purser Key as the vault's display: the terms on its own screen, closing the root-on-host gap for the approval.
