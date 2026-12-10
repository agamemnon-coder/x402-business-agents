# Asset register: one index (P01-001)

Every asset class, where its full list lives, and who owns it. The lists are kept where they are checked by tests;
this page joins them.

| Class | The list | Owner |
|---|---|---|
| Software (dependencies) | SBOM, `package-lock.json`, `worker/package-lock.json`, Cargo locks; CBOM `docs/security/cbom.cdx.json` | maintainer |
| Code we run (Workers) | `worker/wrangler.jsonc` (kit11, purser-try), `cloud/wrangler.jsonc` (purser-cloud) | maintainer |
| Data (tables) | [data-classification](data-classification.md), [data inventory](../privacy/data-inventory.md) | maintainer |
| Secrets and keys | [key-management](key-management.md), [key-custody](key-custody.md) | owner |
| Vendors and sub-processors | [third-parties](../compliance/third-parties.md) | owner |
| Accounts | GitHub (agamemnon-coder), Cloudflare (Workers, D1, domain), Airwallex sandbox, Alta testnet, Axiom (logs, EU), Google Cloud (KMS, when set up), npm (publishing), domain registrar | owner; each with a hardware-key second factor |
| APIs we expose | `openapi/purser.yaml`, `openapi/purser.public.yaml`; MCP tools in `cloud/src/claude/mcp.ts` | maintainer |
| APIs we call | Airwallex, Alta, Anthropic, Google KMS, ntfy, Axiom: [third-parties](../compliance/third-parties.md) | maintainer |
| Hardware | Purser OS nodes (appliance), Purser Key (firmware/), Solo 2 Hacker, YubiKeys | owner |
| Firmware | `firmware/` and `hardware/` with their locks; Purser OS image pins `appliance/pins/inputs.env` | maintainer |
| Domains and certificates | purseragent.com, app.purseragent.com, workers.dev hosts; Cloudflare-managed TLS | owner |

Reviewed with each release; a new asset class is added here in the PR that introduces it.
