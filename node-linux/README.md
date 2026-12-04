# node-linux: the Purser Security Node on Linux

The owner's own ThinkPad X1 Carbon Gen 12, dedicated to Purser (never an employer's laptop): the PQ key host, notary
N2, a witness, read-only checks and an optional local AI reader. Why and how: [docs/security/linux-node.md](../docs/security/linux-node.md);
the key host and its protocol: [docs/security/pq-key-host.md](../docs/security/pq-key-host.md). Test money only.

## Install layout (stable: the appliance image includes these unchanged)

Changing any path, user, credential name, port or unit name below is a breaking change for the appliance image
(`appliance/`): say so in the change and update both.

| What | Path | Owner, mode | From |
|---|---|---|---|
| PQ key host binary | `/usr/local/lib/purser/purser-pq-key-host` | root:root 0755 | `pq-key-host/`, `cargo build --release --locked` |
| Second-factor helper | `/usr/local/lib/purser/fido2-hmac-secret.sh` | root:root 0755 | `pq-key-host/install/` |
| Model check | `/usr/local/lib/purser/verify-model.sh` | root:root 0755 | `provision/` |
| Key host config | `/etc/purser/pq-key-host.json` | root:root 0644 | `pq-key-host/install/pq-key-host.example.json` |
| Native messaging manifest | `~/.config/google-chrome/NativeMessagingHosts/com.purser.pq_key_host.json`, `~/.config/chromium/NativeMessagingHosts/…` (or `/etc/opt/chrome/native-messaging-hosts/`, `/etc/chromium/native-messaging-hosts/` system-wide) | user 0644 | `pq-key-host/install/com.purser.pq_key_host.json` |
| Key host data | `$XDG_DATA_HOME/purser-pq-key-host/credentials/<id>/` (default `~/.local/share/…`) | user 0700/0600 | made by `create` |
| Units | `/etc/systemd/system/purser-{notary,witness,caddy,llm,ai-reader,check}.service`, `purser-{ai-reader,check}.timer` | root 0644 | `systemd/` |
| System users | `/usr/lib/sysusers.d/purser-node.conf`: `purser-notary`, `purser-witness`, `purser-caddy`, `purser-llm`, `purser-ai-reader` | root 0644 | `systemd/purser-node.sysusers` |
| Notary code | `/opt/purser/notary/` (entry `dist/main.js`, keys CLI `dist/cli.js`) | root 0755 | approval-notary branch `notary/` |
| Witness code | `/opt/purser/witness-server/` (entry `server.mjs`) | root 0755 | witness-ers branch `witness-server/` |
| Repository (AI reader, check.sh) | `/opt/purser/` (`src/`, `node_modules/`, `node-linux/`) | root 0755 | this repository, `npm ci` |
| Witness settings | `/etc/purser/witness.env` (`WITNESS_NAME`, `WITNESS_LOG_VKEYS`) | root 0644 | the owner |
| Caddy | `/usr/local/bin/caddy-2.11.9`; `/etc/purser/caddy/{Caddyfile,node-tls.crt,clients-ca.crt}` | root 0755/0644 | `caddy/Caddyfile` |
| Firewall | `/etc/nftables/purser-node.nft`, included from `/etc/sysconfig/nftables.conf` | root 0644 | `nftables/` |
| WireGuard | `/etc/wireguard/wg-purser.conf` | root 0600 | `wireguard/wg-purser.conf.example` |
| SSH | `/etc/ssh/sshd_config.d/50-purser-node.conf` | root 0644 | `ssh/` |
| Updates | `/etc/dnf/automatic.conf`, `dnf5-automatic.timer` | root 0644 | `updates/` |
| Model | `/var/lib/purser-llm/models/Qwen3-8B-Q4_K_M.gguf` (SHA-256 pinned in `ai-reader/model.json`) | purser-llm 0640 | downloaded by the owner |

### Encrypted credentials (`/etc/credstore.encrypted/`, root 0600, systemd-creds, TPM2 + host key, PCR 7 + signed PCR 11)

| File | Credential name (`LoadCredentialEncrypted=`) | Unit | Made by |
|---|---|---|---|
| `purser-notary-ed25519.pem.cred` | `notary-ed25519.pem` | purser-notary | `provision/notary-keys.sh` |
| `purser-notary-ml-dsa-65.seed.cred` | `notary-ml-dsa-65.seed` | purser-notary | `provision/notary-keys.sh` |
| `purser-witness.key.cred` | `witness.key` | purser-witness | `provision/witness-key.sh` |
| `purser-node-tls.key.cred` | `node-tls.key` | purser-caddy | `provision/seal-credential.sh` |
| `purser-wg.key.cred` | `wg-purser.key` | wg-quick@wg-purser (PostUp) | `provision/seal-credential.sh` |

State directories (systemd `StateDirectory=`, 0700): `/var/lib/purser-{notary,witness,caddy,llm,ai-reader,check}`;
runtime (tmpfs) `/run/purser-{notary,witness,llm}`. The notary's and witness's key files in their state directory are
symlinks into the runtime directory, filled from the credentials at each start.

### Ports

| Listener | Address | Who reaches it |
|---|---|---|
| Notary N2 | 127.0.0.1:8787 | Caddy only |
| Witness | 127.0.0.1:8441 | Caddy only |
| Caddy (mutual TLS 1.3, X25519MLKEM768) | 10.77.0.2:8443 | through WireGuard only |
| SSH | 10.77.0.2:22 | through WireGuard only |
| WireGuard | UDP 51820 | the VPS's address only |
| Local model | `/run/purser-llm/llm.sock` (Unix) | purser-ai-reader |

## Build and test

```sh
cd node-linux/pq-key-host && cargo build --locked && cargo test --locked   # needs libtss2-dev (tpm2-tss)
npx vitest run test/linux-node-pq-key-host.test.ts   # needs swtpm and tpm2-tools; skips and says why without them
npx vitest run test/linux-node-ai-reader.test.ts test/linux-node-config.test.ts
sudo node-linux/check.sh                             # on the node: read-only PASS/FAIL/WARN/SKIP
```
