# Asset register: one index (P01-001)

Every asset class, where its full list lives, and who owns it. The lists are kept where they are checked by tests;
this page joins them.

| Class | The list | Owner |
|---|---|---|
| Software (dependencies) | SBOM, `package-lock.json`, `worker/package-lock.json`, Cargo locks; CBOM `docs/security/cbom.cdx.json` | maintainer |
| Code we run (Workers) | `worker/wrangler.jsonc` (kit11, purser-try), `cloud/wrangler.jsonc` (purser-cloud), `cloud/wrangler.try.jsonc` (the pilot sandbox's D1) | maintainer |
| Data (tables) | [data-classification](data-classification.md), [data inventory](../privacy/data-inventory.md) | maintainer |
| Secrets and keys | [key-management](key-management.md), [key-custody](key-custody.md) | owner |
| Vendors and sub-processors | [third-parties](../compliance/third-parties.md) | owner |
| Accounts | GitHub (agamemnon-coder), Cloudflare (Workers, D1, domain), Airwallex sandbox, Alta testnet, Axiom (logs, EU), Google Cloud (KMS, when set up), npm (publishing), domain registrar | owner; each with a hardware-key second factor |
| APIs we expose | `openapi/purser.yaml`, `openapi/purser.public.yaml`; MCP tools in `cloud/src/claude/mcp.ts` | maintainer |
| APIs we call | Airwallex, Alta, Anthropic, Google KMS, ntfy, Axiom: [third-parties](../compliance/third-parties.md) | maintainer |
| Hardware | Purser OS nodes (appliance), Purser Key (firmware/), Solo 2 Hacker, YubiKeys | owner |
| Firmware | `firmware/` and `hardware/` with their locks; Purser OS image pins `appliance/pins/inputs.env` | maintainer |
| Payment rails | Airwallex sandbox (`src/airwallex/`), Alta testnet (`src/metal/`), x402 on Base Sepolia (`src/x402/`): test money only | owner |
| Domains and certificates | purseragent.com, app.purseragent.com, workers.dev hosts; Cloudflare-managed TLS | owner |

## Security events (P20-001)

Where each family of security events is raised, and where a person reads it. Cloud events go to the company's
security log (`GET /v1/security/events`, the console's Security events) and its alert targets; Sentinel's sensors score
layers on the posture page; the OS and the runner keep their own logs.

| Family | Raised by | Read in |
|---|---|---|
| `security`, `recovery`, `key`, `passkey`, `security_key`, `approval_key`, `identity`, `customer_key`, `sealed`, `person`, `keylog`, `console` | sign-in, keys, passkeys, recovery and the customer key; an encrypted value or file that does not open, or a plain one in its place, refused (`cloud/src/sealedFiles.ts`); people deactivated, reactivated or given another role (`cloud/src/people.ts`); the key log's revocation alarm (`cloud/src/keylog/revocations.ts`); the company's console pages set (`cloud/src/consolePages.ts`) (`cloud/src/`) | security events, alert targets |
| `approval`, `emergency_stop`, `guard`, `integrity`, `tamper`, `canary`, `audit` | the approval path, the emergency stop asked for, on and lifted, the execution guard, the audit chain and canaries (`cloud/src/engine/`, `src/policy/`) | security events, Sentinel runtime layer |
| `accountant_key`, `sealed_export`, `auditor_link` | an accountant's public key added, checked, not matching or removed; an export signed after it was sealed; an auditor's link opened, on the screen or as a file (`cloud/src/`) | security events |
| `webhook`, `alert`, `chat_hook`, `sink`, `evidence_sink`, `email`, `mail` | the company's outbound channels and inbound mail (`cloud/src/`) | security events |
| `export`, `digest`, `privacy`, `company`, `sandbox`, `pilot`, `starter_link`, `starter_key`, `supplier` | exports, the monthly report (`cloud/src/monthlyDigest.ts`), erasure, the company's life, the pilot sandbox, a new start link in place of the old one, supplier changes | security events |
| `ask`, `agent`, `upstream` | Ask Purser, an agent that now runs another model (`cloud/src/agentModels.ts`) and the MCP firewall's upstream servers | security events |
| `transparency`, `code_transparency`, `sentinel` | the key log, code transparency and Sentinel itself | security events, the posture page |
| Sentinel sensors: `advisories`, `ci`, `depth`, `evals`, `fraud`, `guards`, `os`, `runtime`, `scope`, `steward`, `transparency`, `zeroTrust` | `src/sentinel/sensors/` | the posture page (`GET /v1/security/posture`) |
| Purser OS | auditd rules, Guard, the boot check (`appliance/`) | the device's journal, its Status panel |
| Payment rails | Airwallex and Alta webhooks (HMAC verified, then the object read), x402 settlements | the runner's audit chain, the reconciliation |

`test/asset-register.test.ts` fails when a Worker config, a Sentinel sensor or an event family in the code is missing here.

Reviewed with each release; a new asset class is added here in the PR that introduces it.
