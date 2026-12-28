# Purser OS Workstation

The owner's ThinkPad as a daily desktop, with the Purser Vault beside it. The design, the threat model and the limits:
[docs/security/purser-os-workstation.md](../../docs/security/purser-os-workstation.md). Test money only. Written,
tested and built here; not booted on the ThinkPad yet.

## Get Purser OS

1. **See it first, offline.** From a clone: `npm ci`, then `npm run os:preview`. The apps open at
   `http://127.0.0.1:8470/` on a sample machine (made-up data, every page says so); nothing is sent, no key is read.
   What else works with no network: [OFFLINE.md](OFFLINE.md).
2. **The base and the signing key (W1a, W1).** Make our own copy of the Fedora base with the `Purser OS base copy`
   workflow and merge its re-pin (once at first, and again for each newer base: [INSTALL.md](../INSTALL.md), W1a). Make the image's sigstore key pair on the build machine, keep the private half offline,
   commit the public half as `keys/image-signing.pub` (through a pull request), and set the secrets
   `WORKSTATION_SIGNING_KEY` and `WORKSTATION_SIGNING_PASSPHRASE` in the GitHub environment `workstation-signing`, `main` only.
3. **Publish.** Run the `workstation-image` workflow by hand with `publish: true` on `main`. It builds, runs
   `bootc container lint`, signs and pushes `ghcr.io/agamemnon-coder/purser-os-workstation`. Without the key it
   publishes nothing.
4. **Dual-boot (W2 to W7).** Shrink Windows (BitLocker stays on), install Fedora Silverblue 45 into the free space,
   then `bootc switch --enforce-container-sigpolicy` to the signed image.
5. **The preview, until the security key arrives (W3a).** The password logs in until a key is enrolled with
   Settings, *Your key* ([YOUR-KEY.md](YOUR-KEY.md)). Everything that needs the PIN and the key stays refused; nothing is loosened.

The owner's full steps, each with its check: [INSTALL.md, part W](../INSTALL.md#part-w-purser-os-workstation). The
image the workflow publishes has no vault: the vault's own image comes from `vault/build-vault.sh` on a machine with
KVM ([vault/out/PLACEHOLDER](vault/out/PLACEHOLDER)).

## The apps

Each app is a window of purser-desk's page (`purser-app <app>`); in the preview, a page of the same desk.

- **Security:** Security Center, Status, Scan (a security scan, scored and signed with ML-DSA-65), Net (the
  connections map, listening ports, the Wi-Fi radar, the firewall's refusals), Devices (USBGuard's verdicts), Journal,
  Audit log.
- **Work:** Approvals, Purser Cloud, Ask Purser, Agents hub, Brain, Knowledge, Office (Docs, Sheets, Slides), Files,
  Passwords, Print, Pilot (acceptance A1 to A7, onboarding, rollback).
- **The machine:** Task Manager, VPN (with a kill switch), Meet (camera and microphone off until a meeting starts),
  Pulse, Forge, Local AI (Qwen3 on this machine, weights pinned by commit and SHA-256, 127.0.0.1 only, off until asked).
- **Building Purser:** Stack (GitHub, Cloudflare, the D1 schema from `cloud/migrations`, a terminal with Claude Code
  started by `purser-claude` with the sealed key), Release centre, Socials, VPS.
- **Setting up:** Welcome, Settings, Move from Windows.

## The files

