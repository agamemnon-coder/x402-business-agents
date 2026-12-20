# Turnstone in a sandbox

Turnstone (Crow Inc., [myturnstone.ai](https://myturnstone.ai)) is a desktop app for a team of AI agents that run on
the owner's own model plans. It is a third party's program, so on Purser OS Workstation it never runs as the owner: it
runs as its own system user in a locked-down systemd unit, so that a compromised Turnstone reaches nothing of the
owner's. Code: `src/turnstone.ts`, `bin/purser-turnstone.ts`, `rootfs/usr/libexec/purser/purser-turnstone`,
`rootfs/usr/lib/systemd/system/purser-turnstone@.service`, `purser-turnstone-nft.service` (its network). Tests: `test/purser-os-ws-turnstone-sandbox.test.ts`.

## What is isolated

| What | How |
| --- | --- |
| Its own user | `purser-turnstone` (sysusers.d, no login shell), home `/var/lib/purser-turnstone`. Started only as `purser-turnstone@<owner>.service`; polkit lets the desktop user start and stop its own instance and nothing else. |
| No files of the owner's | `ProtectHome=yes` and `InaccessiblePaths=` for `/var/home`, the vault, the gate, Purser's state, `/etc/purser`, the credential stores (`/etc/credstore*`, `credential.secret`), `/etc/security`, `/etc/ssh`, `/var/log`. `ProtectSystem=strict`, `PrivateTmp=yes`, a private `/dev/shm`. No sealed credential is imported. |
| An empty `/run` | `TemporaryFileSystem=/run:ro`, with only this owner's run directory bound back read-only (`/run/purser-turnstone/<owner>`: the run's environment and the Wayland socket's bind). So no `systemd-resolved` varlink socket (no DNS of its own: no tunnel through DNS), no D-Bus, no journal, avahi, CUPS or userdb socket, no `/run/user`, no other owner's run, no Purser socket. |
| No Purser sockets | The gate's and the vault's sockets are under the hidden `/run`; the desk (8470), the fetch proxy (8452), the test desk (8471), the local model (8475, 8476) and every other host loopback port are in another network namespace. |
| No devices | `PrivateDevices=yes`, `DevicePolicy=closed`: no USB, no hidraw (so no security key and no Purser Key), no camera, no sound (no microphone), no GPU (software rendering). |
| No privileges | `NoNewPrivileges=yes`, an empty `CapabilityBoundingSet=`, `RestrictSUIDSGID`, `RestrictNamespaces`, `LockPersonality`, `ProtectKernel*`, `ProtectProc=invisible`; seccomp `SystemCallFilter=@system-service` less `@privileged @mount @debug @raw-io @module` and the rest. |
| Limits | `MemoryMax=4G` (high at 3G, no swap), `CPUQuota=200%`, `TasksMax=1024`. |
| Its window, Wayland only | The unit's root step opens the owner's one Wayland socket without following a link (`O_PATH` and `O_NOFOLLOW`), checks on that handle that it is a socket of the owner's, and binds exactly that handle (`mount -c --bind /proc/self/fd/3`); the ACL for `purser-turnstone` is set as the owner (`setpriv`), so a name swapped for a link reaches only the owner's own files. The rest of `/run/user` stays hidden. Not X11: an X11 client can read every key and every window of the session, a Wayland client only its own. No D-Bus session bus, no portal, so no screen capture. |
| The network, deny by default | Its own network namespace (`purser-turnstone`, made by `purser-turnstone-nft.service`): only `lo`. systemd binds two listeners inside it for Purser: its HTTPS proxy's socket (127.0.0.1:8482; the proxy runs in the host's namespace and dials out) and the MCP relay's (127.0.0.1:8481; `systemd-socket-proxyd` as `purser-turnstone-relay` carries it to the owner's MCP service, and refuses to start unless the host's 127.0.0.1:8481 is held by a Purser desktop user, never a squatter). Every other destination goes to the output hook through a default route onto `lo` and is counted and dropped there. It binds no port (`SocketBindDeny=any`), has no netlink, and the session's abstract Unix sockets (which belong to the host's namespace) are out of reach. The host's own table (`inet purser_turnstone`) lets the proxy's user reach the resolver and public HTTPS, the relay's user the owner's MCP service only, and nobody else that port. |
| The allowlist | The proxy (the Purser OS fetch proxy, reused, as `purser-turnstone-egress`) CONNECTs only to a host on `/etc/purser/turnstone/egress.conf`, on 443, to public addresses (no rebinding to this machine or the LAN), TLS end to end. Why a proxy and not address rules: the providers sit on shared CDN addresses, and only something that sees the name can hold "exactly this host". |
| Every refusal seen | The proxy's refusals as `PURSER_TURNSTONE_EVENT` lines (at most 30 a minute, the rest counted). Inside Turnstone's namespace every other attempt is counted (the table's named counter `blocked`), not logged: a namespace may write to the kernel log only with `net.netfilter.nf_log_all_netns=1`, which would let any namespace, a rootless container's too, forge the `purser-nft-out-drop` lines Net and Sentinel read. Each run's count is kept in `/var/lib/purser/turnstone/blocked.json` and shown in Settings and `purser-turnstone status`; live: `run0 ip netns exec purser-turnstone nft list counter inet purser_turnstone_ns blocked`. The helpers' drops on the host are logged with the `purser-nft-out-drop` prefix (at most 10 a minute). |
| Purser's data: read only | `purser-turnstone-mcp` (the owner's user service on the host's 127.0.0.1:8481, reached only through the relay, listening only from `purser-turnstone start` to `stop`, and answering nothing while `purser-turnstone-nft.service` is not active) answers `initialize`, `ping`, `tools/list` and `tools/call` for the books' read tools (`TURNSTONE_MCP_TOOLS`), through the sealed read-only Purser Cloud connector. No approve, pay, limit, key, secret or write tool; no resources, prompts or sampling; no Purser Brain (the knowledge base is in the owner's home). Nothing at all while the Turnstone connector is off (turning it on is the gate's, PIN and key). Every call is logged in the journal and in the gate's signed audit. What comes back is data. |
| Payments | Never through this sandbox. A Turnstone agent that wants to pay goes through Purser's agent passport spend check like any outside agent; above its limit the CFO signs the exact terms with a passkey. |
| The binary | The image never downloads or bundles Turnstone (its licence). The unit runs only a file owned by root or `purser-turnstone`, not writable by anyone else, in directories nobody else can write, never in a home or a temporary folder, never through a symbolic link; every entry of the program's own folder (`resources/app.asar` and the libraries) must hold to the same. The SHA-256 of the program and of that whole folder are recorded at the first start (`/var/lib/purser/turnstone/app.json`); a different one is kept as a change and warned about in the journal, `purser-turnstone status` and Settings. |

## What is not isolated

- **What you type into Turnstone, and what it holds.** Your prompts, the files you give it, its agents' memory and its
  sign-ins to your model plans are Turnstone's. A compromised Turnstone sees them and can send them to any host on its
  allowlist. Keep the allowlist short.
- **The books it may read.** With the connector on, Turnstone reads what the read tools answer (invoices, payments,
  cash, VAT, approvals, the policy). It cannot change any of it.
- **Your screen inside its own window**, and the clipboard when you paste into it.
- **A sign-in that calls back to a local port** cannot work (the app binds no port, and the browser is in another
  namespace): use the provider's code or device sign-in, or paste the key.
- **Chromium's own sandbox** cannot start inside the unit (it needs user namespaces or a set-uid helper, both refused);
  the unit is the boundary, and `ELECTRON_DISABLE_SANDBOX=1` is set. `MemoryDenyWriteExecute` is not set: V8 compiles
  at run time.
- **Opening links in your browser**: there is no portal; copy a link out of the app instead.

## Install

Turnstone ships a `.deb` for Linux (beta, x64), from `releases.myturnstone.ai`. Download it yourself in the browser,
then:

```sh
purser-turnstone unpack ~/Downloads/Turnstone-amd64.deb /var/opt/turnstone   # run0 asks; unpacked root-owned
purser-turnstone start /var/opt/turnstone/<the program it names>             # remembered for the next start
```

Or install any build as root yourself (`run0 install -o root -m 0755 Turnstone.AppImage /var/opt/turnstone/`); an
AppImage runs unpacked into the sandbox's private `/tmp` (no FUSE inside). Then start it from the app grid (Turnstone,
sandboxed). Point Turnstone's MCP settings at `http://127.0.0.1:8481/mcp` to let its agents read Purser's books, after
turning the Turnstone connector on in Settings (PIN and key).

The allowlist's editable defaults: `api.anthropic.com`, `api.openai.com`, `chatgpt.com`,
`generativelanguage.googleapis.com`, `api.x.ai`, `openrouter.ai`, `myturnstone.ai`, `releases.myturnstone.ai`. Sign-in
pages of a plan (for example `auth.openai.com`) are not on it: add the ones you use.

```sh
run0 nano /etc/purser/turnstone/egress.conf
run0 systemctl restart purser-turnstone-egress.service
purser-turnstone hosts
```

## Stop

- `purser-turnstone stop`, the app grid's "Stop Turnstone now", or Settings, Privacy, "Stop Turnstone now". At once,
  no key: stopping only takes away.
- Lockdown Mode stops it, and so can root (`purser-turnstone guard-stop`; Purser's guard does not call it yet). Either
  leaves a stop mark in the gate's directory, written by root without following a link planted there; while it is there
  the unit does not start, whoever asks. "Let it start again" (Settings, Privacy) removes it through the gate: your PIN
  and a touch of your key on the secure screen.
