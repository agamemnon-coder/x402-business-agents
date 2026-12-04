<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Key management policy

**How Purser makes, keeps, uses, rotates and destroys its keys and other secrets, following NIST SP 800-57's life cycle.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![The key life cycle of NIST SP 800-57 Part 1, Rev. 5](https://img.shields.io/badge/life_cycle-NIST_SP_800--57_Part_1%2C_Rev._5-5996f9?style=flat-square&labelColor=1f2937)](#key-management-policy)&nbsp;[![test/key-management-policy.test.ts fails when the code reads a secret this page does not list](https://img.shields.io/badge/every_secret_the_code_reads-listed%2C_or_the_test_fails-10b981?style=flat-square&labelColor=1f2937)](../../test/key-management-policy.test.ts)&nbsp;[![A company's API keys: Purser stores only their SHA-256](https://img.shields.io/badge/API_keys-stored_as_SHA--256_only-0ea5e9?style=flat-square&labelColor=1f2937)](#roles)&nbsp;[![No agent ever sets, reads back or rotates a secret](https://img.shields.io/badge/an_agent-never_sets_or_reads_a_secret-f43f5e?style=flat-square&labelColor=1f2937)](#roles)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-f59e0b?style=flat-square&labelColor=1f2937)](../../README.md#built-with)

[Roles](#roles) · [Generation](#generation) · [Storage](#storage-and-distribution) · [Use](#use) · [Rotation](#rotation) · [Compromise](#compromise) · [Destruction](#destruction) · [Algorithms](#algorithms) · [Inventory](#inventory)

</div>

How Purser makes, keeps, uses, rotates and destroys its cryptographic keys and other secrets. It follows the key life cycle of **NIST SP 800-57 Part 1** (Rev. 5, Recommendation for Key Management): pre-operational (generation, registration), operational (storage, distribution, use), post-operational (rotation, revocation) and destruction. ASVS 4.0.3 V1.6.1 (`docs/security/asvs-l2.md`). Written on 20 November 2026 by Claude (an AI model) for the maintainer; `test/key-management-policy.test.ts` fails when the code reads a secret this page does not list.

Purser moves test money only (the Airwallex sandbox, Alta testnet). This policy is written for that, and says where a deployment with real money must do more.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> PreOperational: generation, registration
  PreOperational --> Operational: storage, distribution
  Operational --> Operational: use
  Operational --> PostOperational: rotation, or expiry
  Operational --> Compromised: a suspected leak
  Compromised --> PostOperational: revoked first, investigated after
  PostOperational --> Destroyed: deleted; a row keeps the hash and dates
  Destroyed --> [*]
```

## Roles

- **Key owner: the maintainer** (the repository's owner, `.github/CODEOWNERS`). Makes, sets, rotates and deletes every Worker secret and every key of the runner. No agent ever sets, reads back or rotates a secret (`docs/security/owner-actions.md`).
- **Platform admins**: each holds their own named, scoped admin key (`ADMIN_KEYS`), at most 90 days long, and is its only holder (`docs/runbook.md`, Platform admin keys).
- **A company's owners**: hold their company's API keys and connector tokens, which they make and revoke in Purser Cloud (Settings, API keys). Purser stores only a key's SHA-256.
- **Each person**: their passkey's private key, which never leaves their device; Purser holds the public key only.

## Generation

- Random secrets come from a cryptographically secure generator only: `crypto.getRandomValues` (Workers, `cloud/src/crypto.ts` `randomToken`) or `openssl rand` / `node -e "crypto.randomBytes"` on the owner's computer. At least 256 bits for a symmetric key or a bearer secret.
- Asymmetric keys are made with WebCrypto or the platform's own tool: ECDSA P-256 (passkeys, made by the authenticator), Ed25519 (the platform's binding key), VAPID P-256 (web push).
- Partner credentials (Airwallex, Anthropic, Twilio, Resend, Cloudflare, ERPs) are made in the partner's own console, with the least scope the partner offers.

## Storage and distribution

- **Workers**: Worker secrets only (`npx wrangler secret put NAME -c <config>`), encrypted at rest by Cloudflare and write-only. Never in a `wrangler*.jsonc`, a `vars` entry, the repository, a log line or a chat (`cloud/wrangler.jsonc` header).
- **Runner**: the owner's environment or a `.env` file outside git (`.gitignore`), read once at start; key files under `KIT11_KEYS_DIR`, mode 0600. A deployment with real money moves them to the OS keychain or a secret manager (ASVS V1.6.2, V6.4.1: open).
- **In the database**: API keys, admin keys and enrolment secrets as SHA-256 only; partner OAuth tokens sealed with AES-256-GCM under `OAUTH_TOKEN_KEY`, bound to their company, provider and field (`cloud/src/sealed.ts`); since 30 November the webhook signing secret, alert targets and chat hooks' URLs too, under the same key, bound to their table, column, company and row (`cloud/src/sealedFields.ts`). Since the security review of 30 November each value is sealed as `v2.<key id>.<iv>.<ciphertext>` under a subkey per purpose (HKDF-SHA256 over `OAUTH_TOKEN_KEY`, info `purpose:oauth` or `purpose:fields`): tokens and fields never share an AES key, and the key id (derived, 8 characters) names which secret sealed a value without telling anything of it. Values sealed before (`v1.…`, the raw key) are still read, and sealed again by the daily job.
- A secret is handed over only through the tool that stores it (the wrangler prompt, the console's one-time display), never by e-mail or chat. gitleaks runs in CI (`.github/workflows/ci.yml`).

## Use

- One key, one purpose: the session key signs sessions, step-up proofs, access tokens and export links under distinct prefixes and labels (`pcs.`, `pca.`, `access:`), never data; the sealing key only seals; a webhook secret only checks its own webhook.
- Every check of a secret is constant time (`cloud/src/crypto.ts` `sameString`). No secret is logged: the log and the security log drop any field named like one (`src/lib/securityEvents.ts` `cleanDetail`).

## Rotation

Each key's crypto-period is in the inventory below. Rotating:

- **Worker secret**: `wrangler secret put` the new value; the Worker picks it up on its next request. The session key's rotation ends every session (people sign in again); the sealing key is rotated with a previous key, below.
- **API key, admin key, connector token**: make the new one, switch to it, revoke the old. A key warns 14 and 3 days before it expires (`cloud/src/keyExpiry.ts`).
- **Partner credential**: make the new one at the partner, set it, then delete the old one there.
- **Sealing key** (`OAUTH_TOKEN_KEY`, rotatable since 30 November): never only replaced, or what it sealed no longer opens (each such value is then a `sealed.unopenable` security event of its company and an error line `sealed_value_unopenable`, and is not used; it is never skipped silently). Make a new key (`openssl rand -base64 32`); set the old value as `OAUTH_TOKEN_KEY_PREVIOUS` (it only opens, never seals) and the new one as `OAUTH_TOKEN_KEY`; the daily job seals every value (tokens, webhook secrets, alert targets, chat hooks) again under the new key and logs `sealed_values_resealed` with `left` and `unopenable`; when both are 0, delete `OAUTH_TOKEN_KEY_PREVIOUS`. Step by step in `docs/runbook.md` ("A leaked key, session or admin token"). Tested with made-up keys (`test/cloud-seal-rotation.test.ts`); not yet exercised on a deployment.
- **Audit checkpoint secret** (`PURSER_CLOUD_CHECKPOINT_KEY`, since 30 November): never only replaced, or every company's engine refuses payments, loosening policy changes and key enrolments (`audit_checkpoint_mismatch`: its checkpoints are signed by the old key). Set the old value as `PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS` and the new one as `PURSER_CLOUD_CHECKPOINT_KEY` together; at each company engine's next start the old key signs a checkpoint that hands the company's chain to the new key (`cloud/src/engine/checkpoints.ts`), and `GET /v1/engine` shows the new `audit_checkpoints.key_id`. Delete `PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS` once every company's engine has started since; a company not started by then is refused until it is, with the previous secret set again.

## Compromise

On a suspected leak, the key is revoked first and investigated after (`docs/runbook.md`, "A key leaked"): revoke or delete at the source, set a new value, check the security log for its use (`GET /v1/admin/security-log`), and tell the people affected. A leaked session key: rotate it (every session ends). A leaked sealing key: rotate it as above, reconnect the partner accounts and have the owners set their webhooks again (new signing secrets). A leaked audit checkpoint secret: rotate it as above (the old key then signs nothing that verifies), and treat any company whose ledger may have been written while it leaked as one whose checkpoints prove nothing for that time. A lost one: every company's engine refuses until its checkpoints start afresh; for each company, after a person has checked its ledger, set its row in the D1 table `engine_checkpoint_anchors` to `n = 0` (its stored checkpoints are then dropped and the first new one is signed over the ledger as it stands).

## Destruction

- A revoked or expired key's row keeps its hash and dates for the audit trail; the secret itself was never stored.
- A deleted Worker secret is gone from Cloudflare (`wrangler secret delete`). A runner key is deleted from `.env` and the keychain, and a key file is overwritten and removed.
- A closed company's sealed tokens are deleted with its records at the end of its retention (`cloud/src/privacy.ts`).

## Algorithms

SHA-256 (hashes of keys, documents, chains), HMAC-SHA256 (sessions, webhooks, export links), ECDSA P-256 / ES256 (passkeys, web push), Ed25519 (the platform's binding signature, signed audit checkpoints), HKDF-SHA256 (each company's checkpoint key from the cloud's checkpoint secret; the sealing key's subkeys per purpose and its key id), AES-256-GCM (sealed tokens and fields). All from WebCrypto or Node's crypto; no algorithm of Purser's own. A change of algorithm is a new key version, never an in-place edit (ASVS V6.2.4 is open for the signed records).

## Inventory

Every secret the code reads. Crypto-period: the longest a value is used before it is replaced. "Public" marks the public half of a pair, listed so the pair is managed together.

### Purser Cloud (`purser-cloud`, `purser-try`; Worker secrets)

| Name | Purpose | Where it lives | Owner | Crypto-period |
|---|---|---|---|---|
| `SESSION_SECRET` | HMAC-SHA256 key for session tokens, step-up proofs, connector access tokens and export links | Worker secret | maintainer | 1 year; at once on suspicion (ends every session) |
| `ADMIN_KEYS` | The platform admin keys' ids, scopes, expiries and SHA-256 hashes (never a key) | Worker secret | maintainer; each key its holder | each key 90 days at most |
| `ADMIN_TOKEN_SHA256` | The legacy shared admin token's hash, to be deleted once `ADMIN_KEYS` is set | Worker secret | maintainer | retire now (owner action) |
| `OAUTH_TOKEN_KEY` | AES-256-GCM key sealing partner OAuth tokens and, since 30 November, the webhook signing secret, alert targets and chat hooks (without it none of those is stored); each purpose under its own HKDF subkey, each value naming its key id | Worker secret | maintainer | 1 year, by `OAUTH_TOKEN_KEY_PREVIOUS` and re-sealing (Rotation) |
| `OAUTH_TOKEN_KEY_PREVIOUS` | The sealing key before a rotation, set only during one: it opens what it sealed and seals nothing; the daily job seals everything again under `OAUTH_TOKEN_KEY` | Worker secret | maintainer | removed once the daily job logs `left` 0 |
| `AIRWALLEX_OAUTH_CLIENT_SECRET` | Airwallex OAuth client secret (Connect Airwallex) | Worker secret | maintainer | 1 year, or as Airwallex requires |
| `MONEYBIRD_OAUTH_CLIENT_SECRET` | Moneybird OAuth client secret (Connect Moneybird) | Worker secret | maintainer | 1 year |
| `AIRWALLEX_PARTNER_WEBHOOK_SECRET` | Checks Airwallex platform webhooks' signatures | Worker secret | maintainer | 1 year, with Airwallex |
| `RESEND_API_KEY` | Sends approval alerts by e-mail | Worker secret | maintainer | 1 year |
| `TWILIO_AUTH_TOKEN` | Sends approval alerts by WhatsApp | Worker secret | maintainer | 1 year |
| `KIT11_ANTHROPIC_API_KEY` | Claude in the engine (capped spend), also the runner's | Worker secret; runner environment | maintainer | 90 days |
| `TRY_BOTCHECK_SECRET` | Signs the hands-on demo's bot-check answers | Worker secret | maintainer | 1 year |
| `TURNSTILE_SECRET` | Cloudflare Turnstile server secret for public starts | Worker secret | maintainer | 1 year |
| `XERO_OAUTH_CLIENT_SECRET` | Xero OAuth client secret (Connect Xero, per company) | Worker secret | maintainer | 1 year, or as Xero requires |
| `QUICKBOOKS_OAUTH_CLIENT_SECRET` | QuickBooks Online OAuth client secret | Worker secret | maintainer | 1 year, or as Intuit requires |
| `EXACT_OAUTH_CLIENT_SECRET` | Exact Online OAuth client secret | Worker secret | maintainer | 1 year |
| `OIDC_GOOGLE_CLIENT_SECRET` | Sign in with Google: the OAuth client secret | Worker secret | maintainer | 1 year |
| `OIDC_MICROSOFT_CLIENT_SECRET` | Sign in with Microsoft: the client secret | Worker secret | maintainer | at most 2 years (Microsoft's limit) |
| `OIDC_APPLE_PRIVATE_KEY` | Sign in with Apple: the private key (.p8) that signs the client-secret JWT | Worker secret | maintainer | 1 year, by a new key at Apple |
| `PASS_KEY_PEM` | Apple Wallet passes: the private key of the company's Pass Type ID certificate, which signs each agent card's pass (cloud/src/walletPass.ts); with `PASS_CERT_PEM`, `PASS_WWDR_PEM`, `PASS_TYPE_ID` and `TEAM_ID` (public) | Worker secret | maintainer | yearly, with the Pass Type ID certificate (Apple: one year) |
| `OIDC_APPLE_KEY_ID` | Public: the id of that Apple key, named in the JWT's header | Worker secret or var | maintainer | with its private key |
| `PURSER_CLOUD_CHECKPOINT_KEY` | Signed audit checkpoints in the hosted engine (30 Nov): at least 32 random bytes (`openssl rand -base64 32`); each company's Ed25519 checkpoint key is derived from it with HKDF-SHA256 and the company's id (`cloud/src/engine/checkpoints.ts`), so one company's key signs nothing for another. Unset: checkpoints off, as before. Only in the Worker's env: never in D1, the object's storage or a log | Worker secret | maintainer | 1 year, or at once on suspicion, by `PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS` (Rotation) |
| `PURSER_CLOUD_CARD_KEY` | The A2A agent card's signature (v1.7.0): at least 32 random bytes (`openssl rand -base64 32`); the card's Ed25519 key is derived from it (`cloud/src/cardSignature.ts`) and signs a JWS (EdDSA) over the canonical card. Unset: the card is served unsigned and says so. Only in the Worker's env: never in D1 or a log | Worker secret | maintainer | 1 year, or at once on suspicion: a new value changes the card's key id, and a client that pinned the old one must take the new one |
| `PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS` | The checkpoint secret before a rotation, set only during one: each company's old key hands its chain to its new key at the engine's next start | Worker secret | maintainer | removed once every company's engine has started after the rotation |
| `APPROVAL_KEY_COOLING_HOURS` | Not a secret: the cooling-off before a new approval key may approve (72 h by default) | Worker var | maintainer | not applicable |
| `ALERT_TARGET_DELAY_HOURS` | Not a secret: how long a new or changed alert target, webhook or chat hook hears nothing unless a second owner confirms it (24 h by default; security review, 30 Nov) | Worker var | maintainer | not applicable |
| `ENGINE_JURISDICTION` | Not a secret: where a company made from now on gets its engine object (`eu` by default, or `global`) | Worker var | maintainer | not applicable |

### The site and relay (`kit11`; Worker secrets)

| Name | Purpose | Where it lives | Owner | Crypto-period |
|---|---|---|---|---|
| `RELAY_TOKEN` | The bearer the runner reaches the relay with (derived from the Cloudflare token unless set) | Worker secret; runner environment | maintainer | with `CLOUDFLARE_API_TOKEN`, 1 year |
| `AIRWALLEX_API_KEY` | Airwallex sandbox API key (the relay's and the runner's) | Worker secret; runner environment | maintainer | 90 days |
| `AIRWALLEX_PAYOUT_API_KEY` | Airwallex sandbox key for the payout demo | Worker secret | maintainer | 90 days |
| `AWX_ACT_API_KEY` | Airwallex sandbox key for the act tab | Worker secret | maintainer | 90 days |
| `AIRWALLEX_WEBHOOK_SECRET` | Checks Airwallex webhooks' signatures at the relay | Worker secret | maintainer | 1 year, with Airwallex |
| `ANTHROPIC_API_KEY` | Claude at the relay (capped) and in scripts | Worker secret; owner's environment | maintainer | 90 days |
| `VAPID_PRIVATE_KEY` | Signs web push messages (P-256) | Worker secret | maintainer | 2 years (rotating re-subscribes every device) |
| `VAPID_PUBLIC_KEY` | Public: the VAPID pair's public half | Worker secret | maintainer | with its private key |

### The runner and scripts (the owner's computer: environment, `.env`, key files)

| Name | Purpose | Where it lives | Owner | Crypto-period |
|---|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Deploys and reads the Workers; the relay token is derived from it | owner's environment | maintainer | 1 year |
| `GITHUB_TOKEN` | Optional, for `npm run deploy` (scripts/deploy.ts): records each deploy as a GitHub Deployment (deployments: write); sent only to api.github.com, never printed. In deploy.yml it is the job's own token | owner's environment, or the workflow job's token | maintainer; GitHub for the job's token | a fine-grained token of 90 days at most; the job's token lasts the job |
| `GH_TOKEN` | The same as `GITHUB_TOKEN`, read when that is not set (the GitHub CLI's name) | owner's environment | maintainer | as `GITHUB_TOKEN` |
| `PURSER_CLOUD_KEY` | The runner's sync key to Purser Cloud (scope sync) | runner environment | company owner | 90 days (expires) |
| `PURSER_ADMIN_TOKEN` | A platform admin key for the load script against purser-try | owner's environment, per run | its holder | 30 days |
| `PURSER_PLATFORM_PUBLIC_KEY` | Public: checks Purser Cloud's Ed25519 account bindings | runner environment | maintainer | with the platform binding key |
| `KIT11_RELAY_TOKEN` | The relay bearer as set by hand (else derived) | runner environment | maintainer | with `RELAY_TOKEN` |
| `KIT11_LOCAL_RELAY_TOKEN` | The bearer of a relay run on this computer | runner environment | maintainer | per run |
| `KIT11_RUN_TOKEN` | Ties one run's processes together | made per run | the run | one run |
| `KIT11_TASK_TOKEN` | A task token (`ptask_…`) the autopilot pays on, inside one passkey-signed task mandate; only its SHA-256 is stored (src/policy/taskTokens.ts) | runner environment | the CFO, by issuing it | at most 24 h, never past the mandate |
| `KIT11_AGENT_KEY` | The agent principal's key (MCP), from `npm run principals -- rotate` | runner environment | maintainer | 90 days, by rotate |
| `KIT11_KEYS_DIR` | Directory of the runner's key files (wallets on testnet, ICC keys), mode 0600 | owner's disk | maintainer | per key, 1 year |
| `KIT11_KEYS_ROOT` | Root of the key directories the CLI checks | owner's disk | maintainer | as `KIT11_KEYS_DIR` |
| `PURSER_TRANSPARENCY_KEY` | The Purser transparency key (ECDSA P-256, PEM) that signs the statements `npm run transparency -- publish` logs in Sigstore's Rekor (src/transparency/transparency.ts, docs/transparency/); its public half is `docs/transparency/purser-transparency.pub`, and the CLI refuses a key that does not match it. Never printed, never in a record | owner's environment, per run | maintainer | 1 year; rotated with `npm run transparency -- keygen --out <file> --replace`, the old public key kept in git history so older entries still verify |
| `PURSER_TRANSPARENCY_KEY_FILE` | Path of the file holding that key, instead of the variable: outside the repository, mode 0600 (the CLI refuses anything else); on the owner's machine `purser-transparency.key.pem` beside the other key files | owner's disk | maintainer | as `PURSER_TRANSPARENCY_KEY` |
| `PURSER_CHECKPOINT_KEY_FILE` | Path of the runner's audit checkpoint key: an Ed25519 private key (PKCS#8 PEM) that signs each checkpoint, its ML-DSA-65 half derived from it (`src/audit/checkpointer.ts`); mode 0600 (a file others can read is refused). Unset with `PURSER_CHECKPOINT_KEY` too: checkpoints off, and the runner's health shows `crypto_posture` degraded and its start warns | owner's disk | maintainer | 1 year, or at once on suspicion, by `npm run verify-audit -- rotate --new-key <pem file>` |
| `PURSER_CHECKPOINT_KEY` | The same checkpoint key as PEM text in the environment, read when `PURSER_CHECKPOINT_KEY_FILE` is not set; the file is preferred. Never printed, never in the ledger | runner environment | maintainer | as `PURSER_CHECKPOINT_KEY_FILE` |
| `PURSER_ENROLMENT_SEAL_KEY` | HMAC-SHA256 key (at least 32 characters) of the passkey enrolment seal (`src/passkey/seal.ts`): a passkey row the ceremony did not seal approves nothing. Unset: the runner's commands that load it use `passkey-seal.key` in `KIT11_KEYS_DIR` (mode 0600, made on first use; `src/passkey/sealKeyFile.ts`); a process that loads neither has sealing off, and its health shows `crypto_posture` degraded | runner environment, or the key file | maintainer | 1 year; a new key leaves every passkey unsealed until it is sealed again (`npm run passkey -- seal`, after comparing its fingerprint) |
| `KIT11_SPIKE_KEYS_DIR` | Key files of a spike run | owner's disk | maintainer | deleted after the spike |
| `OWNERS_DONOR_KEY` | Key file of the testnet wallet that funds the gas sponsor | owner's disk | maintainer | 1 year; testnet only |
| `TOKENIZE_DONOR_KEY` | Key file of the testnet wallet that funds tokenisation | owner's disk | maintainer | 1 year; testnet only |
| `T0_API_KEY` | T:0 accounting API key | runner environment | maintainer | 90 days |
| `ELEVENLABS_API_KEY` | Voice for recorded demos | owner's environment | maintainer | 90 days |
| `HUB_PUSH_TOKEN` | Pushes run evidence to the hub | runner environment | maintainer | 90 days |
| `ICC_SHARED_SECRET` | Shared secret of the ICC integration | runner environment | maintainer | 1 year |
| `ICC_JWT_PRIVATE_KEY_PASSPHRASE` | Unlocks the ICC JWT signing key file | runner environment | maintainer | with its key, 1 year |
| `ICC_MLE_RESPONSE_PRIVATE_KEY_PASSPHRASE` | Unlocks the ICC message-encryption key file | runner environment | maintainer | with its key, 1 year |
| `ERP_BC_CLIENT_SECRET` | Business Central OAuth client secret | runner environment | company owner | as the ERP sets, at most 1 year |
| `ERP_EXACT_CLIENT_SECRET` | Exact Online OAuth client secret | runner environment | company owner | at most 1 year |
| `ERP_EXACT_REFRESH_TOKEN` | Exact Online refresh token | runner environment | company owner | as Exact rotates it |
| `ERP_MONEYBIRD_TOKEN` | Moneybird API token | runner environment | company owner | 1 year |
| `ERP_ODOO_API_KEY` | Odoo API key | runner environment | company owner | 1 year |
| `ERP_XERO_CLIENT_SECRET` | Xero OAuth client secret | runner environment | company owner | at most 1 year |
| `ERP_XERO_REFRESH_TOKEN` | Xero refresh token | runner environment | company owner | as Xero rotates it (60 days) |
| `PURSER_GOOGLE_CLIENT_SECRET` | Google Workspace OAuth client secret | runner environment | company owner | 1 year |
| `PURSER_MS_CLIENT_SECRET` | Microsoft 365 OAuth client secret | runner environment | company owner | at most 2 years (Microsoft's limit) |
| `KIT11_GDRIVE_TOKEN` | Google Drive access for the archive export | runner environment | company owner | as Google sets |
| `KIT11_GRAPH_TOKEN` | Microsoft Graph access for mail | runner environment | company owner | as Microsoft sets |
| `PURSER_FIREWALL_UPSTREAM_TOKEN` | The bearer the MCP approval firewall (`npm run mcp:firewall`, src/cli/mcpFirewall.ts) sends to an HTTP upstream finance MCP server; read from the environment only, never the command line, and never passed to a stdio upstream | runner environment | company owner | as the upstream sets |

### Not read from the environment

| Name | Purpose | Where it lives | Owner | Crypto-period |
|---|---|---|---|---|
| `PLATFORM_BINDING_KEY` | The platform's Ed25519 key signing each company's Airwallex binding (`cloud/src/awxPlatform.ts` `bindingKey`), once the platform is configured | Worker secret | maintainer | 1 year, published with its public half |
| `API_KEYS` | Companies' API keys and connector tokens: only their SHA-256 in `api_keys` | the holder; the cloud keeps the hash | company owner | 90 days by default, a year at most |
| `AGENT_IDENTITY_KEYS` | Each agent principal's Ed25519 signing key for its requests (`src/policy/agentIdentity.ts`, docs/security/agent-identity.md): the private key in a key file under `KIT11_KEYS_DIR` (mode 0600) or held by the process the agent runs in; the public key in `principal_identity_keys` | the agent; the runner keeps the public key | maintainer | 90 days, by `npm run principals -- rotate` (with the agent's bearer key) |
| `FINDINGS_KEY` | AES-256-GCM key (32 random bytes, base64) that seals the weekly AI security audit's and red team's findings between workflow jobs (scripts/sealed-findings.mjs), so a run artifact or log never shows them; set from the repository secret `AI_FINDINGS_KEY` | GitHub Actions repository secret | maintainer | 1 year; at once on suspicion |
| `PASSKEYS` | People's passkeys: the private key on their device, the public key in `credentials` | the person's authenticator | the person | until removed or lost |