| Path | What |
|---|---|
| `Containerfile` | The bootc image: Fedora Silverblue 45 by digest, Purser's layer, `bootc container lint` (context: `appliance/`) |
| `src/vaultApi.ts`, `src/vault.ts`, `src/broker.ts`, `src/prompt.ts` | The vault's typed vsock API (zod, both sides), the vault agent's logic, the host's broker and relays, the trusted prompt's messages and the touch check |
| `src/vaultNm.ts` | The confined Cloud profile's native host: an approval's exact terms to the vault |
| `src/gate.ts`, `src/gated.ts`, `src/audit.ts` | The operator's PIN and key for outward actions, purser-gated (grants, tokens), the hash-chained hybrid-signed audit |
| `src/hub.ts`, `src/actions.ts` | The agents hub's graph and its fixed task catalogue; every action of the apps, the palette and the server, by role |
| `src/desk.ts`, `src/live.ts`, `src/io.ts` | purser-desk (127.0.0.1:8470, the shell's CSP) and its production backend |
| `src/claude.ts`, `src/kb.ts`, `src/releases.ts`, `src/socials.ts`, `src/migrate.ts`, `src/config.ts`, `src/cli.ts`, `src/guardMap.ts` | Claude, the knowledge base, the release centre, socials, Move from Windows, settings and egress, `purser`, the guard's workstation commands |
| `src/uptime.ts`, `bin/purser-uptime.ts`, `bin/purser-uptime-egress.ts` | The owner's own uptime monitor (Purser's public hosts, the N1 link, N2, the witness, the vault) and its proxy to the two public hosts |
| `src/posture.ts`, `src/integrity.ts`, `bin/purser-integrity.ts` | The security panel (each protection as its command reports it); AIDE and ostree integrity with alerts |
| `src/brain/`, `bin/purser-brain-mcp.ts` | Purser Brain: the vault as one picture and one memory shared with the agents, and its MCP server ([BRAIN.md](BRAIN.md)) |
| `src/office/`, `ui/office.js` | Purser Office: documents, sheets and slides made here, kept in the sealed home ([OFFICE.md](OFFICE.md)) |
| `src/vps.ts`, `ui/vps.js` | Purser VPS: the owner's Contabo servers; power and snapshots after PIN and key ([VPS.md](VPS.md)) |
| `src/pulse.ts`, `ui/pulse.js`; `src/forge.ts`, `ui/forge.js` | Purser Pulse (this machine live, from /proc and /sys) and Purser Forge (hashes, encodings, UUIDs, JWT, CIDR, time, ML-DSA-65 sign and verify); the list of what else: [IDEAS.md](IDEAS.md) |
| `src/net.ts`, `ui/net.js`; `src/journal.ts`, `ui/journal.js` | Purser Net (the connections map from /proc/net and the process table, listening and exposed ports, the Wi-Fi radar from NetworkManager) and Purser Journal (journalctl by priority, unit and words); `panic.now` is the command centre's kill switch (rfkill block all, then loginctl lock-session) |
| `src/devices.ts`, `ui/devices.js`; `src/firewall.ts`; `src/scan.ts`, `ui/scan.js` | Purser Devices (USBGuard's verdicts, the battery, the boot), the firewall's refusals (kernel log, Purser's and firewalld's prefixes), Purser Scan (a security scan from real answers, scored, signed with ML-DSA-65, kept under `~/.local/share/purser/scans`, printable as a PDF) |
| `src/approvalsView.ts` | Purser Cloud's `pending_approvals`, field by field, for the Approvals app: missing is missing, a link only to the configured Cloud host |
| `src/stack/*.ts`, `ui/stack.js` | Purser Stack: GitHub (pull requests, CI, commits; the read token), Cloudflare (Workers, deployments, D1; a read-only token, `api.cloudflare.com` only while it is on), the database's schema from `cloud/migrations` in the clone, the terminal (Purser Terminal, purser-terminal) |
| `src/llm.ts`, `src/advisor.ts`, `bin/purser-llm.ts`, `ui/ai.js` | Purser Local AI: Qwen3 (Apache-2.0) with llama.cpp's `llama-server` (`purser-llm@<id>.service`: 127.0.0.1:8475, `IPAddressDeny=any`), weights pinned by commit and SHA-256, fetched by `purser-llm-fetch@<id>` only after PIN and key and checked again before every start; the advisor reads a fresh scan and proposes next steps (text only, signed ML-DSA-65) |
| `src/taskman.ts`, `ui/taskman.js`; `src/vpn.ts`, `ui/vpn.js` | Purser Task Manager (every process from /proc: CPU, memory, threads, command; end your own, never Purser's or the session's) and Purser VPN (NetworkManager's VPN and WireGuard connections on and off; a new WireGuard file only after PIN and key; each connected tunnel post-quantum or "classical only"). `bin/purser-vpn-pqpsk.ts`, `rootfs/usr/lib/systemd/system/purser-vpn-pqpsk@.service`: the ML-KEM-768 pre-shared key for a WireGuard tunnel ([purser-os-workstation.md](../../docs/security/purser-os-workstation.md#post-quantum-ssh-vpn-tls)) |
| `src/meet.ts`, `ui/meet.js`; `rootfs/usr/bin/purser-claude` | Purser Meet (camera and microphone off for every app until a meeting starts, a https link of a known service in its own Chromium profile, off again when it closes; who holds the camera, live) and Claude Code in the terminal with the sealed Claude key for that process only |
| `src/systemSettings.ts`, `ui/system.js`, `branding/sampleSystem.ts` | Purser Settings for the whole machine (ROADMAP 206 to 225): Wi-Fi, Bluetooth, Display, Sound, Power, Keyboard and language, Users and sign-in, Privacy and lock, Updates, Apps and About, each read now from the machine's own commands (parsed with zod) and changed by a fixed argv; a radio on or Lockdown Mode off goes through the gate (PIN and key); the rest opens GNOME's exact panel |
| `OFFLINE.md`, `scripts/os-preview.ts` (root) | What works with no network from a terminal; `npm run os:preview` shows the apps on the sample machine in a browser |
| `src/passwords/`, `ui/passwords.js` | Purser Passwords: logins, one-time codes and notes, sealed with the post-quantum envelope ([PASSWORDS.md](PASSWORDS.md)) |
| `src/pilot.ts`, `ui/pilot.js` | Purser Pilot: acceptance A1 to A7 from the committed record, onboarding, rollback ([PILOT.md](PILOT.md)) |
| `ui/print.js` | Purser Print: reports of the OS printed or saved as PDF ([PRINT.md](PRINT.md)) |
| `src/files/`, `ui/files.js` | Purser Files: each file sealed on its own with the post-quantum envelope, names in a sealed index ([FILES.md](FILES.md)) |
| `src/e2e/` | End-to-end items between devices and people (libraries; no app yet): an identity per device (Ed25519 AND ML-DSA-65 to sign, X-Wing to seal), signed then sealed with the post-quantum envelope (`signcrypt.ts`); sync of the brain's notes and the settings between one person's devices, each device's records chained, replays, forks and older values refused, through any transport that only carries sealed blobs (`deviceSync.ts`, X-591-052); contacts pinned on first use and verified by safety number, and messages between Purser OS users (`messages.ts`, X-591-128). Tests: `test/workstation-device-sync.test.ts`, `test/workstation-secure-messages.test.ts` |
| `src/labs.ts`, `bin/purser-desk-test.ts` | Labs: the betas, and the test environment (Settings, Labs): every beta on a home of its own at 127.0.0.1:8471; no key, no network beyond the loopback, no Unix socket, no sample data in the image |
| `ui/` | The apps' page (`desk.js`, `graph.js`, `brain.js`, `brain-graph.js`, `brain-flow.js`, `brain-space.js`, `brain-command.js`, `office.js`, `files.js`, `vps.js`, `print.js`, `pilot.js`, `passwords.js`, `pulse.js`, `forge.js`, `net.js`, `journal.js`, `devices.js`, `scan.js`, `stack.js`, `ai.js`, `taskman.js`, `vpn.js`, `meet.js`, `system.js`, `desk.css`): createElement only, Trusted Types, no framework |
| `rootfs/` | Everything the image adds under `/`: units, sysusers, polkit, udev, dconf (desktop and GDM), firewalld, browser policies, containers policy, the prompt, the GNOME Shell extension, the apps' launchers (GJS), Purser Terminal (VTE) and the FileManager1 service, the vault and gate helpers, icons and wallpaper |
| `vault/` | The vault's own image: mkosi config, `vault-init`, `build-vault.sh` |
| `bin/`, `scripts/bundle.ts` | The programs' entry points and their bundler (`dist/`, not committed) |
| `branding/` | `render.ts` (icons, wallpaper, login logo, the screenshots `../branding/screens/workstation-*.png`), `icons.ts`, `sample.ts` and `sample-kb/` (labelled sample data, renders and tests only) |
| `keys/` | The image's signing key, public half (the owner adds it: INSTALL.md W1) |

Tests: `npx vitest run test/purser-os-workstation.test.ts`. Pictures: `npx tsx appliance/workstation/branding/render.ts --assets --screens`.
The image: `.github/workflows/workstation-image.yml`.
