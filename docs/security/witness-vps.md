<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# The witness on the owner's server

**A cosigning witness for Purser's checkpoint-head log, with its own key, on the owner's Windows server in France: outside Cloudflare, behind Caddy, beside the approval notary.**

[What runs](#what-runs-on-the-server) · [Sharing the server](#sharing-the-server-with-the-approval-notary) · [Install](#install-step-by-step) · [Check it](#check-it) · [Keys](#keys-what-to-do-if) · [Docker (optional)](#docker-optional)

</div>

*4 December 2026. The service and its installer are built and tested offline ([`test/witness-server.test.ts`](../../test/witness-server.test.ts));
the installer has not been run on a Windows machine from this repository. No step here asks you to paste a secret
into a chat, a terminal transcript you share, or the repository: the witness's private key is made on the server by
the service and never leaves it; everything you copy between machines is a public key.*

## What runs on the server

| Part | What | Where |
|---|---|---|
| `PurserWitness` | Node.js service ([`witness-server/server.mjs`](../../witness-server/server.mjs)) on `127.0.0.1:8441` only: C2SP `add-checkpoint`, `/vkey`, `/healthz`, the monitoring path; rate limit per client and in all, 64 KB bodies | `C:\Program Files\PurserWitness`, run by WinSW as the virtual account `NT SERVICE\PurserWitness` |
| Its data | the key (`witness.key`, or `witness.key.dpapi`), its public key (`witness.vkey`), its state, its logs | `C:\ProgramData\PurserWitness`: ACL with inheritance removed, that account (modify) and SYSTEM only |
| `PurserCaddy` | Caddy, HTTPS on 443 (certificate by the TLS-ALPN-01 challenge, so port 80 stays closed), `/witness/*` to the service | `C:\Program Files\Caddy`, its state in `C:\ProgramData\Caddy` (its own account) |
| Firewall | inbound TCP 443 for `caddy.exe`; inbound to 8441 blocked | Windows Defender Firewall |

The key: ML-DSA-44 by default (FIPS 204; C2SP tlog-cosignature says new witnesses SHOULD use it, and it holds against a
quantum computer), or Ed25519 (`-KeyAlg ed25519`). Logs are one JSON line per request (method, path, status,
milliseconds, the log's origin): no body, no key, no address.

## Sharing the server with the approval notary

The approval notary (`notary/`, built separately) runs on the same server as a **separate service**: its own service
account, its own data directory and key, its own local port. The two share only Caddy and port 443:

| | Witness | Notary |
|---|---|---|
| Service, account | `PurserWitness`, `NT SERVICE\PurserWitness` | its own (see the notary's guide) |
| Local port | `127.0.0.1:8441` | its own, never 8441 |
| Public path | `https://<domain>/witness/*` | `https://<domain>/notary/*` |
| Data and key | `C:\ProgramData\PurserWitness` | its own directory, its own ACL |

One Caddy service, `PurserCaddy`, and one Caddyfile, `C:\Program Files\Caddy\Caddyfile`. Whichever installer runs first
writes it and installs Caddy; the second finds the service there and adds only its block. The witness installer never
overwrites a Caddyfile: if one is there without the witness's block, it prints the block
([`Caddyfile.witness`](../../witness-server/windows/Caddyfile.witness)) for you to paste inside the site block, then
`Restart-Service PurserCaddy`. The block holds no secret.

## Install, step by step

**On your own computer (not the server).**

1. Make the head log's key, outside the repository:
   `npm run witness -- log-key --out <a path outside the repository>`. It prints the log's **vkey** (public). Keep the
   key file where you keep keys. For the scheduled publisher, add it as the repository secret `PURSER_HEAD_LOG_KEY`
   from that file without showing it: `gh secret set PURSER_HEAD_LOG_KEY < <the key file>`.
   Then its second key, ML-DSA-87 (since 25 December 2026): `npm run witness -- log-pq-key --out <another path outside
   the repository>`, which prints a second vkey for the verifiers. The witness needs only the first one.
2. Point a DNS name (for example `witness.<your domain>`) at the server's address.

**On the server, in an elevated Windows PowerShell 5.1.**

3. Put this repository's `witness-server` folder on the server (a clone of a reviewed commit, or the release archive),
   for example in `C:\src\x402-business-agents\witness-server`. Check the commit you took.
4. Run the installer with the **public** values only:

   ```powershell
   Set-ExecutionPolicy -Scope Process RemoteSigned
   cd C:\src\x402-business-agents\witness-server\windows
   .\install-witness.ps1 -WitnessName 'witness.<your domain>/purser' -Domain 'witness.<your domain>' -LogVkey '<the vkey from step 1>'
   ```

   It downloads Node.js 24.23.0, WinSW 2.12.0 and Caddy 2.11.2, refuses any file whose SHA-256 is not the pinned one,
   installs the service's one dependency from the committed lockfile (`npm ci`), registers both services under their
   own virtual accounts (no password exists for them), sets the ACLs, opens 443, starts everything and prints the
   witness's **vkey** (public). Add `-KeyProtection dpapi` to keep the key file as a DPAPI blob for the service's own
   account (CurrentUser scope): a copy of the file taken off the server is then useless. This option has not been run
   on Windows from this repository; if the service's account has no profile on your Windows build, the service stops
   with "DPAPI Protect failed" and nothing is written: run the installer again without it.
5. Read the vkey a second way and compare: `https://witness.<your domain>/witness/vkey` from your own computer.

**Back on your own computer.**

6. Add the witness to the list Purser pins, by a reviewed pull request (public keys only):
   `[{"label": "vps-windows", "url": "https://witness.<your domain>/witness", "vkey": "<the vkey>"}]`.
   A Linux node, or a named public witness later, is one more entry with its own label and vkey.

## Check it

```powershell
Get-Service PurserWitness, PurserCaddy                       # both Running
icacls C:\ProgramData\PurserWitness                          # NT SERVICE\PurserWitness and SYSTEM only, no (I) entries
Get-NetFirewallRule -Enabled True -Direction Inbound | Where-Object Action -eq Allow | Select-Object DisplayName
Invoke-RestMethod http://127.0.0.1:8441/healthz              # status ok, its name and vkey
Test-NetConnection witness.<your domain> -Port 443
```

Inbound rules you did not make (remote desktop, for one) are yours to keep or close: the installer opens only 443 and
changes no other rule. Keep remote desktop limited to your own address.

## Keys: what to do if

| If | Then |
|---|---|
| The server is lost or rebuilt | Install again: a new key, a new vkey. Add the new vkey to the list and keep the old one there: the cosignatures it made still verify with it. |
| You think the key was copied | Stop the service, delete `C:\ProgramData\PurserWitness\witness.key*` and `state.json`, start it: a new key. Remove the old vkey from the list for new heads; old receipts it cosigned are then checked by Rekor, the TSA and OpenTimestamps alone. |
| You update the service or Node.js | Change the pinned version and SHA-256 in the installer by a reviewed pull request, then run it again: it keeps the data directory, the key and the state. |
| Back-ups | Back up `state.json` if you like; do not copy the key off the server unless the copy is encrypted. Losing the key costs a new vkey, nothing else. |

An administrator of the server can always take ownership of the key file: the ACL keeps other accounts and services
out, not the machine's administrators. Keep the administrators few.

## Docker (optional)

For a Linux node: [`witness-server/Dockerfile`](../../witness-server/Dockerfile) (base image pinned by digest, runs as
`node`, read-only root filesystem with the key and state on a volume, its run command in the file's header). Put Caddy
in front with the same [`Caddyfile`](../../witness-server/windows/Caddyfile) site block and the witness block.

## How Purser uses it

The publisher ([long-term-evidence.md](long-term-evidence.md)) appends each batch's digest to Purser's head log, signs the
log's checkpoint with the head log's key, and sends it to each listed witness's `add-checkpoint` with a consistency
proof from the size that witness last cosigned. The witness checks the log's signature and the proof, keeps the new
size, and answers with its cosignature, which Purser checks against the pinned vkey before keeping it. Verifiers pin the
same vkey (`--witnesses`), and the head log's (`PURSER_HEAD_LOG_VKEY`).

With the log's second key set (`PURSER_HEAD_LOG_PQ_KEY_FILE`), each checkpoint carries an ML-DSA-87 signature beside the
Ed25519 one, so a head still proves who signed it when Ed25519 can be forged. The witness does not know that line and
passes over it, as the format says. Verifiers pin the second vkey (`PURSER_HEAD_LOG_PQ_VKEY`) with the tree size it signs
from (`PURSER_HEAD_LOG_PQ_FROM`; `pq_from` in the publisher's `headlog.json`): from there on a head with one signature is
refused, and the publisher makes none. Heads from before verify as they did.
