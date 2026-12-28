# The appliance's contract with the components it carries

The image is built from this repository. Some of what it carries is built by other work streams (`node-linux/`,
`pq-authenticator/`, the Purser Security agent on branch `purser-security-agent`). This page says exactly what the image
expects from each: paths, users, units, commands. `appliance/scripts/check-components.sh` checks the files; the image
build (`mkosi.build.chroot`) checks what was installed. **A missing piece stops the build** with the section number below.
`build.sh --allow-placeholders` builds a test image instead, in which each missing piece is a unit or program that
fails loudly every time, `/usr/lib/purser/PLACEHOLDER` lists what is missing, `purser-boot-check` fails (so the image is
never blessed by boot counting), `purser-firstboot` stops before making keys, and `sign-release.sh` refuses to sign it.

As of 4 December 2026, on branch `purser-os`, every piece below is present and `check-components.sh` prints
`all components present`; §5 (`ai-reader`) is refused by `node-linux/install.sh` until it is built, and §7's `staging`
script does not exist yet.

## §0 Users, paths and ports the image defines

| Who | Kind | What |
|---|---|---|
| `approver` | person (made at first boot) | The browser session (greetd → cage → Chromium), shell `nologin` |
| `operator` | person (made at first boot) | Administration on tty2 with `run0`; group `wheel`; the research sandbox CLI |
| `purser-notary` | system (sysusers) | Notary N2 (§3): may open TCP to its hub only, binds nothing |
| `purser-witness` | system | The witness (§3) |
| `purser-ai` | system, groups `render`, `accel` | The local AI reader (§5) |
| `purser-sbx`, `purser-sbx-proxy` | system | The research sandbox's jailed VM and its proxy (§7) |

| Path | Owner | What |
|---|---|---|
| `/usr/libexec/purser/` | image | Programs (read-only, verity) |
| `/usr/lib/purser/` | image | Data and configuration (read-only, verity) |
| `/etc/purser/` | device | Per-device settings and keys (encrypted state partition) |
| `/var/lib/purser/<component>/` | device | Component state |
| `/etc/credstore.encrypted/` | device | systemd credentials sealed with `--with-key=host+tpm2` |

Network: no inbound port (with `remote-admin`, TCP 22 on `wg0`). Outbound: notary N2's user to the one hub address
and port of `/etc/purser/notary-link.conf` (the `@notary_link` set); everything else through `wg0` only (DNS, NTP,
TCP 443). The tunnel's far end (N1) is 10.73.0.1, this machine 10.73.0.2.

## §1 `node-linux/install.sh`

Called by the image build inside the image's chroot, **without network**:

```
node-linux/install.sh --destdir <DESTDIR> --builddir <dir> --cargo-config <file> --inputs <dir> --profiles <comma list>
```

- `--cargo-config` is the `cargo vendor` configuration `prepare-artifacts.sh` wrote for `node-linux/pq-key-host`'s
  crates; builds use `cargo build --release --locked --offline --config <file>`.
- `--inputs` is `appliance/.inputs/node-linux/`: `prepare-artifacts.sh` bundles `notary/src/n2.ts` and
  `notary/src/cli.ts` (`notary-n2/notary-n2.mjs`, `notary-n2/notary-console.mjs`) and `witness-server/server.mjs`
  (`witness/server.mjs`) with the pinned esbuild, each from its own lock file (`npm ci`).
- It installs at least: `/usr/libexec/purser/pq-key-host` (§2), `/usr/libexec/purser/notary-n2` (§3),
  `/usr/libexec/purser/node` (a link to the image's Node.js: `nodejs24` is in the image's packages),
  `/usr/libexec/purser/check.sh` (§6), `/usr/lib/purser/notary-n2/`, `/usr/lib/purser/witness/`,
  `/usr/lib/systemd/system/purser-notary-n2.service`, `purser-notary-n2-keys.service`,
  `purser-notary-link-firewall.service`, `purser-witness.service`, `purser-security-checks.{service,timer}`.
