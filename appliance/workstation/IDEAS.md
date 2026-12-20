# Purser OS: what else a tech person would want

A long list, sorted by what it gives and what it costs, each judged against the rules the Workstation keeps: local
first, nothing outward without the PIN and the key, no money path through it, no third-party package in the signed
image without a reason. **Built** marks what is in the image now; the rest is a candidate.

## Seeing the machine

| Idea | What | Cost | Status |
| --- | --- | --- | --- |
| System monitor ("Pulse") | CPU per core, memory, swap, load, disks, network rx/tx, temperatures, battery, uptime, the heaviest processes; live graphs | S: `/proc`, `/sys`, no root | **Built** |
| Connections map | Every open socket of this machine: process, remote host, port, encrypted or not; the firewall's drops beside it | M: `ss`, the nft log; the guard's view, read-only | Built ("Net": sockets, processes, scope, plain text marked, listening and exposed ports, the Wi-Fi radar, the firewall's refusals of the last hour) |
| Journal viewer | `journalctl` by unit and priority, live, with the sealed journal's verify result | S | Built ("Journal": priority, unit, words, live; the sealed verify next) |
| Boot measurements | The TPM event log and PCRs as a timeline: what was measured at boot, what changed since the last boot | M: `tpm2_eventlog` | Partly built (Devices: systemd-analyze phases and the slowest units; the TPM event log next) |
| Update timeline | `bootc status` and the image history: which signed image is booted, which is staged, rollback in one press (gated) | S | Candidate |
| USB devices | USBGuard's devices and rules; allow one with the PIN and the key | S | Built (Devices: USBGuard's verdict per device, risky ones marked; allowing one stays purser-usb-enrol) |
| Power and battery | Wear, cycles, charge limit (ThinkPad `charge_control_end_threshold`), what drains | S | Built (Devices: charge, wear, cycles, charge limit, the draw) |

## Tools

| Idea | What | Cost | Status |
| --- | --- | --- | --- |
| Toolbox ("Forge") | Hashes (SHA-256, SHA3-512, BLAKE2b), base64 and hex, a JWT decoder that never verifies with a key it does not hold, UUID v4 and v7, Unix time, CIDR, password entropy; all local | S | **Built** |
| Post-quantum signer | Sign and verify a text or a file with ML-DSA-65, the key on this machine; see the signature's size beside Ed25519's | M | Built (in Forge: text; files next) |
| QR codes, offline | Make a QR code (a Wi-Fi network, a link, a TOTP set-up) without a web service | M: an encoder in code | Candidate |
| SSH and age keys | Make, list and back up SSH and age keys; the private halves sealed like Passwords | M | Candidate |
| Secure clipboard | History of the last 20 copies, secrets left out (a copy from Passwords never enters it), cleared at lock | M: needs the session's clipboard | Candidate |
| Screenshot and record | Region screenshots and screen recordings with a redaction brush before saving | M: GNOME's portal | Candidate |
| Scratchpad terminal | A terminal in the Purser palette | S | Built (Purser Terminal, purser-terminal: VTE, tabs, the Purser palette; Ptyxis is out of the image; its menu opens the commands cheat-sheet) |

## Work and focus

| Idea | What | Cost | Status |
| --- | --- | --- | --- |
| Stack | How it all hangs together, live: this workstation → GitHub → Cloudflare's Workers → D1; Workers' deployments, D1's size, the database's schema from the migrations (tables, references, tenant_id) | M | Built |
| 120 Hz and 4K | The app windows composited on the GPU, fractional scaling at the panel's resolution, variable refresh; animations timed by the clock; Pulse measures the frames painted | S | Built |
| Command centre widgets | The opening screen's widget, and more: the agents' last decisions, the pilot's verdict, the next approval | S | Partly built |
| Focus mode | Notifications held, the radios off, a timer; ends with a summary of what waited | S | Candidate |
| World clock | The team's and the partners' time zones (Amsterdam, Hamburg, Singapore for Airwallex) | S | Built (the opening screen: Amsterdam, London, New York, Singapore, Tokyo) |
| Local model | Brain and Ask offline with a local model (`purser-llm`, llama.cpp on the loopback, weights hash-pinned) | L | Built ("Local AI": Qwen3 4B, 8B, 14B, 30B-A3B pinned by commit and SHA-256; llama-server on 127.0.0.1 with no network; the advisor reads a scan every 6 h and proposes, signed ML-DSA-65) |
| Git and CI watcher | The repository's pull requests and CI on the desk, read-only, from GitHub's API with a read-only token | M | Built (Stack → GitHub: pull requests, a CI timeline, commits; read token, GET only) |

## Security you can see

| Idea | What | Cost | Status |
| --- | --- | --- | --- |
| Security scan ("Scan") | A scan of this machine like an antivirus suite's report: protections, network, devices, passwords, the guard, the session; scored, signed with ML-DSA-65, kept, printed as a PDF. No malware scanner in the image, and the report says so | M | Built |
| Malware scan | ClamAV in the image, its signatures fetched through the egress proxy, a scan of Downloads and removable media | M: an egress rule and the signature size | Candidate |
| Live threat map | The firewall's refused packets on the globe, by country of the address, red (X-591-049) | M | Partly built (Net and the command centre: the firewall's refusals per minute, by source and port; on the globe next) |
| Canary files | Decoy credentials whose reading raises the guard (exists: `honeyfile-read`); a page that shows them and their reads | S | Candidate |
| Kill switch | One press: radios off, the vault's relay stopped, the screen locked (each already a guard action) | S | Built (radios off, screen locked; the relay stop next) |
| Secure messages | End-to-end, post-quantum hybrid messages with other Purser OS machines (X-591-128) | XL | Open |

## Rejected, and why

| Idea | Why not |
| --- | --- |
| Face unlock (Howdy) | Not in Fedora; a third-party package in the signed image; spoofable. Fingerprint (fprintd) instead |
| An "uncensored" local model | No guard rails on the machine that holds the keys |
| Browser extensions store | The browser is hardened by policy; each extension is a new way in |
| Crypto-wallet app | Not Purser's: the rails are the Airwallex sandbox and the Alta testnet, test money only |
