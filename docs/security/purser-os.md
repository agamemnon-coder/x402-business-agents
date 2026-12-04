# Purser OS: the boot, the shell, Settings and the defences

Purser OS is the image under [appliance/](../../appliance/README.md) for the owner's ThinkPad X1 Carbon Gen 12. This page
says what the boot, the home screen and Settings do, what each setting writes, what the image enforces whatever anyone
clicks, and what can only be seen on the ThinkPad. The threat model is [appliance.md](appliance.md). Test money only.

**Written down and tested here, not yet booted.** As of 4 December 2026 (branch `purser-os-ui`) no image has been built
or booted with these pieces: the build needs the owner's keys. What was checked, and how, is in "Checked here, and not"
at the end. The pictures below are rendered by `appliance/branding/render.ts`; the shell's are made with
**sample data** (`appliance/branding/sample.ts`, labelled "Sample data" in the top bar), not from the ThinkPad.

| | |
|---|---|
| ![The boot splash](../../appliance/branding/screens/boot-splash.png) | ![The disk PIN prompt](../../appliance/branding/screens/pin-prompt.png) |
| ![Home](../../appliance/branding/screens/home.png) | ![Settings](../../appliance/branding/screens/settings.png) |

## The boot

One picture from power-on to the home screen: the Lenovo logo (firmware), systemd-boot with no menu (`timeout 0`), the
Purser splash in the initrd, the disk PIN, the splash again while the system starts, the login on tty1 in the same
navy, then the kiosk with the shell.

