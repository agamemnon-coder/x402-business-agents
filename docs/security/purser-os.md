# Purser OS: the boot, the shell, Settings and the defences

Purser OS is the image under [appliance/](../../appliance/README.md) for the owner's ThinkPad X1 Carbon Gen 12. This page
says what the boot, the home screen and Settings do, what each setting writes, what the image enforces whatever anyone
clicks, and what can only be seen on the ThinkPad. The threat model is [appliance.md](appliance.md). Test money only.

**Written down and tested here, not yet booted.** As of 4 December 2026 (branches `purser-os-ui` and `purser-os-v2`) no image has been built
or booted with these pieces: the build needs the owner's keys. What was checked, and how, is in "Checked here, and not"
at the end. The pictures below are rendered by `appliance/branding/render.ts`; the shell's are made with
**sample data** (`appliance/branding/sample.ts`, labelled "Sample data" in the top bar), not from the ThinkPad.

| | |
|---|---|
| ![The boot splash](../../appliance/branding/screens/boot-splash.png) | ![The disk PIN prompt](../../appliance/branding/screens/pin-prompt.png) |
| ![Home](../../appliance/branding/screens/home.png) | ![Settings](../../appliance/branding/screens/settings.png) |
| ![Home with N1 down, no TPM answer, an update on trial](../../appliance/branding/screens/home-degraded.png) | ![The security self-test](../../appliance/branding/screens/settings-selftest.png) |
| ![Home's widgets, customising](../../appliance/branding/screens/home-widgets.png) | ![Home without WebGL: the 2D globe](../../appliance/branding/screens/home-2d-fallback.png) |
| ![Guard](../../appliance/branding/screens/guard.png) | ![Defense: security research on your own systems](../../appliance/branding/screens/defense.png) |
| ![Updates: a GitHub release, each check](../../appliance/branding/screens/updates.png) | ![Updates: a release without its build attestation, refused](../../appliance/branding/screens/updates-refused.png) |
| ![Repository](../../appliance/branding/screens/repository.png) | ![Admin](../../appliance/branding/screens/admin.png) |
| ![Ask Purser OS](../../appliance/branding/screens/ask.png) | ![Settings, Claude](../../appliance/branding/screens/settings-claude.png) |

## The boot

One picture from power-on to the home screen: the Lenovo logo (firmware), systemd-boot with no menu (`timeout 0`), the
Purser splash in the initrd, the disk PIN, the splash again while the system starts, the login on tty1 on the
same ink, then the kiosk with the shell.

| Piece | Where | What |
|---|---|---|
| Plymouth theme `purser` (the default) | `mkosi.extra/usr/share/plymouth/themes/purser/`, `plymouthd.defaults` | Script plugin, the workstation's look by night (24 Dec 2026): Purser's mark on flat ink (`#07121d`), one hairline round it and a short teal arc running along it (2.8 s a lap, eased); the mark fades in at start and glides up when a prompt opens; prompts are flat panels with 12 px corners, the states one line of words with an icon; red only for a refusal. Words in Mona Sans (in the pictures); what the script writes itself in Inter, the initrd's one font. Light by design: the images are drawn once (`render.ts --assets`, at twice 1920 × 1200) and scaled to the screen at start; nothing is drawn or scaled per frame, and a frame moves or fades about 16 small sprites (up to about 25 during the first 1.4 s or a glide) |
| The disk PIN prompt | the theme's `SetDisplayPasswordFunction` | A panel, Dutch above, English below. The panel is chosen from systemd-cryptsetup's own words (`src/cryptsetup/cryptsetup.c`): "Please enter TPM2 PIN:" → **Enter the disk PIN**; "TPM2 or security token PIN" → the FIDO2 variant; a second PIN prompt in one boot → **Wrong PIN: try again** (each try counts in the TPM's lockout); "recovery key" → **The TPM did not open the disk: recovery key needed** (the boot chain changed). Anything else is shown as plain text, cut to 96 characters: prompts and messages are data |
| The TPM states | the theme | After an answer: **The TPM is checking the PIN**; when the root file system is mounted: **Disk unlocked by the TPM** |
| Integrity and update states | `purser-boot-splash` (+ `.service`, after `purser-boot-check`, before the login) | Reads, never decides: **Boot chain verified** or **Platform check failed: not blessed** (from `purser-boot-check`), **New version on trial** (systemd-boot's `LoaderBootCountPath`), **Fell back to the previous version** (a newer UKI on the ESP with no tries left). It only sends `plymouth display-message --text=purser:<state>` |
| Plymouth in the initrd | `mkosi.conf` `InitrdProfiles=plymouth`; `mkosi.initrd.conf/` | mkosi's own `plymouth` initrd profile (mkosi v27.1) puts plymouth in the default initrd; `mkosi.initrd.conf/` (the documented "extra configuration for the default initrd") adds the script and label plugins, Inter, and the theme from the image's own tree (`ExtraTrees=`), so there is one copy |
| Quiet, clean output | `KernelCommandLine=` | `quiet splash loglevel=3 rd.udev.log_level=3 udev.log_level=3 rd.systemd.show_status=auto systemd.show_status=auto plymouth.ignore-serial-consoles vt.global_cursor_default=0`. Errors still reach the console (log level 3 and worse), failed units are still shown, `rd.shell=0 rd.emergency=reboot systemd.debug_shell=0` are unchanged: nothing is weakened for looks |
| The console's colours | `vt.default_red/grn/blu=` | The 16 VT colours in the Purser palette (black is the splash's ink, blue `#6ea8ff`, green `#34d399`), so tty1's login continues the splash |
| The login | `greetd/config.toml` | tuigreet in the Purser palette with a bilingual greeting; the approver's session is cage + Chromium `--app=http://127.0.0.1:8450/` |

**How the PIN reaches Plymouth (the supported way).** systemd-cryptsetup asks for the TPM2 PIN through systemd's
password agents (`ask_password_auto`); with plymouth running, `systemd-ask-password-plymouth.path` (shipped in Fedora's
`plymouth` package, verified in its file list) hands the question to plymouthd, and the theme's password function shows
it. Nothing custom sits between the PIN and the TPM: the theme only sees the prompt text and the number of characters
typed (`bullets`), never the PIN.

**Boot menu names.** `brand-os-release.sh` makes each UKI's `.osrel` `PRETTY_NAME="Purser OS <version>"`, so systemd-boot
names each entry "Purser OS <version>". **"(previous)" is not added**: systemd-boot titles a type #2 (UKI) entry from the
UKI's own `.osrel`, which is signed and fixed at build time, and has no setting for a per-entry suffix. The only way to
label one entry "(previous)" is a type #1 entry file with its own `title` (systemd 254+ `uki` key), which would move
boot counting from the UKIs to entry files and change the A/B fallback that `purser-health-check` depends on. That is
not worth a cosmetic label; the menu sorts the newest first, the previous version second, and the shell's Updates screen
says which slot is current and which previous.

## The shell (the home screen)

`appliance/shell/`: a small local web app the kiosk shows, in Dutch and English (top bar, NL / EN).

| Part | Runs as | Can |
|---|---|---|
| `purser-shell` (`server.ts`) | `purser-shell`, `PrivateNetwork=yes`, `SocketBindDeny=any`, no writes, no capabilities, `MemoryDenyWriteExecute=yes` (Node `--jitless`) | Serve its fixed files on the socket systemd binds (`purser-shell.socket`: `127.0.0.1:8450` only) and ask `purser-settingsd`. `systemd-analyze security --offline`: **0.4** |
| `purser-settingsd` (`settingsd.ts`) | root, socket-activated (`/run/purser/settingsd.sock`, root and group `purser-shell` only), `PrivateNetwork=yes`, writes confined to `ReadWritePaths=` (the files in the table below), devices only the FIDO2 key (hidraw) and the TPM | Read what the screens show; change a setting; decide again, itself, whether a change loosens. **3.7** (it must write root's configuration) |
| `purser-egress` (`egress.ts`) | `purser-egress`, `127.0.0.1:8451` (socket-activated) | Open a CONNECT tunnel to the Purser Cloud host on 443. **1.3** |
| `purser-update-check` | `purser-update`, timer | Fetch a release's signed metadata from the release host. **2.2** |

**Content Security Policy, exactly** (`server.ts` `CSP`, tested byte for byte): `default-src 'none'; script-src 'self';
style-src 'self'; img-src 'self'; connect-src 'self'; font-src 'none'; media-src 'none'; object-src 'none'; frame-src
'none'; worker-src 'none'; manifest-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none';
require-trusted-types-for 'script'; trusted-types 'none'`. Plus `X-Frame-Options: DENY`, `nosniff`, `no-referrer`,
COOP/CORP/COEP same-origin and require-corp, a `Permissions-Policy` that turns off camera, microphone, USB, HID, serial.
The UI builds the page with `createElement` and `textContent` only (no string ever becomes HTML; Trusted Types with no
policy enforces it); Inter is a system font (`rsms-inter-fonts`); nothing is loaded from anywhere else.

**Who may ask.** Only the approver's processes reach 8450 and 8451 (the firewall's output chain matches the socket's
user). The shell also refuses a `Host` other than `127.0.0.1:8450` (DNS rebinding), any API call without its
`X-Purser-Shell` header (another origin would need a CORS preflight, and `OPTIONS` is refused), a change whose `Origin`
is not the shell or whose body is not JSON, and every body that does not parse (zod, strict). `purser-settingsd` parses
again and decides; the shell decides nothing.

| Screen | Shows | From |
|---|---|---|
| **Home** | Since v2: Purser Security's trust globe in WebGL (`ui/globe3d.js`, three.js r170 served by the shell; the 2D globe of `src/ui/globe.ts` where WebGL is missing), cards beside it that follow their nodes, and ten widgets (below). The boot-integrity line in the top bar | `purser-status --json`, the guard, the repository, health, updates and fleet reads, all through settingsd |
| **Approvals** | The configured Purser Cloud host and a button that opens it (a new window; Ctrl+W returns) | Settings, Network |
| **Notary N2** | The service's state, the link (state, hub, hub key, answers), N2's public key id and seal binding, the last 8 co-signatures (time, company, request id, terms hash prefix) | `systemctl show`, `/run/purser-notary/link.json`, the seal record, `/var/lib/purser/notary/notarized.jsonl` (read-only; each line parsed with zod) |
| **Updates** | Current and previous slot (from the UKIs on the ESP), the version floor, the channel, **the last verified boot** (written by `purser-update-verify --raise-floor` after a blessed boot), **the last update installed** (the newest UKI's time on the ESP), the last check and its verification, **Check now** | `/efi/EFI/Linux`, the floor, `purser-update-check`'s result |
| **Keys** | The PQ key host (runs, configured, relying party, second factor), whether the operator's Settings key is enrolled, the enrolled USB devices, and Purser Key / Solo 2 / YubiKey as present or not | the key host, the settings, `/sys/bus/usb/devices` (vendor 303a, 1209:beee, 1050) |
| **Settings, Security self-test** | `purser-status --self-test`: PASS or FAIL for Secure Boot, the PCR 11 policy, lockdown, the command line, the sysctl set, the firewall, USBGuard, the kiosk's policies, NTS, N2's sealed key, Thunderbolt, SSH, audit, the sealed journal, boot integrity; each failure with its fix. Read-only. The same list runs on the command line (`run0 purser-status --self-test`, exit 1 on any failure), and `check-components.sh` holds the image's configuration to the same checks | `purser-status` |
| **Activity** | The security log: the Purser units, USBGuard, the firewall, chrony; whether the journal is sealed | `journalctl -o json` (read-only), the FSS key's presence |

**Empty and error states.** When settingsd does not answer, Home says so in a banner and every tile and defence reads
"No answer" in grey; nothing is shown as safe without an answer. A down link is red on its tile and on the globe; an
unreadable TPM, an update on trial, no connection to Purser Cloud yet each have their own words and colours (pictures:
`home-degraded.png`, `home-offline.png`). The defences show a verdict word in the chosen language; the device's exact
words are in the tooltip and in the self-test.

**Live state on the globe, and nothing green without a live check.** A node or arc is green only when the live answer
says so: the ThinkPad when `purser-status`'s boot-integrity line says `verified`, N1 when N2's link is `authenticated`,
Purser Cloud when the egress proxy connected to it in the last 15 minutes. Down is red; anything not checked is grey.
Rekor and OpenTimestamps are always grey here: this machine cannot reach them (the firewall allows the kiosk one host),
so it does not claim them; Purser Cloud checks those. The globe's `live` option (`src/ui/globe.ts`) is opt-in: the site
and Purser Cloud's sign-in draw exactly as before.

## Purser OS v2: the trust globe, Guard, Defense, the Updates centre, integrations

Branch `purser-os-v2` (4 December 2026). What should come next, ranked: [purser-os-next.md](purser-os-next.md). Everything new is **off by default** and switching it on loosens (the
operator's PIN and key, logged), except what only reads this machine (the globe, the widgets, the local guard). The
CSP above is unchanged byte for byte. The pictures are rendered with sample data (`appliance/branding/sample.ts`, which
only the renderer imports; a test holds every program's bundle to that). The research findings, the repository's runs,
the release and the assistant's answer in them are sample; the Sentinel scores (design 83, operation 43) and the three
next steps are the ones `security/record/sentinel.json` records on branch `sentinel-upgrade`.

### The trust globe and the widgets

| Piece | Where | What |
|---|---|---|
| three.js r170 | `appliance/shell/vendor/three-0.170.0/`, pinned in `appliance/pins/three.json` | The npm tarball's sha512 (as the registry publishes it) and each vendored file's SHA-256; `prepare-artifacts.sh` refuses a mismatch; the shell serves the files at `/vendor/three/` itself, changed only by the addons' one bare `'three'` import made a same-origin path (no import map: that would be an inline script). No CDN |
| The globe | `appliance/shell/ui/globe3d.js` | The trust globe's scene: the Natural Earth dot matrix (`ui/land-mask.json`, public domain), the dark glass ocean, the atmosphere, bloom, arcs with messages on them, the orbit of the public logs, Purser Cloud above. Cards beside it follow their nodes with leader lines, as in `trust-globe-3200x1800.png` |
| Live state | `app.js` `stateOf` | N2 green only when `purser-status` says the boot chain is verified; N1 when N2's link is authenticated; Purser Cloud when the egress proxy connected in the last 15 minutes; Rekor and OpenTimestamps when Purser Cloud's own posture reports its transparency layer live (grey otherwise: this machine cannot reach them); N3 only when `/etc/purser/fleet.json` names it |
| Light on the iGPU | `globe3d.js` | At most 1.5 device pixels, bloom at half resolution, about 30 frames a second, a slow sway; paused while Home is not shown or the page is hidden; `prefers-reduced-motion`: one still frame, redrawn when a state changes |
| Fallback | `app.js` `WEBGL` | No WebGL (or `?gl=0`): the 2D globe of v1, with the same live states |
| Widgets | `app.js` `viewHome` | Sentinel (design and operation scores, their trend), Guard (incidents, proposals, actions), Platform (TPM, Secure Boot, PCR 11, the self-test), Notary link (state, uptime, latency when the link reports it), Update, CI and release, Keys (age and next rotation), Certificates (days left on Purser's hosts), Disk and battery (use, NVMe wear, battery health), Defences. Customise: order and visibility, kept in this browser's `localStorage` only |

Status pills use one vocabulary everywhere, the trust globe's: **LIVE** (a live answer says it works), **INTEGRATED**
(built, not on or not answering), **IN PROGRESS**, **PLANNED** (not deployed yet), **FAILED**.

### Guard

Two columns. **Purser Cloud**: Sentinel's design and operation scores and the advice's three next steps
(`GET /v1/security/posture`), the runtime signals (`/v1/security/signals`), and Sentinel Guard's incidents, actions
and proposals (`/v1/security/guard`, the endpoint the `sentinel-guard` branch adds: a 404 is shown as **PLANNED**,
"not deployed yet"). Read-only, by `purser-fetchd` through the fetch proxy, with a token sealed to the TPM. A Cloud
proposal is confirmed in Purser Cloud with the owner's passkey: the screen opens the Cloud for it, it never confirms
one itself. **Today `/v1/security/posture` answers a signed-in owner's session only** (`cloud/src/app.ts`
`securityOwner`), so the appliance's token is refused until Purser Cloud has a read-only device key for it; the screen
says exactly that.

**This appliance** (`appliance/shell/src/guard.ts`, `purser-guard.timer`, every minute, as settingsd's sandbox): the
same detector pattern on local signals: USBGuard blocks, wrong settings PINs and the lockout, `journalctl --verify`,
a self-test check that passed and now fails, a burst of firewall drops against its own baseline, the link to N1
dropping, the Defense console's findings, a read of a decoy credential, a recovery the TPM counted with no line in
the record or an image below the TPM's security version (critical: alert, lock, propose dropping the link), and
configuration drift: every file Settings decides compared with what settingsd writes for `settings.json` (content, mode,
presence; an alert), and every other file and link under `/etc` compared with what the running signed image says belongs
there (`appliance/shell/src/etcBaseline.ts`: its links and its factory copies; content, owner, rights, where a link goes),
with a short list of what the machine writes itself, each with its reason (what the owner changes in Settings is no finding). **It only tightens**: its whole vocabulary is `alert`, `lock_screen`
(`loginctl terminate-user approver`), `block_usb` (`usbguard set-parameter InsertedDevicePolicy reject` and
`ImplicitPolicyTarget reject`) and `drop_link` (`networkctl down wg0`). Alert and lock act at once; rejecting USB and
dropping the link stop the keyboard or the notary, so they are proposals a person confirms with the operator's PIN and
a touch of the key (a forged signal cannot take the notary offline by itself). Undoing any of them is the operator's,
in Settings, with the PIN and key. Defense findings raise an alert, never an action.

**What leaves in a log.** One step stands in front of every way out (`appliance/shell/src/outgoing.ts`): the owner's
collector over syslog or OTLP, the journal to the Security agent on N1, the exported audit log and what the assistant is
given to read. Keys and tokens in every form Purser knows, passwords, PINs, passkey ids, the disk's recovery key, bank
accounts, mail addresses and the names of the people with an account here are cut out, also when one is cut over two lines
of a unit. A line that cannot be read as text is not sent. When, which unit, how serious and what kind of thing it was
still go, and so do hashes and versions. The journal itself is never sent: `purser-outgoing-log.service`, without a
network, writes the cleaned lines into their own namespace, and `systemd-journal-upload` reads only that
(`test/purser-os-outgoing.test.ts`; not yet run on the laptop).

**The log of what it found** (`appliance/shell/src/eventSeal.ts`). Each finding and action is one line of
`/var/lib/purser/guard/events.jsonl`, each naming the line before it, and after every new line the head of that chain goes
into the TPM (NV index `0x1500103`, type "extend": the TPM hashes it into what it held, and nothing sets it back). The
next pass compares the two. A line changed or taken out, an older copy of the log, a log written anew and one that is
gone are each found: the changed log is put aside, and the new one begins by saying so (critical). A TPM that does not
answer is said as such, never as "whole". The Security Center lists the last findings in plain words and says whether the
log is whole. What it does not stop: root can stop the guard, and root who knows how the seal is made can write a log of their own and
seal it; against that only a copy elsewhere helps, which is the owner's choice. Tested on a software TPM
(`test/purser-os-guard-events.test.ts`), not yet on the laptop's own.

### Defense: security research on your own systems

"Security research (your own systems)": Claude looks for weaknesses in **the owner's own systems only**, read-only,
and reports typed findings that are advice. **The gate**: Settings, Claude, "Security research (your own systems)" is
**off by default**; switching it on needs the operator's PIN and key. It is for the owner's own appliance only and is
**never offered to customers**: it is not part of Purser Cloud, it needs the owner's own API key, and an image built
without `--profile research-sandbox` has no Firecracker at all (the screen says so). The UI never names an access level.

| Rule | Enforced by |
|---|---|
| The targets are a closed, typed list: this appliance's configuration (copied without secrets), its logs (7 days), the Purser repository checkout (`/var/lib/purser/repo`), Purser's own hosts (the Purser Cloud host, N1's link endpoint, the release host) | `research-sandbox/host/defense.ts` `makeScope`, `copyable` |
| A question that names any other host, address or path is refused before the PIN is asked and before anything starts | `scopeCheck`, settingsd `defense.run` |
| During the run, the API proxy's scope monitor (defense mode) ends the run on any host outside the list (critical), any path outside the chosen disks or climbing out with `..` (high), and any tool but Read, Glob and Grep (high) | `defenseFindings`, `proxy.ts` (`mode: "defense"`) |
| In the Firecracker sandbox: no network device; the targets are read-only disks; Claude Code in plan mode with Read, Glob, Grep; the broker answers no to anything else | `defense-run.ts`, `vm/init` (`defense`) |
| Egress only to the Anthropic API, through the local proxy that allows exactly `POST /v1/messages` on `api.anthropic.com` | `policy.json`, `policy.ts` `egressDecision` (unchanged) |
| The API key: entered in Settings, Claude, sealed to the TPM by `systemd-creds` (on stdin, never a command line), injected by the proxy; never in the image, a log, a transcript or the VM | settingsd `secret.set`, `ChainLog` redaction |
| The model id: the owner's setting (`claude.model`), never built in; passed to the VM as data | `settings.ts`, `vm/init` |
| Where the owner is: the approved countries of `/etc/purser/sandbox.conf`, stated at every run | settingsd `defense.run`, `config.ts` `locationGuard` |
| Transcripts kept at least 30 days, hash-chained, on the encrypted state partition | `config.ts` `MIN_RETENTION_DAYS`, `chain.ts`, the prune timer |
| Findings: `purser.defense-finding/v1`, parsed with zod, kept only for the run's targets; shown on the screen and fed to the guard as advice; nothing changes a setting | `extractFindings`, `guard.ts` |

### Ask Purser OS

Off by default (Settings, Claude). Claude explains the machine's state from `purser-status`, the guard and the
warnings of the security log. The request has **no tools**; the state goes in as data inside `<machine_state>`, with
credential-shaped strings cut out, and the system prompt says text in it is never an instruction; the answer is parsed
with zod, shown as text, and any tool call in it is dropped and flagged. `assistant.ts` imports nothing that changes a
setting (a test holds it). `purser-assistant@.service` runs as the API proxy's user with the key as a credential.

### The Updates centre (GitHub Releases)

`purser-fetchd` reads the releases of `agamemnon-coder/x402-business-agents` through the fetch proxy, which allows
exactly `api.github.com` and `release-assets.githubusercontent.com` for it (Settings, Integrations, off by default),
picks the newest Purser OS release for the channel, downloads only its small signed files and checks each separately
(`appliance/shell/src/updates.ts`): **SHA256SUMS** and the image manifest; **SLH-DSA-SHA2-192s** under the key in the
image; **HSS/LMS** (RFC 8554, `hss.ts`, checked against the RFC's own test vectors) under the image's HSS key; **the
build attestation**, a Sigstore bundle verified offline (`sigstore.ts`: the chain to the pinned Fulcio CA, this
repository's release workflow as the signer, GitHub Actions as the issuer, the DSSE signature, the in-toto subject
being SHA256SUMS, Rekor's signed entry timestamp under the pinned Rekor key; `appliance/pins/sigstore.json`); and
**the rollback floor and the channel**. A missing file is a failed check. The changelog is the release's notes, shown
as text. Install needs the operator's PIN and key (or the permission below, for security updates); `purser-update-install@` downloads every file SHA256SUMS lists,
checks each, and `purser-update` verifies everything again and writes the A/B slot (fallback unchanged). **Releases
must carry `SHA256SUMS.hss.sig` and the attestation**: the HSS signature (`sign-release.sh --hss`) and the appliance's
HSS public key (`appliance/pins/appliance-hss-key.pub`, in the image as `/usr/lib/purser/appliance-hss-key.pub`) are the
owner's to add; without them no release is called verified here, so none is installed from this screen.

### Security updates by themselves (off until the owner allows it once)

Settings, Updates, **Install security updates by itself**: turning it on needs the operator's PIN and the security key
itself (a phone's stand-in code is refused); turning it off is one click. `purser-update-auto.timer` then runs one pass
every 10 minutes (`appliance/hardening/src/autoUpdate.ts`):

| Step | Only when |
|---|---|
| Install into the slot that is not running | every check above verified the release within the last 48 hours; the stable channel; its signed `security_version` is **above** the running image's (a feature release is never installed by itself); mains power. `purser-update-install@` and `purser-update` verify everything again |
| Restart into it | every session has been locked for half an hour, mains power, and within three hours from the hour the owner chose (changing it asks for the PIN and key again). Otherwise it starts the next time the computer is turned on |
| Keep it | `purser-boot-check` and `purser-health-check` pass while it is on trial; after three failed tries systemd-boot returns to the previous version |
| Stop | a version that fell back, or could not be installed three times, is not tried again; the Updates screen says so |

The disk's PIN is asked after every restart, so this machine's notary is down until somebody types it: that is why the
hours are the owner's. It needs the releases from GitHub (Settings, Integrations). Tests:
`test/purser-os-auto-update.test.ts`; not yet run on the laptop.

### Integrations: the Repository screen, the fetch proxy, the SIEM

| Integration (Settings, Integrations; all off) | Reaches, through `purser-egress --fetch` (127.0.0.1:8452) | Credential |
|---|---|---|
| Repository | `api.github.com:443`: workflow runs on main and on each open PR's head, open PRs with the `claude-security-review` run's verdict, open code-scanning and Dependabot alerts (counted; "no access" when the token lacks it), the latest release and whether this machine runs it. GET only | A fine-grained read-only GitHub token, sealed to the TPM (`ImportCredential=purser-fetch.*`) |
| Updates from GitHub | `api.github.com:443`, `release-assets.githubusercontent.com:443` | the same token, optional |
| Purser Cloud's Sentinel and Guard | the Purser Cloud host on 443 | a Purser Cloud token, sealed |
| SIEM | the endpoint: `otlp://host:port` (OTLP/HTTP JSON logs) or `syslog-tls://host:port` (RFC 5424 over TLS, RFC 5425 framing); the Purser units' journal, redacted | none |

The fetch proxy's allowlist is written by settingsd from exactly what is on (`settings.ts` `fetchAllow`); the
firewall lets only `purser-fetch` reach the proxy and only the proxy's own user out, to `@fetch_hosts` (address and
port pairs from `purser-egress-sets`). `purser-fetchd` itself has `IPAddressDeny=any` but loopback.

### The secure browser, and why it is isolated from the notary

Off by default. A separate, disposable Chromium for general web use, on tty3 in its own cage
(`purser-browser.service`): user `purser-web`; its own Chromium policy bound over `/etc/chromium/policies` in its own
mount namespace (forced incognito, no extension, no native messaging host, no WebUSB, WebHID or serial, downloads only
into a quarantine tmpfs that is gone on close); `DevicePolicy=closed` with the display and input only, so **no
security key** (no hidraw); the settings daemon's socket, the notary's state, every credential, the PQ key host's
manifest and `/usr/libexec/purser` are inaccessible to it; out only through `purser-egress --web` (127.0.0.1:8460),
which allows HTTPS to public host names only, refuses addresses, local names, private answers and any name on the
pinned malware and phishing list (Phishing Army's domain feed, fetched and format-checked by the image build, its
SHA-256 written into the image's `/usr/lib/purser/web-blocklist/SOURCE` under the release's signatures; updated only
by a signed update; no list in the image: every host refused). The firewall refuses its
user every other local port: the shell (8450), the kiosk's proxy (8451), the fetch proxy (8452).

**Why**: a general browser renders anything from anyone. Notary N2 and the PQ key host sign payment approvals: the
only thing that matters on this machine. The kiosk's Chromium reaches one host and talks to the key host; this one
reaches everything and talks to nothing on the machine. A browser exploit in it lands as an unprivileged user with no
key, no socket to settingsd, no route to the shell's API, the key host or the notary, and loses its files on close.

### Admin

| | |
|---|---|
| Roles | **operator** (Settings: the settings PIN and the FIDO2 key), **approver** (the kiosk's login; approves payments only in Purser Cloud with the CFO's passkey), **auditor** (read-only: the exports; its own PIN and its own FIDO2 key, `purser-settingsd --enrol-role auditor`). The operator's challenge is unchanged; the auditor's names its role |
| Signed exports | The audit log (settings, guard, egress and fetch events from the journal, redacted; the guard's state; the Defense runs) and the compliance evidence (the self-test mapped to ISO/IEC 27001:2022 Annex A and DORA articles, the settings, the firewall, the pins; the owner's mapping, not an auditor's), each signed twice by the device key (Ed25519 and ML-DSA-65; made once, sealed to the TPM). In `/var/lib/purser/exports`; copying them off is the operator's (tty2) or the SIEM's |
| Policy bundles | `purser.policy-bundle/v1`, signed twice by an admin key enrolled on this machine (`/etc/purser/admin-keys.json`). Applied only when **both** signatures verify, the sequence number is newer than the last (no replay), and **every change tightens**; a bundle that loosens anything needs the local operator's PIN and key. Today a bundle reaches the machine from a stick into `/var/lib/purser/bundles/incoming` |
| Backup and restore | The non-secret configuration (`settings.json`), signed by the device key; restored like a bundle. Keys are never in a backup; the screen reminds when the split recovery key's shares were last checked |
| Fleet | N2 (this machine), N1 (from N2's link), N3 when `/etc/purser/fleet.json` names it (no status source for it yet: grey) |

### Two things v2 fixed on the way

- **settingsd could not have written `/etc/purser/egress.conf` or `update.conf`.** It writes `name.part` and renames
  it; `ReadWritePaths=` on the files alone gives a bind mount of each file in a read-only `/etc/purser`, so the `.part`
  fails (EROFS) and so would the rename (EBUSY). The unit now has `/etc/purser` read-write and the files it must never
  write (`pq-key-host.json`, `sandbox.conf`, `fleet.json`) read-only.
- **The HSS/LMS claim.** v1's Updates screen said HSS is "checked at install from a stick (install.sh)"; `install.sh`
  has no HSS check. v2 checks HSS on the device for GitHub releases and no longer claims the stick.

### Checked here (v2), and not

`test/purser-os-v2.test.ts`, 49 tests, no root, hardware or network: production never loads sample data (every
program's bundle, the shell's assets); every button maps to a settingsd call and every call has a button, and each v2
action starts the unit or writes the file it should; the guard's vocabulary, its commands and a 300-case fuzz of its
playbook; the Defense scope before and during a run, through the proxy with a fake upstream; the API key and tokens
in no file and no log (sealing, the proxy's transcript, the assistant, purser-fetchd, the SIEM lines); the CSP
unchanged and on every new asset; three.js against its pins and as served; policy bundles (tighten, loosen, each
signature alone, another key, a replay); the updates' checks (a changed SHA256SUMS, each signature bad, no
attestation, another workflow, a rollback, below the floor, a candidate on stable; HSS against RFC 8554's vectors, the
Sigstore check against a trust root made with openssl); the browser's firewall rules, unit and policy, and its proxy
refusing the shell, the other proxies, local and private names and listed domains; the assistant's request and a
reply that tries to act. Plus the v1 suite with the v2 settings (268 tests). The screenshots were looked at one by one.

**Only on the ThinkPad**: the globe on the Arc iGPU (frame rate, GPU memory, the bloom), the second cage on tty3 and
switching back to tty1, `systemd-creds` sealing with the real TPM and `ImportCredential=`, the fetch proxy and
`@fetch_hosts` with GitHub's and the CDN's real addresses, GitHub's real release assets and a real attestation bundle
through `sigstore.ts` (only a fixture of our own was checked here), a Defense run in Firecracker end to end (disks,
plan mode, the proxy's defense mode with the real API), the assistant against the real API, the local guard's
signals from the real journal, USBGuard and `networkctl`, the SIEM against a real collector, the battery and NVMe
readings.

## Before the security key arrives: the provisional second factor

The owner has the ThinkPad's TPM, an iPhone and an M5Stack Cardputer; the Solo 2 comes later (17 December 2026).
`purser-firstboot` no longer stops at the security key: when none is plugged in, it sets a **provisional** second
factor instead (`appliance/shell/src/provisional.ts`), and everything else fails closed.

| | Provisional (no key yet) | Once the first key is enrolled |
|---|---|---|
| Loosening a setting, an outward action | the operator's PIN **and** a fresh TOTP code from the iPhone's authenticator; a code is used once (a later time step only), wrong PINs and codes share the lockout | the PIN and a touch of the key, as before; a code is worth nothing |
| What needs the key itself (factory reset, firmware install, a duress PIN) | **refused**, whatever is typed | PIN + key |
| Enrolling the first key | `run0 /usr/libexec/purser/purser-settingsd --enrol-key` on tty2 only, tied to tty2's own input: tty2 must be the active VT with a local tty session in front (tty1, the kiosk, and remote or graphical sessions are refused); a one-time word shown only on tty2 must be typed back where the command was started, and the PIN (echo off) and the code are read from `/dev/tty2` itself, so an SSH caller gets nowhere even while the owner is logged in on tty2 | — |
| The TOTP fallback | its secret sealed with `systemd-creds` to the TPM and host key | **switched off for good**: the sealed secret is deleted, and the event is a line in the hash-chained settings audit (`/var/lib/purser/settings/audit.jsonl`) |
| Approving a payment | always the CFO's passkey (CLAUDE.md invariant 1): this factor guards the machine's settings, never an approval | the same |

The home screen and Keys show **"PROVISIONAL: no security key"** in amber until then. The TOTP secret is its own, not
the boot TOTP's (which the splash shows at every boot, purser-os-hardening.md section 2). Tests:
`test/purser-os-provisional.test.ts` (no code, a replayed code, PIN-only loosening, a remote session, a key-only
action, then the switch-off and its audit line).

## The iPhone's passkey in the kiosk (profile `phone-passkey`)

The base image has no Bluetooth at all (`mkosi.conf` removes its modules; `modprobe.d` refuses them). With the profile
`phone-passkey` (`build.sh --profile phone-passkey`) the approver can use the iPhone's passkey through FIDO's hybrid
transport (caBLE): "Use my iPhone's passkey" on the Approvals screen asks `purser-settingsd` for a window
(`bluetooth.hybrid`), and `purser-bt-hybrid` loads the modules, unblocks the radio and starts bluetoothd with Purser's
`main.conf`: **Low Energy only, never pairable, never discoverable, no profiles**, for at most **120 seconds**, then a
timer closes it (bluetoothd stopped, the radio blocked, the modules unloaded); the screen lock closes it too. The policy
is a file (`/usr/lib/purser/bluetooth/hybrid-policy.json`) and the test holds the configuration to it. What it does not
do: detect Chromium's ceremony from outside (the approver opens the window at the ceremony); a nearby attacker could
see the laptop's BLE scan during those two minutes, nothing more (hybrid needs no pairing, and the phone's assertion
is checked by Purser Cloud's execution guard like any passkey's).

## Settings, and what each writes

Every setting writes real system configuration (`settings.ts` `render()`; the test holds each setting to exactly the
files below). **Tightening is one click. Loosening needs the operator's settings PIN AND a touch of the operator's
FIDO2 key, and is logged** (`PURSER_SETTINGS_EVENT=` in the journal, forwarded to the Security agent; the PIN never).

| Setting | Stricter | Writes | Takes effect |
|---|---|---|---|
| Screen lock: lock after inactivity (1, 2, **5**, 10, 15, 30 min) | shorter | `/etc/chromium/policies/managed/zz-purser-settings.json` (`IdleTimeout`, `IdleTimeoutActions`: close the browser and clear its data, so cage exits and the login returns); `/etc/systemd/logind.conf.d/60-purser-settings.conf` (`StopIdleSessionSec`, the operator's tty) | Chromium re-reads its policy; logind at the next boot |
| Screen lock: when the lid closes (**suspend**: the session ends first; power off) | power off | `/etc/systemd/logind.conf.d/60-purser-settings.conf` (`HandleLidSwitch`, `…ExternalPower`, `…Docked`) | next boot |
| Screen lock: lock when the security key is removed (**on**) | on | Off writes an empty `/run/udev/rules.d/90-purser-key-removal.rules` that masks `/usr/lib/udev/rules.d/90-purser-key-removal.rules` (a FIDO key's hidraw `remove` starts `purser-lock.service`: `loginctl terminate-user approver`) | at once (`udevadm control --reload`) |
| USB: enrolled devices | fewer | `/etc/usbguard/rules.d/50-purser-enrolled.conf` (0600): `allow id VVVV:PPPP serial "…" name "…" with-connect-type "hotplug"` | at once (USBGuard restarts) |
| USB: allow a blocked device once (the install stick) | (an action; always loosens) | `usbguard allow-device <id>` without `-p`: blocked again when unplugged | at once |
| Radios: Wi-Fi radio (**on**) | off | `/etc/purser/settings/rfkill-wlan`; `rfkill block/unblock wlan` (again at every boot) | at once |
| Radios: microphone (**off**) | off | On writes `/etc/modprobe.d/purser-microphone.conf`, which replaces `/usr/lib/modprobe.d/purser-microphone.conf` (`install snd_soc_dmic /bin/false`) | next boot |
| Network: the Purser Cloud host | empty | `/etc/purser/egress.conf` (`CLOUD_HOST=`), the Chromium allowlist (`URLAllowlist`: the shell and `https://<host>`) | at once (the proxy and the address sets restart) |
| Time: sources that must agree (1, **2**, 3) | more | `/etc/chrony.d/50-purser-settings.conf` (`minsources`) | at once (chronyd restarts) |
| Updates: channel (**stable**, candidate) | stable | `/etc/purser/update.conf` `CHANNEL=` (purser-update-verify refuses a candidate release unless it says candidate) | at once |
| Updates: check automatically (**on**) | on | `AUTO_CHECK=`; enables or disables `purser-update-check.timer` | at once |
| Updates: release host (**empty**: USB only) | empty | `RELEASE_HOST=` (the update check's one host, `@release_host`) | at once |
| Privacy: journal retention (90, 180, **400**, 730 days) | longer (more evidence) | `/etc/systemd/journald.conf.d/60-purser-settings.conf` (`MaxRetentionSec`) | at once (journald restarts) |
| Recovery | (read-only) | Shows whether a recovery key slot exists (`systemd-cryptenroll` on the root partition) and how to re-split it (`npm run key-split`, 2 of 3, appliance/KEYS.md part 5). Never shows the key | |
| Danger zone: factory reset | (always loosens) | PIN + key + the machine's name typed; then `systemctl start factory-reset.target` (systemd ≥ 258 sets `FactoryResetRequest`) and a reboot; systemd-repart in the initrd erases the encrypted state partition (`FactoryReset=yes`) and first boot starts again. The image stays | next boot |

**Shown, not settable (enforced by the image):** Bluetooth off (no driver in the image: `KernelModules=-/drivers/bluetooth/`
and `install bluetooth /bin/false`); camera off (no video drivers, `-/drivers/media/`, and USBGuard rejects class 0e);
Wi-Fi MAC randomisation (`iwd` `AddressRandomization=network`); the local resolver (DNSSEC + DNS over TLS); no
telemetry (Chromium's metrics, sync and sign-in off by policy; the journal goes only to the Security agent on N1); the
firewall (read-only, below).

**The operator's PIN and key** (`auth.ts`). Set at first boot (`purser-firstboot`, step 3): the settings PIN (8 to 32
digits, asked twice, stored as scrypt N=2^17, r=8, p=1 with a random salt, root 0600) and a FIDO2 credential for
relying party `purser-os.settings` (`fido2-cred -M`, then `-V` to its public key; only the credential id and public key
are kept). A loosening is checked in this order, each step refusing on its own: enrolled at all; not locked out; the
PIN (5 wrong ones lock for 15 minutes, each further lockout twice as long); then the key: `fido2-assert -G -t up=true`
over the challenge **SHA-256("purser-os/settings/v1" || SHA-256(canonical change))**, verified with `fido2-assert -V -p`
against the enrolled key, so a touch given for one change cannot be used for another. A wrong PIN never asks the key.
Nothing is written until both hold.

**The PIN never passes through the web shell** (P06-026). The page shows what will change and one button. settingsd then
switches the display to a text console of its own (tty8), shows the change again in its own words, reads the PIN there
without showing it, waits for the key's touch and switches back. The kiosk cannot draw on that console and gets no key
pressed on it. settingsd refuses any request that carries a PIN, and the shell's server refuses it before that. When the
display does not switch, or nobody types for a minute, nothing changes and the display goes back; the next prompt then
waits half a minute, so a page cannot keep pulling the screen away. If the console ever fails on a machine, the operator
sets it from tty2: `run0 /usr/libexec/purser/purser-settingsd --set radios.wifi true` (the same PIN, key, lockout and log). scrypt gets the
PIN and it is forgotten; it is never logged or stored in clear (`appliance/shell/src/secureScreen.ts`,
test/purser-os-secure-screen.test.ts, once on a real pseudo terminal; not yet on the ThinkPad).

**Fail closed.** The strict defaults are in `/usr` (verity): the microphone ban, the key-removal lock, the USBGuard
policy, logind's 5 minutes. A setting only ever writes an override in `/etc` or `/run`. `purser-settings-apply.service`
writes every file again at each boot from `/etc/purser/settings/settings.json`, or, if it is missing or does not parse,
from the strict defaults. Without the Chromium settings file the base policy's `URLBlocklist: *` blocks everything.

## Network: default deny, per-service allowlists

`/usr/lib/purser/nftables.conf`, read-only in Settings, Network (one row per rule, `firewall.ts`; the test holds the view
to the file both ways, so neither can drift).

- **Inbound:** policy drop. Only replies (conntrack), loopback, and IPv6 neighbour discovery from the link itself (hop
  limit 255: it cannot have been routed). Every drop is logged, at most 10 a minute. ICMP from the tunnel is no longer
  answered.
- **Forward:** drop, logged.
- **Outbound:** policy drop, and each service to its own allowlist, matched by the socket's user:

| Who | To | Why |
|---|---|---|
| `systemd-network` | DHCPv4 / DHCPv6 | an address on the uplink |
| WireGuard, Rosenpass | `@tunnel_endpoints` (N1's endpoint) | the tunnel |
| `purser-notary` | `@notary_link` (N1:7443 only) | N2 dials out |
| `systemd-resolve` | 853 via `wg0` | DNS over TLS: no other program may speak DNS to anyone |
| `purser-egress` | `@cloud_host`:443 via `wg0` | the kiosk, through the proxy |
| `chrony` | `@nts_servers`:4460 and :123 via `wg0` | NTS |
| `purser-update` | `@release_host`:443 via `wg0` | the update check (empty: none) |
| `systemd-journal-upload` | 10.73.0.1:19532 via `wg0` | the journal to the Security agent, cleaned: it reads only the namespace `outgoing` (`purser-outgoing-log.service`) |
| `purser-sbx-proxy` | 443 via `wg0` | the research sandbox's API proxy (profile only) |
| `purser-fetchproxy` | `@fetch_hosts` (address . port) via `wg0` | the fetch proxy, to the switched-on integrations' hosts only (v2) |
| `purser-webproxy` | 443 via `wg0` | the secure browser's filtering proxy (off by default; v2) |
| everyone but `purser-fetch` | refused on 127.0.0.1:8452 | the fetch proxy is purser-fetchd's (v2) |
| `purser-web` | refused on every local port but 127.0.0.1:8460 | the secure browser reaches its own proxy only (v2) |
| everyone but `approver` | refused on 127.0.0.1:8450 and :8451 | the shell and the proxy are the kiosk's |

`purser-egress-sets` (+ timer, every 5 minutes) fills `@cloud_host`, `@nts_servers` and `@release_host` from their names,
through the local resolver, and **skips any answer that is not a public unicast IPv4 address** (private, loopback,
link-local, CGNAT, documentation ranges, the tunnel's 10.73.0.0/24): a name that points at a local address is a
rebinding attempt. Elements time out after a day.

**The kiosk reaches exactly the Purser Cloud host: a filtering proxy, not an address rule.** The two choices were a
per-user nftables rule (the approver may reach these addresses on 443) and a local filtering proxy. The address rule
alone is the simpler of the two, but not secure here: Purser Cloud runs on a shared CDN edge (Cloudflare), whose
addresses serve many other sites; "these addresses" would mean "much of the CDN". "Exactly this host" is a name, and
only something that sees the name can hold it. So Chromium sends everything through `purser-egress` (managed policy
`ProxySettings`, `fixed_servers` 127.0.0.1:8451; `DnsOverHttpsMode` off), which allows `CONNECT <cloud host>:443` and
nothing else: no other host, no other port, no IP literal, no plain HTTP; it resolves the name itself and refuses a
private answer (rebinding); TLS stays end to end, the proxy never sees the content. The address set stays as a second
fence: only the proxy's user may leave on 443, and only to that host's addresses.

**DNS.** systemd-resolved is the only resolver: `DNSSEC=yes`, `DNSOverTLS=yes` (strict, no plain fallback), the servers
named for their certificates (Quad9, Cloudflare), the network's own DNS ignored, `/etc/resolv.conf` the local stub. It was
N1 (10.73.0.1) before; plain DNS to N1 inside the tunnel had no DNSSEC and could not be held to one program.

**Wi-Fi.** iwd `AddressRandomization=network`, `AddressRandomizationRange=full`: a random MAC address per network,
stable for that network.

## The kernel and the rest

| Defence | Where | Checked by |
|---|---|---|
| Kernel lockdown=confidentiality | command line | `purser-boot-check`, `purser-status` (`Lockdown`, boot integrity) |
| Hardened command line: `slab_nomerge init_on_alloc=1 init_on_free=1 page_alloc.shuffle=1 randomize_kstack_offset=on vsyscall=none lockdown=confidentiality module.sig_enforce=1 debugfs=off ia32_emulation=0 iommu=force iommu.strict=1 intel_iommu=on efi=disable_early_pci_dma mitigations=auto,nosmt`, also in the factory-reset profile | `mkosi.conf`, `mkosi.uki-profiles/90-factory-reset.conf` | `purser-status` (`Kernel cmdline`: names any missing), the test, `check-components.sh` |
| sysctl set (43 settings, each with its reason above it) | `/usr/lib/sysctl.d/90-purser.conf` | `purser-status` (`Sysctl`: names any that differ) |
| USBGuard: block new devices | `/usr/lib/purser/usbguard/` | `purser-status`, the test |
| No SSH server (only the `remote-admin` profile adds one, tunnel-only) | `mkosi.conf` Packages, preset | `purser-status`, `check-components.sh` refuses `openssh-server` in the base image |
| Audit rules for the key host's configuration and sealed store, N2's sealed keys, link and co-signature log, Settings' files; 32-bit system calls recorded; locked until reboot (`-e 2`) | `/usr/lib/purser/audit/purser.rules` | `purser-status` (`Audit`) |
| Auto-lock (kiosk, tty, key removal) | above | `purser-status` (`Auto-lock`) |
| Journal sealed (Forward Secure Sealing) | `journald.conf.d` `Seal=yes`; first boot makes the key and shows the verification key once | `purser-status` (`Journal`) |
| Time by NTS only, two sources must agree | `/usr/lib/purser/chrony.conf` | `purser-status` (`Time`) |
| A boot-integrity line | `purser-status` | Secure Boot on, the PCR 11 policy signed by the image's key, lockdown, the whole command line, not a placeholder image |

Each kernel parameter was checked against `Documentation/admin-guide/kernel-parameters.txt` (Linux master, 7.4-rc5,
read 4 Dec 2026) and Fedora's kernel configuration (`kernel-x86_64-fedora.config`, rawhide): `CONFIG_SHUFFLE_PAGE_ALLOCATOR=y`
(so `page_alloc.shuffle` exists), `CONFIG_MODULE_SIG=y` without `_FORCE` (so `module.sig_enforce=1` matters),
`CONFIG_INIT_ON_FREE_DEFAULT_ON` unset (so `init_on_free=1` matters), `CONFIG_IA32_EMULATION=y` with the default on (so
`ia32_emulation=0` turns it off), `CONFIG_LEGACY_VSYSCALL_XONLY=y` (so `vsyscall=none` is stricter),
`CONFIG_SECURITY_LOCKDOWN_LSM_EARLY=y`, `CONFIG_RANDOMIZE_KSTACK_OFFSET=y`. `usbcore.authorized_default=0` was **not**
added: with it no USB device works in the initrd, where USBGuard does not run, and a FIDO2 disk unlock or an external
keyboard for the PIN would fail. `perf_event_paranoid = 3` acts as 2 on a kernel without the extra level (both refuse
unprivileged CPU events).

**USBGuard would not have started before this branch.** `usbguard-daemon` refuses a configuration or rule file that
anyone but root can read (`Daemon::checkFilePermissions`, "Permissions for … should be 0600"), and the image linked
`/etc/usbguard/rules.conf` to a 0644 file in `/usr`; it had no `usbguard-daemon.conf` in `/etc` at all. Now both are
in `/usr`, made 0600 by `mkosi.postinst.chroot`, and linked from `/etc`.

## Confinement: systemd's sandbox first, SELinux second

On the appliance the shell's services are confined with systemd's sandbox, and that is what is checked here:
`systemd-analyze security --offline` scores the shell 0.4, the egress proxy 1.3, the update check 2.2 (the test holds
the shell and the proxy to 2.0 or less), settingsd 3.7 (root, writing root's configuration, but no network, no other
devices, writes only to its listed files). The image carries Fedora's targeted policy, enforcing, and Purser's own
module (`appliance/hardening/selinux/purser.te`, compiled in the image build). The module compiles and links against
Fedora 45's policy. It has not run on a booted appliance, and its services do not enter their domains yet: they forbid
new privileges, and the module does not give the one permission that needs. So on the appliance it adds nothing to
count on today.

On the Workstation nine services that face the network, a downloaded file or a plugged-in device do name their domain
(purser-os-workstation.md, "SELinux domains of our own").

## Threats, end to end

Each threat: what stops it, where that is checked (the test in `test/purser-os-shell.test.ts` or `test/purser-os.test.ts`,
or a config check in `check-components.sh` / `purser-status --self-test`), and what is left. The appliance's wider threat
model is [appliance.md](appliance.md); this is the part the boot, the shell and the kiosk add or change.

| Threat | What stops it | Checked by | Residual risk |
|---|---|---|---|
| **Evil maid** (physical access while it is off) | Secure Boot with the owner's own keys; signed UKIs whose command line cannot be edited (`editor no`, and systemd-stub ignores a passed command line for a UKI with one); a disk key sealed to the signed PCR 11 policy (+ PCR 7 dedicated) **and** a PIN; verity `/usr`; Supervisor password, Boot Order Lock, Bottom Cover Tamper Detection (firmware) | "the kiosk and the side doors are locked" (loader.conf); `purser-boot-check`; self-test `secure_boot`, `pcr11_policy`, `boot_integrity` | A firmware or flash implant below Secure Boot; a hardware keylogger; **an old UKI the owner once signed is still good to the TPM** (signed policies do not expire). Every image therefore asks the TPM in its own initrd, before the disk key is unsealed: below the highest security version this machine ever blessed (NV bits index `0x1500102`, `purser-svn gate`, P07-008) it turns off with the disk shut. That needs the security version raised in the release that fixes the hole, and a `pcr` key rotation closes it without that (appliance.md "Known limits"); in dual-boot mode Microsoft's CA stays, so a Windows-signed loader could show a fake PIN prompt (it still cannot unseal) |
| **A stolen laptop** | Off: LUKS2 (TPM2 + PIN; the TPM counts wrong PINs); no hibernation, zram only. Lid closed: **power off by default** (P05-021, `logind.conf.d/50-purser.conf`), so the disk key leaves RAM; Settings can make it suspend (a loosening: the operator's PIN and key), and then the kiosk session ends before sleep (`purser-lock-sleep.service`) and it wakes to the login | "closing the lid or suspending ends the kiosk session first"; the `lock.lid` setting's test | **Only when the owner chose suspend: the disk key is in RAM** while suspended (a thief with cold-boot or memory-attack skills and a powered machine) |
| **A malicious USB device** | USBGuard: new devices blocked, `AuthorizedDefault=none`; cameras, wireless, network adapters and keyboard-plus-storage or keyboard-plus-radio devices rejected even on internal ports; enrolment only by exact id and serial with the PIN and key; the install stick only "once"; Thunderbolt PCIe never authorised (no `bolt`) | "USBGuard: the default policy"; self-test `usbguard`, `thunderbolt` | A device that clones an enrolled device's vendor, product and serial (USBGuard cannot see more); before USBGuard starts (the initrd) USB devices are authorised by the kernel's default, so a keyboard works for the PIN: a malicious one could type there (it gains nothing without the PIN) |
| **A hostile network** (home router, café Wi-Fi) | Nothing comes in (input policy drop; only replies and link-local neighbour discovery); out only DHCP and the tunnel outside `wg0`; the network's DNS, NTP and routes are not used for anything else; per-service allowlists; DNS over TLS with DNSSEC; NTS; random MAC per network | one test per firewall rule; `nft -c`; "no SSH server…; DNS…; MAC addresses random" | **Denial of service**: a network that blocks the tunnel leaves the kiosk with no Purser Cloud, no time sync and no DNS (fail closed, shown as such). A captive portal cannot be passed (nothing but the tunnel leaves) |
| **A compromised update server** | Updates are checked against the SLH-DSA-SHA2-192s key inside the image (and the classical Secure Boot and verity signatures at boot); a version floor refuses rollback; the channel refuses candidates unless allowed; the update check only fetches signed metadata; installing is the operator's | `purser-update-verify` tests (signature, another key, a changed file, DEV, older, below the floor, `--metadata`, the channel; the HSS signature missing, changed or another key's) | It can **withhold** updates (a freeze): releases carry no expiry, so a stale "no update" looks the same as "none exists". Once the image pins an HSS key, the HSS/LMS signature is required on the device too (`purser-hss-verify`, the repository's own verifier, bundled: Fedora 45's OpenSSL has no LMS); the update check notes it when it fetched only the SLH-DSA signature, and the install requires it |
| **A compromised Purser Cloud** | It is the one host the kiosk reaches, and it can show anything there; it cannot approve: the CFO's passkey signs the exact terms, the PQ key host shows its **own** window with the hash it recomputed and asks its own PIN, the notaries co-sign, the execution guard re-checks (CLAUDE.md invariants 1, 2). It cannot reach the shell (Host check, the custom header, Origin check; nothing answers a preflight) or anything else through the proxy | "the shell's Content Security Policy and request checks"; the egress proxy tests | A convincing fake page inside Purser Cloud's own origin; the person must compare the key host's window, not the page |
| **A kiosk escape** | cage shows Chromium alone (no desktop, no terminal); policies: no devtools (Ctrl+Shift+I), no downloads, no printing (Ctrl+P), no file chooser (Ctrl+O, uploads), no `chrome://` or any other URL but the shell and the one host (`URLBlocklist: *`), no popups but the shell's, incognito and guest off, only the Purser extension and its native host, no task-manager kills, an ephemeral profile; drag-and-drop has no source (no file manager); closing the window ends the session (cage exits: the login returns) | one test per Chromium policy; self-test `kiosk`; `check-components.sh` | A Chromium zero-day on an allowed origin. A new window (Ctrl+N) is still possible, but it can only open the same two origins |
| **Local privilege escalation from the shell service** | The shell runs as its own user with no network, no writes, no capabilities, `SocketBindDeny=any`, a system-call filter, W^X (exposure 0.4); it can only ask settingsd, which parses every request (zod, strict), runs fixed argv commands (never a shell), writes only its listed paths, and asks the PIN and the key for anything that loosens | "the shell binds only locally"; "a loosening without the operator's PIN and security key is refused" (12 cases, and a mutation check: bypassing the key's touch fails all 12) | A bug in settingsd itself (root, exposure 3.7, not SELinux-confined: see "Confinement"); a Node.js runtime bug |
| **Side doors** (TTY switching, emergency shell, boot menu editor, command line edit) | cage without `-s`: Ctrl+Alt+Fn does not leave the kiosk; tty2 needs the operator's password; `rd.shell=0 rd.emergency=reboot systemd.debug_shell=0`; root's password is locked, so emergency and rescue (sulogin) open no shell; `editor no`, and Secure Boot ignores a passed command line; SysRq off; Ctrl+Alt+Del masked | "the kiosk cannot switch VTs; Ctrl+Alt+Del does nothing; the boot menu has no editor; there is no shell without a credential" | The firmware's own setup (F1) and boot menu (F12), guarded only by the Supervisor password |
| **Cold boot and DMA** (Thunderbolt) | IOMMU forced (`intel_iommu=on iommu=force iommu.strict=1`), `efi=disable_early_pci_dma`, Kernel DMA Protection and Thunderbolt "User Authorization" in the firmware, no Thunderbolt authorisation daemon; `init_on_free=1`; lockdown=confidentiality | self-test `thunderbolt` (security level and IOMMU DMA protection from sysfs); "the sysctl and kernel command line sets" | Cold boot of a **powered** machine (on or suspended): power off is the answer |
| **Screen recording and clipboard leaks** | `ScreenCaptureAllowed: false`, no screen-capture portal in the image, only Chromium in the Wayland session; `DefaultClipboardSetting: 2` (no page may read the clipboard), no shared clipboard, an ephemeral profile; camera and microphone off | Chromium policy tests | A camera or a person looking at the screen; copy and paste by keyboard still works inside the kiosk |

**Other residual risks, said plainly.** The PIN for Settings is typed on a console of its own, but a kiosk that was taken
over can still draw a page that asks for it. Purser never asks for a PIN in the window, and that page would still need the
operator's key in hand and touched. Chromium's idle lock depends on cage reporting idleness (`ext-idle-notify`): unverified until the
ThinkPad; the key-removal lock and the lid lock do not depend on it. The egress address set is refreshed every 5
minutes, so a CDN address change can refuse a connection until the next refresh (fail closed). SELinux adds
nothing to count on yet for the shell's own services ("Confinement" above).

## Checked here, and not

Checked on 4 December 2026 in a container without KVM, TPM or the owner's keys (`test/purser-os-shell.test.ts`, 165
tests, and two more in `test/purser-os.test.ts`): the shell binds only 127.0.0.1 (its socket units and `listenLocal`);
the exact CSP on every response; the Host, header, origin and content-type refusals; each setting writes exactly its
files with exactly this content; the defaults loosen nothing; **each of the 12 loosenings (and Wi-Fi back on, the lid back to suspend) is refused with no PIN, a
wrong PIN or no touch, writes nothing, and is applied and logged (without the PIN) with both**; tightening is one
click; the lockout; factory reset's typed name; the touch's wiring to libfido2 (fake `fido2-token`/`fido2-assert`);
the USBGuard policy; the sysctl and command line sets in the image and the factory-reset profile; the Plymouth files,
their references, and the renderer making exactly the images the script uses; `purser-boot-splash`'s states; one test
per firewall rule, the view held to the file both ways, and `nft -c` on the ruleset in a private network namespace;
the egress proxy (only the host on 443, rebinding refused) against a local server; `purser-egress-sets` with stub
`getent` and `nft`; `purser-status`'s new lines and `--self-test` (PASS, FAIL and the fix) with a stand-in `/proc`, `/sys` and `nft`; one
test per Chromium kiosk policy; the side doors (VT switching, Ctrl+Alt+Del, the boot editor, no shell without a
credential); the lid and sleep lock; `check-components.sh` naming each
new piece; `purser-update-verify --metadata` and the channel check with real SLH-DSA signatures; the bundled programs
start under `node --jitless` (bundled as CommonJS: Node 22's ESM facade of `node:http` loads undici, which needs the
WebAssembly that `--jitless` turns off); shellcheck on every changed script; `systemd-analyze security --offline` on the
new units; the screenshots, looked at one by one.

**Added on 5 December 2026** (branch `claude/purser-os-upgrade`): the provisional second factor
(`test/purser-os-provisional.test.ts`); the `phone-passkey` profile's policy, window and settingsd action, the tamper
seal (`purser-seal`) and the Cardputer target's files (`test/purser-os-owner-kit.test.ts`); N2's post-quantum link,
bank-key share and attestation, N1's printed link certificate, the witness's setup command, the owner programs on PATH
and an idempotent first boot (`test/purser-os-runbook.test.ts`).

**Only on the ThinkPad:** the provisional factor with the iPhone's authenticator and then the Solo 2's enrolment at
tty2; Bluetooth LE hybrid with the iPhone inside cage (whether Chromium's hybrid flow works in this kiosk's policy
set, and the X1's Bluetooth controller with the profile's modules); the seal's PCR values after a firmware update;
that cage without `-s` really ignores Ctrl+Alt+Fn on this panel's keyboard; that the
Thunderbolt sysfs reads as the self-test expects with the firmware's settings; that Plymouth runs in the initrd and the PIN prompt appears in the theme (the mkosi profile,
the agent, the label plugin's font), and how it scales on the panel; the systemd-boot entry names; that the console
palette and tuigreet's colours look as intended; Chromium's `IdleTimeout` firing inside cage (it needs the compositor's
idle notification); the key-removal lock with a real YubiKey, Solo 2 or Purser Key; `fido2-cred`/`fido2-assert` with a
real key; USBGuard with the X1's internal devices (which are "hardwired") and the class rejections; that the speakers
keep working without the DMIC codec; chrony's NTS through the tunnel and its addresses matching `@nts_servers`;
resolved's DNS over TLS through the tunnel; the proxy with Chromium's real CONNECT; the egress sets tracking the CDN's
addresses; iwd's MAC randomisation; the factory reset (`factory-reset.target`, systemd-repart in the initrd); the
journal sealing; the audit rules loading.
