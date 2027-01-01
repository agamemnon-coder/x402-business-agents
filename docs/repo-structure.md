# The repository's folders, and the structure review (X-591-089)

One line per top-level folder: what it holds and why it is a folder of its own. Reviewed 10 December 2026 by Claude (an
AI model) for the maintainer; brought up to date on 1 January 2027. `test/repo-structure.test.ts` fails when a
top-level folder is added or removed without this page, so the structure stays a decision.

| Folder | What it is |
|---|---|
| `docs` | Every page, record and evidence file the site and the README cite |
| `test` | Vitest suites, browser checks (`test/browser`), fakes of every partner (`test/fakes`) |
| `src` | The product: agents (`ap`), limits and approvals (`policy`, `passkey`), payments (`executors`, `payouts`, the rails), the books (`ledger`), and the site (`redesign`). Beside it, not in it: commands (`cli`), measurements (`evals`, `redteam`, `e2e`), one partner's runs (`airi`) and the film (`film`) |
| `appliance` | Purser OS: the image (mkosi), hardening, shell, workstation |
| `cloud` | Purser Cloud: the Worker, its engine, D1 migrations |
| `scripts` | Generators and checks run by npm scripts and CI |
| `hardware` | The Purser Key firmware ports (Cardputer, Solo 2) |
| `verified` | The Rust guard core and its WebAssembly and zk builds |
| `packages` | The npm packages pq-scan and pq-webauthn |
| `formal` | TLA+ models and Dafny proofs |
| `.github` | Workflows, the AI review's instructions, templates |
| `node-linux` | The notary node and PQ key host for a Linux machine |
| `fuzz` | Coverage-guided fuzz targets |
| `fixtures` | Sample invoices and documents the demos and tests read |
| `worker` | The site Worker (kit11): pages, relay, Airwallex gateways |
| `notary` | The notary service that co-signs payment terms |
| `pq-authenticator` | The browser extension holding the ML-DSA passkey leg |
| `stark` | STARK proof of the limit check (Rust) |
| `security` | Security policies read by code (allow lists, model policy) |
| `sdk` | The Python and the TypeScript client |
| `mpctls` | MPC-TLS proof of a bank answer (Rust, experimental) |
| `examples` | Example apps built on Purser |
| `LICENSES` | REUSE licence texts |
| `integrations` | The n8n node |
| `infra` | The Azure sandbox: templates, deployment and setup ([azure.md](azure.md)) |
| `witness-server` | The key-log cosigning witness |
| `ops` | Go-live scripts for the owner's machines |
| `contracts` | Solidity contracts and their ABIs (testnet) |
| `wasm` | ML-DSA compiled to WebAssembly (libcrux) |
| `plugins` | The Claude Code plugin |
| `.claude` | Agents and skills for Claude Code in this repository |
| `apps` | The iOS approve kit (Swift package, unbuilt app) |
| `.semgrep` | Semgrep rules |
| `openapi` | The Purser Cloud API description |
| `policy` | The OPA policy mirror of the engine's rules |
| `.devcontainer` | The development container |
| `skills` | The purser-spend skill |
| `.zap` | OWASP ZAP rules |
| `.claude-plugin` | The plugin marketplace entry |

**Review outcome:** no folder is dead. Three are small enough to merge later without loss: `skills` into `plugins`,
`policy` into `security`, `.claude-plugin` stays where the marketplace looks for it. [`mpctls`](../mpctls/README.md) and
[`stark`](../stark/README.md) are research beside the product; each says so on its first line. Not moved now: moves break links in records that cite paths.