| Piece | Where | What |
|---|---|---|
| Plymouth theme `purser` (the default) | `mkosi.extra/usr/share/plymouth/themes/purser/`, `plymouthd.defaults` | Script plugin: the Purser Security mark on deep navy, a glow that breathes (6 s) and one light round a ring (2.4 s a lap). Light by design: the images are drawn once (`render.ts --assets`, at twice 1920 × 1200) and scaled to the screen at start; per frame only a 32 px sprite moves and, every third frame, one opacity changes |
| The disk PIN prompt | the theme's `SetDisplayPasswordFunction` | A glass panel, Dutch above, English below. The panel is chosen from systemd-cryptsetup's own words (`src/cryptsetup/cryptsetup.c`): "Please enter TPM2 PIN:" → **Enter the disk PIN**; "TPM2 or security token PIN" → the FIDO2 variant; a second PIN prompt in one boot → **Wrong PIN: try again** (each try counts in the TPM's lockout); "recovery key" → **The TPM did not open the disk: recovery key needed** (the boot chain changed). Anything else is shown as plain text, cut to 96 characters: prompts and messages are data |
| The TPM states | the theme | After an answer: **The TPM is checking the PIN**; when the root file system is mounted: **Disk unlocked by the TPM** |
| Integrity and update states | `purser-boot-splash` (+ `.service`, after `purser-boot-check`, before the login) | Reads, never decides: **Boot chain verified** or **Platform check failed: not blessed** (from `purser-boot-check`), **New version on trial** (systemd-boot's `LoaderBootCountPath`), **Fell back to the previous version** (a newer UKI on the ESP with no tries left). It only sends `plymouth display-message --text=purser:<state>` |
| Plymouth in the initrd | `mkosi.conf` `InitrdProfiles=plymouth`; `mkosi.initrd.conf/` | mkosi's own `plymouth` initrd profile (mkosi v27.1) puts plymouth in the default initrd; `mkosi.initrd.conf/` (the documented "extra configuration for the default initrd") adds the script and label plugins, Inter, and the theme from the image's own tree (`ExtraTrees=`), so there is one copy |
| Quiet, clean output | `KernelCommandLine=` | `quiet splash loglevel=3 rd.udev.log_level=3 udev.log_level=3 rd.systemd.show_status=auto systemd.show_status=auto plymouth.ignore-serial-consoles vt.global_cursor_default=0`. Errors still reach the console (log level 3 and worse), failed units are still shown, `rd.shell=0 rd.emergency=reboot systemd.debug_shell=0` are unchanged: nothing is weakened for looks |
| The console's colours | `vt.default_red/grn/blu=` | The 16 VT colours in the Purser palette (black is the splash's navy, blue `#6ea8ff`, green `#34d399`), so tty1's login continues the splash |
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
| **Home** | The trust globe (`src/ui/globe.ts` `globeScript`, 2D canvas, no WebGL; still under `prefers-reduced-motion`): this ThinkPad (Purser OS and N2, the Netherlands) and N1 (France) on the sphere, the arc between them; Purser Cloud, Sigstore Rekor and OpenTimestamps beside it with curves from this machine. Eight status tiles: Secure Boot, the PCR 11 policy, the TPM, N2's sealed key, the link to N1, the update (version, blessed or on trial), the Sentinel score, the kernel's lockdown. The defences in a row. The boot-integrity line in the top bar | `purser-status --json` through settingsd; the Sentinel score from `/var/lib/purser/sentinel/score.json` if the Security agent wrote one ("not reachable" otherwise); Purser Cloud from the egress proxy's last connection |
| **Approvals** | The configured Purser Cloud host and a button that opens it (a new window; Ctrl+W returns) | Settings, Network |
| **Notary N2** | The service's state, the link (state, hub, hub key, answers), N2's public key id and seal binding, the last 8 co-signatures (time, company, request id, terms hash prefix) | `systemctl show`, `/run/purser-notary/link.json`, the seal record, `/var/lib/purser/notary/notarized.jsonl` (read-only; each line parsed with zod) |
| **Updates** | Current and previous slot (from the UKIs on the ESP), the version floor, the channel, the last check and its verification, **Check now** | `/efi/EFI/Linux`, the floor, `purser-update-check`'s result |
| **Keys** | The PQ key host (runs, configured, relying party, second factor), whether the operator's Settings key is enrolled, the enrolled USB devices, and Purser Key / Solo 2 / YubiKey as present or not | the key host, the settings, `/sys/bus/usb/devices` (vendor 303a, 1209:beee, 1050) |
| **Activity** | The security log: the Purser units, USBGuard, the firewall, chrony; whether the journal is sealed | `journalctl -o json` (read-only), the FSS key's presence |

**Live state on the globe, and nothing green without a live check.** A node or arc is green only when the live answer
says so: the ThinkPad when `purser-status`'s boot-integrity line says `verified`, N1 when N2's link is `authenticated`,
Purser Cloud when the egress proxy connected to it in the last 15 minutes. Down is red; anything not checked is grey.
Rekor and OpenTimestamps are always grey here: this machine cannot reach them (the firewall allows the kiosk one host),
so it does not claim them; Purser Cloud checks those. The globe's `live` option (`src/ui/globe.ts`) is opt-in: the site
and Purser Cloud's sign-in draw exactly as before.

## Settings, and what each writes

Every setting writes real system configuration (`settings.ts` `render()`; the test holds each setting to exactly the
files below). **Tightening is one click. Loosening needs the operator's settings PIN AND a touch of the operator's
FIDO2 key, and is logged** (`PURSER_SETTINGS_EVENT=` in the journal, forwarded to the Security agent; the PIN never).

| Setting | Stricter | Writes | Takes effect |
|---|---|---|---|
| Screen lock: lock after inactivity (1, 2, **5**, 10, 15, 30 min) | shorter | `/etc/chromium/policies/managed/zz-purser-settings.json` (`IdleTimeout`, `IdleTimeoutActions`: close the browser and clear its data, so cage exits and the login returns); `/etc/systemd/logind.conf.d/60-purser-settings.conf` (`StopIdleSessionSec`, the operator's tty) | Chromium re-reads its policy; logind at the next boot |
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
Nothing is written until both hold. The PIN is typed into the shell's dialog and travels on loopback to settingsd,
which hands it to scrypt and forgets it; it is never logged or stored in clear.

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
| `systemd-journal-upload` | 10.73.0.1:19532 via `wg0` | the journal to the Security agent |
| `purser-sbx-proxy` | 443 via `wg0` | the research sandbox's API proxy (profile only) |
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

## Confinement: systemd's sandbox, not SELinux

The shell's services are confined with systemd's sandbox, not with an SELinux or AppArmor policy. Fedora's kernel has
SELinux, but this image carries no SELinux policy (`selinux-policy-targeted` is not in its packages), so SELinux is not
active on it. Making it enforcing means labelling the erofs `/usr` at build time (mkosi `SELinuxRelabel=`), the policy
package in the image, and a policy module for the shell compiled with `checkmodule`/`semodule_package`, none of which
can be built or tested here; a policy that has never run would be a claim, not a control. The sandbox is checked here:
`systemd-analyze security --offline` scores the shell 0.4, the egress proxy 1.3, the update check 2.2 (the test holds
the shell and the proxy to 2.0 or less), settingsd 3.7 (root, writing root's configuration, but no network, no other
devices, writes only to its listed files). SELinux enforcing for the whole image is a separate piece of work.

## Checked here, and not

Checked on 4 December 2026 in a container without KVM, TPM or the owner's keys (`test/purser-os-shell.test.ts`, 122
tests, and two more in `test/purser-os.test.ts`): the shell binds only 127.0.0.1 (its socket units and `listenLocal`);
the exact CSP on every response; the Host, header, origin and content-type refusals; each setting writes exactly its
files with exactly this content; the defaults loosen nothing; **each of the 12 loosenings is refused with no PIN, a
wrong PIN or no touch, writes nothing, and is applied and logged (without the PIN) with both**; tightening is one
click; the lockout; factory reset's typed name; the touch's wiring to libfido2 (fake `fido2-token`/`fido2-assert`);
the USBGuard policy; the sysctl and command line sets in the image and the factory-reset profile; the Plymouth files,
their references, and the renderer making exactly the images the script uses; `purser-boot-splash`'s states; one test
per firewall rule, the view held to the file both ways, and `nft -c` on the ruleset in a private network namespace;
the egress proxy (only the host on 443, rebinding refused) against a local server; `purser-egress-sets` with stub
`getent` and `nft`; `purser-status`'s new lines with a stand-in `/proc` and `/sys`; `check-components.sh` naming each
new piece; `purser-update-verify --metadata` and the channel check with real SLH-DSA signatures; the bundled programs
start under `node --jitless` (bundled as CommonJS: Node 22's ESM facade of `node:http` loads undici, which needs the
WebAssembly that `--jitless` turns off); shellcheck on every changed script; `systemd-analyze security --offline` on the
new units; the screenshots, looked at one by one.

**Only on the ThinkPad:** that Plymouth runs in the initrd and the PIN prompt appears in the theme (the mkosi profile,
the agent, the label plugin's font), and how it scales on the panel; the systemd-boot entry names; that the console
palette and tuigreet's colours look as intended; Chromium's `IdleTimeout` firing inside cage (it needs the compositor's
idle notification); the key-removal lock with a real YubiKey, Solo 2 or Purser Key; `fido2-cred`/`fido2-assert` with a
real key; USBGuard with the X1's internal devices (which are "hardwired") and the class rejections; that the speakers
keep working without the DMIC codec; chrony's NTS through the tunnel and its addresses matching `@nts_servers`;
resolved's DNS over TLS through the tunnel; the proxy with Chromium's real CONNECT; the egress sets tracking the CDN's
addresses; iwd's MAC randomisation; the factory reset (`factory-reset.target`, systemd-repart in the initrd); the
journal sealing; the audit rules loading.
