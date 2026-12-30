# The repository's folders, and the structure review (X-591-089)

One line per top-level folder: what it holds and why it is a folder of its own. Reviewed 10 December 2026 by Claude (an
AI model) for the maintainer; file counts are `git ls-files` at that commit. `test/repo-structure.test.ts` fails when a
top-level folder is added or removed without this page, so the structure stays a decision.

| Folder | Files | What it is |
|---|---|---|
| `docs` | 2227 | Every page, record and evidence file the site and the README cite |
| `test` | 1734 | Vitest suites, browser checks (`test/browser`), fakes of every partner (`test/fakes`) |
| `src` | 1488 | The runner: agents, policy, executors, rails, passkeys, ledger, site pages |
| `appliance` | 578 | Purser OS: the image (mkosi), hardening, shell, workstation |
| `cloud` | 273 | Purser Cloud: the Worker, its engine, D1 migrations |
| `scripts` | 148 | Generators and checks run by npm scripts and CI |
| `hardware` | 85 | The Purser Key firmware ports (Cardputer, Solo 2) |
| `verified` | 56 | The Rust guard core and its WebAssembly and zk builds |
| `packages` | 53 | Published npm packages (pq-scan) |
| `formal` | 52 | TLA+ models and Dafny proofs |
| `.github` | 52 | Workflows, the AI review's instructions, templates |
| `node-linux` | 50 | The notary node and PQ key host for a Linux machine |
| `fuzz` | 40 | Coverage-guided fuzz targets |
| `fixtures` | 37 | Sample invoices and documents the demos and tests read |
| `worker` | 33 | The site Worker (kit11): pages, relay, Airwallex gateways |
| `notary` | 32 | The notary service that co-signs payment terms |
| `pq-authenticator` | 22 | The browser extension holding the ML-DSA passkey leg |
| `stark` | 21 | STARK proof of the limit check (Rust) |
| `security` | 19 | Security policies read by code (allow lists, model policy) |
| `sdk` | 18 | The Python client |
| `mpctls` | 18 | MPC-TLS proof of a bank answer (Rust, experimental) |
| `examples` | 12 | Example apps built on Purser |
| `LICENSES` | 12 | REUSE licence texts |
| `integrations` | 11 | The n8n node |
| `infra` | 12 | The Azure sandbox: templates, deployment and setup ([azure.md](azure.md)) |
| `witness-server` | 10 | The key-log cosigning witness |
| `ops` | 8 | Go-live scripts for the owner's machines |
| `contracts` | 7 | Solidity contracts and their ABIs (testnet) |
| `wasm` | 6 | ML-DSA compiled to WebAssembly (libcrux) |
| `plugins` | 5 | The Claude Code plugin |
| `.claude` | 5 | Agents and skills for Claude Code in this repository |
| `apps` | 4 | The iOS approve kit (Swift package, unbuilt app) |
| `.semgrep` | 4 | Semgrep rules |
| `openapi` | 3 | The Purser Cloud API description |
| `policy` | 2 | The OPA policy mirror of the engine's rules |
| `.devcontainer` | 2 | The development container |
| `skills` | 1 | The purser-spend skill |
| `.zap` | 1 | OWASP ZAP rules |
| `.claude-plugin` | 1 | The plugin marketplace entry |

**Review outcome:** no folder is dead. Three are small enough to merge later without loss: `skills` into `plugins`,
`policy` into `security`, `.claude-plugin` stays where the marketplace looks for it. `mpctls` and `stark` are
experimental (no README yet says so: a follow-up). Not moved now: moves break links in records that cite paths.
