<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Key management policy

**How Purser makes, keeps, uses, rotates and destroys its keys and other secrets, following NIST SP 800-57's life cycle.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![The key life cycle of NIST SP 800-57 Part 1, Rev. 5](https://img.shields.io/badge/life_cycle-NIST_SP_800--57_Part_1%2C_Rev._5-5996f9?style=flat-square&labelColor=1f2937)](#key-management-policy)&nbsp;[![test/key-management-policy.test.ts fails when the code reads a secret this page does not list](https://img.shields.io/badge/every_secret_the_code_reads-listed%2C_or_the_test_fails-10b981?style=flat-square&labelColor=1f2937)](../../test/key-management-policy.test.ts)&nbsp;[![A company's API keys: Purser stores only their SHA-256](https://img.shields.io/badge/API_keys-stored_as_SHA--256_only-0ea5e9?style=flat-square&labelColor=1f2937)](#roles)&nbsp;[![No agent ever sets, reads back or rotates a secret](https://img.shields.io/badge/an_agent-never_sets_or_reads_a_secret-f43f5e?style=flat-square&labelColor=1f2937)](#roles)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-f59e0b?style=flat-square&labelColor=1f2937)](../../README.md#built-with)

[Roles](#roles) · [Generation](#generation) · [Storage](#storage-and-distribution) · [Splitting the root keys](#splitting-the-root-keys) · [Key custody](key-custody.md) · [Use](#use) · [Rotation](#rotation) · [Compromise](#compromise) · [Destruction](#destruction) · [Algorithms](#algorithms) · [Inventory](#inventory)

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
  Operational --> Suspended: a suspected leak (suspendKey)
  Suspended --> Operational: cleared (resumeKey)
  Suspended --> PostOperational: revoked (revokeKey), after a compromise rotation
  Operational --> Compromised: a known leak
  Compromised --> PostOperational: revoked first, investigated after
  PostOperational --> Destroyed: deleted; a row keeps the hash and dates
  Destroyed --> [*]
```

## Roles

- **Key owner: the maintainer** (the repository's owner, `.github/CODEOWNERS`). Makes, sets, rotates and deletes every Worker secret and every key of the runner. No agent ever sets, reads back or rotates a secret (`docs/security/owner-actions.md`).
- **Platform admins**: each holds their own named, scoped admin key (`ADMIN_KEYS`), at most 90 days long, and is its only holder (`docs/runbook.md`, Platform admin keys).
- **A company's owners**: hold their company's API keys and connector tokens, which they make and revoke in Purser Cloud (Settings, API keys). Purser stores only a key's SHA-256.
- **Each person**: their passkey's private key, which never leaves their device; Purser holds the public key only.
- **Share custodians** (since 4 December): each holds one share of a split root key, and none holds two ([Splitting the root keys](#splitting-the-root-keys)); 2 of 3 by default: the CFO, a second director, an offline safe.

## Generation

- Random secrets come from a cryptographically secure generator only: `crypto.getRandomValues` (Workers, `cloud/src/crypto.ts` `randomToken`) or `openssl rand` / `node -e "crypto.randomBytes"` on the owner's computer. At least 256 bits for a symmetric key or a bearer secret.
- Asymmetric keys are made with WebCrypto or the platform's own tool: ECDSA P-256 (passkeys, made by the authenticator), Ed25519 (the platform's binding key), VAPID P-256 (web push).
- Partner credentials (Airwallex, Anthropic, Twilio, Resend, Cloudflare, ERPs) are made in the partner's own console, with the least scope the partner offers.

## Storage and distribution

- **Workers**: Worker secrets only (`npx wrangler secret put NAME -c <config>`), encrypted at rest by Cloudflare and write-only. Never in a `wrangler*.jsonc`, a `vars` entry, the repository, a log line or a chat (`cloud/wrangler.jsonc` header).
- **Runner** (since 5 December 2026, ASVS V1.6.2, V6.4.1): a secret store. At start (`npm run up`, `relay`, `autopilot`) the runner fills each secret its environment lacks from the store `PURSER_SECRET_STORE` names: the OS keychain by default (macOS Keychain, or the Linux Secret Service; `npm run secrets -- set <NAME>` stores one from stdin, `npm run secrets -- import .env` moves a file's), a secret manager's CLI (`command`, `PURSER_SECRET_COMMAND`), systemd credentials (`systemd`), or the environment a secret manager's runner or CI fills (`env`). A `.env` beside the runner that holds a secret's value is refused: the runner does not start and names what to move (`src/ops/startGate.ts`, `test/runner-start-gate.test.ts`). Key files stay under `KIT11_KEYS_DIR`, mode 0600.
- **In the database**: API keys, admin keys and enrolment secrets as SHA-256 only; partner OAuth tokens sealed with AES-256-GCM under `OAUTH_TOKEN_KEY`, bound to their company, provider and field (`cloud/src/sealed.ts`); since 30 November the webhook signing secret, alert targets and chat hooks' URLs too, under the same key, bound to their table, column, company and row (`cloud/src/sealedFields.ts`). Since the security review of 30 November each value is sealed as `v2.<key id>.<iv>.<ciphertext>` under a subkey per purpose (HKDF-SHA256 over `OAUTH_TOKEN_KEY`, info `purpose:oauth` or `purpose:fields`): tokens and fields never share an AES key, and the key id (derived, 8 characters) names which secret sealed a value without telling anything of it. Values sealed before (`v1.…`, the raw key) are still read, and sealed again by the daily job.
- A secret is handed over only through the tool that stores it (the wrangler prompt, the console's one-time display), never by e-mail or chat. gitleaks runs in CI (`.github/workflows/ci.yml`).

## Splitting the root keys

No single place should hold the whole long-term secret that Purser's signing keys are made from. Since 4 December 2026 `npm run key-split` (`src/cli/keySplit.ts`, `src/crypto/shamir.ts`) splits such a secret with **Shamir's Secret Sharing over GF(2^8)**: n shares, any k of which recover it, 2 of 3 by default. Fewer than k shares reveal nothing about the secret but its length: they are consistent with every possible value (information-theoretically, so a quantum computer changes nothing; [post-quantum.md](post-quantum.md)). It is an offline tool for backup and recovery: nothing at run time uses it, and no payment, approval or signature depends on it.

**What is split.**

- **The runner's checkpoint key** (the file `PURSER_CHECKPOINT_KEY_FILE` names: Ed25519, PKCS#8 PEM). Its 32-byte seed is the root of the runner's audit checkpoints and of the audit pack's and the compliance evidence's signed manifests, and the ML-DSA-65 key of the hybrid signatures is derived from it (HKDF-SHA-256, `src/audit/pq.ts`): whoever holds the seed holds both keys. The file is split as it is and comes back byte for byte, so a recovered file is used as it is.
- **Purser Cloud's Worker master secrets**, as a procedure for the owner (the tool never reaches Cloudflare): `PURSER_CLOUD_CHECKPOINT_KEY`, from which every company's checkpoint keys (Ed25519 and ML-DSA-65) are derived, and `OAUTH_TOKEN_KEY`, which seals the tokens and fields. A Worker secret is write-only: Cloudflare never shows it again, yet a [rotation](#rotation) needs the old value as `*_PREVIOUS`. The owner has to keep it somewhere, and the shares are that somewhere, instead of one file on one computer.

**Who holds the shares.** Different people in different places: by default the CFO, a second director and an offline safe, each share on paper in a sealed envelope or on a hardware-encrypted USB key. Never two shares in one place, and never a share beside the key. With 2 of 3, one lost share or one custodian away still leaves a recovery; one stolen share tells the thief nothing.

**Splitting** (the owner, on a computer offline for the purpose):

1. Have the secret in a file of mode 0600, outside any repository. For a Worker secret, make it there (`(umask 077; openssl rand -base64 32 > <file>)`) and set it from that file with `npx wrangler secret put NAME -c <config>`, as [Storage](#storage-and-distribution) says.
2. `npm run key-split -- split --k 2 --n 3 --in <file> --out <dir> --labels "CFO,Second director,Offline safe"`. The secret is read from the file, never from the command line, and never printed. One file per custodian is written (mode 0600, never over an existing file, never inside a git working tree); the tool reads them back and recovers the secret from them before it reports success.
3. Test a recovery once: `npm run key-split -- combine <two share files> --out <file>`, `cmp` it with the original, delete the copy.
4. Hand each share to its custodian in person (printed, or copied onto their hardware key), then delete the share files from this computer.
5. Remove the original from every place that does not need it to run. A Worker secret's file goes (Cloudflare holds the value). The runner's key file stays only where the runner reads it while checkpoints are on; every other copy (an old laptop, a backup disk, a chat) goes.

**Recovering.** Any k custodians bring their shares to one offline computer: `npm run key-split -- combine <share> <share> --out <file>`. It refuses, and writes nothing, when given fewer than k shares, shares of two different sets, the same share twice, a damaged share (its check names it: a copying mistake from paper) or an altered one (the reconstruction does not match the set's commitment; with more than k shares, the one that disagrees is named). `npm run key-split -- inspect <share>` lets a custodian check what their share is (its set, x of n, k) without combining anything.

**What a share file holds**: its format and version (`purser.shamir-share/v1`), k, n, its x-coordinate, the share set's random id, the secret's length, a SHA-256 commitment to the secret (salted with the set id, so two sets of one secret cannot be linked), its value, and an 8-byte check over its own fields. Never the secret. The commitment is the one thing k-1 shares do tell about it: a hash of a 256-bit key, which only a preimage search would open.

**What this does not do (yet).**

- **The key is whole while it is used.** The runner reads its key file, and Cloudflare holds the Worker secrets: splitting protects the backup, not the running system. Since 4 December 2026 threshold signing exists as an offline tool and a library: FROST(Ed25519, SHA-512), RFC 9591, `npm run frost`, where t custodians sign and the Ed25519 key never exists whole after the dealer (an existing key can be split keeping its public key), and a `Signer` interface for a KMS or an HSM. Neither is wired into the signing path yet, and there is no standardized threshold ML-DSA, so the post-quantum half would go to a KMS or an HSM: [key-custody.md](key-custody.md).
- **Re-splitting does not revoke old shares.** A new split makes a new set (its shares do not combine with the old ones), but k old shares still recover the same secret. When a custodian leaves or a share is lost, rotate the key itself (Rotation), then split the new one.
- No proactive refresh of shares, and no verifiable secret sharing: a custodian who alters a share is caught at recovery (the commitment), not before.
- Not yet exercised with real custodians: tested with made-up secrets (`test/shamir.test.ts`, `test/key-split-cli.test.ts`), and with an Ed25519 key file recovered byte for byte.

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

On a suspected leak, the key is revoked first and investigated after (`docs/runbook.md`, "A key leaked"): revoke or delete at the source, set a new value, check the security log for its use (`GET /v1/admin/security-log`), and tell the people affected. A leaked session key: rotate it (every session ends). A leaked sealing key: rotate it as above, reconnect the partner accounts and have the owners set their webhooks again (new signing secrets). A leaked audit checkpoint secret: rotate it as above (the old key then signs nothing that verifies), and treat any company whose ledger may have been written while it leaked as one whose checkpoints prove nothing for that time. A lost one: recover it from its shares ([Splitting the root keys](#splitting-the-root-keys)); without them, every company's engine refuses until its checkpoints start afresh; for each company, after a person has checked its ledger, set its row in the D1 table `engine_checkpoint_anchors` to `n = 0` (its stored checkpoints are then dropped and the first new one is signed over the ledger as it stands). A share of a split root key that leaked or was lost: fewer than k shares reveal nothing, but rotate the key at the next opportunity and split the new one, since the old shares still recover the old key; k shares leaked: the key leaked.

## Destruction

- A revoked or expired key's row keeps its hash and dates for the audit trail; the secret itself was never stored.
- The rotation engine's keys (approver legs, notary keys, checkpoint keys, a company's KMS data keys;
  `src/crypto/rotation/engine.ts`, since 10 December) go through every state in code, each step audited: `suspendKey`
  (a suspected leak: nothing it signs counts until `resumeKey` or `revokeKey`), a rotation with reason `compromise` away
  from a suspended key (which then never overlaps the new one), `revokeKey` by a person, and `destroyKey`, which marks a
  key DESTROYED only once it is revoked and the class's adapter has destroyed its material (`test/key-lifecycle.test.ts`).
  The Worker secrets in the inventory below are suspended and destroyed by the maintainer in Cloudflare, outside the code.
- A deleted Worker secret is gone from Cloudflare (`wrangler secret delete`). A runner key is deleted from `.env` and the keychain, and a key file is overwritten and removed.
- A closed company's sealed tokens are deleted with its records at the end of its retention (`cloud/src/privacy.ts`).

## Algorithms

SHA-256 (hashes of keys, documents, chains), HMAC-SHA256 (sessions, webhooks, export links), ECDSA P-256 / ES256 (passkeys, web push), Ed25519 (the platform's binding signature, signed audit checkpoints), HKDF-SHA256 (each company's checkpoint key from the cloud's checkpoint secret; the sealing key's subkeys per purpose and its key id), AES-256-GCM (sealed tokens and fields), Shamir's Secret Sharing over GF(2^8) (offline backup of the root keys), FROST(Ed25519, SHA-512) (offline threshold signing, `npm run frost`; RFC 9591) and SHAKE256 (ML-DSA's message representative for a KMS: the anchors' ML-DSA-65 half in Google Cloud KMS when the owner sets it up, `src/crypto/signer/googleKmsSigner.ts`), RSASSA-PKCS1-v1_5 with SHA-256 (RS256: only the assertion that exchanges the Cloud KMS service account's key for a short-lived access token, `src/crypto/signer/googleServiceAccount.ts`) ([key-custody.md](key-custody.md)). All from WebCrypto or Node's crypto, except Shamir's Secret Sharing: no dependency offers it, so it is implemented here (`src/crypto/shamir.ts`, its randomness from WebCrypto and its commitment SHA-256; tested, not independently audited); and FROST, implemented here over `@noble/curves`' edwards25519 (`src/crypto/frost/`; RFC 9591's test vectors matched byte for byte; not independently audited). No other algorithm of Purser's own. A change of algorithm is a new key version, never an in-place edit (ASVS V6.2.4 is open for the signed records).

## Inventory

Every secret the code reads. Crypto-period: the longest a value is used before it is replaced. "Public" marks the public half of a pair, listed so the pair is managed together.

### Purser Cloud (`purser-cloud`, `purser-try`; Worker secrets)

| Name | Purpose | Where it lives | Owner | Crypto-period |
|---|---|---|---|---|
| `SESSION_SECRET` | HMAC-SHA256 key for session tokens, step-up proofs, connector access tokens and export links | Worker secret | maintainer | 1 year; at once on suspicion (ends every session) |
| `ADMIN_KEYS` | The platform admin keys' ids, scopes, expiries and SHA-256 hashes (never a key) | Worker secret | maintainer; each key its holder | each key 90 days at most |
| `ADMIN_TOKEN_SHA256` | The legacy shared admin token's hash, to be deleted once `ADMIN_KEYS` is set | Worker secret | maintainer | retire now (owner action) |
| `LOG_SINK_URL` | Both Workers' security log sink (src/ops/logShip.ts, cloud/src/logShip.ts, worker/src/logShipDesk.ts): a Logpush-compatible https endpoint | Worker secret, on purser-cloud, purser-try and kit11 | maintainer | with its token |
| `LOG_SINK_TOKEN` | The sink's bearer token: only in the Authorization header, never logged | Worker secret, on each of the three Workers | maintainer | 1 year; at once on suspicion |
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
| `PURSER_GCP_KMS_ML_DSA_KEY` | Not a secret: the Google Cloud KMS key version (`projects/<project>/locations/<EU location>/keyRings/<ring>/cryptoKeys/<key>/cryptoKeyVersions/<n>`, algorithm `PQ_SIGN_ML_DSA_65_EXTERNAL_MU`) that makes the ML-DSA-65 half of every company's checkpoint anchor (10 Dec; `src/crypto/signer/googleKmsSigner.ts`, `cloud/src/engine/checkpoints.ts`). Used only when its public key's SHA-256 is pinned in `docs/security/kms-public-keys.json`; set with `PURSER_GCP_KMS_CREDENTIALS`, and one without the other fails closed. Neither set: the local checkpoint key signs, as before | Worker var | maintainer | with the KMS key version: a new version is pinned, committed and deployed before it is named here ([runbooks/google-kms-signer.md](runbooks/google-kms-signer.md)) |
| `PURSER_GCP_KMS_CREDENTIALS` | The JSON key of the service account that may ask Cloud KMS to sign with that key version (roles `roles/cloudkms.signer` and `roles/cloudkms.publicKeyViewer`, on that key only). Purser Cloud makes a one-hour OAuth access token from it, scope `cloudkms` only (`src/crypto/signer/googleServiceAccount.ts`), kept in the isolate's memory. Signs nothing of Purser's itself: a leak lets its holder ask the KMS to sign until the service account key is deleted, each call in Cloud Audit Logs once Data Access logs are on for Cloud KMS. Never logged, never in an error, never in D1 | Worker secret | maintainer | 90 days, or at once if exposed (a second service account key, `wrangler secret put`, then delete the first) |
| `APPROVAL_KEY_COOLING_HOURS` | Not a secret: the cooling-off before a new approval key may approve (72 h by default) | Worker var | maintainer | not applicable |
| `ALERT_TARGET_DELAY_HOURS` | Not a secret: how long a new or changed alert target, webhook or chat hook hears nothing unless a second owner confirms it (24 h by default; security review, 30 Nov) | Worker var | maintainer | not applicable |
| `ENGINE_JURISDICTION` | Not a secret: where a company made from now on gets its engine object (`eu` by default, or `global`) | Worker var | maintainer | not applicable |

### The site and relay (`kit11`; Worker secrets)

| Name | Purpose | Where it lives | Owner | Crypto-period |
|---|---|---|---|---|
| `RELAY_TOKEN` | The bearer the runner reaches the relay with (derived from the Cloudflare token unless set) | Worker secret; runner environment | maintainer | with `CLOUDFLARE_API_TOKEN`, 1 year |
| `UPTIME_EMAIL_WEBHOOK_URL` | The uptime alerts' e-mail sending webhook (src/ops/uptime.ts); a webhook URL is its own credential; the same name as a GitHub secret for uptime-probe.yml and dast-zap-nightly.yml's report job | Worker secret (kit11); GitHub secret | maintainer | 1 year; at once on suspicion |
| `UPTIME_EMAIL_WEBHOOK_TOKEN` | Its bearer token; the same name as a GitHub secret for uptime-probe.yml and dast-zap-nightly.yml's report job | Worker secret (kit11); GitHub secret | maintainer | 1 year; at once on suspicion |
| `UPTIME_NTFY_URL` | The uptime alerts' ntfy topic URL (the topic name is the credential on a public server); the same name as a GitHub secret for uptime-probe.yml and dast-zap-nightly.yml's report job | Worker secret (kit11); GitHub secret | maintainer | 1 year; at once on suspicion |
| `UPTIME_NTFY_TOKEN` | Its bearer token (ntfy access token); the same name as a GitHub secret for uptime-probe.yml and dast-zap-nightly.yml's report job | Worker secret (kit11); GitHub secret | maintainer | 1 year; at once on suspicion |
| `UPTIME_SLACK_WEBHOOK_URL` | The uptime alerts' Slack-compatible incoming webhook (its URL is the credential); the same name as a GitHub secret for uptime-probe.yml and dast-zap-nightly.yml's report job | Worker secret (kit11); GitHub secret | maintainer | 1 year; at once on suspicion |
| `PILOT_NTFY_URL` | The ntfy topic URL the owner is told of each stored pilot request on (worker/src/pilotDesk.ts; the notice carries the reference, the name and the work e-mail address, so the topic name is a credential that guards personal data) | Worker secret (kit11) | maintainer | 1 year; at once on suspicion |
| `PILOT_NTFY_TOKEN` | Its bearer token (ntfy access token), when the topic needs one | Worker secret (kit11) | maintainer | 1 year; at once on suspicion |
| `AIRWALLEX_API_KEY` | Airwallex sandbox API key (the relay's and the runner's) | Worker secret; runner environment | maintainer | 90 days |
| `AIRWALLEX_PAYOUT_API_KEY` | Airwallex sandbox key for the payout demo | Worker secret | maintainer | 90 days |
| `AWX_ACT_API_KEY` | Airwallex sandbox key for the act tab | Worker secret | maintainer | 90 days |
| `AIRWALLEX_CLIENT_ID` | The Airwallex sandbox client id paired with AIRWALLEX_API_KEY (an identifier, kept as a secret so it is not in config) | Worker secret (kit11) | maintainer | with AIRWALLEX_API_KEY |
| `AWX_CARDS_WRITE` | The switch that lets kit11's gateway issue and change sandbox cards ("on" or unset); not a key | Worker secret (kit11) | maintainer | on change |
| `AWX_GATEWAY_WRITE` | The switch that lets kit11's Airwallex gateway make sandbox writes for Purser Cloud's pilots ("on" or unset); not a key; on since 10 December for the pilot sandbox | Worker secret (kit11) | maintainer | on change |
| `METAL_RPC_URL` | The Alta (formerly Metal) testnet RPC endpoint, which can carry the provider's access key in its path | Worker secret (kit11) | maintainer | 90 days |
| `AIRWALLEX_WEBHOOK_SECRET` | Checks Airwallex webhooks' signatures at the relay | Worker secret | maintainer | 1 year, with Airwallex |
| `ANTHROPIC_API_KEY` | Claude at the relay (capped) and in scripts | Worker secret; owner's environment | maintainer | 90 days |
| `VAPID_PRIVATE_KEY` | Signs web push messages (P-256) | Worker secret | maintainer | 2 years (rotating re-subscribes every device) |
| `VAPID_PUBLIC_KEY` | Public: the VAPID pair's public half | Worker secret | maintainer | with its private key |

### The runner and scripts (the owner's computer: the keychain or a secret manager, key files)

| Name | Purpose | Where it lives | Owner | Crypto-period |
|---|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Deploys and reads the Workers; the relay token is derived from it | owner's environment | maintainer | 1 year |
| `GITHUB_TOKEN` | Optional, for `npm run deploy` (scripts/deploy.ts): records each deploy as a GitHub Deployment (deployments: write); sent only to api.github.com, never printed. In deploy.yml it is the job's own token | owner's environment, or the workflow job's token | maintainer; GitHub for the job's token | a fine-grained token of 90 days at most; the job's token lasts the job |
| `GH_TOKEN` | The same as `GITHUB_TOKEN`, read when that is not set (the GitHub CLI's name) | owner's environment | maintainer | as `GITHUB_TOKEN` |
| `PURSER_CLOUD_KEY` | The runner's sync key to Purser Cloud (scope sync) | runner environment | company owner | 90 days (expires) |
| `PURSER_ADMIN_TOKEN` | A platform admin key for the load script against purser-try | owner's environment, per run | its holder | 30 days |
| `PURSER_PLATFORM_PUBLIC_KEY` | Public: checks Purser Cloud's Ed25519 account bindings | runner environment | maintainer | with the platform binding key |
| `PURSER_LEDGER_KEY_FILE` | Names the file holding the owner's 256-bit key that seals and opens the runner's ledger backups (`npm run ledger-backup`, [pq-encryption.md](pq-encryption.md)); 32 random bytes from `npm run ledger-backup -- keygen`, mode 0600, outside any repository; on a server a systemd credential sealed to the TPM (`systemd-creds encrypt --with-key=tpm2`) | a file on the runner's machine, or `$CREDENTIALS_DIRECTORY` | company owner | 1 year, or at once on suspicion: new backups under the new key; keep the old key (offline) as long as backups sealed with it are kept |
| `NPM_TOKEN` | Optional, read-only: lets `scripts/owner-account-check.ts` read the npm account's 2FA mode; sent only to registry.npmjs.org, never printed | owner's environment, for one run | maintainer | a read-only token of 7 days at most, deleted after the run |
| `MS_GRAPH_TOKEN` | Optional (`UserAuthenticationMethod.Read`): lets `scripts/owner-account-check.ts` read the sign-in methods of an Entra ID mailbox; sent only to graph.microsoft.com, never printed | owner's environment, for one run | maintainer | the token's own lifetime (about an hour) |
| `PURSER_SECRET_STORE` | Not a secret: which secret store the runner reads its secrets from at start (`keychain`, the default; `command`; `systemd`; `env`), `src/ops/startGate.ts` | runner environment | maintainer | not applicable |
| `PURSER_SECRET_COMMAND` | Not a secret: the secret manager's command (a JSON argv with `{name}`) when the store is `command`, run without a shell | runner environment | maintainer | not applicable |
| `CREDENTIALS_DIRECTORY` | Not a secret: set by systemd for a service, the folder of its decrypted credentials, read when the store is `systemd` | systemd | the machine's administrator | per service start |
| `PURSER_BACKUP_VERIFY_KEY_FILE` | Path of the recipient secret key file that opens the scheduled ledger backups when they are sealed to a recipient (`PURSER_BACKUP_TO`), so `npm run up` can test each backup by opening it (`src/ops/scheduledBackup.ts`); unset with a local key, which opens them itself. Keep it on the runner only when the owner accepts that the runner can open its backups | a file on the runner's machine, mode 0600 | company owner | as the recipient key |
| `PURSER_LEDGER_KEY` | The same key given inline (64 hex or 43 base64url characters), when no file can be used; less good, as an environment is seen further than a file | runner environment | company owner | as `PURSER_LEDGER_KEY_FILE` |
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
| `PURSER_CODE_TRANSPARENCY_KEY` | The code transparency key (Ed25519, PEM; since 4 Dec): signs each deploy's code manifest, with the ML-DSA-65 key derived from its own seed under its own HKDF label (`purser/code-manifest/ml-dsa-65/v1`). Made at random once by `npm run go-live:keys` (ops/go-live step 1; `npm run code-transparency -- keygen` only to rotate it), never derived from another key, and refused when it is the same key as another Purser key's variable; its public halves are `docs/transparency/code/purser-code-transparency.pub.json`, pinned by every client ([code-transparency.md](code-transparency.md)). Never printed, never in a record | owner's environment, per deploy; CI: environment secret of `code-transparency` | maintainer | 1 year; rotated with `npm run code-transparency -- keygen --out <file> --replace`, then every client's pinned key updated before the next deploy |
| `PURSER_CODE_TRANSPARENCY_KEY_FILE` | Path of the file holding that key, instead of the variable: outside the repository, mode 0600 (refused otherwise) | owner's disk | maintainer | as `PURSER_CODE_TRANSPARENCY_KEY` |
| `PURSER_TRANSPARENCY_HYBRID_KEY` | The hybrid transparency key (Ed25519, PKCS#8 PEM; since 4 Dec): with its ML-DSA-87 half derived from its seed under its own HKDF label, signs each transparency statement beside the Rekor entry (`src/transparency/hybridCosign.ts`); its public halves are committed and pinned by verifiers. Never in the repository, a record or a log line | owner's environment, or the file below | maintainer | yearly, or at once if exposed: new public halves committed |
| `PURSER_TRANSPARENCY_HYBRID_KEY_FILE` | Path of the file holding that key, instead of the variable: outside the repository, mode 0600 | owner's disk | maintainer | as `PURSER_TRANSPARENCY_HYBRID_KEY` |
| `PURSER_HEAD_LOG_KEY` | The head log key (Ed25519, PEM; since 4 Dec): signs the checkpoints of Purser's checkpoint-head log, so a witness (`witness-server/`) cosigns only that log's (`src/witness/keys.ts`, `src/witness/publish.ts`). Its public half, a C2SP vkey, is public and pinned by the witness. Never in the repository, a record or a log line | owner's environment, or the file below | maintainer | yearly, or at once if exposed: a new vkey for the witness and verifiers |
| `PURSER_HEAD_LOG_KEY_FILE` | Path of the file holding that key, instead of the variable: outside the repository, mode 0600 | owner's disk | maintainer | as `PURSER_HEAD_LOG_KEY` |
| `BYOK_AWS_ACCESS_KEY_ID` | The id of Purser Cloud's own IAM access key, with which it calls a company's AWS KMS key (BYOK/HYOK, `cloud/src/tenantKeys.ts`, docs/security/byok.md); the company grants this principal use of its key and can revoke it. Unset: no AWS KMS key can be enabled | Worker secret | maintainer | with `BYOK_AWS_SECRET_ACCESS_KEY` |
| `BYOK_AWS_SECRET_ACCESS_KEY` | That IAM access key's secret. Grants only kms:GenerateDataKey and kms:Decrypt on keys companies share with it; no key material of a company passes through it | Worker secret | maintainer | yearly, or at once if exposed (IAM: a second key, switch, delete the first) |
| `PURSER_SIGNER` | Which custodian holds Purser's own hybrid signing keys (controls B4, 5 Dec; `src/crypto/signer/fromConfig.ts`): `software` (the default: the key file on the runner, keys derived from `PURSER_CLOUD_CHECKPOINT_KEY` in Purser Cloud), `aws-kms`, `gcp-kms` or `pkcs11`. Not a secret: a choice | Worker var, runner environment | maintainer | when the owner moves the keys |
| `PURSER_SIGNER_ED25519_KEY` | The Ed25519 key in that custodian: an AWS KMS key ARN (`ECC_NIST_EDWARDS25519`), a Cloud KMS key version (`EC_SIGN_ED25519`) or a PKCS#11 URI. A key's name, never key material; the key never leaves the KMS or HSM | Worker var, runner environment | maintainer | with the key in the KMS |
| `PURSER_SIGNER_ML_DSA_KEY` | The ML-DSA-65 key in that custodian: an AWS KMS key ARN (`ML_DSA_65`), a Cloud KMS key version (`PQ_SIGN_ML_DSA_65_EXTERNAL_MU`) or a PKCS#11 URI (`CKK_ML_DSA`). A name, never key material | Worker var, runner environment | maintainer | with the key in the KMS |
| `PURSER_SIGNER_AWS_ACCESS_KEY_ID` | The id of Purser Cloud's own IAM access key for its anchor keys in AWS KMS (`cloud/src/engine/checkpoints.ts anchorSignerFrom`): allowed kms:GetPublicKey and kms:Sign on those two keys only. Unset with `PURSER_SIGNER=aws-kms`: every company's engine fails closed | Worker secret | maintainer | with `PURSER_SIGNER_AWS_SECRET_ACCESS_KEY` |
| `PURSER_SIGNER_AWS_SECRET_ACCESS_KEY` | That IAM access key's secret. Signs nothing itself; a leak lets its holder ask the KMS to sign until it is revoked, every call logged in CloudTrail | Worker secret | maintainer | yearly, or at once if exposed (IAM: a second key, switch, delete the first) |
| `AWS_ACCESS_KEY_ID` | On the runner, with `PURSER_SIGNER=aws-kms` only: the AWS access key the manifest signer reaches AWS KMS with (an IAM role's temporary credentials, never a long-lived user key) | runner environment | maintainer | as the role's credentials rotate |
| `AWS_SECRET_ACCESS_KEY` | That access key's secret (runner, `PURSER_SIGNER=aws-kms`) | runner environment | maintainer | as the role's credentials rotate |
| `AWS_SESSION_TOKEN` | The session token of those temporary credentials (runner, `PURSER_SIGNER=aws-kms`) | runner environment | maintainer | as the role's credentials rotate |
| `GOOGLE_OAUTH_ACCESS_TOKEN` | The owner's own short-lived gcloud access token (`gcloud auth print-access-token`), read only by `npm run kms:pin` (`scripts/kms-pin.ts`) to fetch a Cloud KMS key's public key once and pin its SHA-256; needs only `cloudkms.cryptoKeyVersions.viewPublicKey` on that key. Read from the environment, never the command line, never printed | owner's environment, for one command | maintainer | an hour (Google's) |
| `PQ_RELEASE_SIGNING_KEY` | The release signing key (SLH-DSA, since 4 Dec): signs a release's SHA256SUMS (`scripts/pq-release-sign.ts`); its public key is `docs/security/pq-release-key.pub`. Read from the environment or a file named on the command line, never from the command line itself, and never printed | owner's environment, at release time | maintainer | at once if exposed, or when the owner retires it: a new public key committed |
| `PQ_RELEASE_ATTEST_KEY` | The release attestation key (Ed25519 + ML-DSA-87 + SLH-DSA, since 4 Dec): signs a tag's `.purser-attestation` (`scripts/release-attest.ts`); its public key is `docs/security/release-attest-key.pub`. A secret of release.yml's job, passed by environment, never printed, unset once used; or a file named on the command line | GitHub Actions secret (release.yml), the owner's environment | maintainer | at once if exposed, or when the owner retires it: a new public key committed |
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
| `PURSER_BANK_KEY_EXECUTOR` | The runner's name as the bank-key manifest pins it (an executor a notary may release to); not a secret, read beside the identity below (src/bankkey/release.ts) | runner environment | maintainer | with the manifest |
| `PURSER_BANK_KEY_IDENTITY` | The runner's Ed25519 executor identity key (PEM), which signs each one-use key it asks the notaries to release a share to; its public half is pinned in the bank-key manifest (src/bankkey/release.ts, docs/security/bank-key-quorum.md) | runner environment (the owner's machine) | maintainer | 1 year, with a new manifest; at once on suspicion |
| `PURSER_BANK_KEY_IDENTITY_PQ` | The ML-DSA-65 half of the runner's executor identity (a 32-byte seed in hex, mode 0600, made with the Ed25519 key by `npm run bank-key -- executor-key`): a release request is signed with both keys when the manifest pins one (src/bankkey/release.ts, docs/security/bank-key-quorum.md) | runner environment (the owner's machine) | maintainer | 1 year, with a new manifest; at once on suspicion |
| `PURSER_BANK_KEY_PIN` | The SHA-256 of the bank-key manifest the runner accepts, held outside the ledger so a ledger writer cannot swap the manifest (src/bankkey/vault.ts); public, a pin | runner environment | maintainer | with the manifest |
| `PQ_ZOO_SECRET` | The seed of an experimental family's release leg (the secret file's one line) for `npm run pq-zoo-sign` (scripts/pq-zoo-sign.ts); off by default, never on the payment path | the owner's offline machine | maintainer | at once on suspicion, with a new pinned public key |
| `PURSER_BACKUP_DEST` | The off-site backups' second location (src/ops/offsiteBackup.ts): an https base taking PUT and GET; a GitHub secret for offsite-backup.yml too | runner environment; GitHub secret | maintainer | with its token |
| `PURSER_BACKUP_DEST_TOKEN` | Its bearer token | runner environment; GitHub secret | maintainer | 1 year; at once on suspicion |
| `PURSER_BACKUP_RECIPIENT` | The recipient public key backups are sealed to (public; a secret only so no pull request can change it); its secret `.key` never leaves the owner's offline machine | GitHub secret; runner environment | maintainer | with the key pair, 2 years; at once on suspicion |
| `PURSER_BACKUP_SIGNING_KEY` | The owner's backup-signing seed (32 bytes; Ed25519 + ML-DSA-65 derived from it, src/ops/offsiteBackup.ts): every backup's index is signed with it and a restore refuses one it did not sign; `npm run backup:offsite -- signing-keygen` makes it. | runner environment; GitHub secret for offsite-backup.yml | maintainer | 2 years; at once on suspicion |
| `PURSER_BACKUP_SIGNING_KEY_FILE` | The same seed as a file (mode 0600, outside any repository), preferred to the variable on the runner | the runner's disk | maintainer | with the seed |
| `PURSER_BACKUP_SIGNER_PUB` | The backup-signing key's public half, pinned where restores run (public; JSON) | the restoring machine's environment, or `--signer-pub <file>` | maintainer | with the signing key |

### Not read from the environment

| Name | Purpose | Where it lives | Owner | Crypto-period |
|---|---|---|---|---|
| `PLATFORM_BINDING_KEY` | The platform's Ed25519 key signing each company's Airwallex binding (`cloud/src/awxPlatform.ts` `bindingKey`), once the platform is configured | Worker secret | maintainer | 1 year, published with its public half |
| `API_KEYS` | Companies' API keys and connector tokens: only their SHA-256 in `api_keys` | the holder; the cloud keeps the hash | company owner | 90 days by default, a year at most |
| `AGENT_IDENTITY_KEYS` | Each agent principal's Ed25519 signing key for its requests (`src/policy/agentIdentity.ts`, docs/security/agent-identity.md): the private key in a key file under `KIT11_KEYS_DIR` (mode 0600) or held by the process the agent runs in; the public key in `principal_identity_keys` | the agent; the runner keeps the public key | maintainer | 90 days, by `npm run principals -- rotate` (with the agent's bearer key) |
| `FINDINGS_KEY` | AES-256-GCM key (32 random bytes, base64) that seals the weekly AI security audit's and red team's findings between workflow jobs (scripts/sealed-findings.mjs), so a run artifact or log never shows them; set from the repository secret `AI_FINDINGS_KEY` | GitHub Actions repository secret | maintainer | 1 year; at once on suspicion |
| `ROOT_KEY_SHARES` | Shares of the split root keys (`npm run key-split`, [Splitting the root keys](#splitting-the-root-keys)): of the runner's checkpoint key file and of the Worker master secrets `PURSER_CLOUD_CHECKPOINT_KEY` and `OAUTH_TOKEN_KEY`; any k recover the key, fewer reveal nothing | each custodian: paper in a sealed envelope or a hardware-encrypted key, never two in one place | the custodians (CFO, second director, offline safe) | with the key they split: rotating the key and splitting the new one retires them |
| `FROST_KEY_SHARES` | Each custodian's share of a FROST group key (`npm run frost`, [key-custody.md](key-custody.md#threshold-signing-frost)): t of n sign an Ed25519 signature under the group key, fewer cannot; the group file beside it is public | each custodian's own device, mode 0600, never two shares in one place and never inside a repository | the custodians (CFO, second director, offline safe) | with the group key: a new dealer or DKG run and a key rotation retire them |
| `FROST_NONCES` | A signer's round-one nonces for one message (`npm run frost -- round1`): one use; round two records the commitment in the share's spent-list and destroys the file before it signs | the custodian's device, mode 0600, minutes to days | the custodian | one signature; destroyed by round two |
| `SIGNER_PROVIDER_CREDENTIALS` | What the pluggable signer (`src/crypto/signer/`) signs with on the runner: an IAM role's temporary credentials for AWS KMS, a Google service account's access token from the metadata server for Cloud KMS, an HSM's user PIN for PKCS#11; never read from a file in the repository. In Purser Cloud: `PURSER_SIGNER_AWS_*` and `PURSER_GCP_KMS_CREDENTIALS` above | the runtime's role or the HSM operator, never the code | maintainer | the provider's (temporary credentials expire within hours) |
| `KMS_ML_DSA_ANCHOR_KEY` | The ML-DSA-65 private key of the checkpoint anchors' post-quantum half (10 Dec), in Google Cloud KMS (`PQ_SIGN_ML_DSA_65_EXTERNAL_MU`, software protection level: the only one Cloud KMS offers for post-quantum keys), in a key ring in an EU location: created there, never exported, never in a Worker, the repository, D1 or a log. Its public key's SHA-256 is pinned in `docs/security/kms-public-keys.json`; anyone verifies an anchor with the public key alone | Google Cloud KMS | maintainer | 1 year: a new key version, pinned and committed beside the old one, then named in `PURSER_GCP_KMS_ML_DSA_KEY`; the old version disabled once every company's engine has signed an anchor with the new one, and its pin removed after that ([runbooks/google-kms-signer.md](runbooks/google-kms-signer.md)) |
| `PURSER_NOTARY_GENESIS` | Not a secret: the SHA-256 of the first version of the company's notary policy (src/notary/policyChain.ts), the anchor the execution guard verifies the policy's chain of versions from; held outside the ledger so a writer of the database cannot replace the policy | runner environment (in Purser Cloud a Worker secret, not wired yet); a copy with the notary key backup | company owner | for the life of the policy chain; a new genesis is a new chain |
| `NOTARY_KEYS` | Each approval notary's own hybrid key pair (Ed25519 PKCS#8 PEM and a 32-byte ML-DSA-65 seed; docs/security/approval-notary.md), made on the notary's machine at first start from its OS CSPRNG, never derived from a Purser key; public halves pinned in the company's notary policy | the notary's data folder: NTFS ACL (only its service account and Administrators) on Windows, 0600 files of its own user on Linux; backed up as `npm run key-split` shares; N3's only as shares | the owner | until the notary is replaced: a new key pair is a new notary in a CFO-signed policy change |
| `PASSKEYS` | People's passkeys: the private key on their device, the public key in `credentials` | the person's authenticator | the person | until removed or lost |