- Nothing under `/etc` (the image's `/etc` is only a factory copy) and no secret anywhere.
- With `ai-reader` in `--profiles`: §5.

## §2 The PQ key host (`node-linux/pq-key-host/`, Rust)

- Binary `/usr/libexec/purser/pq-key-host`, a Chrome native-messaging host (stdio), name `com.purser.pq_key_host`.
- The image writes its native-messaging manifest itself, from the extension id of §4:
  `/usr/lib/purser/chromium/native-messaging-hosts/com.purser.pq_key_host.json` (linked from
  `/etc/chromium/native-messaging-hosts/`), `allowed_origins` = that one extension.
- Its configuration `/etc/purser/pq-key-host.json` (root, 0644) is written by `purser-firstboot`: the image's extension
  id, the relying party the owner names, the signed PCR 11 policy (+ PCR 7 in dedicated mode), zenity and
  pinentry-gnome3 for the confirmation and the PIN. The passkey itself is made by the approver from the extension
  (the key host's `create`: the seed is sealed by the TPM to the PIN); the key host has no `--enroll` option.

## §3 Notary N2 and the witness

- `/usr/libexec/purser/notary-n2 --init`: run by `purser-firstboot` (or `purser-notary-n2-keys.service` at N2's first
  start); makes N2's Ed25519 + ML-DSA-65 key pair on a private tmpfs, seals both files with `systemd-creds` to TPM2 +
  host key under the signed PCR 11 policy (+ PCR 7 in dedicated mode) into
  `/etc/credstore.encrypted/purser-notary-n2-{ed25519.pem,ml-dsa-65.seed}.cred`, and prints the public keys (the same
  JSON as N1's `cli.js keys`) and, on stderr, `key_sha256` for N1's hub. Run again, it prints them and makes nothing.
- `notary-n2 --configure-link <hub IP> <port> <hub key_sha256> <hub cert>` (the hub's TLS certificate, base64 DER, pinned; or `--ca <roots.pem>`, Purser's private CA) writes `/etc/purser/notary-link.conf` and the unit's
  `IPAddressAllow=` drop-in; `--public` and `--console <enrol|show|keys …>` use the sealed keys.
- `purser-notary-n2.service` (User=`purser-notary`; **listens nowhere**: `SocketBindDeny=any`; dials its hub,
  notary/src/dialout.ts) and `purser-witness.service` (User=`purser-witness`, 127.0.0.1:8441 only, starts once
  `/etc/purser/witness.env` exists), both `WantedBy=multi-user.target`.
- `purser-witness-setup --name <cosigner name> --log-vkey <vkey>[,...]` (root; `/usr/bin` and `/usr/libexec/purser/`)
  writes `/etc/purser/witness.env`, starts `purser-witness.service` and prints the vkey the running witness gives.
- `notary-n2 --configure-features [--purser-link <keys.json>] [--link-required] [--bank-key]` writes
  `/etc/purser/notary-n2.env` (the post-quantum link with Purser's pinned keys, a bank-key share), which the unit reads;
  N2 answers N1's attestation requests through `purser-attest-quote.socket` (root, group `purser-notary`: one TPM quote
  per connection), so the hub can require a passing quote before it relays anything to N2.
- While this machine is off, or booted into Windows in dual-boot mode, N2 does not answer: the quorum must not need it
  (docs/security/appliance.md, "Availability").

## §4 The PQ authenticator extension (`pq-authenticator/`)

- `npm ci && npm run build` produce `dist/` (with `dist/manifest.json`).
- `npm run pack -- --key <crx key PEM> --out <dir>` writes `<dir>/purser-pq-authenticator.crx` (CRX3, signed with that
  key) and `<dir>/extension-id.txt` (32 letters a-p, derived from the key). The CRX key is the owner's (KEYS.md, part 2);
  it is never in the repository.
- The image force-installs it for the approver (Chromium policy `ExtensionInstallForcelist` with a local update
  manifest, `/usr/lib/purser/chromium/extension/update.xml`), blocks every other extension and every other native
  messaging host, and allows only Purser's origins (`appliance/chromium/purser-policy.json.in`).

## §5 The local AI reader (profile `ai-reader`)

- `node-linux/ai-reader/` exists; `install.sh --profiles ai-reader` installs `purser-ai-reader.service`
  (User=`purser-ai`, no network: `IPAddressDeny=any`), its model files under `/usr/lib/purser/ai-reader/` (read-only,
  inside verity), and uses the NPU through `/dev/accel/accel0` (the profile installs `intel-npu-driver`,
  `intel-npu-firmware` and Level Zero).
- Its output is data for Purser's code to check, never an instruction (CLAUDE.md invariant 6).

## §6 The security checks and the Security agent

- `/usr/libexec/purser/check.sh`: Purser's own checks on this machine (key host, notary, witness, extension present
  and forced, clock, tunnel). Exit 0 only if all hold. Called by `purser-firstboot` and by
  `purser-security-checks.timer`; the platform's invariants are `purser-boot-check` (this directory).
- The Purser Security agent receives this machine's journal (kernel audit records included) with
  `systemd-journal-upload` at `https://10.73.0.1:19532`, mutual TLS: client key and certificate made on this machine at
  `/etc/purser/journal-upload/client.{key,crt}`, the agent's CA at `/etc/purser/journal-upload/agent-ca.crt`.
- The research sandbox's records reach the agent as §8 records, in the same journal (prefix `PURSER_SANDBOX_EVENT=`)
  and in `/var/lib/purser-sandbox/handoff/events.jsonl`.

## §7 The research sandbox's target

- The repository has an npm script `staging` that starts a local staging Purser bound to `$HOST` (127.0.0.1) and
  `$PORT` (8787 by default, `STAGING_PORT` in `/etc/purser/sandbox.conf`), with test data only and no outbound
  connection. `research-sandbox/vm/build-vm.sh` refuses to build the VM without it, and the VM's tooling check fails
  without it. As of 4 December 2026 this script does not exist yet.

## §8 The hand-off record `purser.sandbox-event/v1`

One JSON object per line (`appliance/research-sandbox/host/events.ts` is the schema, zod, strict):

| Field | Type | Meaning |
|---|---|---|
| `schema` | `"purser.sandbox-event/v1"` | |
| `id` | UUID | |
| `ts` | ISO 8601 | |
| `run_id` | `r-YYYYMMDD-HHMMSS-xxxx` (or `killswitch`) | |
| `kind` | `run.start`, `run.end`, `location.confirmed`, `location.refused`, `preflight.ok`, `preflight.failed`, `tooling.check`, `egress.denied`, `scope.flag`, `scope.terminate`, `tool.approval`, `killswitch`, `validation.result`, `log.broken`, `retention.pruned` | |
| `severity` | `info`, `low`, `medium`, `high`, `critical` | |
| `summary` | string, at most 500 characters | |
| `needs_human_review` | boolean | true: the agent puts it in its review queue |
| `action` | `none`, `blocked`, `terminated`, `refused` | what the sandbox already did |
| `evidence` | `{log, seq, row_hash}` or null | the row in the run's hash-chained log that holds the full record |
| `detail` | flat map of short strings, numbers, booleans | rule names, counts; never a secret |

The agent may terminate a run itself by stopping `purser-sandbox-proxy@<run>.service` (the VM is `BindsTo=` it).

## §9 Purser OS itself (this tree)

What the image carries from `appliance/` itself; `check-components.sh` names each one that is missing, with this
section. Built by `prepare-artifacts.sh` (the shell, bundled as CommonJS with the pinned esbuild) and installed by
`mkosi.build.chroot` into `/usr/lib/purser/shell/` (`purser-shell.cjs`, `purser-settingsd.cjs`, `purser-egress.cjs`,
`purser-update-check.cjs`, `ui/`); the build stops without them.

| Piece | Path in the image | Users, units, ports |
|---|---|---|
| The shell (home screen) | `/usr/libexec/purser/purser-shell` | `purser-shell`; `purser-shell.socket` 127.0.0.1:8450; only `approver` may connect (nftables) |
| The settings daemon | `/usr/libexec/purser/purser-settingsd` | root; `purser-settingsd.socket` `/run/purser/settingsd.sock` (group `purser-shell`, 0660); `purser-settings-apply.service` (`--apply`, every boot); `--set-pin`, `--enrol-key` at first boot only |
| The kiosk's egress proxy | `/usr/libexec/purser/purser-egress` | `purser-egress`; `purser-egress.socket` 127.0.0.1:8451; reads `/etc/purser/egress.conf` |
| The firewall's address sets | `/usr/libexec/purser/purser-egress-sets` | root, CAP_NET_ADMIN; `purser-egress-sets.{service,timer}` |
| The update check | `/usr/libexec/purser/purser-update-check` | `purser-update`; `purser-update-check.{service,timer}`; `/var/lib/purser/update-check/check.json` |
| The boot splash | `/usr/share/plymouth/themes/purser/`, `plymouthd.defaults`; in the initrd by `mkosi.initrd.conf/` | `purser-boot-splash.service` |
| Lock | `/usr/lib/udev/rules.d/90-purser-key-removal.rules`, `/usr/lib/systemd/logind.conf.d/50-purser.conf` | `purser-lock.service` |
| Settings' state | `/etc/purser/settings/` (settings.json, operator-pin 0600, operator-key.json) and `/var/lib/purser/settings/lockout.json` | root |

The files each setting writes, and what loosening needs: [docs/security/purser-os.md](../docs/security/purser-os.md).
