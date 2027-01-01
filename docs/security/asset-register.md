# Asset register: one index (P01-001)

Every asset class, where its full list lives, and who owns it. The lists are kept where they are checked by tests;
this page joins them.

| Class | The list | Owner |
|---|---|---|
| Software (dependencies) | SBOM, `package-lock.json`, `worker/package-lock.json`, Cargo locks; CBOM `docs/security/cbom.cdx.json` | maintainer |
| Code we run (Workers) | `worker/wrangler.jsonc` (kit11, purser-try), `worker/wrangler.gateway.jsonc` (purser-gateway, the bank gateway in a Worker of its own; used once a Purser Cloud binds to it), `cloud/wrangler.jsonc` (purser-cloud), `cloud/wrangler.try.jsonc` (the pilot sandbox's D1) | maintainer |
| Data (tables) | [data-classification](data-classification.md), [data inventory](../privacy/data-inventory.md) | maintainer |
| Secrets and keys | [key-management](key-management.md), [key-custody](key-custody.md) | owner |
| Vendors and sub-processors | [third-parties](../compliance/third-parties.md) | owner |
| Accounts | GitHub (agamemnon-coder), Cloudflare (Workers, D1, domain), Airwallex sandbox, Alta testnet, Axiom (logs, EU), Google Cloud (KMS, when set up), npm (publishing), domain registrar | owner; the rule is a hardware-key second factor on each, confirmed in the quarterly [access review](access-recertification.md) |
| APIs we expose | `openapi/purser.yaml`, `openapi/purser.public.yaml`; MCP tools in `cloud/src/claude/mcp.ts` | maintainer |
| APIs we call | Airwallex, Alta, Anthropic, Google KMS, ntfy, Axiom: [third-parties](../compliance/third-parties.md) | maintainer |
| Hardware | Purser OS nodes (appliance), Purser Key (firmware/), Solo 2 Hacker, YubiKeys | owner |
| Firmware | `firmware/` and `hardware/` with their locks; Purser OS image pins `appliance/pins/inputs.env` | maintainer |
| Payment rails | Airwallex sandbox (`src/airwallex/`), Alta testnet (`src/metal/`), x402 on Base Sepolia (`src/x402/`): test money only | owner |
| Domains and certificates | purseragent.com, app.purseragent.com, workers.dev hosts; Cloudflare-managed TLS | owner |

## What each Worker is connected to (24 December 2026)

Every store, queue, service and limit a deployed Worker can reach, by the name its code uses. A binding that is in a
Worker's config and not here, or here and gone from the config, fails `test/asset-register.test.ts`.

| Worker | Binding | What it is | Holds a company's or a person's data |
|---|---|---|---|
| `purser-cloud` | `DB` | D1 database `purser-cloud`; the documents and e-mails are in it too (there is no R2 bucket) | yes |
| `purser-cloud` | `ENGINE` | Durable Object `CompanyEngine`: one company's ledger and documents each | yes |
| `purser-cloud` | `AWX_GATEWAY` | the entrypoint `AwxGateway` of `kit11`: the Airwallex sandbox | passes through |
| `purser-cloud` | `PILOT_INBOX` | the entrypoint `PilotInbox` of `kit11`: who asked for a pilot, for the platform's own page | passes through |
| `purser-cloud` | `INBOX_QUEUE` | the queue `purser-cloud-inbox`, and `purser-cloud-inbox-dlq` for what failed eight times: a mail's id, never its text; and, once subscribed, what became of a mail Purser sent, with its address and subject, read and dropped (`cloud/src/mailEvents.ts`) | ids, and an address in passing |
| `purser-cloud` | `ALERT_EMAIL` | Cloudflare's e-mail sending: Purser's own mails to a company's people, only as `notices@purseragent.com` | passes through |
| `purser-cloud` | `EDGE_LIMIT` | a rate limit | no |
| `purser-try` | `DB` | D1 database `purser-try` | made-up companies, and what a visitor brings |
| `purser-try` | `ENGINE` | Durable Object `CompanyEngine` | the same |
| `purser-try` | `AWX_GATEWAY`, `AWX_FX`, `AWX_READ`, `AWX_CARDS` | the entrypoints `AwxGateway`, `AwxFx`, `AwxRead` and `AwxCards` of `kit11`: the Airwallex sandbox | passes through |
| `purser-try` | `SITE` | the Worker `kit11` | passes through |
| `purser-try` | `EDGE_LIMIT` | a rate limit | no |
| `kit11` | `RELAY` | Durable Object `RelayObject`: the site's desks, pilot requests and the company's record | yes |
| `kit11` | `TRY_ENGINE` | the Worker `purser-try` | passes through |
| `kit11` | `PILOT_EMAIL` | Cloudflare's e-mail sending: notices to the owner | yes |
| `kit11` | `AWX_GATEWAY_LIMIT`, `EDGE_LIMIT_PILOT`, `EDGE_LIMIT_SIGNIN`, `EDGE_LIMIT_TRY`, `EDGE_LIMIT_WEBHOOK`, `EDGE_LIMIT_X402`, `EDGE_LIMIT_MARKDOWN` | rate limits | no |
| `purser-gateway` | `MEMORY` | Durable Object `GatewayMemory`: which request ids, approval keys, day sums and checkpoints the bank gateway has seen | yes |
| `purser-gateway` | `OLD_PROOFS` | the entrypoint `AwxProofMemory` of `kit11`: the same from before the move, read only | passes through |
| `purser-gateway` | `AWX_GATEWAY_LIMIT` | a rate limit | no |

## Security events (P20-001)

Where each family of security events is raised, and where a person reads it. Cloud events go to the company's
security log (`GET /v1/security/events`, the console's Security events) and its alert targets; Sentinel's sensors score
layers on the posture page; the OS and the runner keep their own logs.

| Family | Raised by | Read in |
|---|---|---|
| `security`, `recovery`, `session`, `key`, `passkey`, `security_key`, `approval_key`, `identity`, `customer_key`, `sealed`, `person`, `cfo`, `keylog`, `approval_log`, `console` | sign-in, keys, passkeys, recovery and the customer key; an encrypted value or file that does not open, or a plain one in its place, refused (`cloud/src/sealedFiles.ts`); people deactivated, reactivated or given another role (`cloud/src/people.ts`); the CFO's place asked for, waited out or refused (`cloud/src/cfoGone.ts`, `cloud/src/cfoStop.ts`); the key log's revocation alarm (`cloud/src/keylog/revocations.ts`); the approval log's alarm, when the log does not add up or holds an approval without a right signature (`cloud/src/approvallog/setup.ts`); the company's console pages set (`cloud/src/consolePages.ts`) (`cloud/src/`) | security events, alert targets |
| `approval`, `emergency_stop`, `guard`, `integrity`, `tamper`, `canary`, `audit` | the approval path, the emergency stop asked for, on and lifted, the execution guard, the audit chain and canaries (`cloud/src/engine/`, `src/policy/`) | security events, Sentinel runtime layer |
| `decoy` | a network that was given pages of the decoys in an hour, and how many; or that tried a login phrase from one (`cloud/src/decoyBook.ts`, `worker/src/decoyDesk.ts`; made in `src/decoys/`, off unless switched on) | the platform's security log and the site's; no alarm |
| `webhook`, `alert`, `chat_hook`, `sink`, `evidence_sink`, `email`, `mail` | the company's outbound channels and inbound mail (`cloud/src/`) | security events |
| `key_check` | that somebody in a call was asked for their key, and how it ended: given, "that is not me" (every owner and the CFO are told), or none came (`cloud/src/askKey.ts`); ids of two people, never the digits | the company's security log; the webhook for "not me" |
| `question` | that a person said a supplier's later invoice is another bill, or that no other corrected one is coming (`cloud/src/questions.ts`); ids of invoices only | the company's security log; no alarm |
| `books` | a company's books in the cloud that its engine's feed refuses, that were changed, or that the platform put right (`cloud/src/engine/feedAlarm.ts`, `cloud/src/engine/booksRepair.ts`) | security events |
| `payments` | a payment the bank gateway stopped because the company's signed record is older than the one it saw, or that record accepted after a restore (`cloud/src/gatewayRecord.ts`) | security events |
| `export`, `records`, `digest`, `privacy`, `company`, `sandbox`, `pilot`, `starter_link`, `starter_key`, `supplier`, `service` | exports, one file with a period's proof (`records`), the monthly report (`cloud/src/monthlyDigest.ts`), erasure, the company's life, the pilot sandbox, a new start link in place of the old one, supplier changes, a change announced in who processes the data (`service`, `cloud/src/announcedTold.ts`) | security events |
| `ask`, `agent`, `upstream` | Ask Purser, an agent that now runs another model (`cloud/src/agentModels.ts`) and the MCP firewall's upstream servers | security events |
| `transparency`, `code_transparency`, `sentinel` | the key log, code transparency and Sentinel itself | security events, the posture page |
| `platform` | what Purser's own admin asked for on a company that loosens something: that it waits, started, was stopped or was not made (`cloud/src/platformActs.ts`) | security events |
| `admin` | what the platform's operator did, and how far a planned change of this cloud's own sealing keys is (`cloud/src/securityAudit.ts`, `cloud/src/sealingChange.ts`) | the platform's own security log |
| Sentinel sensors: `advisories`, `ci`, `depth`, `evals`, `fraud`, `guards`, `os`, `runtime`, `scope`, `steward`, `transparency`, `zeroTrust` | `src/sentinel/sensors/` | the posture page (`GET /v1/security/posture`) |
| Purser OS | auditd rules, Guard, the boot check (`appliance/`) | the device's journal, its Status panel |
| Payment rails | Airwallex and Alta webhooks (HMAC verified, then the object read), x402 settlements | the runner's audit chain, the reconciliation |

`test/asset-register.test.ts` fails when a Worker config, a binding of a Worker, a Sentinel sensor or an event family in the code is missing here.

Reviewed with each release; a new asset class is added here in the PR that introduces it.
