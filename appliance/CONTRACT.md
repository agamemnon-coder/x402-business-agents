# The appliance's contract with the components it carries

The image is built from this repository. Some of what it carries is built by other work streams (`node-linux/`,
`pq-authenticator/`, the Purser Security agent on branch `purser-security-agent`). This page says exactly what the image
expects from each: paths, users, units, commands. `appliance/scripts/check-components.sh` checks the files; the image
build (`mkosi.build.chroot`) checks what was installed. **A missing piece stops the build** with the section number below.
`build.sh --allow-placeholders` builds a test image instead, in which each missing piece is a unit or program that
fails loudly every time, `/usr/lib/purser/PLACEHOLDER` lists what is missing, `purser-boot-check` fails (so the image is
never blessed by boot counting), `purser-firstboot` stops before making keys, and `sign-release.sh` refuses to sign it.

As of 4 December 2026, on branch `security-appliance` (from `pq-integration`), none of `node-linux/` and
`pq-authenticator/` is present yet: the default build stops at §1.

## §0 Users, paths and ports the image defines

| Who | Kind | What |
|---|---|---|
| `approver` | person (made at first boot) | The browser session (greetd → cage → Chromium), shell `nologin` |
| `operator` | person (made at first boot) | Administration on tty2 with `run0`; group `wheel`; the research sandbox CLI |
| `purser-notary` | system (sysusers) | Notary N2 (§3) |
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

Network: inbound only on `wg0`, TCP 7443 (notary N2) and, with `remote-admin`, 22. Outbound: through `wg0` only (DNS,
NTP, TCP 443 and 7443). The tunnel's far end (N1) is 10.73.0.1, this machine 10.73.0.2.

## §1 `node-linux/install.sh`

Called by the image build inside the image's chroot, **without network**:

```
node-linux/install.sh --destdir <DESTDIR> --builddir <dir> --cargo-config <file> --profiles <comma list>
```

- `--cargo-config` is the `cargo vendor` configuration `prepare-artifacts.sh` wrote for `node-linux/pq-key-host`'s
  crates; builds use `cargo build --release --locked --offline --config <file>`.
- It installs at least: `/usr/libexec/purser/pq-key-host` (§2), `/usr/libexec/purser/notary-n2` (§3),
  `/usr/libexec/purser/check.sh` (§6), `/usr/lib/systemd/system/purser-notary-n2.service`,
  `/usr/lib/systemd/system/purser-witness.service`, `/usr/lib/systemd/system/purser-security-checks.{service,timer}`.
- Nothing under `/etc` (the image's `/etc` is only a factory copy) and no secret anywhere.
- With `ai-reader` in `--profiles`: §5.

## §2 The PQ key host (`node-linux/pq-key-host/`, Rust)

- Binary `/usr/libexec/purser/pq-key-host`, a Chrome native-messaging host (stdio), name `com.purser.pq_key_host`.
- The image writes its native-messaging manifest itself, from the extension id of §4:
  `/usr/lib/purser/chromium/native-messaging-hosts/com.purser.pq_key_host.json` (linked from
  `/etc/chromium/native-messaging-hosts/`), `allowed_origins` = that one extension.
- `pq-key-host --enroll --user approver`: run once by `purser-firstboot`; makes the ML-DSA-65 seed sealed by the TPM
  and prints the public key. Exit non-zero on any failure.

## §3 Notary N2 and the witness

- `/usr/libexec/purser/notary-n2 --init`: run once by `purser-firstboot`; makes N2's signing key on this machine and
  prints its public key for the quorum's configuration.
- `purser-notary-n2.service` (User=`purser-notary`, listens on 10.73.0.2:7443 only) and `purser-witness.service`
  (User=`purser-witness`, outbound only), both `WantedBy=multi-user.target`, both `After=purser-tunnel.service`.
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
