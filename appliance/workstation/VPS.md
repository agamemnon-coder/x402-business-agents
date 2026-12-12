# Purser VPS

The owner's servers at Contabo (for example a Windows VPS), seen and run from the Workstation.

| What | How | Code |
| --- | --- | --- |
| Off until turned on | `contabo.enabled` in the settings is false by default; only then may the desk reach `auth.contabo.com` and `api.contabo.com` (the egress allowlist names both, nothing else) | `src/config.ts`, `src/live.ts` |
| Credentials sealed | The four values from Contabo's Customer Control Panel (client id and secret, API user and password) are sealed together to the TPM as the credential `purser-contabo` and given to the desk by systemd; the UI clears its fields and never shows them again | `ui/vps.js`, `purser-desk.service` |
| Seeing is free | Servers (status, region, size, address, OS) and their snapshots are read with a token kept in memory only | `src/vps.ts` (`contabo`) |
| Acting asks | Start, shut down, restart and a new snapshot ask for the PIN and the key on the secure screen; the server id and action are checked again in the gate | `src/actions.ts`, `src/gated.ts`, `bin/purser-gated.ts` |
| Remote desktop | For a Windows server the app writes an `.rdp` file with the address and the user only: Windows asks for the password; keep RDP behind Contabo's firewall or a VPN | `src/vps.ts` (`rdpFile`) |

Tests: `test/vps-contabo.test.ts` (a fake Contabo; no network), `test/purser-os-workstation.test.ts`.
