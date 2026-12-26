# Purser VPS

The owner's servers at Contabo (for example a Windows VPS), seen and run from the Workstation.

| What | How | Code |
| --- | --- | --- |
| Off until turned on | `contabo.enabled` in the settings is false by default; only then may the desk reach `auth.contabo.com` and `api.contabo.com` (the egress allowlist names both, nothing else) | `src/config.ts`, `src/live.ts` |
| Credentials sealed | The four values from Contabo's Customer Control Panel (client id and secret, API user and password) are sealed together to the TPM as the credential `purser-contabo` and given to the desk by systemd; the UI clears its fields and never shows them again | `ui/vps.js`, `purser-desk.service` |
| Seeing is free | Servers (status, region, size, address, OS) and their snapshots are read with a token kept in memory only | `src/vps.ts` (`contabo`) |
| Acting asks | Start, shut down, restart and a new snapshot ask for the PIN and the key on the secure screen; the server id and action are checked again in the gate | `src/actions.ts`, `src/gated.ts`, `bin/purser-gated.ts` |
| Remote desktop | For a Windows server the app writes an `.rdp` file with the address and the user only: Windows asks for the password. The window shares nothing of this laptop (clipboard, folders, printers, smart cards, passkeys, cameras, USB: each is written as off); the clipboard can be asked for, in a file of its own that says so in its name (delete it after use); keep it open to your own address only (next row) | `src/vps.ts` (`rdpFile`) |
| Open to one address | "Only from this address" sets one rule for port 3389 in Contabo's own firewall, for one public IPv4 address, after the PIN and key; 3389 goes out of every other rule and the other ports stay as they are. First the app shows who may reach it now and the way back. Refused, and nothing changed: a range, every address, an address of your own network, no active firewall (Contabo's paid add-on), one shared with another server, a rule that opens 3389 in a range with other ports, rules that changed since they were shown, an answer that does not read. You type your address; Purser does not look it up | `src/vpsFirewall.ts` |

Tests: `test/vps-contabo.test.ts` (a fake Contabo; no network), `test/purser-os-workstation.test.ts`.
