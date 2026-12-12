# Offline, from a terminal

What works with no network, from a clone of the repository (`npm ci` once while online), and on the Workstation.

## On any machine with the clone

| Command | What it does |
| --- | --- |
| `npm run os:preview` | Purser OS's apps in your browser at `http://127.0.0.1:8470/`, on the sample machine (made-up data, every page says so); nothing is sent, no key is read |
| `npm run verify-all` | Re-checks every committed proof: signatures, receipts, bundles, the audit log (writes `docs/evidence/verification-<date>.*`) |
| `npm run zero-trust` | 55 attacks on the money path, through 6 layers; says how many were stopped |
| `npm run pilot:acceptance` | The pilot's acceptance tests A1 to A7 on test money; rewrites `docs/pilot/acceptance-record.json` |
| `npm run verify-approval` | Checks the CFO's passkey signature of the 7 November sandbox approval: what it proves and what it does not |
| `npm run eval:adversarial-v17` | The latest hostile-invoice evaluation against the parser and the checks |
| `npx vitest run test/purser-os` | Purser OS's own tests (about 600) |
| `npm test` | Every test; partners are faked, nothing goes online |

`npm run demo:all` and `npm run fraud` are not offline: the demo starts with a sandbox run (`npm run s1:raise`).

## On the Workstation

| Command | What it does |
| --- | --- |
| `/usr/libexec/purser/purser-app scan` (or the Scan app) | The security scan; saved under `~/.local/share/purser/scans`, signed |
| `/usr/libexec/purser/purser-app net` (or `devices`, `pulse`, `journal`, `stack`) | The apps in their own windows |
| `run0 purser-usb-enrol` | Enrol one USB device for USBGuard (PIN and key) |
| `run0 purser-integrity check` | Compare the system files with the AIDE baseline |
| `run0 purser-seal check` | Check the tamper seal against the TPM's measurements |
| `journalctl -k -g '^filter_IN_'` | The firewall's refusals, raw |
| `usbguard list-devices` | USBGuard's verdict on each device (the desktop group may list, nothing more) |
